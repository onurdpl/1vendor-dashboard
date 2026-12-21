import { freshSettlementMonetary, createEligibleTargetCapacity } from '../tests/support/settlement-monetary-evidence.js';
import { evidence, outcome, fresh, holdBeforeCommit, traceApply, actualWait } from '../tests/support/financial-correction-lifecycle.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('approved-settlement financial correction credit with isolated PostgreSQL', () => {
  let sequence = 0;
  let runId: string;
  const fixtureIds = (prefix: string) => ({
    vendor: `${prefix}-vendor`, admin: `${prefix}-admin`, order: `${prefix}-order`,
    allocation: `${prefix}-allocation`, refundRecord: `${prefix}-refund-record`,
    sale: `${prefix}-sale`, refundLedger: `${prefix}-refund-ledger`, snapshot: `${prefix}-snapshot`,
    review: `${prefix}-review`, incoming: `${prefix}-incoming`, resolved: `${prefix}-resolved`,
    origin: `${prefix}-origin`, saleLine: `${prefix}-sale-line`, refundLine: `${prefix}-refund-line`,
    fulfillment: `${prefix}-fulfillment`, historicalPayout: `${prefix}-historical-payout`,
  });
  let ids: ReturnType<typeof fixtureIds>;
  let sourceShopifyOrderId: string;
  let sourceShopifyRefundId: string;
  let serviceCreatedOrigin = false;
  let targetOrigin=false;
  let db: PrismaClient;
  let normalizeRefundEvidence: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let previewTerminalFinancialCorrection: typeof import('../backend/src/modules/finance/financial-correction-preview.service.js')['previewTerminalFinancialCorrection'];
  let applyCredit: typeof import('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js')['applyApprovedSettlementFinancialCorrectionCredit'];
  let getState: typeof import('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js')['getApprovedSettlementFinancialCorrectionCreditState'];
  let createDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createDraftApproval'];
  let approveSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['approveSettlementApproval'];
  let cancelSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['cancelSettlementApproval'];
  let preparePayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let cancelPayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['cancelPayoutBatch'];
  let recordVerifiedDeliveredObservation: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let evaluateSaleSettlementDelay: typeof import('../backend/src/modules/finance/settlement-delay-eligibility.service.js')['evaluateSaleSettlementDelay'];
  const settlementIds: string[] = [];
  const payoutIds: string[] = [];

  function normalized(amount: string) {
    return normalizeRefundEvidence({
      sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: '150.00', currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${runId}`, kind: 'REFUND', status: 'SUCCESS', amount: '150.00', currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${runId}`, quantity: 1, subtotalAmount: amount, currency: 'TRY' }],
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.sale,
      supersededSaleLedgerIds: [],
    });
  }

  async function createDirectOriginForGuardTest() {
    await db.settlementApproval.create({ data: {
      id: ids.origin, vendorId: ids.vendor, status: 'APPROVED', currency: 'TRY',
      grossSalesMinor: 115000, refundTotalMinor: 15000, commissionMinor: 0, commissionVatMinor: 0,
      netPayableMinor: 100000, sourceSnapshotJson: {}, approvedBy: ids.admin,
      approvedAt: new Date('2026-09-01T11:00:00.000Z'),
      lines: { create: [
        { id: ids.saleLine, financeLedgerEntryId: ids.sale, lineType: 'SALE', amountMinor: 115000,
          commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: 115000, sourceSnapshotJson: {} },
        { id: ids.refundLine, financeLedgerEntryId: ids.refundLedger, lineType: 'REFUND', amountMinor: 15000,
          commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: -15000, sourceSnapshotJson: {} },
      ] },
    } });
  }

  async function createServiceApprovedOrigin() {
    const executionId = `${runId}-shipment-execution`;
    const sourceReference = `${runId}-shipment`;
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId: ids.allocation, vendorId: ids.vendor, provider: 'KARGONOMI',
      providerShipmentId: sourceReference, shipmentStatus: 'DELIVERED', requestSnapshot: {},
    } });
    const observation = await recordVerifiedDeliveredObservation({
      allocationId: ids.allocation,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference },
    }, db as never);
    serviceCreatedOrigin = true;
    expect(observation).toMatchObject({
      vendorAllocationId: ids.allocation, outboundMethod: 'KARGONOMI',
      outboundIntegrationProvider: null, shipmentExecutionId: executionId, sourceReference,
    });
    expect(observation.firstObservedDeliveredAt).toBeInstanceOf(Date);
    const replayed = await recordVerifiedDeliveredObservation({
      allocationId: ids.allocation,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference },
    }, db as never);
    expect(replayed.id).toBe(observation.id);
    expect(replayed.firstObservedDeliveredAt).toEqual(observation.firstObservedDeliveredAt);
    const sale = await db.financeLedgerEntry.findUniqueOrThrow({
      where: { id: ids.sale }, include: { vendorAllocation: { include: { deliveredObservation: true } } },
    });
    expect(sale.vendorId).toBe(ids.vendor);
    expect(sale.vendorAllocation?.assignedVendorId).toBe(ids.vendor);
    expect(sale.vendorAllocation?.outboundMethodSnapshot).toBe('KARGONOMI');
    expect(sale.vendorAllocation?.outboundIntegrationProviderSnapshot).toBeNull();
    expect(sale.settlementDelayDaysSnapshot).toBe(0);
    expect(evaluateSaleSettlementDelay(sale).eligible).toBe(true);

    const draft = targetOrigin ? await (await import('../backend/src/modules/finance/settlement-approval.service.js')).createSettlementMonetaryDraft({vendorId:ids.vendor}) : await createDraftApproval({ vendorId: ids.vendor });
    ids.origin = draft.id;
    expect(draft.status).toBe('draft');
    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(draft.lines.find((line) => line.financeLedgerEntryId === ids.sale)).toMatchObject({
      lineType: 'SALE', amountMinor: 115000, payableImpactMinor: 115000,
    });
    expect(draft.lines.find((line) => line.financeLedgerEntryId === ids.refundLedger)).toMatchObject({
      lineType: 'REFUND', amountMinor: 15000, payableImpactMinor: -15000,
    });
    expect(draft.netPayableMinor).toBe(100000);
    const approved = await approveSettlementApproval(draft.id, ids.admin);
    expect(approved).toMatchObject({ status: 'approved', vendorId: ids.vendor, currency: 'TRY', netPayableMinor: 100000 });
    expect(new Date(approved.approvedAt!).getTime()).toBeGreaterThanOrEqual(observation.firstObservedDeliveredAt.getTime());
    ids.saleLine = draft.lines.find((line) => line.financeLedgerEntryId === ids.sale)!.id;
    ids.refundLine = draft.lines.find((line) => line.financeLedgerEntryId === ids.refundLedger)!.id;
    expect(await db.settlementApprovalLine.count({ where: { settlementApprovalId: ids.origin } })).toBe(2);
  }

  beforeEach(async () => {
    const target = new URL(databaseUrl!);
    if (process.env.PHASE2E3A_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname.slice(1) !== 'phase2e3a_validation') {
      throw new Error('Phase 2E3A PostgreSQL test requires the explicitly isolated local phase2e3a_validation database.');
    }
    runId = `phase2e3a-${process.pid}-${Date.now()}-${++sequence}`;
    ids = fixtureIds(runId);
    sourceShopifyOrderId = `gid://shopify/Order/${runId}`;
    sourceShopifyRefundId = `gid://shopify/Refund/${runId}`;
    serviceCreatedOrigin = false;
    process.env.DATABASE_URL = databaseUrl;
    ({ normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ previewTerminalFinancialCorrection } = await import('../backend/src/modules/finance/financial-correction-preview.service.js'));
    ({ applyApprovedSettlementFinancialCorrectionCredit: applyCredit,
      getApprovedSettlementFinancialCorrectionCreditState: getState } =
      await import('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js'));
    ({ createDraftApproval, approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ preparePayoutBatch, cancelPayoutBatch } = await import('../backend/src/modules/finance/finance.service.js'));
    ({ recordVerifiedDeliveredObservation } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'));
    ({ evaluateSaleSettlementDelay } = await import('../backend/src/modules/finance/settlement-delay-eligibility.service.js'));
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await db.$connect();
    const accepted = normalized('150.00');
    const incoming = normalized('50.00');
    await db.user.create({ data: { id: ids.admin, email: `${runId}@example.test`, name: 'Phase 2E3A Admin', role: 'ADMIN', passwordHash: 'test-only' } });
    await db.vendor.create({ data: { id: ids.vendor, name: 'Phase 2E3A Vendor' } });
    await db.shopifyOrder.create({ data: { id: ids.order, sourceShopifyOrderId, sourceShopifyOrderNumber: `#${runId}` } });
    await db.vendorAllocation.create({ data: {
      id: ids.allocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI', fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await db.fulfillment.create({ data: {
      id: ids.fulfillment, vendorAllocationId: ids.allocation, fulfillmentStatus: 'Fulfilled',
      fulfilledAt: new Date('2026-08-01T00:00:00.000Z'), shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.refundRecord.create({ data: {
      id: ids.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId, amount: '150.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.sale, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '1150.00', commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
      settlementDelayDaysSnapshot: 0,
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.refundLedger, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'refund', amount: '150.00', commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
    } });
    await db.refundEvidenceSnapshot.create({ data: {
      id: ids.snapshot, sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      refundRecordId: ids.refundRecord, refundFinanceLedgerEntryId: ids.refundLedger,
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.sale,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: '150.00', currency: 'TRY',
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e3a_postgres_test',
      capturedAt: new Date('2026-09-01T10:00:00.000Z'),
    } });
    await db.refundTerminalEvidenceReview.create({ data: {
      id: ids.review, sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      terminalRefundFinanceLedgerEntryId: ids.refundLedger, refundRecordId: ids.refundRecord,
      economicVendorId: ids.vendor, storedEvidenceSnapshotId: ids.snapshot, dedupeKey: `${runId}-dedupe`,
      conflictCategory: 'financial_evidence_conflict', storedEvidenceHash: accepted.evidenceHash,
      incomingEvidenceHash: incoming.evidenceHash, conflictSummaryJson: {}, status: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED',
    } });
    await db.refundTerminalConflictEvidence.create({ data: {
      id: ids.incoming, reviewId: ids.review, sourceShopifyRefundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, economicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.sale, supersededSaleLedgerIdsJson: [],
      refundTotalAmount: '150.00', currency: 'TRY', normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash, hashAlgorithm: incoming.hashAlgorithm,
      evidenceVersion: incoming.evidenceVersion, normalizationVersion: incoming.normalizationVersion,
    } });
    await db.refundTerminalEvidenceReviewEvent.create({ data: {
      id: ids.resolved, reviewId: ids.review, eventType: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED', actorUserId: ids.admin,
    } });
  });

  afterEach(async () => {
    if(targetOrigin){targetOrigin=false;await db.$disconnect();return;}
    if (!db) return;
    // The observation is immutable and protects its allocation and source. The
    // CI database is disposable; keep this test's unique fixture intact.
    if (serviceCreatedOrigin) {
      await db.$disconnect();
      settlementIds.length = 0;
      payoutIds.length = 0;
      return;
    }
    if (payoutIds.length) {
      await db.financeEvent.deleteMany({ where: { referenceType: 'payout_batch', referenceId: { in: payoutIds } } });
      await db.vendorBalanceEvent.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatchLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionCreditPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatch.deleteMany({ where: { id: { in: payoutIds } } });
    }
    if (settlementIds.length) {
      await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.settlementApproval.deleteMany({ where: { id: { in: settlementIds } } });
    }
    await db.vendorBalanceEvent.deleteMany({ where: { vendorId: ids.vendor } });
    await db.financialCorrectionCredit.deleteMany({ where: { authority: { reviewId: ids.review } } });
    await db.financialCorrectionAuthority.deleteMany({ where: { reviewId: ids.review } });
    await db.financialCorrectionBaselineClaim.deleteMany({ where: { acceptedEvidenceSnapshotId: ids.snapshot } });
    await db.payoutBatchLine.deleteMany({ where: { payoutBatchId: ids.historicalPayout } });
    await db.payoutBatch.deleteMany({ where: { id: ids.historicalPayout } });
    await db.settlementApprovalLine.deleteMany({ where: { settlementApprovalId: ids.origin } });
    await db.settlementApproval.deleteMany({ where: { id: ids.origin } });
    await db.refundTerminalEvidenceReviewEvent.deleteMany({ where: { id: ids.resolved } });
    await db.refundTerminalConflictEvidence.deleteMany({ where: { id: ids.incoming } });
    await db.refundTerminalEvidenceReview.deleteMany({ where: { id: ids.review } });
    await db.refundEvidenceSnapshot.deleteMany({ where: { id: ids.snapshot } });
    await db.financeLedgerEntry.deleteMany({ where: { id: { in: [ids.sale, ids.refundLedger] } } });
    await db.refundRecord.deleteMany({ where: { id: ids.refundRecord } });
    await db.fulfillment.deleteMany({ where: { id: ids.fulfillment } });
    await db.vendorAllocation.deleteMany({ where: { id: ids.allocation } });
    await db.shopifyOrder.deleteMany({ where: { id: ids.order } });
    await db.vendor.deleteMany({ where: { id: ids.vendor } });
    await db.user.deleteMany({ where: { id: ids.admin } });
    await db.$disconnect();
    settlementIds.length = 0;
    payoutIds.length = 0;
  });

  const inputFor = async () => {
    const preview = await previewTerminalFinancialCorrection(ids.review, db as never);
    return { reviewId: ids.review, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: 'Verified approved-settlement credit' };
  };

  it('applies one gross credit, gates first payout, then pays two distinct approvals with debt offset', async () => {
    await createServiceApprovedOrigin();
    const originBefore = await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } });
    const originalSale = await db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } });
    const originalRefund = await db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } });
    const originalSnapshot = await db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } });
    const originalIncoming = await db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } });
    const state = await getState(ids.review, db as never);
    expect(state.eligible).toBe(true);
    expect(state.approvedSettlement?.id).toBe(ids.origin);
    const input = await inputFor();
    const attempts = await Promise.allSettled([applyCredit(input, db as never), applyCredit(input, db as never)]);
    expect(attempts.some((result) => result.status === 'fulfilled')).toBe(true);
    const applied = await applyCredit(input, db as never);
    expect(applied.grossCreditMinor).toBe(10000);
    expect(applied.historicalApprovedSettlementId).toBe(ids.origin);
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(1);
    expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(1);
    expect(await db.financialCorrectionCredit.count({ where: { authorityId: applied.id } })).toBe(1);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } })).toEqual(originBefore);
    expect(await db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } })).toEqual(originalSale);
    expect(await db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } })).toEqual(originalRefund);
    expect(await db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } })).toEqual(originalSnapshot);
    expect(await db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } })).toEqual(originalIncoming);
    await expect(preparePayoutBatch({ vendorId: ids.vendor }, ids.admin))
      .rejects.toThrow('FINANCIAL_CORRECTION_CREDIT_AWAITING_SETTLEMENT_APPROVAL');
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.lines).toHaveLength(0);
    expect(draft.correctionCreditLines).toHaveLength(1);
    await approveSettlementApproval(draft.id, ids.admin);
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e3a_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.payableBeforeDebtOffset).toBe('1100.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('1040.00');
    expect(payout.lines).toHaveLength(2);
    expect(payout.correctionCreditLines).toHaveLength(1);
    expect(payout.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(payout.correctionCreditLines![0]?.settlementCreditLineId).toBe(draft.correctionCreditLines[0]?.id);
    expect(await db.payoutBatchLine.count({ where: { payoutBatchId: payout.id } })).toBe(2);
    expect(await db.financialCorrectionCreditPayoutLine.count({ where: { payoutBatchId: payout.id } })).toBe(1);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } })).toEqual(originBefore);
    await expect(preparePayoutBatch({ vendorId: ids.vendor }, ids.admin)).rejects.toThrow();
    await cancelPayoutBatch(payout.id);
  });

  it.each(['DRAFT', 'REVIEW', 'PAID', 'CANCELLED'] as const)('rejects %s payout history', async (status) => {
    await createDirectOriginForGuardTest();
    await db.payoutBatch.create({ data: { id: ids.historicalPayout, vendorId: ids.vendor, currency: 'TRY',
      status, paidAt: status === 'PAID' ? new Date('2026-09-01T12:00:00.000Z') : null } });
    await db.payoutBatchLine.create({ data: {
      payoutBatchId: ids.historicalPayout, financeLedgerEntryId: ids.sale,
      settlementApprovalLineId: ids.saleLine, amountSnapshot: '1150.00',
    } });
    await expect(applyCredit(await inputFor(), db as never)).rejects.toMatchObject({ code: 'PAYOUT_HISTORY_EXISTS' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
  });

  it('rejects a stale preview without consuming the baseline or creating a credit', async () => {
    await createDirectOriginForGuardTest();
    await expect(applyCredit({ ...await inputFor(), previewFingerprint: `financial-correction-preview-v1:${'0'.repeat(64)}` }, db as never))
      .rejects.toMatchObject({ code: 'PREVIEW_STALE' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(0);
  });

  it('rolls back authority and baseline claim when the gross credit effect insert fails', async () => {
    await createDirectOriginForGuardTest();
    await db.$executeRawUnsafe(`CREATE FUNCTION phase2e3a_reject_credit_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'phase2e3a injected credit write failure'; END; $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER phase2e3a_reject_credit_insert BEFORE INSERT ON "FinancialCorrectionCredit"
      FOR EACH ROW EXECUTE FUNCTION phase2e3a_reject_credit_insert()`);
    try {
      await expect(applyCredit(await inputFor(), db as never)).rejects.toThrow('phase2e3a injected credit write failure');
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(0);
      expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2e3a_reject_credit_insert ON "FinancialCorrectionCredit"');
      await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2e3a_reject_credit_insert()');
    }
  });

  it('fails closed if the historical approved settlement changes before Apply', async () => {
    await createDirectOriginForGuardTest();
    const input = await inputFor();
    await db.settlementApproval.update({ where: { id: ids.origin }, data: { status: 'CANCELLED' } });
    await expect(applyCredit(input, db as never)).rejects.toMatchObject({ code: 'APPROVED_SETTLEMENT_REQUIRED' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('rejects a different retry while preserving one immutable applied credit', async () => {
    await createDirectOriginForGuardTest();
    const input = await inputFor();
    const applied = await applyCredit(input, db as never);
    await expect(applyCredit({ ...input, reason: 'Different authorization' }, db as never))
      .rejects.toMatchObject({ code: 'CREDIT_EFFECT_ALREADY_EXISTS' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(1);
    expect(await db.financialCorrectionCredit.count({ where: { authorityId: applied.id } })).toBe(1);
  });

  it('refuses an accepted baseline already claimed by another correction route', async () => {
    await createDirectOriginForGuardTest();
    await db.financialCorrectionBaselineClaim.create({ data: {
      acceptedEvidenceSnapshotId: ids.snapshot, consumerType: 'zero_net_acknowledgement', consumerId: `${runId}-other`,
    } });
    await expect(applyCredit(await inputFor(), db as never)).rejects.toMatchObject({ code: 'BASELINE_ALREADY_CLAIMED' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
  });

  it('redrafts a cancelled correction settlement and restores sources after cancelling an unpaid payout', async () => {
    await createServiceApprovedOrigin();
    const original = await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } });
    const applied = await applyCredit(await inputFor(), db as never);
    const first = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(first.id);
    expect(first.correctionCreditLines).toHaveLength(1);
    await cancelSettlementApproval(first.id, ids.admin);
    const second = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(second.id);
    expect(second.correctionCreditLines).toHaveLength(1);
    expect(second.correctionCreditLines[0]?.creditId).toBe(applied.creditId);
    await approveSettlementApproval(second.id, ids.admin);
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(payout.correctionCreditLines![0]?.settlementCreditLineId).toBe(second.correctionCreditLines[0]?.id);
    await cancelPayoutBatch(payout.id);
    const reprepared = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(reprepared.id);
    expect(reprepared.correctionCreditAmount).toBe('100.00');
    expect(reprepared.payableBeforeDebtOffset).toBe('1100.00');
    expect(reprepared.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(reprepared.correctionCreditLines![0]?.settlementCreditLineId).toBe(second.correctionCreditLines[0]?.id);
    expect(await db.financialCorrectionCreditPayoutLine.count({
      where: { settlementCreditLineId: second.correctionCreditLines[0]!.id, status: 'ACTIVE' },
    })).toBe(1);
    await cancelPayoutBatch(reprepared.id);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } })).toEqual(original);
  });

  it.each([1, 2, 3, 4, 5])('serializes Apply against first payout preparation race %i', async () => {
    await createServiceApprovedOrigin();
    const input = await inputFor();
    const results = await Promise.allSettled([
      applyCredit(input, db as never), preparePayoutBatch({ vendorId: ids.vendor }, ids.admin),
    ]);
    const applied = results[0].status === 'fulfilled' ? results[0].value : null;
    const payout = results[1].status === 'fulfilled' ? results[1].value : null;
    if (payout) payoutIds.push(payout.id);
    if (applied) {
      expect(payout).toBeNull();
      expect(await db.financialCorrectionCredit.count({ where: { authorityId: applied.id } })).toBe(1);
      expect(await db.payoutBatchLine.count({ where: { financeLedgerEntryId: { in: [ids.sale, ids.refundLedger] } } })).toBe(0);
      if (results[1].status === 'rejected') {
        expect(String(results[1].reason)).not.toContain('APPROVED_SETTLEMENT_CREDIT_ROUTE_UNAVAILABLE');
      }
    } else {
      expect(payout).not.toBeNull();
      expect(payout?.payableBeforeDebtOffset).toBe('1000.00');
      expect(payout?.lines?.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
      expect(payout?.correctionCreditLines).toHaveLength(0);
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    }
    expect(await db.payoutBatchLine.count({ where: { financeLedgerEntryId: ids.sale } })).toBe(payout ? 1 : 0);
    expect(await db.payoutBatchLine.count({ where: { financeLedgerEntryId: ids.refundLedger } })).toBe(payout ? 1 : 0);
  });

  it('01B2B5 approved-settlement-credit held writer then waiting Apply preserves existing authority', async()=>{
    await createServiceApprovedOrigin();
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const gate=holdBeforeCommit(prisma);const holder=preparePayoutBatch({vendorId:ids.vendor},ids.admin);let pending:PromiseSettledResult<any>[]=[];
    try{await gate.ready;const applying=Promise.allSettled([applyCredit(input,traceApply(db) as never)]);await actualWait(db,gate.pid());gate.release();const held=await holder;payoutIds.push(held.id);const result=await applying;pending=result;
      await fresh('01B2B5 approved-settlement-credit held-writer-result',ids.vendor);evidence('01B2B5 approved-settlement-credit outcomes',{ids,held,apply:result.map(outcome)});
      expect(result[0].status).toBe('rejected');
    }finally{gate.release();gate.restore();await Promise.allSettled([holder]);}
  });
  it('01B2B5 approved-settlement-credit Apply committed first control',async()=>{
    await createServiceApprovedOrigin(); const input=await inputFor();const applied=await applyCredit(input,db as never);const result=await Promise.allSettled([preparePayoutBatch({vendorId:ids.vendor},ids.admin)]);const held=result[0].status==='fulfilled'?result[0].value:null;if(held)payoutIds.push(held.id);
    await fresh('01B2B5 approved-settlement-credit apply-first',ids.vendor);evidence('01B2B5 approved-settlement-credit apply-first outcomes',{ids,applied,operation:result.map(outcome)});expect(result[0].status).toBe('rejected');
  });
  it('01B2B5 approved-settlement-credit writer committed first control',async()=>{
    await createServiceApprovedOrigin(); const input=await inputFor();const held=await preparePayoutBatch({vendorId:ids.vendor},ids.admin);payoutIds.push(held.id);const result=await Promise.allSettled([applyCredit(input,db as never)]);
    await fresh('01B2B5 approved-settlement-credit writer-first',ids.vendor);evidence('01B2B5 approved-settlement-credit writer-first outcomes',{ids,held,apply:result.map(outcome)});expect(result[0].status).toBe('rejected');
  });

  it('01B3.2 approved-settlement-credit existing writer fences stale Apply with exact rollback', async()=>{
    await createServiceApprovedOrigin();
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const before=await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}});
    const gate=holdBeforeCommit(prisma);const holder=preparePayoutBatch({vendorId:ids.vendor},ids.admin);let applying:any;
    try {
      await gate.ready;applying=Promise.allSettled([applyCredit(input,traceApply(db) as never)]);
      await actualWait(db,gate.pid());gate.release();const held=await holder;payoutIds.push(held.id);
      const result=await applying;const state=await fresh('01B3.2 approved-settlement-credit fenced rollback',ids.vendor);
      evidence('01B3.2 approved-settlement-credit outcomes',{held,apply:result.map(outcome)});
      expect(result[0].status).toBe('rejected');
      expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      expect(await db.financialCorrectionAuthority.count({where:{reviewId:ids.review}})).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({where:{acceptedEvidenceSnapshotId:ids.snapshot}})).toBe(0);
      expect(held.payableBeforeDebtOffset).toBe('1000.00'); expect(held.correctionCreditAmount).toBe('0.00');
      expect(state.vendorBalanceEvent.filter((row:any)=>row.sourceId===ids.review)).toHaveLength(0);
      expect(await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}})).toEqual(before);
    } finally {gate.release();gate.restore();await Promise.allSettled([holder]);if(applying)await applying;}
  });

  it('01B3.3 ordinary post-closure same-authority Credit preserves original1000 and finalizes separate100 once',async()=>{
    targetOrigin=true;await createServiceApprovedOrigin();const before=await freshSettlementMonetary(ids.origin);const applied=await applyCredit(await inputFor(),db as never);const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const nextDraft=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(nextDraft.netPayableMinor).toBe(10000);await approveSettlementApproval(nextDraft.id,ids.admin);const after=await freshSettlementMonetary(ids.origin);expect(after.header).toEqual(before.header);expect(after.applications.filter(a=>a.sourceType==='CORRECTION_CREDIT')).toMatchObject([{correctionCreditId:applied.creditId,amountMinor:10000,status:'FINALIZED'}]);await expect(api.createSettlementMonetaryDraft({vendorId:ids.vendor})).rejects.toThrow();
  });

});
