import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Prisma, PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
import { POST_APPROVAL_REFUND_ADJUSTMENT_REQUIRED_REASON } from '../backend/src/modules/finance/refund-offset.service.js';

const url = process.env.TEST_DATABASE_URL?.trim();
const suite = url ? describe : describe.skip;

suite('R1 Phase 2 guarded payout offset reservations (isolated PostgreSQL)', () => {
  let db: PrismaClient;
  let reserve: typeof import('../backend/src/modules/finance/payout-offset-reservation.service.js')['reserveVerifiedPayoutOffsets'];
  let reconcile: typeof import('../backend/src/modules/finance/payout-offset-authority-diagnostics.service.js')['reconcilePayoutOffsetAuthority'];
  let createAdjustment: typeof import('../backend/src/modules/finance/settlement-refund-adjustment.service.js')['createSettlementRefundAdjustmentForRefundLedger'];
  let normalize: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let recordDelivery: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let createDraft: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createDraftApproval'];
  let cancelSettlement: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['cancelSettlementApproval'];
  let cancelPayout: typeof import('../backend/src/modules/finance/finance.service.js')['cancelPayoutBatch'];
  let markReview: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchReview'];
  let markPaid: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchPaid'];
  let approveSettlement: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['approveSettlementApproval'];
  let preparePayout: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let prepareR1Payout: typeof import('../backend/src/modules/finance/finance.service.js')['prepareR1PayoutBatch'];
  let markR1Review: typeof import('../backend/src/modules/finance/finance.service.js')['markR1PayoutBatchReview'];
  let markR1Paid: typeof import('../backend/src/modules/finance/finance.service.js')['markR1PayoutBatchPaid'];
  let completeR1Cashless: typeof import('../backend/src/modules/finance/finance.service.js')['completeR1CashlessPayout'];
  let getVendorDashboard: typeof import('../backend/src/modules/finance/finance.service.js')['getVendorFinanceDashboard'];
  let getAllocationSummary: typeof import('../backend/src/modules/finance/allocation-finance-summary.service.js')['getAllocationFinanceSummary'];
  let cancelR1Review: typeof import('../backend/src/modules/finance/finance.service.js')['cancelR1ReviewPayoutBeforeEft'];
  let classifyEftRefundTiming: typeof import('../backend/src/modules/finance/r1-eft-refund-timing.service.js')['classifyR1EftRefundTiming'];
  let cancelDraftWithClient: typeof import('../backend/src/modules/finance/finance.service.js')['cancelDraftPayoutBatchWithClient'];
  let cancelReviewWithClient: typeof import('../backend/src/modules/finance/finance.service.js')['cancelReviewPayoutBatchWithClient'];
  const prefix = `r1-phase2-${process.pid}-${Date.now()}`;
  let sequence = 0;
  const next = (name: string) => `${prefix}-${++sequence}-${name}`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.R1_PHASE2_TEST_DATABASE_ISOLATED !== '1' || target.protocol !== 'postgresql:' ||
        target.hostname !== '127.0.0.1' || target.pathname.slice(1) !== 'r1_phase2_validation' || !target.port) {
      throw new Error('R1 Phase 2 requires dedicated local r1_phase2_validation PostgreSQL.');
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = url;
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    await db.$connect();
    const [identity] = await db.$queryRaw<Array<{ version: string; name: string; owner: string; port: number }>>`
      SELECT current_setting('server_version_num') AS version, current_database() AS name,
        current_user AS owner, inet_server_port() AS port`;
    expect([16, 18]).toContain(Math.floor(Number(identity.version) / 10000));
    expect(identity.name).toBe('r1_phase2_validation');
    expect(identity.owner).toBe(target.username);
    expect(identity.port).toBe(Number(target.port));
    ({ reserveVerifiedPayoutOffsets: reserve } = await import('../backend/src/modules/finance/payout-offset-reservation.service.js'));
    ({ reconcilePayoutOffsetAuthority: reconcile } = await import('../backend/src/modules/finance/payout-offset-authority-diagnostics.service.js'));
    ({ createSettlementRefundAdjustmentForRefundLedger: createAdjustment } = await import('../backend/src/modules/finance/settlement-refund-adjustment.service.js'));
    ({ normalizeRefundEvidence: normalize } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ recordVerifiedDeliveredObservation: recordDelivery } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'));
    ({ approveSettlementApproval: approveSettlement } = await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ preparePayoutBatch: preparePayout, prepareR1PayoutBatch: prepareR1Payout,
      markR1PayoutBatchReview: markR1Review, markR1PayoutBatchPaid: markR1Paid,
      completeR1CashlessPayout: completeR1Cashless,
      getVendorFinanceDashboard: getVendorDashboard,
      cancelR1ReviewPayoutBeforeEft: cancelR1Review } = await import('../backend/src/modules/finance/finance.service.js'));
    ({ classifyR1EftRefundTiming: classifyEftRefundTiming } = await import('../backend/src/modules/finance/r1-eft-refund-timing.service.js'));
    ({ getAllocationFinanceSummary: getAllocationSummary } = await import('../backend/src/modules/finance/allocation-finance-summary.service.js'));
    ({ createDraftApproval: createDraft, cancelSettlementApproval: cancelSettlement } =
      await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ cancelPayoutBatch: cancelPayout, markPayoutBatchReview: markReview,
      markPayoutBatchPaid: markPaid, cancelDraftPayoutBatchWithClient: cancelDraftWithClient,
      cancelReviewPayoutBatchWithClient: cancelReviewWithClient } = await import('../backend/src/modules/finance/finance.service.js'));
  });

  afterAll(async () => {
    await db?.$disconnect();
    const { prisma } = await import('../backend/src/db/prisma.js');
    await prisma.$disconnect();
  });

  async function makeSale(vendorId: string, amountMinor: number, approvedAt: Date,
    commissionPercent = 10) {
    const orderId = next('order');
    const allocationId = next('allocation');
    const saleId = next('sale');
    const approvalId = next('approval');
    const lineId = next('line');
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${orderId}`,
      sourceShopifyOrderNumber: `#${orderId}`, currency: 'TRY',
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${orderId}`,
      originalVendorId: vendorId, assignedVendorId: vendorId,
    } });
    await db.financeLedgerEntry.create({ data: {
      id: saleId, vendorAllocationId: allocationId, vendorId,
      entryType: 'sale', amount: (amountMinor / 100).toFixed(2),
      commissionPercentSnapshot: commissionPercent, commissionVatPercentSnapshot: 20,
    } });
    await db.settlementApproval.create({ data: {
      id: approvalId, vendorId, currency: 'TRY', status: 'APPROVED', approvedAt,
      grossSalesMinor: amountMinor, refundTotalMinor: 0, commissionMinor: 0,
      commissionVatMinor: 0, netPayableMinor: amountMinor, sourceSnapshotJson: {},
    } });
    await db.settlementApprovalLine.create({ data: {
      id: lineId, settlementApprovalId: approvalId, financeLedgerEntryId: saleId,
      lineType: 'SALE', amountMinor, commissionMinor: 0, commissionVatMinor: 0,
      payableImpactMinor: amountMinor, sourceSnapshotJson: {},
    } });
    return { orderId, allocationId, saleId, approvalId, lineId, amountMinor, commissionPercent };
  }

  async function makeRefund(vendorId: string, sale: Awaited<ReturnType<typeof makeSale>>,
    refundMinor = 1000, kind: 'adjustment' | 'debt' = 'adjustment', client: typeof db = db) {
    const refundRecordId = next('refund-record');
    const refundLedgerId = next('refund-ledger');
    const sourceShopifyRefundId = `gid://shopify/Refund/${refundRecordId}`;
    const order = await client.shopifyOrder.findUniqueOrThrow({ where: { id: sale.orderId } });
    await client.refundRecord.create({ data: {
      id: refundRecordId, vendorAllocationId: sale.allocationId,
      sourceShopifyOrderId: order.sourceShopifyOrderId,
      sourceShopifyOrderNumber: order.sourceShopifyOrderNumber,
      sourceShopifyRefundId, amount: (refundMinor / 100).toFixed(2), status: 'processed',
    } });
    await client.financeLedgerEntry.create({ data: {
      id: refundLedgerId, vendorAllocationId: sale.allocationId, vendorId,
      entryType: 'refund', amount: (refundMinor / 100).toFixed(2),
      commissionPercentSnapshot: sale.commissionPercent, commissionVatPercentSnapshot: 20,
      payoutStatus: kind === 'adjustment' ? 'HOLD' : 'PENDING',
      settlementStatus: 'PARTIALLY_REFUNDED',
      settlementHoldReason: kind === 'adjustment'
        ? POST_APPROVAL_REFUND_ADJUSTMENT_REQUIRED_REASON : null,
    } });
    const accepted = normalize({
      sourceShopifyRefundId, sourceShopifyOrderId: order.sourceShopifyOrderId,
      vendorAllocationId: sale.allocationId, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: (refundMinor / 100).toFixed(2), currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${refundRecordId}`,
        kind: 'REFUND', status: 'SUCCESS', amount: (refundMinor / 100).toFixed(2), currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${refundRecordId}`, quantity: 1,
        subtotalAmount: (refundMinor / 100).toFixed(2), currency: 'TRY' }],
      historicalEconomicVendorId: vendorId, historicalSaleFinanceLedgerEntryId: sale.saleId,
      supersededSaleLedgerIds: [],
    });
    await client.refundEvidenceSnapshot.create({ data: {
      id: next('snapshot'), sourceShopifyRefundId,
      sourceShopifyOrderId: order.sourceShopifyOrderId,
      vendorAllocationId: sale.allocationId, refundRecordId,
      refundFinanceLedgerEntryId: refundLedgerId, historicalEconomicVendorId: vendorId,
      historicalSaleFinanceLedgerEntryId: sale.saleId,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: (refundMinor / 100).toFixed(2),
      currency: 'TRY', normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion,
      evidenceSource: 'r1_phase2_isolated_test', capturedAt: new Date(),
    } });
    if (kind === 'adjustment') {
      const adjustment = await createAdjustment(client, {
        refundFinanceLedgerEntryId: refundLedgerId, refundRecordId, createdBy: 'r1-phase2-test',
      });
      expect(adjustment).not.toBeNull();
      return { sourceType: 'REFUND_ADJUSTMENT' as const, sourceId: adjustment!.id,
      refundRecordId, refundLedgerId, amountMinor: adjustment!.originalAmountMinor };
    }
    await client.financeLedgerEntry.update({ where: { id: sale.saleId }, data: { payoutStatus: 'PAID' } });
    const paidBatchId = await makeBatch(vendorId, [sale]);
    await client.payoutBatch.update({ where: { id: paidBatchId }, data: {
      status: 'PAID', paidAt: new Date(), paymentReference: next('historical-payment'),
    } });
    const debtId = next('debt');
    await client.vendorBalanceEvent.create({ data: {
      id: debtId, vendorId, currency: 'TRY', type: 'VENDOR_DEBT_CREATED', amountMinor: -Math.round(refundMinor * (1 - sale.commissionPercent / 100 * 1.2)),
      sourceType: 'shopify_refund', sourceId: refundRecordId, financeLedgerEntryId: refundLedgerId,
      refundRecordId, idempotencyKey: next('debt-key'),
    } });
    return { sourceType: 'VENDOR_DEBT' as const, sourceId: debtId,
      refundRecordId, refundLedgerId, amountMinor: Math.round(refundMinor * (1 - sale.commissionPercent / 100 * 1.2)) };
  }

  async function makeBatch(vendorId: string, approvals: Awaited<ReturnType<typeof makeSale>>[]) {
    const batchId = next('batch');
    const totalMinor = approvals.reduce((sum, approval) => sum + approval.amountMinor, 0);
    await db.payoutBatch.create({ data: {
      id: batchId, vendorId, currency: 'TRY', status: 'DRAFT', netAmount: (totalMinor / 100).toFixed(2),
      lines: { create: approvals.map((approval) => ({
        financeLedgerEntryId: approval.saleId, settlementApprovalLineId: approval.lineId,
        amountSnapshot: (approval.amountMinor / 100).toFixed(2),
      })) },
    } });
    return batchId;
  }

  async function makeEligibleUnsettledSale(vendorId: string, amountMinor = 2000,
    commissionPercent = 10) {
    const orderId = next('eligible-order');
    const allocationId = next('eligible-allocation');
    const saleId = next('eligible-sale');
    const executionId = next('execution');
    const sourceReference = next('shipment-reference');
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${orderId}`,
      sourceShopifyOrderNumber: `#${orderId}`, currency: 'TRY',
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${orderId}`,
      originalVendorId: vendorId, assignedVendorId: vendorId,
      outboundMethodSnapshot: 'KARGONOMI', fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId, vendorId, provider: 'KARGONOMI',
      providerShipmentId: sourceReference, shipmentStatus: 'DELIVERED', requestSnapshot: {},
    } });
    const observation = await recordDelivery({ allocationId,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference },
    }, db as never);
    await db.fulfillment.create({ data: {
      id: next('fulfillment'), vendorAllocationId: allocationId,
      fulfillmentStatus: 'Fulfilled', fulfilledAt: new Date(), shipmentUpdatedAt: new Date(),
    } });
    await db.financeLedgerEntry.create({ data: {
      id: saleId, vendorAllocationId: allocationId, vendorId, entryType: 'sale',
      amount: (amountMinor / 100).toFixed(2), settlementDelayDaysSnapshot: 0,
      commissionPercentSnapshot: commissionPercent, commissionVatPercentSnapshot: 20,
      settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    while (Date.now() <= observation.firstObservedDeliveredAt.getTime()) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return { allocationId, saleId, observation, amountMinor };
  }

  async function baseFixture(capacityMinor = 8800, obligationMinor = 1000,
    kind: 'adjustment' | 'debt' = 'adjustment') {
    const vendorId = next('vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const original = await makeSale(vendorId, 10000, new Date('2026-01-01T00:00:00.000Z'));
    const source = await makeRefund(vendorId, original, obligationMinor, kind);
    const capacity = await makeSale(vendorId, capacityMinor, new Date('2026-01-02T00:00:00.000Z'));
    const batchId = await makeBatch(vendorId, [capacity]);
    const requestId = next('request');
    const input = { vendorId, currency: 'TRY', payoutBatchId: batchId, requestId, actorId: 'r1-test-actor' };
    return { vendorId, original, source, capacity, batchId, input };
  }

  async function r1MonetaryFixture(capacityMinor = 100000, refundMinor = 20000,
    originalSaleMinor = 30000) {
    const vendorId = next('r1-monetary-vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const original = await makeSale(vendorId, originalSaleMinor, new Date('2026-01-01T00:00:00.000Z'), 0);
    const capacity = await makeEligibleUnsettledSale(vendorId, capacityMinor, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [capacity.allocationId], asOfDate: new Date() });
    expect(draft.lines.map((line) => line.financeLedgerEntryId)).toEqual([capacity.saleId]);
    await approveSettlement(draft.id, 'r1-monetary-admin');
    const refund = await makeRefund(vendorId, original, refundMinor);
    const prepared = await prepareR1Payout({ vendorId }, 'r1-monetary-admin', next('request'));
    return { vendorId, original, capacity, refund, draft, prepared };
  }

  async function refundForEligibleSale(vendorId: string,
    sale: Awaited<ReturnType<typeof makeEligibleUnsettledSale>>, refundMinor: number) {
    const allocation = await db.vendorAllocation.findUniqueOrThrow({ where: { id: sale.allocationId } });
    return makeRefund(vendorId, {
      orderId: allocation.sourceShopifyOrderId, allocationId: sale.allocationId,
      saleId: sale.saleId, approvalId: '', lineId: '',
      amountMinor: sale.amountMinor, commissionPercent: 0,
    }, refundMinor);
  }

  it('reserves exact 880 from 8800 without changing payout or adjustment money; retry is idempotent', async () => {
    const fixture = await baseFixture();
    const beforeBatch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    const beforeAdjustment = await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } });
    const first = await reserve(fixture.input);
    expect(first.writesPerformed).toBe(true);
    expect(first.claims).toMatchObject([{ sourceType: 'REFUND_ADJUSTMENT',
      settlementApprovalId: fixture.capacity.approvalId, reservedAmountMinor: 880, status: 'RESERVED' }]);
    const second = await reserve(fixture.input);
    expect(second.writesPerformed).toBe(false);
    expect(second.claims.map((claim) => claim.id)).toEqual(first.claims.map((claim) => claim.id));
    expect(await db.payoutOffsetClaimEvent.count({ where: { payoutOffsetClaimId: first.claims[0].id } })).toBe(1);
    expect(await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).toEqual(beforeBatch);
    expect(await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } })).toEqual(beforeAdjustment);
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0].unreservedAmountMinor).toBe(0);
  });

  it('limits a verified 880 obligation to 440 capacity, retaining 440 unreserved', async () => {
    const fixture = await baseFixture(440);
    const result = await reserve(fixture.input);
    expect(result.claims.map((claim) => claim.reservedAmountMinor)).toEqual([440]);
    const diagnostic = await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' });
    expect(diagnostic.sources[0]).toMatchObject({ originalAmountMinor: 880,
      remainingAmountMinor: 880, activeReservationMinor: 440, unreservedAmountMinor: 440 });
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).netAmount.toString()).toBe('4.4');
  });

  it('uses oldest approved capacity before a newer approval and preserves exact source lineage', async () => {
    const fixture = await baseFixture(440);
    const later = await makeSale(fixture.vendorId, 880, new Date('2026-01-03T00:00:00.000Z'));
    await db.payoutBatchLine.create({ data: {
      payoutBatchId: fixture.batchId, financeLedgerEntryId: later.saleId,
      settlementApprovalLineId: later.lineId, amountSnapshot: '8.80',
    } });
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: { netAmount: '13.20' } });
    const result = await reserve(fixture.input);
    expect(result.claims.map((claim) => [claim.settlementApprovalId, claim.reservedAmountMinor]))
      .toEqual([[fixture.capacity.approvalId, 440], [later.approvalId, 440]]);
  });

  it('serializes competing requests so one source cannot be oversubscribed', async () => {
    const fixture = await baseFixture();
    const results = await Promise.allSettled([
      reserve(fixture.input), reserve({ ...fixture.input, requestId: next('other-request') }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await db.payoutOffsetClaim.aggregate({ where: { settlementRefundAdjustmentId: fixture.source.sourceId },
      _sum: { reservedAmountMinor: true } })).toMatchObject({ _sum: { reservedAmountMinor: 880 } });
  });

  it('rejects direct REFUND and exact VendorDebt conflict without persisting a claim', async () => {
    const fixture = await baseFixture();
    await db.settlementApprovalLine.create({ data: {
      settlementApprovalId: fixture.original.approvalId,
      financeLedgerEntryId: fixture.source.refundLedgerId,
      lineType: 'REFUND', amountMinor: 1000, commissionMinor: 100,
      commissionVatMinor: 20, payableImpactMinor: -880, sourceSnapshotJson: {},
    } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_OFFSET_AUTHORITY_NOT_VERIFIED');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('rejects a refund-linked debt competing with the same exact adjustment ledger', async () => {
    const fixture = await baseFixture();
    await db.vendorBalanceEvent.create({ data: {
      vendorId: fixture.vendorId, currency: 'TRY', type: 'VENDOR_DEBT_CREATED',
      amountMinor: -880, sourceType: 'shopify_refund', sourceId: fixture.source.refundRecordId,
      refundRecordId: fixture.source.refundRecordId,
      financeLedgerEntryId: fixture.source.refundLedgerId,
      idempotencyKey: next('conflicting-debt'),
    } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_OFFSET_AUTHORITY_NOT_VERIFIED');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('fails closed for aggregate historical debt and unchanged normal payout amount', async () => {
    const fixture = await baseFixture(8800, 1000, 'debt');
    await db.vendorBalanceEvent.create({ data: {
      vendorId: fixture.vendorId, currency: 'TRY', type: 'VENDOR_DEBT_OFFSET', amountMinor: 100,
      sourceType: 'payout_batch', sourceId: fixture.batchId, payoutBatchId: fixture.batchId,
      idempotencyKey: next('legacy-offset'),
    } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_AGGREGATE_DEBT_OFFSET_CONFLICT');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).netAmount.toString()).toBe('88');
  });

  it('reserves an exact unconsumed refund debt but leaves its balance event untouched', async () => {
    const fixture = await baseFixture(8800, 1000, 'debt');
    const debt = await db.vendorBalanceEvent.findUniqueOrThrow({ where: { id: fixture.source.sourceId } });
    const result = await reserve(fixture.input);
    expect(result.claims).toMatchObject([{ sourceType: 'VENDOR_DEBT', vendorDebtOriginEventId: debt.id,
      reservedAmountMinor: 880 }]);
    expect(await db.vendorBalanceEvent.findUniqueOrThrow({ where: { id: debt.id } })).toEqual(debt);
  });

  it('rolls back a failed request with inconsistent approved payout capacity', async () => {
    const fixture = await baseFixture();
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: { netAmount: '99.00' } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_PAYOUT_BASE_DOES_NOT_MATCH_APPROVED_AUTHORITY');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('carries the exact unreserved 440 to a later distinct payout without exceeding 880 total', async () => {
    const fixture = await baseFixture(440);
    await reserve(fixture.input);
    const later = await makeSale(fixture.vendorId, 440, new Date('2026-01-03T00:00:00.000Z'));
    const laterBatchId = await makeBatch(fixture.vendorId, [later]);
    const result = await reserve({ ...fixture.input, payoutBatchId: laterBatchId, requestId: next('request') });
    expect(result.claims).toMatchObject([{ settlementApprovalId: later.approvalId, reservedAmountMinor: 440 }]);
    const claims = await db.payoutOffsetClaim.findMany({ where: {
      settlementRefundAdjustmentId: fixture.source.sourceId, status: 'RESERVED',
    } });
    expect(claims.map((claim) => claim.reservedAmountMinor).sort()).toEqual([440, 440]);
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0].unreservedAmountMinor).toBe(0);
  });

  it('orders two distinct verified refund sources by accepted evidence time', async () => {
    const fixture = await baseFixture(1000);
    await new Promise((resolve) => setTimeout(resolve, 3));
    const second = await makeRefund(fixture.vendorId, fixture.original);
    const firstTime = (await db.refundEvidenceSnapshot.findUniqueOrThrow({
      where: { refundFinanceLedgerEntryId: fixture.source.refundLedgerId },
    })).capturedAt;
    const secondTime = (await db.refundEvidenceSnapshot.findUniqueOrThrow({
      where: { refundFinanceLedgerEntryId: second.refundLedgerId },
    })).capturedAt;
    expect(secondTime.getTime()).toBeGreaterThan(firstTime.getTime());
    const result = await reserve(fixture.input);
    expect(result.claims.map((claim) => [claim.settlementRefundAdjustmentId, claim.reservedAmountMinor]))
      .toEqual([[fixture.source.sourceId, 880], [second.sourceId, 120]]);
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources
      .map((source) => [source.sourceId, source.unreservedAmountMinor]))
      .toEqual([[fixture.source.sourceId, 0], [second.sourceId, 760]]);
  });

  it('orders a verified refund debt and later adjustment without merging their authorities', async () => {
    const fixture = await baseFixture(1000, 1000, 'debt');
    await new Promise((resolve) => setTimeout(resolve, 3));
    const secondOriginal = await makeSale(fixture.vendorId, 10000, new Date('2026-01-01T01:00:00.000Z'));
    const second = await makeRefund(fixture.vendorId, secondOriginal);
    const result = await reserve(fixture.input);
    expect(result.claims.map((claim) => [claim.sourceType, claim.reservedAmountMinor]))
      .toEqual([['VENDOR_DEBT', 880], ['REFUND_ADJUSTMENT', 120]]);
    expect(result.claims[0].vendorDebtOriginEventId).toBe(fixture.source.sourceId);
    expect(result.claims[1].settlementRefundAdjustmentId).toBe(second.sourceId);
  });

  it('rejects foreign vendor, currency and a reused request identity', async () => {
    const fixture = await baseFixture();
    const otherVendor = next('vendor');
    await db.vendor.create({ data: { id: otherVendor, name: otherVendor } });
    await expect(reserve({ ...fixture.input, vendorId: otherVendor })).rejects.toThrow('R1_PAYOUT_BATCH_NOT_ELIGIBLE');
    await expect(reserve({ ...fixture.input, currency: 'USD' })).rejects.toThrow('R1_PAYOUT_BATCH_NOT_ELIGIBLE');
    await reserve(fixture.input);
    const later = await makeSale(fixture.vendorId, 880, new Date('2026-01-03T00:00:00.000Z'));
    const laterBatch = await makeBatch(fixture.vendorId, [later]);
    await expect(reserve({ ...fixture.input, payoutBatchId: laterBatch })).rejects
      .toThrow('R1_RESERVATION_IDEMPOTENCY_CONFLICT');
  });

  it('fails closed for missing accepted refund evidence and a contradictory amount', async () => {
    const fixture = await baseFixture();
    await db.refundEvidenceSnapshot.delete({ where: { refundFinanceLedgerEntryId: fixture.source.refundLedgerId } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_OFFSET_AUTHORITY_NOT_VERIFIED');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
    const other = await baseFixture();
    await db.settlementRefundAdjustment.update({ where: { id: other.source.sourceId }, data: {
      amountMinor: 900, originalAmountMinor: 900, remainingAmountMinor: 900,
    } });
    await expect(reserve(other.input)).rejects.toThrow('R1_SOURCE_AMOUNT_DIFFERS_FROM_FROZEN_REFUND_EVIDENCE');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: other.vendorId } })).toBe(0);
  });

  it('does not reserve or modify money when no approved payout capacity remains', async () => {
    const fixture = await baseFixture(0);
    const result = await reserve(fixture.input);
    expect(result).toMatchObject({ writesPerformed: false, claims: [] });
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0].unreservedAmountMinor).toBe(880);
  });

  it('rejects PAID payout history and never rewrites its approved source', async () => {
    const fixture = await baseFixture();
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: {
      status: 'PAID', paidAt: new Date(), paymentReference: next('eft-reference'),
    } });
    const beforeBatch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    const beforeApproval = await db.settlementApproval.findUniqueOrThrow({ where: { id: fixture.capacity.approvalId } });
    await expect(reserve(fixture.input)).rejects.toThrow('R1_PAYOUT_BATCH_NOT_ELIGIBLE');
    expect(await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).toEqual(beforeBatch);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: fixture.capacity.approvalId } })).toEqual(beforeApproval);
  });

  it('does not reserve against the adjustment origin approval itself', async () => {
    const fixture = await baseFixture();
    const originBatch = await makeBatch(fixture.vendorId, [fixture.original]);
    await expect(reserve({ ...fixture.input, payoutBatchId: originBatch, requestId: next('request') }))
      .rejects.toThrow('R1_REFUND_ADJUSTMENT_ORIGIN_NOT_ELIGIBLE_FOR_THIS_PAYOUT');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('fails closed when an older unblocked approved settlement was omitted from payout capacity', async () => {
    const fixture = await baseFixture();
    await makeSale(fixture.vendorId, 440, new Date('2026-01-01T12:00:00.000Z'));
    await expect(reserve(fixture.input)).rejects
      .toThrow('R1_OLDER_APPROVED_SETTLEMENT_ELIGIBILITY_UNKNOWN');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('does not treat a PAID ledger flag alone as proof of a historical PAID payout', async () => {
    const fixture = await baseFixture();
    const older = await makeSale(fixture.vendorId, 440, new Date('2026-01-01T12:00:00.000Z'));
    await db.financeLedgerEntry.update({ where: { id: older.saleId }, data: { payoutStatus: 'PAID' } });
    await expect(reserve(fixture.input)).rejects
      .toThrow('R1_OLDER_APPROVED_SETTLEMENT_ELIGIBILITY_UNKNOWN');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('does not silently skip an older approved settlement with no ledger lines', async () => {
    const fixture = await baseFixture();
    await db.settlementApproval.create({ data: {
      vendorId: fixture.vendorId, currency: 'TRY', status: 'APPROVED',
      approvedAt: new Date('2026-01-01T12:00:00.000Z'),
      grossSalesMinor: 0, refundTotalMinor: 0, commissionMinor: 0,
      commissionVatMinor: 0, netPayableMinor: 100, sourceSnapshotJson: {},
    } });
    await expect(reserve(fixture.input)).rejects
      .toThrow('R1_OLDER_APPROVED_SETTLEMENT_ELIGIBILITY_UNKNOWN');
    expect(await db.payoutOffsetClaim.count({ where: { vendorId: fixture.vendorId } })).toBe(0);
  });

  it('settlement consumes only the 440 unreserved adjustment slice after a 440 payout reservation', async () => {
    const fixture = await baseFixture(440);
    await reserve(fixture.input);
    const newSale = await makeEligibleUnsettledSale(fixture.vendorId);
    const draft = await createDraft({ vendorId: fixture.vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [newSale.allocationId], asOfDate: new Date() });
    expect(draft.lines.some((line) => line.financeLedgerEntryId === newSale.saleId)).toBe(true);
    const applications = await db.settlementRefundAdjustmentApplication.findMany({
      where: { settlementApprovalId: draft.id, settlementRefundAdjustmentId: fixture.source.sourceId,
        status: 'ACTIVE' },
    });
    expect(applications.map((application) => application.amountMinor)).toEqual([440]);
    const adjustment = await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } });
    expect(adjustment).toMatchObject({ originalAmountMinor: 880, appliedAmountMinor: 440, remainingAmountMinor: 440 });
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0])
      .toMatchObject({ activeReservationMinor: 440, unreservedAmountMinor: 0 });
  });

  it('concurrent settlement and payout reservation never consume more than one 880 adjustment', async () => {
    const fixture = await baseFixture(440);
    const newSale = await makeEligibleUnsettledSale(fixture.vendorId);
    const results = await Promise.allSettled([
      reserve(fixture.input),
      createDraft({ vendorId: fixture.vendorId, candidateScope: 'selected_allocations',
        selectedAllocationIds: [newSale.allocationId], asOfDate: new Date() }),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    for (const [index, result] of results.entries()) {
      if (result.status !== 'rejected') continue;
      expect(result.reason).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
        if (result.reason.code === 'P2034') expect(result.reason.code).toBe('P2034');
        else expect(result.reason).toMatchObject({ code: 'P2010', meta: {
          driverAdapterError: { cause: { kind: 'TransactionWriteConflict', originalCode: '40001' } },
        } });
      // Serializable conflicts are retried by the caller, never treated as
      // proof that both routes consumed the same adjustment.
      if (index === 0) {
        try {
          await reserve(fixture.input);
        } catch (retryError) {
          expect(String(retryError)).toMatch(
            /R1_OLDER_APPROVED_SETTLEMENT_ELIGIBILITY_UNKNOWN|R1_OFFSET_AUTHORITY_NOT_VERIFIED/,
          );
        }
      } else await createDraft({ vendorId: fixture.vendorId, candidateScope: 'selected_allocations',
        selectedAllocationIds: [newSale.allocationId], asOfDate: new Date() });
    }
    const adjustment = await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } });
    const reserved = await db.payoutOffsetClaim.aggregate({
      where: { settlementRefundAdjustmentId: fixture.source.sourceId, status: 'RESERVED' },
      _sum: { reservedAmountMinor: true },
    });
    expect(adjustment.appliedAmountMinor + (reserved._sum.reservedAmountMinor ?? 0)).toBeLessThanOrEqual(880);
    expect(adjustment.originalAmountMinor).toBe(880);
  });

  it('releases a DRAFT reservation atomically with exact actor and immutable audit, without changing money', async () => {
    const fixture = await baseFixture();
    const reserved = await reserve(fixture.input);
    const beforeAdjustment = await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } });
    const beforeBatch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    await expect(markReview(fixture.batchId)).rejects.toThrow('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('DRAFT');

    const cancelled = await cancelPayout(fixture.batchId, 'r1-cancelling-admin');
    expect(cancelled.status).toBe('cancelled');
    const claim = await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reserved.claims[0].id } });
    expect(claim).toMatchObject({ status: 'RELEASED', releasedBy: 'r1-cancelling-admin',
      reservedAmountMinor: 880, vendorId: fixture.vendorId, currency: 'TRY', payoutBatchId: fixture.batchId });
    expect(claim.releasedAt).toBeInstanceOf(Date);
    expect(await db.payoutOffsetClaimEvent.findMany({ where: { payoutOffsetClaimId: claim.id },
      orderBy: { occurredAt: 'asc' }, select: { eventType: true, actorId: true, occurredAt: true } }))
      .toEqual([{ eventType: 'RESERVED', actorId: fixture.input.actorId, occurredAt: claim.reservedAt },
        { eventType: 'RELEASED', actorId: 'r1-cancelling-admin', occurredAt: claim.releasedAt }]);
    expect(await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: fixture.source.sourceId } }))
      .toEqual(beforeAdjustment);
    const afterBatch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    expect(afterBatch.netAmount).toEqual(beforeBatch.netAmount);
    expect(afterBatch.paidAt).toBeNull();
    expect(afterBatch.paymentReference).toBeNull();
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0])
      .toMatchObject({ activeReservationMinor: 0, unreservedAmountMinor: 880 });
    await expect(cancelPayout(fixture.batchId, 'r1-cancelling-admin'))
      .rejects.toThrow('Payout batch could not be cancelled because its status changed.');
    expect(await db.payoutOffsetClaimEvent.count({ where: { payoutOffsetClaimId: claim.id } })).toBe(2);

    const replacementBatchId = await makeBatch(fixture.vendorId, [fixture.capacity]);
    const replacement = await reserve({ ...fixture.input, payoutBatchId: replacementBatchId,
      requestId: next('replacement-request') });
    expect(replacement.claims.map((item) => item.reservedAmountMinor)).toEqual([880]);
  });

  it('rolls back DRAFT cancellation if a reserved claim cannot be released', async () => {
    const fixture = await baseFixture();
    const reserved = await reserve(fixture.input);
    await expect(cancelPayout(fixture.batchId)).rejects.toThrow('R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED');
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('DRAFT');
    expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reserved.claims[0].id } })).status)
      .toBe('RESERVED');
    expect(await db.payoutOffsetClaimEvent.count({ where: { payoutOffsetClaimId: reserved.claims[0].id } })).toBe(1);
  });

  it('releases claims in the existing Financial Correction DRAFT cancellation transaction', async () => {
    const fixture = await baseFixture();
    const reserved = await reserve(fixture.input);
    const cancelledAt = new Date();
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      await cancelDraftWithClient(tx, fixture.batchId, cancelledAt, 'r1-correction-admin');
    });
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('CANCELLED');
    expect(await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reserved.claims[0].id } }))
      .toMatchObject({ status: 'RELEASED', releasedBy: 'r1-correction-admin', releasedAt: cancelledAt });
  });

  it('never releases a FINALIZED claim or cancels its DRAFT payout', async () => {
    const fixture = await baseFixture();
    const reserved = await reserve(fixture.input);
    await db.payoutOffsetClaim.update({ where: { id: reserved.claims[0].id }, data: {
      status: 'FINALIZED', finalizedBy: 'r1-test-finalizer', finalizedAt: new Date(),
    } });
    await expect(cancelPayout(fixture.batchId, 'r1-cancelling-admin'))
      .rejects.toThrow('R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED');
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('DRAFT');
    expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reserved.claims[0].id } })).status)
      .toBe('FINALIZED');
  });

  it('rejects unsupported REVIEW payment with an active claim and preserves PAID protections', async () => {
    const fixture = await baseFixture();
    await reserve(fixture.input);
    // A legacy/manual status mutation is deliberately simulated; the live REVIEW service rejects it above.
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: { status: 'REVIEW' } });
    await expect(markPaid(fixture.batchId, { paidAt: new Date().toISOString() }, 'r1-paying-admin'))
      .rejects.toThrow('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');
    await expect(cancelPayout(fixture.batchId, 'r1-cancelling-admin'))
      .rejects.toThrow('REVIEW_GENERAL_CANCELLATION_FORBIDDEN');
    await expect(db.$transaction((tx) => cancelReviewWithClient(tx, fixture.batchId, new Date())))
      .rejects.toThrow('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');
    const batch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    expect(batch.status).toBe('REVIEW');
    expect(batch.paidAt).toBeNull();
    expect((await db.payoutOffsetClaim.findMany({ where: { payoutBatchId: fixture.batchId } }))
      .map((claim) => claim.status)).toEqual(['RESERVED']);
  });

  it('serializes concurrent DRAFT cancellation and reservation without stranded active claims', async () => {
    const fixture = await baseFixture();
    const outcomes = await Promise.allSettled([
      reserve(fixture.input), cancelPayout(fixture.batchId, 'r1-cancelling-admin'),
    ]);
    expect(outcomes[1].status).toBe('fulfilled');
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('CANCELLED');
    expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: fixture.batchId, status: 'RESERVED' } }))
      .toBe(0);
  });

  it('makes a released adjustment slice available to settlement only once', async () => {
    const fixture = await baseFixture();
    const reserved = await reserve(fixture.input);
    await cancelPayout(fixture.batchId, 'r1-cancelling-admin');
    const future = await makeEligibleUnsettledSale(fixture.vendorId);
    const draft = await createDraft({ vendorId: fixture.vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [future.allocationId], asOfDate: new Date() });
    expect(draft.lines.some((line) => line.financeLedgerEntryId === future.saleId)).toBe(true);
    const applications = await db.settlementRefundAdjustmentApplication.findMany({
      where: { settlementApprovalId: draft.id, settlementRefundAdjustmentId: fixture.source.sourceId,
        status: 'ACTIVE' },
    });
    expect(applications.map((application) => application.amountMinor)).toEqual([880]);
    expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reserved.claims[0].id } })).status)
      .toBe('RELEASED');
    expect((await reconcile({ vendorId: fixture.vendorId, currency: 'TRY' })).sources[0])
      .toMatchObject({ originalAmountMinor: 880, remainingAmountMinor: 0, activeReservationMinor: 0 });
  });

  it('persists the Admin-attested bank EFT instant separately from Mark Paid request time', async () => {
    const vendorId = next('eft-vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const sale = await makeEligibleUnsettledSale(vendorId);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [sale.allocationId], asOfDate: new Date() });
    expect(draft.lines.map((line) => line.financeLedgerEntryId)).toEqual([sale.saleId]);
    await approveSettlement(draft.id, 'r1-eft-admin');
    const payout = await preparePayout({ vendorId }, 'r1-eft-admin');
    await markReview(payout.id);
    const declared = new Date(Date.now() - 1_000).toISOString().replace('Z', '+00:00');
    const requestTime = new Date().toISOString();
    const paid = await markPaid(payout.id, { paidAt: requestTime,
      eftDeclaredAt: declared, paymentReference: 'TEST-BANK-REF' }, 'r1-eft-admin');
    const persisted = await db.payoutBatch.findUniqueOrThrow({ where: { id: payout.id } });
    expect(paid.status).toBe('paid');
    expect(persisted).toMatchObject({
      status: 'PAID', paidAt: new Date(requestTime), paidByUserId: 'r1-eft-admin',
      eftExecutedAt: new Date(declared), eftDeclaredAt: declared,
      eftAttestedByUserId: 'r1-eft-admin', paymentReference: 'TEST-BANK-REF',
    });
    expect(persisted.eftAttestedAt).toBeInstanceOf(Date);
    expect(persisted.eftAttestedAt!.getTime()).toBeGreaterThanOrEqual(persisted.eftExecutedAt!.getTime());
    expect(persisted.eftExecutedAt).not.toEqual(persisted.paidAt);
    expect(Number(persisted.netAmount)).toBe(Number(payout.netAmount));
    expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: payout.id } })).toBe(0);
    await expect(db.payoutBatch.update({ where: { id: payout.id }, data: {
      eftExecutedAt: new Date(persisted.eftExecutedAt!.getTime() - 1_000),
    } })).rejects.toThrow('Payout EFT attestation is immutable');
  });

  it('prepares 1000 approved payable with exact 200 refund offset and finalizes 800 actual EFT once', async () => {
    const { capacity, refund, prepared } = await r1MonetaryFixture();
    expect(refund.amountMinor).toBe(20000);
    expect(prepared).toMatchObject({ approvedBaseMinor: 100000, offsetMinor: 20000,
      netCashMinor: 80000 });
    expect(prepared.claims).toHaveLength(1);
    expect(prepared.claims[0]).toMatchObject({ sourceType: 'REFUND_ADJUSTMENT',
      settlementRefundAdjustmentId: refund.sourceId, reservedAmountMinor: 20000 });
    const review = await markR1Review(prepared.payoutBatchId);
    expect(review.status).toBe('review');
    const declared = new Date(Date.now() - 1_000).toISOString().replace('Z', '+00:00');
    const paid = await markR1Paid(prepared.payoutBatchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: declared,
      paymentReference: next('bank-reference'),
    }, 'r1-monetary-admin', 80000);
    expect(paid.status).toBe('paid');
    const [batch, claim, adjustment] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId }, include: { lines: true } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id }, include: { events: true } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
    ]);
    expect(batch).toMatchObject({ status: 'PAID', r1OffsetTotalMinor: 20000,
      eftAmountMinor: 80000 });
    expect(Number(batch.netAmount)).toBe(800);
    expect(batch.lines.map((line) => line.financeLedgerEntryId)).toEqual([capacity.saleId]);
    expect(claim.status).toBe('FINALIZED');
    expect(claim.events.map((event) => event.eventType)).toEqual(['RESERVED', 'FINALIZED']);
    expect(adjustment).toMatchObject({ appliedAmountMinor: 20000, remainingAmountMinor: 0,
      status: 'APPLIED' });
    await expect(markR1Paid(prepared.payoutBatchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: declared,
    }, 'r1-monetary-admin', 80000)).rejects.toThrow();
  });

  it('finalizes separate exact refund adjustment and paid-sale debt without aggregate duplication', async () => {
    const vendorId = next('mixed-vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const historicalDebtSale = await makeSale(vendorId, 10000,
      new Date('2026-01-01T00:00:00.000Z'), 0);
    const historicalAdjustmentSale = await makeSale(vendorId, 10000,
      new Date('2026-01-02T00:00:00.000Z'), 0);
    const capacity = await makeEligibleUnsettledSale(vendorId, 30000, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [capacity.allocationId], asOfDate: new Date() });
    expect(draft.lines.map((line) => line.financeLedgerEntryId)).toEqual([capacity.saleId]);
    await approveSettlement(draft.id, 'r1-mixed-admin');
    const debt = await makeRefund(vendorId, historicalDebtSale, 10000, 'debt');
    const adjustment = await makeRefund(vendorId, historicalAdjustmentSale, 5000);
    const prepared = await prepareR1Payout({ vendorId }, 'r1-mixed-admin', next('mixed-request'));
    expect(prepared).toMatchObject({ approvedBaseMinor: 30000, offsetMinor: 15000,
      netCashMinor: 15000 });
    expect(prepared.claims.map((claim) => [claim.sourceType, claim.reservedAmountMinor]).sort())
      .toEqual([['REFUND_ADJUSTMENT', 5000], ['VENDOR_DEBT', 10000]].sort());
    await markR1Review(prepared.payoutBatchId);
    const eftAt = new Date(Date.now() - 1000);
    await markR1Paid(prepared.payoutBatchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftAt.toISOString(),
      paymentReference: next('mixed-bank-reference'),
    }, 'r1-mixed-admin', 15000);
    const [batch, adjustmentAfter, debtOffset, debtClaim] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: adjustment.sourceId } }),
      db.vendorBalanceEvent.findMany({ where: { payoutBatchId: prepared.payoutBatchId,
        type: 'VENDOR_DEBT_OFFSET' } }),
      db.payoutOffsetClaim.findFirstOrThrow({ where: { payoutBatchId: prepared.payoutBatchId,
        sourceType: 'VENDOR_DEBT' } }),
    ]);
    expect(batch).toMatchObject({ status: 'PAID', eftAmountMinor: 15000,
      r1OffsetTotalMinor: 15000 });
    expect(adjustmentAfter).toMatchObject({ appliedAmountMinor: 5000,
      remainingAmountMinor: 0, status: 'APPLIED' });
    expect(debtOffset).toHaveLength(1);
    expect(debtOffset[0]).toMatchObject({ amountMinor: 10000,
      sourceType: 'r1_payout_offset_claim', sourceId: debtClaim.id });
    expect(debtClaim).toMatchObject({ status: 'FINALIZED',
      vendorDebtOriginEventId: debt.sourceId });
  });

  it('rolls back adjustment consumption and Mark Paid when exact claim finalization fails', async () => {
    const { refund, prepared } = await r1MonetaryFixture();
    await markR1Review(prepared.payoutBatchId);
    await db.$executeRawUnsafe(`CREATE FUNCTION "r1_test_fail_finalization"() RETURNS trigger AS $$
      BEGIN IF NEW."status" = 'FINALIZED' THEN
        RAISE EXCEPTION 'TEST_R1_FINALIZATION_FAILURE';
      END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER "r1_test_fail_finalization_trigger"
      BEFORE UPDATE ON "PayoutOffsetClaim" FOR EACH ROW
      EXECUTE FUNCTION "r1_test_fail_finalization"()`);
    try {
      const eftAt = new Date(Date.now() - 1000);
      await expect(markR1Paid(prepared.payoutBatchId, {
        paidAt: new Date().toISOString(), eftDeclaredAt: eftAt.toISOString(),
        paymentReference: next('rollback-bank-reference'),
      }, 'r1-monetary-admin', 80000)).rejects.toThrow('TEST_R1_FINALIZATION_FAILURE');
      const [batch, claim, adjustment] = await Promise.all([
        db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
        db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }),
        db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      ]);
      expect(batch).toMatchObject({ status: 'REVIEW', paidAt: null, eftAmountMinor: null });
      expect(claim.status).toBe('RESERVED');
      expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
        remainingAmountMinor: 20000 });
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER "r1_test_fail_finalization_trigger" ON "PayoutOffsetClaim"');
      await db.$executeRawUnsafe('DROP FUNCTION "r1_test_fail_finalization"()');
    }
  });

  it('finalizes an exact R1 claim once under two concurrent Mark Paid attempts', async () => {
    const { refund, prepared } = await r1MonetaryFixture();
    await markR1Review(prepared.payoutBatchId);
    const eftAt = new Date(Date.now() - 1000);
    const input = { paidAt: new Date().toISOString(), eftDeclaredAt: eftAt.toISOString(),
      paymentReference: next('concurrent-bank-reference') };
    const outcomes = await Promise.allSettled([
      markR1Paid(prepared.payoutBatchId, input, 'r1-monetary-admin', 80000),
      markR1Paid(prepared.payoutBatchId, input, 'r1-monetary-admin', 80000),
    ]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const [batch, claim, adjustment, events] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.settlementRefundAdjustmentEvent.findMany({ where: {
        settlementRefundAdjustmentId: refund.sourceId,
        eventType: 'APPLIED',
      } }),
    ]);
    expect(batch).toMatchObject({ status: 'PAID', eftAmountMinor: 80000 });
    expect(claim.status).toBe('FINALIZED');
    expect(adjustment).toMatchObject({ appliedAmountMinor: 20000,
      remainingAmountMinor: 0 });
    expect(events.filter((event) => (event.metadataJson as { route?: string })?.route ===
      'R1_PAYOUT_OFFSET')).toHaveLength(1);
  });

  it('records an already sent 800 EFT while retaining an exact later 100 refund obligation', async () => {
    const { vendorId, capacity, prepared } = await r1MonetaryFixture();
    await markR1Review(prepared.payoutBatchId);
    const eftExecutedAt = new Date();
    while (Date.now() <= eftExecutedAt.getTime()) await new Promise((resolve) => setTimeout(resolve, 1));
    const missed = await refundForEligibleSale(vendorId, capacity, 10000);
    expect(missed.amountMinor).toBe(10000);
    const paid = await markR1Paid(prepared.payoutBatchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftExecutedAt.toISOString(),
      paymentReference: next('sent-bank-reference'),
    }, 'r1-monetary-admin', 80000);
    expect(paid.status).toBe('paid');
    const [batch, lateAdjustment, evidence, missedAudit, claim] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: missed.sourceId } }),
      db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { refundFinanceLedgerEntryId: missed.refundLedgerId } }),
      db.payoutR1MissedRefundReconciliation.findUniqueOrThrow({ where: {
        payoutBatchId_refundFinanceLedgerEntryId: {
          payoutBatchId: prepared.payoutBatchId, refundFinanceLedgerEntryId: missed.refundLedgerId,
        },
      } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }),
    ]);
    expect(batch).toMatchObject({ status: 'PAID', eftAmountMinor: 80000, r1OffsetTotalMinor: 20000 });
    expect(Number(batch.netAmount)).toBe(800);
    expect(evidence.capturedAt.getTime()).toBeGreaterThan(eftExecutedAt.getTime());
    expect(lateAdjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
      remainingAmountMinor: 10000 });
    expect(missedAudit).toMatchObject({ vendorId, refundFinanceLedgerEntryId: missed.refundLedgerId,
      settlementRefundAdjustmentId: missed.sourceId, outstandingAmountMinor: 10000,
      eftExecutedAt });
    expect(claim.status).toBe('FINALIZED');
    expect(await db.vendorBalanceEvent.count({ where: { financeLedgerEntryId: missed.refundLedgerId,
      type: 'VENDOR_DEBT_OFFSET' } })).toBe(0);
  });

  it('records the actual sent EFT even when a later accepted refund preceded that EFT', async () => {
    const { vendorId, capacity, prepared } = await r1MonetaryFixture();
    await markR1Review(prepared.payoutBatchId);
    const missed = await refundForEligibleSale(vendorId, capacity, 10000);
    const evidence = await db.refundEvidenceSnapshot.findUniqueOrThrow({
      where: { refundFinanceLedgerEntryId: missed.refundLedgerId },
    });
    while (Date.now() <= evidence.capturedAt.getTime()) await new Promise((resolve) => setTimeout(resolve, 1));
    const eftExecutedAt = new Date();
    const paid = await markR1Paid(prepared.payoutBatchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftExecutedAt.toISOString(),
      paymentReference: next('already-sent-bank-reference'),
    }, 'r1-monetary-admin', 80000);
    expect(paid.status).toBe('paid');
    const [batch, adjustment, audit] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: missed.sourceId } }),
      db.payoutR1MissedRefundReconciliation.findUniqueOrThrow({ where: {
        payoutBatchId_refundFinanceLedgerEntryId: {
          payoutBatchId: prepared.payoutBatchId, refundFinanceLedgerEntryId: missed.refundLedgerId,
        },
      } }),
    ]);
    expect(evidence.capturedAt.getTime()).toBeLessThan(eftExecutedAt.getTime());
    expect(batch.eftAmountMinor).toBe(80000);
    expect(Number(batch.netAmount)).toBe(800);
    expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
      remainingAmountMinor: 10000 });
    expect(audit).toMatchObject({ acceptedAt: evidence.capturedAt,
      eftExecutedAt, outstandingAmountMinor: 10000 });
  });

  it('requires active Admin unsent-EFT attestation before REVIEW cancellation and releases exact claims', async () => {
    const { vendorId, refund, prepared } = await r1MonetaryFixture();
    const adminId = next('admin');
    await db.user.create({ data: { id: adminId, email: `${adminId}@example.test`,
      name: 'R1 test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await expect(cancelR1Review({ payoutBatchId: prepared.payoutBatchId, actorUserId: adminId,
      reason: 'Verified no bank transfer was sent', confirmEftNotSent: false,
    })).rejects.toThrow('R1_REVIEW_EFT_NOT_SENT_ATTESTATION_REQUIRED');
    expect(await db.payoutR1ReviewCancellationAttestation.count({ where: {
      payoutBatchId: prepared.payoutBatchId,
    } })).toBe(0);
    const cancelled = await cancelR1Review({ payoutBatchId: prepared.payoutBatchId,
      actorUserId: adminId, reason: 'Verified no bank transfer was sent', confirmEftNotSent: true });
    expect(cancelled.status).toBe('cancelled');
    const [batch, claim, adjustment, attestation] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id }, include: { events: true } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.payoutR1ReviewCancellationAttestation.findUniqueOrThrow({ where: {
        payoutBatchId: prepared.payoutBatchId,
      } }),
    ]);
    expect(batch).toMatchObject({ status: 'CANCELLED', paidAt: null, eftExecutedAt: null });
    expect(claim.status).toBe('RELEASED');
    expect(claim.events.map((event) => event.eventType)).toEqual(['RESERVED', 'RELEASED']);
    expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
      remainingAmountMinor: 20000 });
    expect(attestation).toMatchObject({ actorUserId: adminId,
      frozenNetMinor: 80000, frozenOffsetMinor: 20000, confirmedEftNotSent: true });
    await expect(db.payoutR1ReviewCancellationAttestation.update({ where: { id: attestation.id },
      data: { reason: 'rewritten' } })).rejects.toThrow('immutable');
    await expect(cancelR1Review({ payoutBatchId: prepared.payoutBatchId, actorUserId: adminId,
      reason: 'retry', confirmEftNotSent: true })).rejects.toThrow();
    const reprepared = await prepareR1Payout({ vendorId }, adminId, next('reprepare-request'));
    expect(reprepared).toMatchObject({ approvedBaseMinor: 100000, offsetMinor: 20000,
      netCashMinor: 80000 });
    expect(reprepared.payoutBatchId).not.toBe(prepared.payoutBatchId);
  });

  it('reprepares an unsent REVIEW payout with a newly accepted exact refund', async () => {
    const { vendorId, capacity, prepared } = await r1MonetaryFixture();
    const adminId = next('reprepare-admin');
    await db.user.create({ data: { id: adminId, email: `${adminId}@example.test`,
      name: 'R1 reprepare admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    const newRefund = await refundForEligibleSale(vendorId, capacity, 10000);
    const cancelled = await cancelR1Review({ payoutBatchId: prepared.payoutBatchId,
      actorUserId: adminId, reason: 'EFT not sent; exact new refund accepted',
      confirmEftNotSent: true });
    expect(cancelled.status).toBe('cancelled');
    const rebuilt = await prepareR1Payout({ vendorId }, adminId, next('reprepare-request'));
    expect(rebuilt).toMatchObject({ approvedBaseMinor: 100000, offsetMinor: 30000,
      netCashMinor: 70000 });
    expect(rebuilt.claims.map((claim) => claim.settlementRefundAdjustmentId).sort()).toEqual([
      prepared.claims[0].settlementRefundAdjustmentId, newRefund.sourceId,
    ].sort());
    await markR1Review(rebuilt.payoutBatchId);
    const newEvidence = await db.refundEvidenceSnapshot.findUniqueOrThrow({
      where: { refundFinanceLedgerEntryId: newRefund.refundLedgerId },
    });
    while (Date.now() <= newEvidence.capturedAt.getTime()) await new Promise((resolve) => setTimeout(resolve, 1));
    const actualEftAt = new Date();
    const paid = await markR1Paid(rebuilt.payoutBatchId, {
      paidAt: actualEftAt.toISOString(), eftDeclaredAt: actualEftAt.toISOString(),
      paymentReference: next('reprepared-bank-reference'),
    }, adminId, 70000);
    expect(paid.status).toBe('paid');
    const [newAdjustment, originalAdjustment, priorBatch, newBatch] = await Promise.all([
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: newRefund.sourceId } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: {
        id: prepared.claims[0].settlementRefundAdjustmentId!,
      } }),
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.payoutBatch.findUniqueOrThrow({ where: { id: rebuilt.payoutBatchId } }),
    ]);
    expect(newAdjustment).toMatchObject({ appliedAmountMinor: 10000, remainingAmountMinor: 0 });
    expect(originalAdjustment).toMatchObject({ appliedAmountMinor: 20000, remainingAmountMinor: 0 });
    expect(priorBatch.status).toBe('CANCELLED');
    expect(newBatch).toMatchObject({ status: 'PAID', eftAmountMinor: 70000,
      r1OffsetTotalMinor: 30000 });
  });

  it('retains exact zero-net R1 claims without fabricating an EFT or Mark Paid', async () => {
    const { refund, prepared } = await r1MonetaryFixture(30000, 30000);
    expect(prepared).toMatchObject({ approvedBaseMinor: 30000,
      offsetMinor: 30000, netCashMinor: 0 });
    await markR1Review(prepared.payoutBatchId);
    const eftAt = new Date();
    await expect(markR1Paid(prepared.payoutBatchId, {
      paidAt: eftAt.toISOString(), eftDeclaredAt: eftAt.toISOString(),
      paymentReference: next('invalid-zero-eft'),
    }, 'r1-monetary-admin', 0)).rejects.toThrow();
    const [batch, adjustment, claim] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }),
    ]);
    expect(batch).toMatchObject({ status: 'REVIEW', paidAt: null, eftExecutedAt: null,
      eftAmountMinor: null, r1OffsetTotalMinor: 30000 });
    expect(Number(batch.netAmount)).toBe(0);
    expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
      remainingAmountMinor: 30000 });
    expect(claim.status).toBe('RESERVED');
  });

  it('cashlessly completes 440 of an 880 refund, retains 440, and never fabricates EFT payment', async () => {
    const { vendorId, capacity, refund, draft, prepared } = await r1MonetaryFixture(440, 880, 1000);
    expect(prepared).toMatchObject({ approvedBaseMinor: 440, offsetMinor: 440, netCashMinor: 0 });
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    const input = { payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'Verified exact zero-net offset; no EFT sent', confirmCashlessCompletion: true,
      confirmEftNotSent: true };
    const completed = await completeR1Cashless(input);
    expect(completed).toMatchObject({ status: 'cashless_completed', paidAt: null,
      paidByUserId: null, paymentReference: null, eftExecutedAt: null,
      netAmount: '0.00' });
    const [batch, audit, claim, adjustment, ledger, originalApproval] = await Promise.all([
      db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }),
      db.payoutR1CashlessCompletion.findUniqueOrThrow({ where: { payoutBatchId: prepared.payoutBatchId } }),
      db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id }, include: { events: true } }),
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: capacity.saleId } }),
      db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } }),
    ]);
    expect(audit).toMatchObject({ actorUserId, confirmedNoEft: true, confirmedNetMinor: 0,
      finalizedOffsetMinor: 440, claimIdsJson: [claim.id] });
    expect(batch).toMatchObject({ status: 'CASHLESS_COMPLETED', eftAmountMinor: null,
      eftExecutedAt: null, paidAt: null, paymentReference: null });
    expect(claim).toMatchObject({ status: 'FINALIZED', finalizedBy: actorUserId });
    expect(claim.events.map((event) => event.eventType)).toEqual(['RESERVED', 'FINALIZED']);
    expect(adjustment).toMatchObject({ status: 'PARTIALLY_APPLIED', appliedAmountMinor: 440,
      remainingAmountMinor: 440 });
    expect(ledger).toMatchObject({ payoutStatus: 'CASHLESS_COMPLETED',
      settlementStatus: 'CASHLESS_COMPLETED', settledAt: null });
    expect(originalApproval).toMatchObject({ status: 'APPROVED', netPayableMinor: 440 });
    const dashboard = await getVendorDashboard(vendorId);
    expect(dashboard.records.find((record) => record.id === capacity.saleId))
      .toMatchObject({ payoutStatus: 'cashless_completed',
        settlement: { status: 'cashless_completed', settledAt: null },
        payoutBatch: { id: prepared.payoutBatchId, status: 'cashless_completed', paidAt: null } });
    const allocationSummary = await getAllocationSummary({
      vendorAllocationId: capacity.allocationId, expectedVendorId: vendorId, db: db as never,
    });
    expect(allocationSummary).toMatchObject({ payoutStatus: 'cashless_completed',
      settlementStatus: 'cashless_completed', paidAt: null,
      primaryPayable: { type: 'cashless_offset_contribution', amount: '4.40' } });
    expect(await db.financeEvent.count({ where: { referenceId: prepared.payoutBatchId,
      eventType: 'PAYOUT_PAID' } })).toBe(0);
    await expect(cancelPayout(prepared.payoutBatchId, actorUserId))
      .rejects.toThrow('Cashless completed payout batches cannot be cancelled.');
    await expect(cancelSettlement(draft.id, actorUserId))
      .rejects.toThrow('linked to a cashless completed payout batch');
    expect(await completeR1Cashless(input)).toMatchObject({ id: prepared.payoutBatchId,
      status: 'cashless_completed', netAmount: '0.00', paidAt: null });
    expect(await db.payoutR1CashlessCompletion.count({ where: { payoutBatchId: prepared.payoutBatchId } })).toBe(1);
    expect((await db.payoutOffsetClaimEvent.findMany({ where: { payoutOffsetClaimId: claim.id } }))
      .map((event) => event.eventType).sort()).toEqual(['FINALIZED', 'RESERVED']);
    await expect(prepareR1Payout({ vendorId }, actorUserId, next('duplicate-cashless-source'))).rejects.toThrow();

    const nextCapacity = await makeEligibleUnsettledSale(vendorId, 440, 0);
    const nextDraft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [nextCapacity.allocationId], asOfDate: new Date() });
    expect(nextDraft.lines).toHaveLength(2);
    expect(nextDraft.lines.map((line) => [line.lineType, line.financeLedgerEntryId, line.payableImpactMinor]))
      .toEqual(expect.arrayContaining([
        ['SALE', nextCapacity.saleId, 440], ['REFUND_ADJUSTMENT', refund.refundLedgerId, -440],
      ]));
    await approveSettlement(nextDraft.id, actorUserId);
    const [fullyApplied, applications, claims, sourceDiagnostic, approvedNext] = await Promise.all([
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.settlementRefundAdjustmentApplication.findMany({ where: { settlementRefundAdjustmentId: refund.sourceId } }),
      db.payoutOffsetClaim.findMany({ where: { settlementRefundAdjustmentId: refund.sourceId } }),
      reconcile({ vendorId, currency: 'TRY' }),
      db.settlementApproval.findUniqueOrThrow({ where: { id: nextDraft.id } }),
    ]);
    expect(approvedNext).toMatchObject({ status: 'APPROVED', netPayableMinor: 0 });
    expect(fullyApplied).toMatchObject({ status: 'APPLIED', originalAmountMinor: 880,
      appliedAmountMinor: 880, remainingAmountMinor: 0 });
    expect(applications.filter((application) => application.status === 'ACTIVE'))
      .toMatchObject([{ settlementApprovalId: nextDraft.id, amountMinor: 440 }]);
    expect(claims).toMatchObject([{ id: claim.id, status: 'FINALIZED', reservedAmountMinor: 440 }]);
    expect(sourceDiagnostic.sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED', appliedAmountMinor: 880,
        remainingAmountMinor: 0, activeReservationMinor: 0, unreservedAmountMinor: 0 });
  });

  it('reconciles finalized, reserved and settlement-applied slices through cancellation and release', async () => {
    const { vendorId, refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await completeR1Cashless({ payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'Verified zero-net payment without EFT', confirmCashlessCompletion: true,
      confirmEftNotSent: true });

    const reservedCapacity = await makeSale(vendorId, 200, new Date());
    const reservedBatchId = await makeBatch(vendorId, [reservedCapacity]);
    const reservation = await reserve({ vendorId, currency: 'TRY', payoutBatchId: reservedBatchId,
      requestId: next('partial-reservation'), actorId: actorUserId });
    expect(reservation.claims).toMatchObject([{ settlementRefundAdjustmentId: refund.sourceId,
      status: 'RESERVED', reservedAmountMinor: 200 }]);

    const future = await makeEligibleUnsettledSale(vendorId, 440, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [future.allocationId], asOfDate: new Date() });
    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => [line.lineType, line.financeLedgerEntryId, line.payableImpactMinor]))
      .toEqual(expect.arrayContaining([
        ['SALE', future.saleId, 440], ['REFUND_ADJUSTMENT', refund.refundLedgerId, -240],
      ]));
    expect((await reconcile({ vendorId, currency: 'TRY' })).sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED', originalAmountMinor: 880, appliedAmountMinor: 680,
        remainingAmountMinor: 200, activeReservationMinor: 200, unreservedAmountMinor: 0 });

    await cancelSettlement(draft.id, actorUserId);
    expect((await reconcile({ vendorId, currency: 'TRY' })).sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED', appliedAmountMinor: 440,
        remainingAmountMinor: 440, activeReservationMinor: 200, unreservedAmountMinor: 240 });
    await cancelPayout(reservedBatchId, actorUserId);
    expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: reservation.claims[0].id } })).status)
      .toBe('RELEASED');
    expect((await reconcile({ vendorId, currency: 'TRY' })).sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED', appliedAmountMinor: 440,
        remainingAmountMinor: 440, activeReservationMinor: 0, unreservedAmountMinor: 440 });
  });

  it('carries the post-cashless 440 into the next already drafted settlement payout exactly once', async () => {
    const vendorId = next('cashless-carry-vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const original = await makeSale(vendorId, 1000, new Date('2026-01-01T00:00:00.000Z'), 0);
    const firstSale = await makeEligibleUnsettledSale(vendorId, 440, 0);
    const firstDraft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [firstSale.allocationId], asOfDate: new Date() });
    await approveSettlement(firstDraft.id, 'r1-monetary-admin');
    const laterSale = await makeEligibleUnsettledSale(vendorId, 440, 0);
    const laterDraft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [laterSale.allocationId], asOfDate: new Date() });
    expect(laterDraft.lines.map((line) => line.financeLedgerEntryId)).toEqual([laterSale.saleId]);
    const refund = await makeRefund(vendorId, original, 880);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });

    const firstPayout = await prepareR1Payout({ vendorId }, actorUserId, next('first-cashless-request'));
    expect(firstPayout).toMatchObject({ approvedBaseMinor: 440, offsetMinor: 440, netCashMinor: 0 });
    expect(firstPayout.claims).toMatchObject([{ settlementRefundAdjustmentId: refund.sourceId,
      reservedAmountMinor: 440 }]);
    await markR1Review(firstPayout.payoutBatchId);
    await completeR1Cashless({ payoutBatchId: firstPayout.payoutBatchId, actorUserId,
      reason: 'First verified zero-net offset; no EFT sent', confirmCashlessCompletion: true,
      confirmEftNotSent: true });
    expect((await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }))
      .remainingAmountMinor).toBe(440);

    const approvedLater = await approveSettlement(laterDraft.id, actorUserId);
    expect(approvedLater).toMatchObject({ status: 'approved', netPayableMinor: 440 });
    const secondPayout = await prepareR1Payout({ vendorId }, actorUserId, next('second-cashless-request'));
    expect(secondPayout).toMatchObject({ approvedBaseMinor: 440, offsetMinor: 440, netCashMinor: 0 });
    expect(secondPayout.claims).toMatchObject([{ settlementRefundAdjustmentId: refund.sourceId,
      settlementApprovalId: laterDraft.id, reservedAmountMinor: 440 }]);
    expect((await db.payoutBatchLine.findMany({ where: { payoutBatchId: secondPayout.payoutBatchId },
      select: { financeLedgerEntryId: true } })).map((line) => line.financeLedgerEntryId))
      .toEqual([laterSale.saleId]);
    await markR1Review(secondPayout.payoutBatchId);
    await completeR1Cashless({ payoutBatchId: secondPayout.payoutBatchId, actorUserId,
      reason: 'Remaining verified zero-net offset; no EFT sent', confirmCashlessCompletion: true,
      confirmEftNotSent: true });
    const [adjustment, claims, applications] = await Promise.all([
      db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      db.payoutOffsetClaim.findMany({ where: { settlementRefundAdjustmentId: refund.sourceId } }),
      db.settlementRefundAdjustmentApplication.findMany({ where: { settlementRefundAdjustmentId: refund.sourceId } }),
    ]);
    expect(adjustment).toMatchObject({ status: 'APPLIED', originalAmountMinor: 880,
      appliedAmountMinor: 880, remainingAmountMinor: 0 });
    expect(claims.map((claim) => [claim.status, claim.reservedAmountMinor]).sort())
      .toEqual([['FINALIZED', 440], ['FINALIZED', 440]]);
    expect(applications).toHaveLength(0);
    expect((await reconcile({ vendorId, currency: 'TRY' })).sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED', activeReservationMinor: 0, unreservedAmountMinor: 0 });
    expect(await db.payoutR1CashlessCompletion.count({ where: {
      payoutBatchId: { in: [firstPayout.payoutBatchId, secondPayout.payoutBatchId] },
    } })).toBe(2);
  });

  it('fails closed when finalized claim money no longer matches the adjustment source', async () => {
    const { vendorId, refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await completeR1Cashless({ payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'Verified zero-net payment without EFT', confirmCashlessCompletion: true,
      confirmEftNotSent: true });
    // Corrupt only this disposable fixture to prove that a sibling source cannot fill a missing minor unit.
    await db.settlementRefundAdjustment.update({ where: { id: refund.sourceId },
      data: { appliedAmountMinor: 441, remainingAmountMinor: 439 } });
    const future = await makeEligibleUnsettledSale(vendorId, 440, 0);
    await expect(createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [future.allocationId], asOfDate: new Date() }))
      .rejects.toThrow('R1_PAYOUT_ADJUSTMENT_RECONCILIATION_FAILED');
    expect(await db.settlementRefundAdjustmentApplication.count({
      where: { settlementRefundAdjustmentId: refund.sourceId },
    })).toBe(0);
    expect(await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }))
      .toMatchObject({ status: 'FINALIZED', reservedAmountMinor: 440 });
  });

  it('serializes post-cashless settlement and payout claims without double-consuming the remaining source', async () => {
    const { vendorId, refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await completeR1Cashless({ payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'Verified zero-net payment without EFT', confirmCashlessCompletion: true,
      confirmEftNotSent: true });
    const payoutCapacity = await makeSale(vendorId, 440, new Date());
    const payoutBatchId = await makeBatch(vendorId, [payoutCapacity]);
    const settlementCapacity = await makeEligibleUnsettledSale(vendorId, 440, 0);
    const results = await Promise.allSettled([
      reserve({ vendorId, currency: 'TRY', payoutBatchId, requestId: next('remaining-claim'), actorId: actorUserId }),
      createDraft({ vendorId, candidateScope: 'selected_allocations',
        selectedAllocationIds: [settlementCapacity.allocationId], asOfDate: new Date() }),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const adjustment = await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } });
    const claims = await db.payoutOffsetClaim.findMany({
      where: { settlementRefundAdjustmentId: refund.sourceId },
    });
    const reservedMinor = claims.filter((claim) => claim.status === 'RESERVED')
      .reduce((sum, claim) => sum + claim.reservedAmountMinor, 0);
    expect(claims.filter((claim) => claim.status === 'FINALIZED').map((claim) => claim.reservedAmountMinor))
      .toEqual([440]);
    expect(adjustment.originalAmountMinor).toBe(880);
    expect(adjustment.appliedAmountMinor + adjustment.remainingAmountMinor).toBe(880);
    expect(adjustment.appliedAmountMinor + reservedMinor).toBeLessThanOrEqual(880);
    expect((await reconcile({ vendorId, currency: 'TRY' })).sources.find((source) => source.sourceId === refund.sourceId))
      .toMatchObject({ status: 'VERIFIED' });
  });

  it('requires an active Admin and explicit no-EFT confirmation for zero-net completion', async () => {
    const { refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-vendor');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Not an admin', role: 'VENDOR', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    const input = { payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'No EFT sent', confirmCashlessCompletion: true, confirmEftNotSent: true };
    await expect(completeR1Cashless(input)).rejects.toThrow('R1_ACTIVE_ADMIN_REQUIRED');
    await db.user.update({ where: { id: actorUserId }, data: { role: 'ADMIN' } });
    await expect(completeR1Cashless({ ...input, confirmEftNotSent: false }))
      .rejects.toThrow('R1_CASHLESS_ADMIN_CONFIRMATION_REQUIRED');
    expect(await db.payoutR1CashlessCompletion.count({ where: { payoutBatchId: prepared.payoutBatchId } }))
      .toBe(0);
    expect((await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }))
      .remainingAmountMinor).toBe(880);
  });

  it('serializes concurrent cashless confirmations and finalizes exact money once', async () => {
    const { refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    const input = { payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'No EFT sent', confirmCashlessCompletion: true, confirmEftNotSent: true };
    const outcomes = await Promise.allSettled([completeR1Cashless(input), completeR1Cashless(input)]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    expect(await db.payoutR1CashlessCompletion.count({ where: { payoutBatchId: prepared.payoutBatchId } }))
      .toBe(1);
    expect((await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } })))
      .toMatchObject({ appliedAmountMinor: 440, remainingAmountMinor: 440 });
  });

  it('rejects a positive-net R1 REVIEW batch on the cashless path without altering its claim', async () => {
    const { refund, prepared } = await r1MonetaryFixture();
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await expect(completeR1Cashless({ payoutBatchId: prepared.payoutBatchId, actorUserId,
      reason: 'No EFT sent', confirmCashlessCompletion: true, confirmEftNotSent: true }))
      .rejects.toThrow('R1_CASHLESS_ZERO_NET_REVIEW_REQUIRED');
    expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }))
      .status).toBe('RESERVED');
    expect((await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }))
      .remainingAmountMinor).toBe(20000);
    expect(await db.payoutR1CashlessCompletion.count({ where: { payoutBatchId: prepared.payoutBatchId } }))
      .toBe(0);
  });

  it('rolls back claim finalization and refund money if cashless audit insertion fails', async () => {
    const { refund, prepared } = await r1MonetaryFixture(440, 880, 1000);
    const actorUserId = next('cashless-admin');
    await db.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.test`,
      name: 'Cashless test admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    await markR1Review(prepared.payoutBatchId);
    await db.$executeRawUnsafe(`CREATE FUNCTION "r1_cashless_test_fail_audit"() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'TEST_R1_CASHLESS_AUDIT_FAILURE'; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER "r1_cashless_test_fail_audit_trigger"
      BEFORE INSERT ON "PayoutR1CashlessCompletion" FOR EACH ROW
      EXECUTE FUNCTION "r1_cashless_test_fail_audit"()`);
    try {
      await expect(completeR1Cashless({ payoutBatchId: prepared.payoutBatchId, actorUserId,
        reason: 'No EFT sent', confirmCashlessCompletion: true, confirmEftNotSent: true }))
        .rejects.toThrow('TEST_R1_CASHLESS_AUDIT_FAILURE');
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: prepared.payoutBatchId } }))
        .status).toBe('REVIEW');
      expect((await db.payoutOffsetClaim.findUniqueOrThrow({ where: { id: prepared.claims[0].id } }))
        .status).toBe('RESERVED');
      expect((await db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } })))
        .toMatchObject({ appliedAmountMinor: 0, remainingAmountMinor: 880 });
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER "r1_cashless_test_fail_audit_trigger" ON "PayoutR1CashlessCompletion"');
      await db.$executeRawUnsafe('DROP FUNCTION "r1_cashless_test_fail_audit"()');
    }
  });

  it('classifies exact accepted refunds on its SALE as pre- or post-EFT and fails closed on missing evidence', async () => {
    const fixture = await baseFixture();
    const eftBeforeAcceptance = new Date();
    while (Date.now() <= eftBeforeAcceptance.getTime()) await new Promise((resolve) => setTimeout(resolve, 1));
    const refund = await makeRefund(fixture.vendorId, fixture.capacity, 1000);
    const after = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, eftBeforeAcceptance);
    });
    expect(after.afterEftRefundLedgerIds).toEqual([refund.refundLedgerId]);
    expect(after.beforeEftRefundLedgerIds).toEqual([]);
    expect(after.unknownRefundLedgerIds).toEqual([]);

    const eftAfterAcceptance = new Date();
    const before = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, eftAfterAcceptance);
    });
    expect(before.beforeEftRefundLedgerIds).toEqual([refund.refundLedgerId]);

    const accepted = await db.refundEvidenceSnapshot.findUniqueOrThrow({
      where: { refundFinanceLedgerEntryId: refund.refundLedgerId },
    });
    const equal = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, accepted.capturedAt);
    });
    expect(equal.unknownRefundLedgerIds).toContain(refund.refundLedgerId);

    const missingLedgerId = next('missing-snapshot-refund-ledger');
    await db.financeLedgerEntry.create({ data: {
      id: missingLedgerId, vendorAllocationId: fixture.capacity.allocationId,
      vendorId: fixture.vendorId, entryType: 'refund', amount: '1.00',
    } });
    const missing = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, eftBeforeAcceptance);
    });
    expect(missing.unknownRefundLedgerIds).toContain(missingLedgerId);

    // Deliberately contradictory persisted test evidence must never resolve a sibling refund.
    const conflictingRecordId = next('conflicting-record');
    const conflictingLedgerId = next('conflicting-ledger');
    const sourceShopifyRefundId = `gid://shopify/Refund/${conflictingRecordId}`;
    await db.refundRecord.create({ data: {
      id: conflictingRecordId, vendorAllocationId: fixture.capacity.allocationId,
      sourceShopifyOrderId: accepted.sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${fixture.capacity.orderId}`,
      sourceShopifyRefundId, amount: '1.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: conflictingLedgerId, vendorAllocationId: fixture.capacity.allocationId,
      vendorId: fixture.vendorId, entryType: 'refund', amount: '1.00',
    } });
    await db.refundEvidenceSnapshot.create({ data: {
      ...accepted, id: next('conflicting-snapshot'), refundRecordId: conflictingRecordId,
      refundFinanceLedgerEntryId: conflictingLedgerId,
      sourceShopifyRefundId: `gid://shopify/Refund/${next('wrong-source')}`,
    } });
    const conflicting = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, eftBeforeAcceptance);
    });
    expect(conflicting.unknownRefundLedgerIds).toContain(conflictingLedgerId);
  });

  it('keeps R1 Mark Paid closed while distinguishing pre-EFT refunds from post-EFT evidence', async () => {
    const fixture = await baseFixture();
    await reserve(fixture.input);
    // The real REVIEW transition remains blocked until R1 monetary finalization exists.
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: { status: 'REVIEW' } });
    const eftBeforeRefund = new Date();
    while (Date.now() <= eftBeforeRefund.getTime()) await new Promise((resolve) => setTimeout(resolve, 1));
    await makeRefund(fixture.vendorId, fixture.capacity, 1000);
    await expect(markPaid(fixture.batchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftBeforeRefund.toISOString(),
    }, 'r1-eft-admin')).rejects.toThrow('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');

    const eftAfterRefund = new Date();
    await expect(markPaid(fixture.batchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftAfterRefund.toISOString(),
    }, 'r1-eft-admin')).rejects.toThrow('R1_REFUND_ACCEPTED_BEFORE_EFT');
    const batch = await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } });
    expect(batch.status).toBe('REVIEW');
    expect(batch.paidAt).toBeNull();
    expect(batch.eftExecutedAt).toBeNull();
    expect(await db.payoutOffsetClaim.count({ where: {
      payoutBatchId: fixture.batchId, status: 'RESERVED',
    } })).toBe(1);

    const missingLedgerId = next('missing-accepted-evidence');
    await db.financeLedgerEntry.create({ data: {
      id: missingLedgerId, vendorAllocationId: fixture.capacity.allocationId,
      vendorId: fixture.vendorId, entryType: 'refund', amount: '1.00',
    } });
    await expect(markPaid(fixture.batchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: eftBeforeRefund.toISOString(),
    }, 'r1-eft-admin')).rejects.toThrow('R1_EFT_REFUND_TIMING_UNKNOWN');
  });

  it('serializes Mark Paid with accepted refund writes under the same vendor lock', async () => {
    const fixture = await baseFixture();
    await reserve(fixture.input);
    await db.payoutBatch.update({ where: { id: fixture.batchId }, data: { status: 'REVIEW' } });
    const declaredEft = new Date();
    let signalEntered: () => void = () => undefined;
    let allowRefund: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => { signalEntered = resolve; });
    const gate = new Promise<void>((resolve) => { allowRefund = resolve; });
    const refundWriter = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      signalEntered();
      await gate;
      return makeRefund(fixture.vendorId, fixture.capacity, 1000, 'adjustment', tx as never);
    });
    await entered;
    let markResolved = false;
    const mark = markPaid(fixture.batchId, {
      paidAt: new Date().toISOString(), eftDeclaredAt: declaredEft.toISOString(),
    }, 'r1-eft-admin').finally(() => { markResolved = true; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(markResolved).toBe(false);
    } finally {
      allowRefund();
    }
    const refund = await refundWriter;
    await expect(mark).rejects.toThrow('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');
    const timing = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${fixture.vendorId} FOR UPDATE`;
      return classifyEftRefundTiming(tx, fixture.batchId, declaredEft);
    });
    expect(timing.afterEftRefundLedgerIds).toContain(refund.refundLedgerId);
    expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: fixture.batchId } })).status).toBe('REVIEW');
  });

  it('connects the Admin HTTP payout workflow to exact R1 money and vendor-scoped visibility', async () => {
    const vendorId = next('http-vendor');
    const otherVendorId = next('http-other-vendor');
    await db.vendor.createMany({ data: [
      { id: vendorId, name: vendorId }, { id: otherVendorId, name: otherVendorId },
    ] });
    const original = await makeSale(vendorId, 30000, new Date('2026-01-01T00:00:00.000Z'), 0);
    const capacity = await makeEligibleUnsettledSale(vendorId, 100000, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [capacity.allocationId], asOfDate: new Date() });
    await approveSettlement(draft.id, 'r1-http-admin');
    const refund = await makeRefund(vendorId, original, 20000);
    const adminId = next('http-admin');
    const vendorUserId = next('http-vendor-user');
    const otherUserId = next('http-other-user');
    const password = next('http-password');
    const { hashPasswordArgon2id } = await import('../backend/src/modules/auth/password-hashing.js');
    const passwordHash = await hashPasswordArgon2id(password);
    await db.user.createMany({ data: [
      { id: adminId, email: `${adminId}@example.test`, name: 'R1 HTTP Admin', role: 'ADMIN', passwordHash },
      { id: vendorUserId, email: `${vendorUserId}@example.test`, name: 'R1 Vendor', role: 'VENDOR', passwordHash },
      { id: otherUserId, email: `${otherUserId}@example.test`, name: 'Other Vendor', role: 'VENDOR', passwordHash },
    ] });
    await db.userVendorAccess.createMany({ data: [
      { userId: vendorUserId, vendorId }, { userId: otherUserId, vendorId: otherVendorId },
    ] });
    const oldFlag = process.env.R1_PAYOUT_ADMIN_ENABLED;
    process.env.R1_PAYOUT_ADMIN_ENABLED = 'true';
    process.env.SETTLEMENT_AUTO_DRAFT_SCHEDULER_ENABLED = 'false';
    process.env.SCHEDULED_RECONCILIATION_ENABLED = 'false';
    process.env.CANONICAL_RECONCILIATION_ENABLED = 'false';
    process.env.SOPYO_DELIVERY_POLLING_ENABLED = 'false';
    process.env.SOPYO_ORDER_PUSH_WORKER_ENABLED = 'false';
    process.env.SHIPPING_EXECUTION_ENABLED = 'false';
    process.env.KARGONOMI_BASE_URL = 'http://127.0.0.1:1';
    process.env.KARGONOMI_API_TOKEN = 'disposable-r1-http-test-only';
    const { createApp } = await import('../backend/src/app.js');
    const app = createApp();
    try {
      const origin = await app.listen({ host: '127.0.0.1', port: 0 });
      async function login(email: string) {
        const response = await fetch(`${origin}/auth/login`, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
        expect(response.status).toBe(200);
        return { cookie: response.headers.get('set-cookie')!.split(';', 1)[0]!,
          csrfToken: (await response.json()).csrfToken as string };
      }
      const adminCookie = await login(`${adminId}@example.test`);
      const vendorCookie = await login(`${vendorUserId}@example.test`);
      const otherCookie = await login(`${otherUserId}@example.test`);
      const request = (path: string, session: { cookie: string; csrfToken: string }, body?: unknown) => fetch(`${origin}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect((await (await request('/admin/finance/r1-payout-status', adminCookie)).json()).enabled).toBe(true);
      expect((await request('/admin/payout-batches/prepare', vendorCookie, { vendorId })).status).toBe(403);
      expect((await request(`/admin/finance/r1-payout-obligations/${vendorId}`, otherCookie)).status).toBe(403);
      const ownBefore = await request('/finance/payout-offset-obligations', vendorCookie);
      expect(ownBefore.status).toBe(200);
      expect(await ownBefore.json()).toMatchObject({ vendorId, status: 'VERIFIED',
        outstandingRefundAmount: '200.00' });
      const idempotencyKey = next('http-request');
      // R1 preparation belongs to the historical contract. The 01C public
      // endpoint accepts exact Settlement identity only. Continue the retained
      // R1 batch through the original authenticated HTTP lifecycle.
      const legacy = await request('/admin/payout-batches/prepare', adminCookie,
        { vendorId, requestId: idempotencyKey });
      expect(legacy.status).toBe(400);
      expect(await legacy.json()).toMatchObject({message:'Select one exact Settlement and Vendor.'});
      const {prepareAdminPayoutBatchWithR1}=await import('../backend/src/modules/finance/finance.service.js');
      const batch = await prepareAdminPayoutBatchWithR1({vendorId},adminId,idempotencyKey);
      expect(batch).toMatchObject({ vendorId, status: 'draft', netAmount: '800.00',
        r1OffsetAmount: '200.00', r1RefundOffsetAmount: '200.00', r1ApprovedPayable: '1000.00' });
      expect(batch.lines.map((line: { financeLedgerEntryId: string }) => line.financeLedgerEntryId))
        .toEqual([capacity.saleId]);
      expect(await (await request(`/admin/finance/r1-payout-obligations/${vendorId}`, adminCookie)).json())
        .toMatchObject({ outstandingRefundAmount: '200.00', reservedRefundAmount: '200.00',
          availableAfterReservationsRefundAmount: '0.00' });
      const retry = await prepareAdminPayoutBatchWithR1({vendorId},adminId,idempotencyKey);
      expect(retry.id).toBe(batch.id);
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: batch.id } })).toBe(1);
      const reviewResponse = await request(`/admin/payout-batches/${batch.id}/mark-review`, adminCookie, {});
      expect(reviewResponse.status).toBe(200);
      expect(await reviewResponse.json()).toMatchObject({ r1RefundOffsetAmount: '200.00',
        r1ApprovedPayable: '1000.00' });
      const declared = new Date(Date.now() - 1_000).toISOString().replace('Z', '+00:00');
      const paidResponse = await request(`/admin/payout-batches/${batch.id}/mark-paid`, adminCookie,
        { paidAt: new Date().toISOString(), eftDeclaredAt: declared,
          paymentReference: next('http-bank-reference'), eftAmountMinor: 80000 });
      expect(paidResponse.status).toBe(200);
      expect(await paidResponse.json()).toMatchObject({ status: 'paid', netAmount: '800.00',
        r1RefundOffsetAmount: '200.00', r1ApprovedPayable: '1000.00' });
      const [persisted, claim, adjustment] = await Promise.all([
        db.payoutBatch.findUniqueOrThrow({ where: { id: batch.id }, include: { lines: true } }),
        db.payoutOffsetClaim.findFirstOrThrow({ where: { payoutBatchId: batch.id } }),
        db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: refund.sourceId } }),
      ]);
      expect(persisted).toMatchObject({ status: 'PAID', eftAmountMinor: 80000, r1OffsetTotalMinor: 20000 });
      expect(persisted.lines.map((line) => line.financeLedgerEntryId)).toEqual([capacity.saleId]);
      expect(claim.status).toBe('FINALIZED');
      expect(adjustment).toMatchObject({ appliedAmountMinor: 20000, remainingAmountMinor: 0 });
      expect((await request('/finance/payout-offset-obligations', otherCookie)).status).toBe(200);
      expect(await (await request('/finance/payout-offset-obligations', otherCookie)).json())
        .toMatchObject({ vendorId: otherVendorId, outstandingRefundAmount: '0.00' });

      async function createR1HttpCandidate(baseMinor: number, refundMinor: number) {
        const candidateVendorId = next('http-r1-vendor');
        await db.vendor.create({ data: { id: candidateVendorId, name: candidateVendorId } });
        const historical = await makeSale(candidateVendorId, Math.max(refundMinor, 1000),
          new Date('2026-01-01T00:00:00.000Z'), 0);
        const payable = await makeEligibleUnsettledSale(candidateVendorId, baseMinor, 0);
        const candidateDraft = await createDraft({ vendorId: candidateVendorId,
          candidateScope: 'selected_allocations', selectedAllocationIds: [payable.allocationId],
          asOfDate: new Date() });
        await approveSettlement(candidateDraft.id, adminId);
        const obligation = await makeRefund(candidateVendorId, historical, refundMinor);
        const batch=await prepareAdminPayoutBatchWithR1({vendorId:candidateVendorId},adminId,next('http-request'));
        return { vendorId: candidateVendorId, payable, obligation, batch };
      }

      const zero = await createR1HttpCandidate(440, 880);
      expect(zero.batch).toMatchObject({ netAmount: '0.00', r1OffsetAmount: '4.40' });
      expect((await request(`/admin/payout-batches/${zero.batch.id}/mark-review`, adminCookie, {})).status).toBe(200);
      expect((await request(`/admin/payout-batches/${zero.batch.id}/mark-paid`, adminCookie,
        { paidAt: new Date().toISOString(), eftAmountMinor: 0 })).status).not.toBe(200);
      const cashlessBody = { reason: 'Exact zero cash with no EFT', confirmCashlessCompletion: true,
        confirmEftNotSent: true };
      const cashlessResponse = await request(`/admin/payout-batches/${zero.batch.id}/r1-complete-cashless`,
        adminCookie, cashlessBody);
      expect(cashlessResponse.status).toBe(200);
      expect(await cashlessResponse.json()).toMatchObject({ status: 'cashless_completed',
        netAmount: '0.00', paidAt: null, r1RefundOffsetAmount: '4.40' });
      const cashlessRetry = await request(`/admin/payout-batches/${zero.batch.id}/r1-complete-cashless`,
        adminCookie, cashlessBody);
      expect(cashlessRetry.status).toBe(200);
      expect((await cashlessRetry.json()).id).toBe(zero.batch.id);
      expect(await db.payoutR1CashlessCompletion.count({ where: { payoutBatchId: zero.batch.id } })).toBe(1);
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: zero.batch.id,
        status: 'FINALIZED' } })).toBe(1);
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: zero.batch.id } })).paidAt).toBeNull();
      expect(await (await request(`/admin/finance/r1-payout-obligations/${zero.vendorId}`, adminCookie)).json())
        .toMatchObject({ outstandingRefundAmount: '4.40', reservedRefundAmount: '0.00',
          availableAfterReservationsRefundAmount: '4.40' });

      const toCancel = await createR1HttpCandidate(100000, 20000);
      expect((await request(`/admin/payout-batches/${toCancel.batch.id}/mark-review`, adminCookie, {})).status).toBe(200);
      expect((await request(`/admin/payout-batches/${toCancel.batch.id}/r1-cancel-review`, adminCookie,
        { reason: 'No EFT sent' })).status).toBe(400);
      const cancellation = await request(`/admin/payout-batches/${toCancel.batch.id}/r1-cancel-review`,
        adminCookie, { reason: 'No EFT sent', confirmEftNotSent: true });
      expect(cancellation.status).toBe(200);
      expect(await cancellation.json()).toMatchObject({ status: 'cancelled' });
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: toCancel.batch.id,
        status: 'RELEASED' } })).toBe(1);
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: toCancel.batch.id } })).paidAt).toBeNull();

      const ordinaryVendorId = next('http-claimsless-vendor');
      await db.vendor.create({ data: { id: ordinaryVendorId, name: ordinaryVendorId } });
      const ordinarySale = await makeEligibleUnsettledSale(ordinaryVendorId, 12000, 0);
      const ordinaryDraft = await createDraft({ vendorId: ordinaryVendorId,
        candidateScope: 'selected_allocations', selectedAllocationIds: [ordinarySale.allocationId],
        asOfDate: new Date() });
      await approveSettlement(ordinaryDraft.id, adminId);
      const ordinaryResponse = await request('/admin/payout-batches/prepare', adminCookie,
        { vendorId: ordinaryVendorId, settlementId:ordinaryDraft.id });
      expect(ordinaryResponse.status).toBe(200);
      expect(await ordinaryResponse.json()).toMatchObject({ kind:'PAYOUT',batch:{ vendorId: ordinaryVendorId,
        status: 'draft', netAmount: '120.00', r1OffsetAmount: '0.00' } });
      expect(await db.payoutOffsetClaim.count({ where: { vendorId: ordinaryVendorId } })).toBe(0);
    } finally {
      await app.close();
      if (oldFlag === undefined) delete process.env.R1_PAYOUT_ADMIN_ENABLED;
      else process.env.R1_PAYOUT_ADMIN_ENABLED = oldFlag;
    }
  });

  it('keeps real Admin HTTP preparation claimsless and R1 writes closed when the rollout gate is off', async () => {
    const oldFlag = process.env.R1_PAYOUT_ADMIN_ENABLED;
    const vendorId = next('http-disabled-vendor');
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const sale = await makeEligibleUnsettledSale(vendorId, 12000, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations',
      selectedAllocationIds: [sale.allocationId], asOfDate: new Date() });
    const adminId = next('http-disabled-admin');
    const password = next('http-disabled-password');
    const { hashPasswordArgon2id } = await import('../backend/src/modules/auth/password-hashing.js');
    await db.user.create({ data: { id: adminId, email: `${adminId}@example.test`,
      name: 'R1 disabled Admin', role: 'ADMIN', passwordHash: await hashPasswordArgon2id(password) } });
    await approveSettlement(draft.id, adminId);
    process.env.R1_PAYOUT_ADMIN_ENABLED = 'false';
    process.env.SETTLEMENT_AUTO_DRAFT_SCHEDULER_ENABLED = 'false';
    process.env.SCHEDULED_RECONCILIATION_ENABLED = 'false';
    process.env.CANONICAL_RECONCILIATION_ENABLED = 'false';
    process.env.SOPYO_DELIVERY_POLLING_ENABLED = 'false';
    process.env.SOPYO_ORDER_PUSH_WORKER_ENABLED = 'false';
    process.env.SHIPPING_EXECUTION_ENABLED = 'false';
    process.env.KARGONOMI_BASE_URL = 'http://127.0.0.1:1';
    process.env.KARGONOMI_API_TOKEN = 'disposable-r1-http-test-only';
    const { createApp } = await import('../backend/src/app.js');
    const app = createApp();
    try {
      const origin = await app.listen({ host: '127.0.0.1', port: 0 });
      const login = await fetch(`${origin}/auth/login`, { method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: `${adminId}@example.test`, password }) });
      expect(login.status).toBe(200);
      const cookie = login.headers.get('set-cookie')!.split(';', 1)[0]!;
      const csrfToken = (await login.json()).csrfToken as string;
      const headers = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' };
      expect(await (await fetch(`${origin}/admin/finance/r1-payout-status`, { headers })).json())
        .toEqual({ enabled: false });
      const prepared = await fetch(`${origin}/admin/payout-batches/prepare`, { method: 'POST', headers,
        body: JSON.stringify({ vendorId,settlementId:draft.id }) });
      expect(prepared.status).toBe(200);
      const {kind,batch} = await prepared.json();
      expect(kind).toEqual('PAYOUT');
      expect(batch).toMatchObject({ vendorId, netAmount: '120.00', r1OffsetAmount: '0.00' });
      expect(await db.payoutOffsetClaim.count({ where: { vendorId } })).toBe(0);
      const forbidden = await fetch(`${origin}/admin/payout-batches/${batch.id}/r1-complete-cashless`, {
        method: 'POST', headers, body: JSON.stringify({ reason: 'Not allowed',
          confirmCashlessCompletion: true, confirmEftNotSent: true }) });
      expect(forbidden.status).toBe(409);
      expect((await forbidden.json()).code).toBe('R1_PAYOUT_MONETARY_BATCH_INVALID');
    } finally {
      await app.close();
      if (oldFlag === undefined) delete process.env.R1_PAYOUT_ADMIN_ENABLED;
      else process.env.R1_PAYOUT_ADMIN_ENABLED = oldFlag;
    }
  });

  it('recovers existing R1 batches through real Admin HTTP while the rollout gate is off', async () => {
    const oldFlag = process.env.R1_PAYOUT_ADMIN_ENABLED;
    const positive = await r1MonetaryFixture();
    const zero = await r1MonetaryFixture(440, 880);
    const toCancel = await r1MonetaryFixture();
    const draft = await r1MonetaryFixture();
    const draftToCancel = await r1MonetaryFixture();
    const contradictory = await r1MonetaryFixture();
    await db.payoutBatch.update({ where: { id: contradictory.prepared.payoutBatchId },
      data: { r1OffsetTotalMinor: 20001 } });
    for (const item of [positive, zero, toCancel]) {
      await markR1Review(item.prepared.payoutBatchId);
    }
    const adminId = next('recovery-admin');
    const vendorUserId = next('recovery-vendor');
    const password = next('recovery-password');
    const { hashPasswordArgon2id } = await import('../backend/src/modules/auth/password-hashing.js');
    const passwordHash = await hashPasswordArgon2id(password);
    await db.user.createMany({ data: [
      { id: adminId, email: `${adminId}@example.test`, name: 'R1 recovery Admin', role: 'ADMIN', passwordHash },
      { id: vendorUserId, email: `${vendorUserId}@example.test`, name: 'R1 recovery Vendor', role: 'VENDOR', passwordHash },
    ] });
    process.env.R1_PAYOUT_ADMIN_ENABLED = 'false';
    process.env.SETTLEMENT_AUTO_DRAFT_SCHEDULER_ENABLED = 'false';
    process.env.SCHEDULED_RECONCILIATION_ENABLED = 'false';
    process.env.CANONICAL_RECONCILIATION_ENABLED = 'false';
    process.env.SOPYO_DELIVERY_POLLING_ENABLED = 'false';
    process.env.SOPYO_ORDER_PUSH_WORKER_ENABLED = 'false';
    process.env.SHIPPING_EXECUTION_ENABLED = 'false';
    process.env.KARGONOMI_BASE_URL = 'http://127.0.0.1:1';
    process.env.KARGONOMI_API_TOKEN = 'disposable-r1-recovery-test-only';
    const { createApp } = await import('../backend/src/app.js');
    const app = createApp();
    try {
      const origin = await app.listen({ host: '127.0.0.1', port: 0 });
      async function login(email: string) {
        const response = await fetch(`${origin}/auth/login`, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
        expect(response.status).toBe(200);
        return { cookie: response.headers.get('set-cookie')!.split(';', 1)[0]!,
          csrfToken: (await response.json()).csrfToken as string };
      }
      const admin = await login(`${adminId}@example.test`);
      const vendor = await login(`${vendorUserId}@example.test`);
      const post = (path: string, session: typeof admin, body: unknown) => fetch(`${origin}${path}`, {
        method: 'POST', headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken,
          'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      expect(await (await fetch(`${origin}/admin/finance/r1-payout-status`, {
        headers: { cookie: admin.cookie },
      })).json()).toEqual({ enabled: false });
      expect((await post(`/admin/payout-batches/${positive.prepared.payoutBatchId}/mark-paid`, vendor, {})).status).toBe(403);
      expect((await post(`/admin/payout-batches/${toCancel.prepared.payoutBatchId}/r1-cancel-review`, vendor,
        { reason: 'No EFT sent', confirmEftNotSent: true })).status).toBe(403);
      expect((await post(`/admin/payout-batches/${zero.prepared.payoutBatchId}/r1-complete-cashless`, vendor,
        { reason: 'Exact zero cash', confirmCashlessCompletion: true, confirmEftNotSent: true })).status).toBe(403);
      expect((await post(`/admin/payout-batches/${positive.prepared.payoutBatchId}/mark-paid`, admin,
        { paidAt: new Date().toISOString(), eftAmountMinor: 79999 })).status).not.toBe(200);
      expect((await post(`/admin/payout-batches/${toCancel.prepared.payoutBatchId}/r1-cancel-review`, admin,
        { reason: 'No EFT sent' })).status).toBe(400);
      expect((await post(`/admin/payout-batches/${zero.prepared.payoutBatchId}/r1-complete-cashless`, admin,
        { reason: 'Exact zero cash', confirmCashlessCompletion: true })).status).toBe(400);
      const invalidAuthority = await post(`/admin/payout-batches/${contradictory.prepared.payoutBatchId}/mark-review`,
        admin, {});
      expect(invalidAuthority.status).not.toBe(200);
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: contradictory.prepared.payoutBatchId } }))
        .status).toBe('DRAFT');
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: contradictory.prepared.payoutBatchId,
        status: 'RESERVED' } })).toBe(1);

      const reviewed = await post(`/admin/payout-batches/${draft.prepared.payoutBatchId}/mark-review`, admin, {});
      expect(reviewed.status).toBe(200);
      expect(await reviewed.json()).toMatchObject({ status: 'review', r1OffsetAmount: '200.00' });
      const draftCancellation = await post(`/admin/payout-batches/${draftToCancel.prepared.payoutBatchId}/cancel`, admin, {});
      expect(draftCancellation.status).toBe(200);
      expect(await draftCancellation.json()).toMatchObject({ status: 'cancelled' });
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: draftToCancel.prepared.payoutBatchId,
        status: 'RELEASED' } })).toBe(1);
      const cancelled = await post(`/admin/payout-batches/${toCancel.prepared.payoutBatchId}/r1-cancel-review`, admin,
        { reason: 'No bank EFT sent', confirmEftNotSent: true });
      expect(cancelled.status).toBe(200);
      expect(await cancelled.json()).toMatchObject({ status: 'cancelled' });
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: toCancel.prepared.payoutBatchId,
        status: 'RELEASED' } })).toBe(1);
      expect(await db.payoutR1ReviewCancellationAttestation.count({ where: {
        payoutBatchId: toCancel.prepared.payoutBatchId, actorUserId: adminId,
      } })).toBe(1);

      const completed = await post(`/admin/payout-batches/${zero.prepared.payoutBatchId}/r1-complete-cashless`, admin,
        { reason: 'Exact zero cash', confirmCashlessCompletion: true, confirmEftNotSent: true });
      expect(completed.status).toBe(200);
      expect(await completed.json()).toMatchObject({ status: 'cashless_completed', netAmount: '0.00' });
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: zero.prepared.payoutBatchId,
        status: 'FINALIZED' } })).toBe(1);
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: zero.prepared.payoutBatchId } })).eftExecutedAt).toBeNull();

      const paid = await post(`/admin/payout-batches/${positive.prepared.payoutBatchId}/mark-paid`, admin, {
        paidAt: new Date().toISOString(), eftDeclaredAt: new Date(Date.now() - 1000).toISOString(),
        eftAmountMinor: 80000, paymentReference: next('recovery-bank-reference'),
      });
      expect(paid.status).toBe(200);
      expect(await paid.json()).toMatchObject({ status: 'paid', netAmount: '800.00' });
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: positive.prepared.payoutBatchId,
        status: 'FINALIZED' } })).toBe(1);
      expect((await db.payoutBatch.findUniqueOrThrow({ where: { id: positive.prepared.payoutBatchId } }))
        .eftAmountMinor).toBe(80000);
      expect((await post(`/admin/payout-batches/${positive.prepared.payoutBatchId}/mark-paid`, admin, {
        paidAt: new Date().toISOString(), eftDeclaredAt: new Date().toISOString(), eftAmountMinor: 80000,
      })).status).not.toBe(200);
      expect(await db.payoutOffsetClaim.count({ where: { payoutBatchId: positive.prepared.payoutBatchId,
        status: 'FINALIZED' } })).toBe(1);
      expect((await post(`/admin/payout-batches/${zero.prepared.payoutBatchId}/r1-cancel-review`, admin,
        { reason: 'Too late', confirmEftNotSent: true })).status).toBe(409);
    } finally {
      await app.close();
      if (oldFlag === undefined) delete process.env.R1_PAYOUT_ADMIN_ENABLED;
      else process.env.R1_PAYOUT_ADMIN_ENABLED = oldFlag;
    }
  });

  // 01B2B4: task-local lifecycle extensions; original 54 regressions are retained.
  async function lifecycleSnapshot(vendorId: string, label: string) {
    const reader = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 1 }) });
    try {
      const state = await reader.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const adjustments = await tx.settlementRefundAdjustment.findMany({ where: { vendorId }, include: { applications: true, events: true } });
        const claims = await tx.payoutOffsetClaim.findMany({ where: { vendorId }, orderBy: { id: 'asc' }, include: { events: { orderBy: { id: 'asc' } } } });
        const debtEvents = await tx.vendorBalanceEvent.findMany({ where: { vendorId }, orderBy: { id: 'asc' } });
        const batches = await tx.payoutBatch.findMany({ where: { vendorId }, include: { lines: true } });
        const settlements = await tx.settlementApproval.findMany({ where: { vendorId }, include: { lines: true } });
        const ledger = await tx.financeLedgerEntry.findMany({ where: { vendorId }, orderBy: { id: 'asc' } });
        const snapshots = await tx.refundEvidenceSnapshot.findMany({ where: { historicalEconomicVendorId: vendorId } });
        const ids = batches.map(row => row.id);
        const cashless = await tx.payoutR1CashlessCompletion.findMany({ where: { payoutBatchId: { in: ids } } });
        const reviewCancellations = await tx.payoutR1ReviewCancellationAttestation.findMany({ where: { payoutBatchId: { in: ids } } });
        return { adjustments, claims, debtEvents, batches, settlements, ledger, snapshots, cashless, reviewCancellations };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
      appendFileSync(process.env.R1_LIFECYCLE_EVIDENCE!, JSON.stringify({ label, vendorId, state }, (_key, value) => typeof value === 'bigint' ? String(value) : value) + '\n');
      for (const source of state.adjustments) {
        const owned = state.claims.filter(c => c.settlementRefundAdjustmentId === source.id);
        const reserved = owned.filter(c => c.status === 'RESERVED').reduce((n,c) => n+c.reservedAmountMinor,0);
        const finalized = owned.filter(c => c.status === 'FINALIZED').reduce((n,c) => n+c.reservedAmountMinor,0);
        const active = source.applications.filter(a => a.status === 'ACTIVE').reduce((n,a) => n+a.amountMinor,0);
        expect(source.originalAmountMinor).toBe(source.appliedAmountMinor + source.remainingAmountMinor);
        expect(source.appliedAmountMinor).toBe(active + finalized);
        expect(source.appliedAmountMinor + reserved).toBeLessThanOrEqual(source.originalAmountMinor);
      }
      for (const origin of state.debtEvents.filter(e => e.type === 'VENDOR_DEBT_CREATED' && e.sourceType === 'shopify_refund')) {
        const owned = state.claims.filter(c => c.vendorDebtOriginEventId === origin.id);
        const reserved = owned.filter(c => c.status === 'RESERVED').reduce((n,c) => n+c.reservedAmountMinor,0);
        const finalized = owned.filter(c => c.status === 'FINALIZED').reduce((n,c) => n+c.reservedAmountMinor,0);
        const attributable = state.debtEvents.filter(e => e.type === 'VENDOR_DEBT_OFFSET' && e.sourceType === 'r1_payout_offset_claim' && owned.some(c => c.id === e.sourceId));
        expect(attributable.reduce((n,e) => n+e.amountMinor,0)).toBe(finalized);
        expect(reserved + finalized).toBeLessThanOrEqual(-origin.amountMinor);
      }
      for (const claim of state.claims) {
        const batch = state.batches.find(b => b.id === claim.payoutBatchId)!;
        expect(batch.vendorId).toBe(vendorId); expect(claim.vendorId).toBe(vendorId);
        expect(claim.currency).toBe(batch.currency); expect(claim.currency).toBe('TRY');
        expect(claim.events.filter(e => e.eventType === 'RESERVED')).toHaveLength(1);
        expect(claim.events.filter(e => e.eventType === 'RELEASED')).toHaveLength(claim.status === 'RELEASED' ? 1 : 0);
        expect(claim.events.filter(e => e.eventType === 'FINALIZED')).toHaveLength(claim.status === 'FINALIZED' ? 1 : 0);
        if (claim.status === 'RELEASED') expect(batch.status).toBe('CANCELLED');
        if (claim.status === 'FINALIZED') expect(['PAID','CASHLESS_COMPLETED']).toContain(batch.status);
      }
      return state;
    } finally { await reader.$disconnect(); }
  }
  async function lifecycleAdmin() {
    const id = next('lifecycle-admin');
    await db.user.create({ data: { id, email: `${id}@example.test`, name: 'Synthetic lifecycle admin', role: 'ADMIN', status: 'active', passwordHash: 'test-only' } });
    return id;
  }
  async function lifecycleDraft(vendorId: string, minor: number, actor: string, approve = true) {
    const sale = await makeEligibleUnsettledSale(vendorId, minor, 0);
    const draft = await createDraft({ vendorId, candidateScope: 'selected_allocations', selectedAllocationIds: [sale.allocationId], asOfDate: new Date() });
    expect(draft.lines.map(l => l.financeLedgerEntryId)).toEqual([sale.saleId]);
    if (approve) await approveSettlement(draft.id, actor);
    return { ...sale, draft };
  }
  async function lifecyclePrepare(owner: 'admin'|'isolated', vendorId: string, actor: string) {
    if (owner === 'isolated') return (await prepareR1Payout({ vendorId }, actor, next('lifecycle-request'))).payoutBatchId;
    const { prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    return (await prepareAdminPayoutBatchWithR1({ vendorId }, actor, next('lifecycle-request'))).id;
  }
  async function lifecyclePay(batchId: string, actor: string, minor: number) {
    await markR1Review(batchId);
    return markR1Paid(batchId, { paidAt: new Date().toISOString(), eftDeclaredAt: new Date(Date.now()-1000).toISOString(), paymentReference: next('synthetic-attestation') }, actor, minor);
  }
  async function lifecycleFixture(kind: 'adjustment'|'debt', capacity = 40000, obligation = 10000, later = 8800) {
    const vendorId = next('lifecycle-vendor'); await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const actor = await lifecycleAdmin();
    const original = await makeSale(vendorId, 20000, new Date('2026-01-01T00:00:00Z'), 0);
    const first = await lifecycleDraft(vendorId, capacity, actor);
    const additional = await lifecycleDraft(vendorId, later, actor, false);
    const refund = await makeRefund(vendorId, original, obligation, kind);
    return { vendorId, actor, original, first, additional, refund };
  }

  it.each([['admin','adjustment'],['isolated','adjustment'],['admin','debt'],['isolated','debt']] as const)(
    '01B2B4 finalized %s %s permits subsequent exact 88 capacity without reselection', async (owner, kind) => {
      const f = await lifecycleFixture(kind);
      const firstId = await lifecyclePrepare(owner, f.vendorId, f.actor);
      const before = await lifecycleSnapshot(f.vendorId, `carry-${owner}-${kind}-reserved`);
      const frozen = before.batches.find(b => b.id === firstId)!;
      expect(new Prisma.Decimal(frozen.netAmount).mul(100).toNumber()).toBe(30000);
      expect(frozen.r1OffsetTotalMinor).toBe(10000);
      expect(frozen.lines.map(l => l.financeLedgerEntryId)).toEqual([f.first.saleId]);
      await lifecyclePay(firstId, f.actor, 30000);
      await lifecycleSnapshot(f.vendorId, `carry-${owner}-${kind}-finalized`);
      await approveSettlement(f.additional.draft.id, f.actor);
      const { prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
      const outcome = await prepareAdminPayoutBatchWithR1({ vendorId: f.vendorId }, f.actor, next('later-request'))
        .then(value => ({ status: 'fulfilled' as const, value }), error => ({ status: 'rejected' as const, error }));
      const after = await lifecycleSnapshot(f.vendorId, `carry-${owner}-${kind}-later-${outcome.status}`);
      appendFileSync(process.env.R1_LIFECYCLE_EVIDENCE!, JSON.stringify({ label: 'later-result', owner, kind, vendorId: f.vendorId, status: outcome.status,
        error: outcome.status === 'rejected' ? { name: outcome.error.name, message: outcome.error.message, code: outcome.error.code } : null })+'\n');
      const prior = after.batches.find(b => b.id === firstId)!;
      expect(prior.lines).toEqual(frozen.lines); expect(new Prisma.Decimal(prior.netAmount).mul(100).toNumber()).toBe(30000);
      expect(prior.status).toBe('PAID');
      expect(outcome.status).toBe('fulfilled');
      if (outcome.status !== 'fulfilled') return;
      expect(outcome.value.netAmount).toBe('88.00');
      expect(after.claims.filter(c => c.payoutBatchId === outcome.value.id)).toHaveLength(0);
      expect(after.batches.find(b => b.id === outcome.value.id)!.lines.map(l => l.financeLedgerEntryId)).toEqual([f.additional.saleId]);
    });

  it.each(['adjustment','debt'] as const)('01B2B4 %s cancellation release repreparation and finalization preserve exact source history', async kind => {
    const f = await lifecycleFixture(kind);
    const firstId = await lifecyclePrepare('isolated', f.vendorId, f.actor);
    await cancelPayout(firstId, f.actor); await lifecycleSnapshot(f.vendorId, `${kind}-draft-release`);
    await expect(cancelPayout(firstId, f.actor)).rejects.toThrow();
    const secondId = await lifecyclePrepare('admin', f.vendorId, f.actor);
    await markR1Review(secondId);
    const cancellation = { payoutBatchId: secondId, actorUserId: f.actor, reason: 'Synthetic unsent-EFT cancellation', confirmEftNotSent: true };
    await cancelR1Review(cancellation); await lifecycleSnapshot(f.vendorId, `${kind}-review-release`);
    await expect(cancelR1Review(cancellation)).rejects.toThrow();
    const thirdId = await lifecyclePrepare('admin', f.vendorId, f.actor);
    await lifecyclePay(thirdId, f.actor, 30000);
    const beforeDuplicate = await lifecycleSnapshot(f.vendorId, `${kind}-finalized-after-two-releases`);
    await expect(markR1Paid(thirdId, { paidAt: new Date().toISOString(), eftDeclaredAt: new Date().toISOString() }, f.actor, 30000)).rejects.toThrow();
    const after = await lifecycleSnapshot(f.vendorId, `${kind}-duplicate-paid-rejected`);
    expect(after.claims).toEqual(beforeDuplicate.claims); expect(after.debtEvents).toEqual(beforeDuplicate.debtEvents);
    expect(after.claims.filter(c => c.status === 'RELEASED').map(c => c.reservedAmountMinor).sort()).toEqual([10000,10000]);
    expect(after.claims.filter(c => c.status === 'FINALIZED').map(c => c.reservedAmountMinor)).toEqual([10000]);
  });

  it('01B2B4 100 source split into ACTIVE 88 and RESERVED 12 restores and finalizes without counting release twice', async () => {
    const f = await lifecycleFixture('adjustment');
    await cancelSettlement(f.additional.draft.id, f.actor);
    const applicationDraft = await createDraft({ vendorId: f.vendorId, candidateScope: 'selected_allocations', selectedAllocationIds: [f.additional.allocationId], asOfDate: new Date() });
    expect(applicationDraft.lines.filter(l => l.lineType === 'REFUND_ADJUSTMENT').map(l => l.payableImpactMinor)).toEqual([-8800]);
    const payoutId = await lifecyclePrepare('admin', f.vendorId, f.actor);
    let state = await lifecycleSnapshot(f.vendorId, 'split-88-active-12-reserved');
    expect(state.claims.filter(c => c.status === 'RESERVED').map(c => c.reservedAmountMinor)).toEqual([1200]);
    await cancelSettlement(applicationDraft.id, f.actor);
    state = await lifecycleSnapshot(f.vendorId, 'split-cancelled-88-12-still-reserved');
    expect(state.adjustments[0]).toMatchObject({ appliedAmountMinor: 0, remainingAmountMinor: 10000 });
    const replacement = await createDraft({ vendorId: f.vendorId, candidateScope: 'selected_allocations', selectedAllocationIds: [f.additional.allocationId], asOfDate: new Date() });
    expect(replacement.lines.filter(l => l.lineType === 'REFUND_ADJUSTMENT').map(l => l.payableImpactMinor)).toEqual([-8800]);
    await lifecyclePay(payoutId, f.actor, 38800);
    state = await lifecycleSnapshot(f.vendorId, 'split-restored-88-finalized-12');
    expect(state.adjustments[0]).toMatchObject({ originalAmountMinor: 10000, appliedAmountMinor: 10000, remainingAmountMinor: 0 });
  });

  it.each(['adjustment','debt'] as const)('01B2B4 Admin %s cashless 88 finalization retains 12 for a subsequent exact 400 payout', async kind => {
    const f = await lifecycleFixture(kind,8800,10000,40000);
    const firstId = await lifecyclePrepare('admin', f.vendorId, f.actor);
    await markR1Review(firstId);
    const cashless = { payoutBatchId: firstId, actorUserId: f.actor, reason: 'Synthetic exact no-EFT completion', confirmCashlessCompletion: true, confirmEftNotSent: true };
    await completeR1Cashless(cashless);
    const first = await lifecycleSnapshot(f.vendorId, 'cashless-88-finalized-12-retained');
    if (kind === 'adjustment') expect(first.adjustments[0]).toMatchObject({ appliedAmountMinor: 8800, remainingAmountMinor: 1200 });
    const partial = await reconcile({ vendorId: f.vendorId, currency: 'TRY' });
    expect(partial.sources.find(source => source.sourceId === f.refund.sourceId)).toMatchObject({ status: 'VERIFIED', originalAmountMinor: 10000, appliedAmountMinor: 8800, remainingAmountMinor: 1200, activeReservationMinor: 0, unreservedAmountMinor: 1200 });
    expect(first.cashless).toHaveLength(1); expect(first.batches.find(b => b.id === firstId)!.paidAt).toBeNull();
    await completeR1Cashless(cashless);
    await approveSettlement(f.additional.draft.id, f.actor);
    const secondId = await lifecyclePrepare('admin', f.vendorId, f.actor);
    await lifecyclePay(secondId, f.actor,38800);
    const after = await lifecycleSnapshot(f.vendorId, 'cashless-88-then-positive-12-finalized');
    if (kind === 'adjustment') expect(after.adjustments[0]).toMatchObject({ originalAmountMinor:10000, appliedAmountMinor:10000, remainingAmountMinor:0 });
    const consumed = await reconcile({ vendorId: f.vendorId, currency: 'TRY' });
    expect(consumed.sources.find(source => source.sourceId === f.refund.sourceId)).toMatchObject({ status: 'VERIFIED', originalAmountMinor: 10000, appliedAmountMinor: 10000, remainingAmountMinor: 0, activeReservationMinor: 0, unreservedAmountMinor: 0 });
    appendFileSync(process.env.R1_LIFECYCLE_EVIDENCE!, JSON.stringify({ label: kind+'-partial-then-complete-source', vendorId: f.vendorId, partial, consumed })+'\n');
    expect(after.claims.filter(c => c.status === 'FINALIZED').map(c => c.reservedAmountMinor).sort((a,b)=>a-b)).toEqual([1200,8800]);
    expect(after.cashless).toHaveLength(1);
  });

  async function lifecycleGate(model: string, method: string, match: (input: any) => boolean, operation: () => Promise<unknown>) {
    const { prisma } = await import('../backend/src/db/prisma.js');
    const original = prisma.$transaction.bind(prisma);
    let announce!: (pid: number) => void; let release!: () => void; let captured = false;
    const ready = new Promise<number>(resolve => { announce = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(prisma,'$transaction').mockImplementation(((...args: unknown[]) => {
      const callback = args[0]; if (typeof callback !== 'function') return Reflect.apply(original,prisma,args);
      return Reflect.apply(original,prisma,[async (tx: object) => callback(new Proxy(tx, { get(target,key) {
        const value = Reflect.get(target,key);
        if (key !== model) return typeof value === 'function' ? value.bind(target) : value;
        return new Proxy(value,{ get(delegate,action) {
          const fn = Reflect.get(delegate,action);
          if (action !== method) return typeof fn === 'function' ? fn.bind(delegate) : fn;
          return async (...parameters: unknown[]) => {
            const result = await Reflect.apply(fn,delegate,parameters);
            if (!captured && match(parameters[0])) {
              captured = true;
              const [{pid}] = await Reflect.get(target,'$queryRaw').call(target,Prisma.sql`SELECT pg_backend_pid()::integer AS pid`);
              announce(pid); await released;
            }
            return result;
          };
        }});
      }})),args[1]]);
    }) as typeof prisma.$transaction);
    const promise = operation(); void promise.catch(()=>undefined);
    try {
      const pid = await Promise.race([ready,promise.then(()=>{throw new Error('Actual lifecycle write gate was not reached');})]);
      return { promise, pid, release: () => { release(); }, restore: () => spy.mockRestore() };
    } catch (error) { release(); spy.mockRestore(); throw error; }
  }
  async function lifecycleWaitForBlock(holder: number, label: string) {
    const deadline = performance.now()+3000;
    while (performance.now()<deadline) {
      const rows = await db.$queryRaw<Array<{pid:number;query:string;blockers:number[]}>>`
        SELECT pid,query,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND ${holder}=ANY(pg_blocking_pids(pid))`;
      if (rows.length) {
        appendFileSync(process.env.R1_LIFECYCLE_EVIDENCE!,JSON.stringify({label,holder,waiters:rows})+'\n');
        expect(rows.some(row=>row.query.includes('Vendor'))).toBe(true); return rows;
      }
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    throw new Error('Lifecycle peer did not reach the required actual Vendor lock wait');
  }
  function lifecycleConflict(error: unknown) {
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    if (error.code === 'P2034') return { code:error.code, sqlState:null, category:'SUPPORTED_P2034_SUBTYPE_UNAVAILABLE' };
    expect(error).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
    return {code:error.code,sqlState:'40001',category:'CONFIRMED_SERIALIZATION_REJECTION'};
  }

  it.each(['adjustment','debt'] as const)('01B2B4 release before %s repreparation exposes only committed free source capacity', async kind => {
    const f = await lifecycleFixture(kind);
    const firstId = await lifecyclePrepare('admin',f.vendorId,f.actor);
    await approveSettlement(f.additional.draft.id,f.actor);
    const independent = kind === 'adjustment' ? await lifecycleFixture('adjustment') : null;
    const gate = await lifecycleGate('payoutOffsetClaim','updateMany', input=>input.where?.payoutBatchId===firstId && input.data?.status==='RELEASED',()=>cancelPayout(firstId,f.actor));
    let peer!: ReturnType<typeof lifecyclePrepare>;
    try {
      const uncommitted = await lifecycleSnapshot(f.vendorId,`${kind}-uncommitted-release-not-visible`);
      expect(uncommitted.claims.filter(c=>c.status==='RESERVED').reduce((n,c)=>n+c.reservedAmountMinor,0)).toBe(10000);
      peer=lifecyclePrepare('admin',f.vendorId,f.actor); void peer.catch(()=>undefined);
      await lifecycleWaitForBlock(gate.pid,`${kind}-new-preparer-waits-for-release`);
      if (independent) {
        const bid=await lifecyclePrepare('admin',independent.vendorId,independent.actor);
        const bs=await lifecycleSnapshot(independent.vendorId,'different-vendor-progress-during-release-wait');
        expect(new Prisma.Decimal(bs.batches.find(b=>b.id===bid)!.netAmount).mul(100).toNumber()).toBe(30000);
      }
    } finally { gate.release(); }
    let newId: string;
    try { await gate.promise; newId=await peer; } finally { gate.restore(); }
    const after=await lifecycleSnapshot(f.vendorId,`${kind}-release-then-fresh-repreparation`);
    const batch=after.batches.find(b=>b.id===newId)!;
    // The earlier payout was cancelled. A NEW selection may legitimately include
    // both free 400 and 88 lines; no active selected payout was expanded.
    expect(batch.lines.map(l=>l.financeLedgerEntryId).sort()).toEqual([f.first.saleId,f.additional.saleId].sort());
    expect(new Prisma.Decimal(batch.netAmount).mul(100).toNumber()).toBe(38800);
    expect(after.claims.filter(c=>c.status==='RELEASED').reduce((n,c)=>n+c.reservedAmountMinor,0)).toBe(10000);
    expect(after.claims.filter(c=>c.status==='RESERVED').reduce((n,c)=>n+c.reservedAmountMinor,0)).toBe(10000);
  });

  it.each(['finalization-first','settlement-first'] as const)('01B2B4 %s preserves 88 FINALIZED plus 12 ACTIVE exact source authority', async ordering => {
    const f=await lifecycleFixture('adjustment',8800,10000,1200);
    await cancelSettlement(f.additional.draft.id,f.actor);
    const payoutId=await lifecyclePrepare('admin',f.vendorId,f.actor); await markR1Review(payoutId);
    const cashless={payoutBatchId:payoutId,actorUserId:f.actor,reason:'Synthetic exact lifecycle interleaving',confirmCashlessCompletion:true,confirmEftNotSent:true};
    const draftInput={vendorId:f.vendorId,candidateScope:'selected_allocations' as const,selectedAllocationIds:[f.additional.allocationId],asOfDate:new Date()};
    const gate=ordering==='finalization-first'
      ? await lifecycleGate('settlementRefundAdjustment','updateMany', input=>input.where?.id===f.refund.sourceId && input.data?.appliedAmountMinor?.increment===8800,()=>completeR1Cashless(cashless))
      : await lifecycleGate('settlementRefundAdjustmentApplication','create', input=>input.data?.settlementRefundAdjustmentId===f.refund.sourceId,()=>createDraft(draftInput));
    let peer!: Promise<unknown>;
    try {
      await lifecycleSnapshot(f.vendorId,`${ordering}-uncommitted-boundary`);
      peer=ordering==='finalization-first'?createDraft(draftInput):completeR1Cashless(cashless); void peer.catch(()=>undefined);
      await lifecycleWaitForBlock(gate.pid,`${ordering}-actual-vendor-lock-wait`);
    } finally { gate.release(); }
    let outcome: PromiseSettledResult<unknown>;
    try { await gate.promise; outcome=(await Promise.allSettled([peer]))[0]; } finally { gate.restore(); }
    if (outcome.status==='rejected') {
      const error=lifecycleConflict(outcome.reason);
      appendFileSync(process.env.R1_LIFECYCLE_EVIDENCE!,JSON.stringify({label:ordering+'-peer-rejected',vendorId:f.vendorId,error})+'\n');
      await lifecycleSnapshot(f.vendorId,ordering+'-confirmed-abort-no-partial-finalization');
      // Explicitly separate fresh manual completion after the proven aborted
      // request. This is not a hidden retry or an automatic policy change.
      if (ordering==='settlement-first') await completeR1Cashless(cashless);
      else await createDraft(draftInput);
    }
    const after=await lifecycleSnapshot(f.vendorId,ordering+'-final-88-plus-12');
    expect(after.adjustments[0]).toMatchObject({originalAmountMinor:10000,appliedAmountMinor:10000,remainingAmountMinor:0});
    expect(after.claims.filter(c=>c.status==='FINALIZED').map(c=>c.reservedAmountMinor)).toEqual([8800]);
    expect(after.adjustments[0].applications.filter(a=>a.status==='ACTIVE').map(a=>a.amountMinor)).toEqual([1200]);
    expect(after.cashless).toHaveLength(1);
  });


  // 01B2B6: test-only provider boundaries; production financial and hold writers are unchanged.
  const holdEnv:any={SHOPIFY_API_VERSION:'2026-01'};
  let providerSpy:any, pickupSpy:any, returnDetails:any;
  async function holdProvider() {
    if(providerSpy)return;
    const shopify=await import('../backend/src/modules/shopify/shopify-admin.service.js');
    const returns=await import('../backend/src/modules/returns/returns.service.js');
    providerSpy=vi.spyOn(shopify,'createShopifyAdminService').mockImplementation(()=>({fetchReturnDetails:async()=>returnDetails}) as any);
    pickupSpy=vi.spyOn(returns,'autoCreateKargonomiReturnShipmentForApprovedReturn').mockResolvedValue({attempted:false,skippedReason:'isolated-test-no-provider'} as any);
  }
  function holdEvidence(label:string,value:unknown){appendFileSync(process.env.HOLD_LIFECYCLE_EVIDENCE!,JSON.stringify({label,value},(_k,v)=>typeof v==='bigint'?String(v):v)+'\n');}
  function holdOutcome(r:PromiseSettledResult<any>){if(r.status==='fulfilled')return r;const e=r.reason;return{status:r.status,error:{name:e?.constructor?.name,code:e?.code,meta:e?.meta,message:e?.message,reasons:e?.reasons}};}
  async function holdSnapshot(vendorId:string,label:string){
    const reader=new PrismaClient({adapter:new PrismaPg({connectionString:url,max:1})});
    try{const state=await reader.$transaction(async(tx:any)=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;const out:any={identity:await tx.$queryRaw`SELECT current_database(),current_user,inet_server_port(),current_setting('data_directory'),system_identifier FROM pg_control_system()`};
      for(const n of ['vendorAllocation','returnRecord','refundRecord','refundEvidenceSnapshot','webhookEvent','customerCancellationRequest','customerCancellationRequestItem','settlementApproval','settlementApprovalLine','payoutBatch','payoutBatchLine','financeLedgerEntry','settlementRefundAdjustment','settlementRefundAdjustmentApplication','settlementRefundAdjustmentEvent','payoutOffsetClaim','payoutOffsetClaimEvent','vendorBalanceEvent','payoutR1CashlessCompletion','payoutR1MissedRefundReconciliation'])out[n]=await tx[n].findMany();return out;},{isolationLevel:'RepeatableRead'});holdEvidence(label,{vendorId,...state});return state;}finally{await reader.$disconnect();}
  }
  async function requestReturn(allocationId:string){
    await holdProvider();const a=await db.vendorAllocation.findUniqueOrThrow({where:{id:allocationId},include:{order:true}});if(a.order.sourceShopifyOrderId.startsWith('gid://shopify/Order/')){a.order=await db.shopifyOrder.update({where:{id:a.order.id},data:{sourceShopifyOrderId:a.order.sourceShopifyOrderId.split('/').at(-1)!}});}const sku=next('hold-sku');const sourceId=next('hold-line');const line=await db.shopifyOrderLineItem.create({data:{shopifyOrderId:a.sourceShopifyOrderId,sourceLineItemId:sourceId,sku,quantity:2}});await db.vendorAllocationLineItem.create({data:{vendorAllocationId:allocationId,shopifyLineItemId:line.id,quantity:2}});
    const gid=`gid://shopify/Return/${next('hold-return')}`;returnDetails={returnGid:gid,sourceShopifyReturnId:gid.split('/').at(-1),orderGid:a.order.sourceShopifyOrderId,status:'REQUESTED',source:'mock',returnTracking:null,createdAt:null,requestApprovedAt:null,closedAt:null,lineItems:[{returnLineItemGid:`gid://shopify/ReturnLineItem/${next('return-line')}`,lineItemGid:`gid://shopify/LineItem/${sourceId}`,sku,quantity:1,returnReason:'OTHER',returnReasonNote:null,customerNote:null}]};
    const event=await db.webhookEvent.create({data:{sourceShopDomain:'synthetic.example.test',topic:'returns/request'}});const {ingestReturnRequestWebhook}=await import('../backend/src/modules/shopify/return-lifecycle-ingestion.service.js');const r=await ingestReturnRequestWebhook(holdEnv,{event,payload:{admin_graphql_api_id:gid}});expect(r.ok,JSON.stringify(r)).toBe(true);const record=await db.returnRecord.findFirstOrThrow({where:{sourceShopifyReturnGid:gid,vendorAllocationId:allocationId}});return {record,details:{...returnDetails},line};
  }
  async function publishReturn(r:Awaited<ReturnType<typeof requestReturn>>,topic:'returns/approve'|'returns/decline'|'returns/close'){
    const statuses={'returns/approve':'OPEN','returns/decline':'DECLINED','returns/close':'CLOSED'};returnDetails={...r.details,status:statuses[topic]};const event=await db.webhookEvent.create({data:{sourceShopDomain:'synthetic.example.test',topic}});const {applyReturnLifecycleStatusWebhook}=await import('../backend/src/modules/shopify/return-lifecycle-ingestion.service.js');const out=await applyReturnLifecycleStatusWebhook(holdEnv,topic,{event,payload:{admin_graphql_api_id:r.record.sourceShopifyReturnGid}});expect(out.ok,JSON.stringify(out)).toBe(true);return out;
  }
  async function holdFixture(stage:string){
    if(stage==='r1-paid'||stage==='cashless'){
      const x=await lifecycleFixture('adjustment',stage==='cashless'?10000:40000,10000);const id=await lifecyclePrepare('admin',x.vendorId,x.actor);await markR1Review(id);return{vendorId:x.vendorId,actor:x.actor,allocationId:x.first.allocationId,saleId:x.first.saleId,draft:x.first.draft,batchId:id,minor:stage==='cashless'?0:30000};
    }
    const vendorId=next('hold-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const actor=await lifecycleAdmin();const sale=await makeEligibleUnsettledSale(vendorId,40000,0);let draft:any,batchId:string|undefined;
    if(stage!=='draft'){draft=await createDraft({vendorId,candidateScope:'selected_allocations',selectedAllocationIds:[sale.allocationId],asOfDate:new Date()});if(stage!=='approve')await approveSettlement(draft.id,actor);}
    if(['review','paid','r1-review'].includes(stage)){batchId=stage==='r1-review'?undefined:(await preparePayout({vendorId},actor)).id;if(stage==='paid')await markReview(batchId!);}
    return{vendorId,actor,...sale,draft,batchId,minor:40000};
  }
  async function holdOperation(stage:string,x:any){
    if(stage==='draft')return createDraft({vendorId:x.vendorId,candidateScope:'selected_allocations',selectedAllocationIds:[x.allocationId],asOfDate:new Date()});
    if(stage==='approve')return approveSettlement(x.draft.id,x.actor);
    if(stage==='prepare')return preparePayout({vendorId:x.vendorId},x.actor);
    if(stage==='review')return markReview(x.batchId);
    if(stage==='paid')return markPaid(x.batchId,{paidAt:new Date().toISOString(),paymentReference:next('synthetic-payment')},x.actor);
    if(stage==='r1-review')return markR1Review(x.batchId);
    if(stage==='r1-paid')return markR1Paid(x.batchId,{paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next('synthetic-attestation')},x.actor,x.minor);
    return completeR1Cashless({payoutBatchId:x.batchId,actorUserId:x.actor,reason:'Synthetic cashless control',confirmCashlessCompletion:true,confirmEftNotSent:true});
  }
  it.each(['draft','approve','prepare','review','paid','r1-paid','cashless'])('01B2B6 active Return Hold blocks %s and release restores eligibility',async stage=>{
    const x=await holdFixture(stage);const r=await requestReturn(x.allocationId);await publishReturn(r,'returns/approve');const before=await holdSnapshot(x.vendorId,`return active ${stage}`);const result=await Promise.allSettled([holdOperation(stage,x)]);const after=await holdSnapshot(x.vendorId,`return rejected ${stage}`);holdEvidence(`return ${stage} outcome`,result.map(holdOutcome));expect(result[0].status).toBe('rejected');
    expect(after.payoutBatch).toEqual(before.payoutBatch);expect(after.payoutOffsetClaim).toEqual(before.payoutOffsetClaim);expect(after.settlementApproval).toEqual(before.settlementApproval);await publishReturn(r,'returns/decline');const fresh=await holdOperation(stage,x);holdEvidence(`return release ${stage} success`,fresh);await holdSnapshot(x.vendorId,`return released ${stage}`);
  });
  async function vendorBarrier(vendorId:string){let entered!:()=>void,release!:()=>void;let pid=0;const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);const task=db.$transaction(async tx=>{await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${vendorId} FOR UPDATE`;const [r]=await tx.$queryRaw<Array<{pid:number}>>`SELECT pg_backend_pid() AS pid`;pid=r.pid;entered();await gate;});await ready;return{pid,release:async()=>{release();await task;}};}
  async function holdWait(blocker:number){const deadline=Date.now()+2000;do{const rows=await db.$queryRaw<any[]>`SELECT pid,query,wait_event_type,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND ${blocker}=ANY(pg_blocking_pids(pid))`;if(rows.length){holdEvidence('financial waiting',rows);return rows;}await new Promise(r=>setTimeout(r,5));}while(Date.now()<deadline);throw new Error('Required financial wait was not observed');}
  it.each(['prepare','r1-review','r1-paid','cashless'])('01B2B6 Return Hold publishes during %s Vendor wait before validation',async stage=>{
    let x:any;if(stage==='r1-review'){const z=await lifecycleFixture('adjustment');const batchId=await lifecyclePrepare('admin',z.vendorId,z.actor);x={vendorId:z.vendorId,actor:z.actor,allocationId:z.first.allocationId,saleId:z.first.saleId,draft:z.first.draft,batchId,minor:30000};}else x=await holdFixture(stage);
    const r=await requestReturn(x.allocationId);const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {prisma}=await import('../backend/src/db/prisma.js');const gate=holdBeforeCommit(prisma);const publisher=publishReturn(r,'returns/approve');await gate.ready;const pending=Promise.allSettled([holdOperation(stage,x)]);
    try{await holdWait(gate.pid());gate.release();await publisher;await holdSnapshot(x.vendorId,`wait ${stage} hold committed`);const result=await pending;await holdSnapshot(x.vendorId,`wait ${stage} financial completed`);holdEvidence(`wait ${stage} outcome`,result.map(holdOutcome));expect(result[0].status).toBe('rejected');}finally{gate.release();gate.restore();await Promise.allSettled([publisher,pending]);}
  });
  it('01B2B6 Return Hold publishes after Approval snapshot before actual revalidation',async()=>{
    const x=await holdFixture('approve'),r=await requestReturn(x.allocationId);const {prisma}=await import('../backend/src/db/prisma.js');const original=prisma.$transaction.bind(prisma);let signal!:()=>void,release!:()=>void;const ready=new Promise<void>(q=>signal=q),gate=new Promise<void>(q=>release=q);let used=false;
    // Current Approval acquires Vendor before its detail read. Establish the
    // real Serializable snapshot before that coordination statement, so the
    // publisher can commit without waiting on the test's own held Vendor lock.
    const spy=vi.spyOn(prisma,'$transaction').mockImplementation(((callback:any,options:any)=>{
      if(used||typeof callback!=='function')return original(callback,options);used=true;
      return original(async(tx:any)=>callback(new Proxy(tx,{get(t,k){
        if(k!=='$queryRaw')return Reflect.get(t,k);
        return async(...args:any[])=>{
          const sql=String(args[0]?.sql??args[0]?.strings?.join('')??'');
          if(sql.includes('"Vendor"')&&sql.includes('FOR UPDATE')){
            const before=await tx.settlementApproval.findUnique({where:{id:x.draft.id},include:{lines:true}});
            expect(before.status).toBe('DRAFT');
            holdEvidence('Approval snapshot before Vendor coordination',await tx.$queryRaw`SELECT pg_backend_pid() AS pid,txid_current_snapshot()::text AS snapshot`);
            signal();await gate;
          }
          return tx.$queryRaw(...args);
        };
      }})),options);
    }) as any);
    const pending=Promise.allSettled([approveSettlement(x.draft.id,x.actor)]);
    try{await ready;await publishReturn(r,'returns/approve');await holdSnapshot(x.vendorId,'Approval hold committed before validation');release();const result=await pending;await holdSnapshot(x.vendorId,'Approval after stale validation');holdEvidence('Approval snapshot outcome',result.map(holdOutcome));expect(result[0].status).toBe('rejected');}finally{release();spy.mockRestore();await pending;}
  });
  it('01B2B6 hold release during waiting preparation is fresh and allocation scoped',async()=>{
    const x=await holdFixture('prepare'),r=await requestReturn(x.allocationId);await publishReturn(r,'returns/approve');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {prisma}=await import('../backend/src/db/prisma.js');const gate=holdBeforeCommit(prisma);const publisher=publishReturn(r,'returns/decline');await gate.ready;const pending=Promise.allSettled([preparePayout({vendorId:x.vendorId},x.actor)]);
    try{await holdWait(gate.pid());gate.release();await publisher;const result=await pending;holdEvidence('release wait result',result.map(holdOutcome));expect(result[0].status).toBe('fulfilled');await holdSnapshot(x.vendorId,'release during preparation final');}finally{gate.release();gate.restore();await Promise.allSettled([publisher,pending]);}
    const sibling=await lifecycleDraft(x.vendorId,8800,x.actor);const old=await requestReturn(x.allocationId);await publishReturn(old,'returns/approve');const nextPayout=await preparePayout({vendorId:x.vendorId},x.actor);expect(nextPayout.lines?.map(l=>l.financeLedgerEntryId)).toEqual([sibling.saleId]);const y=await holdFixture('prepare');const independent=await preparePayout({vendorId:y.vendorId},y.actor);expect(independent.netAmount).toBe('400.00');await holdSnapshot(x.vendorId,'same Vendor separate allocation and independent Vendor');
  });
  it('01B2B6 multiple real return identities with unrelated refund effect: observation without new business assertion',async()=>{
    const x=await holdFixture('prepare');const first=await requestReturn(x.allocationId);await publishReturn(first,'returns/approve');await publishReturn(first,'returns/close');
    const fakeSale={allocationId:x.allocationId,saleId:x.saleId,commissionPercent:0};const refund=await refundForEligibleSale(x.vendorId,fakeSale as any,1000);
    const second=await requestReturn(x.allocationId);await publishReturn(second,'returns/approve');const {hasApprovedOpenReturnHold}=await import('../backend/src/modules/finance/settlement-return-hold.service.js');const allocation=await db.vendorAllocation.findUniqueOrThrow({where:{id:x.allocationId},include:{returnRecords:true,refundRecords:true}});const predicate=hasApprovedOpenReturnHold({entryType:'sale',vendorAllocation:allocation});const result=await Promise.allSettled([preparePayout({vendorId:x.vendorId},x.actor)]);await holdSnapshot(x.vendorId,'multi-return refund effect final');holdEvidence('multi-return observation',{first:first.record.id,second:second.record.id,refund,predicate,result:result.map(holdOutcome)});expect(allocation.returnRecords.some(r=>r.id===second.record.id&&r.returnLifecycleStatus==='approved'&&!r.sourceShopifyRefundId)).toBe(true);expect(predicate).toBe(false);
  });

  async function cancellationFixture(){
    const vendorId=next('cancel-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const actor=await lifecycleAdmin();const orderId=next('cancel-order');const sourceId=next('external-order');await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:sourceId,sourceShopifyOrderNumber:`#${sourceId}`,currency:'TRY'}});const allocations:any[]=[];const items:any[]=[];
    for(let n=0;n<2;n++){const a=await db.vendorAllocation.create({data:{id:next('cancel-allocation'),sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:`#${sourceId}`,originalVendorId:vendorId,assignedVendorId:vendorId,outboundMethodSnapshot:'KARGONOMI'}});const line=await db.shopifyOrderLineItem.create({data:{shopifyOrderId:orderId,sourceLineItemId:next('cancel-line'),quantity:1}});await db.vendorAllocationLineItem.create({data:{vendorAllocationId:a.id,shopifyLineItemId:line.id,quantity:1}});await db.financeLedgerEntry.create({data:{id:next('cancel-sale'),vendorAllocationId:a.id,vendorId,entryType:'sale',amount:'200.00',commissionPercentSnapshot:0,commissionVatPercentSnapshot:20,settlementDelayDaysSnapshot:0,settlementStatus:'ACCRUING',payoutStatus:'PENDING'}});allocations.push(a);items.push({vendorAllocationId:a.id,shopifyOrderLineItemId:line.id,requestedQuantity:1});}
    return{vendorId,actor,orderId,allocations,input:{shopifyOrderId:orderId,shopDomain:'synthetic.example.test',shopifyCustomerId:next('customer'),reasonCode:'CUSTOMER_REQUEST',idempotencyKey:next('request'),items}};
  }
  it.each(['pending','approved_for_refund'])('01B2B6 real customer cancellation %s preserves nonmonetary financial hold',async stage=>{
    const x=await cancellationFixture();const service=await import('../backend/src/modules/orders/customer-cancellation-request.service.js');const created=await service.createPendingCustomerCancellationRequest(x.input);expect(created.idempotent).toBe(false);expect((await service.createPendingCustomerCancellationRequest(x.input)).request.id).toBe(created.request.id);
    if(stage==='approved_for_refund')await service.approveCustomerCancellationItemForRefund({requestId:created.request.id,itemId:created.request.items[0].id,reviewedByUserId:x.actor,reviewReason:'Synthetic authorization only, no refund'});
    // A later externally observed delivery is fixture evidence, not an outbound shipment or cancellation-policy bypass.
    for(const a of x.allocations){await db.vendorAllocation.update({where:{id:a.id},data:{fulfillmentStatus:'Fulfilled',shippingStatus:'Delivered'}});const exec=await db.shipmentExecution.create({data:{id:next('late-observation-execution'),allocationId:a.id,vendorId:x.vendorId,provider:'KARGONOMI',providerShipmentId:next('external-delivery'),shipmentStatus:'DELIVERED',requestSnapshot:{}}});await recordDelivery({allocationId:a.id,source:{method:'KARGONOMI',shipmentExecutionId:exec.id,sourceReference:exec.providerShipmentId!}},db as never);}
    const {hasActiveCustomerCancellationFinanceHold}=await import('../backend/src/modules/finance/customer-cancellation-finance-hold.service.js');const rows=await db.vendorAllocation.findMany({where:{id:{in:x.allocations.map(a=>a.id)}},include:{customerCancellationRequestItems:{include:{request:true}}}});expect(rows.every(hasActiveCustomerCancellationFinanceHold)).toBe(true);
    const result=await Promise.allSettled([createDraft({vendorId:x.vendorId,asOfDate:new Date()})]);await holdSnapshot(x.vendorId,`customer cancellation ${stage} final`);holdEvidence(`customer cancellation ${stage}`,{requestId:created.request.id,items:rows.map(a=>({allocationId:a.id,items:a.customerCancellationRequestItems.map(i=>({id:i.id,status:i.status,parent:i.request.status}))})),result:result.map(holdOutcome)});expect(result[0].status).toBe('rejected');expect(await db.settlementApproval.count({where:{vendorId:x.vendorId}})).toBe(0);expect(await db.vendorBalanceEvent.count({where:{vendorId:x.vendorId}})).toBe(0);expect(await db.refundRecord.count({where:{vendorAllocationId:{in:x.allocations.map(a=>a.id)}}})).toBe(0);
  });
  it('01B2B6 actual late customer request cannot invent a hold after eligible financial authority',async()=>{
    const x=await holdFixture('prepare');const a=await db.vendorAllocation.findUniqueOrThrow({where:{id:x.allocationId},include:{order:true}});const line=await db.shopifyOrderLineItem.create({data:{shopifyOrderId:a.sourceShopifyOrderId,sourceLineItemId:next('late-line'),quantity:1}});await db.vendorAllocationLineItem.create({data:{vendorAllocationId:a.id,shopifyLineItemId:line.id,quantity:1}});const {createPendingCustomerCancellationRequest}=await import('../backend/src/modules/orders/customer-cancellation-request.service.js');const result=await Promise.allSettled([createPendingCustomerCancellationRequest({shopifyOrderId:a.sourceShopifyOrderId,shopDomain:'synthetic.example.test',shopifyCustomerId:next('late-customer'),reasonCode:'CUSTOMER_REQUEST',idempotencyKey:next('late-request'),items:[{vendorAllocationId:a.id,shopifyOrderLineItemId:line.id,requestedQuantity:1}]})]);await holdSnapshot(x.vendorId,'late cancellation request final');holdEvidence('late cancellation request outcome',result.map(holdOutcome));expect(result[0].status).toBe('rejected');expect(await db.customerCancellationRequest.count({where:{shopifyOrderId:a.sourceShopifyOrderId}})).toBe(0);
  });


  it('01B2B6 release during Serializable wait is conservative and independent Vendor progresses',async()=>{
    const z=await lifecycleFixture('adjustment');const batchId=await lifecyclePrepare('admin',z.vendorId,z.actor);const r=await requestReturn(z.first.allocationId);await publishReturn(r,'returns/approve');const y=await holdFixture('prepare');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {prisma}=await import('../backend/src/db/prisma.js');const gate=holdBeforeCommit(prisma);const publisher=publishReturn(r,'returns/decline');await gate.ready;const pending=Promise.allSettled([markR1Review(batchId)]);
    try{await holdWait(gate.pid());const independent=await preparePayout({vendorId:y.vendorId},y.actor);expect(independent.netAmount).toBe('400.00');gate.release();await publisher;const result=await pending;await holdSnapshot(z.vendorId,'Serializable release stale rejection');holdEvidence('Serializable release observation',{independent,operation:result.map(holdOutcome)});expect(result[0].status).toBe('rejected');await markR1Review(batchId);await holdSnapshot(z.vendorId,'Serializable release fresh manual invocation succeeds');}finally{gate.release();gate.restore();await Promise.allSettled([publisher,pending]);}
  });

  it.each(['approve','r1-review','r1-paid','cashless'])('01B3.2 hold publisher fences waiting %s with no financial mutation',async(stage)=>{
    let x:any;
    if(stage==='r1-review') {const z=await lifecycleFixture('adjustment');const batchId=await lifecyclePrepare('admin',z.vendorId,z.actor);x={vendorId:z.vendorId,actor:z.actor,allocationId:z.first.allocationId,saleId:z.first.saleId,draft:z.first.draft,batchId,minor:30000};}
    else x=await holdFixture(stage);
    const r=await requestReturn(x.allocationId);
    const {prisma}=await import('../backend/src/db/prisma.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');
    const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const before=await holdSnapshot(x.vendorId,`01B3.2 ${stage} before publisher`);
    const gate=holdBeforeCommit(prisma);const publisher=publishReturn(r,'returns/approve');let pending:any;
    try {
      await gate.ready;pending=Promise.allSettled([holdOperation(stage,x)]);
      await waitBlocked(db,gate.pid());gate.release();await publisher;const result=await pending;
      const after=await holdSnapshot(x.vendorId,`01B3.2 ${stage} rollback after hold publication`);
      holdEvidence('01B3.2 hold publisher outcome',{stage,result:result.map(holdOutcome)});
      expect(result[0].status).toBe('rejected');
      expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      expect(after.payoutBatch).toEqual(before.payoutBatch);
      expect(after.payoutOffsetClaim).toEqual(before.payoutOffsetClaim);
      expect(after.settlementApproval).toEqual(before.settlementApproval);
      expect(after.vendorBalanceEvent).toEqual(before.vendorBalanceEvent);
      expect(after.settlementRefundAdjustment).toEqual(before.settlementRefundAdjustment);
      expect(after.payoutR1CashlessCompletion).toEqual(before.payoutR1CashlessCompletion);
      expect(after.returnRecord.find((v:any)=>v.id===r.record.id).returnLifecycleStatus).toBe('approved');
    } finally {gate.release();gate.restore();await Promise.allSettled([publisher]);if(pending)await pending;}
  });
  it('01B3.2 financial-first Approval commits then hold publishes without rewriting frozen money',async()=>{
    const x=await holdFixture('approve');const r=await requestReturn(x.allocationId);
    const {gateSettlementWrite,waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=await gateSettlementWrite(x.draft.id,'APPROVED');const approving=holdOperation('approve',x);let publishing:any;
    try {const pid=await gate.ready;publishing=publishReturn(r,'returns/approve');await waitBlocked(db,pid);gate.release();await approving;await publishing;
      const final=await holdSnapshot(x.vendorId,'01B3.2 financial-first Approval then hold');
      expect(final.settlementApproval.find((a:any)=>a.id===x.draft.id)).toMatchObject({status:'APPROVED',netPayableMinor:40000});
      expect(final.returnRecord.find((a:any)=>a.id===r.record.id).returnLifecycleStatus).toBe('approved');
      await expect(preparePayout({vendorId:x.vendorId},x.actor)).rejects.toThrow();
    } finally {gate.release();gate.restore();await Promise.allSettled([approving]);if(publishing)await Promise.allSettled([publishing]);}
  });
  it('01B3.2 held Vendor does not block independent Vendor and RC sees released hold',async()=>{
    const x=await holdFixture('prepare');const r=await requestReturn(x.allocationId);await publishReturn(r,'returns/approve');
    const y=await holdFixture('prepare');
    const {prisma}=await import('../backend/src/db/prisma.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');
    const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=holdBeforeCommit(prisma);const releasing=publishReturn(r,'returns/decline');let pending:any;
    try {await gate.ready;pending=preparePayout({vendorId:x.vendorId},x.actor);await waitBlocked(db,gate.pid());
      const independent=await preparePayout({vendorId:y.vendorId},y.actor);expect(independent.netAmount).toBe('400.00');
      gate.release();await releasing;const result=await pending;expect(result.netAmount).toBe('400.00');await holdSnapshot(x.vendorId,'01B3.2 release and independent Vendor');
    } finally {gate.release();gate.restore();await Promise.allSettled([releasing]);if(pending)await Promise.allSettled([pending]);}
  });

  it('01B3.2 actual canonical Return reconciliation publishes before waiting Approval',async()=>{
    const x=await holdFixture('approve');const r=await requestReturn(x.allocationId);
    const order=await db.shopifyOrder.findUniqueOrThrow({where:{id:r.line.shopifyOrderId},include:{lineItems:true}});
    const {applyCanonicalReturnsInTransaction}=await import('../backend/src/modules/reconciliation/canonical-return-reconciliation.service.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');
    const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const canonical={returnGid:r.record.sourceShopifyReturnGid!,sourceShopifyReturnId:r.record.sourceShopifyReturnId!,status:'OPEN',createdAt:null,requestApprovedAt:null,
      returnLineItems:[{returnLineItemGid:r.details.lineItems[0].returnLineItemGid,fulfillmentLineItemGid:null,lineItemGid:r.details.lineItems[0].lineItemGid,
      sourceLineItemId:r.record.sourceShopifyLineItemId,sku:r.line.sku,returnReason:'OTHER',returnReasonNote:null,customerNote:null}]};
    const gate=holdBeforeCommit(db);const publishing=db.$transaction(tx=>applyCanonicalReturnsInTransaction({tx,shopifyOrder:order,canonicalReturns:[canonical]}));let pending:any;
    try{await Promise.race([gate.ready,publishing.then(()=>{throw new Error('Required integrity write gate not reached');})]);pending=Promise.allSettled([approveSettlement(x.draft.id,x.actor)]);await waitBlocked(db,gate.pid());gate.release();await publishing;
      const result=await pending;expect(result[0].status).toBe('rejected');expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      const state=await holdSnapshot(x.vendorId,'01B3.2 canonical Return publication fenced Approval');expect(state.settlementApproval.find((a:any)=>a.id===x.draft.id)).toMatchObject({status:'DRAFT',netPayableMinor:40000});
      expect(state.returnRecord.find((a:any)=>a.id===r.record.id).returnLifecycleStatus).toBe('approved');
    }finally{gate.release();gate.restore();await Promise.allSettled([publishing]);if(pending)await pending;}
  });

  it.each(['residual','reserved','unknown','duplicate-offset','mixed','foreign-currency','released'] as const)('01B3.2.1 exact debt fallback preserves %s source restrictions',async mode=>{
    const f=await lifecycleFixture('debt',mode==='residual'?8800:40000);const id=await lifecyclePrepare('admin',f.vendorId,f.actor);
    if(mode==='released')await cancelPayout(id,f.actor);
    else if(mode!=='reserved') {
      if(mode==='residual'){await markR1Review(id);await completeR1Cashless({payoutBatchId:id,actorUserId:f.actor,reason:'Synthetic partial',confirmCashlessCompletion:true,confirmEftNotSent:true});}
      else await lifecyclePay(id,f.actor,30000);
    }
    await approveSettlement(f.additional.draft.id,f.actor);
    const before=await lifecycleSnapshot(f.vendorId,`01B3.2.1 ${mode} before fallback`);
    if(mode==='unknown')await db.vendorBalanceEvent.create({data:{vendorId:f.vendorId,currency:'TRY',type:'MANUAL_ADJUSTMENT',amountMinor:0,sourceType:'test-only-unknown',sourceId:next('unknown'),idempotencyKey:next('unknown-key')}});
    if(mode==='duplicate-offset'){
      const event=before.debtEvents.find(e=>e.type==='VENDOR_DEBT_OFFSET')!;
      await db.vendorBalanceEvent.create({data:{vendorId:f.vendorId,currency:'TRY',type:'VENDOR_DEBT_OFFSET',amountMinor:event.amountMinor,sourceType:event.sourceType,sourceId:event.sourceId,payoutBatchId:event.payoutBatchId,idempotencyKey:next('duplicate-attribution')}});
    }
    if(mode==='mixed')await makeRefund(f.vendorId,f.original,2000,'debt');
    if(mode==='foreign-currency')await db.vendorBalanceEvent.create({data:{vendorId:f.vendorId,currency:'USD',type:'VENDOR_DEBT_CREATED',amountMinor:-100,sourceType:'test-only-foreign',sourceId:next('foreign'),idempotencyKey:next('foreign-key')}});
    const {prepareAdminPayoutBatchWithR1,preparePayoutBatch}=await import('../backend/src/modules/finance/finance.service.js');
    const expectedBatches=await db.payoutBatch.findMany({where:{vendorId:f.vendorId},include:{lines:true}});
    if(mode!=='released')await expect(preparePayoutBatch({vendorId:f.vendorId},f.actor)).rejects.toThrow();
    if(['unknown','duplicate-offset','foreign-currency'].includes(mode))await expect(prepareAdminPayoutBatchWithR1({vendorId:f.vendorId},f.actor,next('bad-fallback'))).rejects.toThrow();
    const state=mode==='duplicate-offset'?await holdSnapshot(f.vendorId,`01B3.2.1 malformed duplicate attribution rejected`):await lifecycleSnapshot(f.vendorId,`01B3.2.1 ${mode} after negative fallback`);
    if(mode==='duplicate-offset'){expect(state.payoutOffsetClaim.filter((c:any)=>c.vendorId===f.vendorId)).toHaveLength(before.claims.length);expect(state.payoutBatch.filter((b:any)=>b.vendorId===f.vendorId)).toHaveLength(expectedBatches.length);}
    else{expect(state.batches).toEqual(expectedBatches);expect(state.claims).toEqual(before.claims);}
    if(mode==='released'){
      const nextId=await lifecyclePrepare('admin',f.vendorId,f.actor);const final=await lifecycleSnapshot(f.vendorId,'01B3.2.1 released history not consumed');
      expect(final.claims.filter(c=>c.status==='FINALIZED')).toHaveLength(0);
      expect(final.claims.filter(c=>c.status==='RELEASED')).toHaveLength(1);
      expect(final.claims.filter(c=>c.payoutBatchId===nextId&&c.status==='RESERVED').reduce((n,c)=>n+c.reservedAmountMinor,0)).toBe(10000);
      expect(final.batches.find(b=>b.id===nextId)!.netAmount.toString()).toBe('388');
    }
    if(mode==='residual'||mode==='mixed'){
      const result=await prepareAdminPayoutBatchWithR1({vendorId:f.vendorId},f.actor,next('remaining-debt'));
      const after=await lifecycleSnapshot(f.vendorId,'01B3.2.1 mixed/residual registered R1 retains exact remaining');
      const reserved=after.claims.filter(c=>c.payoutBatchId===result.id&&c.status==='RESERVED').reduce((n,c)=>n+c.reservedAmountMinor,0);
      expect(reserved).toBe(mode==='residual'?1200:2000);
      expect(result.netAmount).toBe(mode==='residual'?'76.00':'68.00');
    }
  });
  it('01B3.2.1 no-offset isolated R1 still rejects after exact consumed debt; Admin preserves old history',async()=>{
    const f=await lifecycleFixture('debt');const first=await lifecyclePrepare('admin',f.vendorId,f.actor);await lifecyclePay(first,f.actor,30000);
    await approveSettlement(f.additional.draft.id,f.actor);const before=await lifecycleSnapshot(f.vendorId,'01B3.2.1 complete debt history before continuation');
    await expect(prepareR1Payout({vendorId:f.vendorId},f.actor,next('isolated-empty'))).rejects.toThrow();
    const nextId=await lifecyclePrepare('admin',f.vendorId,f.actor);const after=await lifecycleSnapshot(f.vendorId,'01B3.2.1 Admin88 no new consumption');
    expect(after.claims).toEqual(before.claims);expect(after.debtEvents).toEqual(before.debtEvents);
    expect(after.batches.find(b=>b.id===first)).toEqual(before.batches.find(b=>b.id===first));
    expect(after.batches.find(b=>b.id===nextId)!.netAmount.toString()).toBe('88');
  });
  it('01B3.2.1 integrity publication fences waiting Approval and verified resolution reopens only existing eligibility',async()=>{
    const x=await holdFixture('approve');const {prisma}=await import('../backend/src/db/prisma.js');
    const {createOrUpdateAlert,resolveAlert}=await import('../backend/src/modules/finance/finance-integrity-alert.service.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=holdBeforeCommit(prisma);const publishing=createOrUpdateAlert({dedupeKey:next('integrity'),vendorAllocationId:x.allocationId,severity:'critical',category:'multiple_active_sale_ledgers',reason:'Synthetic accepted integrity restriction'});let pending:any,alert:any;
    try{await Promise.race([gate.ready,publishing.then(()=>{throw new Error('Required integrity write gate not reached');})]);pending=Promise.allSettled([approveSettlement(x.draft.id,x.actor)]);await waitBlocked(db,gate.pid());gate.release();alert=await publishing;const result=await pending;
      expect(result[0].status).toBe('rejected');expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      const state=await holdSnapshot(x.vendorId,'01B3.2.1 integrity publication rollback');expect(state.settlementApproval.find((a:any)=>a.id===x.draft.id).status).toBe('DRAFT');
      await expect(approveSettlement(x.draft.id,x.actor)).rejects.toThrow();
    }finally{gate.release();gate.restore();await Promise.allSettled([publishing]);if(pending)await pending;}
    await resolveAlert({id:alert.id,resolutionNote:'Synthetic source repaired'});await approveSettlement(x.draft.id,x.actor);await holdSnapshot(x.vendorId,'01B3.2.1 integrity release current eligibility');
  });
  it('01B3.2.1 abandoned approved Return release is atomic and waiting RC prepares only after commit',async()=>{
    const x=await holdFixture('prepare');const r=await requestReturn(x.allocationId);await publishReturn(r,'returns/approve');
    const {runAbandonedApprovedReturnAutoCancel}=await import('../backend/src/modules/returns/abandoned-approved-return-auto-cancel.service.js');
    const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const service:any={fetchReturnCancellationState:async()=>({returnGid:r.record.sourceShopifyReturnGid,status:'CANCELED',requestApprovedAt:null,closedAt:new Date().toISOString(),refundIds:[],transactionIds:[],reverseFulfillmentOrders:[],source:'shopify_admin'})};
    const gate=await lifecycleGate('returnRecord','update',input=>input.where?.id===r.record.id && input.data?.returnLifecycleStatus==='cancelled',()=>runAbandonedApprovedReturnAutoCancel(holdEnv,{now:new Date(Date.now()+30*86400000),shopifyAdminService:service}));const releasing=gate.promise;let pending:any;
    try{const uncommitted=await holdSnapshot(x.vendorId,'01B3.2.1 abandoned release uncommitted');expect(uncommitted.returnRecord.find((a:any)=>a.id===r.record.id).returnLifecycleStatus).toBe('approved');
      pending=preparePayout({vendorId:x.vendorId},x.actor);void pending.catch(()=>undefined);await waitBlocked(db,gate.pid);gate.release();await releasing;expect((await pending).netAmount).toBe('400.00');
      const after=await holdSnapshot(x.vendorId,'01B3.2.1 abandoned release committed');expect(after.returnRecord.find((a:any)=>a.id===r.record.id).returnLifecycleStatus).toBe('cancelled');
    }finally{gate.release();gate.restore();await Promise.allSettled([releasing]);if(pending)await Promise.allSettled([pending]);}
  });
  it('01B3.2.1 terminal customer cancellation releases sibling hold only after actual transaction commit',async()=>{
    const x=await cancellationFixture();const {createPendingCustomerCancellationRequest}=await import('../backend/src/modules/orders/customer-cancellation-request.service.js');
    const created=await createPendingCustomerCancellationRequest(x.input);await db.customerCancellationRequestItem.updateMany({where:{requestId:created.request.id},data:{status:'REFUNDED_AWAITING_ORDER_CANCEL'}});await db.customerCancellationRequest.update({where:{id:created.request.id},data:{status:'REFUNDED_AWAITING_ORDER_CANCEL'}});
    const {processCustomerCancellationOrderCancel}=await import('../backend/src/modules/orders/customer-cancellation-order-cancel.service.js');
    const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const service:any={fetchCustomerCancellationOrderSnapshot:async()=>({cancelledAt:new Date().toISOString()})};
    const gate=holdBeforeCommit(prisma);const release=processCustomerCancellationOrderCancel({itemId:created.request.items[0].id,shopifyAdminService:service});let peer:any;
    try{await gate.ready;peer=db.$transaction(async tx=>{const {coordinateAllocationFinancialVendors}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');await coordinateAllocationFinancialVendors(tx,x.allocations.map(a=>a.id));return tx.customerCancellationRequestItem.findUniqueOrThrow({where:{id:created.request.items[0].id}});});
      await waitBlocked(db,gate.pid());gate.release();expect((await release).orderCancelled).toBe(true);expect((await peer).status).toBe('APPROVED');await holdSnapshot(x.vendorId,'01B3.2.1 terminal cancellation exact sibling state');
    }finally{gate.release();gate.restore();await Promise.allSettled([release]);if(peer)await peer;}
  });

  it.each(['commit','rollback'] as const)('01B3.2.1 inherited transfer %s preserves both economic Vendors and exact SALE supersession',async mode=>{
    const x=await cancellationFixture();const a=x.allocations[0];await db.vendorAllocation.update({where:{id:a.id},data:{allocationStatus:'VENDOR_BLOCKED',reassignmentRequired:true,cancellationReason:'OUT_OF_STOCK'}});
    const target=next('target-vendor');await db.vendor.create({data:{id:target,name:target}});
    const before=await db.financeLedgerEntry.findFirstOrThrow({where:{vendorAllocationId:a.id,entryType:'sale'}});
    const {transferAllocationEconomics}=await import('../backend/src/modules/finance/economic-transfer.service.js');const {prisma}=await import('../backend/src/db/prisma.js');
    const original=prisma.$transaction.bind(prisma);let blocked=false;
    const spy=mode==='rollback'?vi.spyOn(prisma,'$transaction').mockImplementation(((callback:any,options:any)=>typeof callback!=='function'?original(callback,options):original(async(tx:any)=>callback(new Proxy(tx,{get(t,k){if(k!=='financeLedgerEntry')return Reflect.get(t,k);return new Proxy(t[k],{get(m,method){if(method!=='create')return Reflect.get(m,method);return async(args:any)=>{const created=await m.create(args);if(args.data.vendorId===target){blocked=true;throw new Error('Synthetic transfer source publication rollback');}return created;};}});}})),options)) as any):null;
    const result=await Promise.allSettled([transferAllocationEconomics({vendorAllocationId:a.id,toVendorId:target,adminUserId:x.actor,reason:'Synthetic legitimate economic transfer',confirmTransfer:true})]);spy?.mockRestore();
    const state=await holdSnapshot(x.vendorId,`01B3.2.1 transfer ${mode}`);const ledgers=state.financeLedgerEntry.filter((l:any)=>l.vendorAllocationId===a.id);
    if(mode==='commit'){
      expect(result[0].status).toBe('fulfilled');const value=(result[0] as any).value;
      expect(ledgers).toHaveLength(2);expect(ledgers.find((l:any)=>l.id===before.id)).toMatchObject({vendorId:x.vendorId,supersededByLedgerId:value.targetLedgerId});
      expect(ledgers.find((l:any)=>l.id===value.targetLedgerId).vendorId).toBe(target);expect(new Prisma.Decimal(ledgers.find((l:any)=>l.id===value.targetLedgerId).amount).equals(before.amount)).toBe(true);
      expect(state.vendorAllocation.find((v:any)=>v.id===a.id).assignedVendorId).toBe(target);
      expect(await transferAllocationEconomics({vendorAllocationId:a.id,toVendorId:target,adminUserId:x.actor,reason:'Synthetic legitimate economic transfer',confirmTransfer:true})).toMatchObject({targetLedgerId:value.targetLedgerId});
    }else{
      expect(blocked).toBe(true);expect(result[0].status).toBe('rejected');expect(ledgers).toHaveLength(1);expect(ledgers[0].voidedAt).toBeNull();
      expect(state.vendorAllocation.find((v:any)=>v.id===a.id).assignedVendorId).toBe(x.vendorId);
    }
  });
  it('01B3.2.1 new SALE publication in inherited owner fences stale reader and rolls back with outer transaction',async()=>{
    const x=await cancellationFixture();const a=x.allocations[0];
    // Existing fixture SALE is removed before exercising the legitimate missing-SALE repair path.
    await db.financeLedgerEntry.deleteMany({where:{vendorAllocationId:a.id}});
    const {coordinateOrderFinancialVendors}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');
    const {acquireShopifyOrderTransactionLock}=await import('../backend/src/modules/shopify/orders-create-ownership.service.js');
    const {upsertSaleLedgerForAllocation}=await import('../backend/src/modules/finance/sale-ledger.service.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=holdBeforeCommit(db);const publishing=db.$transaction(async tx=>{const order=await tx.shopifyOrder.findUniqueOrThrow({where:{id:x.orderId}});await acquireShopifyOrderTransactionLock(tx,order.sourceShopifyOrderId);await coordinateOrderFinancialVendors(tx,order.sourceShopifyOrderId);return upsertSaleLedgerForAllocation(tx,a.id);});
    let reader:any;try{await gate.ready;reader=db.$transaction(async tx=>{await tx.financeLedgerEntry.count({where:{vendorId:x.vendorId}});const {coordinateFinancialVendor}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');await coordinateFinancialVendor(tx,x.vendorId);return tx.financeLedgerEntry.findMany({where:{vendorAllocationId:a.id}});},{isolationLevel:'Serializable'});void reader.catch(()=>undefined);await waitBlocked(db,gate.pid());gate.release();const source=await publishing;const result=await Promise.allSettled([reader]);expect(result[0].status).toBe('rejected');expect((result[0] as PromiseRejectedResult).reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});expect(source.vendorId).toBe(x.vendorId);await holdSnapshot(x.vendorId,'01B3.2.1 actual absent SALE publication');}finally{gate.release();gate.restore();await Promise.allSettled([publishing]);if(reader)await Promise.allSettled([reader]);}
    const b=x.allocations[1];await db.financeLedgerEntry.deleteMany({where:{vendorAllocationId:b.id}});
    await expect(db.$transaction(async tx=>{const order=await tx.shopifyOrder.findUniqueOrThrow({where:{id:x.orderId}});await acquireShopifyOrderTransactionLock(tx,order.sourceShopifyOrderId);await coordinateOrderFinancialVendors(tx,order.sourceShopifyOrderId);await upsertSaleLedgerForAllocation(tx,b.id);throw new Error('Synthetic inherited rollback');})).rejects.toThrow('Synthetic inherited rollback');
    expect(await db.financeLedgerEntry.count({where:{vendorAllocationId:b.id}})).toBe(0);expect(await db.financeEvent.count({where:{vendorId:x.vendorId,financeLedgerEntry:{vendorAllocationId:b.id}}})).toBe(0);await holdSnapshot(x.vendorId,'01B3.2.1 outer SALE rollback');
  });

  it('01B3.2.1 opposing economic transfers use sorted Vendors and preserve independent operations',async()=>{
    const x=await cancellationFixture(),y=await cancellationFixture();
    for(const a of [x.allocations[0],y.allocations[0]])await db.vendorAllocation.update({where:{id:a.id},data:{allocationStatus:'VENDOR_BLOCKED',reassignmentRequired:true,cancellationReason:'OUT_OF_STOCK'}});
    const {transferAllocationEconomics}=await import('../backend/src/modules/finance/economic-transfer.service.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=await lifecycleGate('allocationEconomicTransfer','update',args=>args.data?.status==='COMPLETED',()=>transferAllocationEconomics({vendorAllocationId:x.allocations[0].id,toVendorId:y.vendorId,adminUserId:x.actor,reason:'Synthetic cross Vendor transfer',confirmTransfer:true}));
    const other=transferAllocationEconomics({vendorAllocationId:y.allocations[0].id,toVendorId:x.vendorId,adminUserId:y.actor,reason:'Synthetic reverse Vendor transfer',confirmTransfer:true});void other.catch(()=>undefined);
    try{await waitBlocked(db,gate.pid);const independent=await holdFixture('prepare');expect((await preparePayout({vendorId:independent.vendorId},independent.actor)).netAmount).toBe('400.00');gate.release();expect((await gate.promise as any).status).toBe('COMPLETED');expect((await other).status).toBe('COMPLETED');
      const state=await holdSnapshot(x.vendorId,'01B3.2.1 sorted cross Vendor transfer waiting');for(const id of [x.allocations[0].id,y.allocations[0].id])expect(state.financeLedgerEntry.filter((l:any)=>l.vendorAllocationId===id&&!l.voidedAt)).toHaveLength(1);
    }finally{gate.release();gate.restore();await Promise.allSettled([gate.promise,other]);}
  });
  it('01B3.2.1 inherited missing-SALE integrity publication and source rollback use one owner',async()=>{
    const x=await cancellationFixture();const a=x.allocations[0];await db.financeLedgerEntry.deleteMany({where:{vendorAllocationId:a.id}});
    const {createOrUpdateAlert}=await import('../backend/src/modules/finance/finance-integrity-alert.service.js');
    const {runFinanceIntegrityScannerDiagnostics,resolveFinanceIntegrityAlertWithScannerValidation}=await import('../backend/src/modules/finance/finance-integrity-scanner.service.js');
    const {coordinateOrderFinancialVendors}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');const {upsertSaleLedgerForAllocation}=await import('../backend/src/modules/finance/sale-ledger.service.js');const {acquireShopifyOrderTransactionLock}=await import('../backend/src/modules/shopify/orders-create-ownership.service.js');
    await expect(db.$transaction(async tx=>{const order=await tx.shopifyOrder.findUniqueOrThrow({where:{id:x.orderId}});await acquireShopifyOrderTransactionLock(tx,order.sourceShopifyOrderId);await coordinateOrderFinancialVendors(tx,order.sourceShopifyOrderId);await upsertSaleLedgerForAllocation(tx,a.id);await createOrUpdateAlert({dedupeKey:next('outer-integrity'),vendorAllocationId:a.id,severity:'critical',category:'multiple_active_sale_ledgers',reason:'Synthetic outer rollback'},tx);throw new Error('Synthetic exact outer rollback');})).rejects.toThrow('Synthetic exact outer rollback');
    expect(await db.financeLedgerEntry.count({where:{vendorAllocationId:a.id}})).toBe(0);expect(await db.financeIntegrityAlert.count({where:{vendorAllocationId:a.id}})).toBe(0);
    const scan=await runFinanceIntegrityScannerDiagnostics({vendorAllocationId:a.id,dryRun:false});expect(scan.findings.some(f=>f.category==='no_active_sale_ledger')).toBe(true);
    const alert=await db.financeIntegrityAlert.findFirstOrThrow({where:{vendorAllocationId:a.id,status:'open'}});
    await expect(resolveFinanceIntegrityAlertWithScannerValidation({alertId:alert.id,note:'Still missing',resolvedByUserId:x.actor})).rejects.toThrow('still detected');
    await db.$transaction(async tx=>{const order=await tx.shopifyOrder.findUniqueOrThrow({where:{id:x.orderId}});await acquireShopifyOrderTransactionLock(tx,order.sourceShopifyOrderId);await coordinateOrderFinancialVendors(tx,order.sourceShopifyOrderId);await upsertSaleLedgerForAllocation(tx,a.id);});
    expect((await resolveFinanceIntegrityAlertWithScannerValidation({alertId:alert.id,note:'Exact SALE now restored',resolvedByUserId:x.actor})).status).toBe('resolved');await holdSnapshot(x.vendorId,'01B3.2.1 scanner current-source repair and exact resolution');
  });

  it('01B3.2.1 existing frozen financial authority rejects later economic transfer without supersession',async()=>{
    const x=await holdFixture('approve');const target=next('blocked-target');await db.vendor.create({data:{id:target,name:target}});
    await db.vendorAllocation.update({where:{id:x.allocationId},data:{allocationStatus:'VENDOR_BLOCKED',reassignmentRequired:true,cancellationReason:'OUT_OF_STOCK'}});
    // Existing actual DRAFT evidence is already frozen; transfer eligibility must reject it.
    const before=await holdSnapshot(x.vendorId,'01B3.2.1 financial authority before attempted transfer');
    const {transferAllocationEconomics}=await import('../backend/src/modules/finance/economic-transfer.service.js');
    await expect(transferAllocationEconomics({vendorAllocationId:x.allocationId,toVendorId:target,adminUserId:x.actor,reason:'Synthetic forbidden late transfer',confirmTransfer:true})).rejects.toThrow();
    const after=await holdSnapshot(x.vendorId,'01B3.2.1 existing authority prevents later transfer');
    expect(after.financeLedgerEntry).toEqual(before.financeLedgerEntry);expect(after.settlementApproval).toEqual(before.settlementApproval);expect(after.settlementApprovalLine).toEqual(before.settlementApprovalLine);
    expect(await db.allocationEconomicTransfer.count({where:{vendorAllocationId:x.allocationId}})).toBe(0);
  });

  //01B3.3 uses the same legitimate accepted-refund and maturity fixtures above.
  async function targetApi(){return import('../backend/src/modules/finance/settlement-approval.service.js');}
  async function targetRows(id:string){
    const independent=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
    try{return await independent.$transaction(async tx=>{
      const h=await tx.settlementApproval.findUniqueOrThrow({where:{id},include:{lines:true,correctionCreditLines:true}});
      const c=await tx.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryCalculation" WHERE "settlementApprovalId"=${id}`;
      const a=await tx.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryApplication" WHERE "settlementApprovalId"=${id} ORDER BY "establishedAt","orderingKey"`;
      const payouts=await tx.payoutBatch.findMany({where:{vendorId:h.vendorId},include:{payoutOffsetClaims:true}});
      const adjustments=await tx.settlementRefundAdjustment.findMany({where:{vendorId:h.vendorId},include:{applications:true,payoutOffsetClaims:true}});
      const all=await tx.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryApplication" WHERE "vendorId"=${h.vendorId}`;
      for(const source of adjustments){const target=all.filter(x=>x.refundAdjustmentId===source.id&&x.status!=='RELEASED').reduce((n,x)=>n+x.amountMinor,0);const reserved=source.payoutOffsetClaims.filter(x=>x.status==='RESERVED').reduce((n,x)=>n+x.reservedAmountMinor,0);expect(source.originalAmountMinor).toBe(source.appliedAmountMinor+source.remainingAmountMinor);expect(source.appliedAmountMinor+reserved+target).toBeLessThanOrEqual(source.originalAmountMinor);}
      if(process.env.SETTLEMENT_MONETARY_EVIDENCE)appendFileSync(process.env.SETTLEMENT_MONETARY_EVIDENCE,JSON.stringify({id,header:h,calculation:c,applications:a,allApplications:all,adjustments,payouts})+'\n');
      return {h,c:c[0],a,payouts,adjustments,all};
    },{isolationLevel:'RepeatableRead'});}finally{await independent.$disconnect();}
  }
  async function targetFixture(capacity=50000,liability=88000,kind:'adjustment'|'debt'='adjustment'){
    const vendorId=next('target-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});
    const old=await makeSale(vendorId,100000,new Date('2026-01-01'),0);const source=await makeRefund(vendorId,old,liability,kind);
    await db.refundEvidenceSnapshot.update({where:{refundFinanceLedgerEntryId:source.refundLedgerId},data:{capturedAt:new Date('2026-01-02')}});
    const sale=await makeEligibleUnsettledSale(vendorId,capacity,0);return {vendorId,old,source,sale};
  }
  it('01B3.3 standard calculator preserves exact3000 gross300 commission60 VAT2640 approved authority',async()=>{
    const vendorId=next('target-standard');await db.vendor.create({data:{id:vendorId,name:vendorId}});for(let n=0;n<3;n++)await makeEligibleUnsettledSale(vendorId,100000,10);
    const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId});expect(d).toMatchObject({grossSalesMinor:300000,commissionMinor:30000,commissionVatMinor:6000,netPayableMinor:264000});
    await approveSettlement(d.id,'target-admin');const x=await targetRows(d.id);expect(x.h.status).toBe('APPROVED');expect(x.c.status).toBe('FINALIZED');expect(x.h.lines).toHaveLength(3);expect(x.payouts).toHaveLength(0);
  });
  for(const kind of ['adjustment','debt'] as const)it(`01B3.3 ${kind} partial880->500 residual380 then600->220 exact immutable history`,async()=>{
    const f=await targetFixture(50000,88000,kind);const api=await targetApi();const first=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(first.netPayableMinor).toBe(0);
    const before=await targetRows(first.id);expect(before.a).toMatchObject([{amountMinor:50000,status:'PROVISIONAL'}]);expect(before.c.negativeAppliedMinor).toBe(50000);expect(before.h.approvedAt).toBeNull();
    await approveSettlement(first.id,'target-admin');await expect(approveSettlement(first.id,'target-admin')).rejects.toThrow();
    const old=await targetRows(first.id);expect(old.a[0].status).toBe('FINALIZED');expect(old.payouts.filter(x=>x.paidAt&&x.id!==f.old.approvalId).every(x=>x.status==='PAID')).toBe(true);
    await makeEligibleUnsettledSale(f.vendorId,60000,0);const second=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(second.netPayableMinor).toBe(22000);await approveSettlement(second.id,'target-admin');const x=await targetRows(second.id);expect(x.a[0].amountMinor).toBe(38000);expect(x.a[0].sourceKey).toBe(old.a[0].sourceKey);expect(x.a[0].orderingKey).toBe(old.a[0].orderingKey);expect(x.a[0].establishedAt).toEqual(old.a[0].establishedAt);expect((await targetRows(first.id)).h).toEqual(old.h);
    await expect(preparePayout({vendorId:f.vendorId},'target-admin')).rejects.toThrow('SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER');
  });
  it('01B3.3 cancellation releases exact500 and original FIFO identity without double restoration',async()=>{
    const f=await targetFixture();const api=await targetApi();const first=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const before=await targetRows(first.id);await cancelSettlement(first.id,'target-admin');await expect(cancelSettlement(first.id,'target-admin')).rejects.toThrow();expect((await targetRows(first.id)).a[0].status).toBe('RELEASED');
    const second=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const after=await targetRows(second.id);expect(after.a[0].amountMinor).toBe(50000);expect(after.a[0].orderingKey).toBe(before.a[0].orderingKey);expect(after.a[0].establishedAt).toEqual(before.a[0].establishedAt);await cancelSettlement(second.id,'target-admin');
  });
  for(const reverse of [false,true])it(`01B3.3 FIFO cross-category authority age reverse=${reverse} ignores backfill date`,async()=>{
    const f=await targetFixture(50000,88000);const debtSale=await makeSale(f.vendorId,100000,new Date('2026-01-01'),0);const debt=await makeRefund(f.vendorId,debtSale,10000,'debt');
    const earlier=new Date('2026-01-02'),later=new Date('2026-01-04');await db.refundEvidenceSnapshot.update({where:{refundFinanceLedgerEntryId:f.source.refundLedgerId},data:{capturedAt:reverse?earlier:later}});await db.refundEvidenceSnapshot.update({where:{refundFinanceLedgerEntryId:debt.refundLedgerId},data:{capturedAt:reverse?later:earlier}});
    const d=await (await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await approveSettlement(d.id,'target-admin');const x=await targetRows(d.id);expect(d.netPayableMinor).toBe(0);expect(x.a.map(r=>[r.sourceType,r.amountMinor])).toEqual(reverse?[['REFUND_ADJUSTMENT',50000]]:[['VENDOR_DEBT',10000],['REFUND_ADJUSTMENT',40000]]);
  });
  it('01B3.3 equal-time permanent category-independent digest order survives cancellation and reallocation',async()=>{
    const f=await targetFixture(10000,10000);const otherSale=await makeSale(f.vendorId,100000,new Date('2026-01-01'),0);const other=await makeRefund(f.vendorId,otherSale,10000,'debt');await db.refundEvidenceSnapshot.update({where:{refundFinanceLedgerEntryId:other.refundLedgerId},data:{capturedAt:new Date('2026-01-02')}});
    const {monetarySourceIdentity}=await import('../backend/src/modules/finance/settlement-monetary-application.service.js');const identities=[monetarySourceIdentity('REFUND_ADJUSTMENT',f.source.sourceId),monetarySourceIdentity('VENDOR_DEBT',other.sourceId)].sort((a,b)=>a.order.localeCompare(b.order));
    const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const x=await targetRows(d.id);expect(x.a).toHaveLength(1);expect(x.a[0].orderingKey).toBe(identities[0].order);expect(x.a[0].amountMinor).toBe(10000);await cancelSettlement(d.id,'target-admin');const again=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect((await targetRows(again.id)).a[0].orderingKey).toBe(x.a[0].orderingKey);
  });
  it('01B3.3 explicit cutoff excludes future source and automatically consumes it in subsequent calculation',async()=>{
    const f=await targetFixture(50000,10000);const cutoff=new Date();const later=new Date(cutoff.getTime()+60000);await db.refundEvidenceSnapshot.update({where:{refundFinanceLedgerEntryId:f.source.refundLedgerId},data:{capturedAt:later}});const api=await targetApi();const first=await api.createSettlementMonetaryDraft({vendorId:f.vendorId,periodEnd:cutoff});expect(first.netPayableMinor).toBe(50000);await approveSettlement(first.id,'target-admin');const original=await targetRows(first.id);expect(original.a).toHaveLength(0);
    await makeEligibleUnsettledSale(f.vendorId,88000,0);const nextDraft=await api.createSettlementMonetaryDraft({vendorId:f.vendorId,periodEnd:new Date(later.getTime()+60000)});expect(nextDraft.netPayableMinor).toBe(78000);await approveSettlement(nextDraft.id,'target-admin');expect((await targetRows(nextDraft.id)).a[0].amountMinor).toBe(10000);expect((await targetRows(first.id)).h).toEqual(original.h);
  });
  it('01B3.3 captured manual cutoff never advances during Approval or ordinary later-source publication',async()=>{
    const f=await targetFixture(50000,10000);const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(40000);const before=await targetRows(d.id);const otherSale=await makeSale(f.vendorId,100000,new Date('2026-01-01'),0);await makeRefund(f.vendorId,otherSale,10000);await approveSettlement(d.id,'target-admin');const x=await targetRows(d.id);expect(x.c.effectiveCutoff).toEqual(before.c.effectiveCutoff);expect(x.h.netPayableMinor).toBe(40000);expect(x.a).toHaveLength(1);
  });
  it('01B3.3 across-three-periods residual880->580->180->0 never disappears without capacity',async()=>{
    const f=await targetFixture(30000,88000);const api=await targetApi();const results=[];for(const [capacity,expected] of [[0,0],[40000,0],[50000,32000]]){if(capacity)await makeEligibleUnsettledSale(f.vendorId,capacity,0);const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(expected);await approveSettlement(d.id,'target-admin');results.push(await targetRows(d.id));if(capacity!==50000)await expect(api.createSettlementMonetaryDraft({vendorId:f.vendorId})).rejects.toThrow();}
    expect(results.map(x=>x.a[0].amountMinor)).toEqual([30000,40000,18000]);expect(new Set(results.map(x=>x.a[0].orderingKey)).size).toBe(1);
  });
  it('01B3.3 historical active R1 reservation cannot be double consumed by target Settlement',async()=>{
    const f=await baseFixture(40000,10000,'debt');await reserve(f.input);await makeEligibleUnsettledSale(f.vendorId,8800,0);const d=await (await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(8800);const x=await targetRows(d.id);expect(x.a).toHaveLength(0);expect((await db.payoutOffsetClaim.findMany({where:{vendorId:f.vendorId,status:'RESERVED'}})).reduce((n,c)=>n+c.reservedAmountMinor,0)).toBe(f.source.amountMinor);
  });

  it('01B3.3 two actual manual DRAFT owners serialize exact source and independent Vendor progresses',async()=>{
    const f=await targetFixture(50000,10000);const secondSale=await makeEligibleUnsettledSale(f.vendorId,50000,0);const otherId=next('target-independent');await db.vendor.create({data:{id:otherId,name:otherId}});await makeEligibleUnsettledSale(otherId,8800,0);const other={vendorId:otherId};const api=await targetApi();
    const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');
    const gate=holdBeforeCommit(prisma);const first=api.createSettlementMonetaryDraft({vendorId:f.vendorId,candidateScope:'selected_allocations',selectedAllocationIds:[f.sale.allocationId]});let second:any;
    try{await gate.ready;second=api.createSettlementMonetaryDraft({vendorId:f.vendorId,candidateScope:'selected_allocations',selectedAllocationIds:[secondSale.allocationId]});await waitBlocked(db,gate.pid());const independent=await api.createSettlementMonetaryDraft({vendorId:other.vendorId});expect(independent.netPayableMinor).toBe(8800);gate.release();const [a,b]=await Promise.all([first,second]);expect([a.netPayableMinor,b.netPayableMinor]).toEqual([40000,50000]);const x=await targetRows(a.id);expect(x.all.filter(z=>z.status==='PROVISIONAL').reduce((n,z)=>n+z.amountMinor,0)).toBe(10000);await targetRows(b.id);}finally{gate.release();gate.restore();await Promise.allSettled([first,second].filter(Boolean));}
  });
  for(const phase of ['reservation','finalization'] as const)it(`01B3.3 full atomic rollback after ${phase} write`,async()=>{
    const f=await targetFixture(50000,10000);const api=await targetApi();const {prisma}=await import('../backend/src/db/prisma.js');let d:any;
    if(phase==='finalization')d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const before=d?await targetRows(d.id):null;
    const original=prisma.$transaction.bind(prisma);let injected=false;
    const spy=vi.spyOn(prisma,'$transaction').mockImplementation(((callback:any,options:any)=>typeof callback!=='function'?original(callback,options):original(async(tx:any)=>{const value=await callback(tx);injected=true;throw new Error('Synthetic exact target outer rollback');},options)) as any);
    try{await expect(phase==='reservation'?api.createSettlementMonetaryDraft({vendorId:f.vendorId}):approveSettlement(d.id,'target-admin')).rejects.toThrow('Synthetic exact target outer rollback');expect(injected).toBe(true);}finally{spy.mockRestore();}
    if(d){const after=await targetRows(d.id);expect(after.h).toEqual(before!.h);expect(after.a).toEqual(before!.a);expect(after.c.status).toBe('PROVISIONAL');}else{expect(await db.settlementApproval.count({where:{vendorId:f.vendorId,status:'DRAFT'}})).toBe(0);expect(await db.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryApplication" WHERE "vendorId"=${f.vendorId}`).toEqual([]);}
  });
  it('01B3.3 actual hold publication fences target Approval and leaves provisional applications intact',async()=>{
    const f=await targetFixture(50000,10000);const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const r=await requestReturn(f.sale.allocationId);
    const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');const gate=holdBeforeCommit(prisma);const publishing=publishReturn(r,'returns/approve');let pending:any;
    try{await gate.ready;pending=Promise.allSettled([approveSettlement(d.id,'target-admin')]);await waitBlocked(db,gate.pid());gate.release();await publishing;const result=await pending;expect(result[0].status).toBe('rejected');const x=await targetRows(d.id);expect(x.h.status).toBe('DRAFT');expect(x.a[0].status).toBe('PROVISIONAL');expect(x.c.status).toBe('PROVISIONAL');await expect(approveSettlement(d.id,'target-admin')).rejects.toThrow();}finally{gate.release();gate.restore();await Promise.allSettled([publishing,pending]);}
  });
  it('01B3.3 UNKNOWN monetary evidence cannot be bypassed by target FIFO',async()=>{
    const f=await targetFixture(50000,10000);await db.settlementRefundAdjustment.update({where:{id:f.source.sourceId},data:{originalAmountMinor:10001}});await expect((await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId})).rejects.toThrow('SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED');expect(await db.settlementApproval.count({where:{vendorId:f.vendorId,status:'DRAFT'}})).toBe(0);
  });

  for(const kind of ['adjustment','debt'] as const)it(`01B3.3 mixed historical ${kind} reservation release preserves finalized target application and subsequent residual`,async()=>{
    const vendorId=next('release-both-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const actor=await lifecycleAdmin();const original=await makeSale(vendorId,100000,new Date('2026-01-01'),0);await lifecycleDraft(vendorId,4000,actor);await makeRefund(vendorId,original,10000,kind);const source=kind==='adjustment'?await db.settlementRefundAdjustment.findFirstOrThrow({where:{vendorId}}):await db.vendorBalanceEvent.findFirstOrThrow({where:{vendorId,type:'VENDOR_DEBT_CREATED'}});await makeEligibleUnsettledSale(vendorId,8800,0);const f={vendorId,source:{sourceId:source.id}};const {prepareAdminPayoutBatchWithR1}=await import('../backend/src/modules/finance/finance.service.js');const prepared=await prepareAdminPayoutBatchWithR1({vendorId:f.vendorId},actor,next('mixed-legacy'));const batch=prepared.id;expect(prepared.netAmount).toBe('0.00');
    const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(2800);await approveSettlement(d.id,'target-admin');const before=await targetRows(d.id);expect(before.a[0].amountMinor).toBe(6000);await cancelPayout(batch,actor);const released=await db.payoutOffsetClaim.findMany({where:{payoutBatchId:batch}});expect(released).toMatchObject([{status:'RELEASED',reservedAmountMinor:4000}]);expect((await targetRows(d.id)).a).toEqual(before.a);const detail=await wp4History(f.vendorId,kind==='adjustment'?'REFUND_ADJUSTMENT':'VENDOR_DEBT',f.source.sourceId);expect(detail).toMatchObject({outstandingMinor:'4000',amounts:{legacyReservedMinor:'0',targetFinalizedMinor:'6000',availableMinor:'4000'}});expect(detail.history.filter(h=>h.recordType==='R1_CLAIM')).toMatchObject([{status:'RELEASED',amountMinor:'4000'}]);
    await makeEligibleUnsettledSale(f.vendorId,5000,0);const second=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(second.netPayableMinor).toBe(1000);await approveSettlement(second.id,'target-admin');const x=await targetRows(second.id);expect(x.all.filter(a=>a.status==='FINALIZED').reduce((n,a)=>n+a.amountMinor,0)).toBe(10000);
  });
  it('01B3.3 fully finalized historical debt cannot be consumed again by target Settlement',async()=>{
    const f=await lifecycleFixture('debt');const paidId=await lifecyclePrepare('admin',f.vendorId,f.actor);await lifecyclePay(paidId,f.actor,30000);const old=await lifecycleSnapshot(f.vendorId,'target compatibility fully historical consumed');await makeEligibleUnsettledSale(f.vendorId,8800,0);const d=await (await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(8800);const x=await targetRows(d.id);expect(x.a).toHaveLength(0);const after=await lifecycleSnapshot(f.vendorId,'target did not double consume historical finalized');expect(after.claims).toEqual(old.claims);
  });
  it('01B3.3 canonical automatic attempt finalizes target applications and exact success atomically',async()=>{
    const f=await targetFixture(50000,10000);const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const {approveSettlementDraftInternally}=await import('../backend/src/modules/finance/settlement-auto-approval.service.js');const attemptId=next('target-auto-attempt');await approveSettlementDraftInternally({settlementApprovalId:d.id,expectedVendorId:f.vendorId,attemptId});const x=await targetRows(d.id);expect(x.h.status).toBe('APPROVED');expect(x.h.successfulAutoApprovalAttemptId).toBe(attemptId);expect(x.a[0].status).toBe('FINALIZED');const attempt=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:attemptId},include:{events:true}});expect(attempt.outcome).toBe('APPROVED');expect(attempt.events.filter(e=>e.reasonCode==='CANONICAL_APPROVAL_COMMITTED')).toHaveLength(1);
  });

  it('01B3.3 explicit financial cutoff preserves current manual seven-day maturity rather than imposing scheduled asOf',async()=>{
    const vendorId=next('target-maturity7');await db.vendor.create({data:{id:vendorId,name:vendorId}});const orderId=next('target-maturity-order');await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});const now=new Date();const cutoff=new Date(now.getTime()+3*86400000);const {createEligibleTargetCapacity}=await import('../tests/support/settlement-monetary-evidence.js');await createEligibleTargetCapacity(db,{id:next('target-mature-allocation'),vendorId,orderId,amountMinor:50000,createdAt:now,delayDays:7});
    // Observation's database-default clock remains real and immutable. Model only
    // later calculation time, not an invented backdated delivery observation.
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(now.getTime()+8*86400000));try{const d=await (await targetApi()).createSettlementMonetaryDraft({vendorId,periodEnd:cutoff});expect(d.netPayableMinor).toBe(50000);await approveSettlement(d.id,'target-admin');const x=await targetRows(d.id);expect(x.c.effectiveCutoff).toEqual(cutoff);expect((x.h.lines[0].sourceSnapshotJson as any).settlementDelayDaysSnapshot).toBe(7);}finally{vi.useRealTimers();}
  });

  it('01B3.3 actual absent-source backfill before waiting target DRAFT publishes current exact authority',async()=>{
    const f=await targetFixture(50000,10000);await db.settlementRefundAdjustment.delete({where:{id:f.source.sourceId}}); // no applications/claims: only disposable unconsumed fixture source
    const {prisma}=await import('../backend/src/db/prisma.js');const {backfillPendingRefundAdjustments}=await import('../backend/src/modules/finance/settlement-refund-adjustment-eligibility-diagnostics.service.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');const gate=holdBeforeCommit(prisma);const publishing=backfillPendingRefundAdjustments({vendorId:f.vendorId});let drafting:any;
    try{await gate.ready;drafting=(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await waitBlocked(db,gate.pid());gate.release();await publishing;const d=await drafting;expect(d.netPayableMinor).toBe(40000);const x=await targetRows(d.id);expect(x.a[0].amountMinor).toBe(10000);expect(x.a[0].establishedAt).toEqual(new Date('2026-01-02'));expect(await db.settlementRefundAdjustment.count({where:{refundFinanceLedgerEntryId:f.source.refundLedgerId}})).toBe(1);}finally{gate.release();gate.restore();await Promise.allSettled([publishing,drafting].filter(Boolean));}
  });
  it('01B3.3 target cancellation before waiting new DRAFT releases only its own exact provisional slice',async()=>{
    const f=await targetFixture(50000,88000);const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');const gate=holdBeforeCommit(prisma);const cancelling=cancelSettlement(d.id,'target-admin');let drafting:any;
    try{await gate.ready;drafting=api.createSettlementMonetaryDraft({vendorId:f.vendorId});await waitBlocked(db,gate.pid());gate.release();await cancelling;const second=await drafting;const x=await targetRows(second.id);expect(x.a[0].amountMinor).toBe(50000);expect(x.all.filter(a=>a.status==='PROVISIONAL')).toHaveLength(1);expect(x.all.filter(a=>a.status==='RELEASED')).toHaveLength(1);}finally{gate.release();gate.restore();await Promise.allSettled([cancelling,drafting].filter(Boolean));}
  });

  //01B3.4 compatibility: preserve original tests/amounts; new explicit contracts.
  async function contract(id:string,vendorId?:string){
    const {resolveSettlementFinancialContract}=await import('../backend/src/modules/finance/settlement-financial-contract.service.js');
    return db.$transaction(tx=>resolveSettlementFinancialContract(tx,id,vendorId),{isolationLevel:'RepeatableRead'});
  }
  it('01B3.4 durable contract identity distinguishes historical and target lifecycle without conversion',async()=>{
    const f=await targetFixture(50000,10000);const old=await db.settlementApproval.findUniqueOrThrow({where:{id:f.old.approvalId},include:{lines:true}});
    expect(await contract(old.id,f.vendorId)).toMatchObject({contract:'HISTORICAL',requiresHistoricalPayoutCalculation:true});
    const api=await targetApi();const d=await api.createSettlementMonetaryDraft({vendorId:f.vendorId});expect(await contract(d.id)).toMatchObject({contract:'SETTLEMENT_SOURCES_V1',status:'DRAFT',netPayableMinor:40000});
    await approveSettlement(d.id,'target-admin');expect(await contract(d.id)).toMatchObject({contract:'SETTLEMENT_SOURCES_V1',status:'APPROVED'});
    await expect(contract(d.id,'other-vendor')).rejects.toThrow('CONTRACT_IDENTITY_UNRESOLVED');
    expect(await db.settlementApproval.findUniqueOrThrow({where:{id:old.id},include:{lines:true}})).toEqual(old);
    await targetRows(d.id);
  });
  it('01B3.4 historical partial Adjustment880 ACTIVE500 exposes only380 target600 net220',async()=>{
    const f=await targetFixture(50000,88000);const old=await createDraft({vendorId:f.vendorId});expect(old.netPayableMinor).toBe(0);await approveSettlement(old.id,'historical-admin');
    const before=await db.settlementRefundAdjustment.findUniqueOrThrow({where:{id:f.source.sourceId},include:{applications:true}});expect(before).toMatchObject({originalAmountMinor:88000,appliedAmountMinor:50000,remainingAmountMinor:38000});
    await makeEligibleUnsettledSale(f.vendorId,60000,0);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(22000);await approveSettlement(d.id,'target-admin');
    const x=await targetRows(d.id);expect(x.a).toMatchObject([{refundAdjustmentId:before.id,amountMinor:38000,status:'FINALIZED'}]);
    expect(await db.settlementRefundAdjustment.findUniqueOrThrow({where:{id:before.id},include:{applications:true}})).toEqual(before);expect(await contract(old.id)).toMatchObject({contract:'HISTORICAL',status:'APPROVED'});
    const history=await wp4History(f.vendorId,'REFUND_ADJUSTMENT',before.id);expect(history).toMatchObject({outstandingMinor:'0',amounts:{originalMinor:'88000',legacyAppliedMinor:'50000',targetFinalizedMinor:'38000',availableMinor:'0'}});expect(history.history.some(e=>e.recordType==='HISTORICAL_APPLICATION'&&e.status==='ACTIVE')).toBe(true);
  });
  for(const kind of ['adjustment','debt'] as const)it(`01B3.4 historical REVIEW ${kind}40 finalizes beside target60 without reopening either owner`,async()=>{
    const vendorId=next('mixed-finalization-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const actor=await lifecycleAdmin();const original=await makeSale(vendorId,100000,new Date('2026-01-01'),0);await lifecycleDraft(vendorId,4000,actor);await makeRefund(vendorId,original,10000,kind);const batch=await lifecyclePrepare('admin',vendorId,actor);await markR1Review(batch);await makeEligibleUnsettledSale(vendorId,8800,0);const f={vendorId};
    const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(2800);await approveSettlement(d.id,actor);const before=await targetRows(d.id);
    const {getFinancePosition}=await import('../backend/src/modules/finance/finance-read-model.service.js');
    const reservedPosition=await getFinancePosition({audience:'VENDOR',vendorId:f.vendorId});
    const observedSource=reservedPosition.sources.find(s=>s.reference.type===(kind==='adjustment'?'REFUND_ADJUSTMENT':'VENDOR_DEBT'))!;
    expect(observedSource).toMatchObject({originalMinor:'10000',legacyReservedMinor:'4000',targetFinalizedMinor:'6000',availableMinor:'0',verification:'VERIFIED'});
    const reservedHistory=await wp4History(f.vendorId,kind==='adjustment'?'REFUND_ADJUSTMENT':'VENDOR_DEBT',observedSource.reference.id);expect(reservedHistory).toMatchObject({outstandingMinor:'4000',amounts:{legacyReservedMinor:'4000',targetFinalizedMinor:'6000',availableMinor:'0'}});
    await completeR1Cashless({payoutBatchId:batch,actorUserId:actor,reason:'Synthetic no EFT exact historical authority',confirmCashlessCompletion:true,confirmEftNotSent:true});
    const state=await lifecycleSnapshot(f.vendorId,'01B3.4 historical finalizes exact40 with target60');const b=state.batches.find(x=>x.id===batch)!;expect(b).toMatchObject({status:'CASHLESS_COMPLETED',paidAt:null,eftExecutedAt:null,paymentReference:null});
    expect(state.claims.filter(c=>c.payoutBatchId===batch)).toMatchObject([{status:'FINALIZED',reservedAmountMinor:4000}]);expect((await targetRows(d.id)).a).toEqual(before.a);
    await makeEligibleUnsettledSale(f.vendorId,8800,0);const later=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(later.netPayableMinor).toBe(8800);expect((await targetRows(later.id)).a).toHaveLength(0);
    const finalizedPosition=await getFinancePosition({audience:'VENDOR',vendorId:f.vendorId});
    expect(finalizedPosition.sources.find(s=>s.reference.id===observedSource.reference.id)).toMatchObject({legacyReservedMinor:'0',targetFinalizedMinor:'6000',availableMinor:'0',verification:'VERIFIED'});
    expect(finalizedPosition.payments.find(p=>p.payoutId===batch)?.kind).toBe('HISTORICAL_CASHLESS');
    const finalizedHistory=await wp4History(f.vendorId,kind==='adjustment'?'REFUND_ADJUSTMENT':'VENDOR_DEBT',observedSource.reference.id);expect(finalizedHistory).toMatchObject({outstandingMinor:'0',amounts:{originalMinor:'10000',legacyAppliedMinor:'4000',legacyReservedMinor:'0',targetFinalizedMinor:'6000',availableMinor:'0'}});expect(finalizedHistory.history.filter(e=>e.recordType==='R1_CLAIM')).toHaveLength(1);

  });
  it('01B3.4 existing historical DRAFT continuation keeps its own applications while target owns residual',async()=>{
    const f=await targetFixture(50000,88000);const old=await createDraft({vendorId:f.vendorId});const oldBefore=await db.settlementApproval.findUniqueOrThrow({where:{id:old.id},include:{lines:true}});
    await makeEligibleUnsettledSale(f.vendorId,60000,0);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});expect(d.netPayableMinor).toBe(22000);await approveSettlement(old.id,'historical-admin');await approveSettlement(d.id,'target-admin');
    const oldAfter=await db.settlementApproval.findUniqueOrThrow({where:{id:old.id},include:{lines:true}});expect(oldAfter.lines).toEqual(oldBefore.lines);expect(oldAfter.netPayableMinor).toBe(oldBefore.netPayableMinor);expect(await contract(old.id)).toMatchObject({contract:'HISTORICAL'});await targetRows(d.id);
  });
  it('01B3.4 historical cancellation before waiting target reserves only released slice exact880',async()=>{
    const f=await targetFixture(50000,88000);const old=await createDraft({vendorId:f.vendorId});await makeEligibleUnsettledSale(f.vendorId,60000,0);
    const {prisma}=await import('../backend/src/db/prisma.js');const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');const gate=holdBeforeCommit(prisma);const cancelling=cancelSettlement(old.id,'historical-admin');let pending:any;
    try{await gate.ready;pending=(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await waitBlocked(db,gate.pid());gate.release();await cancelling;const d=await pending;expect(d.netPayableMinor).toBe(22000);const x=await targetRows(d.id);expect(x.a[0].amountMinor).toBe(88000);expect(await contract(old.id)).toMatchObject({contract:'HISTORICAL',status:'CANCELLED'});}finally{gate.release();gate.restore();await Promise.allSettled([cancelling,pending].filter(Boolean));}
  });
  it('01B3.4 REVIEW unknown EFT cannot be cancelled without exact no-EFT confirmation',async()=>{
    const f=await lifecycleFixture('debt');const batch=await lifecyclePrepare('admin',f.vendorId,f.actor);await markR1Review(batch);await makeEligibleUnsettledSale(f.vendorId,8800,0);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});
    const before=await lifecycleSnapshot(f.vendorId,'01B3.4 before uncertain REVIEW rejection');await expect(cancelR1Review({payoutBatchId:batch,actorUserId:f.actor,reason:'No evidence',confirmEftNotSent:false})).rejects.toThrow();
    const after=await lifecycleSnapshot(f.vendorId,'01B3.4 after uncertain REVIEW rejection');expect(after.claims).toEqual(before.claims);expect(after.batches).toEqual(before.batches);expect((await targetRows(d.id)).a).toHaveLength(0);
  });
  it('01B3.4 exact target payment membership blocked even when malformed fixture bypassed preparation',async()=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await approveSettlement(d.id,'target-admin');const x=await targetRows(d.id);
    // Explicit malformed consumer fixture, never an approved payment route.
    const batch=next('unsupported-target-payment');await db.payoutBatch.create({data:{id:batch,vendorId:f.vendorId,status:'DRAFT',netAmount:'500.00',lines:{create:{financeLedgerEntryId:x.h.lines[0].financeLedgerEntryId,settlementApprovalLineId:x.h.lines[0].id,amountSnapshot:'500.00'}}}});
    await expect(markReview(batch)).rejects.toThrow('SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER');expect((await db.payoutBatch.findUniqueOrThrow({where:{id:batch}})).status).toBe('DRAFT');expect((await targetRows(d.id)).a).toEqual(x.a);
  });
  it('01B3.4 malformed target lifecycle never silently resolves as historical',async()=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});
    // Deliberate inconsistent fixture: valid local enum, incompatible cross-record lifecycle.
    await db.$executeRaw`UPDATE "SettlementMonetaryCalculation" SET "status"='RELEASED',"releasedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${d.id}`;
    await expect(contract(d.id)).rejects.toThrow('CONTRACT_TARGET_INCONSISTENT');await expect(approveSettlement(d.id,'target-admin')).rejects.toThrow('CONTRACT_TARGET_INCONSISTENT');expect((await db.settlementApproval.findUniqueOrThrow({where:{id:d.id}})).status).toBe('DRAFT');
  });

  async function ingestOrdinaryRefund(sale:{allocationId:string;saleId:string},vendorId:string){
    const sourceLine=next('canonical-source-line');const localLine=next('local-line');const refundId=next('canonical-refund');const refundLine=next('canonical-refund-line');const allocation=await db.vendorAllocation.findUniqueOrThrow({where:{id:sale.allocationId},include:{order:true}});const order=allocation.order;
    await db.shopifyOrderLineItem.create({data:{id:localLine,shopifyOrderId:order.id,sourceLineItemId:sourceLine,sku:sourceLine,quantity:2,unitPrice:'100.00',originalVendorId:vendorId}});await db.vendorAllocationLineItem.create({data:{vendorAllocationId:sale.allocationId,shopifyLineItemId:localLine,quantity:2,lineAmount:'200.00'}});
    const payload={id:refundId,order_id:order.sourceShopifyOrderId,created_at:new Date().toISOString(),refund_line_items:[{id:refundLine,line_item_id:sourceLine,quantity:1,subtotal:'100.00',line_item:{id:sourceLine,sku:sourceLine,title:'Synthetic canonical line'}}]};
    const {ingestVerifiedShopifyRefund}=await import('../backend/src/modules/shopify/refund-ingestion.service.js');
    const invoke=()=>db.$transaction(transactionClient=>ingestVerifiedShopifyRefund({transactionClient,payload,
      monetaryEvidence:{sourceShopifyRefundId:refundId,classification:'MONETARY_REFUND',monetaryRefundAmount:'100.00',currency:'TRY',reasonCode:'monetary_refund_verified',sanitizedWarnings:[]},canonicalFinancialStatus:null,
      canonicalEvidence:{evidenceSource:'mock',sourceShopifyRefundId:refundId,sourceShopifyOrderId:order.sourceShopifyOrderId,monetaryClassification:'MONETARY_REFUND',refundTotalAmount:'100.00',refundCurrency:'TRY',selectedTransactions:[{transactionGid:'gid://shopify/OrderTransaction/'+refundId,kind:'REFUND',status:'SUCCESS',amount:'100.00',currency:'TRY'}],lines:[{sourceRefundLineItemId:refundLine,sourceLineItemId:sourceLine,sku:sourceLine,quantity:1,quantityProvenance:'OBSERVED_VALID',subtotalAmount:'100.00',subtotalAmountProvenance:'OBSERVED',subtotalCurrency:null}]}}));
    expect(await invoke()).toMatchObject({ok:true,refundAllocationCount:1});return {refundId,invoke};
  }
  it('01B3.4 actual ordinary refund after target Approval carries exact88 once without rewriting frozen176',async()=>{
    const vendorId=next('ordinary-target-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const sale=await makeEligibleUnsettledSale(vendorId,20000,10);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId});expect(d.netPayableMinor).toBe(17600);await approveSettlement(d.id,'target-admin');const before=await targetRows(d.id);
    const r=await ingestOrdinaryRefund(sale,vendorId);const source=await db.settlementRefundAdjustment.findFirstOrThrow({where:{vendorId},include:{refundFinanceLedgerEntry:{include:{refundEvidenceSnapshot:true}}}});expect(source.originalAmountMinor).toBe(8800);expect(source.originalSettlementApprovalId).toBe(d.id);expect(source.refundFinanceLedgerEntry.refundEvidenceSnapshot?.sourceShopifyRefundId).toBe(r.refundId);expect((await targetRows(d.id)).h).toEqual(before.h);
    await makeEligibleUnsettledSale(vendorId,10000,0);const later=await(await targetApi()).createSettlementMonetaryDraft({vendorId});expect(later.netPayableMinor).toBe(1200);await approveSettlement(later.id,'target-admin');const x=await targetRows(later.id);expect(x.a).toMatchObject([{refundAdjustmentId:source.id,amountMinor:8800,status:'FINALIZED'}]);expect(await r.invoke()).toMatchObject({ok:true});expect(await db.settlementRefundAdjustment.count({where:{vendorId}})).toBe(1);expect(await db.vendorBalanceEvent.count({where:{vendorId,type:'VENDOR_DEBT_CREATED'}})).toBe(0);
  });
  it('01B3.4 actual refund accepted unpaid stays one Adjustment after legitimate historical PAID and replay',async()=>{
    const vendorId=next('refund-transition-vendor');await db.vendor.create({data:{id:vendorId,name:vendorId}});const actor=await lifecycleAdmin();const sale=await makeEligibleUnsettledSale(vendorId,20000,10);const d=await createDraft({vendorId});expect(d.netPayableMinor).toBe(17600);await approveSettlement(d.id,actor);const refund=await ingestOrdinaryRefund(sale,vendorId);
    const batch=await lifecyclePrepare('admin',vendorId,actor);expect((await db.payoutBatch.findUniqueOrThrow({where:{id:batch}})).netAmount.toString()).toBe('88');await lifecyclePay(batch,actor,8800);const paid=await lifecycleSnapshot(vendorId,'01B3.4 ordinary paid transition before replay');expect(await refund.invoke()).toMatchObject({ok:true});const replay=await lifecycleSnapshot(vendorId,'01B3.4 ordinary paid transition after replay');expect(replay.adjustments).toEqual(paid.adjustments);expect(replay.debtEvents).toEqual(paid.debtEvents);expect(replay.batches).toEqual(paid.batches);expect(replay.claims).toEqual(paid.claims);expect(replay.debtEvents.filter(e=>e.type==='VENDOR_DEBT_CREATED')).toHaveLength(0);
    await makeEligibleUnsettledSale(vendorId,8800,0);const target=await(await targetApi()).createSettlementMonetaryDraft({vendorId});expect(target.netPayableMinor).toBe(8800);expect((await targetRows(target.id)).a).toHaveLength(0);
  });

  it.each(['vendor','currency'] as const)('01B3.4 target %s attribution conflict rejects without falling back to historical',async kind=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});const other=next('foreign-vendor');await db.vendor.create({data:{id:other,name:other}});
    if(kind==='vendor')await db.$executeRaw`UPDATE "SettlementMonetaryApplication" SET "vendorId"=${other} WHERE "settlementApprovalId"=${d.id}`;
    else await db.$executeRaw`UPDATE "SettlementMonetaryApplication" SET "currency"='USD' WHERE "settlementApprovalId"=${d.id}`;
    await expect(contract(d.id)).rejects.toThrow('CONTRACT_TARGET_INCONSISTENT');await expect(approveSettlement(d.id,'target-admin')).rejects.toThrow('CONTRACT_TARGET_INCONSISTENT');expect((await db.settlementApproval.findUniqueOrThrow({where:{id:d.id}})).status).toBe('DRAFT');
  });
  it('01B3.4 finalized target reversal remains closed without rewriting source or original approval',async()=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await approveSettlement(d.id,'target-admin');const before=await targetRows(d.id);await expect(cancelSettlement(d.id,'target-admin')).rejects.toThrow('FINALIZED_REVERSAL_NOT_AUTHORIZED');const after=await targetRows(d.id);expect(after.h).toEqual(before.h);expect(after.a).toEqual(before.a);expect(after.c).toEqual(before.c);
  });

  it('01B3.4 inconsistent RELEASED metadata cannot bypass existing historical preparation fence',async()=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});const {coordinateFinancialVendor}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');const {assertHistoricalMonetaryPreparation}=await import('../backend/src/modules/finance/settlement-monetary-application.service.js');
    // Deliberate persisted cross-record corruption; no public writer creates it.
    await db.$executeRaw`UPDATE "SettlementMonetaryCalculation" SET "status"='RELEASED',"releasedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${d.id}`;
    await expect(db.$transaction(async tx=>{await coordinateFinancialVendor(tx,f.vendorId);await assertHistoricalMonetaryPreparation(tx,f.vendorId);})).rejects.toThrow('SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER');
    expect((await db.settlementApproval.findUniqueOrThrow({where:{id:d.id}})).status).toBe('DRAFT');
  });

  it('01B3.4 coherent actual target cancellation retains the existing preparation-fence exemption',async()=>{
    const f=await targetFixture(50000,10000);const d=await(await targetApi()).createSettlementMonetaryDraft({vendorId:f.vendorId});await cancelSettlement(d.id,'target-admin');const {coordinateFinancialVendor}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');const {assertHistoricalMonetaryPreparation}=await import('../backend/src/modules/finance/settlement-monetary-application.service.js');await db.$transaction(async tx=>{await coordinateFinancialVendor(tx,f.vendorId);await assertHistoricalMonetaryPreparation(tx,f.vendorId);});expect(await contract(d.id)).toMatchObject({contract:'SETTLEMENT_SOURCES_V1',status:'CANCELLED'});await targetRows(d.id);
  });



  it('R01A complete historical application writes roll back atomically after 151 sources', async () => {
    const vendorId = next('r01a-rollback'); await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    for (let index = 0; index < 151; index++) {
      const origin = await makeSale(vendorId, 100000, new Date('2026-01-01'), 0);
      await makeRefund(vendorId, origin, 10000);
    }
    const sale = await makeEligibleUnsettledSale(vendorId, 2000000, 0);
    const before = await lifecycleSnapshot(vendorId, 'R01A 151 before forced outer rollback');
    const { prisma } = await import('../backend/src/db/prisma.js');
    const original = prisma.$transaction.bind(prisma); let injected = false;
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((callback: any, options: any) =>
      typeof callback !== 'function' ? original(callback, options) : original(async (tx: any) => {
        const value = await callback(tx); injected = true; throw new Error('R01A synthetic outer rollback');
      }, options)) as any);
    try {
      await expect(createDraft({ vendorId, candidateScope: 'selected_allocations',
        selectedAllocationIds: [sale.allocationId], asOfDate: new Date() })).rejects.toThrow('R01A synthetic outer rollback');
      expect(injected).toBe(true);
    } finally { spy.mockRestore(); }
    const after = await lifecycleSnapshot(vendorId, 'R01A 151 after forced outer rollback');
    expect(after.adjustments).toEqual(before.adjustments);
    expect(after.claims).toEqual(before.claims);
    expect(after.settlements).toEqual(before.settlements);
    expect(after.batches).toEqual(before.batches);
  });
  for (const workload of [
    [99, 2000000, 1010000], [100, 2000000, 1000000],
    [101, 2000000, 990000], [150, 2000000, 500000],
    [350, 4000000, 500000],
  ] as const) {
    // The full synthetic 350-source scenario exceeded CI's 10-second test
    // deadline; the 150-source control took 5.79 seconds on that runner.
    // Scaling that control to 350 estimates 13.51 seconds; allow 20 seconds
    // for the largest case only. Production transaction deadlines are unchanged.
    it.each([workload])('R01A complete historical authority for %i sources preserves exact payment net', async (count, capacityMinor, expectedNetMinor) => {
    const started = performance.now(), memoryBefore = process.memoryUsage();
    const vendorId = next('r01a-vendor'); await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    const actor = await lifecycleAdmin(); const sourceIds: string[] = [];
    for (let index = 0; index < count; index++) {
      const origin = await makeSale(vendorId, 100000, new Date('2026-01-01'), 0);
      const source = await makeRefund(vendorId, origin, 10000);
      sourceIds.push(source.sourceId);
      await db.settlementRefundAdjustment.update({ where: { id: source.sourceId },
        data: { createdAt: new Date(Date.UTC(2026, 1, 1) + index * 1000) } });
    }
    const sale = await makeEligibleUnsettledSale(vendorId, capacityMinor, 0);
    const selection = { candidateScope: 'selected_allocations' as const,
      selectedAllocationIds: [sale.allocationId], asOfDate: new Date() };
    const { previewApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const previewStarted = performance.now();
    const preview = await previewApproval(vendorId, undefined, undefined, selection);
    const previewMs = performance.now() - previewStarted;
    expect(preview.pendingRefundAdjustments.pendingAdjustmentCount).toBe(count);
    expect(preview.pendingRefundAdjustments.pendingAdjustmentTotalMinor).toBe(count * 10000);
    expect(preview.pendingRefundAdjustments.records.map(r => r.adjustmentId)).toEqual(sourceIds);
    const draftStarted = performance.now();
    const draft = await createDraft({ vendorId, ...selection });
    const draftMs = performance.now() - draftStarted;
    expect(draft.netPayableMinor).toBe(expectedNetMinor);
    expect(draft.lines.filter(l => l.lineType === 'REFUND_ADJUSTMENT')).toHaveLength(count);
    const approvalStarted = performance.now(); await approveSettlement(draft.id, actor);
    const approvalMs = performance.now() - approvalStarted;
    const beforePayment = await lifecycleSnapshot(vendorId, `R01A ${count} approved`);
    expect(beforePayment.adjustments).toHaveLength(count);
    expect(beforePayment.adjustments.reduce((n, a) => n + a.appliedAmountMinor, 0)).toBe(count * 10000);
    expect(beforePayment.adjustments.every(a => a.remainingAmountMinor === 0)).toBe(true);
    expect(beforePayment.settlements.find(s => s.id === draft.id)?.netPayableMinor).toBe(expectedNetMinor);
    const batch = await preparePayout({ vendorId }, actor);
    expect(new Prisma.Decimal(batch.netAmount).mul(100).toNumber()).toBe(expectedNetMinor);
    await markReview(batch.id);
    await markPaid(batch.id, { paidAt: new Date().toISOString(), eftDeclaredAt: new Date(Date.now() - 1000).toISOString(),
      paymentReference: next('synthetic-no-eft') }, actor);
    const committed = await lifecycleSnapshot(vendorId, `R01A ${count} synthetic completion`);
    expect(committed.batches.find(b => b.id === batch.id)?.status).toBe('PAID');
    expect(committed.adjustments.flatMap(a => a.applications.filter(x => x.status === 'ACTIVE'))).toHaveLength(count);
    expect(new Set(committed.adjustments.flatMap(a => a.applications.map(x => x.settlementApprovalLineId))).size).toBe(count);
    if (process.env.R01A_WORKLOAD_EVIDENCE) appendFileSync(process.env.R01A_WORKLOAD_EVIDENCE,
      JSON.stringify({ count, vendorId, sourceIds, capacityMinor, expectedNetMinor, draftId: draft.id, payoutId: batch.id,
        previewMs, draftMs, approvalMs, totalMs: performance.now() - started,
        memoryBefore, memoryAfter: process.memoryUsage() }) + '\n');
    }, workload[0] === 350 ? 20_000 : 10_000);
  }

});

async function wp4History(vendorId:string,type:'REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION',id:string){
 const {getFinancialSourceHistory}=await import('../backend/src/modules/finance/finance-read-model.service.js');
 const value=await getFinancialSourceHistory({audience:'VENDOR',vendorId},{type,id});
 expect(value).not.toBeNull();
 if(process.env.WP4_HISTORY_EVIDENCE){const {appendFileSync}=await import('node:fs');appendFileSync(process.env.WP4_HISTORY_EVIDENCE,JSON.stringify({type,id,value})+'\n');}
 return value as import('../backend/src/modules/finance/finance.types.js').FinancialSourceHistoryDetail;
}
