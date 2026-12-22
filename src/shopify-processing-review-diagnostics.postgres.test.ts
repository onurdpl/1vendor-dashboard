import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

// Dedicated actual-database coverage: the companion lifecycle suite mocks Prisma.
suite('R04I2A complete successful-repair detection (actual PostgreSQL)', () => {
  let db: PrismaClient;
  let applicationDb: PrismaClient;
  let service: typeof import('../backend/src/modules/diagnostics/diagnostics.service.js');
  let app: any;
  let jwt: any;
  let env: any;
  let snapshotSql: string;
  let sequence = 0;
  let failRepairRead = false;
  let queryCount = 0;
  const applicationSQL: string[] = [];
  let statementHook: null | ((args: any, query: any) => Promise<any>) = null;
  const root = `r04i2a-${process.pid}-${Date.now()}`;
  const now = new Date();
  const received = new Date(now.getTime() - 3_600_000);
  const evidence: any[] = [];
  const payload = { operation: 'shopify_current_state_order_repair', executed: true, dryRun: false };
  const prefix = 'signal-diagnostics-shopify-orders-create-processing-review-';
  const signalType = 'shopify_orders_create_processing_review_required';

  async function protectedState() {
    const tables: any = await db.$queryRawUnsafe(snapshotSql);
    const unrelated = await db.operationalSignal.findMany({ where: { NOT: { type: signalType } }, orderBy: { id: 'asc' } });
    return { tables: tables.sort((a: any, b: any) => a.name.localeCompare(b.name)), unrelated };
  }

  async function fixture(status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED' | 'IGNORED' = 'ACTIVE', options: any = {}) {
    sequence += 1;
    const id = `${root}-${sequence}`;
    const external = String(900_000_000_000 + process.pid * 1000 + sequence);
    const eventId = `${id}-event`;
    const signalId = `${prefix}${eventId}`;
    await db.shopifyOrder.create({ data: { id, sourceShopifyOrderId: external, sourceShopifyOrderNumber: `#${external}`, currency: 'TRY' } });
    await db.vendorAllocation.create({ data: { id: `${id}-allocation`, sourceShopifyOrderId: id, sourceShopifyOrderNumber: `#${external}`, assignedVendorId: `${root}-vendor`, originalVendorId: `${root}-vendor` } });
    await db.financeLedgerEntry.create({ data: { id: `${id}-sale`, vendorAllocationId: `${id}-allocation`, vendorId: `${root}-vendor`, entryType: 'sale', amount: '100', settlementStatus: 'PAYABLE' } });
    await db.financeEvent.create({ data: { id: `${id}-finance-event`, vendorId: `${root}-vendor`, shopifyOrderId: id, financeLedgerEntryId: `${id}-sale`, eventType: 'SALE_RECORDED', amountMinor: 10000, currency: 'TRY', referenceType: 'SYNTHETIC_TEST', referenceId: id, createdBy: 'synthetic-setup', idempotencyKey: id } });
    await db.webhookEvent.create({ data: { id: eventId, sourceShopDomain: 'synthetic.example.test', topic: 'orders/create', sourceShopifyOrderId: external, shopifyOrderId: id, status: 'PROCESSING', receivedAt: options.receivedAt ?? received, rawPayload: JSON.stringify({ id: external, name: `#${external}` }), processingGeneration: options.generation ?? 0, processingLeaseExpiresAt: options.lease ?? null } });
    await db.operationalSignal.create({ data: { id: signalId, type: signalType, ruleKey: 'diagnostics.shopify_orders_create_processing_review_required', sourceArea: 'DIAGNOSTICS', severity: 'HIGH', status, title: 'Processing review required', description: 'Existing synthetic review', triggeredAt: received, resolvedAt: status === 'RESOLVED' ? received : null, metadata: { webhookEventId: eventId } } });
    return { id, external, eventId, signalId };
  }

  async function job(f: Awaited<ReturnType<typeof fixture>>, index: number, overrides: any = {}) {
    return db.operationalJob.create({ data: { id: `${f.id}-job-${index}`, jobType: 'RECONCILIATION', status: 'COMPLETED', sourceShopifyOrderId: f.external, completedAt: new Date(received.getTime() + 60_000 + index * 1000), payload, ...overrides } });
  }

  async function finish(f: Awaited<ReturnType<typeof fixture>>) {
    await db.webhookEvent.update({ where: { id: f.eventId }, data: { status: 'PROCESSED' } });
  }

  async function observe(label: string, run = () => service.evaluateProcessingReviewSignals({ now }), fixtureTables: string[] = []) {
    const before = await protectedState();
    const signalsBefore = await db.operationalSignal.findMany({ orderBy: { id: 'asc' } });
    const memoryBefore = process.memoryUsage();
    const initialQueries = queryCount;
    const started = performance.now();
    let response: any;
    let error: unknown;
    try { response = await run(); } catch (caught) { error = caught; }
    const durationMs = performance.now() - started;
    const applicationQueries = queryCount - initialQueries;
    const memoryAfter = process.memoryUsage();
    const after = await protectedState();
    const signalsAfter = await db.operationalSignal.findMany({ orderBy: { id: 'asc' } });
    evidence.push({ label, before, after, signalsBefore, signalsAfter, response, error: error ? String(error) : null, durationMs, applicationQueries, memoryBefore, memoryAfter, concurrentFixtureTableExceptions: fixtureTables, responseBytes: response ? Buffer.byteLength(JSON.stringify(response)) : 0 });
    expect(after.unrelated).toEqual(before.unrelated);
    expect(after.tables.filter((x: any) => !fixtureTables.includes(x.name))).toEqual(before.tables.filter((x: any) => !fixtureTables.includes(x.name)));
    if (error) throw error;
    return response;
  }

  beforeAll(async () => {
    const target = new URL(url!);
    const expected = JSON.parse(process.env.R04I2B_DATABASE_IDENTITY ?? process.env.R04I2A_DATABASE_IDENTITY ?? '{}');
    const historyTask = process.env.R04I3_DATABASE_ISOLATED === '1';
    const concurrencyTask = historyTask || process.env.R04I2B_DATABASE_ISOLATED === '1';
    if (target.hostname !== '127.0.0.1' || (concurrencyTask ? target.pathname !== (historyTask ? '/fin_r04i3' : '/fin_r04i2bi') || !(historyTask ? [56011,56012] : [55981,55982]).includes(Number(target.port)) : process.env.R04I2A_DATABASE_ISOLATED !== '1' || target.pathname !== '/fin_r04i2a' || ![55941,55942].includes(Number(target.port)))) throw new Error('Requires identity-verified disposable R04I2A PostgreSQL.');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    const [identity]: any = await db.$queryRawUnsafe("SELECT version() version,current_database() name,current_setting('data_directory') directory,inet_server_port() port,system_identifier::text systemid FROM pg_control_system()");
    expect(identity.systemid).toBe(expected.systemIdentifier);
    expect(identity.directory).toBe(expected.directory);
    expect(identity.port).toBe(Number(target.port));
    expect(identity.name).toBe(historyTask ? 'fin_r04i3' : concurrencyTask ? 'fin_r04i2bi' : 'fin_r04i2a');
    const migrations: any = await db.$queryRawUnsafe('SELECT count(*)::int count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
    expect(migrations[0].count).toBe(141);
    // Only task-owned synthetic fixtures: isolate this suite from retained failed-run events.
    await db.webhookEvent.updateMany({ where: { sourceShopDomain: 'synthetic.example.test', status: 'PROCESSING' }, data: { status: 'PROCESSED' } });
    const tables: any = await db.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'OperationalSignal'");
    snapshotSql = tables.map((t: any) => `SELECT '${t.tablename}' name,count(*)::text count,md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY to_jsonb(t)::text),'')) digest FROM public."${t.tablename}" t`).join(' UNION ALL ');
    applicationDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: 'event', level: 'query' }] });
    (applicationDb as any).$on('query', (entry: { query: string }) => { queryCount += 1; applicationSQL.push(entry.query); });
    const guarded = applicationDb.$extends({ query: { $allModels: { async $allOperations({ model, operation, args, query }: any) {
      if (/^(create|update|upsert|delete)/.test(operation)) {
        expect(model).toBe('OperationalSignal');
        expect(JSON.stringify(args)).toContain(prefix);
      }
      if (failRepairRead && model === 'OperationalJob' && operation === 'findMany' && args.where?.completedAt?.gte) throw new Error('Synthetic repair retrieval failure');
      return query(args);
    } }, async $queryRaw({ args, query }: any) {
      const text = JSON.stringify(args);
      if (/INSERT INTO|UPDATE/.test(text)) expect(text).toContain('OperationalSignal');
      return statementHook ? statementHook(args, query) : query(args);
    } } });
    (globalThis as any).prisma = guarded;
    process.env.DATABASE_URL = url;
    process.env.KARGONOMI_BASE_URL = 'http://127.0.0.1:9';
    process.env.KARGONOMI_API_TOKEN = 'synthetic-inert';
    process.env.SHOPIFY_ORDERS_CREATE_EXECUTOR_ENABLED = 'false';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Provider access prohibited')));
    service = await import('../backend/src/modules/diagnostics/diagnostics.service.js');
    await db.vendor.create({ data: { id: `${root}-vendor`, name: 'Synthetic signal test Vendor' } });
    await db.user.createMany({ data: [{ id: `${root}-admin`, email: `${root}-admin@example.test`, name: 'Admin', role: 'ADMIN', passwordHash: 'synthetic' }, { id: `${root}-user`, email: `${root}-vendor@example.test`, name: 'Vendor', role: 'VENDOR', passwordHash: 'synthetic' }] });
    const { default: Fastify } = await import('../backend/node_modules/fastify/fastify.js');
    ({ default: jwt } = await import('../backend/node_modules/jsonwebtoken/index.js'));
    const { loadEnv } = await import('../backend/src/config/env.js');
    env = loadEnv();
    app = Fastify();
    const { registerDiagnosticsRoutes } = await import('../backend/src/modules/diagnostics/diagnostics.routes.js');
    const { registerRulesRoutes } = await import('../backend/src/modules/rules/rules.routes.js');
    registerRulesRoutes(app, env);
    const { registerObservabilityRoutes } = await import('../backend/src/modules/observability/observability.routes.js');
    registerDiagnosticsRoutes(app, env);
    registerObservabilityRoutes(app, env);
    evidence.push({ identity, initialization: 'Verified snapshot bootstrap; not sequential migration replay' });
  });

  afterAll(async () => {
    evidence.push({ label: 'application-SQL-log', applicationSQL });
    const output = process.env.R04I2B_EVIDENCE_FILE ?? process.env.R04I2A_EVIDENCE_FILE;
    if (output) writeFileSync(output, JSON.stringify(evidence, null, 2));
    await app?.close();
    await applicationDb?.$disconnect();
    await db?.$disconnect();
    vi.unstubAllGlobals();
  });

  beforeEach(async () => {
    statementHook = null;
    await db.webhookEvent.updateMany({ where: { id: { startsWith: `${root}-` }, status: 'PROCESSING' }, data: { status: 'PROCESSED' } });
    await observe('fixture-boundary-reconciliation');
  });

  it.each([0, 1, 19, 20, 21, 49, 50, 51, 100, 101, 350, 1001])('evaluates the complete %i-candidate population and preserves serial resolution', async (count) => {
    const f = await fixture();
    let successful: any = null;
    if (count) successful = await job(f, 0);
    if (count > 1) await db.operationalJob.createMany({ data: Array.from({ length: count - 1 }, (_, i) => ({ id: `${f.id}-noise-${i}`, sourceShopifyOrderId: f.external, jobType: 'RECONCILIATION' as const, status: 'COMPLETED' as const, completedAt: new Date(received.getTime() + 120_000 + i), payload: { operation: 'different_existing_reconciliation' } })) });
    expect(await db.operationalJob.count({ where: { sourceShopifyOrderId: f.external } })).toBe(count);
    const response = await observe(`candidates-${count}`);
    const signal = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect(signal.status).toBe(count ? 'RESOLVED' : 'ACTIVE');
    expect(response.some((x: any) => x.signalId === f.signalId)).toBe(!count);
    if (count) expect(signal.metadata).toMatchObject({ repairJobId: successful.id, repairCompletedAt: successful.completedAt.toISOString() });
    await observe(`repeat-${count}`);
    expect(await db.operationalSignal.count({ where: { id: f.signalId } })).toBe(1);
    await finish(f);
  });

  it.each(['ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED'] as const)('preserves %s lifecycle semantics with and without repair', async (status) => {
    const f = await fixture(status);
    await observe(`without-repair-${status}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(status === 'ACKNOWLEDGED' ? status : 'ACTIVE');
    await job(f, 0);
    await observe(`with-repair-${status}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
    await finish(f);
  });

  it.each(['failed', 'processing', 'unexecuted', 'dry-run', 'pre-event', 'other-order', 'malformed', 'missing-dryrun', 'nonboolean-dryrun', 'later-generation'])('preserves the existing %s predicate', async (variant) => {
    const f = await fixture('ACTIVE', { generation: variant === 'later-generation' ? 9 : 0 });
    const overrides: any = {};
    if (variant === 'failed' || variant === 'processing') { overrides.status = variant.toUpperCase(); overrides.completedAt = null; }
    if (variant === 'unexecuted') overrides.payload = { ...payload, executed: false };
    if (variant === 'dry-run') overrides.payload = { ...payload, dryRun: true };
    if (variant === 'pre-event') overrides.completedAt = new Date(received.getTime() - 1);
    if (variant === 'other-order') overrides.sourceShopifyOrderId = '1234567890';
    if (variant === 'malformed') overrides.payload = [];
    if (variant === 'missing-dryrun') overrides.payload = { operation: payload.operation, executed: true };
    if (variant === 'nonboolean-dryrun') overrides.payload = { ...payload, dryRun: 'true' };
    await job(f, 0, overrides);
    await observe(variant);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(['missing-dryrun', 'nonboolean-dryrun', 'later-generation'].includes(variant) ? 'RESOLVED' : 'ACTIVE');
    await finish(f);
  });

  it('creates one applicable review without repair and refreshes it without duplication', async () => {
    const f = await fixture();
    await db.operationalSignal.delete({ where: { id: f.signalId } });
    await observe('create-without-repair');
    const first = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect(first.status).toBe('ACTIVE');
    await observe('refresh-created-review');
    expect(await db.operationalSignal.count({ where: { id: f.signalId } })).toBe(1);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).triggeredAt).toEqual(first.triggeredAt);
    await finish(f);
  });

  it('retains newest successful selection and does not invent an equal-time priority', async () => {
    const f = await fixture();
    await job(f, 0);
    const newest = await job(f, 1);
    await observe('multiple-success');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).metadata).toMatchObject({ repairJobId: newest.id });
    await db.operationalSignal.update({ where: { id: f.signalId }, data: { status: 'ACTIVE' } });
    const tied = await job(f, 2, { completedAt: newest.completedAt });
    await observe('equal-time-success');
    const signal = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect([newest.id, tied.id]).toContain((signal.metadata as any).repairJobId);
    await finish(f);
  });

  it('preserves active lease, event-left-processing and missing-event behavior', async () => {
    const f = await fixture('ACKNOWLEDGED', { lease: new Date(now.getTime() + 60_000) });
    await observe('active-lease');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).metadata).toMatchObject({ resolutionReason: 'authoritative_active_lease' });
    await finish(f);
    const next = await fixture();
    await finish(next);
    await observe('event-left-processing');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: next.signalId } })).status).toBe('RESOLVED');
    const missing = await fixture();
    await db.webhookEvent.delete({ where: { id: missing.eventId } });
    await observe('missing-event');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: missing.signalId } })).status).toBe('ACTIVE');
  });

  async function request(path: string, role = 'admin') {
    return app.inject({ url: path, headers: role === 'anonymous' ? {} : { authorization: `Bearer ${jwt.sign({ sub: `${root}-${role === 'admin' ? 'admin' : 'user'}`, credentialVersion: 0 }, env.JWT_SECRET)}`, 'x-vendor-id': 'unrelated-selected-vendor' } });
  }

  it('preserves both authenticated GET contracts and prevents displacement reactivation', async () => {
    const f = await fixture();
    await job(f, 0);
    for (const path of ['/admin/diagnostics/reconciliation', '/admin/observability/summary']) {
      expect((await request(path, 'anonymous')).statusCode).toBe(401);
      expect((await request(path, 'vendor')).statusCode).toBe(403);
      await observe(path, async () => { const r = await request(path); expect(r.statusCode).toBe(200); return r.json(); });
    }
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
    await db.operationalJob.createMany({ data: Array.from({ length: 350 }, (_, i) => ({ id: `${f.id}-later-${i}`, sourceShopifyOrderId: f.external, jobType: 'RECONCILIATION' as const, status: 'COMPLETED' as const, completedAt: new Date(received.getTime() + 120_000 + i), payload: { operation: 'other' } })) });
    const body = await observe('GET-after-displacement', async () => { const r = await request('/admin/diagnostics/reconciliation'); expect(r.statusCode).toBe(200); return r.json(); });
    expect(body.items.some((x: any) => x.signalId === f.signalId)).toBe(false);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
    await observe('GET-repeat', async () => { const r = await request('/admin/diagnostics/reconciliation'); expect(r.statusCode).toBe(200); return r.json(); });
    await finish(f);
  });

  it('retains retrieval-error propagation and GET error response', async () => {
    const f = await fixture();
    failRepairRead = true;
    try {
      await expect(observe('retrieval-error')).rejects.toThrow('Synthetic repair retrieval failure');
      const r = await request('/admin/diagnostics/reconciliation');
      expect(r.statusCode).toBe(500);
    } finally { failRepairRead = false; await finish(f); }
  });
  function sqlText(args: any) { return args.sql ?? args.text ?? args[0]?.sql ?? args[0]?.text ?? String(args); }
  function targets(args: any, id: string) { return /^(UPDATE|INSERT)/.test(sqlText(args)) && JSON.stringify(args).includes(id); }
  async function lifecycle(f: Awaited<ReturnType<typeof fixture>>, action: string) {
    const r = await app.inject({ method: 'POST', url: `/admin/signals/${f.signalId}/lifecycle`,
      headers: { authorization: `Bearer ${jwt.sign({ sub: `${root}-admin`, credentialVersion: 0 }, env.JWT_SECRET)}` }, payload: { action } });
    expect(r.statusCode).toBe(200);
    const committed = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    evidence.push({ label: `independent-lifecycle-${action}`, committed, response: r.json() });
    return committed;
  }

  it.each(['acknowledge', 'resolve', 'ignore'])('rejects the stale refresh after actual Admin %s commits', async (action) => {
    const f = await fixture();
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) { once = false; await lifecycle(f, action); }
      return query(args);
    };
    await expect(observe(`conflict-${action}`)).rejects.toThrow('Unable to verify processing-review signal after a concurrent change');
    statementHook = null;
    const expected = action === 'acknowledge' ? 'ACKNOWLEDGED' : action === 'resolve' ? 'RESOLVED' : 'IGNORED';
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(expected);
    await observe(`fresh-after-${action}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(action === 'acknowledge' ? 'ACKNOWLEDGED' : 'ACTIVE');
    await finish(f);
  });

  it('rejects meaningful metadata changes even when updatedAt is identical', async () => {
    const f = await fixture();
    const old = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) {
        once = false;
        await db.operationalSignal.update({ where: { id: f.signalId }, data: { metadata: { webhookEventId: f.eventId, competingEvidence: 'preserve' }, updatedAt: old.updatedAt } });
        const committed = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
        expect(committed.updatedAt).toEqual(old.updatedAt);
        evidence.push({ label: 'same-millisecond-competing-state', old, committed });
      }
      return query(args);
    };
    await expect(observe('same-timestamp-metadata-conflict')).rejects.toThrow('Unable to verify');
    statementHook = null;
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).metadata).toMatchObject({ competingEvidence: 'preserve' });
    await finish(f);
  });

  it('atomically adopts one creation anchor and rejects the losing creation without a retry', async () => {
    const f = await fixture();
    await db.operationalSignal.delete({ where: { id: f.signalId } });
    let arrivals = 0;
    let both!: () => void;
    const ready = new Promise<void>((resolve) => { both = resolve; });
    statementHook = async (args, query) => {
      if (sqlText(args).startsWith('INSERT') && JSON.stringify(args).includes(f.signalId)) {
        if (++arrivals === 2) both();
        await ready;
      }
      return query(args);
    };
    const result = await observe('competing-creation', async () => (await Promise.allSettled([
      service.evaluateProcessingReviewSignals({ now }), service.evaluateProcessingReviewSignals({ now: new Date(now.getTime() + 1000) }),
    ])).map((r) => r.status === 'fulfilled' ? { status: r.status, value: r.value } : { status: r.status, reason: String(r.reason) }));
    statementHook = null;
    expect(result.filter((r: any) => r.status === 'fulfilled')).toHaveLength(1);
    expect(result.filter((r: any) => r.status === 'rejected')).toHaveLength(1);
    expect(arrivals).toBe(2);
    const signal = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect((signal.metadata as any).firstDetectedAt).toBe(signal.triggeredAt.toISOString());
    expect(await db.operationalSignal.count({ where: { id: f.signalId } })).toBe(1);
    await observe('fresh-after-creation-conflict');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).triggeredAt).toEqual(signal.triggeredAt);
    await finish(f);
  });

  it.each(['lease', 'processed', 'repair', 'order-relationship', 'allocation-membership'])('rejects %s evidence committed before statement verification', async (change) => {
    const f = await fixture();
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) {
        once = false;
        if (change === 'repair') await job(f, 0);
        else if (change === 'allocation-membership') await db.vendorAllocation.create({ data: { id: `${f.id}-new-allocation`, sourceShopifyOrderId: f.id, sourceShopifyOrderNumber: `#${f.external}`, assignedVendorId: `${root}-vendor`, originalVendorId: `${root}-vendor` } });
        else if (change === 'order-relationship') await db.shopifyOrder.update({ where: { id: f.id }, data: { sourceShopifyOrderNumber: '#changed-label' } });
        else await db.webhookEvent.update({ where: { id: f.eventId }, data: change === 'lease' ? { processingLeaseExpiresAt: new Date(now.getTime() + 60_000) } : { status: 'PROCESSED' } });
        evidence.push({ label: `evidence-before-boundary-${change}`, event: await db.webhookEvent.findUnique({ where: { id: f.eventId } }) });
      }
      return query(args);
    };
    const table = change === 'repair' ? 'OperationalJob' : change === 'order-relationship' ? 'ShopifyOrder' : change === 'allocation-membership' ? 'VendorAllocation' : 'WebhookEvent';
    await expect(observe(`operational-conflict-${change}`, undefined, [table])).rejects.toThrow('Unable to verify');
    statementHook = null;
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('ACTIVE');
    await observe(`fresh-operational-${change}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(['order-relationship', 'allocation-membership'].includes(change) ? 'ACTIVE' : 'RESOLVED');
    await finish(f);
  });

  it('does not undo a newer evaluator resolution when an older write resumes', async () => {
    const f = await fixture();
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) {
        once = false;
        await job(f, 0);
        await service.evaluateProcessingReviewSignals({ now: new Date(now.getTime() + 1000) });
        expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
      }
      return query(args);
    };
    await expect(observe('newer-resolution-before-old-write', undefined, ['OperationalJob'])).rejects.toThrow('Unable to verify');
    statementHook = null;
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
    await finish(f);
  });

  it.each(['cleanup', 'lease', 'repair'])('protects the %s resolution branch from obsolete signal state', async (branch) => {
    const f = await fixture();
    if (branch === 'cleanup') await finish(f);
    if (branch === 'lease') await db.webhookEvent.update({ where: { id: f.eventId }, data: { processingLeaseExpiresAt: new Date(now.getTime() + 60_000) } });
    if (branch === 'repair') await job(f, 0);
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) { once = false; await lifecycle(f, 'ignore'); }
      return query(args);
    };
    await expect(observe(`obsolete-${branch}-resolution`)).rejects.toThrow('Unable to verify');
    statementHook = null;
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('IGNORED');
    await observe(`legitimate-noop-${branch}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('IGNORED');
    await finish(f);
  });

  it('rejects cleanup when its event-state observation becomes obsolete', async () => {
    const f = await fixture();
    await finish(f);
    let once = true;
    statementHook = async (args, query) => {
      if (once && targets(args, f.signalId)) { once = false; await db.webhookEvent.update({ where: { id: f.eventId }, data: { status: 'PROCESSING' } }); }
      return query(args);
    };
    await expect(observe('obsolete-cleanup-event', undefined, ['WebhookEvent'])).rejects.toThrow('Unable to verify');
    statementHook = null;
    await observe('fresh-reapplicable-processing');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('ACTIVE');
    await finish(f);
  });

  it('uses the existing HTTP failure channel for concurrent reconciliation and observability', async () => {
    const f = await fixture();
    let arrivals = 0;
    let both!: () => void;
    const ready = new Promise<void>((resolve) => { both = resolve; });
    statementHook = async (args, query) => {
      if (targets(args, f.signalId)) {
        if (++arrivals === 2) { await lifecycle(f, 'acknowledge'); both(); }
        await ready;
      }
      return query(args);
    };
    const responses = await observe('actual-GET-conflict', async () => Promise.all(['/admin/diagnostics/reconciliation', '/admin/observability/summary'].map(async (path) => {
      const r = await request(path);
      expect(r.statusCode).toBe(500);
      expect(r.json().message).toContain('Unable to verify');
      return { path, status: r.statusCode, body: r.json() };
    })));
    expect(arrivals).toBe(2);
    statementHook = null;
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('ACKNOWLEDGED');
    await observe('fresh-GET-after-conflict', async () => { const r = await request('/admin/diagnostics/reconciliation'); expect(r.statusCode).toBe(200); return r.json(); });
    expect(responses).toHaveLength(2);
    await finish(f);
  });

  it('keeps independently committed partial progress and converges after failure', async () => {
    const a = await fixture();
    const b = await fixture();
    await db.operationalSignal.deleteMany({ where: { id: { in: [a.signalId, b.signalId] } } });
    statementHook = async (args, query) => {
      if (targets(args, b.signalId)) throw new Error('Synthetic later mutation failure');
      return query(args);
    };
    await expect(observe('partial-progress-error')).rejects.toThrow('Synthetic later mutation failure');
    statementHook = null;
    expect(await db.operationalSignal.count({ where: { id: a.signalId } })).toBe(1);
    expect(await db.operationalSignal.count({ where: { id: b.signalId } })).toBe(0);
    await observe('refresh-partial-progress');
    expect(await db.operationalSignal.count({ where: { id: { in: [a.signalId, b.signalId] } } })).toBe(2);
    await finish(a); await finish(b);
  });

  it('isolates separate concurrent lifecycle targets and foreign repair identities', async () => {
    const a = await fixture(); const b = await fixture();
    for (const role of ['anonymous', 'vendor']) {
      const denied = await app.inject({ method: 'POST', url: `/admin/signals/${a.signalId}/lifecycle`, payload: { action: 'acknowledge' }, headers: role === 'anonymous' ? {} : { authorization: `Bearer ${jwt.sign({ sub: `${root}-user`, credentialVersion: 0 }, env.JWT_SECRET)}` } });
      expect(denied.statusCode).toBe(role === 'anonymous' ? 401 : 403);
    }
    await job(b, 0);
    await observe('independent-lifecycle-targets', async () => Promise.all([lifecycle(a, 'acknowledge'), lifecycle(b, 'acknowledge')]));
    await observe('foreign-repair-isolation');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: a.signalId } })).status).toBe('ACKNOWLEDGED');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: b.signalId } })).status).toBe('RESOLVED');
    await finish(a); await finish(b);
  });

  it('preserves the approved boundary for evidence committed after statement snapshot', async () => {
    const f = await fixture();
    let locked!: () => void; let release!: () => void;
    const held = new Promise<void>((resolve) => { locked = resolve; });
    const unlocked = new Promise<void>((resolve) => { release = resolve; });
    const blocker = db.$transaction(async (tx) => {
      await tx.operationalSignal.update({ where: { id: f.signalId }, data: { title: 'Processing review required' } });
      locked(); await unlocked;
    });
    await held;
    const pending = observe('post-snapshot-boundary', undefined, ['OperationalJob']);
    let waiting = false;
    try {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const activity: any = await db.$queryRawUnsafe("SELECT pid,wait_event_type,query FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE \"OperationalSignal\" s SET%'");
        if (activity.length) { waiting = true; evidence.push({ label: 'database-confirmed-statement-wait', activity }); break; }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await job(f, 0);
    } finally { release(); await blocker; }
    await pending;
    const after = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect(after.status).toBe('ACTIVE');
    await observe('fresh-after-post-snapshot');
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe('RESOLVED');
    await finish(f);
  });

  it.each(['wrong-operation', 'string-executed', 'json-null', 'primitive', 'string-false-dryrun'])('keeps SQL repair verification equivalent for %s payload', async (variant) => {
    const f = await fixture();
    const data: any = variant === 'wrong-operation' ? { ...payload, operation: 'other' }
      : variant === 'string-executed' ? { ...payload, executed: 'true' }
      : variant === 'json-null' ? Prisma.JsonNull : variant === 'primitive' ? 'text'
      : { ...payload, dryRun: 'false' };
    await job(f, 0, { payload: data });
    await observe(`repair-parser-${variant}`);
    expect((await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).status).toBe(variant === 'string-false-dryrun' ? 'RESOLVED' : 'ACTIVE');
    await finish(f);
  });

  it.each(['database-null', 'json-null'])('handles existing %s signal metadata without rewriting the anchor', async (kind) => {
    const f = await fixture();
    const original = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    await db.operationalSignal.update({ where: { id: f.signalId }, data: { metadata: kind === 'database-null' ? Prisma.DbNull : Prisma.JsonNull } });
    await observe(`signal-metadata-${kind}`);
    const after = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect(after.triggeredAt).toEqual(original.triggeredAt);
    expect((after.metadata as any).firstDetectedAt).toBe(original.triggeredAt.toISOString());
    await finish(f);
  });

  it('distinguishes ordinary touched-row timestamp consistency from an unchanged historical no-op', async () => {
    const f = await fixture();
    const original = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    await db.operationalSignal.update({ where: { id: f.signalId }, data: { metadata: { webhookEventId: f.eventId, firstDetectedAt: '1999-01-01T00:00:00.000Z' } } });
    await observe('ordinary-timestamp-refresh');
    const refreshed = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    expect(refreshed.triggeredAt).toEqual(original.triggeredAt);
    expect((refreshed.metadata as any).firstDetectedAt).toBe(original.triggeredAt.toISOString());
    await db.operationalSignal.update({ where: { id: f.signalId }, data: { status: 'RESOLVED', metadata: { webhookEventId: f.eventId, firstDetectedAt: '1999-01-01T00:00:00.000Z' } } });
    await job(f, 0);
    const historicalNoop = await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } });
    await observe('historical-resolved-noop');
    expect(await db.operationalSignal.findUniqueOrThrow({ where: { id: f.signalId } })).toEqual(historicalNoop);
    await finish(f);
  });

});
