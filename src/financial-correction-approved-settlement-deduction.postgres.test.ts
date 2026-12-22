import { freshSettlementMonetary, createEligibleTargetCapacity } from '../tests/support/settlement-monetary-evidence.js';
import { evidence, outcome, fresh, holdBeforeCommit, traceApply, actualWait } from '../tests/support/financial-correction-lifecycle.js';
import { AsyncResource } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('approved-settlement financial correction deduction with isolated PostgreSQL', () => {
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
  let applyDeduction: typeof import('../backend/src/modules/finance/financial-correction-approved-settlement-deduction.service.js')['applyApprovedSettlementFinancialCorrectionDeduction'];
  let getState: typeof import('../backend/src/modules/finance/financial-correction-approved-settlement-deduction.service.js')['getApprovedSettlementFinancialCorrectionDeductionState'];
  let createDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createDraftApproval'];
  let approveSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['approveSettlementApproval'];
  let cancelSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['cancelSettlementApproval'];
  let preparePayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let cancelPayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['cancelPayoutBatch'];
  let markPayoutBatchReview: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchReview'];
  let markPayoutBatchPaid: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchPaid'];
  let applyApprovedCredit: typeof import('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js')['applyApprovedSettlementFinancialCorrectionCredit'];
  let recordVerifiedDeliveredObservation: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let evaluateSaleSettlementDelay: typeof import('../backend/src/modules/finance/settlement-delay-eligibility.service.js')['evaluateSaleSettlementDelay'];
  const settlementIds: string[] = [];
  const payoutIds: string[] = [];
  const extraSaleLedgerIds: string[] = [];
  const extraReviews: Array<{ refundRecord: string; refundLedger: string; snapshot: string;
    review: string; incoming: string; resolved: string }> = [];

  function normalized(amount: string, refundId = sourceShopifyRefundId, suffix = runId, total = '150.00') {
    return normalizeRefundEvidence({
      sourceShopifyRefundId: refundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: total, currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${suffix}`, kind: 'REFUND', status: 'SUCCESS', amount: total, currency: 'TRY' }],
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
        { id: ids.saleLine, financeLedgerEntryId: ids.sale, lineType: 'SALE', amountMinor: 105000,
          commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: 105000, sourceSnapshotJson: {} },
        { id: ids.refundLine, financeLedgerEntryId: ids.refundLedger, lineType: 'REFUND', amountMinor: 5000,
          commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: -5000, sourceSnapshotJson: {} },
      ] },
    } });
  }

  async function createServiceApprovedOrigin(additionalRefundLedgerId?: string) {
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
    const expectedLedgerIds = [ids.sale, ids.refundLedger, ...(additionalRefundLedgerId ? [additionalRefundLedgerId] : [])];
    expect(draft.lines).toHaveLength(expectedLedgerIds.length);
    expect(draft.lines.map((line) => line.financeLedgerEntryId).sort()).toEqual(expectedLedgerIds.sort());
    expect(draft.lines.find((line) => line.financeLedgerEntryId === ids.sale)).toMatchObject({
      lineType: 'SALE', amountMinor: 105000, payableImpactMinor: 105000,
    });
    expect(draft.lines.find((line) => line.financeLedgerEntryId === ids.refundLedger)).toMatchObject({
      lineType: 'REFUND', amountMinor: 5000, payableImpactMinor: -5000,
    });
    if (additionalRefundLedgerId) {
      expect(draft.lines.find((line) => line.financeLedgerEntryId === additionalRefundLedgerId)).toMatchObject({
        lineType: 'REFUND', amountMinor: 15000, payableImpactMinor: -15000,
      });
    }
    const expectedNetPayableMinor = additionalRefundLedgerId ? 85000 : 100000;
    expect(draft.netPayableMinor).toBe(expectedNetPayableMinor);
    const approved = await approveSettlementApproval(draft.id, ids.admin);
    expect(approved).toMatchObject({ status: 'approved', vendorId: ids.vendor, currency: 'TRY',
      netPayableMinor: expectedNetPayableMinor });
    expect(new Date(approved.approvedAt!).getTime()).toBeGreaterThanOrEqual(observation.firstObservedDeliveredAt.getTime());
    ids.saleLine = draft.lines.find((line) => line.financeLedgerEntryId === ids.sale)!.id;
    ids.refundLine = draft.lines.find((line) => line.financeLedgerEntryId === ids.refundLedger)!.id;
  }

  beforeEach(async () => {
    const target = new URL(databaseUrl!);
    if (process.env.PHASE2E3B_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname.slice(1) !== 'phase2e3b_validation') {
      throw new Error('Phase 2E3B PostgreSQL test requires the explicitly isolated local phase2e3b_validation database.');
    }
    runId = `phase2e3b-${process.pid}-${Date.now()}-${++sequence}`;
    ids = fixtureIds(runId);
    sourceShopifyOrderId = `gid://shopify/Order/${runId}`;
    sourceShopifyRefundId = `gid://shopify/Refund/${runId}`;
    serviceCreatedOrigin = false;
    process.env.DATABASE_URL = databaseUrl;
    ({ normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ previewTerminalFinancialCorrection } = await import('../backend/src/modules/finance/financial-correction-preview.service.js'));
    ({ applyApprovedSettlementFinancialCorrectionDeduction: applyDeduction,
      getApprovedSettlementFinancialCorrectionDeductionState: getState } =
      await import('../backend/src/modules/finance/financial-correction-approved-settlement-deduction.service.js'));
    ({ createDraftApproval, approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ preparePayoutBatch, cancelPayoutBatch, markPayoutBatchReview, markPayoutBatchPaid } =
      await import('../backend/src/modules/finance/finance.service.js'));
    ({ applyApprovedSettlementFinancialCorrectionCredit: applyApprovedCredit } =
      await import('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js'));
    ({ recordVerifiedDeliveredObservation } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'));
    ({ evaluateSaleSettlementDelay } = await import('../backend/src/modules/finance/settlement-delay-eligibility.service.js'));
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await db.$connect();
    const accepted = normalized('50.00');
    const incoming = normalized('150.00');
    await db.user.create({ data: { id: ids.admin, email: `${runId}@example.test`, name: 'Phase 2E3B Admin', role: 'ADMIN', passwordHash: 'test-only' } });
    await db.vendor.create({ data: { id: ids.vendor, name: 'Phase 2E3B Vendor' } });
    await db.shopifyOrder.create({ data: { id: ids.order, sourceShopifyOrderId, sourceShopifyOrderNumber: `#${runId}` } });
    await db.vendorAllocation.create({ data: {
      id: ids.allocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await db.fulfillment.create({ data: {
      id: ids.fulfillment, vendorAllocationId: ids.allocation, fulfillmentStatus: 'Fulfilled',
      fulfilledAt: new Date('2026-08-01T00:00:00.000Z'), shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.refundRecord.create({ data: {
      id: ids.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId, amount: '50.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.sale, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '1050.00', commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
      settlementDelayDaysSnapshot: 0,
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.refundLedger, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'refund', amount: '50.00', commissionPercentSnapshot: '0.00',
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
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e3b_postgres_test',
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
    // The source-aligned observation is immutable and protects its allocation
    // and execution. Keep unique positive fixtures in the disposable test DB.
    if (serviceCreatedOrigin) {
      await db.$disconnect();
      settlementIds.length = 0;
      payoutIds.length = 0;
      extraReviews.length = 0;
      extraSaleLedgerIds.length = 0;
      return;
    }
    if (payoutIds.length) {
      await db.financeEvent.deleteMany({ where: { referenceType: 'payout_batch', referenceId: { in: payoutIds } } });
      await db.vendorBalanceEvent.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatchLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionApprovedDeductionPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionCreditPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatch.deleteMany({ where: { id: { in: payoutIds } } });
    }
    if (settlementIds.length) {
      await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.settlementApproval.deleteMany({ where: { id: { in: settlementIds } } });
    }
    await db.vendorBalanceEvent.deleteMany({ where: { vendorId: ids.vendor } });
    for (const extra of extraReviews) {
      await db.financialCorrectionApprovedDeductionCoverage.deleteMany({ where: { deduction: { authority: { reviewId: extra.review } } } });
      await db.financialCorrectionDeduction.deleteMany({ where: { authority: { reviewId: extra.review } } });
      await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { credit: { authority: { reviewId: extra.review } } } });
      await db.financialCorrectionCredit.deleteMany({ where: { authority: { reviewId: extra.review } } });
      await db.financialCorrectionAuthority.deleteMany({ where: { reviewId: extra.review } });
      await db.financialCorrectionBaselineClaim.deleteMany({ where: { acceptedEvidenceSnapshotId: extra.snapshot } });
      await db.refundTerminalEvidenceReviewEvent.deleteMany({ where: { id: extra.resolved } });
      await db.refundTerminalConflictEvidence.deleteMany({ where: { id: extra.incoming } });
      await db.refundTerminalEvidenceReview.deleteMany({ where: { id: extra.review } });
      await db.refundEvidenceSnapshot.deleteMany({ where: { id: extra.snapshot } });
      await db.financeLedgerEntry.deleteMany({ where: { id: extra.refundLedger } });
      await db.refundRecord.deleteMany({ where: { id: extra.refundRecord } });
    }
    await db.financialCorrectionApprovedDeductionCoverage.deleteMany({ where: { deduction: { authority: { reviewId: ids.review } } } });
    await db.financialCorrectionDeduction.deleteMany({ where: { authority: { reviewId: ids.review } } });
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
    if (extraSaleLedgerIds.length) await db.financeLedgerEntry.deleteMany({ where: { id: { in: extraSaleLedgerIds } } });
    await db.refundRecord.deleteMany({ where: { id: ids.refundRecord } });
    await db.fulfillment.deleteMany({ where: { id: ids.fulfillment } });
    await db.vendorAllocation.deleteMany({ where: { id: ids.allocation } });
    await db.shopifyOrder.deleteMany({ where: { id: ids.order } });
    await db.vendor.deleteMany({ where: { id: ids.vendor } });
    await db.user.deleteMany({ where: { id: ids.admin } });
    await db.$disconnect();
    settlementIds.length = 0;
    payoutIds.length = 0;
    extraReviews.length = 0;
    extraSaleLedgerIds.length = 0;
  });

  const inputFor = async () => {
    const preview = await previewTerminalFinancialCorrection(ids.review, db as never);
    return { reviewId: ids.review, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: 'Verified approved-settlement deduction' };
  };

  async function addReview(suffix: string, acceptedAmount: string, correctedAmount: string) {
    const extra = {
      refundRecord: `${runId}-${suffix}-record`, refundLedger: `${runId}-${suffix}-ledger`,
      snapshot: `${runId}-${suffix}-snapshot`, review: `${runId}-${suffix}-review`,
      incoming: `${runId}-${suffix}-incoming`, resolved: `${runId}-${suffix}-resolved`,
    };
    const refundId = `gid://shopify/Refund/${runId}-${suffix}`;
    const accepted = normalized(acceptedAmount, refundId, `${runId}-${suffix}`, acceptedAmount);
    const incoming = normalized(correctedAmount, refundId, `${runId}-${suffix}`, correctedAmount);
    await db.refundRecord.create({ data: {
      id: extra.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId: refundId,
      amount: acceptedAmount, status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: extra.refundLedger, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'refund', amount: acceptedAmount, commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
    } });
    await db.refundEvidenceSnapshot.create({ data: {
      id: extra.snapshot, sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, refundRecordId: extra.refundRecord,
      refundFinanceLedgerEntryId: extra.refundLedger, historicalEconomicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.sale, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: acceptedAmount, currency: 'TRY',
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e3b_postgres_test',
      capturedAt: new Date('2026-09-01T10:00:00.000Z'),
    } });
    await db.refundTerminalEvidenceReview.create({ data: {
      id: extra.review, sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, terminalRefundFinanceLedgerEntryId: extra.refundLedger,
      refundRecordId: extra.refundRecord, economicVendorId: ids.vendor,
      storedEvidenceSnapshotId: extra.snapshot, dedupeKey: `${runId}-${suffix}-dedupe`,
      conflictCategory: 'financial_evidence_conflict', storedEvidenceHash: accepted.evidenceHash,
      incomingEvidenceHash: incoming.evidenceHash, conflictSummaryJson: {}, status: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED',
    } });
    await db.refundTerminalConflictEvidence.create({ data: {
      id: extra.incoming, reviewId: extra.review, sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, economicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.sale, supersededSaleLedgerIdsJson: [],
      refundTotalAmount: correctedAmount, currency: 'TRY', normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash, hashAlgorithm: incoming.hashAlgorithm,
      evidenceVersion: incoming.evidenceVersion, normalizationVersion: incoming.normalizationVersion,
    } });
    await db.refundTerminalEvidenceReviewEvent.create({ data: {
      id: extra.resolved, reviewId: extra.review, eventType: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED', actorUserId: ids.admin,
    } });
    extraReviews.push(extra);
    const preview = await previewTerminalFinancialCorrection(extra.review, db as never);
    return { ...extra, input: { reviewId: extra.review, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: `Verified ${suffix}` } };
  }

  async function setMainCorrectedAmount(amount: string) {
    const incoming = normalized(amount, sourceShopifyRefundId, runId, amount);
    await db.refundTerminalConflictEvidence.update({ where: { id: ids.incoming }, data: {
      refundTotalAmount: amount, normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash,
    } });
    await db.refundTerminalEvidenceReview.update({ where: { id: ids.review }, data: {
      incomingEvidenceHash: incoming.evidenceHash,
    } });
  }

  it('reserves the whole historical approval and deducts from its first payout without debt or rewriting history', async () => {
    await createServiceApprovedOrigin();
    const originBefore = await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } });
    const state = await getState(ids.review, db as never);
    expect(state.eligible).toBe(true);
    expect(state.approvedSettlement?.netPayableMinor).toBe(100000);
    expect(state.approvedSettlement?.availableCoverageMinor).toBe(100000);
    const applied = await applyDeduction(await inputFor(), db as never);
    expect(applied.grossDeductionMinor).toBe(10000);
    expect(applied.coverageAmountMinor).toBe(10000);
    const history=await wp4History(ids.vendor,'CORRECTION_DEDUCTION',applied.deductionId);expect(history).toMatchObject({outstandingMinor:'0',amounts:{originalMinor:'10000',approvedCoverageMinor:'10000',targetFinalizedMinor:'0',availableMinor:'0'}});
    expect(applied.historicalApprovedSettlementId).toBe(ids.origin);
    expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(1);
    expect(await db.financialCorrectionDeduction.count({ where: { authorityId: applied.id } })).toBe(1);
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { deductionId: applied.deductionId } })).toBe(1);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } })).toEqual(originBefore);
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionDeductionAmount).toBe('100.00');
    expect(payout.payableBeforeDebtOffset).toBe('900.00');
    expect(payout.netAmount).toBe('900.00');
    expect(payout.lines).toHaveLength(2);
    expect(payout.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(payout.approvedDeductionLines).toHaveLength(1);
    expect(payout.approvedDeductionLines![0]?.coverageId).toBe(applied.coverageId);
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin }, include: { lines: true } })).toEqual(originBefore);
    await cancelPayoutBatch(payout.id);
    const reprepared = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(reprepared.id);
    expect(reprepared.correctionDeductionAmount).toBe('100.00');
    expect(reprepared.netAmount).toBe('900.00');
    await cancelPayoutBatch(reprepared.id);
  });

  it('applies the deduction before existing vendor debt offset', async () => {
    await createServiceApprovedOrigin();
    await applyDeduction(await inputFor(), db as never);
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e3b_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.payableBeforeDebtOffset).toBe('900.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('840.00');
    expect(payout.approvedDeductionLines).toHaveLength(1);
    await cancelPayoutBatch(payout.id);
    const {getFinancePosition}=await import('../backend/src/modules/finance/finance-read-model.service.js');
    const position=await getFinancePosition({audience:'VENDOR',vendorId:ids.vendor});
    expect(position.sources.find(s=>s.reference.type==='CORRECTION_DEDUCTION')).toMatchObject({originalMinor:'10000',approvedCoverageMinor:'10000',targetFinalizedMinor:'0',availableMinor:'0',verification:'VERIFIED'});

  });

  it('keeps separately approved credit, deduction and vendor debt distinct in the same payout', async () => {
    const creditReview = await addReview('credit', '150.00', '50.00');
    await createServiceApprovedOrigin(creditReview.refundLedger);
    const approvedOrigin = await db.settlementApproval.findUniqueOrThrow({
      where: { id: ids.origin }, include: { lines: true },
    });
    expect(approvedOrigin.lines.map((line) => line.financeLedgerEntryId).sort()).toEqual(
      [ids.sale, ids.refundLedger, creditReview.refundLedger].sort(),
    );
    expect(approvedOrigin.lines.reduce((sum, line) => sum + line.payableImpactMinor, 0)).toBe(85000);
    await setMainCorrectedAmount('250.00');
    const deduction = await applyDeduction(await inputFor(), db as never);
    expect(deduction.grossDeductionMinor).toBe(20000);
    expect(await db.financialCorrectionAuthority.findUniqueOrThrow({ where: { id: deduction.id } })).toMatchObject({
      acceptedRefundFinanceLedgerEntryId: ids.refundLedger,
      acceptedRefundAmountMinor: 5000,
      correctedRefundAmountMinor: 25000,
      historicalApprovedSettlementId: ids.origin,
    });
    const credit = await applyApprovedCredit(creditReview.input, db as never);
    expect(credit.grossCreditMinor).toBe(10000);
    expect(await db.financialCorrectionAuthority.findUniqueOrThrow({ where: { id: credit.id } })).toMatchObject({
      acceptedRefundFinanceLedgerEntryId: creditReview.refundLedger,
      acceptedRefundAmountMinor: 15000,
      correctedRefundAmountMinor: 5000,
      historicalApprovedSettlementId: ids.origin,
    });
    const creditDraft = await createDraftApproval({ vendorId: ids.vendor });
    expect(creditDraft.lines).toHaveLength(0);
    expect(creditDraft.correctionCreditMinor).toBe(10000);
    const creditApproval = await approveSettlementApproval(creditDraft.id, ids.admin);
    expect(creditApproval).toMatchObject({ status: 'approved', netPayableMinor: 10000 });
    settlementIds.push(creditApproval.id);
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e3b_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.correctionDeductionAmount).toBe('200.00');
    expect(payout.payableBeforeDebtOffset).toBe('750.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('690.00');
    expect(payout.lines).toHaveLength(3);
    expect(payout.correctionCreditLines).toHaveLength(1);
    expect(payout.approvedDeductionLines).toHaveLength(1);
    expect(payout.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual(
      [ids.sale, ids.refundLedger, creditReview.refundLedger].sort(),
    );
    const creditLine = await db.financialCorrectionCreditSettlementLine.findFirstOrThrow({
      where: { settlementApprovalId: creditApproval.id, creditId: credit.creditId },
    });
    expect(creditApproval.id).not.toBe(ids.origin);
    expect(payout.correctionCreditLines![0]?.settlementCreditLineId).toBe(creditLine.id);
    expect(payout.approvedDeductionLines![0]?.coverageId).toBe(deduction.coverageId);
    await cancelPayoutBatch(payout.id);
  });

  it('rejects payout when a later accepted refund has no approved monetary representation', async () => {
    await createServiceApprovedOrigin();
    const originBefore = await db.settlementApproval.findUniqueOrThrow({
      where: { id: ids.origin }, include: { lines: true },
    });
    const lateReview = await addReview('late-credit', '150.00', '50.00');
    const credit = await applyApprovedCredit(lateReview.input, db as never);
    expect(credit.grossCreditMinor).toBe(10000);
    expect(await db.settlementApprovalLine.count({
      where: { financeLedgerEntryId: lateReview.refundLedger, settlementApproval: { status: 'APPROVED' } },
    })).toBe(0);
    const creditDraft = await createDraftApproval({ vendorId: ids.vendor });
    expect(creditDraft.lines).toHaveLength(0);
    const creditApproval = await approveSettlementApproval(creditDraft.id, ids.admin);
    settlementIds.push(creditApproval.id);
    await expect(preparePayoutBatch({ vendorId: ids.vendor }, ids.admin)).rejects.toThrow(
      'Refund after settlement approval requires adjustment before payout',
    );
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.financialCorrectionCreditPayoutLine.count({
      where: { settlementCreditLine: { creditId: credit.creditId } },
    })).toBe(0);
    expect(await db.settlementRefundAdjustment.count({ where: { refundFinanceLedgerEntryId: lateReview.refundLedger } })).toBe(0);
    expect(await db.settlementApproval.findUniqueOrThrow({
      where: { id: ids.origin }, include: { lines: true },
    })).toEqual(originBefore);
  });

  it('fails closed when the single lineage-matched approval cannot cover the whole deduction', async () => {
    await createDirectOriginForGuardTest();
    await db.settlementApproval.update({ where: { id: ids.origin }, data: { netPayableMinor: 6000 } });
    await db.settlementApprovalLine.update({ where: { id: ids.saleLine }, data: { payableImpactMinor: 11000 } });
    const state = await getState(ids.review, db as never);
    expect(state.eligible).toBe(false);
    expect(state.reasonCode).toBe('INSUFFICIENT_APPROVED_PAYABLE');
    await expect(applyDeduction(await inputFor(), db as never)).rejects.toMatchObject({ code: 'INSUFFICIENT_APPROVED_PAYABLE' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('does not pool another approved settlement without the correction SALE lineage', async () => {
    await createDirectOriginForGuardTest();
    await db.settlementApproval.update({ where: { id: ids.origin }, data: { netPayableMinor: 6000 } });
    await db.settlementApprovalLine.update({ where: { id: ids.saleLine }, data: { payableImpactMinor: 11000 } });
    const otherSale = `${runId}-other-sale`;
    extraSaleLedgerIds.push(otherSale);
    await db.financeLedgerEntry.create({ data: {
      id: otherSale, vendorAllocationId: ids.allocation, vendorId: ids.vendor, entryType: 'sale',
      amount: '50.00', settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
    } });
    const otherApproval = await db.settlementApproval.create({ data: {
      vendorId: ids.vendor, status: 'APPROVED', currency: 'TRY', grossSalesMinor: 5000,
      refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0, netPayableMinor: 5000,
      sourceSnapshotJson: {}, approvedAt: new Date(), approvedBy: ids.admin,
      lines: { create: [{ financeLedgerEntryId: otherSale, lineType: 'SALE', amountMinor: 5000,
        commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: 5000, sourceSnapshotJson: {} }] },
    } });
    settlementIds.push(otherApproval.id);
    await expect(applyDeduction(await inputFor(), db as never))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_APPROVED_PAYABLE' });
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('does not count a separately approved correction credit as coverage', async () => {
    await createDirectOriginForGuardTest();
    await db.settlementApproval.update({ where: { id: ids.origin }, data: { netPayableMinor: 6000 } });
    await db.settlementApprovalLine.update({ where: { id: ids.saleLine }, data: { payableImpactMinor: 11000 } });
    const creditReview = await addReview('credit', '150.00', '50.00');
    const credit = await applyApprovedCredit(creditReview.input, db as never);
    const creditApproval = await db.settlementApproval.create({ data: {
      vendorId: ids.vendor, status: 'APPROVED', currency: 'TRY', grossSalesMinor: 0,
      refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0,
      netPayableMinor: 10000, correctionCreditMinor: 10000, sourceSnapshotJson: {},
      approvedAt: new Date(), approvedBy: ids.admin,
      correctionCreditLines: { create: [{ creditId: credit.creditId, amountMinor: 10000, status: 'ACTIVE' }] },
    } });
    settlementIds.push(creditApproval.id);
    await expect(applyDeduction(await inputFor(), db as never))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_APPROVED_PAYABLE' });
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('prevents two distinct corrections from over-reserving one 250 TRY origin', async () => {
    await createDirectOriginForGuardTest();
    await db.financeLedgerEntry.update({ where: { id: ids.sale }, data: { amount: '300.00' } });
    await db.settlementApprovalLine.update({ where: { id: ids.saleLine }, data: {
      amountMinor: 30000, payableImpactMinor: 30000,
    } });
    await db.settlementApproval.update({ where: { id: ids.origin }, data: {
      grossSalesMinor: 30000, netPayableMinor: 25000,
    } });
    const second = await addReview('second', '50.00', '250.00');
    const first = await applyDeduction(await inputFor(), db as never);
    expect(first.coverageAmountMinor).toBe(10000);
    await expect(applyDeduction(second.input, db as never))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_APPROVED_PAYABLE' });
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { settlementApprovalId: ids.origin } })).toBe(1);
  });

  it('serializes competing distinct deductions against the same approval', async () => {
    await createDirectOriginForGuardTest();
    await db.financeLedgerEntry.update({ where: { id: ids.sale }, data: { amount: '300.00' } });
    await db.settlementApprovalLine.update({ where: { id: ids.saleLine }, data: {
      amountMinor: 30000, payableImpactMinor: 30000,
    } });
    await db.settlementApproval.update({ where: { id: ids.origin }, data: {
      grossSalesMinor: 30000, netPayableMinor: 25000,
    } });
    const second = await addReview('second', '50.00', '250.00');
    const results = await Promise.allSettled([
      applyDeduction(await inputFor(), db as never), applyDeduction(second.input, db as never),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const coverages = await db.financialCorrectionApprovedDeductionCoverage.findMany({
      where: { settlementApprovalId: ids.origin },
    });
    expect(coverages).toHaveLength(1);
    expect(coverages[0]?.amountMinor).toBeLessThanOrEqual(25000);
  });

  it('blocks cancellation of an origin approval with active coverage', async () => {
    await createDirectOriginForGuardTest();
    await applyDeduction(await inputFor(), db as never);
    await expect(cancelSettlementApproval(ids.origin, ids.admin)).rejects.toThrow('ORIGIN_SETTLEMENT_CANCELLATION_BLOCKED');
    expect((await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin } })).status).toBe('APPROVED');
  });

  it.each(['DRAFT', 'REVIEW', 'PAID', 'CANCELLED'] as const)('rejects %s payout history before Apply', async (status) => {
    await createDirectOriginForGuardTest();
    await db.payoutBatch.create({ data: { id: ids.historicalPayout, vendorId: ids.vendor, currency: 'TRY',
      status, paidAt: status === 'PAID' ? new Date('2026-09-01T12:00:00.000Z') : null } });
    await db.payoutBatchLine.create({ data: {
      payoutBatchId: ids.historicalPayout, financeLedgerEntryId: ids.sale,
      settlementApprovalLineId: ids.saleLine, amountSnapshot: '1050.00',
    } });
    await expect(applyDeduction(await inputFor(), db as never)).rejects.toMatchObject({ code: 'PAYOUT_HISTORY_EXISTS' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
  });

  it('rolls back authority, deduction and claim if coverage insertion fails', async () => {
    await createDirectOriginForGuardTest();
    await db.$executeRawUnsafe(`CREATE FUNCTION phase2e3b_reject_coverage_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'phase2e3b injected coverage failure'; END; $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER phase2e3b_reject_coverage_insert BEFORE INSERT ON "FinancialCorrectionApprovedDeductionCoverage"
      FOR EACH ROW EXECUTE FUNCTION phase2e3b_reject_coverage_insert()`);
    try {
      await expect(applyDeduction(await inputFor(), db as never)).rejects.toThrow('phase2e3b injected coverage failure');
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
      expect(await db.financialCorrectionDeduction.count({ where: { vendorId: ids.vendor } })).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2e3b_reject_coverage_insert ON "FinancialCorrectionApprovedDeductionCoverage"');
      await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2e3b_reject_coverage_insert()');
    }
  });

  it('blocks an accepted baseline claimed by another correction route', async () => {
    await createDirectOriginForGuardTest();
    await db.financialCorrectionBaselineClaim.create({ data: {
      acceptedEvidenceSnapshotId: ids.snapshot,
      consumerType: 'zero_net_acknowledgement', consumerId: `${runId}-other`,
    } });
    await expect(applyDeduction(await inputFor(), db as never))
      .rejects.toMatchObject({ code: 'BASELINE_ALREADY_CLAIMED' });
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('keeps payout review and Mark Paid tied to the covered deduction', async () => {
    await createServiceApprovedOrigin();
    await applyDeduction(await inputFor(), db as never);
    const draft = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(draft.id);
    expect(draft.lines!.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    const review = await markPayoutBatchReview(draft.id);
    expect(review.status).toBe('review');
    const paidAt = new Date().toISOString();
    const approvedOrigin = await db.settlementApproval.findUniqueOrThrow({ where: { id: ids.origin } });
    expect(new Date(paidAt).getTime()).toBeGreaterThanOrEqual(approvedOrigin.approvedAt!.getTime());
    const paid = await markPayoutBatchPaid(draft.id, { paidAt }, ids.admin);
    expect(paid.status).toBe('paid');
    expect(paid.netAmount).toBe('900.00');
    expect((await db.financialCorrectionApprovedDeductionPayoutLine.findFirstOrThrow({
      where: { payoutBatchId: draft.id },
    })).status).toBe('PAID');
    await expect(cancelPayoutBatch(draft.id)).rejects.toThrow('Paid payout batches cannot be cancelled.');
  });

  it('deduplicates retries and rejects a stale fingerprint', async () => {
    await createDirectOriginForGuardTest();
    const input = await inputFor();
    await expect(applyDeduction({ ...input, previewFingerprint: `financial-correction-preview-v1:${'0'.repeat(64)}` }, db as never))
      .rejects.toMatchObject({ code: 'PREVIEW_STALE' });
    const first = await applyDeduction(input, db as never);
    expect(await applyDeduction(input, db as never)).toEqual(first);
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(1);
    await expect(applyDeduction({ ...input, actorUserId: 'other-admin' }, db as never))
      .rejects.toMatchObject({ code: 'DEDUCTION_EFFECT_ALREADY_EXISTS' });
  });

  it.each([false, true])('rolls back payout writes with retry exhaustion=%s', async (exhausted) => {
    await createServiceApprovedOrigin();
    const input = await inputFor();
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e3b_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const originBefore = await db.settlementApproval.findUniqueOrThrow({
      where: { id: ids.origin }, include: { lines: true },
    });
    const { prisma } = await import('../backend/src/db/prisma.js');
    const transaction = prisma.$transaction.bind(prisma);
    const attemptedPayoutIds: string[] = [];
    const rolledBackCodes: string[] = [];
    const independentApply = new AsyncResource('test-independent-correction');
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(async (callback, options) => {
      if (typeof callback !== 'function') throw new Error('Expected interactive payout transaction');
      try {
        return await transaction(async (tx) => {
          const payout = await callback(tx);
          attemptedPayoutIds.push(payout.id);
          expect(payout.debtOffsetAmount).toBe('60.00');
          if (attemptedPayoutIds.length === 1 || exhausted) {
            // PostgreSQL aborts after the real payout callback has staged its writes.
            await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'test serialization abort'; END $$`;
          }
          return payout;
        }, options);
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
            error.code !== 'P2010' || error.meta?.driverAdapterError?.cause?.originalCode !== '40001') throw error;
        rolledBackCodes.push(error.meta.driverAdapterError.cause.originalCode);
        if (rolledBackCodes.length === 1) {
          // Commit Apply before the service starts its second transaction.
          await independentApply.runInAsyncScope(() => applyDeduction(input, db as never));
        }
        throw error;
      }
    });

    try {
      const preparation = preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
      if (exhausted) {
        await expect(preparation).rejects.toThrow(
          'Payout preparation stopped because financial state changed concurrently. Refresh payment preparation and try again.',
        );
      } else {
        const payout = await preparation;
        payoutIds.push(payout.id);
        expect(payout.vendorId).toBe(ids.vendor);
        expect(payout.correctionDeductionAmount).toBe('100.00');
        expect(payout.payableBeforeDebtOffset).toBe('900.00');
        expect(payout.netAmount).toBe('840.00');
      }
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }

    expect(rolledBackCodes).toEqual(exhausted ? ['40001', '40001'] : ['40001']);
    expect(attemptedPayoutIds).toHaveLength(2);
    expect(new Set(attemptedPayoutIds).size).toBe(2);
    const abortedIds = exhausted ? attemptedPayoutIds : attemptedPayoutIds.slice(0, 1);
    const abortedScope = { payoutBatchId: { in: abortedIds } };
    expect(await db.payoutBatch.count({ where: { id: { in: abortedIds } } })).toBe(0);
    expect(await db.payoutBatchLine.count({ where: abortedScope })).toBe(0);
    expect(await db.financialCorrectionApprovedDeductionPayoutLine.count({ where: abortedScope })).toBe(0);
    expect(await db.vendorBalanceEvent.count({ where: abortedScope })).toBe(0);
    expect(await db.payoutOffsetClaim.count({ where: abortedScope })).toBe(0);

    const committed = await db.payoutBatch.findMany({
      where: { vendorId: ids.vendor },
      include: { lines: true, approvedDeductionLines: true },
    });
    expect(committed).toHaveLength(exhausted ? 0 : 1);
    const offsets = await db.vendorBalanceEvent.findMany({
      where: { vendorId: ids.vendor, type: 'VENDOR_DEBT_OFFSET' },
    });
    expect(offsets).toHaveLength(exhausted ? 0 : 1);
    if (!exhausted) {
      const [batch] = committed;
      expect(batch.id).toBe(attemptedPayoutIds[1]);
      expect(batch.status).toBe('DRAFT');
      expect(batch.netAmount.toFixed(2)).toBe('840.00');
      expect(offsets[0]).toMatchObject({ payoutBatchId: batch.id, amountMinor: 6000 });
      expect(batch.lines.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
      expect(batch.lines.map((line) => line.settlementApprovalLineId).sort()).toEqual([ids.saleLine, ids.refundLine].sort());
      expect(batch.approvedDeductionLines).toHaveLength(1);
      expect(batch.approvedDeductionLines[0]?.amountMinor).toBe(10000);
    }
    expect(await db.financialCorrectionDeduction.count({ where: { vendorId: ids.vendor } })).toBe(1);
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({ where: { vendorId: ids.vendor } })).toBe(1);
    expect(await db.settlementApproval.findUniqueOrThrow({
      where: { id: ids.origin }, include: { lines: true },
    })).toEqual(originBefore);
  });

  it.each([1, 2, 3, 4, 5])('serializes Apply with payout preparation race %i', async () => {
    await createServiceApprovedOrigin();
    const results = await Promise.allSettled([
      applyDeduction(await inputFor(), db as never), preparePayoutBatch({ vendorId: ids.vendor }, ids.admin),
    ]);
    const applied = results[0].status === 'fulfilled' ? results[0].value : null;
    const payout = results[1].status === 'fulfilled' ? results[1].value : null;
    if (payout) payoutIds.push(payout.id);
    expect(payout).not.toBeNull();
    expect(payout?.lines?.map((line) => line.financeLedgerEntryId).sort()).toEqual([ids.sale, ids.refundLedger].sort());
    expect(payout?.payableBeforeDebtOffset).toBe(applied ? '900.00' : '1000.00');
    expect(payout?.correctionDeductionAmount).toBe(applied ? '100.00' : '0.00');
    await cancelPayoutBatch(payout!.id);
  });

  it('01B2B5 approved-settlement-deduction held writer then waiting Apply preserves existing authority', async()=>{
    await createServiceApprovedOrigin();
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const gate=holdBeforeCommit(prisma);const holder=preparePayoutBatch({vendorId:ids.vendor},ids.admin);let pending:PromiseSettledResult<any>[]=[];
    try{await gate.ready;const applying=Promise.allSettled([applyDeduction(input,traceApply(db) as never)]);await actualWait(db,gate.pid());gate.release();const held=await holder;payoutIds.push(held.id);const result=await applying;pending=result;
      await fresh('01B2B5 approved-settlement-deduction held-writer-result',ids.vendor);evidence('01B2B5 approved-settlement-deduction outcomes',{ids,held,apply:result.map(outcome)});
      // The held Payout writer precedes the competing Apply. Existing Vendor
      // version coordination rejects the stale Apply without inventing a
      // deduction in the already selected payment authority.
      expect(result[0].status).toBe('rejected');
      if (result[0].status === 'rejected') expect(result[0].reason).toMatchObject({
        code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001',kind:'TransactionWriteConflict'}}},
      });
      expect(held.payableBeforeDebtOffset).toBe('1000.00');
      expect(held.correctionDeductionAmount).toBe('0.00');
      expect(await db.financialCorrectionAuthority.count({where:{vendorId:ids.vendor}})).toBe(0);
      expect(await db.financialCorrectionDeduction.count({where:{vendorId:ids.vendor}})).toBe(0);
    }finally{gate.release();gate.restore();await Promise.allSettled([holder]);}
  });
  it('01B2B5 approved-settlement-deduction Apply committed first control',async()=>{
    await createServiceApprovedOrigin(); const input=await inputFor();const applied=await applyDeduction(input,db as never);const result=await Promise.allSettled([preparePayoutBatch({vendorId:ids.vendor},ids.admin)]);const held=result[0].status==='fulfilled'?result[0].value:null;if(held)payoutIds.push(held.id);
    await fresh('01B2B5 approved-settlement-deduction apply-first',ids.vendor);evidence('01B2B5 approved-settlement-deduction apply-first outcomes',{ids,applied,operation:result.map(outcome)});expect(held.payableBeforeDebtOffset).toBe('900.00');
  });
  it('01B2B5 approved-settlement-deduction writer committed first control',async()=>{
    await createServiceApprovedOrigin(); const input=await inputFor();const held=await preparePayoutBatch({vendorId:ids.vendor},ids.admin);payoutIds.push(held.id);const result=await Promise.allSettled([applyDeduction(input,db as never)]);
    await fresh('01B2B5 approved-settlement-deduction writer-first',ids.vendor);evidence('01B2B5 approved-settlement-deduction writer-first outcomes',{ids,held,apply:result.map(outcome)});expect(result[0].status).toBe('rejected');
  });

  it('01B3.2 approved-settlement-deduction existing writer fences stale Apply with exact rollback', async()=>{
    await createServiceApprovedOrigin();
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const before=await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}});
    const gate=holdBeforeCommit(prisma);const holder=preparePayoutBatch({vendorId:ids.vendor},ids.admin);let applying:any;
    try {
      await gate.ready;applying=Promise.allSettled([applyDeduction(input,traceApply(db) as never)]);
      await actualWait(db,gate.pid());gate.release();const held=await holder;payoutIds.push(held.id);
      const result=await applying;const state=await fresh('01B3.2 approved-settlement-deduction fenced rollback',ids.vendor);
      evidence('01B3.2 approved-settlement-deduction outcomes',{held,apply:result.map(outcome)});
      expect(result[0].status).toBe('rejected');
      expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      expect(await db.financialCorrectionAuthority.count({where:{reviewId:ids.review}})).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({where:{acceptedEvidenceSnapshotId:ids.snapshot}})).toBe(0);
      expect(held.payableBeforeDebtOffset).toBe('1000.00'); expect(held.correctionDeductionAmount).toBe('0.00');
      expect(state.vendorBalanceEvent.filter((row:any)=>row.sourceId===ids.review)).toHaveLength(0);
      expect(await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}})).toEqual(before);
    } finally {gate.release();gate.restore();await Promise.allSettled([holder]);if(applying)await applying;}
  });

  it('01B3.3 post-closure same-authority Deduction carries100 to subsequent50+60 without rewriting original1000',async()=>{
    targetOrigin=true;await createServiceApprovedOrigin();const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const before=await freshSettlementMonetary(ids.origin);const applied=await applyDeduction(await inputFor(),db as never);expect(applied.route).toBe('SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1');expect(applied.coverageId).toBeNull();
    expect(await db.financialCorrectionApprovedDeductionCoverage.count({where:{deductionId:applied.deductionId}})).toBe(0);
    await createEligibleTargetCapacity(db,{id:runId+'-next50',vendorId:ids.vendor,orderId:ids.order,amountMinor:5000});const first=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(first.netPayableMinor).toBe(0);await approveSettlementApproval(first.id,ids.admin);const x=await freshSettlementMonetary(first.id);expect(x.applications.filter(a=>a.sourceType==='CORRECTION_DEDUCTION')).toMatchObject([{amountMinor:5000,status:'FINALIZED'}]);
    await createEligibleTargetCapacity(db,{id:runId+'-next60',vendorId:ids.vendor,orderId:ids.order,amountMinor:6000});const second=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(second.netPayableMinor).toBe(1000);await approveSettlementApproval(second.id,ids.admin);const after=await freshSettlementMonetary(ids.origin);expect(after.header).toEqual(before.header);expect(after.applications.filter(a=>a.sourceType==='CORRECTION_DEDUCTION').reduce((n,a)=>n+a.amountMinor,0)).toBe(10000);
    const history=await wp4History(ids.vendor,'CORRECTION_DEDUCTION',applied.deductionId);expect(history).toMatchObject({outstandingMinor:'0',amounts:{originalMinor:'10000',targetFinalizedMinor:'10000',availableMinor:'0'}});expect(history.history.filter(e=>e.recordType==='TARGET_APPLICATION'&&e.status==='FINALIZED').map(e=>e.amountMinor)).toEqual(['5000','5000']);await createEligibleTargetCapacity(db,{id:runId+'-next-after-consumed',vendorId:ids.vendor,orderId:ids.order,amountMinor:5000});const third=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(third.netPayableMinor).toBe(5000);
  });

  it('01B3.4 older historical residual precedes target-origin Correction without contract category priority',async()=>{
    targetOrigin=true;await createServiceApprovedOrigin();const applied=await applyDeduction(await inputFor(),db as never);const before=await freshSettlementMonetary(ids.origin);const {addAcceptedRefundObligation}=await import('../tests/support/settlement-monetary-evidence.js');const old=await addAcceptedRefundObligation(db,{id:runId+'-history880',vendorId:ids.vendor,orderId:ids.order,netMinor:88000,kind:'adjustment',at:new Date('2026-01-01')});const api=await import('../backend/src/modules/finance/settlement-approval.service.js');await createEligibleTargetCapacity(db,{id:runId+'-mixed300',vendorId:ids.vendor,orderId:ids.order,amountMinor:30000});const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(0);await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);expect(x.applications.filter(a=>a.settlementApprovalId===d.id)).toMatchObject([{refundAdjustmentId:old.sourceId,amountMinor:30000,status:'FINALIZED'}]);expect(x.applications.some(a=>a.correctionDeductionId===applied.deductionId)).toBe(false);expect((await freshSettlementMonetary(ids.origin)).header).toEqual(before.header);
  });

});

async function wp4History(vendorId:string,type:'REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION',id:string){
 const {getFinancialSourceHistory}=await import('../backend/src/modules/finance/finance-read-model.service.js');
 const value=await getFinancialSourceHistory({audience:'VENDOR',vendorId},{type,id});
 expect(value).not.toBeNull();
 if(process.env.WP4_HISTORY_EVIDENCE){const {appendFileSync}=await import('node:fs');appendFileSync(process.env.WP4_HISTORY_EVIDENCE,JSON.stringify({type,id,value})+'\n');}
 return value as import('../backend/src/modules/finance/finance.types.js').FinancialSourceHistoryDetail;
}
