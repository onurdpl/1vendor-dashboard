import type { PrismaClient } from '../../backend/node_modules/@prisma/client/index.js';
import { order1001, pairs, settlementMembers, settlementTotals, payoutMembers, payoutTotals } from '../../backend/src/modules/finance/order-1001-scope.js';
import { createEligibleTargetCapacity } from './settlement-monetary-evidence.js';

// Synthetic operational context for the reviewed monetary identities and signed lines.
export async function seedOrder1001(db: PrismaClient, actorId: string,
  proof: typeof import('../../backend/src/modules/finance/historical-refund-evidence.js').historicalRefundProof, envelope: string) {
  for (const id of ['sporjinal', 'yalispor', 'independent-order-test']) {
    await db.vendor.create({ data: { id, name: 'Synthetic' } });
  }
  await db.shopifyOrder.create({ data: { id: order1001, sourceShopifyOrderId: '1001', sourceShopifyOrderNumber: '#1001' } });
  for (const p of pairs) {
    await db.vendorAllocation.create({ data: { id: p.allocation, originalVendorId: p.vendor, assignedVendorId: p.vendor,
      sourceShopifyOrderId: order1001, sourceShopifyOrderNumber: '#1001' } });
    const suffix = p.vendor === 'yalispor' ? 'a' : 'b';
    const item = await db.shopifyOrderLineItem.create({ data: { shopifyOrderId: order1001,
      sourceLineItemId: '1001-li-' + suffix, sku: 'synthetic-' + suffix, originalVendorId: p.vendor } });
    await db.vendorAllocationLineItem.create({ data: { vendorAllocationId: p.allocation,
      shopifyLineItemId: item.id, quantity: 1, lineAmount: p.gross / 100 } });
    await db.refundRecord.create({ data: { id: p.refundRecord, vendorAllocationId: p.allocation, sourceShopifyOrderId: '1001',
      sourceShopifyOrderNumber: '#1001', sourceShopifyRefundId: p.externalRefund, amount: p.gross / 100, status: p.vendor === 'sporjinal' ? 'pending' : 'processed' } });
    await db.financeLedgerEntry.createMany({ data: [
      { id: p.sale, vendorId: p.vendor, vendorAllocationId: p.allocation, entryType: 'sale', amount: p.gross / 100,
        settlementStatus: p.saleStatus, commissionPercentSnapshot: p.vendor === 'yalispor' ? 10 : 15,
        commissionVatPercentSnapshot: p.vendor === 'yalispor' ? 0 : 18 },
      { id: p.refund, vendorId: p.vendor, vendorAllocationId: p.allocation, entryType: 'refund', amount: p.gross / 100,
        settlementStatus: 'HELD', payoutStatus: 'HOLD' },
    ] });
  }
  const other = 'cmql9ifbu0009bd3nzwqti3z3';
  const original = 'cmq81gf6e00019235478g8zvo';
  const otherLine = 'cmq81gf6f00089235vf4mfv9t';
  const otherRefund = 'fin-yalispor-refund-1074562957649';
  const otherOrder = 'synthetic-related-order';
  const otherAllocation = 'synthetic-related-allocation';
  for (const [id, vendorId, status, grossSalesMinor, refundTotalMinor, commissionMinor, commissionVatMinor, netPayableMinor] of settlementTotals) {
    const lines = settlementMembers.filter(l => l[0] === id);
    for (const [, lineId, ledger, , kind, amount] of lines) {
      if (pairs.some(p => p.sale === ledger || p.refund === ledger)) continue;
      const order = lineId === proof.line ? proof.order : lineId === otherLine || ledger === otherRefund ? otherOrder : 'synthetic-' + lineId;
      const allocation = order === proof.order ? proof.allocation : order === otherOrder ? otherAllocation : 'allocation-' + lineId;
      await db.shopifyOrder.upsert({ where: { id: order }, update: {}, create: {
        id: order, sourceShopifyOrderId: order === proof.order ? proof.externalOrder : order, sourceShopifyOrderNumber: order, currency: order === proof.order ? null : 'TRY' } });
      await db.vendorAllocation.upsert({ where: { id: allocation }, update: {}, create: {
        id: allocation, sourceShopifyOrderId: order, sourceShopifyOrderNumber: order,
        originalVendorId: vendorId, assignedVendorId: vendorId } });
      const sale = kind === 'SALE';
      await db.financeLedgerEntry.create({ data: { id: ledger, vendorId, vendorAllocationId: allocation,
        entryType: sale ? 'sale' : 'refund', amount: ledger === otherRefund ? 4499 : amount / 100,
        payoutStatus: sale ? 'PENDING' : 'HOLD', settlementStatus: sale ? 'ACCRUING' : 'PENDING' } });
    }
    const draft = status === 'DRAFT';
    await db.settlementApproval.create({ data: {
      id, vendorId, status, grossSalesMinor, refundTotalMinor, commissionMinor, commissionVatMinor, netPayableMinor,
      approvedAt: draft ? null : new Date('2026-06-10'),
      scheduledCycleKey: draft ? 'scheduled-settlement:yalispor:2026-06-24' : null,
      scheduledRunDate: draft ? new Date('2026-06-24') : null,
      scheduledPeriodEnd: draft ? new Date('2026-06-24T23:59:59.999Z') : null,
      sourceSnapshotJson: draft ? { eligibleRowCount: 6, pendingRefundAdjustmentCount: 2,
        pendingRefundAdjustmentTotalMinor: 313538, netAfterPendingRefundAdjustmentsMinor: 232491,
        netPayableAfterDebtOffsetMinor: 546029, appliedRefundAdjustments: [
          { adjustmentId: other, appliedAmountMinor: 302738 },
          { adjustmentId: pairs[0].adjustment, appliedAmountMinor: 10800 },
        ] } : { eligibleRowCount: lines.length },
      lines: { create: lines.map(([, line, ledger, net, type, amount, fee, vat]) => ({
        id: line, financeLedgerEntryId: ledger, lineType: type, amountMinor: amount,
        commissionMinor: fee, commissionVatMinor: vat, payableImpactMinor: net, sourceSnapshotJson: { synthetic: true },
      })) },
    } });
  }
  for (const [id, vendorId, gross, commission, vat, net] of payoutTotals) {
    await db.payoutBatch.create({ data: { id, vendorId, grossAmount: gross / 100, commissionAmount: commission / 100,
      commissionVatAmount: vat / 100, netAmount: net / 100, lines: { create: payoutMembers.filter(l => l[0] === id)
        .map(([, line, ledger, amount]) => ({ id: line, financeLedgerEntryId: ledger, amountSnapshot: amount / 100 })) } } });
  }
  for (const p of pairs) {
    await db.settlementRefundAdjustment.create({ data: {
      id: p.adjustment, vendorId: p.vendor, originalOrderId: order1001, refundRecordId: p.refundRecord,
      refundFinanceLedgerEntryId: p.refund, originalSettlementApprovalId: p.approval, originalSettlementApprovalLineId: p.saleLine,
      amountMinor: p.net, originalAmountMinor: p.net, appliedAmountMinor: p.reservation ? p.net : 0,
      remainingAmountMinor: p.reservation ? 0 : p.net, appliedSettlementApprovalId: p.draft, appliedSettlementApprovalLineId: p.draftLine,
      status: p.reservation ? 'APPLIED' : 'PENDING', createdBy: actorId, reason: 'Synthetic test fixture',
    } });
    if (p.reservation) await db.settlementRefundAdjustmentEvent.create({ data: {
      id: 'cmqrmp4l400128l3oxnftt9sg', settlementRefundAdjustmentId: p.adjustment, eventType: 'APPLIED',
      metadataJson: { appliedAmountMinor: p.net, settlementRefundAdjustmentApplicationId: p.reservation },
    } });
  }
  await db.refundRecord.create({ data: { id: 'synthetic-related-refund', vendorAllocationId: otherAllocation,
    sourceShopifyOrderId: otherOrder, sourceShopifyOrderNumber: otherOrder, sourceShopifyRefundId: 'synthetic-related-refund',
    status: 'processed', amount: 4499 } });
  await db.settlementRefundAdjustment.create({ data: { id: other, vendorId: 'yalispor', refundRecordId: 'synthetic-related-refund',
    refundFinanceLedgerEntryId: otherRefund, originalOrderId: otherOrder, originalSettlementApprovalId: original,
    originalSettlementApprovalLineId: otherLine, amountMinor: 370268, originalAmountMinor: 370268, appliedAmountMinor: 370268,
    remainingAmountMinor: 0, status: 'APPLIED', reason: 'Synthetic retained reservation' } });
  for (const [parent, line, ledger, amount, , , , , app] of settlementMembers) {
    if (!app) continue;
    await db.settlementRefundAdjustmentApplication.create({ data: { id: app, settlementApprovalId: parent,
      settlementApprovalLineId: line, settlementRefundAdjustmentId: ledger === otherRefund ? other : pairs[0].adjustment,
      amountMinor: -amount } });
    await db.settlementApprovalLine.update({ where: { id: line }, data: { settlementRefundAdjustmentApplicationId: app } });
  }
  const separate = await db.settlementApproval.create({ data: { id: 'synthetic-other-draft', vendorId: 'yalispor',
    grossSalesMinor: 67530, refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0, netPayableMinor: 0,
    sourceSnapshotJson: {}, lines: { create: { id: 'synthetic-other-line', financeLedgerEntryId: otherRefund,
      lineType: 'REFUND_ADJUSTMENT', amountMinor: 67530, commissionMinor: 0, commissionVatMinor: 0,
      payableImpactMinor: -67530, sourceSnapshotJson: {} } } } });
  const retained = await db.settlementRefundAdjustmentApplication.create({ data: { settlementApprovalId: separate.id,
    settlementApprovalLineId: 'synthetic-other-line', settlementRefundAdjustmentId: other, amountMinor: 67530 } });
  await db.settlementApprovalLine.update({ where: { id: 'synthetic-other-line' }, data: { settlementRefundAdjustmentApplicationId: retained.id } });
  await db.financeLedgerEntry.update({ where: { id: proof.sale }, data: { commissionPercentSnapshot: 10, commissionVatPercentSnapshot: 18 } });
  await db.financeLedgerEntry.create({ data: { id: proof.ledger, vendorId: proof.vendor, vendorAllocationId: proof.allocation,
    entryType: 'refund', amount: 3399, payoutStatus: 'HOLD', settlementStatus: 'PENDING' } });
  await db.refundRecord.create({ data: { id: proof.refund, sourceShopifyOrderId: proof.externalOrder, sourceShopifyOrderNumber: 'synthetic',
    vendorAllocationId: proof.allocation, sourceShopifyRefundId: proof.externalRefund, amount: 3399, status: 'processed' } });
  const item = await db.shopifyOrderLineItem.create({ data: { shopifyOrderId: proof.order, sourceLineItemId: proof.externalLine } });
  await db.shopifyRefund.create({ data: { id: proof.sync, shopifyOrderId: proof.order, sourceShopifyOrderId: proof.externalOrder,
    sourceShopifyOrderNumber: 'synthetic', sourceShopifyRefundId: proof.externalRefund, lineItems: { create: {
      id: proof.syncLine, refundRecordId: proof.refund, shopifyOrderLineItemId: item.id, sourceLineItemId: proof.externalLine,
      sourceRefundLineItemId: proof.externalRefundLine, quantity: 1, subtotal: 3399 } } } });
  await db.webhookEvent.create({ data: { id: proof.webhook, sourceShopDomain: 'synthetic.invalid', topic: 'refunds/create',
    status: 'PROCESSED', shopifyOrderId: proof.order, payloadHash: proof.digest, rawPayload: envelope } });
  await db.settlementRefundAdjustment.create({ data: { id: proof.adjustment, createdAt: new Date(proof.createdAt), createdBy: actorId,
    refundRecordId: proof.refund, refundFinanceLedgerEntryId: proof.ledger, vendorId: proof.vendor, originalOrderId: proof.order,
    originalSettlementApprovalId: proof.approval, originalSettlementApprovalLineId: proof.line, amountMinor: 299792, originalAmountMinor: 299792,
    remainingAmountMinor: 37392, appliedAmountMinor: 262400, status: 'PARTIALLY_APPLIED', reason: 'Synthetic historical residual' } });
  await db.settlementApproval.create({ data: { id: proof.draft, vendorId: proof.vendor, grossSalesMinor: 262400,
    refundTotalMinor: 262400, commissionMinor: 0, commissionVatMinor: 0, netPayableMinor: 0,
    sourceSnapshotJson: {}, lines: { create: { id: proof.draftLine, financeLedgerEntryId: proof.ledger,
      lineType: 'REFUND_ADJUSTMENT', amountMinor: 262400, commissionMinor: 0, commissionVatMinor: 0,
      payableImpactMinor: -262400, sourceSnapshotJson: {} } } } });
  await db.settlementRefundAdjustmentApplication.create({ data: { id: proof.application, settlementApprovalId: proof.draft,
    settlementApprovalLineId: proof.draftLine, settlementRefundAdjustmentId: proof.adjustment, amountMinor: 262400 } });
  await db.settlementApprovalLine.update({ where: { id: proof.draftLine }, data: { settlementRefundAdjustmentApplicationId: proof.application } });
  for (const vendorId of ['sporjinal', 'yalispor', 'independent-order-test']) {
    const id = 'capacity-' + vendorId;
    await db.shopifyOrder.create({ data: { id, sourceShopifyOrderId: id, sourceShopifyOrderNumber: id } });
    await createEligibleTargetCapacity(db, { id, vendorId, orderId: id, amountMinor: 100000 });
  }
}
