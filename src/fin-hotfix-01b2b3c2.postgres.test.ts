import {fresh,guard} from './c5b-observation';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from './c5c13213-client';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;
let fixtureSequence = 0;

describeWithPostgres('FIN-HOTFIX-01B2B3C2 coordinated READ COMMITTED Settlement creation / payout', () => {
  beforeAll(()=>guard());
  afterEach(async(ctx)=>{await fresh('finb2b3-',ctx.task.name);});
  afterAll(async()=>{const {prisma}=await import('../backend/src/db/prisma.js');await prisma.$disconnect();});
  async function seedFixture() {
  const runId = `finb2b3-${process.pid}-${Date.now()}-${++fixtureSequence}`;
  const ids = {
    vendor: `${runId}-vendor`, admin: `${runId}-admin`, order: `${runId}-order`,
    allocation: `${runId}-allocation`, refundRecord: `${runId}-refund-record`,
    sale: `${runId}-sale`, refundLedger: `${runId}-refund-ledger`,
    snapshot: `${runId}-snapshot`, review: `${runId}-review`, incoming: `${runId}-incoming`,
    resolvedEvent: `${runId}-resolved`, settlement: `${runId}-settlement`,
    settlementLine: `${runId}-settlement-line`, payout: `${runId}-payout`,
    payoutLine: `${runId}-payout-line`,
    futureAllocation: `${runId}-future-allocation`, futureFulfillment: `${runId}-future-fulfillment`,
    futureSale: `${runId}-future-sale`, futureSettlement: `${runId}-future-settlement`,
    futureSettlementLine: `${runId}-future-settlement-line`,
  };
  const sourceShopifyOrderId = `gid://shopify/Order/${runId}`;
  const sourceShopifyRefundId = `gid://shopify/Refund/${runId}`;
  const paidAt = new Date('2026-09-01T12:00:00.000Z');
  let db: PrismaClient;
  let normalizeRefundEvidence: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let previewTerminalFinancialCorrection: typeof import('../backend/src/modules/finance/financial-correction-preview.service.js')['previewTerminalFinancialCorrection'];
  let applyPaidFinancialCorrectionDebt: typeof import('../backend/src/modules/finance/financial-correction-paid-debt.service.js')['applyPaidFinancialCorrectionDebt'];
  let getVendorBalanceSummary: typeof import('../backend/src/modules/finance/vendor-balance.service.js')['getVendorBalanceSummary'];
  let createVendorDebtForPaidRefund: typeof import('../backend/src/modules/finance/vendor-balance.service.js')['createVendorDebtForPaidRefund'];
  let preparePayoutBatch: typeof import('../backend/src/modules/finance/finance.service.js')['preparePayoutBatch'];
  let recordVerifiedDeliveredObservation: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  let evaluateSaleSettlementDelay: typeof import('../backend/src/modules/finance/settlement-delay-eligibility.service.js')['evaluateSaleSettlementDelay'];

  function normalized(amount: string) {
    return normalizeRefundEvidence({
      sourceShopifyRefundId, sourceShopifyOrderId, vendorAllocationId: ids.allocation,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: '150.00', currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${runId}`, kind: 'REFUND', status: 'SUCCESS', amount: '150.00', currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${runId}`, quantity: 2, subtotalAmount: amount, currency: 'TRY' }],
      historicalEconomicVendorId: ids.vendor, historicalSaleFinanceLedgerEntryId: ids.sale,
      supersededSaleLedgerIds: [],
    });
  }

    const target = new URL(testDatabaseUrl!);
    if (process.env.FIN_BUG_002_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        !/^fin_checkpoint_[a-z0-9_]+$/.test(target.pathname.slice(1)) || Number(target.port)!==JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!).port) {
      throw new Error('Phase 2C PostgreSQL test requires an explicitly isolated local test database.');
    }
    process.env.DATABASE_URL = testDatabaseUrl;
    ({ normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'));
    ({ previewTerminalFinancialCorrection } = await import('../backend/src/modules/finance/financial-correction-preview.service.js'));
    ({ applyPaidFinancialCorrectionDebt } = await import('../backend/src/modules/finance/financial-correction-paid-debt.service.js'));
    ({ getVendorBalanceSummary, createVendorDebtForPaidRefund } = await import('../backend/src/modules/finance/vendor-balance.service.js'));
    ({ preparePayoutBatch } = await import('../backend/src/modules/finance/finance.service.js'));
    ({ recordVerifiedDeliveredObservation } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'));
    ({ evaluateSaleSettlementDelay } = await import('../backend/src/modules/finance/settlement-delay-eligibility.service.js'));
    db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
    await db.$connect();
    const [fullIdentity]:any=await db.$queryRaw`SELECT current_database() AS name,current_user AS owner,inet_server_port() AS port,current_setting('data_directory') AS directory,system_identifier::text AS systemid FROM pg_control_system()`;expect(fullIdentity).toEqual(JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!));
    const accepted = normalized('100.00');
    const incoming = normalized('120.00');
    await db.user.create({ data: { id: ids.admin, email: `${runId}@example.test`, name: 'Phase 2C Admin', role: 'ADMIN', passwordHash: 'test-only' } });
    await db.vendor.create({ data: { id: ids.vendor, name: 'Phase 2C Vendor' } });
    await db.shopifyOrder.create({ data: { id: ids.order, sourceShopifyOrderId, sourceShopifyOrderNumber: `#${runId}` } });
    await db.vendorAllocation.create({ data: {
      id: ids.allocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
    } });
    await db.refundRecord.create({ data: {
      id: ids.refundRecord, vendorAllocationId: ids.allocation, sourceShopifyOrderId,
      sourceShopifyOrderNumber: `#${runId}`, sourceShopifyRefundId, amount: '100.00', status: 'processed',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.sale, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'sale', amount: '200.00', commissionPercentSnapshot: '10.00',
      commissionVatPercentSnapshot: '20.00', settlementStatus: 'SETTLED', payoutStatus: 'PAID',
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ids.refundLedger, vendorAllocationId: ids.allocation, vendorId: ids.vendor,
      entryType: 'refund', amount: '100.00', commissionPercentSnapshot: '10.00',
      commissionVatPercentSnapshot: '20.00',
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
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'phase2c_postgres_test',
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
      id: ids.resolvedEvent, reviewId: ids.review, eventType: 'RESOLVED',
      resolutionOutcome: 'CORRECTION_REQUIRED', actorUserId: ids.admin,
    } });
    await db.settlementApproval.create({ data: {
      id: ids.settlement, vendorId: ids.vendor, status: 'APPROVED', approvedAt: new Date('2026-09-01T11:00:00.000Z'), currency: 'TRY',
      grossSalesMinor: 20000, refundTotalMinor: 0, commissionMinor: 2000,
      commissionVatMinor: 400, netPayableMinor: 17600, sourceSnapshotJson: {},
    } });
    await db.settlementApprovalLine.create({ data: {
      id: ids.settlementLine, settlementApprovalId: ids.settlement, financeLedgerEntryId: ids.sale,
      lineType: 'SALE', amountMinor: 20000, commissionMinor: 2000,
      commissionVatMinor: 400, payableImpactMinor: 17600, sourceSnapshotJson: {},
    } });
    await db.payoutBatch.create({ data: {
      id: ids.payout, vendorId: ids.vendor, status: 'PAID', paidAt, currency: 'TRY',
      grossAmount: '200.00', commissionAmount: '20.00', commissionVatAmount: '4.00', netAmount: '176.00',
    } });
    await db.payoutBatchLine.create({ data: {
      id: ids.payoutLine, payoutBatchId: ids.payout, financeLedgerEntryId: ids.sale,
      settlementApprovalLineId: ids.settlementLine, amountSnapshot: '176.00',
    } });
    await db.vendorAllocation.create({ data: {
      id: ids.futureAllocation, sourceShopifyOrderId: ids.order, sourceShopifyOrderNumber: `#${runId}`,
      originalVendorId: ids.vendor, assignedVendorId: ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI',
      fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    const executionId = `${ids.futureAllocation}-execution`;
    const sourceReference = `${ids.futureAllocation}-shipment`;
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
      entryType: 'sale', amount: '400.00', settlementDelayDaysSnapshot: 0,
      settlementStatus: 'PAYABLE', payoutStatus: 'APPROVED',
      commissionPercentSnapshot: '0.00', commissionVatPercentSnapshot: '0.00',
    } });
    await db.settlementApproval.create({ data: {
      id: ids.futureSettlement, vendorId: ids.vendor, status: 'APPROVED', approvedAt: new Date('2026-09-02T11:00:00.000Z'), currency: 'TRY',
      grossSalesMinor: 40000, refundTotalMinor: 0, commissionMinor: 0,
      commissionVatMinor: 0, netPayableMinor: 40000, sourceSnapshotJson: {},
    } });
    await db.settlementApprovalLine.create({ data: {
      id: ids.futureSettlementLine, settlementApprovalId: ids.futureSettlement,
      financeLedgerEntryId: ids.futureSale, lineType: 'SALE', amountMinor: 40000,
      commissionMinor: 0, commissionVatMinor: 0, payableImpactMinor: 40000, sourceSnapshotJson: {},
    } });
      return { db, ids, previewTerminalFinancialCorrection, applyPaidFinancialCorrectionDebt,
      preparePayoutBatch, adminId: ids.admin };
  }


  async function seedDraftSale(f: Awaited<ReturnType<typeof seedFixture>>) {
    const id = `${f.ids.vendor}-draft`;
    const orderId = `${id}-order`;
    const allocationId = `${id}-allocation`;
    const executionId = `${id}-execution`;
    const saleId = `${id}-sale`;
    const { recordVerifiedDeliveredObservation } = await import('../backend/src/modules/shipping/allocation-delivered-observation.service.js');
    await f.db.vendorFinancialProfile.create({ data: {
      vendorId: f.ids.vendor, settlementDelayDays: 0, settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY', autoSettlementDraftEnabled: false,
    } });
    await f.db.shopifyOrder.create({ data: { id: orderId,
      sourceShopifyOrderId: `gid://shopify/Order/${orderId}`, sourceShopifyOrderNumber: `#${orderId}`, currency: 'TRY' } });
    await f.db.vendorAllocation.create({ data: { id: allocationId, sourceShopifyOrderId: orderId,
      sourceShopifyOrderNumber: `#${orderId}`, originalVendorId: f.ids.vendor, assignedVendorId: f.ids.vendor,
      outboundMethodSnapshot: 'KARGONOMI', fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered' } });
    await f.db.shipmentExecution.create({ data: { id: executionId, allocationId, vendorId: f.ids.vendor,
      provider: 'KARGONOMI', providerShipmentId: `${id}-shipment`, shipmentStatus: 'DELIVERED', requestSnapshot: {} } });
    const observation = await recordVerifiedDeliveredObservation({ allocationId,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference: `${id}-shipment` } }, f.db as never);
    await f.db.fulfillment.create({ data: { id: `${id}-fulfillment`, vendorAllocationId: allocationId,
      fulfillmentStatus: 'Delivered', shipmentUpdatedAt: observation.firstObservedDeliveredAt } });
    await f.db.financeLedgerEntry.create({ data: { id: saleId, vendorAllocationId: allocationId,
      vendorId: f.ids.vendor, entryType: 'sale', amount: '100.00', payoutStatus: 'PENDING', settlementStatus: 'PENDING',
      commissionPercentSnapshot: '10.00', commissionVatPercentSnapshot: '20.00', settlementDelayDaysSnapshot: 0 } });
    return saleId;
  }

  async function addDraftSale(f: Awaited<ReturnType<typeof seedFixture>>) {
    const saleId = await seedDraftSale(f);
    return createDraftSale(f, saleId);
  }

  async function createDraftSale(f: Awaited<ReturnType<typeof seedFixture>>, saleId: string) {
    const { createAdminManualDraftApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const draft = await createAdminManualDraftApproval({ vendorId: f.ids.vendor, candidateScope: 'vendor_wide' });
    expect(draft.status).toBe('draft');
    expect(draft.lines.map((line) => line.financeLedgerEntryId)).toContain(saleId);
    const saleLine = draft.lines.find((line) => line.financeLedgerEntryId === saleId);
    expect(saleLine).toBeDefined();
    return { approvalId: draft.id, saleId, lineId: saleLine!.id, payableMinor: saleLine!.payableImpactMinor };
  }

  async function inspect(f: Awaited<ReturnType<typeof seedFixture>>, target: Awaited<ReturnType<typeof addDraftSale>>) {
    const approval = await f.db.settlementApproval.findUniqueOrThrow({ where: { id: target.approvalId }, include: { lines: true } });
    const payouts = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } },
      include: { lines: true, payoutOffsetClaims: true } });
    return { approval, payouts };
  }

  async function createPendingAdjustment(f: Awaited<ReturnType<typeof seedFixture>>, refundAmount = '100.00', publishSource = true) {
    const { normalizeRefundEvidence } = await import('../backend/src/modules/finance/refund-evidence-normalizer.service.js');
    const { createSettlementRefundAdjustmentForRefundLedger } = await import('../backend/src/modules/finance/settlement-refund-adjustment.service.js');
    const order = await f.db.shopifyOrder.findUniqueOrThrow({ where: { id: f.ids.order } });
    const refundRecordId = `${f.ids.futureAllocation}-refund-record`;
    const refundLedgerId = `${f.ids.futureAllocation}-refund-ledger`;
    const sourceShopifyRefundId = `gid://shopify/Refund/${refundRecordId}`;
    await f.db.refundRecord.create({ data: {
      id: refundRecordId, vendorAllocationId: f.ids.futureAllocation,
      sourceShopifyOrderId: order.sourceShopifyOrderId, sourceShopifyOrderNumber: order.sourceShopifyOrderNumber,
      sourceShopifyRefundId, amount: refundAmount, status: 'processed',
    } });
    await f.db.financeLedgerEntry.create({ data: {
      id: refundLedgerId, vendorAllocationId: f.ids.futureAllocation, vendorId: f.ids.vendor,
      entryType: 'refund', amount: refundAmount, commissionPercentSnapshot: '0.00',
      commissionVatPercentSnapshot: '0.00', payoutStatus: 'HOLD', settlementStatus: 'PARTIALLY_REFUNDED',
      settlementHoldReason: 'Refund after settlement approval requires adjustment before payout',
    } });
    const accepted = normalizeRefundEvidence({
      sourceShopifyRefundId, sourceShopifyOrderId: order.sourceShopifyOrderId,
      vendorAllocationId: f.ids.futureAllocation, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: refundAmount, currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${refundRecordId}`,
        kind: 'REFUND', status: 'SUCCESS', amount: refundAmount, currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `gid://shopify/LineItem/${refundRecordId}`,
        quantity: 1, subtotalAmount: refundAmount, currency: 'TRY' }],
      historicalEconomicVendorId: f.ids.vendor, historicalSaleFinanceLedgerEntryId: f.ids.futureSale,
      supersededSaleLedgerIds: [],
    });
    await f.db.refundEvidenceSnapshot.create({ data: {
      id: `${refundRecordId}-snapshot`, sourceShopifyRefundId,
      sourceShopifyOrderId: order.sourceShopifyOrderId, vendorAllocationId: f.ids.futureAllocation,
      refundRecordId, refundFinanceLedgerEntryId: refundLedgerId,
      historicalEconomicVendorId: f.ids.vendor, historicalSaleFinanceLedgerEntryId: f.ids.futureSale,
      monetaryClassification: 'MONETARY_REFUND', refundTotalAmount: refundAmount, currency: 'TRY',
      normalizedTransactionsJson: accepted.normalizedTransactionsJson,
      normalizedRefundLinesJson: accepted.normalizedRefundLinesJson,
      normalizedOwnershipJson: accepted.normalizedOwnershipJson,
      normalizedEvidenceJson: accepted.normalizedEvidenceJson,
      supersededSaleLedgerIdsJson: [], evidenceHash: accepted.evidenceHash,
      hashAlgorithm: accepted.hashAlgorithm, evidenceVersion: accepted.evidenceVersion,
      normalizationVersion: accepted.normalizationVersion, evidenceSource: 'fin_hotfix_01b2b3_test',
      capturedAt: new Date(),
    } });
    if (!publishSource) return { source: null, refundRecordId, refundLedgerId };
    const source = await createSettlementRefundAdjustmentForRefundLedger(f.db as never, {
      refundFinanceLedgerEntryId: refundLedgerId, refundRecordId, createdBy: 'fin-hotfix-01b2b3-test',
    });
    expect(source).not.toBeNull();
    return { source: source!, refundRecordId, refundLedgerId };
  }

  async function holdAdvisory(db: PrismaClient, key: number) {
    let release!: () => void;
    let ready!: (pid: number) => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<number>((resolve) => { ready = resolve; });
    const operation = db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${key})::text`;
      ready(row.pid);
      await gate;
    }, { timeout: 20_000 });
    const pid = await started;
    return { pid, release: async () => { release(); await operation; } };
  }

  async function blockingRows(db: PrismaClient) {
    return db.$queryRaw<Array<{ pid: number; blockers: number[]; query: string }>>`
      SELECT pid, pg_blocking_pids(pid) AS blockers, left(query, 200) AS query
      FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()
        AND cardinality(pg_blocking_pids(pid)) > 0`;
  }

  async function waitForBlock(db: PrismaClient, blockerPid: number) {
    let found: Awaited<ReturnType<typeof blockingRows>> = [];
    await vi.waitFor(async () => {
      found = await blockingRows(db);
      expect(found.some((row) => row.blockers.includes(blockerPid))).toBe(true);
    }, { timeout: 5000, interval: 25 });
    return found.find((row) => row.blockers.includes(blockerPid))!;
  }

  async function makePauseTrigger(db: PrismaClient, table: 'SettlementRefundAdjustmentApplication' | 'SettlementApproval' | 'PayoutBatch',
    field: string, value: string, event: 'INSERT' | 'UPDATE', key: number) {
    const name = `finb2b3_pause_${++fixtureSequence}`;
    const safeValue = value.replaceAll("'", "''");
    await db.$executeRawUnsafe(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${key}); RETURN NEW; END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER ${name} AFTER ${event} ON "${table}" FOR EACH ROW WHEN (NEW."${field}" = '${safeValue}') EXECUTE FUNCTION ${name}()`);
    return async () => { await db.$executeRawUnsafe(`DROP TRIGGER ${name} ON "${table}"`);
      await db.$executeRawUnsafe(`DROP FUNCTION ${name}()`); };
  }

  it('C2 verifies actual transaction isolation after each owner acquires its Vendor lock', async () => {
    const { prisma } = await import('../backend/src/db/prisma.js');
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const ordinary = await seedFixture();
    const isolated = await seedFixture();
    const admin = await seedFixture();
    const settlement = await seedFixture();
    await createPendingAdjustment(isolated);
    await createPendingAdjustment(admin);
    await createPendingAdjustment(settlement);
    const saleId = await seedDraftSale(settlement);
    const recorded: Array<{ owner: string; isolation: string }> = [];
    let owner = '';
    const original = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((callback: (tx: never) => Promise<unknown>, options: unknown) =>
      original(async (tx) => callback(new Proxy(tx, { get(target, property) {
        if (property === '$queryRaw') return async (...args: unknown[]) => {
          const result = await (target.$queryRaw as (...values: unknown[]) => Promise<unknown>)(...args);
          const [row] = await target.$queryRaw<Array<{ isolation: string }>>`
            SELECT current_setting('transaction_isolation') AS isolation`;
          recorded.push({ owner, isolation: row.isolation });
          return result;
        };
        return Reflect.get(target, property);
      } }) as never), options as never)) as never);
    try {
      owner = 'ordinary';
      await ordinary.preparePayoutBatch({ vendorId: ordinary.ids.vendor }, ordinary.adminId);
      owner = 'isolated';
      await prepareR1PayoutBatch({ vendorId: isolated.ids.vendor }, isolated.adminId, `${isolated.ids.vendor}-isolation`);
      owner = 'admin';
      await prepareAdminPayoutBatchWithR1({ vendorId: admin.ids.vendor }, admin.adminId, `${admin.ids.vendor}-isolation`);
      owner = 'settlement';
      await createDraftSale(settlement, saleId);
      process.stderr.write(`C2_ISOLATION ${JSON.stringify(recorded)}\n`);
      for (const name of ['ordinary', 'isolated', 'admin', 'settlement']) {
        const values = recorded.filter((row) => row.owner === name).map((row) => row.isolation);
        expect(values.length).toBeGreaterThan(0);
        expect(values.every((value) => value === 'read committed')).toBe(true);
      }
    } finally {
      spy.mockRestore();
      await Promise.all([ordinary.db, isolated.db, admin.db, settlement.db].map((db) => db.$disconnect()));
    }
  });

  it('FIN-HOTFIX-01B2B3 B1 B2 actual draft consumes verified pending adjustment', async () => {
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const before = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      console.info('B2B3 B1 adjustment before', { status: before.status, original: before.originalAmountMinor,
        applied: before.appliedAmountMinor, remaining: before.remainingAmountMinor });
      expect(before).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0,
        remainingAmountMinor: before.originalAmountMinor });
      const target = await addDraftSale(f);
      const approval = await f.db.settlementApproval.findUniqueOrThrow({ where: { id: target.approvalId }, include: { lines: true } });
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const applications = await f.db.settlementRefundAdjustmentApplication.findMany({ where: {
        settlementRefundAdjustmentId: source.id, settlementApprovalId: target.approvalId,
      } });
      console.info('B2B3 B1 after', { approval: approval.status, net: approval.netPayableMinor,
        lines: approval.lines.map((line) => [line.lineType, line.payableImpactMinor]),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        applications: applications.map((row) => [row.status, row.amountMinor]) });
      expect(approval.status).toBe('DRAFT');
      expect(approval.lines.map((line) => line.lineType).sort()).toEqual(['REFUND_ADJUSTMENT', 'SALE']);
      expect(applications).toHaveLength(1);
      expect(applications[0]).toMatchObject({ status: 'ACTIVE', amountMinor: 8800 });
      expect(adjustment).toMatchObject({ originalAmountMinor: before.originalAmountMinor,
        appliedAmountMinor: 8800, remainingAmountMinor: before.originalAmountMinor - 8800,
        status: 'PARTIALLY_APPLIED' });
      expect(approval.netPayableMinor).toBe(0);
    } finally { await f.db.$disconnect(); }
  });

  it('FIN-HOTFIX-01B2B3 B4 cancelling a draft reverses its actual adjustment application', async () => {
    const { cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const target = await addDraftSale(f);
      const before = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      expect(before).toMatchObject({ status: 'PARTIALLY_APPLIED', appliedAmountMinor: 8800, remainingAmountMinor: 1200 });
      await cancelSettlementApproval(target.approvalId, f.adminId);
      const approval = await f.db.settlementApproval.findUniqueOrThrow({ where: { id: target.approvalId } });
      const after = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const applications = await f.db.settlementRefundAdjustmentApplication.findMany({ where: {
        settlementRefundAdjustmentId: source.id, settlementApprovalId: target.approvalId,
      } });
      const events = await f.db.settlementRefundAdjustmentEvent.findMany({ where: {
        settlementRefundAdjustmentId: source.id, eventType: 'APPLICATION_CANCELLED',
      } });
      expect(approval).toMatchObject({ status: 'CANCELLED', cancelledFromStatus: 'DRAFT' });
      expect(after).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0, remainingAmountMinor: 10000 });
      expect(applications).toHaveLength(1);
      expect(applications[0]).toMatchObject({ status: 'CANCELLED', amountMinor: 8800 });
      expect(events).toHaveLength(1);
      expect(await f.db.payoutBatchLine.count({ where: { settlementApprovalLineId: target.lineId } })).toBe(0);
    } finally { await f.db.$disconnect(); }
  });

  it('FIN-HOTFIX-01B2B3 D11 repeated cancellation does not reverse adjustment twice', async () => {
    const { cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const target = await addDraftSale(f);
      await cancelSettlementApproval(target.approvalId, f.adminId);
      await expect(cancelSettlementApproval(target.approvalId, f.adminId)).rejects.toThrow();
      expect(await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ status: 'PENDING', appliedAmountMinor: 0, remainingAmountMinor: 10000 });
      expect(await f.db.settlementRefundAdjustmentEvent.count({ where: {
        settlementRefundAdjustmentId: source.id, eventType: 'APPLICATION_CANCELLED',
      } })).toBe(1);
      expect(await f.db.settlementRefundAdjustmentApplication.count({ where: {
        settlementApprovalId: target.approvalId, status: 'CANCELLED',
      } })).toBe(1);
    } finally { await f.db.$disconnect(); }
  });

  it('FIN-HOTFIX-01B2B3 D11 repeated creation does not apply the adjustment twice', async () => {
    const { createAdminManualDraftApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const target = await addDraftSale(f);
      await expect(createAdminManualDraftApproval({ vendorId: f.ids.vendor, candidateScope: 'vendor_wide' })).rejects.toThrow();
      expect(await f.db.settlementRefundAdjustmentApplication.count({ where: {
        settlementRefundAdjustmentId: source.id, status: 'ACTIVE',
      } })).toBe(1);
      expect(await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ status: 'PARTIALLY_APPLIED', appliedAmountMinor: 8800, remainingAmountMinor: 1200 });
      expect(await f.db.settlementApproval.count({ where: { id: target.approvalId } })).toBe(1);
    } finally { await f.db.$disconnect(); }
  });

  it.each(['isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 B3 %s R1 reserves verified adjustment', async (owner) => {
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const payout = owner === 'isolated'
        ? await prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`)
        : await prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      const batchId = owner === 'isolated' ? payout.payoutBatchId : payout.id;
      const batch = await f.db.payoutBatch.findUniqueOrThrow({ where: { id: batchId }, include: {
        lines: true, payoutOffsetClaims: true,
      } });
      console.info('B2B3 B3 R1', { owner, net: String(batch.netAmount),
        lines: batch.lines.map((line) => line.settlementApprovalLineId),
        claims: batch.payoutOffsetClaims.map((claim) => [claim.settlementRefundAdjustmentId, claim.reservedAmountMinor]) });
      expect(batch.lines.map((line) => line.settlementApprovalLineId)).toEqual([f.ids.futureSettlementLine]);
      expect(Number(batch.netAmount)).toBe(300);
      expect(batch.payoutOffsetClaims).toHaveLength(1);
      expect(batch.payoutOffsetClaims[0]).toMatchObject({ settlementRefundAdjustmentId: source.id,
        reservedAmountMinor: 10000, status: 'RESERVED' });
      expect(await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ status: 'PENDING', appliedAmountMinor: 0, remainingAmountMinor: 10000 });
    } finally { await f.db.$disconnect(); }
  });

  it.each(['isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 sequential %s R1 then creation conserves adjustment', async (owner) => {
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    try {
      const { source } = await createPendingAdjustment(f);
      const saleId = await seedDraftSale(f);
      if (owner === 'isolated') await prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      else await prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      let creationOutcome = 'fulfilled';
      try { await createDraftSale(f, saleId); }
      catch (error) { creationOutcome = `rejected:${String((error as Error).message)}`; }
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const reserved = await f.db.payoutOffsetClaim.aggregate({ where: { settlementRefundAdjustmentId: source.id, status: 'RESERVED' },
        _sum: { reservedAmountMinor: true } });
      console.info('B2B3 sequential R1 then creation', { owner, creationOutcome,
        original: adjustment.originalAmountMinor, applied: adjustment.appliedAmountMinor,
        reserved: reserved._sum.reservedAmountMinor });
      expect(adjustment.appliedAmountMinor + (reserved._sum.reservedAmountMinor ?? 0))
        .toBeLessThanOrEqual(adjustment.originalAmountMinor);
    } finally { await f.db.$disconnect(); }
  });

  it('FIN-HOTFIX-01B2B3 B5 cancellation after an unpaid payout preserves transition guard', async () => {
    const { approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const { markPayoutBatchReview } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    try {
      const target = await addDraftSale(f);
      await approveSettlementApproval(target.approvalId, f.adminId);
      const payout = await f.preparePayoutBatch({ vendorId: f.ids.vendor }, f.adminId);
      const before = await f.db.payoutBatch.findUniqueOrThrow({ where: { id: payout.id }, include: { lines: true } });
      expect(before.lines.map((line) => line.settlementApprovalLineId))
        .toEqual(expect.arrayContaining([f.ids.futureSettlementLine, target.lineId]));
      await cancelSettlementApproval(target.approvalId, f.adminId);
      const after = await f.db.payoutBatch.findUniqueOrThrow({ where: { id: payout.id }, include: { lines: true } });
      expect(after).toEqual(before);
      expect(await f.db.settlementApproval.findUniqueOrThrow({ where: { id: target.approvalId } }))
        .toMatchObject({ status: 'CANCELLED', cancelledFromStatus: 'APPROVED' });
      await expect(markPayoutBatchReview(payout.id)).rejects.toThrow();
      expect(await f.db.payoutBatch.findUniqueOrThrow({ where: { id: payout.id } }))
        .toMatchObject({ status: 'DRAFT' });
    } finally { await f.db.$disconnect(); }
  });

  it('FIN-HOTFIX-01B2B3 D1 creation first ordinary payout second', async () => {
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    const held = await holdAdvisory(f.db, 762301);
    const dropTrigger = await makePauseTrigger(f.db, 'SettlementRefundAdjustmentApplication',
      'settlementRefundAdjustmentId', source.id, 'INSERT', 762301);
    let creation: Promise<unknown> | undefined;
    let payout: Promise<unknown> | undefined;
    try {
      creation = addDraftSale(f); void creation.catch(() => undefined);
      const creationWait = await waitForBlock(f.db, held.pid);
      payout = f.preparePayoutBatch({ vendorId: f.ids.vendor }, f.adminId); void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, creationWait.pid);
      console.info('B2B3 D1 blocking', { holder: held.pid, creation: creationWait, payout: payoutWait });
      await held.release();
      const results = await Promise.allSettled([creation, payout]);
      const target = results[0].status === 'fulfilled' ? results[0].value as Awaited<ReturnType<typeof addDraftSale>> : null;
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const payouts = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } }, include: { lines: true } });
      console.info('B2B3 D1 result', { outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        payouts: payouts.map((p) => [p.status, String(p.netAmount), p.lines.map((l) => l.settlementApprovalLineId)]) });
      expect(payouts.every((p) => p.lines.every((l) => l.settlementApprovalLineId !== target?.lineId))).toBe(true);
      expect(adjustment.originalAmountMinor).toBe(10000);
    } finally {
      await held.release();
      if (creation && payout) await Promise.allSettled([creation, payout]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it('FIN-HOTFIX-01B2B3 D2 ordinary payout first creation second', async () => {
    const f = await seedFixture();
    const saleId = await seedDraftSale(f);
    const held = await holdAdvisory(f.db, 762312);
    const dropTrigger = await makePauseTrigger(f.db, 'PayoutBatch', 'vendorId', f.ids.vendor, 'INSERT', 762312);
    let payout: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      payout = f.preparePayoutBatch({ vendorId: f.ids.vendor }, f.adminId); void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, held.pid);
      creation = createDraftSale(f, saleId); void creation.catch(() => undefined);
      const creationWait = await waitForBlock(f.db, payoutWait.pid);
      console.info('B2B3 D2 blocking', { holder: held.pid, payout: payoutWait, creation: creationWait });
      await held.release();
      const results = await Promise.allSettled([payout, creation]);
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } }, include: { lines: true } });
      const drafts = await f.db.settlementApproval.findMany({ where: { vendorId: f.ids.vendor, status: 'DRAFT' }, include: { lines: true } });
      console.info('B2B3 D2 result', { outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        batches: batches.map((p) => [String(p.netAmount), p.lines.map((l) => l.settlementApprovalLineId)]), drafts: drafts.map((d) => [d.netPayableMinor, d.lines.length]) });
      expect(results[0].status).toBe('fulfilled');
      expect(batches).toHaveLength(1);
      expect(Number(batches[0].netAmount)).toBe(400);
      expect(batches[0].lines.map((l) => l.settlementApprovalLineId)).toEqual([f.ids.futureSettlementLine]);
      if (process.env.FIN_HOTFIX_CANDIDATE_C2 === '1') {
        expect(results[1].status).toBe('fulfilled');
        expect(drafts).toHaveLength(1);
        expect(drafts[0].netPayableMinor).toBe(8800);
      } else {
        expect(results[1].status).toBe('rejected');
        expect((results[1] as PromiseRejectedResult).reason.code).toBe('P2034');
        expect(drafts).toHaveLength(0);
      }
    } finally {
      await held.release();
      if (payout && creation) await Promise.allSettled([payout, creation]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it.each(['isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 D3 creation first %s R1 second', async (owner) => {
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    const key = owner === 'isolated' ? 762302 : 762303;
    const held = await holdAdvisory(f.db, key);
    const dropTrigger = await makePauseTrigger(f.db, 'SettlementRefundAdjustmentApplication',
      'settlementRefundAdjustmentId', source.id, 'INSERT', key);
    let creation: Promise<unknown> | undefined;
    let payout: Promise<unknown> | undefined;
    try {
      creation = addDraftSale(f); void creation.catch(() => undefined);
      const creationWait = await waitForBlock(f.db, held.pid);
      payout = owner === 'isolated'
        ? prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`)
        : prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, creationWait.pid);
      console.info('B2B3 D3 blocking', { owner, holder: held.pid, creation: creationWait, payout: payoutWait });
      await held.release();
      const results = await Promise.allSettled([creation, payout]);
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } },
        include: { lines: true, payoutOffsetClaims: true } });
      console.info('B2B3 D3 result', { owner, outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        batches: batches.map((p) => [p.status, String(p.netAmount), p.payoutOffsetClaims.map((c) => c.reservedAmountMinor)]) });
      expect(adjustment.appliedAmountMinor).toBe(8800);
      expect(adjustment.remainingAmountMinor).toBe(1200);
      expect(results[0].status).toBe('fulfilled');
      if (process.env.FIN_HOTFIX_CANDIDATE_C2 === '1') {
        expect(results[1].status).toBe('fulfilled');
        expect(batches).toHaveLength(1);
        expect(Number(batches[0].netAmount)).toBe(388);
        expect(batches[0].payoutOffsetClaims).toHaveLength(1);
        expect(batches[0].payoutOffsetClaims[0]).toMatchObject({ status: 'RESERVED', reservedAmountMinor: 1200 });
      } else {
        expect(results[1].status).toBe('rejected');
        expect((results[1] as PromiseRejectedResult).reason.code).toBe('P2034');
        expect(batches).toHaveLength(0);
      }
    } finally {
      await held.release();
      if (creation && payout) await Promise.allSettled([creation, payout]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it.each(['isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 D4 %s R1 first creation second', async (owner) => {
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    const saleId = await seedDraftSale(f);
    const key = owner === 'isolated' ? 762304 : 762305;
    const held = await holdAdvisory(f.db, key);
    const dropTrigger = await makePauseTrigger(f.db, 'PayoutBatch', 'vendorId', f.ids.vendor, 'INSERT', key);
    let payout: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      payout = owner === 'isolated'
        ? prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`)
        : prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, held.pid);
      creation = createDraftSale(f, saleId); void creation.catch(() => undefined);
      const creationWait = await waitForBlock(f.db, payoutWait.pid);
      console.info('B2B3 D4 blocking', { owner, holder: held.pid, payout: payoutWait, creation: creationWait });
      process.stderr.write(`C2_D4_BLOCKING ${JSON.stringify({ owner, holder: held.pid,
        payout: payoutWait, creation: creationWait })}\n`);
      await held.release();
      const results = await Promise.allSettled([payout, creation]);
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const claims = await f.db.payoutOffsetClaim.findMany({ where: { settlementRefundAdjustmentId: source.id } });
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } } });
      let reviewOutcome: string | null = null;
      if (process.env.FIN_HOTFIX_CANDIDATE_C2 === '1' && batches.length === 1 && results[1].status === 'fulfilled') {
        const { markPayoutBatchReview } = await import('../backend/src/modules/finance/finance.service.js');
        try { await markPayoutBatchReview(batches[0].id); reviewOutcome = 'fulfilled'; }
        catch (error) { reviewOutcome = `rejected:${String((error as Error).message)}`; }
      }
      console.info('B2B3 D4 result', { owner, outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        claims: claims.map((c) => [c.status, c.reservedAmountMinor]),
        batches: batches.map((b) => [b.status, String(b.netAmount)]), reviewOutcome });
      process.stderr.write(`C2_D4_RESULT ${JSON.stringify({ owner,
        outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        claims: claims.map((c) => [c.status, c.reservedAmountMinor]),
        batches: batches.map((b) => [b.status, String(b.netAmount)]) })}\n`);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toMatchObject({ status: 'RESERVED', reservedAmountMinor: 10000 });
      expect(adjustment.appliedAmountMinor).toBe(0);
      expect(results[0].status).toBe('fulfilled');
      if (process.env.FIN_HOTFIX_CANDIDATE_C2 === '1') expect(results[1].status).toBe('fulfilled');
      else {
        expect(results[1].status).toBe('rejected');
        expect((results[1] as PromiseRejectedResult).reason.code).toBe('P2034');
      }
    } finally {
      await held.release();
      if (payout && creation) await Promise.allSettled([payout, creation]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it.each(['isolated', 'admin'] as const)('C2 competing %s R1 preparations reserve one exact source', async (owner) => {
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    const key = owner === 'isolated' ? 762320 : 762321;
    const held = await holdAdvisory(f.db, key);
    const dropTrigger = await makePauseTrigger(f.db, 'PayoutBatch', 'vendorId', f.ids.vendor, 'INSERT', key);
    const prepare = (request: string) => owner === 'isolated'
      ? prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, request)
      : prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, request);
    let first: Promise<unknown> | undefined;
    let second: Promise<unknown> | undefined;
    try {
      first = prepare(`${f.ids.vendor}-first`); void first.catch(() => undefined);
      const firstWait = await waitForBlock(f.db, held.pid);
      second = prepare(`${f.ids.vendor}-second`); void second.catch(() => undefined);
      const secondWait = await waitForBlock(f.db, firstWait.pid);
      process.stderr.write(`C2_DUPLICATE_BLOCKING ${JSON.stringify({ owner, first: firstWait, second: secondWait })}\n`);
      await held.release();
      const results = await Promise.allSettled([first, second]);
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor,
        id: { not: f.ids.payout } }, include: { lines: true } });
      const claims = await f.db.payoutOffsetClaim.findMany({ where: { settlementRefundAdjustmentId: source.id } });
      process.stderr.write(`C2_DUPLICATE_RESULT ${JSON.stringify({ owner,
        outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.message)}` : r.status),
        batches: batches.map((b) => [b.status, String(b.netAmount), b.lines.length]),
        claims: claims.map((c) => [c.status, c.reservedAmountMinor]) })}\n`);
      expect(results[0].status).toBe('fulfilled');
      expect(results[1].status).toBe('rejected');
      expect(batches).toHaveLength(1);
      expect(Number(batches[0].netAmount)).toBe(300);
      expect(batches[0].lines).toHaveLength(1);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toMatchObject({ status: 'RESERVED', reservedAmountMinor: 10000,
        vendorId: f.ids.vendor });
    } finally {
      await held.release();
      if (first && second) await Promise.allSettled([first, second]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it.each(['ordinary', 'isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 D6 D8 cancellation first %s payout second', async (owner) => {
    const { cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    const target = await addDraftSale(f);
    const key = owner === 'ordinary' ? 762306 : owner === 'isolated' ? 762307 : 762308;
    const held = await holdAdvisory(f.db, key);
    const dropTrigger = await makePauseTrigger(f.db, 'SettlementApproval', 'id', target.approvalId, 'UPDATE', key);
    let cancellation: Promise<unknown> | undefined;
    let payout: Promise<unknown> | undefined;
    try {
      cancellation = cancelSettlementApproval(target.approvalId, f.adminId); void cancellation.catch(() => undefined);
      const cancellationWait = await waitForBlock(f.db, held.pid);
      payout = owner === 'ordinary'
        ? f.preparePayoutBatch({ vendorId: f.ids.vendor }, f.adminId)
        : owner === 'isolated'
          ? prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`)
          : prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, cancellationWait.pid);
      console.info('B2B3 cancellation blocking', { owner, holder: held.pid, cancellation: cancellationWait, payout: payoutWait });
      await held.release();
      const results = await Promise.allSettled([cancellation, payout]);
      const adjustment = await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } });
      const applications = await f.db.settlementRefundAdjustmentApplication.findMany({ where: { settlementApprovalId: target.approvalId } });
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } },
        include: { lines: true, payoutOffsetClaims: true } });
      console.info('B2B3 cancellation result', { owner,
        outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        applications: applications.map((a) => [a.status, a.amountMinor]),
        batches: batches.map((p) => [p.status, String(p.netAmount), p.payoutOffsetClaims.map((c) => c.reservedAmountMinor)]) });
      expect(results[0].status).toBe('fulfilled');
      expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0, remainingAmountMinor: 10000 });
      expect(applications).toHaveLength(1);
      expect(applications[0].status).toBe('CANCELLED');
      expect(batches.every((p) => p.lines.every((l) => l.settlementApprovalLineId !== target.lineId))).toBe(true);
      expect(batches.every((p) => p.payoutOffsetClaims.every((c) => c.reservedAmountMinor <= 10000))).toBe(true);
      if (owner !== 'ordinary') {
        if (process.env.FIN_HOTFIX_CANDIDATE_C2 === '1') {
          expect(results[1].status).toBe('fulfilled');
          expect(batches).toHaveLength(1);
          expect(Number(batches[0].netAmount)).toBe(300);
          expect(batches[0].payoutOffsetClaims).toHaveLength(1);
          expect(batches[0].payoutOffsetClaims[0]).toMatchObject({ status: 'RESERVED', reservedAmountMinor: 10000 });
        } else {
          if (results[1].status === 'rejected') {
            expect((results[1] as PromiseRejectedResult).reason.code).toBe('P2034');
            expect(batches).toHaveLength(0);
          } else {
            expect(batches).toHaveLength(1);
            expect(batches[0].payoutOffsetClaims).toHaveLength(1);
            const reserved = batches[0].payoutOffsetClaims[0].reservedAmountMinor;
            expect([1200, 10000]).toContain(reserved);
            expect(Number(batches[0].netAmount)).toBe(400 - reserved / 100);
            expect(reserved + adjustment.appliedAmountMinor).toBeLessThanOrEqual(adjustment.originalAmountMinor);
          }
        }
      } else {
        expect(results[1].status).toBe('rejected');
        expect(batches).toHaveLength(0);
      }
    } finally {
      await held.release();
      if (cancellation && payout) await Promise.allSettled([cancellation, payout]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });

  it.each(['ordinary', 'isolated', 'admin'] as const)('FIN-HOTFIX-01B2B3 D7 D8 %s payout first cancellation second', async (owner) => {
    const { approveSettlementApproval, cancelSettlementApproval } = await import('../backend/src/modules/finance/settlement-approval.service.js');
    const { prepareR1PayoutBatch, prepareAdminPayoutBatchWithR1 } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const source = owner === 'ordinary' ? null : (await createPendingAdjustment(f)).source;
    const target = await addDraftSale(f);
    if (owner === 'ordinary') await approveSettlementApproval(target.approvalId, f.adminId);
    const key = owner === 'ordinary' ? 762309 : owner === 'isolated' ? 762310 : 762311;
    const held = await holdAdvisory(f.db, key);
    const dropTrigger = await makePauseTrigger(f.db, 'PayoutBatch', 'vendorId', f.ids.vendor, 'INSERT', key);
    let payout: Promise<unknown> | undefined;
    let cancellation: Promise<unknown> | undefined;
    try {
      payout = owner === 'ordinary'
        ? f.preparePayoutBatch({ vendorId: f.ids.vendor }, f.adminId)
        : owner === 'isolated'
          ? prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`)
          : prepareAdminPayoutBatchWithR1({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-r1`);
      void payout.catch(() => undefined);
      const payoutWait = await waitForBlock(f.db, held.pid);
      cancellation = cancelSettlementApproval(target.approvalId, f.adminId); void cancellation.catch(() => undefined);
      const cancellationWait = await waitForBlock(f.db, payoutWait.pid);
      console.info('B2B3 reverse cancellation blocking', { owner, holder: held.pid, payout: payoutWait, cancellation: cancellationWait });
      await held.release();
      const results = await Promise.allSettled([payout, cancellation]);
      const adjustment = source ? await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } }) : null;
      const batches = await f.db.payoutBatch.findMany({ where: { vendorId: f.ids.vendor, id: { not: f.ids.payout } },
        include: { lines: true, payoutOffsetClaims: true } });
      console.info('B2B3 reverse cancellation result', { owner,
        outcomes: results.map((r) => r.status === 'rejected' ? `${r.status}:${String(r.reason?.code ?? r.reason?.message)}` : r.status),
        adjustment: adjustment && [adjustment.status, adjustment.appliedAmountMinor, adjustment.remainingAmountMinor],
        batches: batches.map((p) => [p.status, String(p.netAmount), p.lines.map((l) => l.settlementApprovalLineId), p.payoutOffsetClaims.map((c) => c.reservedAmountMinor)]) });
      expect(results[0].status).toBe('fulfilled');
      expect(batches).toHaveLength(1);
      if (owner === 'ordinary' && process.env.FIN_HOTFIX_CANDIDATE_C2 !== '1') {
        expect(results[1].status).toBe('rejected');
        expect((results[1] as PromiseRejectedResult).reason.code).toBe('P2034');
      } else expect(results[1].status).toBe('fulfilled');
      const approval = await f.db.settlementApproval.findUniqueOrThrow({ where: { id: target.approvalId } });
      expect(approval.status).toBe(results[1].status === 'fulfilled' ? 'CANCELLED' : 'APPROVED');
      if (source) expect(adjustment).toMatchObject({ status: 'PENDING', appliedAmountMinor: 0, remainingAmountMinor: 10000 });
      if (owner === 'ordinary') {
        expect(Number(batches[0].netAmount)).toBe(488);
        expect(batches[0].lines.map((l) => l.settlementApprovalLineId)).toContain(target.lineId);
        expect(batches[0].payoutOffsetClaims).toHaveLength(0);
        if (results[1].status === 'fulfilled') {
          const { markPayoutBatchReview } = await import('../backend/src/modules/finance/finance.service.js');
          await expect(markPayoutBatchReview(batches[0].id)).rejects.toThrow();
          expect(await f.db.payoutBatch.findUniqueOrThrow({ where: { id: batches[0].id } }))
            .toMatchObject({ status: 'DRAFT' });
        }
      } else {
        expect(Number(batches[0].netAmount)).toBe(388);
        expect(batches[0].payoutOffsetClaims).toHaveLength(1);
        expect(batches[0].payoutOffsetClaims[0]).toMatchObject({ status: 'RESERVED', reservedAmountMinor: 1200 });
      }
    } finally {
      await held.release();
      if (payout && cancellation) await Promise.allSettled([payout, cancellation]);
      await dropTrigger();
      await f.db.$disconnect();
    }
  });
  it('C3 common source lock holds R1 reservation behind an independent source-row owner', async () => {
    const { prepareR1PayoutBatch } = await import('../backend/src/modules/finance/finance.service.js');
    const f = await seedFixture();
    const { source } = await createPendingAdjustment(f);
    let release!: () => void;
    let ready!: (pid: number) => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<number>((resolve) => { ready = resolve; });
    const owner = f.db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT "id" FROM "SettlementRefundAdjustment" WHERE "id" = ${source.id} FOR UPDATE`;
      ready(row.pid);
      await released;
    }, { timeout: 15_000 });
    const ownerPid = await started;
    const preparing = prepareR1PayoutBatch({ vendorId: f.ids.vendor }, f.adminId, `${f.ids.vendor}-source-lock`);
    let blocked: Awaited<ReturnType<typeof blockingRows>>[number] | null = null;
    try {
      blocked = await waitForBlock(f.db, ownerPid);
      expect(blocked.blockers).toContain(ownerPid);
      expect(blocked.query).toContain('SettlementRefundAdjustment');
      process.stderr.write(`C3_SOURCE_LOCK ${JSON.stringify({ ownerPid, blocked })}\n`);
    } finally {
      release();
      await owner;
    }
    try {
      const result = await preparing;
      const batch = await f.db.payoutBatch.findUniqueOrThrow({ where: { id: result.payoutBatchId },
        include: { payoutOffsetClaims: true } });
      expect(Number(batch.netAmount)).toBe(300);
      expect(batch.payoutOffsetClaims).toHaveLength(1);
      expect(batch.payoutOffsetClaims[0]).toMatchObject({ settlementRefundAdjustmentId: source.id,
        reservedAmountMinor: 10000, status: 'RESERVED' });
      expect(await f.db.settlementRefundAdjustment.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ originalAmountMinor: 10000, appliedAmountMinor: 0, remainingAmountMinor: 10000 });
    } finally { await f.db.$disconnect(); }
  });
  it('01B3.2 actual backfill publishes absent source before R1 and duplicate backfill cannot multiply it',async()=>{
    const f=await seedFixture();const seed=await createPendingAdjustment(f,'100.00',false);
    const {prisma}=await import('../backend/src/db/prisma.js');
    const {backfillPendingRefundAdjustments}=await import('../backend/src/modules/finance/settlement-refund-adjustment-eligibility-diagnostics.service.js');
    const {prepareAdminPayoutBatchWithR1}=await import('../backend/src/modules/finance/finance.service.js');
    const {holdBeforeCommit}=await import('../tests/support/financial-correction-lifecycle.js');
    const {waitBlocked,snapshot}=await import('../tests/support/combined-writer-safety.js');
    expect(await f.db.settlementRefundAdjustment.count({where:{vendorId:f.ids.vendor}})).toBe(0);
    const gate=holdBeforeCommit(prisma);const first=backfillPendingRefundAdjustments({vendorId:f.ids.vendor});let duplicate:any,preparing:any;
    try {await gate.ready;duplicate=backfillPendingRefundAdjustments({vendorId:f.ids.vendor});await waitBlocked(f.db,gate.pid());
      preparing=prepareAdminPayoutBatchWithR1({vendorId:f.ids.vendor},f.adminId,`${f.ids.vendor}-backfill-r1`);
      await waitBlocked(f.db,gate.pid(),2);gate.release();const [a,b,payout]=await Promise.all([first,duplicate,preparing]);
      expect(a.summary.failed).toBe(0);expect(b.summary.failed).toBe(0);
      const sources=await f.db.settlementRefundAdjustment.findMany({where:{refundFinanceLedgerEntryId:seed.refundLedgerId},include:{events:true}});
      expect(sources).toHaveLength(1);expect(sources[0]).toMatchObject({originalAmountMinor:10000,appliedAmountMinor:0,remainingAmountMinor:10000});
      expect(sources[0].events.filter(e=>e.eventType==='CREATED')).toHaveLength(1);
      const batch=await f.db.payoutBatch.findUniqueOrThrow({where:{id:payout.id},include:{payoutOffsetClaims:true,lines:true}});
      expect(batch.netAmount.toFixed(2)).toBe('300.00');expect(batch.payoutOffsetClaims).toHaveLength(1);
      expect(batch.payoutOffsetClaims[0]).toMatchObject({settlementRefundAdjustmentId:sources[0].id,reservedAmountMinor:10000,status:'RESERVED'});
      expect(batch.lines.map(l=>l.financeLedgerEntryId)).toEqual([f.ids.futureSale]);
      await snapshot('01B3.2 absent source duplicate backfill and R1 exact conservation');
    }finally{gate.release();gate.restore();await Promise.allSettled([first,duplicate,preparing].filter(Boolean));await f.db.$disconnect();}
  });

  it('01B3.2 production coordination writes a new tuple without Vendor logical changes and rolls back atomically',async()=>{
    const f=await seedFixture();const {coordinateFinancialVendor}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');
    const before=await f.db.vendor.findUniqueOrThrow({where:{id:f.ids.vendor}});
    const [prior]=await f.db.$queryRaw<Array<{xmin:string}>>`SELECT xmin::text AS xmin FROM "Vendor" WHERE "id"=${f.ids.vendor}`;
    await f.db.$transaction(async tx=>{await coordinateFinancialVendor(tx,f.ids.vendor);const [row]=await tx.$queryRaw<Array<{xmin:string}>>`SELECT xmin::text AS xmin FROM "Vendor" WHERE "id"=${f.ids.vendor}`;expect(row.xmin).not.toBe(prior.xmin);expect(await tx.vendor.findUniqueOrThrow({where:{id:f.ids.vendor}})).toEqual(before);});
    const [committed]=await f.db.$queryRaw<Array<{xmin:string}>>`SELECT xmin::text AS xmin FROM "Vendor" WHERE "id"=${f.ids.vendor}`;
    expect(committed.xmin).not.toBe(prior.xmin);
    await expect(f.db.$transaction(async tx=>{await coordinateFinancialVendor(tx,f.ids.vendor);throw new Error('test-only rollback fence');})).rejects.toThrow('test-only rollback fence');
    expect(await f.db.vendor.findUniqueOrThrow({where:{id:f.ids.vendor}})).toEqual(before);
    const [rolledBack]=await f.db.$queryRaw<Array<{xmin:string}>>`SELECT xmin::text AS xmin FROM "Vendor" WHERE "id"=${f.ids.vendor}`;expect(rolledBack.xmin).toBe(committed.xmin);
    const triggers=await f.db.$queryRaw<Array<{tgname:string}>>`SELECT tgname FROM pg_trigger WHERE tgrelid='"Vendor"'::regclass AND NOT tgisinternal`;
    expect(triggers).toEqual([]);const {evidence,snapshot}=await import('../tests/support/combined-writer-safety.js');evidence('01B3.2 physical fence',{prior,committed,rolledBack,triggers});await snapshot('01B3.2 tuple version and rollback');await f.db.$disconnect();
  });

  it('01B3.2 preserved Vendor FOR UPDATE blocks actual FK key-share until financial owner ends',async()=>{
    const f=await seedFixture();const {coordinateFinancialVendor}=await import('../backend/src/modules/finance/financial-vendor-coordination.service.js');
    const {waitBlocked,evidence}=await import('../tests/support/combined-writer-safety.js');
    let release!:()=>void,signal!:(pid:number)=>void;const gate=new Promise<void>(r=>release=r),ready=new Promise<number>(r=>signal=r);
    const owner=f.db.$transaction(async tx=>{await coordinateFinancialVendor(tx,f.ids.vendor);const [row]=await tx.$queryRaw<Array<{pid:number}>>`SELECT pg_backend_pid() AS pid`;signal(row.pid);await gate;});
    const pid=await ready;const child=f.db.userVendorAccess.create({data:{userId:f.adminId,vendorId:f.ids.vendor}});void child.catch(()=>undefined);
    try{const rows=await waitBlocked(f.db,pid);const waiter=rows[0].pid;
      const locks=await f.db.$queryRaw`SELECT locktype,mode,granted,pid,relation::regclass::text AS relation,transactionid::text FROM pg_locks WHERE pid IN (${pid},${waiter}) ORDER BY pid,locktype,mode`;
      evidence('01B3.2 actual FK wait and lock modes',{holder:pid,waiter,rows,locks});
    }finally{release();await owner;}
    const inserted=await child;expect(inserted.vendorId).toBe(f.ids.vendor);expect(inserted.userId).toBe(f.adminId);await f.db.$disconnect();
  });

});
