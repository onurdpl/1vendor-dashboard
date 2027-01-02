import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { acquireShopifyOrderTransactionLock } from '../shopify/orders-create-ownership.service.js';
import { coordinateFinancialVendor } from './financial-vendor-coordination.service.js';
import { order1001, pairs, payoutMembers, payoutTotals, retirement, settlementMembers, settlementTotals } from './order-1001-scope.js';
import { order1001Event, retiredOrder1001Adjustment } from './order-1001-retirement.js';

type Tx = Prisma.TransactionClient;
const settlementIds = settlementTotals.map(x => x[0]);
const payoutIds = payoutTotals.map(x => x[0]);
const ledgerIds = pairs.flatMap(p => [p.sale, p.refund]);
const adjustmentIds = pairs.map(p => p.adjustment);
const minor = (value: Prisma.Decimal) => value.mul(100).toNumber();

function requireState(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(`ORDER_1001_STATE_MISMATCH: ${detail}`);
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function checkMembers(actual: readonly unknown[][], expected: readonly (readonly unknown[])[]) {
  const keys = (rows: readonly (readonly unknown[])[]) => rows.map(row => JSON.stringify(row)).sort();
  requireState(JSON.stringify(keys(actual)) === JSON.stringify(keys(expected)), 'membership');
}

async function readScope(tx: Tx) {
  const order = await tx.shopifyOrder.findUniqueOrThrow({ where: { id: order1001 }, include: {
    allocations: { orderBy: { id: 'asc' }, include: { refundRecords: true, lineItems: true, financeEntries: {
      include: { settlementApprovalLines: true, payoutBatchLines: true, vendorBalanceEvents: true,
        financeEvents: true, refundEvidenceSnapshot: true, historicalSaleEvidenceSnapshots: true,
        directRefundApplications: true, terminalEvidenceReviews: true, terminalConflictEvidence: true,
        economicTransfersFrom: true, economicTransfersTo: true, supersedes: true,
        r1MissedRefundReconciliations: true, sourceAllocationSplitEvents: true,
        remainingAllocationSplitEvents: true, childAllocationSplitEvents: true },
    } } },
  } });
  const settlements = await tx.settlementApproval.findMany({
    where: { id: { in: settlementIds } }, orderBy: { id: 'asc' },
    include: { lines: { orderBy: { id: 'asc' } }, commissionInvoices: true,
      paymentAllocations: true, monetaryCalculation: true, correctionCreditLines: true,
      correctionDeductionLines: true, payoutOffsetClaims: true, refundAdjustmentApplications: true },
  });
  const payouts = await tx.payoutBatch.findMany({
    where: { id: { in: payoutIds } }, orderBy: { id: 'asc' },
    include: { lines: { orderBy: { id: 'asc' } }, settlementPayment: true,
      payoutOffsetClaims: true, vendorBalanceEvents: true, correctionCreditLines: true,
      correctionDeductionLines: true, approvedDeductionLines: true, paidFinancialCorrections: true,
      r1ReviewCancellationAttestation: true, r1CashlessCompletion: true, r1MissedRefundReconciliations: true },
  });
  const adjustments = await tx.settlementRefundAdjustment.findMany({
    where: { originalOrderId: order1001 }, orderBy: { id: 'asc' },
    include: { applications: true, events: { orderBy: { id: 'asc' } }, payoutOffsetClaims: true,
      monetaryApplications: true, r1MissedRefundReconciliations: true },
  });
  const [attempts, corrections, reviews, providerRefunds, signals, coverage, outbound, jobs, webhooks] = await Promise.all([
    tx.settlementAutoApprovalAttempt.count({ where: { settlementApprovalId: { in: settlementIds } } }),
    tx.financialCorrectionAuthority.count({ where: { OR: [
      { vendorAllocationId: { in: pairs.map(p => p.allocation) } },
      { historicalSaleFinanceLedgerEntryId: { in: ledgerIds } }, { acceptedRefundFinanceLedgerEntryId: { in: ledgerIds } },
    ] } }),
    tx.legacyRefundFinanceReview.count({ where: { OR: [
      { vendorAllocationId: { in: pairs.map(p => p.allocation) } },
      { sourceShopifyRefundId: { in: pairs.map(p => p.externalRefund) } },
    ] } }),
    tx.shopifyRefund.count({ where: { shopifyOrderId: order1001 } }),
    tx.financeIntegrityAlert.count({ where: { vendorAllocationId: { in: pairs.map(p => p.allocation) } } }),
    tx.financialCorrectionApprovedDeductionCoverage.count({ where: { settlementApprovalId: { in: settlementIds } } }),
    tx.outboundShopifyRefundAttempt.count({ where: { OR: [
      { shopifyOrderId: order1001 }, { vendorAllocationId: { in: pairs.map(p => p.allocation) } },
    ] } }),
    tx.operationalJob.count({ where: { OR: [
      { refundRecordId: { in: pairs.map(p => p.refundRecord) } },
      { vendorAllocationId: { in: pairs.map(p => p.allocation) } },
      { sourceShopifyOrderId: { in: [order1001, '1001'] } },
    ] } }),
    tx.webhookEvent.count({ where: { OR: [{ shopifyOrderId: order1001 }, { sourceShopifyOrderId: '1001' }] } }),
  ]);
  requireState(!attempts && !corrections && !reviews && !providerRefunds && !signals && !coverage && !outbound && !jobs && !webhooks, 'unexpected authority');
  return { order, settlements, payouts, adjustments };
}

type Scope = Awaited<ReturnType<typeof readScope>>;

function validate(scope: Scope, applied: boolean) {
  const { order, settlements, payouts, adjustments } = scope;
  requireState(order.sourceShopifyOrderId === '1001' && order.currency === null && order.financialStatus === null && !order.cancelledAt &&
    order.allocations.length === 2 && adjustments.length === 2 && settlements.length === 3 && payouts.length === 2, 'scope');
  const removed = new Set<string>(ledgerIds);
  checkMembers(settlements.flatMap(h => h.lines.map(l => [h.id, l.id, l.financeLedgerEntryId, l.payableImpactMinor, l.lineType, l.amountMinor, l.commissionMinor, l.commissionVatMinor, l.settlementRefundAdjustmentApplicationId])),
    settlementMembers.filter(x => !applied || !removed.has(x[2])));
  checkMembers(payouts.flatMap(b => b.lines.map(l => [b.id, l.id, l.financeLedgerEntryId, minor(l.amountSnapshot)])),
    payoutMembers.filter(x => !applied || !removed.has(x[2])));
  for (const [id, vendor, status, gross, refunds, commission, vat, net] of settlementTotals) {
    const h = settlements.find(row => row.id === id)!;
    const pair = pairs.find(p => p.approval === id);
    const sale = applied && pair ? pair : null;
    requireState(h.vendorId === vendor && h.status === status && h.currency === 'TRY' && !h.creationOrigin &&
      !h.cancelledAt && !h.monetaryCalculation && !h.paymentAllocations.length && !h.commissionInvoices.length &&
      !h.correctionCreditLines.length && !h.correctionDeductionLines.length && !h.correctionCreditMinor &&
      !h.correctionDeductionMinor && !h.payoutOffsetClaims.length && !h.replacesSettlementApprovalId &&
      h.grossSalesMinor === gross - (sale?.gross ?? 0) && h.refundTotalMinor === refunds &&
      h.commissionMinor === commission - (sale?.commission ?? 0) && h.commissionVatMinor === vat - (sale?.vat ?? 0) &&
      h.netPayableMinor === net + (applied ? (pair ? -pair.net : 10800) : 0) &&
      h.lines.reduce((sum, line) => sum + line.payableImpactMinor, 0) === h.netPayableMinor, id);
    const snapshot = h.sourceSnapshotJson as Prisma.JsonObject;
    if (pair) {
      requireState(h.approvedAt && snapshot.eligibleRowCount === h.lines.length && !h.scheduledCycleKey, 'approved snapshot');
    } else {
      const entries = snapshot.appliedRefundAdjustments as Prisma.JsonObject[];
      requireState(h.scheduledCycleKey === 'scheduled-settlement:yalispor:2026-06-24' && !h.approvedAt &&
        snapshot.pendingRefundAdjustmentCount === (applied ? 1 : 2) &&
        snapshot.pendingRefundAdjustmentTotalMinor === (applied ? 302738 : 313538) &&
        snapshot.netAfterPendingRefundAdjustmentsMinor === h.netPayableMinor &&
        snapshot.netPayableAfterDebtOffsetMinor === 546029 && entries.length === (applied ? 1 : 2) &&
        entries.some(e => e.adjustmentId === 'cmql9ifbu0009bd3nzwqti3z3' && e.appliedAmountMinor === 302738) &&
        (applied || entries.some(e => e.adjustmentId === pairs[0].adjustment && e.appliedAmountMinor === 10800)) &&
        h.refundAdjustmentApplications.length === entries.length &&
        h.refundAdjustmentApplications.some(x => x.id === 'cmqrmp4ip000w8l3ojnnxlcuc' && x.amountMinor === 302738 && x.status === 'ACTIVE'), 'DRAFT ownership');
    }
  }
  for (const [id, vendor, gross, commission, vat, net] of payoutTotals) {
    const b = payouts.find(row => row.id === id)!;
    const sale = applied ? pairs.find(p => p.payout === id) : null;
    requireState(b.vendorId === vendor && b.status === 'DRAFT' && b.currency === 'TRY' && !b.paidAt &&
      !b.paidByUserId && !b.paymentReference && !b.eftExecutedAt && !b.eftDeclaredAt && !b.eftAttestedAt &&
      !b.eftAttestedByUserId && b.eftAmountMinor === null && !b.settlementPayment && !b.payoutOffsetClaims.length &&
      !b.r1OffsetTotalMinor && !b.r1ReviewCancellationAttestation && !b.r1CashlessCompletion &&
      !b.r1MissedRefundReconciliations.length && !b.vendorBalanceEvents.length && !b.paidFinancialCorrections.length &&
      !b.correctionCreditLines.length && !b.correctionDeductionLines.length && !b.approvedDeductionLines.length &&
      b.refundAmount.isZero() && b.shippingDeductionAmount.isZero() && b.correctionCreditAmount.isZero() &&
      b.correctionDeductionAmount.isZero() && minor(b.grossAmount) === gross - (sale?.gross ?? 0) &&
      minor(b.commissionAmount) === commission - (sale?.commission ?? 0) &&
      minor(b.commissionVatAmount) === vat - (sale?.vat ?? 0) && minor(b.netAmount) === net - (sale?.net ?? 0) &&
      b.lines.every(l => !l.settlementApprovalLineId) &&
      b.lines.reduce((sum, l) => sum + minor(l.amountSnapshot), 0) === minor(b.netAmount), id);
  }
  for (const p of pairs) {
    const allocation = order.allocations.find(a => a.id === p.allocation)!;
    const a = adjustments.find(x => x.id === p.adjustment)!;
    const r = allocation.refundRecords[0];
    // The seed's two exact refund records have different original statuses.
    const expectedRefundStatus = p.refundRecord === 'refund-sporjinal-1001' ? 'pending' : 'processed';
    requireState(allocation.originalVendorId === p.vendor && allocation.assignedVendorId === p.vendor &&
      allocation.refundRecords.length === 1 && r.id === p.refundRecord && r.sourceShopifyRefundId === p.externalRefund &&
      r.sourceShopifyOrderId === '1001' && r.status === expectedRefundStatus && r.amount && minor(r.amount) === p.gross &&
      allocation.financeEntries.length === 2 && allocation.lineItems.length === 1 &&
      allocation.lineItems[0].lineAmount && minor(allocation.lineItems[0].lineAmount) === p.gross && allocation.lineItems[0].quantity === 1, 'allocation');
    requireState(allocation.financeEntries.some(l => l.id === p.sale) &&
      allocation.financeEntries.some(l => l.id === p.refund), 'ledger identities');
    for (const l of allocation.financeEntries) {
      const isSale = l.id === p.sale;
      requireState(l.vendorId === p.vendor && (isSale ? l.entryType === 'sale' : l.id === p.refund && l.entryType === 'refund') &&
        l.payoutStatus === (isSale ? 'PENDING' : 'HOLD') && l.settlementStatus === (isSale ? p.saleStatus : 'HELD') &&
        minor(l.amount) === p.gross && !l.settledAt && !l.settlementHoldReason && !l.supersededByLedgerId &&
        !l.supersedes.length && !l.financeEvents.length && !l.vendorBalanceEvents.length &&
        !l.historicalSaleEvidenceSnapshots.length && !l.refundEvidenceSnapshot && !l.directRefundApplications.length &&
        !l.terminalEvidenceReviews.length && !l.terminalConflictEvidence.length && !l.r1MissedRefundReconciliations.length &&
        !l.economicTransfersFrom.length && !l.economicTransfersTo.length && !l.sourceAllocationSplitEvents.length &&
        !l.remainingAllocationSplitEvents.length && !l.childAllocationSplitEvents.length &&
        l.payoutBatchLines.length === (!applied && isSale ? 1 : 0) &&
        l.settlementApprovalLines.length === (!applied && (isSale || p.reservation) ? 1 : 0) &&
        (applied ? l.voidedAt && l.voidReason === retirement : !l.voidedAt && !l.voidReason), l.id);
      requireState(isSale
        ? l.commissionPercentSnapshot?.equals(p.vendor === 'yalispor' ? 10 : 15) &&
          l.commissionVatPercentSnapshot?.equals(p.vendor === 'yalispor' ? 0 : 18)
        : !l.commissionPercentSnapshot && !l.commissionVatPercentSnapshot, 'historical rates');
      if (isSale && !applied) {
        const line = l.settlementApprovalLines[0];
        requireState(line.id === p.saleLine && line.lineType === 'SALE' && line.amountMinor === p.gross &&
          line.commissionMinor === p.commission && line.commissionVatMinor === p.vat && line.payableImpactMinor === p.net &&
          l.payoutBatchLines[0].id === p.payoutLine, 'test SALE');
      }
    }
    const reserved = !applied && p.reservation ? p.net : 0;
    requireState(a.vendorId === p.vendor && a.refundFinanceLedgerEntryId === p.refund && a.refundRecordId === r.id &&
      a.currencyCode === 'TRY' && !a.blockedReason && !a.originalSettlementCommissionInvoiceId &&
      a.originalSettlementApprovalId === p.approval && a.originalSettlementApprovalLineId === (applied ? null : p.saleLine) &&
      a.amountMinor === p.net && a.originalAmountMinor === p.net && a.appliedAmountMinor === reserved &&
      a.remainingAmountMinor === p.net - reserved && a.status === (applied ? 'CANCELLED' : reserved ? 'APPLIED' : 'PENDING') &&
      !a.payoutOffsetClaims.length && !a.monetaryApplications.length && !a.r1MissedRefundReconciliations.length &&
      a.applications.length === (reserved ? 1 : 0) && a.events.length === (p.reservation ? 1 : 0) + (applied ? 1 : 0) &&
      a.appliedSettlementApprovalId === (reserved ? p.draft : null) &&
      a.appliedSettlementApprovalLineId === (reserved ? p.draftLine : null), 'adjustment');
    if (reserved) {
      const app = a.applications[0];
      requireState(a.events[0].id === 'cmqrmp4l400128l3oxnftt9sg', 'original application event');
      requireState(app.id === p.reservation && app.status === 'ACTIVE' && app.amountMinor === p.net &&
        app.settlementApprovalLineId === p.draftLine && app.settlementApprovalId === p.draft &&
        app.currencyCode === 'TRY' && a.events[0].eventType === 'APPLIED', 'test reservation');
    }
  }
}

function unaffected(scope: Scope) {
  const ids = new Set<string>(ledgerIds);
  return [
    ...scope.settlements.flatMap(h => h.lines.filter(l => !ids.has(l.financeLedgerEntryId))),
    ...scope.payouts.flatMap(b => b.lines.filter(l => !ids.has(l.financeLedgerEntryId))),
    ...scope.settlements.flatMap(h => h.refundAdjustmentApplications.filter(a => !adjustmentIds.some(id => id === a.settlementRefundAdjustmentId))),
  ];
}

async function inspect(tx: Tx) {
  const scope = await readScope(tx);
  const applied = scope.adjustments.some(a => a.status === 'CANCELLED');
  validate(scope, applied);
  if (applied) {
    for (const pair of pairs) {
      requireState(await retiredOrder1001Adjustment(tx, pair.adjustment), 'audit verification');
    }
  }
  return { scope, applied, stateHash: digest(scope), unaffectedHash: digest(unaffected(scope)) };
}

export async function inspectOrder1001(db: PrismaClient) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const { stateHash, applied, unaffectedHash } = await inspect(tx);
    return { stateHash, applied, unaffectedHash, payoutIds };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

type Authorization = {
  actorId: string;
  expectedStateHash: string;
  noEft: { payoutId: string; confirmed: true; reviewerId: string; evidenceReference: string }[];
};

// This is an offline operation. No HTTP, scheduler or startup caller.
export async function retireOrder1001(db: PrismaClient, authorization: Authorization) {
  requireState(authorization.actorId.trim() && authorization.noEft.length === 2 &&
    payoutIds.every(id => authorization.noEft.some(e => e.payoutId === id && e.confirmed === true &&
      e.reviewerId.trim() && e.reviewerId !== authorization.actorId && e.evidenceReference.trim())), 'independent no-EFT evidence');
  return db.$transaction(async tx => {
    await acquireShopifyOrderTransactionLock(tx, '1001');
    for (const vendor of pairs.map(p => p.vendor).sort()) {
      requireState((await coordinateFinancialVendor(tx, vendor)).length === 1, 'Vendor lock');
    }
    // Fail on a competing writer. The production procedure also requires a drained backend.
    await tx.$executeRaw`LOCK TABLE "ShopifyOrder", "VendorAllocation", "RefundRecord", "FinanceLedgerEntry",
      "SettlementApproval", "SettlementApprovalLine", "SettlementRefundAdjustment", "SettlementRefundAdjustmentApplication",
      "SettlementRefundAdjustmentEvent", "PayoutBatch", "PayoutBatchLine", "PayoutOffsetClaim", "VendorBalanceEvent",
      "SettlementMonetaryApplication", "SettlementPaymentAllocation", "SettlementAutoApprovalAttempt",
      "RefundEvidenceSnapshot", "FinancialCorrectionAuthority" IN SHARE ROW EXCLUSIVE MODE NOWAIT`;
    const admin = await tx.user.findUnique({ where: { id: authorization.actorId } });
    requireState(admin?.role === 'ADMIN' && admin.status === 'active', 'actor');
    const before = await inspect(tx);
    if (before.applied) {
      requireState(before.scope.adjustments.every(a => a.events.some(e => e.id === order1001Event(a.vendorId) &&
        (e.metadataJson as Prisma.JsonObject)?.beforeHash === authorization.expectedStateHash)), 'replay scope');
      return { outcome: 'ALREADY_APPLIED', stateHash: before.stateHash };
    }
    requireState(before.stateHash === authorization.expectedStateHash, 'stale preflight');
    const at = new Date();
    for (const p of pairs) {
      const h = before.scope.settlements.find(s => s.id === p.approval)!;
      const b = before.scope.payouts.find(s => s.id === p.payout)!;
      const a = before.scope.adjustments.find(s => s.id === p.adjustment)!;
      const draft = before.scope.settlements.find(s => s.id === p.draft);
      const evidence = authorization.noEft.find(e => e.payoutId === p.payout)!;
      // Preserve the removed signed lines, source and original financial totals
      // before detaching the test-only FKs. Keep unrelated snapshots intact.
      const audit = {
        operation: retirement, orderId: order1001, vendorId: p.vendor, amountMinor: p.net,
        actor: authorization.actorId, evidenceReference: evidence.evidenceReference, reviewer: evidence.reviewerId,
        beforeHash: before.stateHash, unaffectedHash: before.unaffectedHash,
        originalApproval: { id: h.id, approvedAt: h.approvedAt, gross: h.grossSalesMinor, commission: h.commissionMinor,
          vat: h.commissionVatMinor, net: h.netPayableMinor, lineCount: h.lines.length },
        originalPayout: { id: b.id, gross: b.grossAmount, commission: b.commissionAmount, vat: b.commissionVatAmount,
          net: b.netAmount, line: b.lines.find(l => l.id === p.payoutLine) },
        originalSale: h.lines.find(l => l.id === p.saleLine),
        originalRefund: { id: p.refundRecord, status: before.scope.order.allocations
          .find(x => x.id === p.allocation)!.refundRecords[0].status },
        originalAdjustment: { id: a.id, status: a.status, applied: a.appliedAmountMinor, remaining: a.remainingAmountMinor,
          application: a.applications[0] ?? null },
        originalDraft: draft ? { id: draft.id, net: draft.netPayableMinor, line: draft.lines.find(l => l.id === p.draftLine),
          snapshot: {
            pendingRefundAdjustmentCount: 2, pendingRefundAdjustmentTotalMinor: 313538,
            netAfterPendingRefundAdjustmentsMinor: draft.netPayableMinor,
            testApplication: ((draft.sourceSnapshotJson as Prisma.JsonObject).appliedRefundAdjustments as Prisma.JsonObject[])
              .find(entry => entry.adjustmentId === p.adjustment),
          } } : null,
      };
      await tx.settlementRefundAdjustmentEvent.create({ data: {
        id: order1001Event(p.vendor), settlementRefundAdjustmentId: p.adjustment,
        eventType: 'ADJUSTMENT_CANCELLED', createdAt: at, metadataJson: JSON.parse(JSON.stringify(audit)),
      } });
      await tx.settlementRefundAdjustment.update({ where: { id: p.adjustment }, data: {
        status: 'CANCELLED', appliedAmountMinor: 0, remainingAmountMinor: p.net, originalSettlementApprovalLineId: null,
        appliedSettlementApprovalId: null, appliedSettlementApprovalLineId: null,
      } });
      if (draft && p.reservation && p.draftLine) {
        const snapshot = draft.sourceSnapshotJson as Prisma.JsonObject;
        const entries = snapshot.appliedRefundAdjustments as Prisma.JsonObject[];
        await tx.settlementRefundAdjustmentApplication.delete({ where: { id: p.reservation } });
        await tx.settlementApprovalLine.delete({ where: { id: p.draftLine } });
        await tx.settlementApproval.update({ where: { id: draft.id }, data: {
          netPayableMinor: draft.netPayableMinor + p.net,
          sourceSnapshotJson: { ...snapshot, pendingRefundAdjustmentCount: 1,
            pendingRefundAdjustmentTotalMinor: 302738, netAfterPendingRefundAdjustmentsMinor: draft.netPayableMinor + p.net,
            appliedRefundAdjustments: entries.filter(e => e.adjustmentId !== p.adjustment) } as Prisma.InputJsonObject,
        } });
      }
      await tx.payoutBatchLine.delete({ where: { id: p.payoutLine } });
      await tx.payoutBatch.update({ where: { id: p.payout }, data: {
        grossAmount: b.grossAmount.minus(p.gross / 100), commissionAmount: b.commissionAmount.minus(p.commission / 100),
        commissionVatAmount: b.commissionVatAmount.minus(p.vat / 100), netAmount: b.netAmount.minus(p.net / 100),
      } });
      await tx.settlementApprovalLine.delete({ where: { id: p.saleLine } });
      await tx.settlementApproval.update({ where: { id: p.approval }, data: {
        grossSalesMinor: h.grossSalesMinor - p.gross, commissionMinor: h.commissionMinor - p.commission,
        commissionVatMinor: h.commissionVatMinor - p.vat, netPayableMinor: h.netPayableMinor - p.net,
        sourceSnapshotJson: { ...h.sourceSnapshotJson as Prisma.JsonObject, eligibleRowCount: h.lines.length - 1 } as Prisma.InputJsonObject,
      } });
      const voided = await tx.financeLedgerEntry.updateMany({
        where: { id: { in: [p.sale, p.refund] }, vendorId: p.vendor, voidedAt: null },
        data: { voidedAt: at, voidReason: retirement },
      });
      requireState(voided.count === 2, 'ledger retirement');
    }
    const after = await inspect(tx);
    requireState(after.applied && after.unaffectedHash === before.unaffectedHash, 'unrelated ownership changed');
    return { outcome: 'APPLIED', stateHash: after.stateHash };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
