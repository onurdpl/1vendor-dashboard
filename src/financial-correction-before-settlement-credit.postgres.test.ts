import {appendFileSync} from 'node:fs';
import { freshSettlementMonetary } from '../tests/support/settlement-monetary-evidence.js';
import { evidence, outcome, fresh, holdBeforeCommit, traceApply, actualWait } from '../tests/support/financial-correction-lifecycle.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

describeWithPostgres('before-settlement financial correction credit with isolated PostgreSQL', () => {
  let sequence = 0;
  let runId: string;
  const fixtureIds = (prefix: string) => ({
    vendor: `${prefix}-vendor`, admin: `${prefix}-admin`, order: `${prefix}-order`,
    allocation: `${prefix}-allocation`, refundRecord: `${prefix}-refund-record`,
    sale: `${prefix}-sale`, refundLedger: `${prefix}-refund-ledger`, snapshot: `${prefix}-snapshot`,
    review: `${prefix}-review`, incoming: `${prefix}-incoming`, resolved: `${prefix}-resolved`,
    historicalSettlement: `${prefix}-historical-settlement`, historicalLine: `${prefix}-historical-line`,
    historicalPayout: `${prefix}-historical-payout`, historicalPayoutLine: `${prefix}-historical-payout-line`,
    futureAllocation: `${prefix}-future-allocation`, futureFulfillment: `${prefix}-future-fulfillment`,
    futureSale: `${prefix}-future-sale`,
  });
  let ids: ReturnType<typeof fixtureIds>;
  let sourceShopifyOrderId: string;
  let sourceShopifyRefundId: string;
  let db: PrismaClient;
  let normalizeRefundEvidence: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let previewTerminalFinancialCorrection: typeof import('../backend/src/modules/finance/financial-correction-preview.service.js')['previewTerminalFinancialCorrection'];
  let applyBeforeSettlementFinancialCorrectionCredit: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js')['applyBeforeSettlementFinancialCorrectionCredit'];
  let getBeforeSettlementFinancialCorrectionCreditState: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js')['getBeforeSettlementFinancialCorrectionCreditState'];
  let previewApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['previewApproval'];
  let createDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createDraftApproval'];
  let createAdminManualDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createAdminManualDraftApproval'];
  let approveSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['approveSettlementApproval'];
  let cancelSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['cancelSettlementApproval'];
  let preparePayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let cancelPayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['cancelPayoutBatch'];
  let recordVerifiedDeliveredObservation: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let evaluateSaleSettlementDelay: typeof import('../backend/src/modules/finance/settlement-delay-eligibility.service.js')['evaluateSaleSettlementDelay'];
  let preserveTargetFixture=false;
  const settlementIds: string[] = [];
  const payoutIds: string[] = [];

  function normalized(amount: string, total='150.00') {
    return normalizeRefundEvidence({
      sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: total, currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${runId}`, kind: 'REFUND', status: 'SUCCESS', amount: total, currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${runId}`, quantity: 2, subtotalAmount: amount, currency: 'TRY' }],
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.sale,
      supersededSaleLedgerIds: [],
    });
  }

  async function setHundredTryCreditFixture() {
    const accepted = normalized('150.00');
    const incoming = normalized('50.00');
    await db.refundRecord.update({ where: { id: ids.refundRecord }, data: { amount: '150.00' } });
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '20.00' } });
    await db.financeLedgerEntry.update({ where: { id: ids.refundLedger }, data: { amount: '150.00' } });
    await db.refundEvidenceSnapshot.update({ where: { id: ids.snapshot }, data: {
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      evidenceHash: accepted.evidenceHash,
    } });
    await db.refundTerminalConflictEvidence.update({ where: { id: ids.incoming }, data: {
      normalizedEvidenceJson: incoming.normalizedEvidenceJson, evidenceHash: incoming.evidenceHash,
    } });
    await db.refundTerminalEvidenceReview.update({ where: { id: ids.review }, data: {
      storedEvidenceHash: accepted.evidenceHash, incomingEvidenceHash: incoming.evidenceHash,
    } });
  }

  beforeEach(async () => {
    const target = new URL(testDatabaseUrl!);
    const package4Target = target.protocol === 'postgresql:' && target.hostname === '127.0.0.1' &&
      target.username === 'onur' && target.searchParams.get('schema') === 'public' &&
      process.env.FIN_AUTO_P4_TEST_DATABASE_ISOLATED === '1' &&
      (target.port === '5433' && target.pathname === '/fin_auto_p4_pg16_8f2ab319' ||
        target.port === '5432' && target.pathname === '/fin_auto_p4_pg18_143fa61d' ||
        target.port === '5433' && target.pathname === '/fin_auto_f03f04_pg16_8be49807045e528f' ||
        target.port === '5432' && target.pathname === '/fin_auto_f03f04_pg18_cec3364d531b5fae' ||
        target.port === '5433' && target.pathname === '/fin_auto_f06_pg16_7d31e84c1a64' ||
        target.port === '5432' && target.pathname === '/fin_auto_f06_pg18_4f88ae2b0c39');
    if (!package4Target && (process.env.PHASE2E1_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname.slice(1) !== 'phase2e1_validation')) {
      throw new Error('Phase 2E1 PostgreSQL test requires the explicitly isolated local phase2e1_validation database.');
    }
    runId = `phase2e1-${process.pid}-${Date.now()}-${++sequence}`;
    ids = fixtureIds(runId);
    sourceShopifyOrderId = `gid://shopify/Order/${runId}`;
    sourceShopifyRefundId = `gid://shopify/Refund/${runId}`;
    process.env.DATABASE_URL = testDatabaseUrl;
    ({ normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ previewTerminalFinancialCorrection } = await import('../backend/src/modules/finance/financial-correction-preview.service.js'));
    ({ applyBeforeSettlementFinancialCorrectionCredit, getBeforeSettlementFinancialCorrectionCreditState } = await import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js'));
    ({ previewApproval, createDraftApproval, createAdminManualDraftApproval, approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ preparePayoutBatch, cancelPayoutBatch } = await import('../backend/src/modules/finance/finance.service.js'));
    ({ recordVerifiedDeliveredObservation } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'));
    ({ evaluateSaleSettlementDelay } = await import('../backend/src/modules/finance/settlement-delay-eligibility.service.js'));
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl }) });
    await db.$connect();
    if (package4Target) {
      const [identity] = await db.$queryRaw<Array<{ databaseName: string; port: number; version: string;
        systemId: bigint; owner: string }>>`
        SELECT current_database() AS "databaseName", inet_server_port() AS "port",
          current_setting('server_version_num') AS "version",
          (SELECT system_identifier FROM pg_control_system()) AS "systemId",
          (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS "owner"`;
      const expectedSystemId = target.port === '5433' ? '7689856229225255193' : '7637676237569338936';
      const expectedMajor = target.port === '5433' ? 16 : 18;
      if (identity?.databaseName !== target.pathname.slice(1) || identity.port !== Number(target.port) ||
          Math.floor(Number(identity.version) / 10000) !== expectedMajor ||
          String(identity.systemId) !== expectedSystemId || identity.owner !== target.username) {
        throw new Error('Package 4 PostgreSQL target identity does not match the approved local cluster.');
      }
    }
    const accepted = normalized('120.00');
    const incoming = normalized('100.00');
    await db.user.create({ data: { id: ids.admin, email: `${runId}@example.test`, name: 'Phase 2E1 Admin', role: 'ADMIN', passwordHash: 'test-only' } });
    await db.vendor.create({ data: { id: ids.vendor, name: 'Phase 2E1 Vendor' } });
    await db.shopifyOrder.create({ data: { id: ids.order, sourceShopifyOrderId, sourceShopifyOrderNumber: `#${runId}` } });
    await db.vendorAllocation.create({ data: {
      id: ids.allocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
    } });
    await db.refundRecord.create({ data: {
      id: ids.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId, amount: '120.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.sale, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '200.00', commissionPercentSnapshot: '10.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.refundLedger, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'refund', amount: '120.00', commissionPercentSnapshot: '10.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    await db.refundEvidenceSnapshot.create({ data: {
      id: ids.snapshot, sourceShopifyRefundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, refundRecordId: ids.refundRecord,
      refundFinanceLedgerEntryId: ids.refundLedger, historicalEconomicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.sale, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: '150.00', currency: 'TRY',
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e1_postgres_test',
      capturedAt: new Date('2026-09-01T10:00:00.000Z'),
    } });
    await db.refundTerminalEvidenceReview.create({ data: {
      id: ids.review, sourceShopifyRefundId, sourceShopifyOrderId,
      vendorAllocationId: ids.allocation, terminalRefundFinanceLedgerEntryId: ids.refundLedger,
      refundRecordId: ids.refundRecord, economicVendorId: ids.vendor,
      storedEvidenceSnapshotId: ids.snapshot, dedupeKey: `${runId}-dedupe`,
      conflictCategory: 'financial_evidence_conflict', storedEvidenceHash: accepted.evidenceHash,
      incomingEvidenceHash: incoming.evidenceHash, conflictSummaryJson: {},
      status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED',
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
    if(preserveTargetFixture){preserveTargetFixture=false;await db.$disconnect();return;}
    if (!db) return;
    if (await db.settlementAutoApprovalAttempt.count({ where: { vendorId: ids.vendor } })) {
      // The durable approval attempt and its events retain their protected parents
      // until this dedicated disposable suite database is removed.
      await db.$disconnect();
      settlementIds.length = 0;
      payoutIds.length = 0;
      return;
    }
    const allOwnedSettlements = await db.settlementApproval.findMany({ where: { vendorId: ids.vendor }, select: { id: true } });
    for (const approval of allOwnedSettlements) {
      if (!settlementIds.includes(approval.id) && approval.id !== ids.historicalSettlement) settlementIds.push(approval.id);
    }
    if (payoutIds.length) {
      await db.financeEvent.deleteMany({ where: { referenceType: 'payout_batch', referenceId: { in: payoutIds } } });
      await db.vendorBalanceEvent.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatchLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionCreditPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatch.deleteMany({ where: { id: { in: payoutIds } } });
    }
    if (settlementIds.length) {
      await db.settlementApprovalLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.settlementApproval.deleteMany({ where: { id: { in: settlementIds } } });
    }
    await db.vendorBalanceEvent.deleteMany({ where: { vendorId: ids.vendor } });
    await db.financialCorrectionCredit.deleteMany({ where: { authority: { reviewId: ids.review } } });
    await db.financialCorrectionAuthority.deleteMany({ where: { reviewId: ids.review } });
    await db.financialCorrectionBaselineClaim.deleteMany({ where: { acceptedEvidenceSnapshotId: ids.snapshot } });
    await db.payoutBatchLine.deleteMany({ where: { id: ids.historicalPayoutLine } });
    await db.payoutBatch.deleteMany({ where: { id: ids.historicalPayout } });
    await db.settlementApprovalLine.deleteMany({ where: { id: ids.historicalLine } });
    await db.settlementApproval.deleteMany({ where: { id: ids.historicalSettlement } });
    await db.refundTerminalEvidenceReviewEvent.deleteMany({ where: { id: ids.resolved } });
    await db.refundTerminalConflictEvidence.deleteMany({ where: { id: ids.incoming } });
    await db.refundTerminalEvidenceReview.deleteMany({ where: { id: ids.review } });
    await db.refundEvidenceSnapshot.deleteMany({ where: { id: ids.snapshot } });
    await db.financeLedgerEntry.deleteMany({ where: { id: { in: [ids.sale, ids.refundLedger] } } });
    await db.financeLedgerEntry.deleteMany({ where: { id: ids.futureSale } });
    await db.fulfillment.deleteMany({ where: { id: ids.futureFulfillment } });
    await db.refundRecord.deleteMany({ where: { id: ids.refundRecord } });
    const futureObservation = await db.allocationDeliveredObservation.findUnique({
      where: { vendorAllocationId: ids.futureAllocation }, select: { id: true },
    });
    await db.vendorAllocation.deleteMany({ where: { id: ids.allocation } });
    // The observation and its parent execution/allocation cannot be deleted.
    // Per-test IDs isolate them until the owned local DB or CI service is disposed.
    if (!futureObservation) {
      await db.vendorAllocation.deleteMany({ where: { id: ids.futureAllocation } });
      await db.shopifyOrder.deleteMany({ where: { id: ids.order } });
      await db.vendor.deleteMany({ where: { id: ids.vendor } });
    }
    await db.user.deleteMany({ where: { id: ids.admin } });
    await db.$disconnect();
    settlementIds.length = 0;
    payoutIds.length = 0;
  });

  const inputFor = async () => {
    const preview = await previewTerminalFinancialCorrection(ids.review, db as never);
    return { reviewId: ids.review, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: 'Verified before-settlement credit' };
  };

  async function addEligibleFutureSale() {
    const executionId = `${ids.futureAllocation}-execution`;
    const sourceReference = `${ids.futureAllocation}-shipment`;
    await db.vendorAllocation.create({ data: {
      id: ids.futureAllocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId: ids.futureAllocation, vendorId: ids.vendor,
      provider: 'KARGONOMI', providerShipmentId: sourceReference,
      shipmentStatus: 'DELIVERED', requestSnapshot: {},
    } });
    const observation = await recordVerifiedDeliveredObservation({
      allocationId: ids.futureAllocation,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference },
    }, db as never);
    expect(observation).toMatchObject({
      vendorAllocationId: ids.futureAllocation, outboundMethod: 'KARGONOMI',
      outboundIntegrationProvider: null, shipmentExecutionId: executionId, sourceReference,
    });
    expect(observation.firstObservedDeliveredAt).toBeInstanceOf(Date);
    await db.fulfillment.create({ data: {
      id: ids.futureFulfillment, vendorAllocationId: ids.futureAllocation,
      fulfillmentStatus: 'Fulfilled', fulfilledAt: new Date('2026-08-01T00:00:00.000Z'),
      shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.futureSale, vendorAllocationId: ids.futureAllocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '300.00', settlementDelayDaysSnapshot: 0,
      settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
      commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '0.00',
    } });
    const sale = await db.financeLedgerEntry.findUniqueOrThrow({
      where: { id: ids.futureSale }, include: { vendorAllocation: { include: { deliveredObservation: true } } },
    });
    expect(sale.vendorId).toBe(ids.vendor);
    expect(sale.vendorAllocation?.assignedVendorId).toBe(ids.vendor);
    expect(sale.vendorAllocation?.outboundMethodSnapshot).toBe('KARGONOMI');
    expect(sale.vendorAllocation?.outboundIntegrationProviderSnapshot).toBeNull();
    expect(sale.vendorAllocation?.deliveredObservation?.id).toBe(observation.id);
    expect(sale.settlementDelayDaysSnapshot).toBe(0);
    const delay = evaluateSaleSettlementDelay(sale);
    expect(delay.eligible).toBe(true);
    expect(delay.deliveryDate).toEqual(observation.firstObservedDeliveredAt);
    expect(delay.eligibleAt).toEqual(observation.firstObservedDeliveredAt);
  }

  it('applies exactly one gross credit with no PAID provenance and does not alter accepted authority', async () => {
    const input = await inputFor();
    await expect(applyBeforeSettlementFinancialCorrectionCredit({ ...input,
      previewFingerprint: `financial-correction-preview-v1:${'0'.repeat(64)}` }, db as never))
      .rejects.toMatchObject({ code: 'PREVIEW_STALE' });
    const before = await Promise.all([
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } }),
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } }),
      db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } }),
      db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } }),
    ]);
    expect((await getBeforeSettlementFinancialCorrectionCreditState(ids.review, db as never)).eligible).toBe(true);
    const results = await Promise.allSettled([
      applyBeforeSettlementFinancialCorrectionCredit(input, db as never),
      applyBeforeSettlementFinancialCorrectionCredit(input, db as never),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const applied = await applyBeforeSettlementFinancialCorrectionCredit(input, db as never);
    expect(applied.grossCreditMinor).toBe(1760);
    expect(applied.route).toBe('BEFORE_SETTLEMENT_VENDOR_CREDIT');
    expect(applied.settlementApprovalId).toBeNull();
    expect(applied.payoutBatchId).toBeNull();
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review,
      applicationRoute: 'BEFORE_SETTLEMENT_VENDOR_CREDIT', historicalPayoutBatchId: null,
      historicalPayoutPaidAt: null } })).toBe(1);
    expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(1);
    expect(await db.financialCorrectionCredit.count({ where: { authorityId: applied.id } })).toBe(1);
    expect(await Promise.all([
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } }),
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } }),
      db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } }),
      db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } }),
    ])).toEqual(before);
  });

  it('never routes zero-net or vendor deduction through before-settlement credit', async () => {
    const accepted = normalized('120.00');
    for (const [lineAmount, direction] of [['120.00', 'NONE'], ['150.00', 'VENDOR_DEDUCTION']] as const) {
      const incoming = normalized(lineAmount);
      await db.refundTerminalConflictEvidence.update({ where: { id: ids.incoming }, data: {
        normalizedEvidenceJson: incoming.normalizedEvidenceJson, evidenceHash: incoming.evidenceHash,
      } });
      await db.refundTerminalEvidenceReview.update({ where: { id: ids.review }, data: {
        incomingEvidenceHash: incoming.evidenceHash,
      } });
      const preview = await previewTerminalFinancialCorrection(ids.review, db as never);
      expect(preview.economicDirection).toBe(direction);
      await expect(applyBeforeSettlementFinancialCorrectionCredit({
        reviewId: ids.review, previewFingerprint: preview.previewFingerprint,
        actorUserId: ids.admin, reason: 'Unsupported direction',
      }, db as never)).rejects.toMatchObject({ code: 'WRONG_CORRECTION_DIRECTION' });
    }
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(accepted.evidenceHash).toBe((await db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } })).evidenceHash);
  });

  it('fails closed for active settlements, payout membership and claimed baselines', async () => {
    const input = await inputFor();
    const approval = await db.settlementApproval.create({ data: {
      id: ids.historicalSettlement, vendorId: ids.vendor, status: 'DRAFT', currency: 'TRY',
      grossSalesMinor: 0, refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0,
      netPayableMinor: 0, sourceSnapshotJson: {},
    } });
    await db.settlementApprovalLine.create({ data: {
      id: ids.historicalLine, settlementApprovalId: approval.id, financeLedgerEntryId: ids.sale,
      lineType: 'SALE', amountMinor: 20000, commissionMinor: 2000,
      commissionVatMinor: 400, payableImpactMinor: 17600, sourceSnapshotJson: {},
    } });
    await expect(applyBeforeSettlementFinancialCorrectionCredit(input, db as never))
      .rejects.toMatchObject({ code: 'ACTIVE_SETTLEMENT_EXISTS' });
    await db.settlementApproval.update({ where: { id: approval.id }, data: { status: 'APPROVED' } });
    await expect(applyBeforeSettlementFinancialCorrectionCredit(input, db as never))
      .rejects.toMatchObject({ code: 'ACTIVE_SETTLEMENT_EXISTS' });
    await db.settlementApproval.update({ where: { id: approval.id }, data: { status: 'CANCELLED' } });
    expect((await getBeforeSettlementFinancialCorrectionCreditState(ids.review, db as never)).eligible).toBe(true);
    await db.payoutBatch.create({ data: {
      id: ids.historicalPayout, vendorId: ids.vendor, currency: 'TRY', status: 'DRAFT',
    } });
    await db.payoutBatchLine.create({ data: {
      id: ids.historicalPayoutLine, payoutBatchId: ids.historicalPayout,
      financeLedgerEntryId: ids.sale, settlementApprovalLineId: ids.historicalLine,
      amountSnapshot: '176.00',
    } });
    for (const status of ['DRAFT', 'REVIEW', 'PAID'] as const) {
      await db.payoutBatch.update({ where: { id: ids.historicalPayout }, data: {
        status, paidAt: status === 'PAID' ? new Date('2026-09-01T12:00:00.000Z') : null,
      } });
      await expect(applyBeforeSettlementFinancialCorrectionCredit(input, db as never))
        .rejects.toMatchObject({ code: 'PAYOUT_ALREADY_EXISTS' });
    }
    await db.payoutBatchLine.delete({ where: { id: ids.historicalPayoutLine } });
    await db.payoutBatch.delete({ where: { id: ids.historicalPayout } });
    await db.settlementApprovalLine.delete({ where: { id: ids.historicalLine } });
    await db.settlementApproval.delete({ where: { id: ids.historicalSettlement } });
    for (const consumerType of ['zero_net_acknowledgement', 'paid_vendor_debt', 'paid_vendor_credit']) {
      await db.financialCorrectionBaselineClaim.create({ data: {
        acceptedEvidenceSnapshotId: ids.snapshot, consumerType, consumerId: `${runId}-${consumerType}`,
      } });
      await expect(applyBeforeSettlementFinancialCorrectionCredit(input, db as never))
        .rejects.toMatchObject({ code: 'BASELINE_ALREADY_CLAIMED' });
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
      await db.financialCorrectionBaselineClaim.delete({ where: { acceptedEvidenceSnapshotId: ids.snapshot } });
    }
  });

  it('rolls back the claim and authority if gross credit creation fails', async () => {
    const input = await inputFor();
    await db.$executeRaw`ALTER TABLE "FinancialCorrectionCredit" ADD CONSTRAINT "Phase2E1RejectCreditTest" CHECK (false) NOT VALID`;
    try {
      await expect(applyBeforeSettlementFinancialCorrectionCredit(input, db as never)).rejects.toThrow();
      expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(0);
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
      expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(0);
    } finally {
      await db.$executeRaw`ALTER TABLE "FinancialCorrectionCredit" DROP CONSTRAINT "Phase2E1RejectCreditTest"`;
    }
  });

  it.each(['admin', 'system'] as const)(
    'settles a standalone gross credit through %s approval and offsets debt only at payout', async (actor) => {
    await setHundredTryCreditFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(), db as never);
    // The original sale/refund are no longer settlement candidates; the correction remains independent.
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { payoutStatus: 'PAID', settlementStatus: 'SETTLED' } });
    const preview = await previewApproval(ids.vendor);
    expect(preview.correctionCredits).toHaveLength(1);
    expect(preview.summary.correctionCreditMinor).toBe(10000);
    const draft = actor === 'system'
      ? await (await import('../backend/src/modules/finance/settlement-approval.service.js')).__settlementApprovalTesting.createHistoricalAdminDraft({ vendorId: ids.vendor })
      : await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.lines).toHaveLength(0);
    expect(draft.correctionCreditLines).toHaveLength(1);
    expect(draft.correctionCreditLines[0]?.creditId).toBe(applied.creditId);
    if (actor === 'system') {
      const { runAutomaticSettlementApprovalWorker } = await import(
        '../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
      expect(await runAutomaticSettlementApprovalWorker({ vendorId: ids.vendor })).toMatchObject({
        outcomes: [{ settlementApprovalId: draft.id, classification: 'VERIFIED_COMPLETED' }],
      });
    } else {
      await approveSettlementApproval(draft.id, ids.admin);
    }
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({
      status: 'APPROVED', approvedBy: actor === 'system' ? 'system:settlement_auto_approval' : ids.admin,
      correctionCreditMinor: 10000,
    });
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e1_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('40.00');
    expect(await db.financialCorrectionCredit.findUniqueOrThrow({ where: { id: applied.creditId } }))
      .toMatchObject({ amountMinor: 10000 });
    await cancelPayoutBatch(payout.id);
    await cancelSettlementApproval(draft.id, ids.admin);
    expect((await previewApproval(ids.vendor)).correctionCredits).toHaveLength(1);
  });

  it('F-03: competing canonical DRAFT creation cannot consume one correction credit twice', async () => {
    await setHundredTryCreditFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(), db as never);
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { payoutStatus: 'PAID', settlementStatus: 'SETTLED' } });
    const raced = await Promise.allSettled([
      createDraftApproval({ vendorId: ids.vendor }),
      createDraftApproval({ vendorId: ids.vendor }),
    ]);
    const successful = raced.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createDraftApproval>>> =>
      result.status === 'fulfilled');
    expect(successful).toHaveLength(1);
    const draft = successful[0]!.value;
    settlementIds.push(draft.id);
    expect(draft.correctionCreditLines).toEqual([
      expect.objectContaining({ creditId: applied.creditId, amountMinor: 10000 }),
    ]);
    expect(await db.financialCorrectionCreditSettlementLine.count({ where: {
      creditId: applied.creditId, status: 'ACTIVE',
    } })).toBe(1);
    expect(await db.settlementApproval.count({ where: { vendorId: ids.vendor, status: 'DRAFT' } })).toBe(1);
    await approveSettlementApproval(draft.id, ids.admin);
    expect((await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('APPROVED');
    expect(await db.financialCorrectionCreditSettlementLine.count({ where: {
      creditId: applied.creditId, status: 'ACTIVE',
    } })).toBe(1);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each([
    'grossSalesMinor', 'refundTotalMinor', 'commissionMinor', 'commissionVatMinor',
    'netPayableMinor', 'correctionCreditMinor', 'correctionDeductionMinor',
  ] as const)('rejects a one-minor-unit %s mismatch for a credit-only DRAFT', async (field) => {
    await setHundredTryCreditFixture();
    const credit = await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(), db as never);
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { payoutStatus: 'PAID', settlementStatus: 'SETTLED' } });
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.lines).toHaveLength(0);
    expect(draft.correctionCreditLines.map((line) => line.creditId)).toEqual([credit.creditId]);
    const before = await db.settlementApproval.findUniqueOrThrow({
      where: { id: draft.id }, include: { lines: true, correctionCreditLines: true },
    });
    await db.settlementApproval.update({ where: { id: draft.id }, data: { [field]: before[field] + 1 } });

    const error = field === 'correctionCreditMinor'
      ? 'Financial Correction Credit settlement amount is inconsistent.'
      : field === 'correctionDeductionMinor'
        ? 'Financial Correction deduction settlement amount is inconsistent.'
        : `Settlement approval monetary totals are inconsistent: ${field}.`;
    await expect(approveSettlementApproval(draft.id, ids.admin)).rejects.toThrow(error);
    const after = await db.settlementApproval.findUniqueOrThrow({
      where: { id: draft.id }, include: { lines: true, correctionCreditLines: true },
    });
    expect(after).toMatchObject({ status: 'DRAFT', approvedBy: null, approvedAt: null });
    expect(after[field]).toBe(before[field] + 1);
    expect(after.lines).toEqual(before.lines);
    expect(after.correctionCreditLines).toEqual(before.correctionCreditLines);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('does not silently omit a committed credit in draft/Apply race %i', async () => {
    await setHundredTryCreditFixture();
    const input = await inputFor();
    // An independent payable gives the draft a candidate before this correction exists.
    await addEligibleFutureSale();
    const preview = await previewApproval(ids.vendor);
    expect(preview.candidateScope).toBe('vendor_wide');
    expect(preview.lines.some((line) => line.financeLedgerEntryId === ids.futureSale && line.lineType === 'SALE')).toBe(true);
    expect(preview.lines.find((line) => line.financeLedgerEntryId === ids.futureSale)?.payableImpactMinor).toBe(30000);
    const raced = await Promise.allSettled([
      applyBeforeSettlementFinancialCorrectionCredit(input, db as never),
      createDraftApproval({ vendorId: ids.vendor }),
    ]);
    const applied = raced[0].status === 'fulfilled' ? raced[0].value : null;
    const draft = raced[1].status === 'fulfilled' ? raced[1].value : null;
    expect(applied || draft).toBeTruthy();
    if (draft) settlementIds.push(draft.id);
    if (applied && draft) {
      expect(draft.correctionCreditLines.some((line) => line.creditId === applied.creditId)).toBe(true);
    }
    if (draft) {
      expect(draft.vendorId).toBe(ids.vendor);
      expect(draft.lines.some((line) => line.financeLedgerEntryId === ids.futureSale && line.lineType === 'SALE')).toBe(true);
      expect(draft.lines.every((line) => [ids.sale, ids.refundLedger, ids.futureSale].includes(line.financeLedgerEntryId!))).toBe(true);
    }
    expect(await db.financialCorrectionCreditSettlementLine.count({
      where: { credit: { authority: { reviewId: ids.review } }, status: 'ACTIVE' },
    })).toBe(applied && draft ? 1 : 0);
    expect(await db.settlementApproval.count({ where: { vendorId: ids.vendor, status: 'DRAFT' } })).toBe(draft ? 1 : 0);
    expect(await db.financialCorrectionCredit.count({ where: { vendorId: ids.vendor } })).toBe(applied ? 1 : 0);
  });

  it('settles a future SALE and correction credit as separate sources before debt offset', async () => {
    await setHundredTryCreditFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(), db as never);
    // The original refund position is not a future settlement candidate in this scenario.
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { payoutStatus: 'PAID', settlementStatus: 'SETTLED' } });
    await addEligibleFutureSale();
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e1_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-mixed-debt`,
    } });
    const preview = await previewApproval(ids.vendor);
    expect(preview.candidateScope).toBe('vendor_wide');
    expect(preview.lines.map((line) => line.financeLedgerEntryId)).toEqual([ids.futureSale]);
    expect(preview.lines[0]?.lineType).toBe('SALE');
    expect(preview.lines[0]?.payableImpactMinor).toBe(30000);
    expect(preview.correctionCredits.map((credit) => credit.id)).toEqual([applied.creditId]);
    expect(preview.summary.netPayableMinor).toBe(40000);
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0]?.financeLedgerEntryId).toBe(ids.futureSale);
    expect(draft.lines[0]?.lineType).toBe('SALE');
    expect(draft.correctionCreditLines).toHaveLength(1);
    expect(draft.correctionCreditLines[0]?.creditId).toBe(applied.creditId);
    expect(draft.correctionCreditLines[0]?.amountMinor).toBe(10000);
    expect(draft.netPayableMinor).toBe(40000);
    await approveSettlementApproval(draft.id, ids.admin);
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.grossAmount).toBe('300.00');
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.payableBeforeDebtOffset).toBe('400.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('340.00');
    expect(payout.lines).toHaveLength(1);
    expect(payout.lines[0]?.financeLedgerEntryId).toBe(ids.futureSale);
    expect(payout.correctionCreditLines).toHaveLength(1);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor,
      type: 'VENDOR_DEBT_CREATED' } })).toBe(1);
  });
  it('01B3.2 before-settlement-credit existing writer fences stale Apply with exact rollback', async()=>{
    await setHundredTryCreditFixture();await addEligibleFutureSale();
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const before=await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}});
    const gate=holdBeforeCommit(prisma);const holder=createDraftApproval({vendorId:ids.vendor});let applying:any;
    try {
      await gate.ready;applying=Promise.allSettled([applyBeforeSettlementFinancialCorrectionCredit(input,traceApply(db) as never)]);
      await actualWait(db,gate.pid());gate.release();const held=await holder;settlementIds.push(held.id);
      const result=await applying;const state=await fresh('01B3.2 before-settlement-credit fenced rollback',ids.vendor);
      evidence('01B3.2 before-settlement-credit outcomes',{held,apply:result.map(outcome)});
      expect(result[0].status).toBe('rejected');
      expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      expect(await db.financialCorrectionAuthority.count({where:{reviewId:ids.review}})).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({where:{acceptedEvidenceSnapshotId:ids.snapshot}})).toBe(0);
      expect(held.netPayableMinor).toBe(15000); expect(held.correctionCreditMinor).toBe(0);
      expect(state.vendorBalanceEvent.filter((row:any)=>row.sourceId===ids.review)).toHaveLength(0);
      expect(await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}})).toEqual(before);
    } finally {gate.release();gate.restore();await Promise.allSettled([holder]);if(applying)await applying;}
  });

  it('01B3.2 before-credit Apply first includes exact 100 credit in later DRAFT',async()=>{
    await setHundredTryCreditFixture();await addEligibleFutureSale();const applied=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);
    const draft=await createDraftApproval({vendorId:ids.vendor});settlementIds.push(draft.id);
    expect(draft.netPayableMinor).toBe(25000);expect(draft.correctionCreditMinor).toBe(10000);
    expect(draft.correctionCreditLines.map(row=>row.creditId)).toEqual([applied.creditId]);
    await fresh('01B3.2 before-credit Apply first exact sources',ids.vendor);
  });
  it('01B3.2 before-credit DRAFT committed first rejects later Apply',async()=>{
    await setHundredTryCreditFixture();await addEligibleFutureSale();const input=await inputFor();const draft=await createDraftApproval({vendorId:ids.vendor});settlementIds.push(draft.id);
    await expect(applyBeforeSettlementFinancialCorrectionCredit(input,db as never)).rejects.toThrow();
    expect(await db.financialCorrectionAuthority.count({where:{reviewId:ids.review}})).toBe(0);
    expect(draft.netPayableMinor).toBe(15000);await fresh('01B3.2 before-credit DRAFT first',ids.vendor);
  });

  it('01B3.3 exact whole Credit-only authority finalizes independently of payment and carries after cutoff',async()=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();const applied=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);
    await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(10000);expect(d.lines).toHaveLength(0);expect(d.correctionCreditLines[0].creditId).toBe(applied.creditId);
    await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);expect(x.calculation[0].status).toBe('FINALIZED');expect(x.applications).toMatchObject([{sourceType:'CORRECTION_CREDIT',amountMinor:10000,signedEffectMinor:10000,status:'FINALIZED'}]);expect(x.sources.credits[0].amountMinor).toBe(10000);expect(x.header.approvedAt).not.toBeNull();
  });
  it('01B3.3 Credit excluded by explicit cutoff remains automatically available later without manual transfer',async()=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();const applied=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);await addEligibleFutureSale();
    const cutoff=new Date();const later=new Date(cutoff.getTime()+60000);await db.financialCorrectionAuthority.update({where:{id:applied.id},data:{appliedAt:later}});
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor,periodEnd:cutoff});expect(d.correctionCreditMinor).toBe(0);await approveSettlementApproval(d.id,ids.admin);const before=await freshSettlementMonetary(d.id);// The original SALE lacks delivery evidence. Its eligible refund is an
    // independent obligation, even while the later Credit is outside the cutoff.
    expect(before.applications).toHaveLength(1);
    expect(before.applications[0]).toMatchObject({sourceType:'DIRECT_REFUND',directRefundLedgerId:ids.refundLedger,
      amountMinor:15000,signedEffectMinor:-15000,status:'FINALIZED'});
    expect(d.netPayableMinor).toEqual(15000);
    expect(d.correctionCreditLines).toHaveLength(0);
    const second=await api.createSettlementMonetaryDraft({vendorId:ids.vendor,periodEnd:new Date(later.getTime()+60000)});expect(second.netPayableMinor).toBe(10000);expect(second.correctionCreditLines[0].creditId).toBe(applied.creditId);await approveSettlementApproval(second.id,ids.admin);await freshSettlementMonetary(second.id);
  });

  it('01B3.3 supplied2220 multi-source result keeps independent Credit200 RefundAdjustment880 and debt100 distinct',async()=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();
    // Existing accepted Correction fixture derives200 net credit from its frozen
    // components, not an inserted arbitrary correction effect.
    const accepted=normalized('250.00','250.00'),incoming=normalized('50.00','250.00');await db.financeLedgerEntry.update({where:{id:ids.refundLedger},data:{amount:'250.00'}});await db.refundRecord.update({where:{id:ids.refundRecord},data:{amount:'250.00'}});await db.refundEvidenceSnapshot.update({where:{id:ids.snapshot},data:{refundTotalAmount:'250.00',normalizedTransactionsJson:accepted.normalizedTransactionsJson,normalizedRefundLinesJson:accepted.normalizedRefundLinesJson,normalizedOwnershipJson:accepted.normalizedOwnershipJson,normalizedEvidenceJson:accepted.normalizedEvidenceJson,evidenceHash:accepted.evidenceHash}});await db.refundTerminalConflictEvidence.update({where:{id:ids.incoming},data:{refundTotalAmount:'250.00',normalizedEvidenceJson:incoming.normalizedEvidenceJson,evidenceHash:incoming.evidenceHash}});await db.refundTerminalEvidenceReview.update({where:{id:ids.review},data:{storedEvidenceHash:accepted.evidenceHash,incomingEvidenceHash:incoming.evidenceHash}});
    const credit=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);expect(credit.grossCreditMinor).toBe(20000);
    await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});await addEligibleFutureSale();await db.financeLedgerEntry.update({where:{id:ids.futureSale},data:{amount:'3000.00'}});
    const {addAcceptedRefundObligation}=await import('../tests/support/settlement-monetary-evidence.js');const ra=await addAcceptedRefundObligation(db,{id:runId+'-ra',vendorId:ids.vendor,orderId:ids.order,netMinor:88000,kind:'adjustment',at:new Date('2026-01-02')});const debt=await addAcceptedRefundObligation(db,{id:runId+'-debt',vendorId:ids.vendor,orderId:ids.order,netMinor:10000,kind:'debt',at:new Date('2026-01-01')});
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(222000);await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);expect(x.applications.map(a=>[a.sourceType,a.amountMinor])).toEqual(expect.arrayContaining([['CORRECTION_CREDIT',20000],['REFUND_ADJUSTMENT',88000],['VENDOR_DEBT',10000]]));expect(x.applications.find(a=>a.refundAdjustmentId===ra.sourceId)).toBeTruthy();expect(x.applications.find(a=>a.debtEventId===debt.sourceId)).toBeTruthy();
    // 01B3.5: consume the exact approved mixed-source result without consuming
    // its finalized sources again. Same legitimate Correction producer above.
    const payments=await import('../backend/src/modules/finance/settlement-payment.service.js');const prepared=await payments.prepareSettlementPayment({settlementId:d.id,vendorId:ids.vendor,actorId:ids.admin});expect(prepared.kind).toBe('PAYOUT');if(prepared.kind!=='PAYOUT')throw new Error('positive2220 required');
    const {getFinancePosition}=await import('../backend/src/modules/finance/finance-read-model.service.js');
    const position=await getFinancePosition({audience:'VENDOR',vendorId:ids.vendor});
    expect(position.settlements.find(s=>s.settlementId===d.id)).toMatchObject({headerNetMinor:'222000',preparedMinor:'222000',approvedUnpaid:true});
    expect(position.sources.find(s=>s.reference.type==='CORRECTION_CREDIT'&&s.reference.id===credit.creditId)).toMatchObject({originalMinor:'20000',targetFinalizedMinor:'20000',availableMinor:'0'});
    expect(position.sources.find(s=>s.reference.id===ra.sourceId)).toMatchObject({originalMinor:'88000',targetFinalizedMinor:'88000',availableMinor:'0'});
    expect(position.sources.find(s=>s.reference.id===debt.sourceId)).toMatchObject({originalMinor:'10000',targetFinalizedMinor:'10000',availableMinor:'0'});
    const banking=await import('../backend/src/modules/vendors/vendor-billing-profile.service.js');await banking.upsertVendorBillingProfile(ids.vendor,{legalCompanyName:'Synthetic Vendor',taxNumber:'synthetic',taxOffice:'Synthetic',billingAddress:'Synthetic',iban:'AT611904300234573201',bankBeneficiaryName:'Synthetic declared beneficiary'},{actor:{userId:ids.admin}});
    await payments.reviewSettlementPayment(prepared.batch.id,ids.admin);await payments.markSettlementPaymentPaid({payoutBatchId:prepared.batch.id,actorId:ids.admin,eftAmountMinor:222000,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:runId+'-synthetic-bank-reference'});
    const completed=await freshSettlementMonetary(d.id);expect(completed.applications).toEqual(x.applications);expect(completed.header).toEqual(x.header);expect((await db.payoutBatch.findUniqueOrThrow({where:{id:prepared.batch.id}})).netAmount.toString()).toBe('2220');expect((await db.settlementPaymentAllocation.findUniqueOrThrow({where:{payoutBatchId:prepared.batch.id}}))).toMatchObject({status:'COMPLETED',approvedAmountMinor:222000,paymentAmountMinor:222000});

    const paidPosition=await getFinancePosition({audience:'VENDOR',vendorId:ids.vendor});
    expect(paidPosition.settlements.find(s=>s.settlementId===d.id)?.approvedUnpaid).toBe(false);
    expect(paidPosition.payments.find(p=>p.payoutId===prepared.batch.id)).toMatchObject({kind:'RECORDED_PAYMENT',amountMinor:'222000'});

  });

  it('01B3.5 historical Credit-only approval participates in oldest eligible debt priority',async()=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});
    const old=await createDraftApproval({vendorId:ids.vendor});expect(old.netPayableMinor).toBe(10000);expect(old.lines).toHaveLength(0);await approveSettlementApproval(old.id,ids.admin);
    const {addAcceptedRefundObligation,createEligibleTargetCapacity}=await import('../tests/support/settlement-monetary-evidence.js');await addAcceptedRefundObligation(db,{id:runId+'-priority-debt',vendorId:ids.vendor,orderId:ids.order,netMinor:5000,kind:'debt',at:new Date('2026-01-02')});await createEligibleTargetCapacity(db,{id:runId+'-priority-sale',vendorId:ids.vendor,orderId:ids.order,amountMinor:30000});const later=await createDraftApproval({vendorId:ids.vendor});await approveSettlementApproval(later.id,ids.admin);
    const payments=await import('../backend/src/modules/finance/settlement-payment.service.js');await expect(payments.prepareSettlementPayment({vendorId:ids.vendor,settlementId:later.id,actorId:ids.admin})).rejects.toThrow('OLDER_ELIGIBLE');const a=await payments.prepareSettlementPayment({vendorId:ids.vendor,settlementId:old.id,actorId:ids.admin});expect(a.kind).toBe('PAYOUT');if(a.kind!=='PAYOUT')throw new Error('positive credit payment');expect(Number(a.batch.netAmount)).toBe(50);const b=await payments.prepareSettlementPayment({vendorId:ids.vendor,settlementId:later.id,actorId:ids.admin});expect(b.kind).toBe('PAYOUT');if(b.kind!=='PAYOUT')throw new Error('positive later payment');expect(Number(b.batch.netAmount)).toBe(300);await freshSettlementMonetary(old.id);
  });

  it.each(['DRAFT','APPROVED'] as const)('01B3.4 whole historical Credit %s excludes target duplicate and releases only its own ownership',async state=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();const credit=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);await addEligibleFutureSale();const old=await createDraftApproval({vendorId:ids.vendor});expect(old.correctionCreditLines.map(l=>l.creditId)).toEqual([credit.creditId]);if(state==='APPROVED')await approveSettlementApproval(old.id,ids.admin);
    const {createEligibleTargetCapacity}=await import('../tests/support/settlement-monetary-evidence.js');await createEligibleTargetCapacity(db,{id:runId+'-compat-credit88',vendorId:ids.vendor,orderId:ids.order,amountMinor:8800});const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(8800);expect(d.correctionCreditLines).toHaveLength(0);await approveSettlementApproval(d.id,ids.admin);const before=await freshSettlementMonetary(d.id);expect(before.applications).toHaveLength(0);expect(await db.financialCorrectionCreditSettlementLine.count({where:{creditId:credit.creditId,status:'ACTIVE'}})).toBe(1);const history=await wp4History(ids.vendor,'CORRECTION_CREDIT',credit.creditId);expect(history.amounts).toMatchObject({originalMinor:'10000',availableMinor:'0',[state==='DRAFT'?'legacySettlementProvisionalMinor':'legacySettlementFinalizedMinor']:'10000'});expect(history.outstandingMinor).toBe(state==='DRAFT'?'10000':'0');
    if(state==='DRAFT'){await api.cancelSettlementApproval(old.id,ids.admin);const next=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(next.correctionCreditLines.map(l=>l.creditId)).toEqual([credit.creditId]);expect(next.correctionCreditMinor).toBe(10000);await approveSettlementApproval(next.id,ids.admin);const after=await freshSettlementMonetary(next.id);expect(after.applications.filter(a=>a.sourceType==='CORRECTION_CREDIT')).toMatchObject([{correctionCreditId:credit.creditId,amountMinor:10000,status:'FINALIZED'}]);expect((await freshSettlementMonetary(d.id)).header).toEqual(before.header);const releasedHistory=await wp4History(ids.vendor,'CORRECTION_CREDIT',credit.creditId);expect(releasedHistory.amounts).toMatchObject({legacyReleasedMinor:'10000',targetFinalizedMinor:'10000',availableMinor:'0'});expect(releasedHistory.outstandingMinor).toBe('0');}
  });
  it('WP3B Stage4 approved 8020 Order projection reconciles exact 10000 SALE, Credit200, Refund880 and Debt100',async()=>{
    preserveTargetFixture=true;await setHundredTryCreditFixture();
    // Existing accepted Correction fixture derives200 net credit from its frozen
    // components, not an inserted arbitrary correction effect.
    const accepted=normalized('250.00','250.00'),incoming=normalized('50.00','250.00');await db.financeLedgerEntry.update({where:{id:ids.refundLedger},data:{amount:'250.00'}});await db.refundRecord.update({where:{id:ids.refundRecord},data:{amount:'250.00'}});await db.refundEvidenceSnapshot.update({where:{id:ids.snapshot},data:{refundTotalAmount:'250.00',normalizedTransactionsJson:accepted.normalizedTransactionsJson,normalizedRefundLinesJson:accepted.normalizedRefundLinesJson,normalizedOwnershipJson:accepted.normalizedOwnershipJson,normalizedEvidenceJson:accepted.normalizedEvidenceJson,evidenceHash:accepted.evidenceHash}});await db.refundTerminalConflictEvidence.update({where:{id:ids.incoming},data:{refundTotalAmount:'250.00',normalizedEvidenceJson:incoming.normalizedEvidenceJson,evidenceHash:incoming.evidenceHash}});await db.refundTerminalEvidenceReview.update({where:{id:ids.review},data:{storedEvidenceHash:accepted.evidenceHash,incomingEvidenceHash:incoming.evidenceHash}});
    const credit=await applyBeforeSettlementFinancialCorrectionCredit(await inputFor(),db as never);expect(credit.grossCreditMinor).toBe(20000);
    await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});await addEligibleFutureSale();await db.financeLedgerEntry.update({where:{id:ids.futureSale},data:{amount:'10000.00',commissionPercentSnapshot:'10.00',commissionVatPercentSnapshot:'20.00'}});
    const {addAcceptedRefundObligation}=await import('../tests/support/settlement-monetary-evidence.js');const ra=await addAcceptedRefundObligation(db,{id:runId+'-ra',vendorId:ids.vendor,orderId:ids.order,netMinor:88000,kind:'adjustment',at:new Date('2026-01-02')});const debt=await addAcceptedRefundObligation(db,{id:runId+'-debt',vendorId:ids.vendor,orderId:ids.order,netMinor:10000,kind:'debt',at:new Date('2026-01-01')});
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(802000);await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);expect(x.applications.map(a=>[a.sourceType,a.amountMinor])).toEqual(expect.arrayContaining([['CORRECTION_CREDIT',20000],['REFUND_ADJUSTMENT',88000],['VENDOR_DEBT',10000]]));expect(x.applications.find(a=>a.refundAdjustmentId===ra.sourceId)).toBeTruthy();expect(x.applications.find(a=>a.debtEventId===debt.sourceId)).toBeTruthy();
    const {getSettlementOrderDetail}=await import('../backend/src/modules/finance/finance-read-model.service.js');const detail=await getSettlementOrderDetail({audience:'VENDOR',vendorId:ids.vendor},d.id);expect(detail?.totals).toMatchObject({salesMinor:'1000000',commissionMinor:'100000',commissionVatMinor:'20000',netMinor:'802000',baseNetMinor:'900000'});expect(detail?.orders).toMatchObject([{salesMinor:'1000000',commissionMinor:'100000',commissionVatMinor:'20000',netSaleEntitlementMinor:'880000',quantity:{verification:'UNKNOWN',total:null}}]);expect(detail?.applications.filter(a=>a.type==='CORRECTION_CREDIT')).toMatchObject([{amountMinor:'20000',signedEffectMinor:'20000',includedInBase:true}]);expect(detail?.applications).toHaveLength(3);if(process.env.SETTLEMENT_MONETARY_EVIDENCE)appendFileSync(process.env.SETTLEMENT_MONETARY_EVIDENCE,JSON.stringify({label:'WP3B actual 8020 projection',detail})+'\n');
    const history=await wp4History(ids.vendor,'CORRECTION_CREDIT',credit.creditId);expect(history).toMatchObject({outstandingMinor:'0',amounts:{originalMinor:'20000',targetFinalizedMinor:'20000',availableMinor:'0'}});expect(history.history.filter(e=>e.recordType==='TARGET_APPLICATION')).toHaveLength(1);expect(history.history.find(e=>e.recordType==='CREDIT_SETTLEMENT_OWNERSHIP')?.corroborating).toBe(true);
  });

});

async function wp4History(vendorId:string,type:'REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION',id:string){
 const {getFinancialSourceHistory}=await import('../backend/src/modules/finance/finance-read-model.service.js');
 const value=await getFinancialSourceHistory({audience:'VENDOR',vendorId},{type,id});
 expect(value).not.toBeNull();
 if(process.env.WP4_HISTORY_EVIDENCE){const {appendFileSync}=await import('node:fs');appendFileSync(process.env.WP4_HISTORY_EVIDENCE,JSON.stringify({type,id,value})+'\n');}
 return value as import('../backend/src/modules/finance/finance.types.js').FinancialSourceHistoryDetail;
}
