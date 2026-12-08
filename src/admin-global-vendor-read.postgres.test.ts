import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppEnv } from '../backend/src/config/env.js';
import type { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const url = process.env.TEST_DATABASE_URL?.trim();
const databaseName = 'a2_admin_read_20261023_6e2b0c7a';
const ciDatabaseName = 'a2_admin_read_ci_validation';
const vendorIds = { a: 'a2-test-a', b: 'a2-test-b', c: 'a2-test-c', d: 'a2-test-d' };
const userIds = { admin: 'a2-test-admin', adminLinked: 'a2-test-admin-linked', vendorA: 'a2-test-vendor-a',
  vendorB: 'a2-test-vendor-b', support: 'a2-test-support', finance: 'a2-test-finance' };
const password = 'a2-isolated-only-password';
const env = { NODE_ENV: 'test', JWT_SECRET: 'a2-local-isolated-route-validation-secret', JWT_EXPIRES_IN: '1h',
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS: 20, LOGIN_RATE_LIMIT_WINDOW_SECONDS: 60,
  SHOPIFY_MOCK_SELLER_INFO: undefined } as AppEnv;

describe.skipIf(!url)('A2 Admin global vendor reads against isolated real PostgreSQL', () => {
  let db: PrismaClient;
  let app: import('../backend/node_modules/fastify/types/instance.js').FastifyInstance;
  let resolver: typeof import('../backend/src/modules/vendor-access/admin-vendor-target.service.js')['resolveAdminVendorTarget'];
  let authUsers: Record<keyof typeof userIds, { id: string; email: string; name: string; role: 'admin' | 'vendor' | 'support' | 'finance'; status: string }>;
  let tokens: Record<keyof typeof userIds, string>;

  beforeAll(async () => {
    const target = new URL(url!);
    const ciProof = process.env.FIN_AUTO_CI_DB_PROOF;
    const ciClusterId = process.env.FIN_AUTO_CI_CLUSTER_ID;
    const ciTarget = process.env.A2_ADMIN_READ_CI_MODE === '1' &&
      process.env.GITHUB_ACTIONS === 'true' && process.env.CI === 'true' &&
      target.username === 'postgres' && target.password === 'postgres' &&
      target.pathname === `/${ciDatabaseName}` &&
      process.env.FIN_AUTO_CI_PG_MAJOR === '18' &&
      /^[a-f0-9]{64}$/.test(ciProof ?? '') && /^\d+$/.test(ciClusterId ?? '');
    const localTarget = process.env.A2_ADMIN_READ_CI_MODE === undefined &&
      process.env.GITHUB_ACTIONS !== 'true' &&
      target.username === 'onur' && !target.password &&
      target.pathname === `/${databaseName}`;
    if (process.env.A2_REAL_PG_TEST_ISOLATED !== '1' || target.protocol !== 'postgresql:' ||
        target.hostname !== '127.0.0.1' || target.port !== '5432' ||
        target.search !== '?schema=public' || !(ciTarget || localTarget)) {
      throw new Error('A2 real-PostgreSQL test requires its exact dedicated local database and explicit authorization.');
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = url;
    process.env.SETTLEMENT_AUTO_DRAFT_JOB_ENABLED = 'false';
    process.env.SETTLEMENT_AUTO_DRAFT_SCHEDULER_ENABLED = 'false';
    process.env.SETTLEMENT_AUTO_DRAFT_WRITE_SCHEDULER_ENABLED = 'false';
    process.env.SETTLEMENT_AUTO_APPROVAL_SCHEDULER_ENABLED = 'false';
    process.env.SHOPIFY_ORDERS_CREATE_EXECUTOR_ENABLED = 'false';
    process.env.CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED = 'false';
    process.env.SCHEDULED_RECONCILIATION_ENABLED = 'false';
    process.env.CANONICAL_RECONCILIATION_ENABLED = 'false';
    process.env.SOPYO_DELIVERY_POLLING_ENABLED = 'false';
    process.env.SOPYO_ORDER_PUSH_WORKER_ENABLED = 'false';
    process.env.SHIPPING_EXECUTION_ENABLED = 'false';
    const { PrismaClient } = await import('../backend/node_modules/@prisma/client/index.js');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    await db.$connect();
    const [identity] = await db.$queryRaw<Array<{ database: string; owner: string; address: string;
      port: number; version: string; directory: string; systemId: bigint; databaseOwner: string; comment: string | null }>>`
      SELECT current_database() AS database, current_user AS owner, host(inet_server_addr()) AS address,
        inet_server_port() AS port, current_setting('server_version_num') AS version,
        current_setting('data_directory') AS directory,
        (pg_control_system()).system_identifier AS "systemId",
        pg_get_userbyid(d.datdba) AS "databaseOwner",
        shobj_description(d.oid, 'pg_database') AS comment
      FROM pg_database d WHERE d.datname = current_database()
    `;
    if (ciTarget) {
      expect(identity).toMatchObject({ database: ciDatabaseName, owner: 'postgres',
        databaseOwner: 'postgres', port: 5432,
        comment: `fin-auto-ci:${ciProof}` });
      expect(Math.floor(Number(identity.version) / 10000)).toBe(18);
      expect(String(identity.systemId)).toBe(ciClusterId);
      expect(identity.directory).toEqual(expect.any(String));
    } else {
      expect({ ...identity, systemId: String(identity.systemId) }).toMatchObject({
        database: databaseName, owner: 'onur', databaseOwner: 'onur', address: '127.0.0.1', port: 5432,
        version: '180003', directory: '/opt/homebrew/var/postgresql@18', systemId: '7637676237569338936',
      });
    }
    expect(await db.vendor.count()).toBe(0);
    expect(await db.user.count()).toBe(0);
    expect(await db.shopifyOrder.count()).toBe(0);
    expect(await db.vendorAllocation.count()).toBe(0);
    expect(await db.financeLedgerEntry.count()).toBe(0);

    const { hashPasswordArgon2id } = await import('../backend/src/modules/auth/password-hashing.js');
    const passwordHash = await hashPasswordArgon2id(password);
    await db.vendor.createMany({ data: [
      { id: vendorIds.a, name: 'A2 Vendor A' }, { id: vendorIds.b, name: 'A2 Vendor B' },
      { id: vendorIds.c, name: 'A2 Vendor C', status: 'restricted' }, { id: vendorIds.d, name: 'A2 Empty Vendor' },
    ] });
    await db.user.createMany({ data: [
      { id: userIds.admin, email: 'a2-admin@example.test', name: 'A2 Admin', role: 'ADMIN', passwordHash },
      { id: userIds.adminLinked, email: 'a2-admin-linked@example.test', name: 'A2 Linked Admin', role: 'ADMIN', passwordHash },
      { id: userIds.vendorA, email: 'a2-vendor-a@example.test', name: 'A2 Vendor A User', role: 'VENDOR', passwordHash },
      { id: userIds.vendorB, email: 'a2-vendor-b@example.test', name: 'A2 Vendor B User', role: 'VENDOR', passwordHash },
      { id: userIds.support, email: 'a2-support@example.test', name: 'A2 Support', role: 'SUPPORT', passwordHash },
      { id: userIds.finance, email: 'a2-finance@example.test', name: 'A2 Finance', role: 'FINANCE', passwordHash },
    ] });
    await db.userVendorAccess.createMany({ data: [
      { userId: userIds.adminLinked, vendorId: vendorIds.b },
      { userId: userIds.vendorA, vendorId: vendorIds.a }, { userId: userIds.vendorB, vendorId: vendorIds.b },
      { userId: userIds.support, vendorId: vendorIds.a }, { userId: userIds.finance, vendorId: vendorIds.a },
    ] });
    for (const [id, originalVendorId, assignedVendorId] of [
      ['a1', vendorIds.a, vendorIds.a], ['a2', vendorIds.a, vendorIds.a], ['b1', vendorIds.a, vendorIds.b],
    ]) {
      const orderId = `a2-test-order-${id}`;
      await db.shopifyOrder.create({ data: { id: orderId,
        sourceShopifyOrderId: `gid://shopify/Order/a2-${id}`, sourceShopifyOrderNumber: `#a2-${id}` } });
      await db.vendorAllocation.create({ data: { id: `a2-test-allocation-${id}`, sourceShopifyOrderId: orderId,
        sourceShopifyOrderNumber: `#a2-${id}`, originalVendorId, assignedVendorId } });
    }
    const { createAuthService } = await import('../backend/src/modules/auth/auth.service.js');
    const auth = createAuthService(env);
    tokens = {} as typeof tokens;
    authUsers = {} as typeof authUsers;
    for (const [key, id] of Object.entries(userIds) as Array<[keyof typeof userIds, string]>) {
      const email = (await db.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
      const result = await auth.login({ email, password });
      expect(result).not.toBeNull();
      tokens[key] = result!.token;
      authUsers[key] = { id, email, name: result!.user.name, role: result!.user.role, status: result!.user.status };
    }
    const { default: Fastify } = await import('../backend/node_modules/fastify/fastify.js');
    const { registerDashboardSummaryRoutes } = await import('../backend/src/modules/dashboard/dashboard-summary.routes.js');
    const { registerOrdersRoutes } = await import('../backend/src/modules/orders/orders.routes.js');
    const { registerReturnsRoutes } = await import('../backend/src/modules/returns/returns.routes.js');
    const { registerSupportRoutes } = await import('../backend/src/modules/support/support.routes.js');
    const { registerAutomationRoutes } = await import('../backend/src/modules/automation/automation.routes.js');
    const { registerRulesRoutes } = await import('../backend/src/modules/rules/rules.routes.js');
    const { registerDiagnosticsRoutes } = await import('../backend/src/modules/diagnostics/diagnostics.routes.js');
    ({ resolveAdminVendorTarget: resolver } = await import('../backend/src/modules/vendor-access/admin-vendor-target.service.js'));
    app = Fastify({ logger: false });
    registerDashboardSummaryRoutes(app, env);
    registerOrdersRoutes(app, env);
    registerReturnsRoutes(app, env);
    registerSupportRoutes(app, env);
    registerAutomationRoutes(app, env);
    registerRulesRoutes(app, env);
    registerDiagnosticsRoutes(app, env);
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    const { prisma } = await import('../backend/src/db/prisma.js');
    await prisma.$disconnect();
  });

  async function get(path: string, actor?: keyof typeof userIds, vendorId?: string, headers: Record<string, string> = {}) {
    const response = await app.inject({ method: 'GET', url: path,
      headers: { ...(actor ? { authorization: `Bearer ${tokens[actor]}` } : {}),
        ...(vendorId !== undefined ? { 'x-vendor-id': vendorId } : {}), ...headers } });
    return { status: response.statusCode, body: response.json() as any };
  }

  it('Phase A resolves every real Vendor for a zero-membership Admin but not non-Admins', async () => {
    expect(await db.userVendorAccess.count({ where: { userId: userIds.admin } })).toBe(0);
    for (const vendorId of Object.values(vendorIds)) {
      const result = await resolver({ authUser: authUsers.admin }, vendorId);
      expect(result).toMatchObject({ ok: true, vendor: { id: vendorId } });
    }
    expect(await resolver({ authUser: authUsers.admin }, 'does-not-exist')).toMatchObject({ ok: false, code: 404 });
    expect(await resolver({ authUser: authUsers.admin }, '')).toMatchObject({ ok: false, code: 400 });
    for (const actor of ['vendorA', 'support', 'finance'] as const) {
      expect(await resolver({ authUser: authUsers[actor] }, vendorIds.a)).toMatchObject({ ok: false, code: 403 });
    }
  });

  it('Automation GET requires an explicit Admin target and preserves Vendor ownership without writes', async () => {
    const orderId = 'a2-test-automation-multi-order';
    const allocationA = 'a2-test-automation-allocation-a';
    const allocationB = 'a2-test-automation-allocation-b';
    const returnA = 'a2-test-automation-return-a';
    const returnB = 'a2-test-automation-return-b';
    const fulfillmentA = 'a2-test-automation-fulfillment-a';
    const fulfillmentB = 'a2-test-automation-fulfillment-b';
    const failedEventId = 'a2-test-automation-shared-refund-failure';
    const rawError = `Canonical refund evidence requires finance review: ${allocationB}[unresolved].`;
    await db.shopifyOrder.create({ data: { id: orderId,
      sourceShopifyOrderId: 'gid://shopify/Order/a2-automation-multi', sourceShopifyOrderNumber: '#a2-automation-multi' } });
    try {
      await db.vendorAllocation.createMany({ data: [
        { id: allocationA, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-automation-multi',
          originalVendorId: vendorIds.a, assignedVendorId: vendorIds.a, shippingStatus: 'Awaiting Shipment' },
        { id: allocationB, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-automation-multi',
          originalVendorId: vendorIds.b, assignedVendorId: vendorIds.b, shippingStatus: 'Awaiting Shipment' },
      ] });
      await db.returnRecord.createMany({ data: [
        { id: returnA, vendorAllocationId: allocationA, sourceShopifyOrderId: 'a2-automation-multi',
          sourceShopifyOrderNumber: '#a2-automation-multi', status: 'pending' },
        { id: returnB, vendorAllocationId: allocationB, sourceShopifyOrderId: 'a2-automation-multi',
          sourceShopifyOrderNumber: '#a2-automation-multi', status: 'pending' },
      ] });
      await db.fulfillment.createMany({ data: [
        { id: fulfillmentA, vendorAllocationId: allocationA, fulfillmentStatus: 'pending', syncStatus: 'failed' },
        { id: fulfillmentB, vendorAllocationId: allocationB, fulfillmentStatus: 'pending', syncStatus: 'failed' },
      ] });
      await db.webhookEvent.create({ data: {
        id: failedEventId, sourceShopDomain: 'isolated.example.myshopify.com', topic: 'refunds/create',
        status: 'FAILED', shopifyOrderId: orderId, sourceShopifyOrderId: 'a2-automation-multi',
        rawPayload: JSON.stringify({ order_id: 'a2-automation-multi', id: 'a2-refund-review' }),
        errorMessage: rawError,
      } });
      const before = await db.vendorAllocation.findMany({ where: { id: { in: [allocationA, allocationB] } },
        select: { id: true, assignedVendorId: true, shippingStatus: true, updatedAt: true }, orderBy: { id: 'asc' } });
      const eventBefore = await db.webhookEvent.findUniqueOrThrow({ where: { id: failedEventId } });
      const signalCount = await db.operationalSignal.count();
      const actionCount = await db.automationAction.count();
      expect(await db.userVendorAccess.count({ where: { userId: userIds.admin } })).toBe(0);

      const adminA = await get('/automation', 'admin', vendorIds.a);
      const adminB = await get('/automation', 'admin', vendorIds.b);
      expect(adminA.status).toBe(200);
      expect(adminB.status).toBe(200);
      expect(JSON.stringify(adminA.body)).toContain(allocationA);
      expect(JSON.stringify(adminA.body)).not.toContain(allocationB);
      expect(JSON.stringify(adminB.body)).toContain(allocationB);
      expect(JSON.stringify(adminB.body)).not.toContain(allocationA);
      for (const [body, ownedReturn, foreignReturn, ownedFulfillment, foreignFulfillment] of [
        [adminA.body, returnA, returnB, fulfillmentA, fulfillmentB],
        [adminB.body, returnB, returnA, fulfillmentB, fulfillmentA],
      ] as const) {
        const serialized = JSON.stringify(body);
        expect(serialized).toContain(ownedReturn);
        expect(serialized).toContain(ownedFulfillment);
        expect(serialized).not.toContain(foreignReturn);
        expect(serialized).not.toContain(foreignFulfillment);
        expect(serialized).not.toContain(failedEventId);
        expect(serialized).not.toContain(rawError);
      }
      expect((await get('/automation', 'vendorA', vendorIds.a)).status).toBe(200);
      expect((await get('/automation', 'vendorA', vendorIds.b)).status).toBe(403);
      const vendorA = await get('/automation', 'vendorA', vendorIds.a);
      const vendorB = await get('/automation', 'vendorB', vendorIds.b);
      expect(JSON.stringify(vendorA.body)).not.toContain(failedEventId);
      expect(JSON.stringify(vendorB.body)).not.toContain(failedEventId);
      expect(JSON.stringify(vendorA.body)).not.toContain(rawError);
      expect(JSON.stringify(vendorB.body)).not.toContain(rawError);
      const diagnostic = await get(`/admin/diagnostics/webhooks/${failedEventId}`, 'admin');
      expect(diagnostic.status).toBe(200);
      expect(diagnostic.body).toMatchObject({ id: failedEventId, status: 'FAILED', errorMessage: rawError });
      expect((await get(`/admin/diagnostics/webhooks/${failedEventId}`, 'vendorA', vendorIds.a)).status).toBe(403);
      expect((await get('/automation', 'admin')).status).toBe(400);
      expect((await get('/automation', 'admin', '')).status).toBe(400);
      expect((await get('/automation', 'admin', 'a,b')).status).toBe(400);
      expect((await get('/automation', 'admin', 'does-not-exist')).status).toBe(404);
      expect((await get('/automation')).status).toBe(401);
      const duplicate = await app.inject({ method: 'GET', url: '/automation',
        headers: { authorization: `Bearer ${tokens.admin}`, 'x-vendor-id': [vendorIds.a, vendorIds.b] } });
      expect(duplicate.statusCode).toBe(400);

      expect(await db.vendorAllocation.findMany({ where: { id: { in: [allocationA, allocationB] } },
        select: { id: true, assignedVendorId: true, shippingStatus: true, updatedAt: true }, orderBy: { id: 'asc' } })).toEqual(before);
      expect(await db.operationalSignal.count()).toBe(signalCount);
      expect(await db.automationAction.count()).toBe(actionCount);
      expect(await db.webhookEvent.findUniqueOrThrow({ where: { id: failedEventId } })).toEqual(eventBefore);
    } finally {
      await db.webhookEvent.deleteMany({ where: { id: failedEventId } });
      await db.returnRecord.deleteMany({ where: { id: { in: [returnA, returnB] } } });
      await db.fulfillment.deleteMany({ where: { id: { in: [fulfillmentA, fulfillmentB] } } });
      await db.vendorAllocation.deleteMany({ where: { id: { in: [allocationA, allocationB] } } });
      await db.shopifyOrder.delete({ where: { id: orderId } });
    }
  });

  it('Signals GET and dashboard require an explicit Admin target and keep Vendor records isolated', async () => {
    const ids = ['a2-test-signal-a1', 'a2-test-signal-a2', 'a2-test-signal-b', 'a2-test-signal-global'];
    await db.operationalSignal.createMany({ data: [
      { id: ids[0], type: 'a2_test', severity: 'HIGH', sourceArea: 'PAYOUT', vendorId: vendorIds.a,
        title: 'Vendor A payout signal', description: 'A-only finance record', ruleKey: 'a2.test.a1' },
      { id: ids[1], type: 'a2_test', severity: 'WARNING', sourceArea: 'REFUND', vendorId: vendorIds.a,
        title: 'Vendor A refund signal', description: 'A-only refund record', ruleKey: 'a2.test.a2' },
      { id: ids[2], type: 'a2_test', severity: 'CRITICAL', sourceArea: 'PAYOUT', vendorId: vendorIds.b,
        title: 'Vendor B payout signal', description: 'B-only finance record', ruleKey: 'a2.test.b' },
      { id: ids[3], type: 'a2_test', severity: 'INFO', sourceArea: 'DIAGNOSTICS',
        title: 'Global diagnostic signal', description: 'Admin-global record', ruleKey: 'a2.test.global' },
    ] });
    try {
      expect(await db.userVendorAccess.count({ where: { userId: userIds.admin } })).toBe(0);
      const before = await db.operationalSignal.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      for (const [actor, vendorId, expectedIds, forbiddenIds] of [
        ['admin', vendorIds.a, ids.slice(0, 2), ids.slice(2)],
        ['admin', vendorIds.b, [ids[2]], [ids[0], ids[1], ids[3]]],
        ['admin', vendorIds.d, [], ids],
        ['vendorA', vendorIds.a, ids.slice(0, 2), ids.slice(2)],
        ['vendorB', vendorIds.b, [ids[2]], [ids[0], ids[1], ids[3]]],
      ] as const) {
        for (const path of ['/signals', '/signals/dashboard?limit=10&offset=0']) {
          const response = await get(path, actor, vendorId);
          expect(response.status).toBe(200);
          const ownIds = response.body.signals.map((signal: { id: string }) => signal.id);
          expect(ownIds).toEqual(expect.arrayContaining(expectedIds));
          for (const forbiddenId of forbiddenIds) expect(JSON.stringify(response.body)).not.toContain(forbiddenId);
          if (path === '/signals') expect(response.body.summary.total).toBe(expectedIds.length);
          if (expectedIds.length === 0) expect(ownIds).toEqual([]);
        }
      }
      for (const path of ['/signals', '/signals/dashboard']) {
        expect((await get(path, 'admin')).status).toBe(400);
        expect((await get(path, 'admin', '')).status).toBe(400);
        expect((await get(path, 'admin', 'a,b')).status).toBe(400);
        expect((await get(path, 'admin', 'does-not-exist')).status).toBe(404);
        expect((await get(path, 'vendorA', vendorIds.b)).status).toBe(403);
        expect((await get(path)).status).toBe(401);
        const duplicate = await app.inject({ method: 'GET', url: path,
          headers: { authorization: `Bearer ${tokens.admin}`, 'x-vendor-id': [vendorIds.a, vendorIds.b] } });
        expect(duplicate.statusCode).toBe(400);
      }
      const global = await get('/admin/signals', 'admin');
      expect(global.status).toBe(200);
      expect(global.body.signals.map((signal: { id: string }) => signal.id)).toEqual(expect.arrayContaining(ids));
      expect((await get('/admin/signals', 'vendorA', vendorIds.a)).status).toBe(403);
      expect(await db.operationalSignal.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })).toEqual(before);
    } finally {
      await db.operationalSignal.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('B1 returns only assigned-Vendor operational counts for Admin A/B/C/D', async () => {
    for (const [vendorId, total] of [[vendorIds.a, 2], [vendorIds.b, 1], [vendorIds.c, 0], [vendorIds.d, 0]] as const) {
      const response = await get('/dashboard/summary', 'admin', vendorId);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ vendorId, orders: { total } });
    }
    expect((await get('/dashboard/summary', 'admin', 'does-not-exist')).status).toBe(404);
    expect((await get('/dashboard/summary', 'admin')).status).toBe(400);
    expect((await get('/dashboard/summary', 'admin', 'a,b')).status).toBe(400);
    expect((await get('/dashboard/summary')).status).toBe(401);
  });

  it('B2 returns assigned allocations, original owner, pagination and workflow counts', async () => {
    const a = await get('/orders', 'admin', vendorIds.a);
    const b = await get('/orders', 'admin', vendorIds.b);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.map((row: { id: string }) => row.id).sort()).toEqual(['a2-test-allocation-a1', 'a2-test-allocation-a2']);
    expect(b.body).toEqual([expect.objectContaining({ id: 'a2-test-allocation-b1',
      assignedVendorId: vendorIds.b, originalVendorId: vendorIds.a })]);
    expect((await get('/orders?limit=1&offset=1', 'admin', vendorIds.a)).body).toHaveLength(1);
    expect((await get('/orders', 'admin', vendorIds.d)).body).toEqual([]);
    expect((await get('/orders/workflow-summary', 'admin', vendorIds.a)).body).toMatchObject({ all: 2 });
    expect((await get('/orders/workflow-summary', 'admin', vendorIds.b)).body).toMatchObject({ all: 1 });
    expect((await get('/orders/workflow-summary', 'admin', vendorIds.c)).body).toMatchObject({ all: 0 });
    expect((await get('/orders/workflow-summary', 'admin', vendorIds.d)).body).toMatchObject({ all: 0 });
    expect((await get('/orders', 'admin')).status).toBe(400);
    expect((await get('/orders', 'admin', 'does-not-exist')).status).toBe(404);
    expect((await get('/orders/workflow-summary', 'admin')).status).toBe(400);
    expect((await get('/orders?workflow=invalid', 'admin', vendorIds.a)).status).toBe(400);
  });

  it('allows zero-membership Admin detail reads only for the explicitly assigned Vendor allocation', async () => {
    expect(await db.userVendorAccess.count({ where: { userId: userIds.admin } })).toBe(0);
    const a = await get('/orders/a2-test-allocation-a1', 'admin', vendorIds.a);
    const b = await get('/orders/a2-test-allocation-b1', 'admin', vendorIds.b);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ id: 'a2-test-allocation-a1', vendorId: vendorIds.a, assignedVendorId: vendorIds.a });
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ id: 'a2-test-allocation-b1', vendorId: vendorIds.b,
      assignedVendorId: vendorIds.b, originalVendorId: vendorIds.a });
    expect((await get('/orders/a2-test-allocation-b1', 'admin', vendorIds.a)).status).toBe(404);
    expect((await get('/orders/a2-test-allocation-a1', 'admin', vendorIds.b)).status).toBe(404);
    expect((await get('/orders/does-not-exist', 'admin', vendorIds.a)).status).toBe(404);
    expect((await get('/orders/a2-test-allocation-a1', 'admin')).status).toBe(400);
    expect((await get('/orders/a2-test-allocation-a1', 'admin', 'does-not-exist')).status).toBe(404);
    expect((await get('/orders/a2-test-allocation-a1', 'vendorA', vendorIds.a)).status).toBe(200);
    expect((await get('/orders/a2-test-allocation-b1', 'vendorA', vendorIds.a)).status).toBe(404);
    expect((await get('/orders/a2-test-allocation-b1', 'vendorA', vendorIds.b)).status).toBe(403);
  });

  it('keeps two allocations of one Shopify order separate in Admin detail responses', async () => {
    const orderId = 'a2-test-multi-vendor-order';
    const allocationA = 'a2-test-multi-allocation-a';
    const allocationB = 'a2-test-multi-allocation-b';
    await db.shopifyOrder.create({ data: { id: orderId,
      sourceShopifyOrderId: 'gid://shopify/Order/a2-multi', sourceShopifyOrderNumber: '#a2-multi' } });
    try {
      await db.vendorAllocation.createMany({ data: [
        { id: allocationA, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-multi',
          originalVendorId: vendorIds.a, assignedVendorId: vendorIds.a, vendorInvoiceNumber: 'A-ONLY-INVOICE' },
        { id: allocationB, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-multi',
          originalVendorId: vendorIds.b, assignedVendorId: vendorIds.b, vendorInvoiceNumber: 'B-ONLY-INVOICE' },
      ] });
      const a = await get(`/orders/${allocationA}`, 'admin', vendorIds.a);
      const b = await get(`/orders/${allocationB}`, 'admin', vendorIds.b);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body).toMatchObject({ id: allocationA, assignedVendorId: vendorIds.a,
        orderSnapshot: { vendorInvoiceNumber: 'A-ONLY-INVOICE' } });
      expect(b.body).toMatchObject({ id: allocationB, assignedVendorId: vendorIds.b,
        orderSnapshot: { vendorInvoiceNumber: 'B-ONLY-INVOICE' } });
      expect(JSON.stringify(a.body)).not.toContain('B-ONLY-INVOICE');
      expect(JSON.stringify(b.body)).not.toContain('A-ONLY-INVOICE');
      expect((await get(`/orders/${allocationB}`, 'admin', vendorIds.a)).status).toBe(404);
      expect((await get(`/orders/${allocationA}`, 'admin', vendorIds.b)).status).toBe(404);
    } finally {
      await db.vendorAllocation.deleteMany({ where: { id: { in: [allocationA, allocationB] } } });
      await db.shopifyOrder.delete({ where: { id: orderId } });
    }
  });

  it('scopes authenticated Returns list, dashboard and detail to assigned allocations without membership', async () => {
    const orderId = 'a2-test-returns-multi-order';
    const restrictedOrderId = 'a2-test-returns-restricted-order';
    const allocationIds = ['a2-test-returns-alloc-a', 'a2-test-returns-alloc-b', 'a2-test-returns-alloc-c'];
    const returnIds = ['a2-test-return-a', 'a2-test-return-b', 'a2-test-return-c'];
    await db.shopifyOrder.createMany({ data: [
      { id: orderId, sourceShopifyOrderId: 'gid://shopify/Order/a2-returns-multi', sourceShopifyOrderNumber: '#a2-returns-multi' },
      { id: restrictedOrderId, sourceShopifyOrderId: 'gid://shopify/Order/a2-returns-restricted', sourceShopifyOrderNumber: '#a2-returns-restricted' },
    ] });
    try {
      await db.vendorAllocation.createMany({ data: [
        { id: allocationIds[0], sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-returns-multi',
          originalVendorId: vendorIds.a, assignedVendorId: vendorIds.a },
        { id: allocationIds[1], sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#a2-returns-multi',
          originalVendorId: vendorIds.b, assignedVendorId: vendorIds.b },
        { id: allocationIds[2], sourceShopifyOrderId: restrictedOrderId, sourceShopifyOrderNumber: '#a2-returns-restricted',
          originalVendorId: vendorIds.c, assignedVendorId: vendorIds.c },
      ] });
      await db.returnRecord.createMany({ data: [
        { id: returnIds[0], vendorAllocationId: allocationIds[0], sourceShopifyOrderId: orderId,
          sourceShopifyOrderNumber: '#a2-returns-multi', sourceShopifyReturnId: 'A-ONLY-RETURN', status: 'requested' },
        { id: returnIds[1], vendorAllocationId: allocationIds[1], sourceShopifyOrderId: orderId,
          sourceShopifyOrderNumber: '#a2-returns-multi', sourceShopifyReturnId: 'B-ONLY-RETURN', status: 'requested' },
        { id: returnIds[2], vendorAllocationId: allocationIds[2], sourceShopifyOrderId: restrictedOrderId,
          sourceShopifyOrderNumber: '#a2-returns-restricted', sourceShopifyReturnId: 'C-ONLY-RETURN', status: 'requested' },
      ] });
      expect(await db.userVendorAccess.count({ where: { userId: userIds.admin } })).toBe(0);
      const before = await db.returnRecord.findMany({ where: { id: { in: returnIds } },
        select: { id: true, status: true, vendorAllocationId: true, updatedAt: true }, orderBy: { id: 'asc' } });
      const financialCounts = [await db.financeLedgerEntry.count(), await db.refundRecord.count()];
      for (const [vendorId, returnId, sourceId] of [
        [vendorIds.a, returnIds[0], 'A-ONLY-RETURN'],
        [vendorIds.b, returnIds[1], 'B-ONLY-RETURN'],
        [vendorIds.c, returnIds[2], 'C-ONLY-RETURN'],
      ] as const) {
        const list = await get('/returns', 'admin', vendorId);
        const dashboard = await get('/returns/dashboard', 'admin', vendorId);
        const detail = await get(`/returns/${returnId}`, 'admin', vendorId);
        expect(list.status).toBe(200);
        expect(list.body).toEqual([expect.objectContaining({ id: returnId, vendorId, sourceShopifyReturnId: sourceId })]);
        expect(dashboard.status).toBe(200);
        expect(dashboard.body).toEqual([expect.objectContaining({ id: returnId })]);
        expect(detail.status).toBe(200);
        expect(detail.body).toMatchObject({ id: returnId, vendorId, sourceShopifyReturnId: sourceId });
      }
      expect((await get(`/returns/${returnIds[1]}`, 'admin', vendorIds.a)).status).toBe(404);
      expect((await get(`/returns/${returnIds[0]}`, 'admin', vendorIds.b)).status).toBe(404);
      expect((await get(`/returns/${returnIds[0]}`, 'admin')).status).toBe(400);
      expect((await get('/returns', 'admin')).status).toBe(400);
      expect((await get('/returns/dashboard', 'admin', 'missing')).status).toBe(404);
      expect((await get(`/returns/${returnIds[0]}`, 'vendorA', vendorIds.a)).status).toBe(200);
      expect((await get(`/returns/${returnIds[1]}`, 'vendorA', vendorIds.a)).status).toBe(404);
      expect((await get('/returns', 'vendorA', vendorIds.b)).status).toBe(403);
      expect((await get('/returns/dashboard', 'vendorA', vendorIds.b)).status).toBe(403);
      expect((await get(`/returns/${returnIds[1]}`, 'vendorA', vendorIds.b)).status).toBe(403);
      expect(await db.returnRecord.findMany({ where: { id: { in: returnIds } },
        select: { id: true, status: true, vendorAllocationId: true, updatedAt: true }, orderBy: { id: 'asc' } })).toEqual(before);
      expect([await db.financeLedgerEntry.count(), await db.refundRecord.count()]).toEqual(financialCounts);
    } finally {
      await db.returnRecord.deleteMany({ where: { id: { in: returnIds } } });
      await db.vendorAllocation.deleteMany({ where: { id: { in: allocationIds } } });
      await db.shopifyOrder.deleteMany({ where: { id: { in: [orderId, restrictedOrderId] } } });
    }
  });

  it('VENDOR and scoped SUPPORT/FINANCE cannot obtain cross-Vendor Admin authority', async () => {
    for (const path of ['/dashboard/summary', '/orders', '/orders/workflow-summary']) {
      expect((await get(path, 'vendorA', vendorIds.a)).status).toBe(200);
      expect((await get(path, 'vendorA', vendorIds.b)).status).toBe(403);
      expect((await get(path, 'vendorB', vendorIds.b)).status).toBe(200);
      for (const actor of ['support', 'finance'] as const) {
        expect((await get(path, actor, vendorIds.a)).status).toBe(200);
        expect((await get(path, actor, vendorIds.b)).status).toBe(403);
      }
    }
    expect((await get('/orders', 'adminLinked', vendorIds.a)).status).toBe(200);
    expect((await get('/orders', 'adminLinked', vendorIds.b)).status).toBe(200);
  });

  it('rejects duplicate and comma-combined Admin target headers', async () => {
    for (const path of ['/dashboard/summary', '/orders', '/orders/workflow-summary']) {
      const combined = await get(path, 'admin', `${vendorIds.a},${vendorIds.b}`);
      expect(combined.status).toBe(400);
      const duplicate = await app.inject({ method: 'GET', url: path,
        headers: { authorization: `Bearer ${tokens.admin}`, 'x-vendor-id': [vendorIds.a, vendorIds.b] } });
      expect(duplicate.statusCode).toBe(400);
    }
  });

  it('read requests preserve Vendor, allocation ownership, memberships and financial tables', async () => {
    const supportIds = ['a2-support-ticket-a', 'a2-support-ticket-b'];
    await db.supportTicket.createMany({ data: [
      { id: supportIds[0], vendorId: vendorIds.a, createdByUserId: userIds.vendorA,
        createdByRole: 'VENDOR', subject: 'A private support', message: 'A message', contextType: 'general',
        vendorUnreadCount: 2, adminUnreadCount: 3 },
      { id: supportIds[1], vendorId: vendorIds.b, createdByUserId: userIds.vendorB,
        createdByRole: 'VENDOR', subject: 'B private support', message: 'B message', contextType: 'general',
        vendorUnreadCount: 4, adminUnreadCount: 5, contextSnapshot: { secret: 'admin only' } },
    ] });
    try {
      const bList = await get('/support/tickets', 'admin', vendorIds.b);
      expect(bList.status).toBe(200);
      expect(bList.body.map((item: { id: string }) => item.id)).toEqual([supportIds[1]]);
      expect((await get('/support/tickets', 'admin')).status).toBe(400);
      expect((await get('/support/tickets', 'admin', 'unknown-vendor')).status).toBe(404);
      expect((await get('/support/tickets', 'admin', `${vendorIds.a},${vendorIds.b}`)).status).toBe(400);
      const duplicate = await app.inject({ method: 'GET', url: '/support/tickets',
        headers: { authorization: `Bearer ${tokens.admin}`, 'x-vendor-id': [vendorIds.a, vendorIds.b] } });
      expect(duplicate.statusCode).toBe(400);
      expect((await get(`/support/tickets/${supportIds[0]}`, 'admin', vendorIds.b)).status).toBe(404);
      expect((await get(`/support/tickets/${supportIds[1]}`, 'admin')).status).toBe(400);
      const bDetail = await get(`/support/tickets/${supportIds[1]}`, 'admin', vendorIds.b);
      expect(bDetail.status).toBe(200);
      expect(bDetail.body).toMatchObject({ id: supportIds[1], vendorId: vendorIds.b, subject: 'B private support',
        vendorUnreadCount: 4, adminUnreadCount: 0 });
      expect(bDetail.body).not.toHaveProperty('contextSnapshot');
      expect(bDetail.body).not.toHaveProperty('notes');
      expect(await db.supportTicket.findUniqueOrThrow({ where: { id: supportIds[1] },
        select: { vendorUnreadCount: true, adminUnreadCount: true } })).toEqual({ vendorUnreadCount: 4, adminUnreadCount: 0 });
      expect(await db.supportTicket.findUniqueOrThrow({ where: { id: supportIds[0] },
        select: { vendorUnreadCount: true, adminUnreadCount: true } })).toEqual({ vendorUnreadCount: 2, adminUnreadCount: 3 });
      expect((await get('/support/tickets', 'vendorA', vendorIds.b)).status).toBe(403);
      expect((await get('/support/tickets', 'support', vendorIds.b)).status).toBe(403);
      expect((await get('/support/tickets', 'finance', vendorIds.b)).status).toBe(403);
      expect((await get(`/support/tickets/${supportIds[1]}`, 'vendorA', vendorIds.a)).status).toBe(404);
      expect((await get(`/support/tickets/${supportIds[0]}`, 'vendorA', vendorIds.a)).status).toBe(200);
      expect(await db.supportTicket.findUniqueOrThrow({ where: { id: supportIds[0] },
        select: { vendorUnreadCount: true, adminUnreadCount: true } })).toEqual({ vendorUnreadCount: 0, adminUnreadCount: 3 });
      await db.supportTicket.update({ where: { id: supportIds[1] },
        data: { adminUnreadCount: 5 } });
      const [concurrentAdmin, concurrentVendor] = await Promise.all([
        get(`/support/tickets/${supportIds[1]}`, 'admin', vendorIds.b),
        get(`/support/tickets/${supportIds[1]}`, 'vendorB', vendorIds.b),
      ]);
      expect([concurrentAdmin.status, concurrentVendor.status]).toEqual([200, 200]);
      expect(await db.supportTicket.findUniqueOrThrow({ where: { id: supportIds[1] },
        select: { vendorUnreadCount: true, adminUnreadCount: true } })).toEqual({ vendorUnreadCount: 0, adminUnreadCount: 0 });
      const reply = await app.inject({ method: 'POST', url: `/support/tickets/${supportIds[1]}/replies`,
        headers: { authorization: `Bearer ${tokens.admin}`, 'x-vendor-id': vendorIds.b },
        payload: { message: 'not permitted' } });
      expect(reply.statusCode).toBe(403);
      expect(await db.supportTicketReply.count({ where: { supportTicketId: supportIds[1] } })).toBe(0);
    } finally {
      await db.supportTicket.deleteMany({ where: { id: { in: supportIds } } });
    }
    expect(await db.vendor.findMany({ select: { id: true, status: true }, orderBy: { id: 'asc' } })).toEqual([
      { id: vendorIds.a, status: 'active' }, { id: vendorIds.b, status: 'active' },
      { id: vendorIds.c, status: 'restricted' }, { id: vendorIds.d, status: 'active' },
    ]);
    expect(await db.vendorAllocation.findMany({ select: { id: true, originalVendorId: true, assignedVendorId: true },
      orderBy: { id: 'asc' } })).toEqual([
      { id: 'a2-test-allocation-a1', originalVendorId: vendorIds.a, assignedVendorId: vendorIds.a },
      { id: 'a2-test-allocation-a2', originalVendorId: vendorIds.a, assignedVendorId: vendorIds.a },
      { id: 'a2-test-allocation-b1', originalVendorId: vendorIds.a, assignedVendorId: vendorIds.b },
    ]);
    expect(await db.userVendorAccess.count()).toBe(5);
    expect(await db.financeLedgerEntry.count()).toBe(0);
    expect(await db.settlementApproval.count()).toBe(0);
    expect(await db.shipmentExecution.count()).toBe(0);
  });
});
