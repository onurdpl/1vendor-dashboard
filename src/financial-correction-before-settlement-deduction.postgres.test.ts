import { freshSettlementMonetary, createEligibleTargetCapacity } from '../tests/support/settlement-monetary-evidence.js';
import { evidence, outcome, fresh, holdBeforeCommit, traceApply, actualWait } from '../tests/support/financial-correction-lifecycle.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

describeWithPostgres('before-settlement financial correction deduction with isolated PostgreSQL', () => {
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
    originalFulfillment: `${prefix}-original-fulfillment`,
    creditAllocation: `${prefix}-credit-allocation`, creditRefundRecord: `${prefix}-credit-refund-record`,
    creditSale: `${prefix}-credit-sale`, creditRefundLedger: `${prefix}-credit-refund-ledger`,
    creditSnapshot: `${prefix}-credit-snapshot`, creditReview: `${prefix}-credit-review`,
    creditIncoming: `${prefix}-credit-incoming`, creditResolved: `${prefix}-credit-resolved`,
    creditFulfillment: `${prefix}-credit-fulfillment`,
  });
  let ids: ReturnType<typeof fixtureIds>;
  let sourceShopifyOrderId: string;
  let sourceShopifyRefundId: string;
  let db: PrismaClient;
  let normalizeRefundEvidence: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let previewTerminalFinancialCorrection: typeof import('../backend/src/modules/finance/financial-correction-preview.service.js')['previewTerminalFinancialCorrection'];
  let applyBeforeSettlementFinancialCorrectionDeduction: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js')['applyBeforeSettlementFinancialCorrectionDeduction'];
  let getBeforeSettlementFinancialCorrectionDeductionState: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js')['getBeforeSettlementFinancialCorrectionDeductionState'];
  let applyBeforeSettlementFinancialCorrectionCredit: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js')['applyBeforeSettlementFinancialCorrectionCredit'];
  let previewApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['previewApproval'];
  let createDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createDraftApproval'];
  let createAdminManualDraftApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['createAdminManualDraftApproval'];
  let approveSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['approveSettlementApproval'];
  let cancelSettlementApproval: typeof import('../backend/src/modules/finance/settlement-approval.service.js')['cancelSettlementApproval'];
  let preparePayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let cancelPayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['cancelPayoutBatch'];
  let markPayoutBatchReview: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchReview'];
  let markPayoutBatchPaid: typeof import('../backend/src/modules/finance/finance.service.js')['markPayoutBatchPaid'];
  let recordVerifiedDeliveredObservation: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let evaluateSaleSettlementDelay: typeof import('../backend/src/modules/finance/settlement-delay-eligibility.service.js')['evaluateSaleSettlementDelay'];
  let preserveTargetFixture=false;
  const settlementIds: string[] = [];
  const payoutIds: string[] = [];

  function normalized(amount: string, refundTotalAmount = '150.00') {
    return normalizeRefundEvidence({
      sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount, currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${runId}`, kind: 'REFUND', status: 'SUCCESS', amount: refundTotalAmount, currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${runId}`, quantity: 2, subtotalAmount: amount, currency: 'TRY' }],
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.sale,
      supersededSaleLedgerIds: [],
    });
  }

  async function setHundredTryDeductionFixture() {
    const accepted = normalized('50.00');
    const incoming = normalized('150.00');
    await db.refundRecord.update({ where: { id: ids.refundRecord }, data: { amount: '50.00' } });
    await db.financeLedgerEntry.updateMany({ where: { id: { in: [ids.sale, ids.refundLedger] } },
      data: { commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '20.00' } });
    await db.financeLedgerEntry.update({ where: { id: ids.refundLedger }, data: { amount: '50.00' } });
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

  async function setTwoHundredTryDeductionFixture() {
    await setHundredTryDeductionFixture();
    const accepted = normalized('50.00', '250.00');
    const incoming = normalized('250.00', '250.00');
    await db.financeLedgerEntry.update({ where: { id: ids.sale }, data: { amount: '300.00' } });
    await db.refundEvidenceSnapshot.update({ where: { id: ids.snapshot }, data: {
      refundTotalAmount: '250.00', normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson, evidenceHash: accepted.evidenceHash,
    } });
    await db.refundTerminalConflictEvidence.update({ where: { id: ids.incoming }, data: {
      refundTotalAmount: '250.00', normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash,
    } });
    await db.refundTerminalEvidenceReview.update({ where: { id: ids.review }, data: {
      storedEvidenceHash: accepted.evidenceHash, incomingEvidenceHash: incoming.evidenceHash,
    } });
  }

  async function setOneHundredFiftyTryDeductionFixture() {
    await setHundredTryDeductionFixture();
    const accepted = normalized('50.00', '200.00');
    const incoming = normalized('200.00', '200.00');
    await db.refundEvidenceSnapshot.update({ where: { id: ids.snapshot }, data: {
      refundTotalAmount: '200.00', normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson, evidenceHash: accepted.evidenceHash,
    } });
    await db.refundTerminalConflictEvidence.update({ where: { id: ids.incoming }, data: {
      refundTotalAmount: '200.00', normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash,
    } });
    await db.refundTerminalEvidenceReview.update({ where: { id: ids.review }, data: {
      storedEvidenceHash: accepted.evidenceHash, incomingEvidenceHash: incoming.evidenceHash,
    } });
  }

  async function recordTestKargonomiDelivery(allocationId: string) {
    const executionId = `${allocationId}-execution`;
    const sourceReference = `${allocationId}-shipment`;
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId, vendorId: ids.vendor, provider: 'KARGONOMI',
      providerShipmentId: sourceReference, shipmentStatus: 'DELIVERED', requestSnapshot: {},
    } });
    const observation = await recordVerifiedDeliveredObservation({
      allocationId, source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference },
    }, db as never);
    expect(observation).toMatchObject({
      vendorAllocationId: allocationId, outboundMethod: 'KARGONOMI',
      outboundIntegrationProvider: null, shipmentExecutionId: executionId, sourceReference,
    });
    expect(observation.firstObservedDeliveredAt).toBeInstanceOf(Date);
  }

  async function expectEligibleSale(saleId: string) {
    const sale = await db.financeLedgerEntry.findUniqueOrThrow({
      where: { id: saleId }, include: { vendorAllocation: { include: { deliveredObservation: true } } },
    });
    expect(sale.vendorAllocation?.assignedVendorId).toBe(ids.vendor);
    expect(sale.vendorAllocation?.outboundMethodSnapshot).toBe('KARGONOMI');
    expect(sale.vendorAllocation?.outboundIntegrationProviderSnapshot).toBeNull();
    expect(sale.settlementDelayDaysSnapshot).toBe(0);
    expect(evaluateSaleSettlementDelay(sale).eligible).toBe(true);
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
    if (!package4Target && (process.env.PHASE2E2_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname.slice(1) !== 'phase2e2_validation')) {
      throw new Error('Phase 2E2 PostgreSQL test requires the explicitly isolated local phase2e2_validation database.');
    }
    runId = `phase2e2-${process.pid}-${Date.now()}-${++sequence}`;
    ids = fixtureIds(runId);
    sourceShopifyOrderId = `gid://shopify/Order/${runId}`;
    sourceShopifyRefundId = `gid://shopify/Refund/${runId}`;
    process.env.DATABASE_URL = testDatabaseUrl;
    ({ normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ previewTerminalFinancialCorrection } = await import('../backend/src/modules/finance/financial-correction-preview.service.js'));
    ({ applyBeforeSettlementFinancialCorrectionDeduction, getBeforeSettlementFinancialCorrectionDeductionState } = await import('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js'));
    ({ applyBeforeSettlementFinancialCorrectionCredit } = await import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js'));
    ({ previewApproval, createDraftApproval, createAdminManualDraftApproval, approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js'));
    ({ preparePayoutBatch, cancelPayoutBatch, markPayoutBatchReview, markPayoutBatchPaid } = await import('../backend/src/modules/finance/finance.service.js'));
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
    const incoming = normalized('150.00');
    await db.user.create({ data: { id: ids.admin, email: `${runId}@example.test`, name: 'Phase 2E2 Admin', role: 'ADMIN', passwordHash: 'test-only' } });
    await db.vendor.create({ data: { id: ids.vendor, name: 'Phase 2E2 Vendor' } });
    await db.shopifyOrder.create({ data: { id: ids.order, sourceShopifyOrderId, sourceShopifyOrderNumber: `#${runId}` } });
    await db.vendorAllocation.create({ data: {
      id: ids.allocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await recordTestKargonomiDelivery(ids.allocation);
    await db.fulfillment.create({ data: {
      id: ids.originalFulfillment, vendorAllocationId: ids.allocation,
      fulfillmentStatus: 'Fulfilled', fulfilledAt: new Date('2026-08-01T00:00:00.000Z'),
      shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.refundRecord.create({ data: {
      id: ids.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId, amount: '120.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.sale, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '200.00', settlementDelayDaysSnapshot: 0, commissionPercentSnapshot: '10.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    await expectEligibleSale(ids.sale);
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
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e2_postgres_test',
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
    // These records are immutable and are disposed with the dedicated database.
    if (await db.$queryRaw<Array<{id:string}>>`SELECT s."id" FROM "SettlementApproval" s JOIN "SettlementMonetaryCalculation" c ON c."settlementApprovalId"=s."id" WHERE s."vendorId"=${ids.vendor}`.then(rows=>rows.length)) {
      await db.$disconnect();
      return;
    }
    if (await db.settlementAutoApprovalAttempt.count({ where: { vendorId: ids.vendor } })) {
      // The durable approval attempt and its events retain their protected parents
      // until this dedicated disposable suite database is removed.
      await db.$disconnect();
      settlementIds.length = 0;
      payoutIds.length = 0;
      return;
    }
    // A failed assertion must not leave an untracked draft in this isolated fixture.
    const allOwnedSettlements = await db.settlementApproval.findMany({ where: { vendorId: ids.vendor }, select: { id: true } });
    for (const approval of allOwnedSettlements) {
      if (!settlementIds.includes(approval.id) && approval.id !== ids.historicalSettlement) settlementIds.push(approval.id);
    }
    if (payoutIds.length) {
      await db.financeEvent.deleteMany({ where: { referenceType: 'payout_batch', referenceId: { in: payoutIds } } });
      await db.vendorBalanceEvent.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatchLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionDeductionPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.financialCorrectionCreditPayoutLine.deleteMany({ where: { payoutBatchId: { in: payoutIds } } });
      await db.payoutBatch.deleteMany({ where: { id: { in: payoutIds } } });
    }
    if (settlementIds.length) {
      await db.settlementApprovalLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.financialCorrectionDeductionSettlementLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { settlementApprovalId: { in: settlementIds } } });
      await db.settlementApproval.deleteMany({ where: { id: { in: settlementIds } } });
    }
    await db.vendorBalanceEvent.deleteMany({ where: { vendorId: ids.vendor } });
    await db.financialCorrectionDeduction.deleteMany({ where: { authority: { reviewId: ids.review } } });
    await db.financialCorrectionCreditSettlementLine.deleteMany({ where: { credit: { authority: { reviewId: ids.creditReview } } } });
    await db.financialCorrectionCredit.deleteMany({ where: { authority: { reviewId: ids.creditReview } } });
    await db.financialCorrectionAuthority.deleteMany({ where: { reviewId: ids.review } });
    await db.financialCorrectionAuthority.deleteMany({ where: { reviewId: ids.creditReview } });
    await db.financialCorrectionBaselineClaim.deleteMany({ where: { acceptedEvidenceSnapshotId: ids.snapshot } });
    await db.financialCorrectionBaselineClaim.deleteMany({ where: { acceptedEvidenceSnapshotId: ids.creditSnapshot } });
    await db.payoutBatchLine.deleteMany({ where: { id: ids.historicalPayoutLine } });
    await db.payoutBatch.deleteMany({ where: { id: ids.historicalPayout } });
    await db.settlementApprovalLine.deleteMany({ where: { id: ids.historicalLine } });
    await db.settlementApproval.deleteMany({ where: { id: ids.historicalSettlement } });
    await db.refundTerminalEvidenceReviewEvent.deleteMany({ where: { id: ids.resolved } });
    await db.refundTerminalEvidenceReviewEvent.deleteMany({ where: { id: ids.creditResolved } });
    await db.refundTerminalConflictEvidence.deleteMany({ where: { id: ids.incoming } });
    await db.refundTerminalConflictEvidence.deleteMany({ where: { id: ids.creditIncoming } });
    await db.refundTerminalEvidenceReview.deleteMany({ where: { id: ids.review } });
    await db.refundTerminalEvidenceReview.deleteMany({ where: { id: ids.creditReview } });
    await db.refundEvidenceSnapshot.deleteMany({ where: { id: ids.snapshot } });
    await db.refundEvidenceSnapshot.deleteMany({ where: { id: ids.creditSnapshot } });
    await db.financeLedgerEntry.deleteMany({ where: { id: { in: [ids.sale, ids.refundLedger] } } });
    await db.financeLedgerEntry.deleteMany({ where: { id: { in: [ids.creditSale, ids.creditRefundLedger] } } });
    await db.financeLedgerEntry.deleteMany({ where: { id: ids.futureSale } });
    await db.fulfillment.deleteMany({ where: { id: ids.futureFulfillment } });
    await db.refundRecord.deleteMany({ where: { id: ids.refundRecord } });
    await db.refundRecord.deleteMany({ where: { id: ids.creditRefundRecord } });
    await db.fulfillment.deleteMany({ where: { id: ids.originalFulfillment } });
    await db.fulfillment.deleteMany({ where: { id: ids.creditFulfillment } });
    // Delivered observations and their source executions are immutable/restricted.
    // Per-test identities keep them isolated until CI's disposable server or the
    // explicitly owned local suite database is discarded.
    await db.user.deleteMany({ where: { id: ids.admin } });
    await db.$disconnect();
    settlementIds.length = 0;
    payoutIds.length = 0;
  });

  const inputFor = async () => {
    const preview = await previewTerminalFinancialCorrection(ids.review, db as never);
    return { reviewId: ids.review, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: 'Verified before-settlement deduction' };
  };

  async function addPayableSale(amount: string) {
    await db.vendorAllocation.create({ data: {
      id: ids.futureAllocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await recordTestKargonomiDelivery(ids.futureAllocation);
    await db.fulfillment.create({ data: {
      id: ids.futureFulfillment, vendorAllocationId: ids.futureAllocation,
      fulfillmentStatus: 'Fulfilled', fulfilledAt: new Date('2026-08-01T00:00:00.000Z'),
      shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.futureSale, vendorAllocationId: ids.futureAllocation, vendorId: ids.vendor,
      entryType: 'sale', amount, settlementDelayDaysSnapshot: 0,
      settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
      commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '0.00',
    } });
    await expectEligibleSale(ids.futureSale);
  }

  async function addIndependentHundredTryCredit() {
    const refundId = `gid://shopify/Refund/${runId}-credit`;
    const evidence = (lineAmount: string) => normalizeRefundEvidence({
      sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.creditAllocation, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: '150.00', currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${runId}-credit`,
        kind: 'REFUND', status: 'SUCCESS', amount: '150.00', currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${runId}-credit`,
        quantity: 2, subtotalAmount: lineAmount, currency: 'TRY' }],
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.creditSale,
      supersededSaleLedgerIds: [],
    });
    const accepted = evidence('150.00');
    const incoming = evidence('50.00');
    await db.vendorAllocation.create({ data: {
      id: ids.creditAllocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await recordTestKargonomiDelivery(ids.creditAllocation);
    await db.fulfillment.create({ data: {
      id: ids.creditFulfillment, vendorAllocationId: ids.creditAllocation,
      fulfillmentStatus: 'Fulfilled', fulfilledAt: new Date('2026-08-01T00:00:00.000Z'),
      shipmentUpdatedAt: new Date('2026-08-01T00:00:00.000Z'),
    } });
    await db.refundRecord.create({ data: {
      id: ids.creditRefundRecord, vendorAllocationId: ids.creditAllocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId: refundId,
      amount: '150.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.creditSale, vendorAllocationId: ids.creditAllocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '200.00', settlementDelayDaysSnapshot: 0,
      commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '20.00',
      settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    await expectEligibleSale(ids.creditSale);
    await db.financeLedgerEntry.create({ data: {
      id: ids.creditRefundLedger, vendorAllocationId: ids.creditAllocation, vendorId: ids.vendor,
      entryType: 'refund', amount: '150.00', commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'PENDING', payoutStatus: 'PENDING',
    } });
    await db.refundEvidenceSnapshot.create({ data: {
      id: ids.creditSnapshot, sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.creditAllocation, refundRecordId: ids.creditRefundRecord,
      refundFinanceLedgerEntryId: ids.creditRefundLedger, historicalEconomicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.creditSale, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: '150.00', currency: 'TRY',
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2e2_postgres_test',
      capturedAt: new Date('2026-09-01T10:00:00.000Z'),
    } });
    await db.refundTerminalEvidenceReview.create({ data: {
      id: ids.creditReview, sourceShopifyRefundId: refundId, sourceShopifyOrderId,
      vendorAllocationId: ids.creditAllocation, terminalRefundFinanceLedgerEntryId: ids.creditRefundLedger,
      refundRecordId: ids.creditRefundRecord, economicVendorId: ids.vendor,
      storedEvidenceSnapshotId: ids.creditSnapshot, dedupeKey: `${runId}-credit-dedupe`,
      conflictCategory: 'financial_evidence_conflict', storedEvidenceHash: accepted.evidenceHash,
      incomingEvidenceHash: incoming.evidenceHash, conflictSummaryJson: {},
      status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED',
    } });
    await db.refundTerminalConflictEvidence.create({ data: {
      id: ids.creditIncoming, reviewId: ids.creditReview, sourceShopifyRefundId: refundId,
      sourceShopifyOrderId, vendorAllocationId: ids.creditAllocation, economicVendorId: ids.vendor,
      historicalSaleFinanceLedgerEntryId: ids.creditSale, supersededSaleLedgerIdsJson: [],
      refundTotalAmount: '150.00', currency: 'TRY', normalizedEvidenceJson: incoming.normalizedEvidenceJson,
      evidenceHash: incoming.evidenceHash, hashAlgorithm: incoming.hashAlgorithm,
      evidenceVersion: incoming.evidenceVersion, normalizationVersion: incoming.normalizationVersion,
    } });
    await db.refundTerminalEvidenceReviewEvent.create({ data: {
      id: ids.creditResolved, reviewId: ids.creditReview, eventType: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED', actorUserId: ids.admin,
    } });
    const preview = await previewTerminalFinancialCorrection(ids.creditReview, db as never);
    return applyBeforeSettlementFinancialCorrectionCredit({
      reviewId: ids.creditReview, previewFingerprint: preview.previewFingerprint,
      actorUserId: ids.admin, reason: 'Independent before-settlement credit',
    }, db as never);
  }

  it('applies one exact gross payable reduction and no vendor debt under concurrent retries', async () => {
    await setHundredTryDeductionFixture();
    const input = await inputFor();
    const before = await Promise.all([
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } }),
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } }),
      db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } }),
      db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } }),
    ]);
    expect((await getBeforeSettlementFinancialCorrectionDeductionState(ids.review, db as never)).eligible).toBe(true);
    await expect(applyBeforeSettlementFinancialCorrectionDeduction({ ...input,
      previewFingerprint: `financial-correction-preview-v1:${'0'.repeat(64)}` }, db as never))
      .rejects.toMatchObject({ code: 'PREVIEW_STALE' });
    const raced = await Promise.allSettled([
      applyBeforeSettlementFinancialCorrectionDeduction(input, db as never),
      applyBeforeSettlementFinancialCorrectionDeduction(input, db as never),
    ]);
    expect(raced.some((result) => result.status === 'fulfilled')).toBe(true);
    const applied = await applyBeforeSettlementFinancialCorrectionDeduction(input, db as never);
    expect(applied.grossDeductionMinor).toBe(10000);
    expect(applied.direction).toBe('VENDOR_DEDUCTION');
    expect(applied.route).toBe('BEFORE_SETTLEMENT_VENDOR_DEDUCTION');
    expect(applied.settlementApprovalId).toBeNull();
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(1);
    expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(1);
    expect(await db.financialCorrectionDeduction.count({ where: { authorityId: applied.id } })).toBe(1);
    const originalObservation = await db.allocationDeliveredObservation.findUniqueOrThrow({ where: { vendorAllocationId: ids.allocation } });
    await expect(db.allocationDeliveredObservation.update({
      where: { vendorAllocationId: ids.allocation }, data: { sourceReference: `${runId}-changed` },
    })).rejects.toThrow();
    expect(await db.allocationDeliveredObservation.findUniqueOrThrow({ where: { vendorAllocationId: ids.allocation } }))
      .toEqual(originalObservation);
    await expect(db.financialCorrectionDeduction.create({ data: {
      authorityId: applied.id, vendorId: ids.vendor, amountMinor: 10000, currency: 'TRY',
    } })).rejects.toMatchObject({ code: 'P2002' });
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await Promise.all([
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.sale } }),
      db.financeLedgerEntry.findUniqueOrThrow({ where: { id: ids.refundLedger } }),
      db.refundEvidenceSnapshot.findUniqueOrThrow({ where: { id: ids.snapshot } }),
      db.refundTerminalConflictEvidence.findUniqueOrThrow({ where: { id: ids.incoming } }),
    ])).toEqual(before);
  });

  it('fails closed for active settlement and any payout membership', async () => {
    await setHundredTryDeductionFixture();
    const input = await inputFor();
    await db.settlementApproval.create({ data: {
      id: ids.historicalSettlement, vendorId: ids.vendor, status: 'DRAFT', currency: 'TRY',
      grossSalesMinor: 0, refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0,
      netPayableMinor: 0, sourceSnapshotJson: {},
    } });
    await db.settlementApprovalLine.create({ data: {
      id: ids.historicalLine, settlementApprovalId: ids.historicalSettlement, financeLedgerEntryId: ids.sale,
      lineType: 'SALE', amountMinor: 20000, commissionMinor: 0, commissionVatMinor: 0,
      payableImpactMinor: 20000, sourceSnapshotJson: {},
    } });
    await expect(applyBeforeSettlementFinancialCorrectionDeduction(input, db as never))
      .rejects.toMatchObject({ code: 'ACTIVE_SETTLEMENT_EXISTS' });
    await db.settlementApproval.update({ where: { id: ids.historicalSettlement }, data: { status: 'CANCELLED' } });
    expect((await getBeforeSettlementFinancialCorrectionDeductionState(ids.review, db as never)).eligible).toBe(true);
    await db.payoutBatch.create({ data: { id: ids.historicalPayout, vendorId: ids.vendor, status: 'DRAFT', currency: 'TRY' } });
    await db.payoutBatchLine.create({ data: {
      id: ids.historicalPayoutLine, payoutBatchId: ids.historicalPayout,
      financeLedgerEntryId: ids.sale, settlementApprovalLineId: ids.historicalLine, amountSnapshot: '200.00',
    } });
    await expect(applyBeforeSettlementFinancialCorrectionDeduction(input, db as never))
      .rejects.toMatchObject({ code: 'PAYOUT_ALREADY_EXISTS' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
  });

  it('rolls back the baseline claim and authority if deduction-source creation fails', async () => {
    await setHundredTryDeductionFixture();
    const input = await inputFor();
    await db.$executeRaw`ALTER TABLE "FinancialCorrectionDeduction" ADD CONSTRAINT "Phase2E2RejectDeductionTest" CHECK (false) NOT VALID`;
    try {
      await expect(applyBeforeSettlementFinancialCorrectionDeduction(input, db as never)).rejects.toThrow();
      expect(await db.financialCorrectionBaselineClaim.count({ where: { acceptedEvidenceSnapshotId: ids.snapshot } })).toBe(0);
      expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
      expect(await db.financialCorrectionDeduction.count({ where: { vendorId: ids.vendor } })).toBe(0);
    } finally {
      await db.$executeRaw`ALTER TABLE "FinancialCorrectionDeduction" DROP CONSTRAINT "Phase2E2RejectDeductionTest"`;
    }
  });

  it('reduces settlement entitlement before existing vendor-debt offset and restores source after cancellation', async () => {
    await setHundredTryDeductionFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    await addPayableSale('850.00');
    const preview = await previewApproval(ids.vendor);
    expect(new Set(preview.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.futureSale]));
    expect(preview.summary.grossSalesMinor).toBe(105000);
    expect(preview.summary.refundTotalMinor).toBe(5000);
    expect(preview.summary.correctionDeductionMinor).toBe(10000);
    expect(preview.correctionDeductions[0]?.id).toBe(applied.deductionId);
    expect(preview.summary.netPayableMinor).toBe(90000);
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.netPayableMinor).toBe(90000);
    expect(draft.correctionDeductionLines[0]?.deductionId).toBe(applied.deductionId);
    const competingApprovalId = `${runId}-competing-approval`;
    await db.settlementApproval.create({ data: {
      id: competingApprovalId, vendorId: ids.vendor, status: 'DRAFT', currency: 'TRY',
      grossSalesMinor: 0, refundTotalMinor: 0, commissionMinor: 0, commissionVatMinor: 0,
      netPayableMinor: 0, sourceSnapshotJson: {},
    } });
    settlementIds.push(competingApprovalId);
    await expect(db.financialCorrectionDeductionSettlementLine.create({ data: {
      deductionId: applied.deductionId, settlementApprovalId: competingApprovalId, amountMinor: 10000,
    } })).rejects.toMatchObject({ code: 'P2002' });
    await db.settlementApproval.delete({ where: { id: competingApprovalId } });
    await approveSettlementApproval(draft.id, ids.admin);
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e2_test_existing_debt', sourceId: runId, idempotencyKey: `${runId}-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.grossAmount).toBe('1050.00');
    expect(payout.refundAmount).toBe('50.00');
    expect(payout.correctionDeductionAmount).toBe('100.00');
    expect(payout.payableBeforeDebtOffset).toBe('900.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('840.00');
    expect(payout.correctionDeductionLines).toHaveLength(1);
    const competingPayoutId = `${runId}-competing-payout`;
    await db.payoutBatch.create({ data: { id: competingPayoutId, vendorId: ids.vendor, currency: 'TRY', status: 'DRAFT' } });
    payoutIds.push(competingPayoutId);
    await expect(db.financialCorrectionDeductionPayoutLine.create({ data: {
      settlementDeductionLineId: draft.correctionDeductionLines[0]!.id,
      payoutBatchId: competingPayoutId, amountMinor: 10000,
    } })).rejects.toMatchObject({ code: 'P2002' });
    await db.payoutBatch.delete({ where: { id: competingPayoutId } });
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED' } })).toBe(1);
    await cancelPayoutBatch(payout.id);
    await cancelSettlementApproval(draft.id, ids.admin);
    expect((await previewApproval(ids.vendor)).correctionDeductions).toHaveLength(1);
    const redraft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(redraft.id);
    expect(redraft.correctionDeductionLines).toHaveLength(1);
    expect(redraft.correctionDeductionLines[0]?.deductionId).toBe(applied.deductionId);
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: { deductionId: applied.deductionId, status: 'ACTIVE' } })).toBe(1);
  });

  it.each([
    'grossSalesMinor', 'refundTotalMinor', 'commissionMinor', 'commissionVatMinor',
    'netPayableMinor', 'correctionCreditMinor', 'correctionDeductionMinor',
  ] as const)('rejects a one-minor-unit %s mismatch with a correction deduction', async (field) => {
    await setHundredTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    await addPayableSale('850.00');
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.correctionDeductionLines.map((line) => line.deductionId)).toEqual([deduction.deductionId]);
    expect(new Set(draft.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.futureSale]));
    const before = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionDeductionLines: true } });
    await db.settlementApproval.update({ where: { id: draft.id }, data: { [field]: before[field] + 1 } });

    const error = field === 'correctionCreditMinor'
      ? 'Financial Correction Credit settlement amount is inconsistent.'
      : field === 'netPayableMinor' || field === 'correctionDeductionMinor'
        ? 'Financial Correction deduction settlement amount is inconsistent.'
        : `Settlement approval monetary totals are inconsistent: ${field}.`;
    await expect(approveSettlementApproval(draft.id, ids.admin)).rejects.toThrow(error);
    const after = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionDeductionLines: true } });
    expect(after).toMatchObject({ status: 'DRAFT', approvedBy: null, approvedAt: null });
    expect(after[field]).toBe(before[field] + 1);
    expect(after.lines).toEqual(before.lines);
    expect(after.correctionDeductionLines).toEqual(before.correctionDeductionLines);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each(['admin', 'system'] as const)('approves a valid correction-backed zero-net settlement via %s', async (actor) => {
    await setOneHundredFiftyTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    expect(deduction.grossDeductionMinor).toBe(15000);
    const draft = actor === 'system'
      ? await (await import('../backend/src/modules/finance/settlement-approval.service.js')).__settlementApprovalTesting.createHistoricalAdminDraft({ vendorId: ids.vendor })
      : await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.netPayableMinor).toBe(0);
    expect(new Set(draft.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger]));
    expect(draft.correctionDeductionLines.map((line) => line.deductionId)).toEqual([deduction.deductionId]);
    if (actor === 'system') {
      const { runAutomaticSettlementApprovalWorker } = await import(
        '../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
      expect(await runAutomaticSettlementApprovalWorker({ vendorId: ids.vendor })).toMatchObject({
        outcomes: [{ settlementApprovalId: draft.id, classification: 'VERIFIED_COMPLETED' }],
      });
    } else {
      expect((await approveSettlementApproval(draft.id, ids.admin)).status).toBe('approved');
    }
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({
      approvedBy: actor === 'system' ? 'system:settlement_auto_approval' : ids.admin,
      netPayableMinor: 0, correctionDeductionMinor: 15000,
    });
  });

  it('F-03: competing canonical DRAFT creation cannot consume one correction deduction twice', async () => {
    await setOneHundredFiftyTryDeductionFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    const raced = await Promise.allSettled([
      createDraftApproval({ vendorId: ids.vendor }),
      createDraftApproval({ vendorId: ids.vendor }),
    ]);
    const successful = raced.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createDraftApproval>>> =>
      result.status === 'fulfilled');
    expect(successful).toHaveLength(1);
    const draft = successful[0]!.value;
    settlementIds.push(draft.id);
    expect(draft.correctionDeductionLines).toEqual([
      expect.objectContaining({ deductionId: applied.deductionId, amountMinor: 15000 }),
    ]);
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: {
      deductionId: applied.deductionId, status: 'ACTIVE',
    } })).toBe(1);
    await approveSettlementApproval(draft.id, ids.admin);
    expect((await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('APPROVED');
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: {
      deductionId: applied.deductionId, status: 'ACTIVE',
    } })).toBe(1);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each([
    'grossSalesMinor', 'refundTotalMinor', 'commissionMinor', 'commissionVatMinor',
    'netPayableMinor', 'correctionCreditMinor', 'correctionDeductionMinor',
  ] as const)('rejects a one-minor-unit %s mismatch for correction-backed zero net', async (field) => {
    await setOneHundredFiftyTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    const before = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionDeductionLines: true } });
    expect(before.netPayableMinor).toBe(0);
    expect(before.correctionDeductionLines.map((line) => line.deductionId)).toEqual([deduction.deductionId]);
    await db.settlementApproval.update({ where: { id: draft.id }, data: { [field]: before[field] + 1 } });
    await expect(approveSettlementApproval(draft.id, ids.admin)).rejects.toThrow();
    const after = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionDeductionLines: true } });
    expect(after).toMatchObject({ status: 'DRAFT', approvedBy: null, approvedAt: null });
    expect(after[field]).toBe(before[field] + 1);
    expect(after.lines).toEqual(before.lines);
    expect(after.correctionDeductionLines).toEqual(before.correctionDeductionLines);
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: {
      settlementApprovalId: draft.id, status: 'ACTIVE', deductionId: deduction.deductionId,
    } })).toBe(1);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each(['admin', 'system'] as const)(
    'approves a valid mixed SALE/REFUND/credit/deduction settlement via %s', async (actor) => {
    await setTwoHundredTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    const credit = await addIndependentHundredTryCredit();
    await addPayableSale('700.00');
    const draft = actor === 'system'
      ? await (await import('../backend/src/modules/finance/settlement-approval.service.js')).__settlementApprovalTesting.createHistoricalAdminDraft({ vendorId: ids.vendor })
      : await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(new Set(draft.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.creditSale, ids.creditRefundLedger, ids.futureSale]));
    expect(draft.correctionCreditLines.map((line) => line.creditId)).toEqual([credit.creditId]);
    expect(draft.correctionDeductionLines.map((line) => line.deductionId)).toEqual([deduction.deductionId]);
    expect(draft.netPayableMinor).toBe(90000);
    if (actor === 'system') {
      const { runAutomaticSettlementApprovalWorker } = await import(
        '../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
      expect(await runAutomaticSettlementApprovalWorker({ vendorId: ids.vendor })).toMatchObject({
        outcomes: [{ settlementApprovalId: draft.id, classification: 'VERIFIED_COMPLETED' }],
      });
    } else {
      expect((await approveSettlementApproval(draft.id, ids.admin)).status).toBe('approved');
    }
    expect(await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({
      approvedBy: actor === 'system' ? 'system:settlement_auto_approval' : ids.admin,
      netPayableMinor: 90000, correctionCreditMinor: 10000, correctionDeductionMinor: 20000,
    });
  });

  it.each([
    'grossSalesMinor', 'refundTotalMinor', 'commissionMinor', 'commissionVatMinor',
    'netPayableMinor', 'correctionCreditMinor', 'correctionDeductionMinor',
  ] as const)('rejects a one-minor-unit %s mismatch for mixed correction sources', async (field) => {
    await setTwoHundredTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    const credit = await addIndependentHundredTryCredit();
    await addPayableSale('700.00');
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    const before = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionCreditLines: true, correctionDeductionLines: true } });
    expect(before.correctionCreditLines.map((line) => line.creditId)).toEqual([credit.creditId]);
    expect(before.correctionDeductionLines.map((line) => line.deductionId)).toEqual([deduction.deductionId]);
    await db.settlementApproval.update({ where: { id: draft.id }, data: { [field]: before[field] + 1 } });
    await expect(approveSettlementApproval(draft.id, ids.admin)).rejects.toThrow();
    const after = await db.settlementApproval.findUniqueOrThrow({ where: { id: draft.id },
      include: { lines: true, correctionCreditLines: true, correctionDeductionLines: true } });
    expect(after).toMatchObject({ status: 'DRAFT', approvedBy: null, approvedAt: null });
    expect(after[field]).toBe(before[field] + 1);
    expect([...after.lines].sort((a, b) => a.id.localeCompare(b.id)))
      .toEqual([...before.lines].sort((a, b) => a.id.localeCompare(b.id)));
    expect(after.correctionCreditLines).toEqual(before.correctionCreditLines);
    expect(after.correctionDeductionLines).toEqual(before.correctionDeductionLines);
    expect(await db.financialCorrectionCreditSettlementLine.count({ where: {
      settlementApprovalId: draft.id, status: 'ACTIVE', creditId: credit.creditId,
    } })).toBe(1);
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: {
      settlementApprovalId: draft.id, status: 'ACTIVE', deductionId: deduction.deductionId,
    } })).toBe(1);
    expect(await db.payoutBatch.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('fails closed when payable cannot absorb the whole deduction', async () => {
    await setHundredTryDeductionFixture();
    await db.financeLedgerEntry.update({ where: { id: ids.sale }, data: { amount: '110.00' } });
    await expectEligibleSale(ids.sale);
    const ordinaryPreview = await previewApproval(ids.vendor);
    expect(ordinaryPreview.lines.map((line) => line.financeLedgerEntryId))
      .toEqual(expect.arrayContaining([ids.sale, ids.refundLedger]));
    expect(ordinaryPreview.summary.netPayableMinor).toBe(6000);
    await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    await expect(createDraftApproval({ vendorId: ids.vendor })).rejects.toThrow('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
    expect(await db.settlementApproval.count({ where: { vendorId: ids.vendor } })).toBe(0);
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: { deduction: { vendorId: ids.vendor } } })).toBe(0);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('keeps independent credit, deduction, and debt-offset sources gross and separately traceable', async () => {
    await setTwoHundredTryDeductionFixture();
    const deduction = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    const credit = await addIndependentHundredTryCredit();
    expect(credit.grossCreditMinor).toBe(10000);
    expect(deduction.grossDeductionMinor).toBe(20000);
    await addPayableSale('700.00');
    const preview = await previewApproval(ids.vendor);
    expect(new Set(preview.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.creditSale, ids.creditRefundLedger, ids.futureSale]));
    expect(preview.summary.grossSalesMinor).toBe(120000);
    expect(preview.summary.refundTotalMinor).toBe(20000);
    expect(preview.summary.correctionCreditMinor).toBe(10000);
    expect(preview.summary.correctionDeductionMinor).toBe(20000);
    expect(preview.summary.netPayableMinor).toBe(90000);
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    expect(draft.correctionCreditLines[0]?.creditId).toBe(credit.creditId);
    expect(draft.correctionDeductionLines[0]?.deductionId).toBe(deduction.deductionId);
    await approveSettlementApproval(draft.id, ids.admin);
    await db.vendorBalanceEvent.create({ data: {
      vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED', amountMinor: -6000, currency: 'TRY',
      sourceType: 'phase2e2_test_existing_debt', sourceId: `${runId}-coexist`, idempotencyKey: `${runId}-coexist-debt`,
    } });
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    expect(payout.correctionCreditAmount).toBe('100.00');
    expect(payout.correctionDeductionAmount).toBe('200.00');
    expect(payout.payableBeforeDebtOffset).toBe('900.00');
    expect(payout.debtOffsetAmount).toBe('60.00');
    expect(payout.netAmount).toBe('840.00');
    expect(payout.correctionCreditLines).toHaveLength(1);
    expect(payout.correctionDeductionLines).toHaveLength(1);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor, type: 'VENDOR_DEBT_CREATED' } })).toBe(1);
  });

  it('rejects a baseline already consumed by another correction route', async () => {
    await setHundredTryDeductionFixture();
    const input = await inputFor();
    await db.financialCorrectionBaselineClaim.create({ data: {
      acceptedEvidenceSnapshotId: ids.snapshot, consumerType: 'before_settlement_vendor_credit', consumerId: `${runId}-other`,
    } });
    expect((await getBeforeSettlementFinancialCorrectionDeductionState(ids.review, db as never)).reasonCode).toBe('BASELINE_ALREADY_CLAIMED');
    await expect(applyBeforeSettlementFinancialCorrectionDeduction(input, db as never))
      .rejects.toMatchObject({ code: 'BASELINE_ALREADY_CLAIMED' });
    expect(await db.financialCorrectionAuthority.count({ where: { reviewId: ids.review } })).toBe(0);
    expect(await db.financialCorrectionDeduction.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it('carries the deduction into one PAID payout line without creating debt or changing the gross source', async () => {
    await setHundredTryDeductionFixture();
    const applied = await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never);
    await addPayableSale('850.00');
    const preview = await previewApproval(ids.vendor);
    expect(new Set(preview.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.futureSale]));
    expect(preview.summary.netPayableMinor).toBe(90000);
    const draft = await createDraftApproval({ vendorId: ids.vendor });
    settlementIds.push(draft.id);
    await approveSettlementApproval(draft.id, ids.admin);
    const payout = await preparePayoutBatch({ vendorId: ids.vendor }, ids.admin);
    payoutIds.push(payout.id);
    await markPayoutBatchReview(payout.id);
    const paid = await markPayoutBatchPaid(payout.id, {
      paidAt: '2026-09-29T12:00:00.000Z', paymentReference: `${runId}-payment`,
    }, ids.admin);
    expect(paid.status).toBe('paid');
    expect(paid.netAmount).toBe('900.00');
    expect(paid.correctionDeductionAmount).toBe('100.00');
    expect(await db.financialCorrectionDeductionPayoutLine.count({ where: { payoutBatchId: payout.id, status: 'PAID' } })).toBe(1);
    expect((await db.financialCorrectionDeduction.findUniqueOrThrow({ where: { id: applied.deductionId } })).amountMinor).toBe(10000);
    expect(await db.vendorBalanceEvent.count({ where: { vendorId: ids.vendor } })).toBe(0);
  });

  it.each([1, 2, 3, 4, 5])('does not silently omit a committed deduction in draft/Apply race %i', async () => {
    await setHundredTryDeductionFixture();
    await addPayableSale('1000.00');
    const ordinaryPreview = await previewApproval(ids.vendor);
    expect(new Set(ordinaryPreview.lines.map((line) => line.financeLedgerEntryId)))
      .toEqual(new Set([ids.sale, ids.refundLedger, ids.futureSale]));
    expect(ordinaryPreview.summary.netPayableMinor).toBe(115000);
    const raced = await Promise.allSettled([
      applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(), db as never),
      createDraftApproval({ vendorId: ids.vendor }),
    ]);
    const applied = raced[0].status === 'fulfilled' ? raced[0].value : null;
    const draft = raced[1].status === 'fulfilled' ? raced[1].value : null;
    expect(applied || draft).toBeTruthy();
    if (draft) settlementIds.push(draft.id);
    if (draft) {
      expect(draft.vendorId).toBe(ids.vendor);
      expect(new Set(draft.lines.map((line) => line.financeLedgerEntryId)))
        .toEqual(new Set([ids.sale, ids.refundLedger, ids.futureSale]));
    }
    if (applied && draft) {
      expect(draft.correctionDeductionLines.some((line) => line.deductionId === applied.deductionId)).toBe(true);
    }
    expect(await db.financialCorrectionDeductionSettlementLine.count({ where: {
      deduction: { vendorId: ids.vendor }, status: 'ACTIVE',
    } })).toBeLessThanOrEqual(1);
  });

  it('01B2B5 before-settlement-deduction held writer then waiting Apply preserves existing authority', async()=>{
    await setHundredTryDeductionFixture(); await addPayableSale('1000.00');
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const gate=holdBeforeCommit(prisma);const holder=createDraftApproval({vendorId:ids.vendor});let pending:PromiseSettledResult<any>[]=[];
    try{await gate.ready;const applying=Promise.allSettled([applyBeforeSettlementFinancialCorrectionDeduction(input,traceApply(db) as never)]);await actualWait(db,gate.pid());gate.release();const held=await holder;settlementIds.push(held.id);const result=await applying;pending=result;
      await fresh('01B2B5 before-settlement-deduction held-writer-result',ids.vendor);evidence('01B2B5 before-settlement-deduction outcomes',{ids,held,apply:result.map(outcome)});
      // The existing writer commits before the waiting Serializable Apply.
      // Vendor version coordination aborts that stale Apply; its uncommitted
      // deduction must not appear in the already selected DRAFT.
      expect(result[0].status).toBe('rejected');
      if (result[0].status === 'rejected') expect(result[0].reason).toMatchObject({
        code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001',kind:'TransactionWriteConflict'}}},
      });
      expect(held.netPayableMinor).toBe(115000);
      expect(held.correctionDeductionMinor).toBe(0);
      expect(held.correctionDeductionLines).toEqual([]);
      expect(await db.financialCorrectionAuthority.count({where:{vendorId:ids.vendor}})).toBe(0);
      expect(await db.financialCorrectionDeduction.count({where:{vendorId:ids.vendor}})).toBe(0);
    }finally{gate.release();gate.restore();await Promise.allSettled([holder]);}
  });
  it('01B2B5 before-settlement-deduction Apply committed first control',async()=>{
    await setHundredTryDeductionFixture(); await addPayableSale('1000.00'); const input=await inputFor();const applied=await applyBeforeSettlementFinancialCorrectionDeduction(input,db as never);const result=await Promise.allSettled([createDraftApproval({vendorId:ids.vendor})]);const held=result[0].status==='fulfilled'?result[0].value:null;if(held)settlementIds.push(held.id);
    await fresh('01B2B5 before-settlement-deduction apply-first',ids.vendor);evidence('01B2B5 before-settlement-deduction apply-first outcomes',{ids,applied,operation:result.map(outcome)});expect(held.correctionDeductionMinor).toBe(10000);
  });
  it('01B2B5 before-settlement-deduction writer committed first control',async()=>{
    await setHundredTryDeductionFixture(); await addPayableSale('1000.00'); const input=await inputFor();const held=await createDraftApproval({vendorId:ids.vendor});settlementIds.push(held.id);const result=await Promise.allSettled([applyBeforeSettlementFinancialCorrectionDeduction(input,db as never)]);
    await fresh('01B2B5 before-settlement-deduction writer-first',ids.vendor);evidence('01B2B5 before-settlement-deduction writer-first outcomes',{ids,held,apply:result.map(outcome)});expect(result[0].status).toBe('rejected');
  });

  it('01B2C diagnostic actual DRAFT Vendor version fences waiting Serializable Apply',async()=>{
    const {gateVersionedVendorHolder,waitBlocked,snapshot,evidence:record,outcome:observed}=await import('../tests/support/combined-writer-safety');
    await setHundredTryDeductionFixture();await addPayableSale('1000.00');const input=await inputFor();const before=await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}});const gate=await gateVersionedVendorHolder(ids.vendor);const holder=createDraftApproval({vendorId:ids.vendor});let applying:any;let held:any;
    try{await gate.ready;applying=Promise.allSettled([applyBeforeSettlementFinancialCorrectionDeduction(input,db as never)]);await waitBlocked(db,gate.pid());}finally{gate.release();}
    try{held=await holder;settlementIds.push(held.id);const r=await applying;record('Vendor fence actual service outcomes',{held,apply:r.map(observed)});await snapshot('Vendor fence DRAFT commit and Apply rollback');expect(r[0].status).toBe('rejected');if(r[0].status==='rejected')expect(r[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});expect(held.netPayableMinor).toBe(115000);expect(held.correctionDeductionMinor).toBe(0);expect(await db.financialCorrectionAuthority.count({where:{vendorId:ids.vendor}})).toBe(0);expect(await db.financialCorrectionDeduction.count({where:{vendorId:ids.vendor}})).toBe(0);expect(await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}})).toEqual(before);const freshAttempt=await Promise.allSettled([applyBeforeSettlementFinancialCorrectionDeduction(input,db as never)]);record('fence separately invoked fresh Apply existing route guard',freshAttempt.map(observed));expect(freshAttempt[0].status).toBe('rejected');await snapshot('Vendor fence fresh guard no correction writes');}finally{gate.restore();}
  });

  it('01B3.2 before-settlement-deduction existing writer fences stale Apply with exact rollback', async()=>{
    await setHundredTryDeductionFixture(); await addPayableSale('1000.00');
    const input=await inputFor(); const {prisma}=await import('../backend/src/db/prisma.js');
    const before=await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}});
    const gate=holdBeforeCommit(prisma);const holder=createDraftApproval({vendorId:ids.vendor});let applying:any;
    try {
      await gate.ready;applying=Promise.allSettled([applyBeforeSettlementFinancialCorrectionDeduction(input,traceApply(db) as never)]);
      await actualWait(db,gate.pid());gate.release();const held=await holder;settlementIds.push(held.id);
      const result=await applying;const state=await fresh('01B3.2 before-settlement-deduction fenced rollback',ids.vendor);
      evidence('01B3.2 before-settlement-deduction outcomes',{held,apply:result.map(outcome)});
      expect(result[0].status).toBe('rejected');
      expect(result[0].reason).toMatchObject({code:'P2010',meta:{driverAdapterError:{cause:{originalCode:'40001'}}}});
      expect(await db.financialCorrectionAuthority.count({where:{reviewId:ids.review}})).toBe(0);
      expect(await db.financialCorrectionBaselineClaim.count({where:{acceptedEvidenceSnapshotId:ids.snapshot}})).toBe(0);
      expect(held.netPayableMinor).toBe(115000); expect(held.correctionDeductionMinor).toBe(0);
      expect(state.vendorBalanceEvent.filter((row:any)=>row.sourceId===ids.review)).toHaveLength(0);
      expect(await db.vendor.findUniqueOrThrow({where:{id:ids.vendor}})).toEqual(before);
    } finally {gate.release();gate.restore();await Promise.allSettled([holder]);if(applying)await applying;}
  });

  it('01B3.3 accepted negative Correction applies partial100 against50 and retains exact50 for later capacity',async()=>{
    preserveTargetFixture=true;await setHundredTryDeductionFixture();const input=await inputFor();const applied=await applyBeforeSettlementFinancialCorrectionDeduction(input,db as never);
    const {getFinancePosition}=await import('../backend/src/modules/finance/finance-read-model.service.js');
    const availablePosition=await getFinancePosition({audience:'VENDOR',vendorId:ids.vendor});
    expect(availablePosition.sources.find(s=>s.reference.id===applied.deductionId)).toMatchObject({reference:{type:'CORRECTION_DEDUCTION'},originalMinor:'10000',availableMinor:'10000',verification:'VERIFIED'});
    await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});await addPayableSale('50.00');
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(0);await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);expect(x.applications).toMatchObject([{sourceType:'CORRECTION_DEDUCTION',correctionDeductionId:applied.deductionId,amountMinor:5000,status:'FINALIZED'}]);expect(x.sources.deductions[0].amountMinor).toBe(10000);
    await db.financeLedgerEntry.create({data:{id:`${runId}-second-target-sale`,vendorId:ids.vendor,vendorAllocationId:ids.futureAllocation,entryType:'sale',amount:'60.00',settlementDelayDaysSnapshot:0,commissionPercentSnapshot:0,commissionVatPercentSnapshot:0,settlementStatus:'PENDING',payoutStatus:'PENDING'}});
    const second=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(second.netPayableMinor).toBe(1000);await approveSettlementApproval(second.id,ids.admin);const y=await freshSettlementMonetary(second.id);expect(y.applications.filter(a=>a.status==='FINALIZED').reduce((n,a)=>n+a.amountMinor,0)).toBe(10000);expect(new Set(y.applications.map(a=>a.orderingKey)).size).toBe(1);
    const finalPosition=await getFinancePosition({audience:'VENDOR',vendorId:ids.vendor});
    expect(finalPosition.sources.find(s=>s.reference.id===applied.deductionId)).toMatchObject({originalMinor:'10000',targetFinalizedMinor:'10000',availableMinor:'0',verification:'VERIFIED'});

  });

  it('01B3.3 manual and scheduled owners share exact negative-source capacity under actual Vendor wait',async()=>{
    preserveTargetFixture=true;const {addAcceptedRefundObligation}=await import('../tests/support/settlement-monetary-evidence.js');await addAcceptedRefundObligation(db,{id:runId+'-shared-refund',vendorId:ids.vendor,orderId:ids.order,netMinor:10000,kind:'adjustment',at:new Date('2026-01-02')});await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});await addPayableSale('50.00');const secondId=runId+'-schedule60';await createEligibleTargetCapacity(db,{id:secondId,vendorId:ids.vendor,orderId:ids.order,amountMinor:6000});
    const runDate=new Date();runDate.setUTCHours(0,0,0,0);const cutoff=new Date(runDate.getTime()+86400000-1);vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(cutoff.getTime()+1000));const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const {prisma}=await import('../backend/src/db/prisma.js');const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');const gate=holdBeforeCommit(prisma);const manual=api.createSettlementMonetaryDraft({vendorId:ids.vendor,periodEnd:cutoff,candidateScope:'selected_allocations',selectedAllocationIds:[ids.futureAllocation]});let scheduled:any;
    try{await gate.ready;scheduled=api.createSettlementMonetaryDraft({vendorId:ids.vendor,periodEnd:cutoff,asOfDate:cutoff,scheduledRunDate:runDate,scheduledPeriodEnd:cutoff,scheduledCycleKey:`scheduled-settlement:${ids.vendor}:${runDate.toISOString().slice(0,10)}`,candidateScope:'date_range'});await waitBlocked(db,gate.pid());gate.release();const [a,b]=await Promise.all([manual,scheduled]);expect([a.netPayableMinor,b.netPayableMinor]).toEqual([0,1000]);await approveSettlementApproval(a.id,ids.admin);await approveSettlementApproval(b.id,ids.admin);const x=await freshSettlementMonetary(b.id);expect(x.applications.filter(a=>a.status==='FINALIZED').reduce((n,a)=>n+a.amountMinor,0)).toBe(10000);expect(x.calculation[0].cutoffOrigin).toBe('SCHEDULED');}finally{gate.release();gate.restore();await Promise.allSettled([manual,scheduled].filter(Boolean));vi.useRealTimers();}
  });

  it('01B3.3 negative Correction joins shared FIFO between older debt and newer Adjustment',async()=>{
    preserveTargetFixture=true;await setHundredTryDeductionFixture();const deduction=await applyBeforeSettlementFinancialCorrectionDeduction(await inputFor(),db as never);await db.financialCorrectionAuthority.update({where:{id:deduction.id},data:{appliedAt:new Date('2026-01-02')}});await db.financeLedgerEntry.updateMany({where:{id:{in:[ids.sale,ids.refundLedger]}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED'}});await addPayableSale('250.00');
    const {addAcceptedRefundObligation}=await import('../tests/support/settlement-monetary-evidence.js');const debt=await addAcceptedRefundObligation(db,{id:runId+'-fifo-debt',vendorId:ids.vendor,orderId:ids.order,netMinor:10000,kind:'debt',at:new Date('2026-01-01')});const ra=await addAcceptedRefundObligation(db,{id:runId+'-fifo-ra',vendorId:ids.vendor,orderId:ids.order,netMinor:88000,kind:'adjustment',at:new Date('2026-01-03')});
    const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const d=await api.createSettlementMonetaryDraft({vendorId:ids.vendor});expect(d.netPayableMinor).toBe(0);await approveSettlementApproval(d.id,ids.admin);const x=await freshSettlementMonetary(d.id);const ordered=x.applications.sort((a,b)=>a.establishedAt-b.establishedAt);expect(ordered.map(a=>[a.sourceType,a.amountMinor])).toEqual([['VENDOR_DEBT',10000],['CORRECTION_DEDUCTION',10000],['REFUND_ADJUSTMENT',5000]]);expect(ordered[0].debtEventId).toBe(debt.sourceId);expect(ordered[2].refundAdjustmentId).toBe(ra.sourceId);
  });

});
