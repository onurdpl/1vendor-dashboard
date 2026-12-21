import portable from './test/fixtures/recovery-provenance-histories.json';
import {AsyncLocalStorage} from 'node:async_hooks';
import pg from '../backend/node_modules/pg/lib/index.js';
import { observePostgresOperation, observeReplacementBridge, postgresOperationReport, confirmedPostgresAbort } from '../backend/src/db/postgres-operation.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, PrismaClient as GeneratedPrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
class PrismaClient extends GeneratedPrismaClient {
  constructor(options:any={}) { const {datasources,...rest}=options;super({...rest,
    adapter:new PrismaPg({connectionString:datasources?.db?.url??process.env.DATABASE_URL,max:21,connectionTimeoutMillis:5000,idleTimeoutMillis:300000,query_timeout:0}),
    transactionOptions:{maxWait:2000,timeout:5000}}); }
}


const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const suite = databaseUrl ? describe : describe.skip;
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
let databaseMajor=0;
const dayMs = 86_400_000;
const jobEnv = { SETTLEMENT_AUTO_DRAFT_JOB_ENABLED: true, SETTLEMENT_AUTO_DRAFT_JOB_DRY_RUN: false };

suite('FIN-BUG-002 current cancelled scheduled cycle behavior (PostgreSQL 16 or 18)', () => {
  let db: PrismaClient;
  let schedule: typeof import('../backend/src/modules/finance/settlement-schedule.service.js');
  let job: typeof import('../backend/src/modules/finance/settlement-schedule-job.service.js');
  let approval: typeof import('../backend/src/modules/finance/settlement-approval.service.js');
  let replacement: typeof import('../backend/src/modules/finance/settlement-replacement-assessment.service.js');
  let replacementWriter: typeof import('../backend/src/modules/finance/settlement-replacement-writer.service.js');
  let ingestRefund: typeof import('../backend/src/modules/shopify/refund-ingestion.service.js')['ingestVerifiedShopifyRefund'];
  let normalizeRefundEvidence: typeof import('../backend/src/modules/finance/refund-evidence-normalizer.service.js')['normalizeRefundEvidence'];
  let previewCorrection: typeof import('../backend/src/modules/finance/financial-correction-preview.service.js')['previewTerminalFinancialCorrection'];
  let applyCredit: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js')['applyBeforeSettlementFinancialCorrectionCredit'];
  let applyDeduction: typeof import('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js')['applyBeforeSettlementFinancialCorrectionDeduction'];
  let recordDelivery: typeof import('../backend/src/modules/shipping/allocation-delivered-observation.service.js')['recordVerifiedDeliveredObservation'];
  const root = `c5c13214-${process.pid}-${Date.now()}`;
  let sequence = 0;

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    if (process.env.FIN_BUG_002_TEST_DATABASE_ISOLATED !== '1' ||
        target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' ||
        !/^fin_checkpoint_[a-z0-9_]+$/.test(target.pathname.slice(1)) || Number(target.port)!==JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!).port) {
      throw new Error('FIN-BUG-002 requires dedicated local fin_bug_002_validation PostgreSQL.');
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = databaseUrl;
    db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await db.$connect();
    const [identity] = await db.$queryRaw<Array<{ version: string; name: string; owner: string; port: number }>>`
      SELECT current_setting('server_version_num') AS version, current_database() AS name,
        current_user AS owner, inet_server_port() AS port`;
    databaseMajor=Math.floor(Number(identity.version)/10000);expect([16,18]).toContain(databaseMajor);
    expect(identity.name).toBe(databaseName);
    expect(identity.owner).toBe(target.username);
    expect(identity.port).toBe(Number(target.port));
    const [fullIdentity]: any = await db.$queryRaw`SELECT current_database() AS name,current_user AS owner,inet_server_port() AS port,current_setting('data_directory') AS directory,system_identifier::text AS systemid FROM pg_control_system()`;
    expect(fullIdentity).toEqual(JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!));
    console.info('C5C132_IDENTITY',JSON.stringify(fullIdentity));

    [schedule, job, approval, replacement, replacementWriter, { recordVerifiedDeliveredObservation: recordDelivery },
      { ingestVerifiedShopifyRefund: ingestRefund }, { normalizeRefundEvidence },
      { previewTerminalFinancialCorrection: previewCorrection },
      { applyBeforeSettlementFinancialCorrectionCredit: applyCredit },
      { applyBeforeSettlementFinancialCorrectionDeduction: applyDeduction }] = await Promise.all([
      import('../backend/src/modules/finance/settlement-schedule.service.js'),
      import('../backend/src/modules/finance/settlement-schedule-job.service.js'),
      import('../backend/src/modules/finance/settlement-approval.service.js'),
      import('../backend/src/modules/finance/settlement-replacement-assessment.service.js'),
      import('../backend/src/modules/finance/settlement-replacement-writer.service.js'),
      import('../backend/src/modules/shipping/allocation-delivered-observation.service.js'),
      import('../backend/src/modules/shopify/refund-ingestion.service.js'),
      import('../backend/src/modules/finance/refund-evidence-normalizer.service.js'),
      import('../backend/src/modules/finance/financial-correction-preview.service.js'),
      import('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js'),
      import('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js'),
    ]);
  });

  afterEach(async () => {
    vi.useRealTimers();
    // Immutable delivery observations and their parents stay until this dedicated DB is disposed.
    await db.vendorFinancialProfile.updateMany({ where: { vendorId: { startsWith: root } }, data: { active: false } });
  });

  afterAll(async () => {
    await db?.$disconnect();
    const { prisma } = await import('../backend/src/db/prisma.js');
    await prisma.$disconnect();
  });

  async function fixture() {
    const id = `${root}-${++sequence}`;
    const vendorId = `${id}-vendor`;
    const orderId = `${id}-order`;
    const allocationId = `${id}-allocation`;
    const executionId = `${id}-execution`;
    const shipmentReference = `${id}-shipment`;
    const ledgerId = `${id}-sale`;
    await db.vendor.create({ data: { id: vendorId, name: vendorId } });
    await db.vendorFinancialProfile.create({ data: {
      vendorId, settlementDelayDays: 0, settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY', autoSettlementDraftEnabled: true,
    } });
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${orderId}`,
      sourceShopifyOrderNumber: `#${orderId}`,
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${orderId}`,
      originalVendorId: vendorId, assignedVendorId: vendorId,
      outboundMethodSnapshot: 'KARGONOMI', fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered',
    } });
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId, vendorId, provider: 'KARGONOMI',
      providerShipmentId: shipmentReference, shipmentStatus: 'DELIVERED', requestSnapshot: {},
    } });
    const observation = await recordDelivery({
      allocationId,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference: shipmentReference },
    }, db as never);
    expect(observation).toMatchObject({
      vendorAllocationId: allocationId, outboundMethod: 'KARGONOMI',
      shipmentExecutionId: executionId, sourceReference: shipmentReference,
    });
    await db.fulfillment.create({ data: {
      id: `${id}-fulfillment`, vendorAllocationId: allocationId,
      fulfillmentStatus: 'Delivered', shipmentUpdatedAt: new Date(),
    } });
    await db.financeLedgerEntry.create({ data: {
      id: ledgerId, vendorAllocationId: allocationId, vendorId, entryType: 'sale', amount: '200.00',
      payoutStatus: 'PENDING', settlementStatus: 'PENDING',
      commissionPercentSnapshot: '10.00', commissionVatPercentSnapshot: '20.00',
      settlementDelayDaysSnapshot: 0,
    } });

    const observedAt = observation.firstObservedDeliveredAt;
    const runDate = new Date(Date.UTC(observedAt.getUTCFullYear(), observedAt.getUTCMonth(), observedAt.getUTCDate()));
    runDate.setUTCDate(runDate.getUTCDate() + ((3 - runDate.getUTCDay() + 7) % 7 || 7) + (sequence - 1) * 7);
    // JobRun.runDate is globally unique; keep reruns against this disposable DB independent.
    while (await db.settlementScheduleJobRun.findUnique({ where: { runDate } })) {
      runDate.setUTCDate(runDate.getUTCDate() + 7);
    }
    const runDateKey = runDate.toISOString().slice(0, 10);
    const periodEnd = new Date(runDate.getTime() + dayMs - 1);
    const cycleKey = `scheduled-settlement:${vendorId}:${runDateKey}`;
    expect(observedAt.getTime()).toBeLessThanOrEqual(periodEnd.getTime());
    // Another fixture may be created while this suite models a later run date.
    // The authoritative delivery observation, not that simulated clock, anchors eligibility.
    expect(runDate.getTime()).toBeGreaterThan(observedAt.getTime());
    return { vendorId, allocationId, ledgerId, observedAt, runDate, runDateKey, periodEnd, cycleKey };
  }

  function afterRunDate(runDate: Date) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(runDate.getTime() + dayMs + 1_000));
  }

  async function holdVendorLock(vendorId: string) {
    let signalAcquired!: () => void;
    let release!: () => void;
    const acquired = new Promise<void>((resolve) => { signalAcquired = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const blocker = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id" = ${vendorId} FOR UPDATE`;
      signalAcquired();
      await released;
    }, { timeout: 10_000 });
    await acquired;
    return { release: async () => { release(); await blocker; } };
  }

  async function waitForCancellationLockWaits(count: number) {
    let observed = 0;
    const deadline = performance.now() + 3_000;
    while (performance.now() < deadline) {
      const [activity] = await db.$queryRaw<Array<{ blocked: bigint }>>`
        SELECT count(*)::bigint AS "blocked" FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock' AND query LIKE '%"Vendor"%FOR UPDATE%'
      `;
      observed = Number(activity.blocked);
      if (observed >= count) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    expect(observed).toBeGreaterThanOrEqual(count);
  }

  async function cancelledFixture() {
    const f = await fixture();
    afterRunDate(f.runDate);
    const created = await schedule.createSettlementScheduleDrafts({ runDate: f.runDateKey, vendorId: f.vendorId,
      confirmAutoSettlementDrafts: true });
    expect(created.summary.created).toBe(1);
    const originalId = created.createdDrafts[0].settlementApprovalId;
    await approval.cancelSettlementApproval(originalId, `${f.vendorId}-admin`);
    return { ...f, originalId };
  }

  async function ingestAcceptedTestRefund(f: Awaited<ReturnType<typeof cancelledFixture>>, suffix: string,
    amount: string, lineAmount = amount, diagnostic?: {
      alignLedgerCreatedAt?: boolean;
      alignLedgerCreatedAtBeforeCommit?: boolean;
      beforeAlignment?: (evidence: { refundFinanceLedgerEntryId: string; refundRecordId: string;
        capturedAt: Date }) => Promise<void>;
    }) {
    const order = await db.shopifyOrder.findUniqueOrThrow({ where: { id: f.allocationId.replace(/-allocation$/, '-order') } });
    const lineId = `${f.allocationId}-line`;
    await db.shopifyOrderLineItem.upsert({ where: { shopifyOrderId_sourceLineItemId: {
      shopifyOrderId: order.id, sourceLineItemId: lineId,
    } }, update: {}, create: { id: lineId, shopifyOrderId: order.id, sourceLineItemId: lineId,
      sku: `${f.allocationId}-sku`, quantity: 2, unitPrice: '100.00' } });
    await db.vendorAllocationLineItem.upsert({ where: { vendorAllocationId_shopifyLineItemId: {
      vendorAllocationId: f.allocationId, shopifyLineItemId: lineId,
    } }, update: {}, create: { vendorAllocationId: f.allocationId, shopifyLineItemId: lineId,
      quantity: 2, lineAmount: '200.00' } });
    const refundId = `gid://shopify/Refund/${f.allocationId}-${suffix}`;
    const refundLineId = `${f.allocationId}-${suffix}-refund-line`;
    const transactionGid = `gid://shopify/OrderTransaction/${f.allocationId}-${suffix}`;
    const result = await db.$transaction(async (tx) => {
      const ingestion = await ingestRefund({
        transactionClient: tx,
        payload: { id: refundId, order_id: order.sourceShopifyOrderId,
          refund_line_items: [{ id: refundLineId, line_item_id: lineId, quantity: 1, subtotal: lineAmount,
            line_item: { id: lineId, sku: `${f.allocationId}-sku`, title: 'Synthetic test line' } }] },
        monetaryEvidence: { sourceShopifyRefundId: refundId, classification: 'MONETARY_REFUND',
          monetaryRefundAmount: amount, currency: 'TRY', reasonCode: 'monetary_refund_verified', sanitizedWarnings: [],
          selectedTransactions: [{ transactionGid, kind: 'REFUND', status: 'SUCCESS', amount, currency: 'TRY' }] },
        canonicalEvidence: { evidenceSource: 'mock', sourceShopifyRefundId: refundId,
          sourceShopifyOrderId: order.sourceShopifyOrderId, monetaryClassification: 'MONETARY_REFUND',
          refundTotalAmount: amount, refundCurrency: 'TRY',
          selectedTransactions: [{ transactionGid, kind: 'REFUND', status: 'SUCCESS', amount, currency: 'TRY' }],
          lines: [{ sourceRefundLineItemId: refundLineId, sourceLineItemId: lineId,
            sku: `${f.allocationId}-sku`, quantity: 1, quantityProvenance: 'OBSERVED_VALID',
            subtotalAmount: lineAmount, subtotalAmountProvenance: 'OBSERVED', subtotalCurrency: 'TRY' }] },
        canonicalFinancialStatus: 'PARTIALLY_REFUNDED', targetVendorAllocationId: f.allocationId,
      });
      if (diagnostic?.alignLedgerCreatedAtBeforeCommit) {
        // The simulated application clock is ahead of PostgreSQL's real clock.
        // Keep the synthetic ledger and accepted snapshot coherent before either
        // becomes visible to the concurrent approval transaction.
        const accepted = await tx.refundEvidenceSnapshot.findUniqueOrThrow({ where: {
          sourceShopifyRefundId_vendorAllocationId: {
            sourceShopifyRefundId: refundId, vendorAllocationId: f.allocationId,
          },
        } });
        await tx.financeLedgerEntry.update({ where: { id: accepted.refundFinanceLedgerEntryId },
          data: { createdAt: accepted.capturedAt } });
      }
      return ingestion;
    });
    expect(result).toMatchObject({ ok: true, processingStatus: 'processed', refundAllocationCount: 1 });
    const evidence = await db.refundEvidenceSnapshot.findUniqueOrThrow({ where: {
      sourceShopifyRefundId_vendorAllocationId: { sourceShopifyRefundId: refundId, vendorAllocationId: f.allocationId },
    } });
    expect(evidence).toMatchObject({ historicalEconomicVendorId: f.vendorId,
      historicalSaleFinanceLedgerEntryId: f.ledgerId, evidenceSource: 'mock' });
    await diagnostic?.beforeAlignment?.(evidence);
    if (diagnostic?.alignLedgerCreatedAt === false) return evidence;
    // PostgreSQL's default now() is not controlled by Vitest's simulated post-cutoff
    // application clock. Align this synthetic ledger creation time with the event
    // time persisted by the real ingestion service; do not edit accepted evidence.
    if (!diagnostic?.alignLedgerCreatedAtBeforeCommit) {
      await db.financeLedgerEntry.update({ where: { id: evidence.refundFinanceLedgerEntryId },
        data: { createdAt: evidence.capturedAt } });
    }
    expect(await db.financeLedgerEntry.findUniqueOrThrow({ where: { id: evidence.refundFinanceLedgerEntryId } }))
      .toMatchObject({ vendorId: f.vendorId, vendorAllocationId: f.allocationId,
        entryType: 'refund', createdAt: evidence.capturedAt });
    return evidence;
  }

  async function applyCorrectionFromAcceptedEvidence(f: Awaited<ReturnType<typeof cancelledFixture>>,
    evidence: Awaited<ReturnType<typeof ingestAcceptedTestRefund>>, acceptedAmount: string,
    incomingLineAmount: string, direction: 'credit' | 'deduction', suffix: string) {
    const id = `${f.vendorId}-${direction}-correction`;
    const actorUserId = `${id}-admin`;
    await db.user.create({ data: { id: actorUserId, email: `${id}@example.test`, name: 'Synthetic finance admin',
      role: 'ADMIN', passwordHash: 'test-only' } });
    const incoming = normalizeRefundEvidence({
      sourceShopifyRefundId: evidence.sourceShopifyRefundId,
      sourceShopifyOrderId: evidence.sourceShopifyOrderId,
      vendorAllocationId: f.allocationId, monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: acceptedAmount, currency: 'TRY',
      transactions: [{ transactionGid: `gid://shopify/OrderTransaction/${f.allocationId}-${suffix}`,
        kind: 'REFUND', status: 'SUCCESS', amount: acceptedAmount, currency: 'TRY' }],
      refundLines: [{ sourceLineItemId: `${f.allocationId}-line`, quantity: 1,
        subtotalAmount: incomingLineAmount, currency: 'TRY' }],
      historicalEconomicVendorId: f.vendorId, historicalSaleFinanceLedgerEntryId: f.ledgerId,
      supersededSaleLedgerIds: [],
    });
    await db.refundTerminalEvidenceReview.create({ data: {
      id, sourceShopifyRefundId: evidence.sourceShopifyRefundId,
      sourceShopifyOrderId: evidence.sourceShopifyOrderId,
      vendorAllocationId: f.allocationId, terminalRefundFinanceLedgerEntryId: evidence.refundFinanceLedgerEntryId,
      refundRecordId: evidence.refundRecordId, economicVendorId: f.vendorId, storedEvidenceSnapshotId: evidence.id,
      dedupeKey: `${id}-dedupe`, conflictCategory: 'financial_evidence_conflict',
      storedEvidenceHash: evidence.evidenceHash, incomingEvidenceHash: incoming.evidenceHash,
      conflictSummaryJson: {}, status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED',
    } });
    await db.refundTerminalConflictEvidence.create({ data: {
      id: `${id}-incoming`, reviewId: id, sourceShopifyRefundId: evidence.sourceShopifyRefundId,
      sourceShopifyOrderId: evidence.sourceShopifyOrderId, vendorAllocationId: f.allocationId,
      economicVendorId: f.vendorId, historicalSaleFinanceLedgerEntryId: f.ledgerId,
      supersededSaleLedgerIdsJson: [], refundTotalAmount: acceptedAmount, currency: 'TRY',
      normalizedEvidenceJson: incoming.normalizedEvidenceJson, evidenceHash: incoming.evidenceHash,
      hashAlgorithm: incoming.hashAlgorithm, evidenceVersion: incoming.evidenceVersion,
      normalizationVersion: incoming.normalizationVersion,
    } });
    await db.refundTerminalEvidenceReviewEvent.create({ data: { id: `${id}-resolved`, reviewId: id,
      eventType: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED', actorUserId } });
    const preview = await previewCorrection(id, db as never);
    const applied = direction === 'credit'
      ? await applyCredit({ reviewId: id, previewFingerprint: preview.previewFingerprint, actorUserId,
        reason: 'Synthetic corrected refund evidence' }, db as never)
      : await applyDeduction({ reviewId: id, previewFingerprint: preview.previewFingerprint, actorUserId,
        reason: 'Synthetic corrected refund evidence' }, db as never);
    return applied;
  }

  async function addEligiblePostCutoffSale(f: Awaited<ReturnType<typeof cancelledFixture>>, amount: string,
    suffix = 'later-sale') {
    const id = `${f.vendorId}-${suffix}`;
    const orderId = `${id}-order`;
    const allocationId = `${id}-allocation`;
    const executionId = `${id}-execution`;
    const sourceReference = `${id}-shipment`;
    await db.shopifyOrder.create({ data: { id: orderId,
      sourceShopifyOrderId: `gid://shopify/Order/${orderId}`, sourceShopifyOrderNumber: `#${orderId}` } });
    await db.vendorAllocation.create({ data: { id: allocationId, sourceShopifyOrderId: orderId,
      sourceShopifyOrderNumber: `#${orderId}`, originalVendorId: f.vendorId, assignedVendorId: f.vendorId,
      outboundMethodSnapshot: 'KARGONOMI', fulfillmentStatus: 'Fulfilled', shippingStatus: 'Delivered' } });
    await db.shipmentExecution.create({ data: { id: executionId, allocationId, vendorId: f.vendorId,
      provider: 'KARGONOMI', providerShipmentId: sourceReference, shipmentStatus: 'DELIVERED', requestSnapshot: {} } });
    const observation = await recordDelivery({ allocationId,
      source: { method: 'KARGONOMI', shipmentExecutionId: executionId, sourceReference } }, db as never);
    expect(observation).toMatchObject({ vendorAllocationId: allocationId, shipmentExecutionId: executionId,
      sourceReference });
    await db.fulfillment.create({ data: { id: `${id}-fulfillment`, vendorAllocationId: allocationId,
      fulfillmentStatus: 'Delivered', shipmentUpdatedAt: new Date() } });
    await db.financeLedgerEntry.create({ data: { id, vendorAllocationId: allocationId, vendorId: f.vendorId,
      entryType: 'sale', amount, payoutStatus: 'PENDING', settlementStatus: 'PENDING',
      commissionPercentSnapshot: '10.00', commissionVatPercentSnapshot: '20.00',
      settlementDelayDaysSnapshot: 0, createdAt: new Date() } });
    return id;
  }

  async function financeWriteFootprint(vendorId: string) {
    const [approvals, lines, ledgers, adjustments, applications, corrections, balanceEvents, payouts] = await Promise.all([
      db.settlementApproval.count({ where: { vendorId } }),
      db.settlementApprovalLine.count({ where: { settlementApproval: { vendorId } } }),
      db.financeLedgerEntry.count({ where: { vendorId } }),
      db.settlementRefundAdjustment.count({ where: { vendorId } }),
      db.settlementRefundAdjustmentApplication.count({ where: { settlementApproval: { vendorId } } }),
      db.financialCorrectionAuthority.count({ where: { vendorId } }),
      db.vendorBalanceEvent.count({ where: { vendorId } }),
      db.payoutBatch.count({ where: { vendorId } }),
    ]);
    return { approvals, lines, ledgers, adjustments, applications, corrections, balanceEvents, payouts };
  }

  async function replacementRequest(f: Awaited<ReturnType<typeof cancelledFixture>>, suffix: string) {
    const adminUserId = `${f.vendorId}-replacement-admin`;
    await db.user.upsert({ where: { id: adminUserId }, update: {}, create: {
      id: adminUserId, email: `${adminUserId}@example.test`, name: 'Replacement test Admin',
      role: 'ADMIN', passwordHash: 'test-only',
    } });
    return { originalSettlementApprovalId: f.originalId, vendorId: f.vendorId,
      requestId: `${f.vendorId}-${suffix}`, adminUserId, reason: 'Rebuild cancelled draft with verified sources' };
  }


  const helperFixture=new AsyncLocalStorage<any>();const helperPlans=new Map<string,number>();let helperSetup:any=null,helperStart:any=null,helperCorruptOuter=false,helperTerminateOuter=false;let helperMode='before-read',helperFinish:any=null;let lastCanonicalError:any=null;let mutationGate:any=null;
  let payoutHook:any=null;let internal:any,worker:any,sweep:any,reconcile:any,prisma:any;let afterHeader:any=null,afterAttemptRead:any=null,afterSource:any=null,beforeCommit:any=null,beforeOutcomeWrite:any=null;let barrierConflict=false,failRetirement=false,dropBarrierResponse=false;
  let spy:any,records:any[]=[],watch=new Map<string,string>(),counts=new Map<string,number>();
  let onUpdate:((id:string,tx:any,rec:any)=>Promise<void>)|null=null;
  let rawConflicts=new Map<string,number>();
  let deadlocks=new Map<string,number>(),rawDeadlocks=new Map<string,number>();
  let failStarted=0;
  let conflicts=new Map<string,number>(),divideErrorId='',failFailureOutcome=0,failApprovedOutcome=0,dropResponseId='',dropCount=0;
  const seen=new Set<string>();
  function errorData(e:any){return {name:e?.name,constructor:e?.constructor?.name,clientVersion:e?.clientVersion,code:e?.code,message:e?.message,meta:e?.meta,ownProperties:e?Object.getOwnPropertyNames(e):[],ownSymbols:e?Object.getOwnPropertySymbols(e).map(String):[],cause:e?.cause,prototypeProperties:e?Object.getOwnPropertyNames(Object.getPrototypeOf(e)):[]};}
  beforeAll(async()=>{
    ({prisma}=await import('../backend/src/db/prisma.js'));
    ({approveSettlementDraftInternally:internal,reconcileAutomaticApprovalAttempt:reconcile}=await import('../backend/src/modules/finance/settlement-auto-approval.service.js'));
    ({runAutomaticSettlementApprovalWorker:worker}=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js'));
    ({runAutomaticSettlementApprovalSweep:sweep}=await import('../backend/src/modules/finance/settlement-auto-approval-scheduler.service.js'));
  });
  beforeEach(()=>{
    mutationGate=null;helperMode='before-read';helperFinish=null;helperSetup=null;helperStart=null;helperCorruptOuter=false;helperTerminateOuter=false;helperPlans.clear();lastCanonicalError=null;payoutHook=null;afterHeader=null;afterAttemptRead=null;afterSource=null;beforeCommit=null;beforeOutcomeWrite=null;barrierConflict=false;failRetirement=false;dropBarrierResponse=false;deadlocks=new Map();rawDeadlocks=new Map();failStarted=0;records=[];watch=new Map();counts=new Map();conflicts=new Map();onUpdate=null;divideErrorId='';failFailureOutcome=0;failApprovedOutcome=0;dropResponseId='';dropCount=0;
    expect(vi.isMockFunction(prisma.$transaction)).toBe(false);const original=prisma.$transaction.bind(prisma);
    function mark(rec:any,id:string){if(rec.configuredIsolation!=='Serializable'){if(watch.has(id))rec.readonlyLookupId=id;return;}if(rec.canonicalOwner&&watch.has(id)&&!rec.canonicalId){rec.canonicalId=id;counts.set(id,(counts.get(id)||0)+1);}}
    spy=vi.spyOn(prisma,'$transaction').mockImplementation((async(fn:any,options:any)=>{
      if(typeof fn!=='function')return original(fn,options);
      const rec:any={sequence:records.length+1,helperOwner:String(fn).includes('verifyReplacementLateRefundBridges')&&!String(fn).includes('replacementLocator'),canonicalOwner:String(fn).includes('replacementLocator'),barrierOwner:String(fn).includes('terminalFingerprint'),configuredIsolation:options?.isolationLevel,actions:[]};records.push(rec);if(rec.helperOwner&&helperSetup)await helperSetup(rec);
      return original(async(tx:any)=>{
        const [runtime]=await tx.$queryRaw`SELECT pg_backend_pid() AS pid,current_setting('transaction_isolation') AS isolation,pg_current_snapshot()::text AS snapshot`;
        rec.runtime=runtime;if(rec.helperOwner&&helperStart)await helperStart(rec,tx);if(options?.isolationLevel)expect(runtime.isolation).toBe(({Serializable:'serializable',ReadCommitted:'read committed',RepeatableRead:'repeatable read'} as any)[options.isolationLevel]);
        const proxy=new Proxy(tx,{get(target,key){
          if(key==='$queryRaw')return async(...args:any[])=>{const sql=String(args[0]?.sql??(Array.isArray(args[0])?args[0].join(''):args[0]));const values=Array.isArray(args[0])?args.slice(1):(args[0]?.values??args.slice(1));
            if(rec.barrierOwner&&barrierConflict&&sql.includes('FOR UPDATE')){barrierConflict=false;await db.$executeRaw`UPDATE "Vendor" SET "name"="name" WHERE "id"=${values[0]}`;}

            if(sql.includes('"Vendor"')&&sql.includes('FOR UPDATE'))for(const [id,vendor] of watch)if(values.includes(vendor)){mark(rec,id);rec.actions.push({kind:'Vendor FOR UPDATE',id});}

            if(rec.canonicalOwner&&sql.includes('"Vendor"')&&sql.includes('FOR UPDATE')){
              for(const [id,vendor] of watch)if(values.includes(vendor)&&(rawConflicts.get(id)||0)>0){
                rawConflicts.set(id,rawConflicts.get(id)!-1);let release!:()=>void,acquired!:()=>void;const ready=new Promise<void>(r=>acquired=r),gate=new Promise<void>(r=>release=r);
                const holder=db.$transaction(async h=>{await h.$executeRaw`UPDATE "Vendor" SET "name"="name" WHERE "id"=${vendor}`;acquired();await gate;},{timeout:10000});await ready;
                const query=target.$queryRaw(...args);void query.catch(()=>{});
                try{await vi.waitFor(async()=>{const blocked=await db.$queryRaw`SELECT pid,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%"Vendor"%FOR UPDATE%'`;expect(blocked.length).toBeGreaterThan(0);console.info('C5C13_RAW_EXHAUST_WAIT',JSON.stringify(blocked));},{timeout:2000,interval:20});release();await holder;rec.actions.push({kind:'actual Vendor version lock40001',id});return await query;}finally{release();await Promise.allSettled([holder,query]);}
              }
            }
            return target.$queryRaw(...args);
          };
          if(key==='settlementAutoApprovalAttemptEvent')return new Proxy(target.settlementAutoApprovalAttemptEvent,{get(delegate,method){if(method==='create')return async(args:any)=>{const r=await delegate.create(args);if(mutationGate)await mutationGate(args,rec);return r;};return Reflect.get(delegate,method);}});
          if(key==='payoutBatch')return new Proxy(target.payoutBatch,{get(delegate,method){if(method==='create'&&payoutHook)return (args:any)=>payoutHook(tx,rec,delegate,args);return Reflect.get(delegate,method);}});
          if(['settlementApproval','settlementAutoApprovalAttempt','settlementRefundAdjustment'].includes(String(key)))return new Proxy((target as any)[key],{get(delegate,method){
            if(key==='settlementAutoApprovalAttempt'&&method==='findUnique')return async(args:any)=>{const row=await delegate.findUnique(args);if(rec.canonicalOwner&&afterAttemptRead)await afterAttemptRead(row,tx,rec);return row;};
            if(key==='settlementAutoApprovalAttempt'&&method==='create')return async(args:any)=>{if(failStarted>0){failStarted--;throw new Error('C5C13_BEFORE_STARTED_WRITE');}return delegate.create(args);};
            if(key==='settlementApproval'&&method==='findUnique')return async(args:any)=>{if(args.include?.lines)mark(rec,args.where.id);return delegate.findUnique(args);};
            if(key==='settlementApproval'&&method==='update')return async(args:any)=>{
              if(args.data.status==='APPROVED'){
                const id=args.where.id;mark(rec,id);rec.actions.push({kind:'approval UPDATE reached',id});if((deadlocks.get(id)||0)>0)await acquireDeadlockCompetitor(id,rec);if(onUpdate)await onUpdate(id,tx,rec);
                if((conflicts.get(id)||0)>0){conflicts.set(id,conflicts.get(id)!-1);await db.$executeRaw`UPDATE "SettlementApproval" SET "updatedAt"="updatedAt" WHERE "id"=${id}`;rec.actions.push({kind:'test fixture concurrent row-version update',id});}
                if(divideErrorId===id){divideErrorId='';await tx.$queryRaw`SELECT 1 / 0`;}
                if((deadlocks.get(id)||0)>0)return await deadlockAttemptWrite(id,tx,delegate,args,rec);
              }
              const result=await delegate.update(args);if(args.data.status==='APPROVED'&&afterHeader)await afterHeader(args.where.id,tx,rec);return result;
            };
            if(key==='settlementAutoApprovalAttempt'&&method==='update')return async(args:any)=>{
              if(rec.canonicalOwner&&args.data.outcome==='APPROVED'&&(deadlocks.get(rec.canonicalId)||0)>0){return await deadlockAttemptWrite(rec.canonicalId,tx,delegate,args,rec);}
              rec.actions.push({kind:'attempt outcome write',id:args.where.id,outcome:args.data.outcome});if(beforeOutcomeWrite)await beforeOutcomeWrite(args,tx,rec);
              if(args.data.outcome==='APPROVED'&&failApprovedOutcome>0){failApprovedOutcome--;throw new Error('C5C1_APPROVED_OUTCOME_WRITE_FAILURE');}
              if(args.data.outcome==='TECHNICAL_FAILURE'&&failFailureOutcome>0){failFailureOutcome--;throw new Error('C5C1_FAILURE_OUTCOME_RECORDING_FAILURE');}
              return delegate.update(args);
            };
            if(key==='settlementRefundAdjustment'&&method==='upsert')return async(args:any)=>{const r=await delegate.upsert(args);rec.actions.push({kind:'adjustment upsert inside canonical',id:r.id,ledger:r.refundFinanceLedgerEntryId});if(rec.canonicalOwner&&afterSource)await afterSource(r,tx,rec);return r;};
            return Reflect.get(delegate,method);
          }});
          return Reflect.get(target,key);
        }});const value=await fn(proxy);if(rec.helperOwner&&helperFinish)await helperFinish(rec,tx);if(rec.canonicalOwner&&beforeCommit)await beforeCommit(tx,rec);return value;
      },options).then(async(value:any)=>{
        rec.transactionResult='committed';if(rec.canonicalOwner&&process.env.C5C1331_PHASE==='produce'&&process.env.C5C1331_MODE==='commit'){const state=await snapshot(watch.get(rec.canonicalId)!);expect(state.approvals.find((a:any)=>a.id===rec.canonicalId).status).toBe('APPROVED');console.info('INTERRUPTION_GATE',JSON.stringify({mode:'commit',independentlyVerifiedSuccess:true}));await new Promise<void>(()=>{});}if(process.env.C5C1331_PHASE==='retire'&&rec.barrierOwner){console.info('HANDOFF_GATE');await new Promise<void>(()=>{});}if(process.env.C5C1331_PHASE==='claim'&&String(fn).includes('INTERRUPTION_CONTINUATION_V1')){console.info('HANDOFF_GATE');await new Promise<void>(()=>{});}if(rec.barrierOwner&&dropBarrierResponse){dropBarrierResponse=false;throw new Error('C5C13211_KNOWN_COMMITTED_BARRIER_RESPONSE_LOSS');}
        if(rec.canonicalId===dropResponseId&&dropCount===0){dropCount++;const state=await snapshot(watch.get(rec.canonicalId)!);rec.knownCommittedState={approval:state.approvals.find((a:any)=>a.id===rec.canonicalId),attempts:state.attempts};throw new Error('C5C1_KNOWN_POST_COMMIT_RESPONSE_LOSS');}
        return value;
      },async(error:any)=>{if(rec.helperOwner&&helperTerminateOuter){const main=records.filter(r=>r.canonicalOwner&&r.runtime).at(-1);await db.$queryRaw`SELECT pg_terminate_backend(${main.runtime.pid}) AS terminated`;}rec.transactionResult='rolled back';rec.error=errorData(error);if(rec.canonicalOwner){lastCanonicalError=error;if(helperCorruptOuter)throw new Error('UNRELATED_OUTER_APPLICATION_FAILURE');}throw error;});
    }) as any);
  });
  async function snapshot(vendorId:string){const reader=new PrismaClient({datasources:{db:{url:databaseUrl}}});try{return await reader.$transaction(async tx=>({
    vendor:await tx.vendor.findUniqueOrThrow({where:{id:vendorId}}),
    approvals:await tx.settlementApproval.findMany({where:{vendorId},include:{lines:true},orderBy:{id:'asc'}}),
    sources:await tx.settlementRefundAdjustment.findMany({where:{vendorId},include:{applications:true,events:true},orderBy:{id:'asc'}}),
    claims:await tx.payoutOffsetClaim.findMany({where:{vendorId},include:{events:true},orderBy:{id:'asc'}}),
    payouts:await tx.payoutBatch.findMany({where:{vendorId},include:{lines:true},orderBy:{id:'asc'}}),
    debt:await tx.vendorBalanceEvent.findMany({where:{vendorId},orderBy:{id:'asc'}}),
    ledgers:await tx.financeLedgerEntry.findMany({where:{vendorId},orderBy:{id:'asc'}}),
    evidence:await tx.refundEvidenceSnapshot.findMany({where:{historicalEconomicVendorId:vendorId},orderBy:{id:'asc'}}),
    attempts:await tx.settlementAutoApprovalAttempt.findMany({where:{vendorId},include:{events:{orderBy:[{createdAt:'asc'},{id:'asc'}]}},orderBy:{id:'asc'}}),
    operational:await tx.settlementAutoApprovalOperationalError.findMany({where:{vendorId},orderBy:{id:'asc'}}),
  }),{isolationLevel:'RepeatableRead'});}finally{await reader.$disconnect();}}
  function safe(s:any){
    for(const a of s.approvals){expect(a.vendorId).toBe(s.vendor.id);expect(a.currency).toBe('TRY');expect(a.netPayableMinor).toBe(a.lines.reduce((n:number,l:any)=>n+l.payableImpactMinor,0));}
    for(const a of s.sources){const claims=s.claims.filter((c:any)=>c.settlementRefundAdjustmentId===a.id);expect(a.originalAmountMinor).toBe(a.appliedAmountMinor+a.remainingAmountMinor);expect(a.appliedAmountMinor+claims.filter((c:any)=>c.status==='RESERVED').reduce((n:number,c:any)=>n+c.reservedAmountMinor,0)).toBeLessThanOrEqual(a.originalAmountMinor);expect(a.applications.filter((x:any)=>x.status==='ACTIVE').reduce((n:number,x:any)=>n+x.amountMinor,0)+claims.filter((c:any)=>c.status==='FINALIZED').reduce((n:number,c:any)=>n+c.reservedAmountMinor,0)).toBe(a.appliedAmountMinor);
      const evidence=s.evidence.find((e:any)=>e.refundFinanceLedgerEntryId===a.refundFinanceLedgerEntryId);expect(evidence).toMatchObject({historicalEconomicVendorId:s.vendor.id,currency:a.currencyCode,refundRecordId:a.refundRecordId});}
    expect(s.payouts).toHaveLength(0);expect(s.claims).toHaveLength(0);expect(s.debt).toHaveLength(0);
    for(const a of s.attempts)if(a.outcome==='APPROVED'){expect(s.approvals.find((x:any)=>x.id===a.settlementApprovalId)).toMatchObject({successfulAutoApprovalAttemptId:a.id,approvedBy:'system:settlement_auto_approval'});expect(a.events.filter((x:any)=>x.outcome==='APPROVED')).toHaveLength(1);}
  }
  async function checkpoint(label:string,vendorId:string){const s=await snapshot(vendorId);safe(s);console.info('C5C1_CHECKPOINT',JSON.stringify({label,state:s}));return s;}
  afterEach(async(ctx)=>{try{
    const vendors=await db.vendor.findMany({where:{id:{startsWith:root}},select:{id:true}});for(const v of vendors.filter(v=>!seen.has(v.id))){await checkpoint(ctx.task.name,v.id);seen.add(v.id);}
    console.info('C5C1_TRANSACTIONS',JSON.stringify({test:ctx.task.name,records,counts:Object.fromEntries(counts)}));
  }finally{spy?.mockRestore();onUpdate=null;}});
  async function normal(){const f=await fixture();afterRunDate(f.runDate);const draft=await approval.createAdminManualDraftApproval({vendorId:f.vendorId});watch.set(draft.id,f.vendorId);return {...f,id:draft.id};}
  async function replacementTwo(){const f=await cancelledFixture();vi.setSystemTime(new Date(f.periodEnd.getTime()+dayMs));const one=await ingestAcceptedTestRefund(f,'c5c1-one','10.00');const two=await ingestAcceptedTestRefund(f,'c5c1-two','15.00');const created=await replacementWriter.createControlledSettlementReplacementDraft(await replacementRequest(f,'c5c1-retry'));const id=created.replacementSettlementApprovalId;watch.set(id,f.vendorId);return {...f,id,refunds:[one,two]};}
  function input(f:any,suffix:string){return {settlementApprovalId:f.id,expectedVendorId:f.vendorId,attemptId:`${f.id}-${suffix}`};}
  function gates(ids:string[]){let ready!:()=>void;const both=new Promise<void>(r=>ready=r);const releases=new Map<string,()=>void>();const waits=new Map(ids.map(id=>[id,new Promise<void>(r=>releases.set(id,r))]));let arrived=0;const hit=new Set<string>();onUpdate=async(id,tx,rec)=>{if(!waits.has(id)||hit.has(id))return;hit.add(id);if(++arrived===ids.length)ready();await waits.get(id);};return {both,releases};}
  async function waitBoth(p:Promise<void>){await Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(new Error('C5C1_EXPECTED_BARRIER_NOT_REACHED')),3000))]);}
  async function repeatedSweep(vendorIds:string[],label:string){const first=await sweep({vendorIds});const second=await sweep({vendorIds});console.info('C5C1_SWEEPS',JSON.stringify({label,first,second}));return {first,second};}



  const variant=process.env.C5C131_VARIANT!;
  const opponent=new Map<string,any>();
  async function waitLock(pid:number){await vi.waitFor(async()=>{const rows=await db.$queryRaw`SELECT pid,state,wait_event_type,query,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid=${pid}`;expect(rows[0]?.wait_event_type).toBe('Lock');console.info('C5C131_WAIT',JSON.stringify(rows));},{timeout:2000,interval:10});}
  async function acquireDeadlockCompetitor(id:string,rec:any){if(opponent.has(id))return;let ready!:()=>void,go!:()=>void;const acquired=new Promise<void>(r=>ready=r),gate=new Promise<void>(r=>go=r);const attempt=await db.settlementAutoApprovalAttempt.findFirstOrThrow({where:{settlementApprovalId:id,outcome:'STARTED'}});const state:any={go,attemptId:attempt.id};
    const task=db.$transaction(async h=>{const [runtime]=await h.$queryRaw`SELECT pg_backend_pid() AS pid`;state.pid=runtime.pid;await h.$queryRaw`SELECT "id" FROM "SettlementAutoApprovalAttempt" WHERE "id"=${attempt.id} FOR UPDATE`;ready();await gate;await h.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${id} FOR UPDATE`;},{timeout:5000});state.task=task;void task.catch(()=>{});opponent.set(id,state);await acquired;rec.deadlockCompetitor={pid:state.pid,attemptId:attempt.id};
  }
  async function deadlockAttemptWrite(id:string,tx:any,delegate:any,args:any,rec:any){const other=opponent.get(id);expect(other).toBeDefined();deadlocks.set(id,deadlocks.get(id)!-1);await tx.$executeRawUnsafe("SET LOCAL deadlock_timeout='100ms'");const pending=delegate.update(args);void pending.catch(()=>{});try{await waitLock(rec.runtime.pid);await lockEvidence('native canonical waiting before closing cycle',[rec.runtime.pid,other.pid]);other.go();const out=await Promise.allSettled([pending]);rec.actions.push({kind:'actual canonical ORM deadlock victim at header success-link FK',pid:rec.runtime.pid,opponentPid:other.pid,error:out[0].status==='rejected'?errorData(out[0].reason):null});if(out[0].status==='rejected')throw out[0].reason;throw new Error('Canonical was expected deadlock victim');}finally{other.go();await other.task;opponent.delete(id);}}
  async function due(parent:any,generation=1){const {technicalDueAt}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(technicalDueAt(parent,generation).getTime()+1));}
  async function target(s:any,f:any){return s.approvals.find((a:any)=>a.id===f.id);}
  async function latest(s:any){return [...s.attempts].sort((a,b)=>a.createdAt.getTime()-b.createdAt.getTime()||a.id.localeCompare(b.id)).at(-1);}
  function canonical(id:string){return records.filter(r=>r.canonicalId===id);}
  async function exhaustedNormal(f:any){conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const s=await checkpoint('normal exhausted',f.vendorId);expect(counts.get(f.id)).toBe(3);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts).toHaveLength(1);expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');return s.attempts[0];}
  async function verifySources(s:any,f:any){expect(s.sources.map((a:any)=>a.originalAmountMinor).sort((a:number,b:number)=>a-b)).toEqual([880,1320]);expect(s.sources.map((a:any)=>a.refundFinanceLedgerEntryId).sort()).toEqual(f.refunds.map((e:any)=>e.refundFinanceLedgerEntryId).sort());expect(s.approvals.find((a:any)=>a.id===f.originalId)?.status).toBe('CANCELLED');expect((await target(s,f)).periodEnd).toEqual(f.periodEnd);}
  it('C5C131 T1 N1 actual different Vendor SSI immediate recovery',async()=>{const a=await normal(),b=await normal();const gate=gates([a.id,b.id]);const i=input(a,'ssi');const pa=internal(i),pb=approval.approveSettlementApproval(b.id,'c5c13214-admin');void pa.catch(()=>{});void pb.catch(()=>{});try{await waitBoth(gate.both);gate.releases.get(b.id)!();await pb;gate.releases.get(a.id)!();await pa;const s=await checkpoint('T1 SSI recovered',a.vendorId);expect(counts.get(a.id)).toBe(2);expect(canonical(a.id).map(r=>r.transactionResult)).toEqual(['rolled back','committed']);expect(canonical(a.id)[0].error).toMatchObject({name:'PrismaClientKnownRequestError',code:'P2034'});expect(s.attempts[0]).toMatchObject({id:i.attemptId,outcome:'APPROVED'});}finally{gate.releases.forEach(r=>r());await Promise.allSettled([pa,pb]);onUpdate=null;}});

  it('C5C13214 G2 canonical40P01 exposes publicP2034 complete rollback',async()=>{const f=await normal(),i=input(f,'deadlock');const before=await snapshot(f.vendorId);deadlocks.set(f.id,1);await expect(internal(i)).rejects.toMatchObject({name:'PrismaClientKnownRequestError',code:'P2034'});const state=await checkpoint('T2 actual40P01 fail-closed',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(state.approvals).toEqual(before.approvals);expect(state.sources).toHaveLength(0);expect(state.attempts[0]).toMatchObject({id:i.attemptId,outcome:'TECHNICAL_FAILURE',reasonCode:'DATABASE_TRANSACTION_FAILED'});expect(state.attempts[0].reasonDetail).toBeNull();await repeatedSweep([f.vendorId],'actualdeadlock unsupported representation');expect(counts.get(f.id)).toBe(1);});
  it('C5C131 N2 N3 normal P2034 exhaustion before due and deferred success',async()=>{const f=await normal(),old=await exhaustedNormal(f);await repeatedSweep([f.vendorId],'normal before due');expect(counts.get(f.id)).toBe(3);await due(old);await sweep({vendorIds:[f.vendorId]});const s=await checkpoint('normal after due',f.vendorId);if(variant==='c'){expect(counts.get(f.id)).toBe(3);expect(s.attempts).toHaveLength(1);expect((await target(s,f)).status).toBe('DRAFT');}else{expect(counts.get(f.id)).toBe(4);expect(s.attempts).toHaveLength(2);expect((await target(s,f)).status).toBe('APPROVED');expect(s.attempts.find((a:any)=>a.id===old.id)).toEqual(old);await repeatedSweep([f.vendorId],'normal after success');expect(counts.get(f.id)).toBe(4);}});
  it('C5C131 T4 actual raw22012 never becomes retryable',async()=>{const f=await normal();divideErrorId=f.id;await expect(internal(input(f,'division'))).rejects.toMatchObject({code:'P2010',meta:{code:'22012'}});expect(counts.get(f.id)).toBe(1);await repeatedSweep([f.vendorId],'unsupported22012');expect(counts.get(f.id)).toBe(1);const s=await checkpoint('22012 not recovered',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');});
  it('C5C131 N4 persistent normal P2034 shares one nine-slot total budget',async()=>{const f=await normal(),first=await exhaustedNormal(f);await due(first);conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});let s=await checkpoint('N4 deferred1 failed',f.vendorId);const second=await latest(s);expect(second.outcome).toBe('TECHNICAL_FAILURE');await due(second,2);conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});s=await checkpoint('N4 allbudget consumed',f.vendorId);expect(counts.get(f.id)).toBe(9);expect(s.attempts).toHaveLength(3);expect(s.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(9);await repeatedSweep([f.vendorId],'N4 budget exhausted');expect(counts.get(f.id)).toBe(9);expect((await target(s,f)).status).toBe('DRAFT');});
  it('C5C131 N5 normal recovery rejects restrictions before claim and after claim',async()=>{const f=await normal(),old=await exhaustedNormal(f);await due(old);await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});await sweep({vendorIds:[f.vendorId]});expect(counts.get(f.id)).toBe(3);await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);let changed=false;const eventSpy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(!changed&&args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&args.data.attemptId.startsWith('technical-recovery:')){changed=true;await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});}return original(args);});try{await sweep({vendorIds:[f.vendorId]});}finally{eventSpy.mockRestore();}const s=await checkpoint('N5 fresh guard',f.vendorId);expect(changed).toBe(true);expect(counts.get(f.id)).toBe(4);expect((await latest(s)).outcome).toBe('BLOCKED');expect((await target(s,f)).status).toBe('DRAFT');});
  it('C5C131 mixed replacement raw40001 then P2034 and reverse preserve source identity',async()=>{for(const order of ['raw-first','orm-first']){const f=await replacementTwo(),i=input(f,order);if(order==='raw-first'){rawConflicts.set(f.id,1);conflicts.set(f.id,1);}else{conflicts.set(f.id,1);onUpdate=async(id)=>{if(id===f.id&&counts.get(id)===1)rawConflicts.set(id,1);};}await internal(i);onUpdate=null;const s=await checkpoint('mixed immediate '+order,f.vendorId);expect(counts.get(f.id)).toBe(3);await verifySources(s,f);expect(canonical(f.id).slice(0,2).map(r=>r.error.code)).toEqual(order==='raw-first'?['P2010','P2034']:['P2034','P2010']);}});
  it('C5C131 mixed exhausted rounds share one chain across ORM and raw categories',async()=>{for(const order of ['raw-root','orm-root']){const f=await replacementTwo();if(order==='raw-root')rawConflicts.set(f.id,3);else conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const first=(await snapshot(f.vendorId)).attempts[0];await due(first);if(order==='raw-root')conflicts.set(f.id,3);else rawConflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});let s=await checkpoint('mixed round1 '+order,f.vendorId);expect(counts.get(f.id)).toBe(6);expect(s.attempts).toHaveLength(2);const second=await latest(s);await due(second,2);await sweep({vendorIds:[f.vendorId]});s=await checkpoint('mixed success '+order,f.vendorId);expect(counts.get(f.id)).toBe(7);expect(s.attempts).toHaveLength(3);expect(s.attempts.find((a:any)=>a.id===first.id)).toEqual(first);await verifySources(s,f);await repeatedSweep([f.vendorId],'mixed success no newchain');expect(counts.get(f.id)).toBe(7);}});
  it('C5C131 supported failures followed by unsupported raw22012 cannot authorize deferred recovery',async()=>{const f=await replacementTwo();rawConflicts.set(f.id,1);conflicts.set(f.id,1);divideErrorId=f.id;await expect(internal(input(f,'unsupported-mixture'))).rejects.toMatchObject({code:'P2010',meta:{code:'22012'}});const s=await checkpoint('unsupported mixture',f.vendorId);expect(counts.get(f.id)).toBe(2);expect(s.attempts[0].reasonCode).toBe('DATABASE_TRANSACTION_FAILED');expect(s.attempts[0].reasonDetail).toBeNull();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(Date.now()+600000));await repeatedSweep([f.vendorId],'unsupported mixture no deferred');expect(counts.get(f.id)).toBe(2);});
  it('C5C131 manual Approval and cancellation before normal deferred recovery remain authoritative',async()=>{for(const action of ['manual','cancel']){const f=await normal(),old=await exhaustedNormal(f);if(action==='manual')await approval.approveSettlementApproval(f.id,'c5c13214-admin');else await approval.cancelSettlementApproval(f.id,'c5c13214-cancel');await due(old);await repeatedSweep([f.vendorId],'normal '+action+' completed');const s=await checkpoint('normal completed '+action,f.vendorId);expect(counts.get(f.id)).toBe(action==='manual'?4:3);expect(s.attempts).toHaveLength(1);expect(s.attempts[0]).toEqual(old);expect((await target(s,f)).status).toBe(action==='manual'?'APPROVED':'CANCELLED');}});
  it('C5C131 known committed normal recovery response loss reconciles exact success',async()=>{const f=await normal(),old=await exhaustedNormal(f);await due(old);dropResponseId=f.id;await sweep({vendorIds:[f.vendorId]});expect(dropCount).toBe(1);expect(counts.get(f.id)).toBe(4);const s=await checkpoint('known normal deferred commit',f.vendorId);expect((await latest(s)).outcome).toBe('APPROVED');await repeatedSweep([f.vendorId],'known normal success');expect(counts.get(f.id)).toBe(4);});
  it('C5C131 missing terminal provenance STARTED and UNKNOWN stay fail-closed',async()=>{const a=await normal();conflicts.set(a.id,3);failFailureOutcome=1;await sweep({vendorIds:[a.vendorId]});const b=await normal();failApprovedOutcome=1;await expect(internal(input(b,'unknown'))).rejects.toThrow('C5C1_APPROVED_OUTCOME_WRITE_FAILURE');vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(Date.now()+7200000));await repeatedSweep([a.vendorId,b.vendorId],'unsupported stale ownership');expect(counts.get(a.id)).toBe(3);expect(counts.get(b.id)).toBe(1);expect((await snapshot(a.vendorId)).attempts[0].outcome).toBe('STARTED');expect((await snapshot(b.vendorId)).attempts[0].outcome).toBe('UNKNOWN');});
  it('C5C131 bookkeeping P2034 outside canonical cannot produce canonical exhaustion evidence',async()=>{const f=await normal();const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const eventSpy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')return db.$transaction(async t=>{await t.vendor.findUnique({where:{id:f.vendorId}});await db.$executeRaw`UPDATE "Vendor" SET "name"="name" WHERE "id"=${f.vendorId}`;return t.vendor.update({where:{id:f.vendorId},data:{name:f.vendorId}});},{isolationLevel:'Serializable'});return original(args);});try{await expect(internal(input(f,'bookkeeping'))).rejects.toMatchObject({code:'P2034'});}finally{eventSpy.mockRestore();}const s=await checkpoint('noncanonical bookkeeping abort',f.vendorId);expect(counts.get(f.id)||0).toBe(0);expect(s.attempts[0].reasonCode).toBe('DATABASE_TRANSACTION_FAILED');expect(s.attempts[0].reasonDetail).toBeNull();});
  it('C5C131 P2034 technical chain and resolved hold share original overall cap',async()=>{const f=await normal(),first=await exhaustedNormal(f);await due(first);conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const second=await latest(await snapshot(f.vendorId));await due(second,2);conflicts.set(f.id,2);const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const eventSpy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&JSON.parse(args.data.reasonDetail).execution===3)await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});return original(args);});try{await sweep({vendorIds:[f.vendorId]});}finally{eventSpy.mockRestore();}expect(counts.get(f.id)).toBe(9);await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});await repeatedSweep([f.vendorId],'sharedhold cap');expect(counts.get(f.id)).toBe(9);const s=await checkpoint('shared normal technical hold cap',f.vendorId);expect(s.attempts).toHaveLength(3);expect((await latest(s)).outcome).toBe('BLOCKED');});

  it('C5C131 compatibility final C raw V1 history recovers unchanged in D',async()=>{const key='c5c13214-compat-meta';if(variant==='c'){const f=await replacementTwo();rawConflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const old=(await snapshot(f.vendorId)).attempts[0];expect(JSON.parse(old.reasonDetail).kind).toBe('C5C1_3_CONFIRMED_EXHAUSTION_V1');expect(JSON.parse(old.reasonDetail).confirmedAborts).toEqual(['P2010/40001','P2010/40001','P2010/40001']);await db.vendor.create({data:{id:key,name:JSON.stringify(f)}});await checkpoint('compat actual reference V1',f.vendorId);return;}
    const meta=await db.vendor.findUniqueOrThrow({where:{id:key}});const f=JSON.parse(meta.name);f.periodEnd=new Date(f.periodEnd);watch.set(f.id,f.vendorId);const old=(await snapshot(f.vendorId)).attempts[0];await due(old);await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('compat D recovers preserved V1 raw history',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(state.attempts).toHaveLength(2);expect(state.attempts.find((a:any)=>a.id===old.id)).toEqual(old);await verifySources(state,f);expect((await latest(state)).outcome).toBe('APPROVED');});
  it('C5C131 historical actual final C raw evidence accepted and old P2034 evidence rejected',async()=>{const fs=await import('node:fs/promises');const {isSupportedExhaustion}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');const version=databaseMajor===16?'16':'18';let accepted=0,rejected=0;const roots:any[]=[];for(const label of ['scoped','precise']){const path='checked-in:'+label;const history=label==='scoped'?portable.v1Scoped:portable.v1Precise;const old={SettlementAutoApprovalAttempt:history,SettlementAutoApprovalAttemptEvent:history.flatMap(a=>a.events)};for(const a of old.SettlementAutoApprovalAttempt){if(a.outcome!=='TECHNICAL_FAILURE'||!a.reasonDetail)continue;const detail=JSON.parse(a.reasonDetail);if(detail.kind!=='C5C1_3_CONFIRMED_EXHAUSTION_V1')continue;const row={...a,completedAt:new Date(a.completedAt),events:old.SettlementAutoApprovalAttemptEvent.filter((e:any)=>e.attemptId===a.id)};const raw=detail.confirmedAborts.every((x:any)=>x==='P2010/40001');expect(isSupportedExhaustion(row)).toBe(raw);raw?accepted++:rejected++;roots.push({id:a.id,raw,accepted:isSupportedExhaustion(row),artifact:path});}}expect(accepted).toBeGreaterThan(0);expect(rejected).toBeGreaterThan(0);console.info('C5C131_HISTORICAL_COMPAT',JSON.stringify({accepted,rejected,roots}));});
  it('C5C131 raw deadlock diagnostic exposes exact40P01 without extending canonical retry',async()=>{const a=await normal(),b=await normal();let acquiredA!:()=>void,acquiredB!:()=>void,startA!:()=>void,startB!:()=>void;const readyA=new Promise<void>(r=>acquiredA=r),readyB=new Promise<void>(r=>acquiredB=r),goA=new Promise<void>(r=>startA=r),goB=new Promise<void>(r=>startB=r);let pid=0;const victim=db.$transaction(async tx=>{const [runtime]=await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;pid=runtime.pid;await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${a.vendorId} FOR UPDATE`;await tx.$executeRawUnsafe("SET LOCAL deadlock_timeout='100ms'");acquiredA();await goA;return tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${b.vendorId} FOR UPDATE`;});void victim.catch(()=>{});const other=db.$transaction(async tx=>{await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${b.vendorId} FOR UPDATE`;acquiredB();await goB;return tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${a.vendorId} FOR UPDATE`;});void other.catch(()=>{});try{await Promise.all([readyA,readyB]);startA();await waitLock(pid);startB();const result=await Promise.allSettled([victim,other]);expect(result[0].status).toBe('rejected');if(result[0].status==='rejected'){expect(result[0].reason).toMatchObject({name:'PrismaClientKnownRequestError',code:'P2010',meta:{code:'40P01'}});console.info('C5C131_RAW_DEADLOCK',JSON.stringify({pid,error:errorData(result[0].reason),scope:'nonfinancial raw diagnostic transactions, not canonical raw source path'}));}expect(result[1].status).toBe('fulfilled');expect((await snapshot(a.vendorId)).approvals[0].status).toBe('DRAFT');expect((await snapshot(b.vendorId)).approvals[0].status).toBe('DRAFT');expect(counts.get(a.id)||0).toBe(0);}finally{startA();startB();await Promise.allSettled([victim,other]);}});
  it('C5C131 process independent normal P2034 recovery and fresh restart verification',async()=>{const phase=process.env.C5C131_PROCESS_PHASE;if(!phase)return;const key='c5c13214-process-meta';if(phase==='prepare'){const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const old=await helperExhaust(f);await db.vendor.create({data:{id:key,name:JSON.stringify({f,old})}});console.info('C5C131_PROCESS_PREPARED');return;}const meta=JSON.parse((await db.vendor.findUniqueOrThrow({where:{id:key}})).name),f=meta.f;f.periodEnd=new Date(f.periodEnd);watch.set(f.id,f.vendorId);const current=(await snapshot(f.vendorId)).attempts.find((a:any)=>a.id===meta.old.id);await due(current);
    if(phase==='compete'){const original=prisma.$transaction.getMockImplementation()!;const gateSpy=prisma.$transaction;gateSpy.mockImplementation((async(fn:any,opts:any)=>{if(typeof fn==='function'&&String(fn).includes('visited')){console.info('C5C131_PROCESS_AT_CLAIM_GATE');const fs=await import('node:fs/promises');const deadline=performance.now()+2500;let opened=false;while(performance.now()<deadline){try{await fs.access(process.env.C5C131_PROCESS_GATE!);opened=true;break;}catch{await new Promise(r=>setTimeout(r,10));}}expect(opened).toBe(true);}return original(fn,opts);}) as any);try{await sweep({vendorIds:[f.vendorId]});}finally{gateSpy.mockImplementation(original);}await checkpoint('independent P2034 recovery contender',f.vendorId);return;}
    const before=await snapshot(f.vendorId);expect(before.attempts).toHaveLength(2);expect((await target(before,f)).status).toBe('APPROVED');expect(before.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);expect(before.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(4);expect(JSON.stringify(before.attempts.find((a:any)=>a.id===meta.old.id))).toBe(JSON.stringify(meta.old));await repeatedSweep([f.vendorId],'process restart exactsuccess');expect(counts.get(f.id)||0).toBe(0);await verifySources(await snapshot(f.vendorId),f);await checkpoint('fresh process exact V4 helper success and history',f.vendorId);
  });

  it('C5C131 actual unsupported deadlock after P2034 cannot authorize deferred recovery',async()=>{const f=await normal();conflicts.set(f.id,1);const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);let set=false;const eventSpy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{const event=await original(args);if(!set&&args.data.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'){set=true;deadlocks.set(f.id,1);}return event;});try{await expect(internal(input(f,'deadlock-mixture'))).rejects.toMatchObject({name:'PrismaClientUnknownRequestError'});}finally{eventSpy.mockRestore();}expect(counts.get(f.id)).toBe(2);const s=await checkpoint('P2034 then actualUnknown40P01 excluded',f.vendorId);expect(canonical(f.id).map(r=>r.error?.name)).toEqual(['PrismaClientKnownRequestError','PrismaClientUnknownRequestError']);expect(s.attempts[0].reasonDetail).toBeNull();expect((await target(s,f)).status).toBe('DRAFT');vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(Date.now()+600000));await repeatedSweep([f.vendorId],'deadlock unsupported mixture');expect(counts.get(f.id)).toBe(2);});

  it('C5C131 reference noncanonical raw40001 evidence has no canonical authorization slots',async()=>{if(variant==='c'){const f=await normal();const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const eventSpy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')return db.$transaction(async t=>{await t.vendor.findUnique({where:{id:f.vendorId}});await db.$executeRaw`UPDATE "Vendor" SET "name"="name" WHERE "id"=${f.vendorId}`;return t.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${f.vendorId} FOR UPDATE`;},{isolationLevel:'Serializable'});return original(args);});try{await expect(internal(input(f,'phase-leak'))).rejects.toMatchObject({code:'P2010',meta:{code:'40001'}});}finally{eventSpy.mockRestore();}expect(counts.get(f.id)||0).toBe(0);const state=await checkpoint('reference phase-leak diagnostic realDBerror at authorization hook',f.vendorId);expect(state.attempts[0].reasonCode).toBe('CONFIRMED_SERIALIZABLE_RETRY_EXHAUSTED_V1');expect(state.attempts[0].events.filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(0);await db.vendor.create({data:{id:'c5c13214-phase-meta',name:JSON.stringify(f)}});return;}
    const f=JSON.parse((await db.vendor.findUniqueOrThrow({where:{id:'c5c13214-phase-meta'}})).name);watch.set(f.id,f.vendorId);const old=(await snapshot(f.vendorId)).attempts[0];const {isSupportedExhaustion}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');expect(isSupportedExhaustion(old)).toBe(false);await due(old);await repeatedSweep([f.vendorId],'incomplete V1 phase proof');expect(counts.get(f.id)||0).toBe(0);const state=await checkpoint('strict V1 refuses phase-leak proof',f.vendorId);expect(state.attempts).toHaveLength(1);expect(state.attempts[0]).toEqual(old);expect((await target(state,f)).status).toBe('DRAFT');});

  async function lockEvidence(label:string,pids:number[]){
    const activity=await db.$queryRaw`SELECT pid,state,wait_event_type,wait_event,backend_xid::text,query,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid=ANY(${pids}::int[])`;
    const locks=await db.$queryRaw`SELECT l.pid,l.locktype,l.mode,l.granted,l.relation::regclass::text AS relation,l.page,l.tuple,l.transactionid::text FROM pg_locks l WHERE l.pid=ANY(${pids}::int[]) ORDER BY l.pid,l.locktype,l.mode`;
    const constraints=await db.$queryRaw`SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname IN ('SettlementApproval_successfulAutoApprovalAttemptId_id_vendorId_fkey','SettlementAutoApprovalAttempt_settlementApprovalId_vendorId_fkey','SettlementAutoApprovalAttemptEvent_attemptId_fkey')`;
    console.info('C5C132_LOCKS',JSON.stringify({label,pids,activity,locks,constraints}));return {activity,locks};
  }
  it('C5C132 S1 unchanged normal automatic success atomic outcome',async()=>{
    const f=await normal(),i=input(f,'normal');await internal(i);const s=await checkpoint('S1 normal success',f.vendorId);
    expect(counts.get(f.id)).toBe(1);expect((await target(s,f)).status).toBe('APPROVED');expect(s.attempts).toHaveLength(1);
    expect(s.attempts[0]).toMatchObject({id:i.attemptId,outcome:'APPROVED'});expect(s.attempts[0].events.filter((e:any)=>e.outcome==='APPROVED')).toHaveLength(1);
  });
  it('C5C132 S3 actual automatic attempt creation versus in-flight canonical success',async()=>{
    const f=await normal();let ready!:()=>void,release!:()=>void;const reached=new Promise<void>(r=>ready=r),gate=new Promise<void>(r=>release=r);let winnerPid=0;
    afterHeader=async(id:string,tx:any,rec:any)=>{if(id===f.id&&counts.get(id)===1){winnerPid=rec.runtime.pid;ready();await gate;}};
    const first=internal(input(f,'winner'));void first.catch(()=>{});let second:any;
    try{await waitBoth(reached);second=internal(input(f,'contender'));void second.catch(()=>{});
      let blocked:any[]=[];await vi.waitFor(async()=>{blocked=await db.$queryRaw`SELECT pid,pg_blocking_pids(pid) AS blockers,query FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND ${winnerPid}=ANY(pg_blocking_pids(pid))`;expect(blocked.length).toBeGreaterThan(0);},{timeout:2000,interval:10});
      await lockEvidence('S3 real attempt INSERT waits for canonical Settlement',[winnerPid,...blocked.map(x=>x.pid)]);release();const result=await Promise.allSettled([first,second]);expect(result[0].status).toBe('fulfilled');expect(result[1].status).toBe('rejected');
      const state=await checkpoint('S3 original service overlap',f.vendorId);expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);expect(state.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.outcome==='APPROVED')).toHaveLength(1);
      console.info('C5C132_SERVICE_PAIR',JSON.stringify({pair:'canonical success vs real new attempt creation',results:result.map(x=>x.status==='rejected'?{status:x.status,error:errorData(x.reason)}:{status:x.status})}));
    }finally{release();await Promise.allSettled([first,...second?[second]:[]]);afterHeader=null;}
  });
  it('C5C132 S3 cancellation committed first blocks automatic financial execution',async()=>{
    const f=await normal();await approval.cancelSettlementApproval(f.id,'c5c13214-admin');await expect(internal(input(f,'after-cancellation'))).rejects.toThrow('Only draft');
    const s=await checkpoint('S3 cancellation first',f.vendorId);expect((await target(s,f)).status).toBe('CANCELLED');expect(s.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(0);
  });
  it('C5C132 S8 actual raw22012 canonical rejection does not authorize recovery',async()=>{
    const f=await normal();divideErrorId=f.id;await expect(internal(input(f,'raw22012'))).rejects.toMatchObject({name:'PrismaClientKnownRequestError',code:'P2010',meta:{code:'22012'}});
    await repeatedSweep([f.vendorId],'S8 unrelated actualDBerror');const s=await checkpoint('S8 actual raw22012',f.vendorId);expect(counts.get(f.id)).toBe(1);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts[0].reasonDetail).toBeNull();
  });
  let retirement:any;
  beforeAll(async()=>{retirement=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');});
  const latch=()=>{let open!:()=>void;return {promise:new Promise<void>(r=>open=r),open:()=>open()};};
  async function seedAttempt(f:any,suffix='old'){
    const i=input(f,suffix);await db.$transaction(async t=>{await t.settlementAutoApprovalAttempt.create({data:{id:i.attemptId,settlementApprovalId:f.id,vendorId:f.vendorId}});await t.settlementAutoApprovalAttemptEvent.create({data:{attemptId:i.attemptId,outcome:'STARTED',reasonCode:'ATTEMPT_CREATED'}});});return i;
  }
  async function retire(i:any){const r=await retirement.retireExactAutomaticApprovalAttempt(i);console.info('C5C13211_RETIREMENT',JSON.stringify({input:i,result:r}));return r;}
  async function marker(i:any){return db.settlementAutoApprovalAttemptEvent.findUnique({where:{id:retirement.exactAttemptRetirementMarkerId(i.attemptId)}});}
  async function assertRetired(i:any){const r=await retire(i);expect(r.classification).toBe('RETIRED');const m=await marker(i);expect(JSON.parse(m!.reasonDetail!)).toMatchObject({attemptId:i.attemptId,replayPermission:false});return m;}
  async function freshAfterWait(i:any,result:any){if(result.classification==='UNRESOLVED')return retire(i);return result;}
  async function waitBarrierBlocked(pid:number){await vi.waitFor(async()=>{const rows:any[]=await db.$queryRaw`SELECT pid,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname=current_database() AND ${pid}=ANY(pg_blocking_pids(pid))`;expect(rows.length).toBeGreaterThan(0);await lockEvidence('old canonical blocks retirement barrier',[pid,...rows.map(x=>x.pid)]);},{timeout:2000,interval:10});}
  // Test-only permission; it is not exported to any backend worker,route or scheduler.
  async function testOnlySuccessor(f:any,i:any){
    const m=await marker(i);if(!m)return null;const proof=JSON.parse(m.reasonDetail??'null');
    if(proof?.kind!=='C5C13211_EXACT_ATTEMPT_RETIRED_V1'||proof.attemptId!==i.attemptId||proof.replayPermission!==false)return null;
    if((await retire(i)).classification!=='RETIRED')return null;
    const rows=await db.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:f.id}});
    if(rows.length*3+3>9)return null;
    const next={...i,attemptId:retirement.technicalSuccessorId(i.attemptId)};
    await db.$transaction(async t=>{
      await t.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${f.vendorId} FOR UPDATE`;
      await t.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${f.id} FOR UPDATE`;
      const current=await t.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:f.id}});if(current.length*3+3>9)throw new Error('TEST_ONLY_SHARED_BUDGET_EXHAUSTED');
      await t.settlementAutoApprovalAttempt.create({data:{id:next.attemptId,settlementApprovalId:f.id,vendorId:f.vendorId,events:{create:{id:`test-successor:${i.attemptId}`,outcome:'STARTED',reasonCode:'C5C13211_TEST_ONLY_SUCCESSOR_AUTHORITY',reasonDetail:JSON.stringify({rootId:proof.rootId,parentId:i.attemptId,reservedBudget:3,testOnly:true})}}}});
    },{isolationLevel:'Serializable'});
    return next;
  }
  async function executeExisting(i:any){const {executeExistingAutomaticAttempt}=await import('../backend/src/modules/finance/settlement-auto-approval.service.js');return executeExistingAutomaticAttempt(i);}
  it('C5C13211 S1 normal atomic success reconciled before retirement',async()=>{const f=await normal(),i=input(f,'success');await internal(i);expect((await retire(i)).classification).toBe('VERIFIED_SUCCESS');expect(await marker(i)).toBeNull();await checkpoint('S1 exact old success',f.vendorId);});
  it('C5C13211 S2 old authorized executor delayed before entry loses authority',async()=>{
    const f=await normal(),i=input(f,'pre-entry'),ready=latch(),go=latch();const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);
    const hook=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{const e=await original(args);if(args.data.id===`c5c13:slot:${i.attemptId}:1`){ready.open();await go.promise;}return e;});
    const old=internal(i);void old.catch(()=>{});try{await waitBoth(ready.promise);await assertRetired(i);go.open();await expect(old).rejects.toThrow('attempt identity or state');const s=await checkpoint('S2 retired before canonical entry',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');}finally{go.open();await Promise.allSettled([old]);hook.mockRestore();}
  });
  it('C5C13211 S3 stale STARTED snapshot loses to committed retirement mandatory write',async()=>{
    const f=await normal(),i=input(f,'stale'),ready=latch(),go=latch();afterAttemptRead=async(row:any)=>{if(row?.id===i.attemptId&&row.outcome==='STARTED'){ready.open();await go.promise;}};
    const old=internal(i);void old.catch(()=>{});try{await waitBoth(ready.promise);await assertRetired(i);go.open();await expect(old).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);const s=await checkpoint('S3 stale canonical fully rolled back',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');expect(counts.get(f.id)).toBe(1);console.info('C5C13211_OLD_ERROR',JSON.stringify(canonical(f.id)));}finally{go.open();afterAttemptRead=null;await Promise.allSettled([old]);}
  });
  it('C5C13211 S4 header owner commits barrier waits then exact success reconciles',async()=>{
    const f=await normal(),i=input(f,'header'),ready=latch(),go=latch();let pid=0;afterHeader=async(id:string,_tx:any,rec:any)=>{if(id===f.id){pid=rec.runtime.pid;ready.open();await go.promise;}};
    const old=internal(i);void old.catch(()=>{});let pending:any;try{await waitBoth(ready.promise);pending=retire(i);await waitBarrierBlocked(pid);go.open();await old;const r=await freshAfterWait(i,await pending);expect(r.classification).toBe('VERIFIED_SUCCESS');expect(await marker(i)).toBeNull();await checkpoint('S4 known success wins',f.vendorId);}finally{go.open();afterHeader=null;await Promise.allSettled([old,...pending?[pending]:[]]);}
  });
  for(const commit of [true,false])it(`C5C13211 S5 before COMMIT old ${commit?'commit':'rollback'} versus barrier`,async()=>{
    const f=await normal(),i=input(f,commit?'commit':'rollback'),ready=latch(),go=latch();let pid=0;beforeCommit=async(_tx:any,rec:any)=>{if(rec.canonicalId===f.id){pid=rec.runtime.pid;ready.open();await go.promise;if(!commit)throw new Error('C5C13211_CONTROLLED_PRECOMMIT_APPLICATION_ABORT');}};
    const old=internal(i);void old.catch(()=>{});let pending:any;try{await waitBoth(ready.promise);pending=retire(i);await waitBarrierBlocked(pid);go.open();const oldResult=await Promise.allSettled([old]);expect(oldResult[0].status).toBe(commit?'fulfilled':'rejected');const r=await freshAfterWait(i,await pending);expect(r.classification).toBe(commit?'VERIFIED_SUCCESS':'RETIRED');const s=await checkpoint('S5 actual '+(commit?'commit':'rollback'),f.vendorId);expect((await target(s,f)).status).toBe(commit?'APPROVED':'DRAFT');}finally{go.open();beforeCommit=null;await Promise.allSettled([old,...pending?[pending]:[]]);}
  });
  for(const boundary of [1,2])it(`C5C13211 S${boundary===1?'6':'7'} replacement after source ${boundary} barrier respects Vendor ownership`,async()=>{
    const f=await replacementTwo(),i=input(f,`source-${boundary}`),ready=latch(),go=latch();let seenSources=0,pid=0;afterSource=async(_s:any,_tx:any,rec:any)=>{if(rec.canonicalId===f.id&&++seenSources===boundary){pid=rec.runtime.pid;ready.open();await go.promise;}};
    const old=internal(i);void old.catch(()=>{});let pending:any;try{await waitBoth(ready.promise);pending=retire(i);await waitBarrierBlocked(pid);go.open();await old;expect((await freshAfterWait(i,await pending)).classification).toBe('VERIFIED_SUCCESS');const s=await checkpoint(`S${boundary===1?'6':'7'} replacement committed exact sources`,f.vendorId);await verifySources(s,f);expect(await marker(i)).toBeNull();}finally{go.open();afterSource=null;await Promise.allSettled([old,...pending?[pending]:[]]);}
  });
  it('C5C13211 S7b replacement source writes rollback then retirement establishes fence',async()=>{
    const f=await replacementTwo(),i=input(f,'source-rollback');let n=0;afterSource=async()=>{if(++n===2)throw new Error('C5C13211_ABORT_AFTER_LATER_SOURCE');};await expect(internal(i)).rejects.toThrow('ABORT_AFTER_LATER_SOURCE');afterSource=null;let s=await checkpoint('S7b rollback both late sources',f.vendorId);expect(s.sources).toHaveLength(0);expect((await target(s,f)).status).toBe('DRAFT');await assertRetired(i);s=await checkpoint('S7b durable retirement after source rollback',f.vendorId);expect(s.sources).toHaveLength(0);
  });
  it('C5C13211 S8 test-only replacement successor fresh canonical exact sources',async()=>{
    const f=await replacementTwo(),i=await seedAttempt(f);await assertRetired(i);const next=await testOnlySuccessor(f,i);expect(next).not.toBeNull();await executeExisting(next);const s=await checkpoint('S8 test-only successor exact replacement',f.vendorId);await verifySources(s,f);expect(s.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);expect(s.attempts.find((a:any)=>a.id===i.attemptId).outcome).toBe('TECHNICAL_FAILURE');await expect(approval.approveSettlementApprovalAsTrustedSystem(i)).rejects.toThrow('attempt identity or state');await repeatedSweep([f.vendorId],'S8 no automatic native successor permission');expect(s.attempts).toHaveLength(2);
  });
  it('C5C13211 S12 cancellation first remains authoritative',async()=>{const f=await normal(),i=await seedAttempt(f);await approval.cancelSettlementApproval(f.id,'c5c13214-admin');expect((await retire(i)).classification).toBe('CANCELLED');expect(await marker(i)).toBeNull();expect(await testOnlySuccessor(f,i)).toBeNull();await checkpoint('S12 cancelled',f.vendorId);});
  it('C5C13211 S13 manual success remains independent authoritative completion',async()=>{const f=await normal(),i=await seedAttempt(f);await approval.approveSettlementApproval(f.id,'c5c13214-admin');expect((await retire(i)).classification).toBe('INDEPENDENTLY_COMPLETED');expect(await marker(i)).toBeNull();await checkpoint('S13 manual success',f.vendorId);});
  it('C5C13211 S14 new supported Vendor restriction blocks test-only successor',async()=>{const f=await normal(),i=await seedAttempt(f);await assertRetired(i);const next=await testOnlySuccessor(f,i);await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});await expect(executeExisting(next)).rejects.toThrow();const s=await checkpoint('S14 fresh canonical restriction',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts.find((a:any)=>a.id===next.attemptId).outcome).toBe('BLOCKED');});
  it('C5C13211 S15 stale failure bookkeeping cannot overwrite committed retirement',async()=>{
    const f=await normal(),i=input(f,'bookkeeping'),ready=latch(),go=latch();failApprovedOutcome=1;beforeOutcomeWrite=async(args:any,_tx:any,rec:any)=>{if(!rec.canonicalOwner&&!rec.barrierOwner&&args.where.id===i.attemptId&&args.data.outcome==='UNKNOWN'){ready.open();await go.promise;}};
    const old=internal(i);void old.catch(()=>{});try{await waitBoth(ready.promise);await assertRetired(i);go.open();await expect(old).rejects.toThrow('APPROVED_OUTCOME_WRITE_FAILURE');const s=await checkpoint('S15 stale outcome rollback preserves retirement',f.vendorId);expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');expect((await retire(i)).classification).toBe('RETIRED');expect((await target(s,f)).status).toBe('DRAFT');}finally{go.open();beforeOutcomeWrite=null;await Promise.allSettled([old]);}
  });
  it('C5C13211 S15b delayed authorization event is history not restored execution authority',async()=>{
    const f=await normal(),i=input(f,'late-slot'),ready=latch(),go=latch();const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const hook=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.id===`c5c13:slot:${i.attemptId}:1`){ready.open();await go.promise;}return original(args);});const old=internal(i);void old.catch(()=>{});try{await waitBoth(ready.promise);await assertRetired(i);go.open();await expect(old).rejects.toThrow('attempt identity or state');const s=await checkpoint('S15b late authorization no restored authority',f.vendorId);expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');expect(s.attempts[0].events.filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(1);expect((await target(s,f)).status).toBe('DRAFT');}finally{go.open();await Promise.allSettled([old]);hook.mockRestore();}
  });
  it('C5C13211 S16 retirement allocates nothing and test-only chain cannot exceed nine slots',async()=>{
    const f=await normal(),first=await seedAttempt(f);let i=first;for(let n=1;n<=3;n++){await assertRetired(i);const m=JSON.parse((await marker(i))!.reasonDetail!);expect(m.rootId).toBe(first.attemptId);expect(m.allocatedSlotsAtObservation).toBe(n*3);expect(m.authorizationEventIds).toHaveLength(0);if(n<3){const next=await testOnlySuccessor(f,i);expect(next).not.toBeNull();i=next;}}expect(await testOnlySuccessor(f,i)).toBeNull();await repeatedSweep([f.vendorId],'S16 no unsupported chain restart');const s=await checkpoint('S16 allocated nine authorized zero',f.vendorId);expect(s.attempts).toHaveLength(3);expect(s.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(0);expect(counts.get(f.id)||0).toBe(0);
  });
  it('C5C13211 S17 retirement marker persistence failure rolls back fence write',async()=>{const f=await normal(),i=await seedAttempt(f),before=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}});const original=prisma.$transaction.getMockImplementation()!;const failureSpy=prisma.$transaction;failureSpy.mockImplementation((async(fn:any,opts:any)=>original(async(tx:any)=>{const proxy=new Proxy(tx,{get(t,k){if(k==='settlementAutoApprovalAttemptEvent')return new Proxy(t[k],{get(d,m){if(m==='create')return async(args:any)=>{if(args.data.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')throw new Error('C5C13211_MARKER_WRITE_FAILURE');return d.create(args);};return Reflect.get(d,m);}});return Reflect.get(t,k);}});return fn(proxy);},opts)) as any);try{expect((await retire(i)).classification).toBe('UNRESOLVED');}finally{failureSpy.mockImplementation(original);}expect(await marker(i)).toBeNull();expect(await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}})).toEqual(before);expect(await testOnlySuccessor(f,i)).toBeNull();await checkpoint('S17 failed fence atomic rollback',f.vendorId);});
  it('C5C13211 S18 real barrier raw40001 gives no retirement authority',async()=>{const f=await normal(),i=await seedAttempt(f);barrierConflict=true;expect((await retire(i)).classification).toBe('UNRESOLVED');expect(await marker(i)).toBeNull();expect(await testOnlySuccessor(f,i)).toBeNull();await checkpoint('S18 actual barrier serialization rejection',f.vendorId);});
  it('C5C13211 S19 missing malformed mismatched markers never grant authority',async()=>{
    for(const mode of ['missing','malformed','mismatch']){const f=await normal(),i=await seedAttempt(f);if(mode!=='missing')await db.settlementAutoApprovalAttemptEvent.create({data:{id:retirement.exactAttemptRetirementMarkerId(i.attemptId),attemptId:i.attemptId,outcome:'TECHNICAL_FAILURE',reasonCode:'EXACT_ATTEMPT_AUTHORITY_RETIRED_V1',reasonDetail:mode==='malformed'?'{':JSON.stringify({kind:'C5C13211_EXACT_ATTEMPT_RETIRED_V1',attemptId:'wrong',replayPermission:false})}});if(mode!=='missing')expect((await retire(i)).classification).toBe('UNRESOLVED');if(mode==='missing')expect(await testOnlySuccessor(f,i)).toBeNull();else {const row=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}});expect(row.outcome).toBe('STARTED');}await checkpoint('S19 '+mode,f.vendorId);}
  });
  it('C5C13211 S20 known committed retirement response loss reconciles exact marker',async()=>{const f=await normal(),i=await seedAttempt(f);dropBarrierResponse=true;expect((await retire(i)).classification).toBe('UNRESOLVED');expect(await marker(i)).not.toBeNull();await assertRetired(i);const s=await checkpoint('S20 known committed marker reconciled',f.vendorId);expect(s.attempts[0].events.filter((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')).toHaveLength(1);expect(counts.get(f.id)||0).toBe(0);});
  it('C5C13211 S21 identity cannot be established remains unresolved',async()=>{const f=await normal(),i=await seedAttempt(f);expect((await retire({...i,expectedVendorId:'nonexistent'})).classification).toBe('UNRESOLVED');expect(await marker(i)).toBeNull();await checkpoint('S21 unresolved identity',f.vendorId);});
  it('C5C13211 terminal generic failure preserves original detail while adding physical fence',async()=>{const f=await normal(),i=input(f,'generic');divideErrorId=f.id;await expect(internal(i)).rejects.toMatchObject({code:'P2010',meta:{code:'22012'}});const before=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}});expect(before).toMatchObject({outcome:'TECHNICAL_FAILURE',reasonCode:'DATABASE_TRANSACTION_FAILED',reasonDetail:null});await assertRetired(i);const after=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}});expect(after).toEqual(before);await repeatedSweep([f.vendorId],'generic terminal retired still not retry eligible');expect(counts.get(f.id)).toBe(1);await checkpoint('terminal generic not reclassified or automatically replayed',f.vendorId);});
  it('C5C13211 PROCESS independent claimants old process wake and recovery interruption',async()=>{
    const phase=process.env.C5C13211_PHASE;if(!phase)throw new Error('Process phase required');const fs=await import('node:fs/promises');const prefix=process.env.C5C13211_GATE_PREFIX!;
    async function signal(n:string,v:any={}){await fs.writeFile(`${prefix}.${n}`,JSON.stringify(v));}
    async function gate(n:string){await vi.waitFor(async()=>{await fs.access(`${prefix}.${n}`);},{timeout:7500,interval:10});}
    const key='c5c13214-process-meta';
    if(phase==='prepare'){const f=await normal(),i=await seedAttempt(f,'process-old');await db.vendor.create({data:{id:key,name:JSON.stringify({f,i})}});await signal('prepared',{f,i});return;}
    const {f,i}=JSON.parse((await db.vendor.findUniqueOrThrow({where:{id:key}})).name);watch.set(f.id,f.vendorId);
    if(phase==='old'){
      const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const hook=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{const event=await original(args);if(args.data.id===`c5c13:slot:${i.attemptId}:1`){await signal('old-ready',{pid:process.pid});await gate('wake-old');}return event;});
      try{await expect(executeExisting(i)).rejects.toThrow('attempt identity or state');const s=await checkpoint('S10 real old process wakes fenced',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');await signal('old-fenced');}finally{hook.mockRestore();}return;
    }
    if(phase==='claim'){
      const id=process.env.C5C13211_CLAIMANT!;await signal(`claim-ready-${id}`,{pid:process.pid});await gate('claim-go');let r=await retire(i);if(r.classification==='UNRESOLVED')r=await retire(i);expect(r.classification).toBe('RETIRED');await signal(`claim-committed-${id}`,r);
      if(id==='one')await gate('never-open-after-committed-retirement');await checkpoint('S9 independent claimant exact durable marker',f.vendorId);return;
    }
    if(phase==='verify'){
      const state=await checkpoint('S11 fresh process after committed retirement kill',f.vendorId);expect((await target(state,f)).status).toBe('DRAFT');expect(state.attempts).toHaveLength(1);expect(state.attempts[0].events.filter((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')).toHaveLength(1);await assertRetired(i);await repeatedSweep([f.vendorId],'S11 restart grants no blind execution');expect(counts.get(f.id)||0).toBe(0);
      const next=await testOnlySuccessor(f,i);expect(next).not.toBeNull();await executeExisting(next);const final=await checkpoint('S9 S10 S11 explicit test-only successor after fresh no-replay verification',f.vendorId);expect((await target(final,f)).status).toBe('APPROVED');expect(final.attempts).toHaveLength(2);expect(final.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);expect(final.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(2);await signal('verified');return;
    }
    throw new Error('Unknown process phase');
  });
  it('C5C13211 S16b retirement preserves supported technical then resolved hold shared cap',async()=>{
    const f=await normal(),first=await exhaustedNormal(f);await assertRetired({attemptId:first.id,settlementApprovalId:f.id,expectedVendorId:f.vendorId});await due(first);conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const second=await latest(await snapshot(f.vendorId));expect(second.outcome).toBe('TECHNICAL_FAILURE');await assertRetired({attemptId:second.id,settlementApprovalId:f.id,expectedVendorId:f.vendorId});await due(second,2);conflicts.set(f.id,2);
    const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const hook=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&JSON.parse(args.data.reasonDetail).execution===3)await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});return original(args);});try{await sweep({vendorIds:[f.vendorId]});}finally{hook.mockRestore();}
    expect(counts.get(f.id)).toBe(9);await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});await repeatedSweep([f.vendorId],'S16b retirement cannot multiply shared hold budget');const s=await checkpoint('S16b actual supported technical hold chain after retirement',f.vendorId);expect(s.attempts).toHaveLength(3);expect(s.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(9);expect(counts.get(f.id)).toBe(9);expect((await latest(s)).outcome).toBe('BLOCKED');
  });
  it('C5C13211 terminal physical row version changes without rewriting error history',async()=>{
    const f=await normal(),i=input(f,'physical-fence');divideErrorId=f.id;await expect(internal(i)).rejects.toMatchObject({code:'P2010',meta:{code:'22012'}});
    const [before]:any=await db.$queryRaw`SELECT xmin::text AS version FROM "SettlementAutoApprovalAttempt" WHERE "id"=${i.attemptId}`;const row=await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}});await assertRetired(i);
    const [after]:any=await db.$queryRaw`SELECT xmin::text AS version FROM "SettlementAutoApprovalAttempt" WHERE "id"=${i.attemptId}`;expect(after.version).not.toBe(before.version);expect(await db.settlementAutoApprovalAttempt.findUniqueOrThrow({where:{id:i.attemptId}})).toEqual(row);console.info('C5C13211_PHYSICAL_FENCE',JSON.stringify({input:i,before,after,originalTerminalValuesPreserved:true}));await checkpoint('terminal physical same-row fence independent xmin proof',f.vendorId);
  });

  it('C5C13214 G3 actual raw40001 and raw22012 observed without new retry eligibility',async()=>{
    const f=await replacementTwo();rawConflicts.set(f.id,1);const i=input(f,'raw-contract');const result=await internal(i).then(()=>null,(e:any)=>e);expect(result).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);expect(result.code).toBe('P2010');console.info('C5C13214_RAW_ERROR',JSON.stringify({error:errorData(result),origin:'actual replacement Vendor lock'}));expect((await target(await snapshot(f.vendorId),f)).status).toBe('DRAFT');
    const normalFixture=await normal();divideErrorId=normalFixture.id;const neg=await internal(input(normalFixture,'raw22012')).then(()=>null,(e:any)=>e);expect(neg.code).toBe('P2010');console.info('C5C13214_RAW_ERROR',JSON.stringify({error:errorData(neg),origin:'actual canonical raw22012 negative'}));await checkpoint('G3 raw40001 failed replacement rollback',f.vendorId);await checkpoint('G3 raw22012 no success',normalFixture.vendorId);
  });

  it('C5C13214 G5 concurrent retirement claimants preserve one marker no replay',async()=>{const f=await normal(),i=await seedAttempt(f);const results=await Promise.all([retire(i),retire(i)]);await assertRetired(i);const s=await checkpoint('G5 concurrent retirement one marker',f.vendorId);expect(s.attempts[0].events.filter((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')).toHaveLength(1);expect(counts.get(f.id)||0).toBe(0);console.info('G5_RETIREMENT_RESULTS',JSON.stringify(results));});

  it('C5C13214 V2 genuine native histories retain strict original validation',async()=>{const fs=await import('node:fs/promises');const {isSupportedExhaustion}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');const version=databaseMajor===16?'16':'18';const path='checked-in:v2';const old={SettlementAutoApprovalAttempt:portable.v2,SettlementAutoApprovalAttemptEvent:portable.v2.flatMap(a=>a.events)};let checked=0;for(const a of old.SettlementAutoApprovalAttempt){if(!a.reasonDetail)continue;const detail=JSON.parse(a.reasonDetail);if(detail.kind!=='C5C1_3_1_CONFIRMED_EXHAUSTION_V2')continue;const row={...a,completedAt:new Date(a.completedAt),events:old.SettlementAutoApprovalAttemptEvent.filter((e:any)=>e.attemptId===a.id)};expect(isSupportedExhaustion(row)).toBe(true);expect(isSupportedExhaustion({...row,reasonDetail:JSON.stringify({...detail,kind:'INCOMPLETE'})})).toBe(false);checked++;}expect(checked).toBeGreaterThan(0);console.info('G6_V2_HISTORICAL',JSON.stringify({path,checked}));});

  it('C5C13214 bounded normal draft Approval payout latency and exact financial ownership',async()=>{const f=await fixture();afterRunDate(f.runDate);let start=performance.now();const d=await approval.createAdminManualDraftApproval({vendorId:f.vendorId});const draftMs=performance.now()-start;watch.set(d.id,f.vendorId);const n={...f,id:d.id};start=performance.now();await internal(input(n,'latency'));const approvalMs=performance.now()-start;const {preparePayoutBatch}=await import('../backend/src/modules/finance/finance.service.js');start=performance.now();const batch=await preparePayoutBatch({vendorId:f.vendorId},`${f.vendorId}-admin`);const payoutMs=performance.now()-start;const state=await snapshot(f.vendorId);seen.add(f.vendorId);expect(state.payouts).toHaveLength(1);expect(state.sources).toHaveLength(0);expect(state.claims).toHaveLength(0);expect(state.debt).toHaveLength(0);expect(state.approvals[0].netPayableMinor).toBe(17600);console.info('C5C1_CHECKPOINT',JSON.stringify({label:'bounded normal draft176 Approval payout176',state}));expect(Number(state.payouts.find((b:any)=>b.id===batch.id).netAmount)).toBe(176);expect(state.payouts[0].lines.map((l:any)=>l.settlementApprovalLineId)).toEqual((await target(state,n)).lines.map((l:any)=>l.id));expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);console.info('G_OPERATIONS_LATENCY',JSON.stringify({draftMs,approvalMs,payoutMs,vendor:f.vendorId,settlement:d.id,payout:batch.id}));});

  it('C5C13214 actual different Vendor canonical SSI rollback permits independent Approval',async()=>{const a=await normal(),b=await normal(),gate=gates([a.id,b.id]);const pa=internal(input(a,'progress')),pb=approval.approveSettlementApproval(b.id,'c5c13214-admin');void pa.catch(()=>{});void pb.catch(()=>{});try{await waitBoth(gate.both);gate.releases.get(b.id)!();await pb;gate.releases.get(a.id)!();let caught:any;try{await pa;}catch(e){caught=e;}console.info('C5C13214_CANONICAL_SSI',JSON.stringify({error:errorData(caught),a:a.id,b:b.id}));expect(caught).toMatchObject({name:'PrismaClientKnownRequestError',code:'P2034',clientVersion:'7.10.1'});const sa=await checkpoint('progress failed Vendor exact rollback',a.vendorId),sb=await checkpoint('progress healthy Vendor independent Approval',b.vendorId);expect(a.vendorId).not.toBe(b.vendorId);expect((await target(sa,a)).status).toBe('DRAFT');expect((await target(sb,b)).status).toBe('APPROVED');expect((await target(sb,b)).netPayableMinor).toBe(17600);expect(counts.get(a.id)).toBe(1);expect(counts.get(b.id)).toBe(1);}finally{gate.releases.forEach(r=>r());await Promise.allSettled([pa,pb]);onUpdate=null;}});

  it('C5C13216 A1 A2 original raw errors attributed to complete canonical rejection',async()=>{
    const f=await replacementTwo();rawConflicts.set(f.id,1);const i=input(f,'boundary-raw');const e=await internal(i).then(()=>null,(e:any)=>e);
    expect(e.code).toBe('P2010');const report=postgresOperationReport(e);console.info('APPLICATION_PG_AUTHORITY',JSON.stringify(report));
    expect(report?.identity).toMatchObject({owner:'settlement-approval',operationId:f.id,attemptId:i.attemptId});
    expect(confirmedPostgresAbort(e,'settlement-approval')).toMatchObject({sqlState:'40001',phase:'STATEMENT',closure:'ROLLED_BACK'});
    const state=await checkpoint('A1 rollback exact original driver40001',f.vendorId);expect((await target(state,f)).status).toBe('DRAFT');expect(state.sources).toHaveLength(0);
    const n=await normal();divideErrorId=n.id;const neg=await internal(input(n,'boundary-permanent')).then(()=>null,(e:any)=>e);
    console.info('APPLICATION_PG_AUTHORITY',JSON.stringify(postgresOperationReport(neg)));expect(postgresOperationReport(neg)?.transactions[0].observations).toContainEqual({sqlState:'22012',phase:'STATEMENT',serverError:true});expect(confirmedPostgresAbort(neg,'settlement-approval')).toBeNull();
    expect(counts.get(n.id)).toBe(1);await checkpoint('A2 permanent rollback no permission',n.vendorId);
  });
  it('C5C13216 A3 original canonical deadlock belongs to exact execution',async()=>{
    const f=await normal(),i=input(f,'boundary-deadlock');deadlocks.set(f.id,1);const e=await internal(i).then(()=>null,(e:any)=>e);
    console.info('APPLICATION_PG_AUTHORITY',JSON.stringify(postgresOperationReport(e)));expect(e.code).toBe('P2034');
    expect(confirmedPostgresAbort(e,'settlement-approval')).toMatchObject({sqlState:'40P01',closure:'ROLLED_BACK',identity:{attemptId:i.attemptId,operationId:f.id}});
    const s=await checkpoint('A3 canonical40P01 rollback',f.vendorId);expect((await target(s,f)).status).toBe('DRAFT');expect(s.attempts[0].outcome).toBe('TECHNICAL_FAILURE');
  });

  it('C5C13216 D1 actual canonical deadlock immediate fresh retry one financial success',async()=>{
    const f=await normal(),i=input(f,'deadlock-recovery');deadlocks.set(f.id,1);await internal(i);
    const s=await checkpoint('D1 actual40P01 recovered',f.vendorId);expect(counts.get(f.id)).toBe(2);expect(canonical(f.id).map(r=>r.transactionResult)).toEqual(['rolled back','committed']);
    expect(s.attempts).toHaveLength(1);expect(s.attempts[0].outcome).toBe('APPROVED');const retry=s.attempts[0].events.find((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK');
    expect(JSON.parse(retry.reasonDetail)).toMatchObject({kind:'C5C13216_CONFIRMED_CANONICAL_ABORT_V3',evidence:{sqlState:'40P01',operationId:f.id,attemptId:i.attemptId,closure:'ROLLED_BACK'}});
    await repeatedSweep([f.vendorId],'D1 no duplicate');expect(counts.get(f.id)).toBe(2);
  });
  it('C5C13216 D2 D10 actual raw40001 recovery preserves distinct replacement sources',async()=>{
    const f=await replacementTwo();rawConflicts.set(f.id,1);await internal(input(f,'raw-recovery'));
    const s=await checkpoint('D2 raw40001 recovered exact sources',f.vendorId);expect(counts.get(f.id)).toBe(2);await verifySources(s,f);expect(canonical(f.id).map(r=>r.transactionResult)).toEqual(['rolled back','committed']);
    const retry=JSON.parse(s.attempts[0].events.find((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK').reasonDetail);expect(retry.evidence).toMatchObject({sqlState:'40001',databasePhase:'STATEMENT',runtime:{client:'7.10.1',adapter:'7.10.1',pg:'8.16.3'}});
  });
  it('C5C13216 D3 actual deadlock exhaustion deferred worker recovery V3 strict history',async()=>{
    const f=await normal(),i=input(f,'deadlock-exhaustion');deadlocks.set(f.id,3);await expect(internal(i)).rejects.toMatchObject({code:'P2034'});
    let s=await checkpoint('D3 three real deadlocks no partial authority',f.vendorId);const old=s.attempts[0];expect(counts.get(f.id)).toBe(3);expect((await target(s,f)).status).toBe('DRAFT');
    const e=JSON.parse(old.reasonDetail);expect(e.kind).toBe('C5C13216_CONFIRMED_EXHAUSTION_V3');expect(e.confirmedAborts.map((x:any)=>x.sqlState)).toEqual(['40P01','40P01','40P01']);
    const {isSupportedExhaustion}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');expect(isSupportedExhaustion(old)).toBe(true);
    for(const mutate of [(x:any)=>x.confirmedAborts[0].runtime.client='6.19.3',(x:any)=>x.confirmedAborts[0].attemptId='wrong',(x:any)=>x.confirmedAborts[0].closure='UNRESOLVED',(x:any)=>x.confirmedAborts[0].sqlState='22012']){const bad=JSON.parse(old.reasonDetail);mutate(bad);expect(isSupportedExhaustion({...old,reasonDetail:JSON.stringify(bad)})).toBe(false);}
    await repeatedSweep([f.vendorId],'D3 before due');expect(counts.get(f.id)).toBe(3);await due(old);await sweep({vendorIds:[f.vendorId]});s=await checkpoint('D3 actual deferred deadlock success',f.vendorId);
    expect(counts.get(f.id)).toBe(4);expect(s.attempts).toHaveLength(2);expect((await target(s,f)).status).toBe('APPROVED');expect(s.attempts.find((a:any)=>a.id===old.id)).toEqual(old);await repeatedSweep([f.vendorId],'D3 after success');expect(counts.get(f.id)).toBe(4);
  });
  it('C5C13216 D5 permanent22012 excludes immediate deferred and retired replay',async()=>{
    const f=await normal(),i=input(f,'permanent');divideErrorId=f.id;const e=await internal(i).then(()=>null,(e:any)=>e);expect(e.code).toBe('P2010');expect(confirmedPostgresAbort(e,'settlement-approval')).toBeNull();
    expect(postgresOperationReport(e)?.transactions[0]).toMatchObject({status:'ROLLED_BACK',observations:[{sqlState:'22012'}]});expect(counts.get(f.id)).toBe(1);
    await assertRetired(i);await repeatedSweep([f.vendorId],'D5 retirement grants no replay');const state=await checkpoint('D5 exact permanent rollback retirement no replay',f.vendorId);expect(counts.get(f.id)).toBe(1);expect((await target(state,f)).status).toBe('DRAFT');
  });
  it('C5C13216 D4 canonical COMMIT conflict completes automatic recovery',async()=>{
    const a=await normal(),b=await normal(),ia=input(a,'commit-a'),ib=input(b,'commit-b');const ga=latch(),gb=latch(),ra=latch(),rb=latch();
    beforeCommit=async(_tx:any,rec:any)=>{if(counts.get(rec.canonicalId)!==1)return;if(rec.canonicalId===a.id){ra.open();await ga.promise;}if(rec.canonicalId===b.id){rb.open();await gb.promise;}};
    const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js');const originalEvent=own.appendManagedEvent;let rollbackCheckpoint=0;
    const eventSpy=vi.spyOn(own,'appendManagedEvent').mockImplementation(async(identity:any,data:any)=>{const args={data};if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&JSON.parse(args.data.reasonDetail).execution===2){const f=args.data.attemptId===ia.attemptId?a:b;const state=await checkpoint('D4 independent rollback BEFORE second execution',f.vendorId);expect((await target(state,f)).status).toBe('DRAFT');expect(state.attempts[0].outcome).toBe('STARTED');expect(state.attempts[0].events.some((e:any)=>e.outcome==='APPROVED')).toBe(false);rollbackCheckpoint++;}return originalEvent(identity,data);});
    const pa=internal(ia),pb=internal(ib);void pa.catch(()=>{});void pb.catch(()=>{});
    try {await waitBoth(Promise.all([ra.promise,rb.promise]));ga.open();await pa;gb.open();await pb;
      const sa=await checkpoint('D4 canonical commit first',a.vendorId),sb=await checkpoint('D4 canonical commit conflict recovered',b.vendorId);
      const evidence=[...sa.attempts,...sb.attempts].flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK').map((e:any)=>JSON.parse(e.reasonDetail).evidence);
      expect(evidence).toHaveLength(1);expect(evidence[0]).toMatchObject({sqlState:'40001',databasePhase:'COMMIT',closure:'COMMIT_ABORTED'});expect(counts.get(a.id)!+counts.get(b.id)!).toBe(3);expect(rollbackCheckpoint).toBe(1);
    } finally {ga.open();gb.open();beforeCommit=null;eventSpy.mockRestore();await Promise.allSettled([pa,pb]);}
  });

  it('C5C13216 payout actual ORM deadlock retries complete RC owner without duplicated lines',async()=>{
    const f=await normal();await approval.approveSettlementApproval(f.id,'payout-setup');const line=(await snapshot(f.vendorId)).approvals.find((a:any)=>a.id===f.id).lines[0];let executions=0;const errors:any[]=[];
    payoutHook=async(tx:any,rec:any,delegate:any,args:any)=>{executions++;if(executions!==1)return delegate.create(args);
      let ready!:()=>void,go!:()=>void;const acquired=new Promise<void>(r=>ready=r),gate=new Promise<void>(r=>go=r);let otherPid=0;
      const opponent=db.$transaction(async h=>{const [r]=await h.$queryRaw`SELECT pg_backend_pid() AS pid`;otherPid=r.pid;await h.$queryRaw`SELECT "id" FROM "SettlementApprovalLine" WHERE "id"=${line.id} FOR UPDATE`;ready();await gate;await h.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${f.vendorId} FOR UPDATE`;},{timeout:5000});void opponent.catch(()=>{});await acquired;
      await tx.$executeRawUnsafe("SET LOCAL deadlock_timeout='100ms'");const create=delegate.create(args);void create.catch(()=>{});
      try {await waitLock(rec.runtime.pid);await lockEvidence('ordinary payout line FK versus reverse diagnostic Vendor wait',[rec.runtime.pid,otherPid]);go();return await create;}
      catch(e){errors.push(e);throw e;}finally{go();await opponent;}
    };
    try {const {preparePayoutBatch}=await import('../backend/src/modules/finance/finance.service.js');const batch=await preparePayoutBatch({vendorId:f.vendorId},'payout-admin');
      const state=await snapshot(f.vendorId);seen.add(f.vendorId);expect(executions).toBe(2);expect(errors).toHaveLength(1);expect(confirmedPostgresAbort(errors[0],'ordinary-payout')).toMatchObject({sqlState:'40P01',closure:'ROLLED_BACK'});
      expect(state.payouts).toHaveLength(1);expect(state.payouts[0].id).toBe(batch.id);expect(Number(state.payouts[0].netAmount)).toBe(176);expect(state.payouts[0].lines.map((l:any)=>l.settlementApprovalLineId)).toEqual([line.id]);expect(state.sources).toHaveLength(0);expect(state.claims).toHaveLength(0);
      console.info('C5C1_CHECKPOINT',JSON.stringify({label:'ordinary RC payout retries actual40P01 exact176 no duplicate',state}));console.info('APPLICATION_PG_AUTHORITY',JSON.stringify(postgresOperationReport(errors[0])));
    }finally{payoutHook=null;}
  });

  async function helperPadding(f:any){
    if(await db.vendor.count({where:{id:'helper-padding-vendor'}}))return;
    await db.vendor.create({data:{id:'helper-padding-vendor',name:'query-plan padding only'}});
    await db.shopifyOrder.create({data:{id:'helper-padding-order',sourceShopifyOrderId:'helper-padding-order',sourceShopifyOrderNumber:'#padding'}});
    await db.vendorAllocation.create({data:{id:'helper-padding-allocation',sourceShopifyOrderId:'helper-padding-order',sourceShopifyOrderNumber:'#padding',originalVendorId:'helper-padding-vendor',assignedVendorId:'helper-padding-vendor'}});
    const {randomBytes}=await import('node:crypto');
    await db.refundRecord.createMany({data:Array.from({length:5000},(_,i)=>({id:`padding-refund-${i}`,sourceShopifyRefundId:`padding-refund-${i}`,vendorAllocationId:'helper-padding-allocation',sourceShopifyOrderId:'helper-padding-order',sourceShopifyOrderNumber:randomBytes(790).toString('hex'),status:'pending'}))});
    await db.$executeRawUnsafe('ANALYZE "RefundRecord"');
    console.info('HELPER_PADDING',JSON.stringify({rows:5000,monetaryAuthorityCreated:false,role:'natural primary-key plans; no index/schema/session planner changes'}));
  }
  function installHelperConflicts(){
    helperSetup=async(rec:any)=>{
      const f=helperFixture.getStore();if(!f||(helperPlans.get(f.id)||0)<=0)return;
      helperPlans.set(f.id,helperPlans.get(f.id)!-1);const recordId=f.refunds[(counts.get(f.id)!-1)%2].refundRecordId;
      const before=await db.refundRecord.findUniqueOrThrow({where:{id:recordId}});
      await db.$executeRaw`UPDATE "RefundRecord" SET "amount"="amount" WHERE "id"=${recordId}`;
      expect(await db.refundRecord.findUniqueOrThrow({where:{id:recordId}})).toEqual(before);
      const pool=new pg.Pool({connectionString:databaseUrl,max:2,query_timeout:0}),pivot=await pool.connect(),first=await pool.connect();
      rec.ssiCompetitors={recordId,allocationId:f.allocationId,logicalValuesUnchanged:true};
      try {
        await pivot.query('BEGIN ISOLATION LEVEL SERIALIZABLE');await first.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        await pivot.query('SELECT "id" FROM "VendorAllocation" WHERE "id"=$1',[f.allocationId]);
        await first.query('UPDATE "VendorAllocation" SET "allocationStatus"="allocationStatus" WHERE "id"=$1',[f.allocationId]);
        await pivot.query('UPDATE "RefundRecord" SET "amount"="amount" WHERE "id"=$1',[recordId]);
        await first.query('COMMIT');
        rec.ssiCompetitors.pivotPid=(await pivot.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        rec.pendingPivot={pool,pivot,first};
      }catch(error){for(const c of [pivot,first]){try{await c.query('ROLLBACK');}catch{}c.release();}await pool.end();throw error;}
    };
    helperStart=async(rec:any)=>{if(!rec.pendingPivot||helperMode==='before-commit')return;const {pool,pivot,first}=rec.pendingPivot;delete rec.pendingPivot;
      try {await pivot.query('COMMIT');rec.ssiCompetitors.pivotCommittedBeforeHelperReads=true;}catch(error:any){console.info('PIVOT_ABORT_DIAGNOSTIC',JSON.stringify({code:error.code,detail:error.detail,where:error.where,rec}));throw error;}
      finally{pivot.release();first.release();await pool.end();}
    };
  }
  const withHelper=(f:any,fn:()=>Promise<any>)=>helperFixture.run(f,fn);
  it('C5C13217 H2 actual read-only replacement helper40001 recovers exact complete canonical',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);const i=input(f,'helper-once');
    await withHelper(f,()=>internal(i));const s=await checkpoint('H2 actual helper40001 exact sources',f.vendorId);
    console.info('HELPER_CAUSAL_REPORT',JSON.stringify(postgresOperationReport(lastCanonicalError)));
    expect(counts.get(f.id)).toBe(2);await verifySources(s,f);expect(canonical(f.id).map(r=>r.transactionResult)).toEqual(['rolled back','committed']);
    const receipts=s.attempts[0].events.filter((e:any)=>e.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4');expect(receipts).toHaveLength(1);
    expect(JSON.parse(receipts[0].reasonDetail)).toMatchObject({kind:'C5C13217_HELPER_ABORT_RECEIPT_V4',replayPermission:false,evidence:{category:'APPLICATION_POSTGRES_HELPER_ABORT_V4',sqlState:'40001',closure:'ROLLED_BACK',helper:{outerClosure:'ROLLED_BACK',causalAssociation:'EXACT_HELPER_REJECTION_OBJECT'}}});
    expect(records.filter(r=>r.helperOwner&&r.transactionResult==='rolled back')).toHaveLength(1);
  });
  it('C5C13217 H5 actual permanent helper22012 aborts both without recovery permission',async()=>{
    const f=await replacementTwo();let once=true;helperStart=async(_rec:any,tx:any)=>{if(once){once=false;await tx.$queryRaw`SELECT 1 / 0`;}};
    const error=await internal(input(f,'helper-permanent')).then(()=>null,(e:any)=>e);console.info('HELPER_CAUSAL_REPORT',JSON.stringify(postgresOperationReport(error)));
    expect(error.code).toBe('P2010');expect(confirmedPostgresAbort(error,'settlement-approval')).toBeNull();
    const r=postgresOperationReport(error)!;expect(r.helpers[0].sameRejectionObject).toBe(true);expect(r.transactions.map(t=>t.status)).toEqual(['ROLLED_BACK','ROLLED_BACK']);expect(r.transactions[1].observations[0].sqlState).toBe('22012');
    await repeatedSweep([f.vendorId],'H5 no helper permanent replay');const s=await checkpoint('H5 helper and outer rollback',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(s.sources).toHaveLength(0);expect((await target(s,f)).status).toBe('DRAFT');
  });

  function verifyHelperReceiptRollback(f:any){
    const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);let observed=0;
    const probe=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{
      if(args.data.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4'){
        const report=postgresOperationReport(lastCanonicalError)!;expect(report.helpers[0].sameRejectionObject).toBe(true);expect(report.transactions.map(t=>t.status)).toEqual(['ROLLED_BACK','ROLLED_BACK']);expect(report.transactions[0].observations).toHaveLength(0);expect(report.transactions[1].observations[0]).toMatchObject({sqlState:'40001',phase:'STATEMENT'});
        const state=await checkpoint('independent helper AND outer rollback before continuation',f.vendorId);expect((await target(state,f)).status).toBe('DRAFT');expect(state.sources).toHaveLength(0);expect(state.attempts.some((a:any)=>a.outcome==='APPROVED')).toBe(false);observed++;
        console.info('HELPER_CAUSAL_REPORT',JSON.stringify(report));
      }
      return original(args);
    });return {stop:()=>probe.mockRestore(),count:()=>observed};
  }
  async function helperExhaust(f:any){helperPlans.set(f.id,1);conflicts.set(f.id,2);await withHelper(f,()=>sweep({vendorIds:[f.vendorId]}));const state=await checkpoint('three actual supported aborts helper then main twice',f.vendorId);expect(counts.get(f.id)).toBe(3);expect(state.attempts).toHaveLength(1);const old=state.attempts[0];expect(JSON.parse(old.reasonDetail).kind).toBe('C5C13217_CONFIRMED_EXHAUSTION_V4');expect(retirement.isSupportedExhaustion(old)).toBe(true);return old;}
  it('C5C13217 deferred actual helper exhaustion before-due then worker success one root',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const check=verifyHelperReceiptRollback(f);
    try {const old=await helperExhaust(f);await repeatedSweep([f.vendorId],'helper before due');expect(counts.get(f.id)).toBe(3);await due(old);await withHelper(f,()=>sweep({vendorIds:[f.vendorId]}));
      const state=await checkpoint('actual deferred helper recovery',f.vendorId);expect(counts.get(f.id)).toBe(4);expect(state.attempts).toHaveLength(2);expect(state.attempts.find((a:any)=>a.id===old.id)).toEqual(old);await verifySources(state,f);expect(check.count()).toBe(1);await repeatedSweep([f.vendorId],'helper already succeeded');expect(counts.get(f.id)).toBe(4);
    }finally{check.stop();}
  });
  it('C5C13217 persistent mixed helper and main conflicts share nine allocated slots',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const first=await helperExhaust(f);await due(first);
    conflicts.set(f.id,3);await withHelper(f,()=>sweep({vendorIds:[f.vendorId]}));let state=await checkpoint('main round follows helper root',f.vendorId);expect(counts.get(f.id)).toBe(6);const second=await latest(state);expect(JSON.parse(second.reasonDetail).kind).toBe('C5C13216_CONFIRMED_EXHAUSTION_V3');
    await due(second,2);conflicts.set(f.id,3);await withHelper(f,()=>sweep({vendorIds:[f.vendorId]}));state=await checkpoint('helper and main cap nine',f.vendorId);expect(counts.get(f.id)).toBe(9);expect(state.attempts).toHaveLength(3);expect(state.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')).toHaveLength(9);await repeatedSweep([f.vendorId],'no fourth helper budget');expect(counts.get(f.id)).toBe(9);expect((await target(state,f)).status).toBe('DRAFT');expect(state.sources).toHaveLength(0);
  });
  it('C5C13217 mixed one attempt helper then main abort then success preserves V3 and V4 causes',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);conflicts.set(f.id,1);await withHelper(f,()=>internal(input(f,'helper-main')));
    const state=await checkpoint('helper main same attempt',f.vendorId);expect(counts.get(f.id)).toBe(3);await verifySources(state,f);const retry=state.attempts[0].events.filter((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK').map((e:any)=>JSON.parse(e.reasonDetail));expect(retry.map((e:any)=>e.kind)).toEqual(['C5C13217_CONFIRMED_CANONICAL_ABORT_V4','C5C13216_CONFIRMED_CANONICAL_ABORT_V3']);
  });
  it('C5C13217 permanent helper within supported mixed history stops recovery',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);const prior=helperStart;let seen=0;helperStart=async(rec:any,tx:any)=>{if(++seen===2)await tx.$queryRaw`SELECT 1 / 0`;else await prior(rec,tx);};
    const error=await withHelper(f,()=>internal(input(f,'helper-permanent-mixed'))).then(()=>null,(e:any)=>e);expect(error.code).toBe('P2010');expect(confirmedPostgresAbort(error,'settlement-approval')).toBeNull();await repeatedSweep([f.vendorId],'mixed permanent stays closed');const state=await checkpoint('mixed permanent helper',f.vendorId);expect(counts.get(f.id)).toBe(2);expect(state.attempts[0].reasonDetail).toBeNull();expect(state.sources).toHaveLength(0);
  });
  it('C5C13217 H7 successful read-only helper followed by outer40001 keeps main V3 retry',async()=>{
    const f=await replacementTwo();conflicts.set(f.id,1);await internal(input(f,'helper-success-main-abort'));const state=await checkpoint('successful helper safe complete main replay',f.vendorId);expect(counts.get(f.id)).toBe(2);await verifySources(state,f);expect(state.attempts[0].events.some((e:any)=>e.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4')).toBe(false);expect(records.filter(r=>r.helperOwner).every(r=>r.transactionResult==='committed')).toBe(true);
  });
  it('C5C13217 H8 same helper conflict with unrelated outer error does not authorize replay',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);helperCorruptOuter=true;
    const error=await withHelper(f,()=>internal(input(f,'unrelated-outer'))).then(()=>null,(e:any)=>e);expect(error.message).toBe('UNRELATED_OUTER_APPLICATION_FAILURE');const report=postgresOperationReport(error)!;expect(report.helpers[0].sameRejectionObject).toBe(false);expect(confirmedPostgresAbort(error,'settlement-approval')).toBeNull();helperCorruptOuter=false;await repeatedSweep([f.vendorId],'unrelated cause denied');const state=await checkpoint('unrelated canonical cause',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(state.sources).toHaveLength(0);console.info('HELPER_CAUSAL_REPORT',JSON.stringify(report));
  });
  it('C5C13217 H8 helper rollback cannot substitute for unconfirmed outer closure',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);helperTerminateOuter=true;
    const error=await withHelper(f,()=>internal(input(f,'unconfirmed-outer'))).then(()=>null,(e:any)=>e);helperTerminateOuter=false;const report=postgresOperationReport(error)!;console.info('HELPER_CAUSAL_REPORT',JSON.stringify(report));expect(report.transactions[1].status).toBe('ROLLED_BACK');expect(report.transactions[0].status).not.toBe('ROLLED_BACK');expect(confirmedPostgresAbort(error,'settlement-approval')).toBeNull();await repeatedSweep([f.vendorId],'unconfirmed outer denied');const state=await checkpoint('helper success cannot prove main closure',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(state.sources).toHaveLength(0);
  });
  it('C5C13217 H3 readonly helper COMMIT control does not invent a helper write-skew failure',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);helperMode='before-commit';let pivotAborts=0;
    helperFinish=async(rec:any)=>{if(!rec.pendingPivot)return;const {pool,pivot,first}=rec.pendingPivot;delete rec.pendingPivot;try{const error=await pivot.query('COMMIT').then(()=>null,(e:any)=>e);expect(error.code).toBe('40001');pivotAborts++;console.info('READONLY_HELPER_COMMIT_CONTROL',JSON.stringify({pivotSqlstate:error.code,helperPid:rec.runtime.pid,financialHelperWritesAdded:false}));}finally{pivot.release();first.release();await pool.end();}};
    await withHelper(f,()=>internal(input(f,'readonly-commit')));const state=await checkpoint('actual read-only helper commits; competing pivot and later outer upsert abort',f.vendorId);expect(pivotAborts).toBe(1);expect(counts.get(f.id)).toBe(2);expect(canonical(f.id)[0].error.code).toBe('P2034');await verifySources(state,f);expect(records.filter(r=>r.helperOwner).every(r=>r.transactionResult==='committed')).toBe(true);expect(state.attempts[0].events.some((e:any)=>e.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4')).toBe(false);
  });

  it('C5C13217 V4 genuine history rejects field corruption and preserves historical V1 V2 V3 readers',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const old=await helperExhaust(f);const rejected:string[]=[];
    function check(name:string,change:(e:any,row:any)=>void){const row=structuredClone(old),e=JSON.parse(row.reasonDetail);change(e,row);row.reasonDetail=JSON.stringify(e);for(const v of row.events){if(v.outcome==='TECHNICAL_FAILURE')v.reasonDetail=row.reasonDetail;else if(v.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4'){const d=JSON.parse(v.reasonDetail);d.evidence=e.confirmedAborts[0];v.reasonDetail=JSON.stringify(d);}else if(v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'){const d=JSON.parse(v.reasonDetail);d.evidence=e.confirmedAborts[d.evidence.execution-1];v.reasonDetail=JSON.stringify(d);}}expect(retirement.isSupportedExhaustion(row),name).toBe(false);rejected.push(name);}
    for(const [name,mutate] of Object.entries({unprovenHelperCommit:(e:any)=>{e.confirmedAborts[0].databasePhase='COMMIT';e.confirmedAborts[0].closure='COMMIT_ABORTED';},malformedMain:(e:any)=>e.confirmedAborts[1]=null,runtime:(e:any)=>e.confirmedAborts[0].runtime.pg='other',helper:(e:any)=>e.confirmedAborts[0].helper.name='unrelated',execution:(e:any)=>e.confirmedAborts[0].helper.executionId=e.confirmedAborts[1].executionId,attempt:(e:any)=>e.confirmedAborts[0].attemptId='other',operation:(e:any)=>e.confirmedAborts[0].operationId='other',vendor:(e:any)=>e.confirmedAborts[0].vendorId='other',outerTransaction:(e:any)=>e.confirmedAborts[0].helper.outerTransactionId=e.confirmedAborts[0].transactionId,outerConnection:(e:any)=>e.confirmedAborts[0].helper.outerConnectionId=e.confirmedAborts[0].connectionId,cause:(e:any)=>e.confirmedAborts[0].helper.causalAssociation=null,helperClosure:(e:any)=>e.confirmedAborts[0].closure='UNRESOLVED',outerClosure:(e:any)=>e.confirmedAborts[0].helper.outerClosure='COMMITTED',permanent:(e:any)=>e.confirmedAborts[0].sqlState='22012',noncanonical:(e:any)=>e.confirmedAborts[0].phase='BOOKKEEPING',duplicate:(e:any)=>e.confirmedAborts[1].executionId=e.confirmedAborts[0].executionId,helperTransaction:(e:any)=>e.confirmedAborts[0].transactionId='invalid',effects:(e:any)=>e.confirmedAborts[0].helper.durableEffects='UNKNOWN',policy:(e:any)=>e.recoveryPolicy.totalBudget=18,slot:(_e:any,row:any)=>row.events=row.events.filter((v:any)=>v.id!==`c5c13:slot:${row.id}:1`),receipt:(_e:any,row:any)=>row.events=row.events.filter((v:any)=>v.reasonCode!=='CANONICAL_HELPER_ABORT_PROVEN_V4')})){check(name,mutate as any);}
    const fs=await import('node:fs/promises');const v=databaseMajor===16?'16':'18',accepted:any[]=[];
    for(const [kind,histories] of Object.entries({v1:[...portable.v1Scoped,...portable.v1Precise],v2:portable.v2,v3:portable.v3})){let found=false;for(const a of histories){const row={...a,completedAt:new Date(a.completedAt!)};if(retirement.isSupportedExhaustion(row)){accepted.push({artifact:'checked-in:'+kind,kind:JSON.parse(a.reasonDetail!).kind,id:a.id});found=true;break;}}expect(found,kind).toBe(true);}
    console.info('V4_HISTORY_VALIDATION',JSON.stringify({rejected,accepted,genuineNewHistory:old.id}));
  });
  it('C5C13217 current restrictions manual cancellation and known success remain authoritative',async()=>{
    // One new V4 source history, then material state changes on that exact financial operation.
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const old=await helperExhaust(f);await due(old);
    await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});await repeatedSweep([f.vendorId],'V4 current restriction no claim');expect(counts.get(f.id)).toBe(3);expect((await snapshot(f.vendorId)).attempts).toHaveLength(1);
    await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});
    if(databaseMajor===16){await approval.cancelSettlementApproval(f.id,'helper-cancel-admin');await repeatedSweep([f.vendorId],'V4 cancellation wins');const state=await checkpoint('V4 cancellation retained',f.vendorId);expect((await target(state,f)).status).toBe('CANCELLED');expect(state.sources).toHaveLength(0);expect(counts.get(f.id)).toBe(3);}
    else{await approval.approveSettlementApproval(f.id,'helper-manual-admin');await repeatedSweep([f.vendorId],'V4 manual success wins');const state=await checkpoint('V4 manual financial authority',f.vendorId);await verifySources(state,f);expect(counts.get(f.id)).toBe(4);expect(state.attempts).toHaveLength(1);}
  });
  it('C5C13217 helper receipt bookkeeping failure grants no next execution',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const spy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4')throw new Error('test receipt storage rejected');return original(args);});
    try{await expect(withHelper(f,()=>internal(input(f,'receipt-fail')))).rejects.toThrow('test receipt storage rejected');}finally{spy.mockRestore();}
    await repeatedSweep([f.vendorId],'no receipt no next execution');const state=await checkpoint('receipt bookkeeping rejection',f.vendorId);expect(counts.get(f.id)).toBe(1);expect(state.sources).toHaveLength(0);expect(state.attempts[0].outcome).toBe('UNKNOWN');expect(retirement.isSupportedExhaustion(state.attempts[0])).toBe(false);
  });
  it('C5C13217 helper root and resolved hold share original cap',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();const root=await helperExhaust(f);await due(root);conflicts.set(f.id,3);await sweep({vendorIds:[f.vendorId]});const second=await latest(await snapshot(f.vendorId));await due(second,2);conflicts.set(f.id,2);
    const original=prisma.settlementAutoApprovalAttemptEvent.create.bind(prisma.settlementAutoApprovalAttemptEvent);const spy=vi.spyOn(prisma.settlementAutoApprovalAttemptEvent,'create').mockImplementation(async(args:any)=>{if(args.data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&JSON.parse(args.data.reasonDetail).execution===3)await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});return original(args);});try{await sweep({vendorIds:[f.vendorId]});}finally{spy.mockRestore();}
    await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});await repeatedSweep([f.vendorId],'V4 no hold budget reset');const state=await checkpoint('V4 shared hold technical nine slots',f.vendorId);expect(counts.get(f.id)).toBe(9);expect(state.attempts).toHaveLength(3);expect((await latest(state)).outcome).toBe('BLOCKED');expect(state.sources).toHaveLength(0);
  });

  it('C5C13217 H9 concurrent actual replacement helpers remain exact Vendor owned',async()=>{
    const bad=await replacementTwo(),good=await replacementTwo();let hit=0,release!:()=>void;const go=new Promise<void>(r=>release=r);const pids:number[]=[];
    helperStart=async(rec:any,tx:any)=>{pids.push(rec.runtime.pid);if(++hit===2)release();await go;if(helperFixture.getStore().id===bad.id)await tx.$queryRaw`SELECT 1 / 0`;};
    const outcomes=await Promise.allSettled([withHelper(bad,()=>internal(input(bad,'concurrent-permanent'))),withHelper(good,()=>internal(input(good,'concurrent-success')))]);
    expect(new Set(pids.slice(0,2)).size).toBe(2);expect(outcomes[0].status).toBe('rejected');expect(outcomes[1].status).toBe('fulfilled');if(outcomes[0].status!=='rejected')throw new Error('missing actual rejected helper');const report=postgresOperationReport(outcomes[0].reason)!;expect(report.identity).toMatchObject({operationId:bad.id,vendorId:bad.vendorId});expect(confirmedPostgresAbort(outcomes[0].reason,'settlement-approval')).toBeNull();
    const a=await checkpoint('concurrent helper rejected Vendor',bad.vendorId),b=await checkpoint('concurrent helper approved other Vendor',good.vendorId);expect(a.sources).toHaveLength(0);await verifySources(b,good);expect(counts.get(bad.id)).toBe(1);expect(counts.get(good.id)).toBeGreaterThanOrEqual(1);expect(counts.get(good.id)).toBeLessThanOrEqual(3);for(const r of canonical(good.id).filter(r=>r.transactionResult==='rolled back'))expect(r.error.code).toBe('P2034');expect(b.attempts).toHaveLength(1);expect(b.attempts[0].events.some((e:any)=>e.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4')).toBe(false);console.info('HELPER_CONCURRENT_OWNERSHIP',JSON.stringify({errorReport:report,pids}));
  });
  it('C5C13217 H10 reused physical clients do not retain helper conflict authority',async()=>{
    const f=await replacementTwo();await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);await withHelper(f,()=>internal(input(f,'reuse-supported')));const first=postgresOperationReport(lastCanonicalError)!;const g=await replacementTwo();helperStart=async(_rec:any,tx:any)=>{await tx.$queryRaw`SELECT 1 / 0`;};const error=await internal(input(g,'reuse-permanent')).then(()=>null,(e:any)=>e),second=postgresOperationReport(error)!;
    const shared=first.transactions.map(t=>t.connectionId).filter(id=>second.transactions.some(t=>t.connectionId===id));const children=records.filter(r=>r.helperOwner).slice(0,2);expect(children[0].runtime.pid).toBe(children[1].runtime.pid);expect(children.map(r=>r.transactionResult)).toEqual(['rolled back','committed']);expect(first.executionId).not.toBe(second.executionId);expect(second.transactions.flatMap(t=>t.observations).filter(o=>o.sqlState==='40001')).toHaveLength(0);expect(confirmedPostgresAbort(error,'settlement-approval')).toBeNull();await verifySources(await checkpoint('prior helper recovery remains exact after client reuse',f.vendorId),f);expect((await checkpoint('later permanent helper no inherited authority',g.vendorId)).sources).toHaveLength(0);console.info('HELPER_PHYSICAL_REUSE',JSON.stringify({first,second,shared,actualReusedHelperPid:children[0].runtime.pid,scope:'failed helper and successful fresh canonical helper reuse; later separate permanent operation has own clean evidence'}));
  });
  it('C5C13217 H6 H11 diagnostic handled and multiple helpers grant no main permission',async()=>{
    // Observer contract diagnostic only. The real canonical helper has no catch/second call.
    let handled:any;await observePostgresOperation({owner:'settlement-approval',operationId:'handled-diagnostic'},()=>prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT 1`;try{await observeReplacementBridge(()=>prisma.$transaction(async child=>{await child.$queryRaw`SELECT 1 / 0`;}));}catch(e){handled=e;}return 'success';}));expect(postgresOperationReport(handled)).toBeNull();expect(confirmedPostgresAbort(handled,'settlement-approval')).toBeNull();
    const rejected=await observePostgresOperation({owner:'settlement-approval',operationId:'multiple-diagnostic'},()=>prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT 1`;for(let i=0;i<2;i++){try{await observeReplacementBridge(()=>prisma.$transaction(async child=>{await child.$queryRaw`SELECT 1 / 0`;}));}catch(e){if(i===1)throw e;}}})).then(()=>null,(e:any)=>e);const report=postgresOperationReport(rejected)!;expect(report.valid).toBe(false);expect(report.transactions).toHaveLength(3);expect(confirmedPostgresAbort(rejected,'settlement-approval')).toBeNull();console.info('HELPER_HANDLED_MULTIPLE_DIAGNOSTIC',JSON.stringify({scope:'nonfinancial observer-negative; not canonical helper runtime proof',report}));
  });

 it('C5C1331 actual managed process producer and recovery',async()=>{
 const phase=process.env.C5C1331_PHASE,mode=process.env.C5C1331_MODE??'after-slot';const fs=await import('node:fs/promises');
 const key='c5c1331-process-meta';
 if(phase==='produce'){
 const f=['helper','fence-helper'].includes(mode)?await replacementTwo():await normal();const id=f.id+'-interrupted';await db.vendor.create({data:{id:key,name:JSON.stringify({f,id})}});
 if(mode.startsWith('reverse-')){
 if(mode==='reverse-tech')conflicts.set(f.id,3);else await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});
 await internal({settlementApprovalId:f.id,expectedVendorId:f.vendorId,attemptId:id}).catch(()=>{});
 const initial=(await snapshot(f.vendorId)).attempts[0];if(mode==='reverse-tech'){expect(initial.reasonCode).toBe('CONFIRMED_SERIALIZABLE_RETRY_EXHAUSTED_V1');await due(initial);}else{expect(initial.outcome).toBe('BLOCKED');await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});}
 }
 const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js');const original=own.appendManagedEvent;
 const gate=async()=>{console.info('INTERRUPTION_GATE',JSON.stringify({mode,f,id}));if(mode.startsWith('loss')||mode.startsWith('fence-')){const deadline=performance.now()+12000;while(performance.now()<deadline){try{await fs.access(process.env.C5C1331_RELEASE!);return;}catch{await new Promise(r=>setTimeout(r,20));}}throw new Error('test release not observed');}await new Promise<void>(()=>{});};
 const hook=vi.spyOn(own,'appendManagedEvent').mockImplementation(async(identity:any,args:any)=>{if(mode==='before-slot'&&args.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')await gate();const r=await original(identity,args);if(['after-slot','loss','reverse-tech','reverse-hold'].includes(mode)&&args.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')await gate();return r;});
 if(mode.startsWith('fence-')){
 const reasons:any={'fence-slot':'CANONICAL_EXECUTION_AUTHORIZED_V1','fence-retry':'SERIALIZABLE_TRANSACTION_ROLLED_BACK','fence-helper':'CANONICAL_HELPER_ABORT_PROVEN_V4','fence-attempt':'ATTEMPT_CREATED','fence-success':'CANONICAL_APPROVAL_COMMITTED'};
 mutationGate=async(args:any)=>{if(args.data.reasonCode===reasons[mode])await gate();};
 if(mode==='fence-retry')conflicts.set(f.id,1);
 if(mode==='fence-helper'){await helperPadding(f);installHelperConflicts();helperPlans.set(f.id,1);}
 }
 if(mode==='failure'){divideErrorId=f.id;beforeOutcomeWrite=async(args:any)=>{if(args.data.outcome==='TECHNICAL_FAILURE')await gate();};}
 if(['writes','losswrites'].includes(mode))afterHeader=async()=>gate();if(mode==='helper')helperStart=async()=>gate();
 try{if(mode.startsWith('loss')||mode.startsWith('fence-')){await expect(withHelper(f,()=>internal({settlementApprovalId:f.id,expectedVendorId:f.vendorId,attemptId:id}))).rejects.toThrow(/MANAGED_EXECUTION_(OWNER_UNAVAILABLE|SERVER_OWNER_LOST)/);const state=await snapshot(f.vendorId);if(mode==='losswrites'||mode.startsWith('fence-')){expect(state.attempts.find((a:any)=>a.id===id)?.outcome).not.toBe('APPROVED');}else{expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);}expect(counts.get(f.id)??0).toBe(['losswrites','fence-retry','fence-helper','fence-success'].includes(mode)?1:0);}else if(mode.startsWith('reverse-'))await sweep({vendorIds:[f.vendorId]});else await internal({settlementApprovalId:f.id,expectedVendorId:f.vendorId,attemptId:id});}finally{hook.mockRestore();}return;
 }
 if(phase==='other'){const independent=await normal();await internal(input(independent,'unrelated-progress'));expect((await checkpoint('unrelated Vendor progress during active owner',independent.vendorId)).approvals.find((a:any)=>a.id===independent.id).status).toBe('APPROVED');return;}
 const meta=JSON.parse((await db.vendor.findUniqueOrThrow({where:{id:key}})).name),f=meta.f;f.periodEnd=new Date(f.periodEnd);watch.set(f.id,f.vendorId);
 if(phase==='hold-resolve'||phase==='hold-budget'){
 await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});await sweep({vendorIds:[f.vendorId]});const blocked=await checkpoint('interruption continuation respects actual hold',f.vendorId);expect(blocked.attempts.some((a:any)=>a.outcome==='BLOCKED')).toBe(true);expect((await target(blocked,f)).status).toBe('DRAFT');
 await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('resolved hold shares interruption technical root '+phase,f.vendorId);expect(state.attempts).toHaveLength(3);if(phase==='hold-resolve'){expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);}else{expect((await target(state,f)).status).toBe('DRAFT');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(0);}await repeatedSweep([f.vendorId],'mixed hold no fourth allocation');expect((await snapshot(f.vendorId)).attempts).toHaveLength(3);return;
 }
 if(phase?.startsWith('restriction-')){
 const status=await import('../backend/src/modules/vendors/vendor-status.service.js'),access=await import('../backend/src/modules/vendor-access/restricted-vendor.js');
 const restrict=async()=>{await status.updateVendorStatus(f.vendorId,{status:'inactive',reason:'local interruption restriction transition'});await expect(access.assertVendorOperationalAccess(f.vendorId)).rejects.toMatchObject({name:'RestrictedVendorError'});};
 let afterBarrier:any=null,slotSpy:any=null;
 if(phase==='restriction-before')await restrict();
 if(phase==='restriction-after-retire'){
 const impl=prisma.$transaction.getMockImplementation()!;let once=true;afterBarrier=prisma.$transaction;afterBarrier.mockImplementation((async(fn:any,opts:any)=>{const r=await impl(fn,opts);if(once&&typeof fn==='function'&&String(fn).includes('terminalFingerprint')){once=false;await restrict();}return r;}) as any);
 }
 if(phase==='restriction-after-claim'){const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js'),impl=own.appendManagedEvent;let once=true;slotSpy=vi.spyOn(own,'appendManagedEvent').mockImplementation(async(i:any,data:any)=>{if(once&&data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'){once=false;await restrict();}return impl(i,data);});}
 try{await (await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js')).runAutomaticSettlementApprovalWorker({vendorId:f.vendorId});}finally{slotSpy?.mockRestore();}
 const state=await checkpoint('actual account restriction retains access contract '+phase,f.vendorId);expect(state.vendor.status).toBe('inactive');expect((await target(state,f)).status).toBe('APPROVED');await expect(access.assertVendorOperationalAccess(f.vendorId)).rejects.toMatchObject({name:'RestrictedVendorError'});
 await db.vendorShippingConfig.upsert({where:{vendorId:f.vendorId},create:{vendorId:f.vendorId,outboundMethod:'KARGONOMI'},update:{outboundMethod:'KARGONOMI'}});await status.updateVendorStatus(f.vendorId,{status:'active'});await access.assertVendorOperationalAccess(f.vendorId);await repeatedSweep([f.vendorId],'restriction resolved no duplicate system Approval');expect(counts.get(f.id)).toBe(1);return;
 }
 if(phase==='abortexhaust'){conflicts.set(f.id,3);await (await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js')).runAutomaticSettlementApprovalWorker({vendorId:f.vendorId});const state=await checkpoint('supported conflict exhaustion after interruption',f.vendorId);expect(state.attempts).toHaveLength(2);expect(state.attempts.find((a:any)=>a.id!==meta.id).reasonCode).toBe('CONFIRMED_SERIALIZABLE_RETRY_EXHAUSTED_V1');expect(counts.get(f.id)).toBe(3);return;}
 if(phase==='finishtechnical'){await due((await snapshot(f.vendorId)).attempts.find((a:any)=>a.id!==meta.id),2);await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('technical round preserves interrupted root',f.vendorId);expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts).toHaveLength(3);expect(counts.get(f.id)).toBe(1);return;}
 if(phase==='persistfail'){const original=prisma.$transaction.getMockImplementation()!;const mocked=prisma.$transaction;mocked.mockImplementation((async(fn:any,opts:any)=>original(async(tx:any)=>{if(String(fn).includes('INTERRUPTION_CONTINUATION_V1'))await tx.$queryRaw`SELECT 1 / 0`;return fn(tx);},opts)) as any);try{const worker=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');await expect(worker.runAutomaticSettlementApprovalWorker({vendorId:f.vendorId})).rejects.toMatchObject({code:'P2010'});}finally{mocked.mockImplementation(original);}const state=await checkpoint('actual claim transaction22012 grants no successor',f.vendorId);expect(state.attempts).toHaveLength(1);expect(counts.get(f.id)??0).toBe(0);return;}
 if(phase==='budget'){await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('repeated recovery crash exhausted allocation',f.vendorId);expect(state.attempts).toHaveLength(3);expect((await target(state,f)).status).toBe('DRAFT');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(0);expect(counts.get(f.id)??0).toBe(0);await repeatedSweep([f.vendorId],'no fourth interruption allocation');expect((await snapshot(f.vendorId)).attempts).toHaveLength(3);return;}
 if(['cancel','manual','restrict'].includes(phase!)){
 if(phase==='cancel')await approval.cancelSettlementApproval(f.id,'interruption-admin');else if(phase==='manual')await approval.approveSettlementApproval(f.id,'interruption-admin');else await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});
 await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('current state wins interruption '+phase,f.vendorId);expect((await target(state,f)).status).toBe(phase==='cancel'?'CANCELLED':phase==='manual'?'APPROVED':'DRAFT');expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(0);expect(state.sources).toHaveLength(0);if(phase==='restrict')expect(state.attempts.at(-1).outcome).toBe('BLOCKED');return;
 }
 if(mode==='fence-attempt'&&phase==='recover'){await (await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js')).runAutomaticSettlementApprovalWorker({vendorId:f.vendorId});const state=await checkpoint('uncommitted creation rollback then fresh owner approval',f.vendorId);expect(state.attempts).toHaveLength(1);expect(state.attempts[0].id).not.toBe(meta.id);expect(state.attempts[0].outcome).toBe('APPROVED');return;}
 const before=await snapshot(f.vendorId);if(mode==='commit'&&phase==='recover'){const old=before.attempts.find((a:any)=>a.id===meta.id);const r=await (await import('../backend/src/modules/finance/settlement-auto-approval.service.js')).reconcileAutomaticApprovalAttempt({attemptId:old.id,settlementApprovalId:f.id,expectedVendorId:f.vendorId});expect(r.classification).toBe('VERIFIED_COMPLETED');await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('known committed interruption exact success',f.vendorId);expect(state.attempts).toHaveLength(1);expect(counts.get(f.id)??0).toBe(0);return;}console.info('INTERRUPTION_BEFORE',JSON.stringify(before));
 if(phase==='active') {const worker=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');await expect(worker.runAutomaticSettlementApprovalWorker({vendorId:f.vendorId})).rejects.toThrow('MANAGED_EXECUTION_OWNER_ACTIVE');expect((await snapshot(f.vendorId)).attempts).toHaveLength(mode==='fence-attempt'?0:mode.startsWith('reverse-')?2:1);return;}
 if(phase==='contend'){try{await (await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js')).runAutomaticSettlementApprovalWorker({vendorId:f.vendorId});}catch(e:any){expect(e.message).toBe('MANAGED_EXECUTION_OWNER_ACTIVE');}console.info('CONTENDER_OBSERVED_EXECUTIONS',counts.get(f.id)??0);expect(counts.get(f.id)??0).toBeLessThanOrEqual(1);return;}
 await (await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js')).runAutomaticSettlementApprovalWorker({vendorId:f.vendorId});const state=await checkpoint('actual managed interruption continuation',f.vendorId);expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts).toHaveLength(Number(process.env.C5C1331_EXPECT_ATTEMPTS??2));expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);expect(state.attempts.some((a:any)=>a.events.some((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1'))).toBe(true);expect(state.attempts.flatMap((a:any)=>a.events).filter((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1')).toHaveLength(mode.startsWith('reverse-')?1:Number(process.env.C5C1331_EXPECT_ATTEMPTS??2)-1);if(mode==='helper')await verifySources(state,f);
 await repeatedSweep([f.vendorId],'interruption exact success');expect(counts.get(f.id)??0).toBe(phase==='verify'?0:1);
 });

 it('C5C1331 permanent unmanaged and financial restriction controls',async()=>{
 const service=await import('../backend/src/modules/finance/settlement-auto-approval.service.js');const worker=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
 const permanent=await normal();divideErrorId=permanent.id;await expect(internal(input(permanent,'known-permanent'))).rejects.toMatchObject({code:'P2010'});await sweep({vendorIds:[permanent.vendorId]});expect(counts.get(permanent.id)).toBe(1);expect((await snapshot(permanent.vendorId)).attempts).toHaveLength(1);
 const unmanaged=await normal();await db.settlementAutoApprovalAttempt.create({data:{id:unmanaged.id+'-legacy',settlementApprovalId:unmanaged.id,vendorId:unmanaged.vendorId,actorId:'system:settlement_auto_approval'}});await worker.runAutomaticSettlementApprovalWorker({vendorId:unmanaged.vendorId});expect(counts.get(unmanaged.id)??0).toBe(0);expect((await snapshot(unmanaged.vendorId)).attempts).toHaveLength(1);
 });

 it('C5C1331 ownership capacity release and bounded local overhead',async()=>{
 const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js');const release=latch(),ready1=latch(),ready2=latch();
 const first=own.withExecutionOwner('capacity-a',async()=>{ready1.open();await release.promise;});const second=own.withExecutionOwner('capacity-b',async()=>{ready2.open();await release.promise;});await Promise.all([ready1.promise,ready2.promise]);
 try{await expect(own.withExecutionOwner('capacity-c',async()=>true)).rejects.toThrow('MANAGED_EXECUTION_CAPACITY_BUSY');const [row]:any=await db.$queryRaw`SELECT count(*)::int AS owners FROM pg_stat_activity WHERE datname=current_database() AND application_name LIKE 'c5c1331-ownership:%'`;expect(row.owners).toBe(2);console.info('OWNERSHIP_CAPACITY',JSON.stringify(row));}finally{release.open();await Promise.all([first,second]);}
 const times=[];for(let i=0;i<5;i++){const start=performance.now();await own.withExecutionOwner('capacity-a',async()=>true);times.push(performance.now()-start);}console.info('OWNERSHIP_LOCAL_OVERHEAD',JSON.stringify({milliseconds:times,scope:'connection plus lock no-op lifecycle; not financial throughput or production capacity'}));
 });

 it('C5C1332 durable permanent failure cannot become interruption through contradictory UNKNOWN row',async()=>{
 const f=await normal(),i=input(f,'permanent-corruption');divideErrorId=f.id;await expect(internal(i)).rejects.toMatchObject({code:'P2010'});
 const original=await snapshot(f.vendorId);expect(original.attempts[0].events.some((e:any)=>e.outcome==='TECHNICAL_FAILURE'&&e.reasonCode==='DATABASE_TRANSACTION_FAILED')).toBe(true);
 // New disposable test DB only: simulate a contradictory current row while immutable terminal evidence stays intact.
 await db.settlementAutoApprovalAttempt.update({where:{id:i.attemptId},data:{outcome:'UNKNOWN',completedAt:null}});
 await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('contradictory permanent history must not replay',f.vendorId);expect((await target(state,f)).status).toBe('DRAFT');expect(state.attempts).toHaveLength(1);expect(counts.get(f.id)).toBe(1);
 });

 it('C5C1332 genuine mixed history corruption rejects contradictory authority',async()=>{
 const fs=await import('node:fs/promises');const v=databaseMajor===16?'16':'18';
 const prefix='checked-in';
 const source={vendor:{id:portable.mixed.vendorId},approvals:[{id:portable.mixed.settlementId}],attempts:structuredClone(portable.mixed.attempts) as any[]};const rows=source.attempts;for(const row of rows){row.createdAt=new Date(row.createdAt);row.completedAt=row.completedAt?new Date(row.completedAt):null;}
 const {validateManagedInterruptionChain:read}=await import('../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js');const vendor=source.vendor.id,settlement=source.approvals[0].id;expect(read(rows,vendor,settlement)).not.toBeNull();
 const successor=rows.find((r:any)=>r.events.some((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1'));const rejected=[];
 for(const field of ['rootId','parentId','attemptId','vendorId','settlementApprovalId','retirementMarkerId','priorOwnerId','originalError','replayPermission','allocatedSlots']){
 const copy=structuredClone(rows),row=copy.find((r:any)=>r.id===successor.id),event=row.events.find((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1'),detail=JSON.parse(event.reasonDetail);detail[field]=field==='replayPermission'?false:field==='allocatedSlots'?12:'wrong';event.reasonDetail=JSON.stringify(detail);expect(read(copy,vendor,settlement),field).toBeNull();rejected.push(field);
 }
 for(const fault of ['managed-missing','managed-uuid','wrong-actor','duplicate-slot','missing-retirement','wrong-closure','contradictory-known-permanent']){
 const copy=structuredClone(rows),ordered=read(copy,vendor,settlement)!;const parent=ordered[1];
 if(fault==='managed-missing')parent.events=parent.events.filter((e:any)=>e.reasonCode!=='MANAGED_EXECUTION_V1');
 if(fault==='managed-uuid'){const e=parent.events.find((e:any)=>e.reasonCode==='MANAGED_EXECUTION_V1'),d=JSON.parse(e.reasonDetail);d.ownerId='invalid';e.reasonDetail=JSON.stringify(d);}
 if(fault==='wrong-actor')parent.actorId='other';
 if(fault==='duplicate-slot')parent.events.push({...parent.events[0]});
 if(fault==='missing-retirement')parent.events=parent.events.filter((e:any)=>e.reasonCode!=='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1');
 if(fault==='wrong-closure')parent.outcome='UNKNOWN';
 if(fault==='contradictory-known-permanent'){parent.outcome='UNKNOWN';parent.events.push({id:'extra-known-permanent',attemptId:parent.id,outcome:'TECHNICAL_FAILURE',reasonCode:'DATABASE_TRANSACTION_FAILED',reasonDetail:null});}
 expect(read(copy,vendor,settlement),fault).toBeNull();rejected.push(fault);
 }
 if(prefix.startsWith('final-')){const copy=structuredClone(rows),ordered=read(copy,vendor,settlement)!,parent=ordered[1],child=ordered[2];const me=parent.events.find((e:any)=>e.reasonCode==='MANAGED_EXECUTION_V1'),md=JSON.parse(me.reasonDetail);md.ownerId='00000000-0000-4000-8000-000000000001';me.reasonDetail=JSON.stringify(md);const ce=child.events.find((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1'),cd=JSON.parse(ce.reasonDetail);cd.priorOwnerId=md.ownerId;ce.reasonDetail=JSON.stringify(cd);expect(read(copy,vendor,settlement)).toBeNull();rejected.push('consistent-owner-and-priorOwner-corruption-bound-by-retirement-digest');}
 console.info('C5C1332_CORRUPTION',JSON.stringify({genuineArtifact:`reverse3-reverse-hold-recover-pg${v}.log`,rejected}));
 });

 it('C5C1332 actual capacity rejection preserves queued financial work for later sweep',async()=>{
 const a=await normal(),b=await normal(),c=await normal(),worker=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js'),impl=own.appendManagedEvent;const ra=latch(),rb=latch(),goa=latch(),gob=latch(),hit=new Set<string>();const releases=new Map([[a.id,goa],[b.id,gob]]);const eventSpy=vi.spyOn(own,'appendManagedEvent').mockImplementation(async(i:any,data:any)=>{if(releases.has(i.settlementApprovalId)&&!hit.has(i.settlementApprovalId)){hit.add(i.settlementApprovalId);(i.settlementApprovalId===a.id?ra:rb).open();await releases.get(i.settlementApprovalId)!.promise;}return impl(i,data);});
 const pa=internal(input(a,'capacity-a')),pb=internal(input(b,'capacity-b'));void pa.catch(()=>{});void pb.catch(()=>{});
 try{await waitBoth(Promise.all([ra.promise,rb.promise]));await expect(worker.runAutomaticSettlementApprovalWorker({vendorId:c.vendorId})).rejects.toThrow('MANAGED_EXECUTION_CAPACITY_BUSY');const before=await checkpoint('capacity rejection creates no authority',c.vendorId);expect(before.attempts).toHaveLength(0);expect(counts.get(c.id)??0).toBe(0);goa.open();await pa;gob.open();await pb;eventSpy.mockRestore();const start=performance.now();await sweep({vendorIds:[c.vendorId]});const state=await checkpoint('capacity freed actual sweep completes preserved work',c.vendorId);expect((await target(state,c)).status).toBe('APPROVED');expect(state.attempts).toHaveLength(1);const observed=counts.get(c.id);await repeatedSweep([c.vendorId],'no repeated capacity completion');expect(counts.get(c.id)).toBe(observed);console.info('CAPACITY_DISPATCH_RESULT',JSON.stringify({eligibleWorkLost:false,attemptsBefore:0,attemptsAfter:state.attempts.length,observedExecutions:observed,completionMs:performance.now()-start}));}
 finally{goa.open();gob.open();eventSpy.mockRestore();onUpdate=null;await Promise.allSettled([pa,pb]);}
 });

 it('C5C1332 server owner verification rejects actual lost session despite a forced valid memory flag',async()=>{
 const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js');
 await own.withExecutionOwner('server-owner-negative',async()=>{
 const owner=own.requireExecutionOwner('server-owner-negative');await own.assertPresentServerOwner(db);
 await db.$queryRaw`SELECT pg_terminate_backend(${owner.pid}) AS terminated`;
 // Fault-injection diagnostic: deliberately make the memory flag optimistic. The actual server session is gone.
 owner.valid=true;const e=await own.assertPresentServerOwner(db).then(()=>null,(error:any)=>error);expect(e.message).toMatch(/MANAGED_EXECUTION_(OWNER_UNAVAILABLE|SERVER_OWNER_LOST)/);owner.valid=true;
 await expect(own.assertPresentServerOwner(db)).rejects.toThrow('MANAGED_EXECUTION_SERVER_OWNER_LOST');
 });
 });

 it('C5C1332 unrelated resolved hold recovery keeps its existing behavior outside a technical chain',async()=>{
 const f=await normal();await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});await internal(input(f,'pure-hold-root')).catch(()=>{});
 const own=await import('../backend/src/modules/finance/settlement-execution-ownership.js'),impl=own.appendManagedEvent;
 for(let round=0;round<2;round++){
 await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});let once=true;const spy=vi.spyOn(own,'appendManagedEvent').mockImplementation(async(i:any,data:any)=>{if(once&&data.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'){once=false;await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'VENDOR_BLOCKED'}});}return impl(i,data);});try{await sweep({vendorIds:[f.vendorId]});}finally{spy.mockRestore();}
 }
 const blocked=await snapshot(f.vendorId);expect(blocked.attempts).toHaveLength(3);expect(blocked.attempts.every((a:any)=>a.outcome==='BLOCKED')).toBe(true);expect(blocked.attempts.flatMap((a:any)=>a.events).some((e:any)=>['INTERRUPTION_CONTINUATION_V1','C5C13_DEFERRED_CLAIM_V1'].includes(e.reasonCode))).toBe(false);
 await db.vendorAllocation.update({where:{id:f.allocationId},data:{allocationStatus:'ACTIVE'}});await sweep({vendorIds:[f.vendorId]});const state=await checkpoint('unrelated pure hold recovery preserved separately from technical budget',f.vendorId);expect((await target(state,f)).status).toBe('APPROVED');expect(state.attempts).toHaveLength(4);expect(state.attempts.filter((a:any)=>a.outcome==='APPROVED')).toHaveLength(1);
 });

 it('Admin recovery history real authenticated read-only projection',async()=>{
 const f=await normal();await internal(input(f,'history-approved'));const other=await replacementTwo();await internal(input(other,'other-approved'));
 const {createApp}=await import('../backend/src/app.js');const {hashPasswordArgon2id}=await import('../backend/src/modules/auth/password-hashing.js');const password='local-history-password',passwordHash=await hashPasswordArgon2id(password);
 const ids=['ADMIN','VENDOR','SUPPORT'];for(const role of ids)await db.user.create({data:{id:f.id+'-'+role,email:f.id+'-'+role.toLowerCase()+'@example.test',name:role,role:role as any,passwordHash}});
 process.env.SETTLEMENT_AUTO_DRAFT_SCHEDULER_ENABLED='false';process.env.SETTLEMENT_AUTO_APPROVAL_SCHEDULER_ENABLED='false';process.env.SHIPPING_PROVIDER='kargonomi';process.env.KARGONOMI_BASE_URL='http://127.0.0.1:1';process.env.KARGONOMI_API_TOKEN='local-unused';const app=createApp();const origin=await app.listen({host:'127.0.0.1',port:0});
 const path='/admin/finance/settlement-auto-approval-attempts';const attemptId=f.id+'-history-approved';
 const direct=async()=>({a:await db.settlementApproval.findMany({include:{lines:true},orderBy:{id:'asc'}}),b:await db.settlementAutoApprovalAttempt.findMany({orderBy:{id:'asc'}}),c:await db.settlementAutoApprovalAttemptEvent.findMany({orderBy:{id:'asc'}}),ledger:await db.financeLedgerEntry.findMany({orderBy:{id:'asc'}}),sources:await db.settlementRefundAdjustment.findMany(),payouts:await db.payoutBatch.findMany()});
 const before=await direct();
 try{
 const cookies:any={};for(const role of ids){const r=await fetch(origin+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:f.id+'-'+role.toLowerCase()+'@example.test',password})});expect(r.status).toBe(200);cookies[role]=r.headers.get('set-cookie')!.split(';')[0];}
 for(const endpoint of [path,path+'/'+attemptId+'/events','/admin/finance/settlement-auto-approval-operational-errors']){expect((await fetch(origin+endpoint)).status).toBe(401);for(const role of ['VENDOR','SUPPORT'])expect((await fetch(origin+endpoint,{headers:{cookie:cookies[role]}})).status).toBe(403);}
 const get=(url:string)=>fetch(origin+url,{headers:{cookie:cookies.ADMIN}});
 const r=await get(path+'?vendorId='+encodeURIComponent(f.vendorId)+'&settlementApprovalId='+f.id);expect(r.status).toBe(200);const body=await r.json();expect(body.writesPerformed).toBe(false);expect(body.attempts).toHaveLength(1);expect(body.attempts[0].recovery).toMatchObject({financialResult:'CONFIRMED_AUTOMATIC_SUCCESS',evidenceStatus:'COMPLETE',eligibility:'NO_FURTHER_APPROVAL',allocation:{allocated:3,observed:null,successful:1}});expect(JSON.stringify(body)).not.toMatch(/reasonDetail|backendPid|ownerId|connectionString|passwordHash/);
 const replacementRead=await get(path+'?vendorId='+encodeURIComponent(other.vendorId)+'&settlementApprovalId='+other.id);expect(replacementRead.status).toBe(200);const replacementBody=await replacementRead.json();expect(replacementBody.attempts[0].recovery.financialResult).toBe('CONFIRMED_AUTOMATIC_SUCCESS');await verifySources(await snapshot(other.vendorId),other);
 const detail=await get(path+'/'+attemptId+'/events?limit=1');expect(detail.status).toBe(200);const page=await detail.json();expect(page.events).toHaveLength(1);expect(page.nextCursor).toBeTruthy();expect(page.attempt.recovery.financialResult).toBe('CONFIRMED_AUTOMATIC_SUCCESS');const more=await get(path+'/'+attemptId+'/events?limit=1&cursor='+encodeURIComponent(page.nextCursor));expect(more.status).toBe(200);
 expect((await get(path+'?limit=51')).status).toBe(400);expect((await get(path+'/'+attemptId+'/events?limit=101')).status).toBe(400);expect((await get(path+'?vendorId='+f.vendorId+'&cursor='+other.id+'-other-approved')).status).toBe(400);expect((await get(path+'/not-found/events')).status).toBe(404);
 const empty=await get(path+'?vendorId='+f.vendorId+'&settlementApprovalId='+other.id);expect((await empty.json()).attempts).toEqual([]);expect(await direct()).toEqual(before);
 console.info('ADMIN_HISTORY_READONLY',JSON.stringify({vendorId:f.vendorId,settlementId:f.id,api:body,unchangedFinancialAndRecoveryRecords:true}));
 }finally{await app.close();}
 });

});

// R04H2: separately filtered read-only regression block. Existing execution suites
// remain inactive when TEST_DATABASE_URL is absent. Fixtures are prepared only by
// the identity-verified external task harness; these tests never create authority.
describe.skipIf(!process.env.R04H2_READONLY_DATABASE_URL)('R04H2 complete read-only Recovery evidence',()=>{
 let readonlyDb:any;
 let load:typeof import('../backend/src/modules/finance/settlement-auto-approval-history-projection.js')['loadRecoveryProjections'];
 beforeAll(async()=>{
  const url=new URL(process.env.R04H2_READONLY_DATABASE_URL!);
  if(url.hostname!=='127.0.0.1'||url.pathname!=='/fin_r04h2'||![55871,55872].includes(Number(url.port)))throw Error('R04H2 requires its exact task-owned disposable database.');
  url.searchParams.set('options','-c default_transaction_read_only=on');
  readonlyDb=new GeneratedPrismaClient({adapter:new PrismaPg({connectionString:url.toString()})});
  const [identity]:any=await readonlyDb.$queryRaw`SELECT current_database() AS name,current_setting('data_directory') AS directory,system_identifier::text AS systemid FROM pg_control_system()`;
  if(JSON.stringify(identity)!==process.env.R04H2_DATABASE_IDENTITY)throw Error('R04H2 database identity mismatch.');
  ({loadRecoveryProjections:load}=await import('../backend/src/modules/finance/settlement-auto-approval-history-projection.js'));
 });
 afterAll(async()=>{await readonlyDb?.$disconnect();});
 it.each(['headers','attempts','events','references','independence'])('R04H2 complete %s evidence',async(kind)=>{
  const ids=kind==='headers'?Array.from({length:51},(_,i)=>'header-51-'+i):kind==='attempts'?Array.from({length:50},(_,i)=>'attempts-350-s'+i):kind==='events'?['events-2500']:kind==='references'?['refs-201']:['refs-201','events-2500','attempts-350-s0'];
  const result=await readonlyDb.$transaction(async(tx:any)=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;return load(tx,ids);},{isolationLevel:'RepeatableRead'});
  if(kind==='headers')expect(result.size).toBe(51);
  if(kind==='attempts'){expect(result.size).toBe(350);expect([...result.values()].every(r=>r.evidenceStatus==='COMPLETE')).toBe(true);}
  if(kind==='events')expect(result.get('events-2500-attempt')!.evidenceCoverage!.events).toBe(2500);
  if(kind==='references'||kind==='independence'){expect(result.get('refs-201-attempt')!.financialResult).toBe('CONFIRMED_AUTOMATIC_SUCCESS');expect(result.get('refs-201-attempt')!.evidenceCoverage!.refundEvidenceSnapshots).toBe(201);}
  expect([...result.values()].every(r=>r.evidenceCoverage!.complete)).toBe(true);
 });
});
