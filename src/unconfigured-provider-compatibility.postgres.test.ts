import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient, ShippingProvider } from '../backend/node_modules/@prisma/client/index.js';
import type { AppEnv } from '../backend/src/config/env.js';

const url = process.env.TEST_DATABASE_URL?.trim();
const enabled = Boolean(url);
const env = { NODE_ENV: 'test', JWT_SECRET: 'synthetic-i05b-secret', JWT_EXPIRES_IN: '1h',
  SHIPPING_PROVIDER: 'kargonomi', SHIPPING_EXECUTION_ENABLED: false, SHIPPING_SANDBOX_MODE: false } as AppEnv;
const legacyPayload = {
  preferredProvider: 'kargonomi' as const, shopifyLocationGid: null, outboundMethod: null,
  selectedIntegrationProvider: null, shippingEnabled: true, defaultDesi: 4, shippingVatPercent: 18,
  cargoIntegrationId: null, defaultWarehouseId: '112668',
  providerMetadata: { historical: 'preserve', kargonomiReturnReceiverName: 'Synthetic warehouse' },
  warehouses: [{ warehouseId: '112668', name: 'Synthetic warehouse', address: null,
    isDefault: true, provider: 'kargonomi' as const }],
}; // Complete synthetic legacy request captured in I05A3, not a simplified intent fixture.

describe.skipIf(!enabled).sequential('I05-B application compatibility on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let shipping: typeof import('../backend/src/modules/shipping/shipping-execution.service.js');
  let app: import('../backend/node_modules/fastify/types/instance.js').FastifyInstance;
  let auth: ReturnType<typeof import('../backend/src/modules/auth/auth.service.js')['createAuthService']>;
  const tokens: Record<string, string> = {};
  let sequence = 0;
  let identityVerified = false;
  const prefix = `i05b-${process.pid}-`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I05B_TEST_DATABASE_ISOLATED !== '1' || target.protocol !== 'postgresql:' ||
        target.hostname !== '127.0.0.1' || !target.port || !target.username ||
        !/^vendor_dashboard_i05b_[a-z0-9_]+$/.test(target.pathname.slice(1)) ||
        target.searchParams.size !== 1 || target.searchParams.get('schema') !== 'public') {
      throw new Error('I05-B requires a dedicated loopback vendor_dashboard_i05b_* database.');
    }
    const { Prisma } = await import('../backend/node_modules/@prisma/client/index.js');
    expect(Prisma.prismaVersion.client).toBe('6.19.3');
    process.env.DATABASE_URL = url;
    ({ prisma: db } = await import('../backend/src/db/prisma.js'));
    const [identity] = await db.$queryRaw<Array<{ name: string; user: string; owner: string; version: number;
      schema: string; cluster: string; comment: string | null }>>`
      SELECT current_database() AS name, current_user AS "user", pg_get_userbyid(datdba) AS owner,
        current_setting('server_version_num')::integer AS version, current_schema() AS schema,
        (pg_control_system()).system_identifier::text AS cluster, shobj_description(oid, 'pg_database') AS comment
      FROM pg_database WHERE datname = current_database()`;
    expect(identity).toMatchObject({ name: target.pathname.slice(1), user: decodeURIComponent(target.username),
      owner: decodeURIComponent(target.username), schema: 'public' });
    expect([16, 18]).toContain(Math.floor(identity.version / 10000));
    expect(Math.floor(identity.version / 10000)).toBe(Number(process.env.FIN_AUTO_CI_PG_MAJOR));
    expect(identity.cluster).toBe(process.env.FIN_AUTO_CI_CLUSTER_ID);
    expect(process.env.FIN_AUTO_CI_DB_PROOF).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.comment).toBe(`fin-auto-ci:${process.env.FIN_AUTO_CI_DB_PROOF}`);
    expect(await db.vendor.count()).toBe(0);
    // I05-C templates are expanded. Reconstruct B's strict fixture only on this
    // verified, empty suite clone, before inserting any synthetic configuration.
    expect(await db.vendorShippingConfig.count()).toBe(0);
    const column = await physical();
    expect(column).toEqual({ is_nullable: 'YES', column_default: null });
    await db.$executeRawUnsafe('ALTER TABLE "VendorShippingConfig" ALTER COLUMN "preferredProvider" SET DEFAULT \'HEPSIJET\'::"ShippingProvider", ALTER COLUMN "preferredProvider" SET NOT NULL');
    identityVerified = true;
    shipping = await import('../backend/src/modules/shipping/shipping-execution.service.js');
    const { default: Fastify } = await import('../backend/node_modules/fastify/fastify.js');
    const { registerShippingExecutionRoutes } = await import('../backend/src/modules/shipping/shipping-execution.routes.js');
    const { createAuthService } = await import('../backend/src/modules/auth/auth.service.js');
    const { hashPasswordArgon2id } = await import('../backend/src/modules/auth/password-hashing.js');
    const passwordHash = await hashPasswordArgon2id('synthetic-i05b-password');
    auth = createAuthService(env);
    for (const role of ['ADMIN', 'VENDOR', 'SUPPORT', 'FINANCE'] as const) {
      await db.user.create({ data: { id: prefix + role, email: `${prefix}${role.toLowerCase()}@example.test`, name: role, role, passwordHash } });
      const login = await auth.login({ email: `${prefix}${role.toLowerCase()}@example.test`, password: 'synthetic-i05b-password' });
      expect(login?.token).toBeTruthy(); tokens[role] = login!.token;
    }
    app = Fastify({ logger: false });
    registerShippingExecutionRoutes(app, env);
    await app.ready();
  }, 30_000);

  afterAll(async () => { await app?.close(); await db?.$disconnect(); });
  async function vendor(provider?: ShippingProvider | null) {
    const id = prefix + (++sequence);
    await db.vendor.create({ data: { id, name: 'Synthetic compatibility vendor' } });
    if (provider !== undefined) await db.vendorShippingConfig.create({ data: { vendorId: id, preferredProvider: provider,
      defaultDesi: 3, shippingVatPercent: 18, providerMetadata: { historical: 'preserve' } } });
    return id;
  }
  const headers = (role = 'ADMIN', vendorId?: string) => ({ authorization: `Bearer ${tokens[role]}`,
    ...(vendorId ? { 'x-vendor-id': vendorId } : {}) });
  async function put(id: string, payload: unknown, role = 'ADMIN') {
    return app.inject({ method: 'PUT', url: `/admin/vendors/${id}/shipping-config`, headers: headers(role), payload });
  }
  async function state(id: string) {
    return { config: await db.vendorShippingConfig.findUnique({ where: { vendorId: id }, include: { warehouses: true } }),
      audit: await db.vendorProfileAuditLog.findMany({ where: { vendorId: id } }) };
  }
  async function physical() {
    const [column] = await db.$queryRaw<Array<{ is_nullable: string; column_default: string | null }>>`
      SELECT is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'VendorShippingConfig' AND column_name = 'preferredProvider'`;
    return column;
  }

  describe.sequential('strict physical schema', () => {
    it('verifies strict physical shape and resolves the application schema', async () => {
      expect(await physical()).toMatchObject({ is_nullable: 'NO' });
      expect((await physical()).column_default).toContain('HEPSIJET');
    });
    it('reads missing configuration without creating a row', async () => {
      const id = await vendor(); const res = await app.inject({ method: 'GET', url: `/admin/vendors/${id}/shipping-config`, headers: headers() });
      expect(res.statusCode).toBe(200); expect(res.json()).toMatchObject({ preferredProvider: null, source: 'default', providerSelectionContract: 'explicit-v1' });
      expect((await state(id)).config).toBeNull();
    });
    it('rejects new omitted-provider creation atomically with the activation 409', async () => {
      const id = await vendor(); const before = await state(id); const res = await put(id, { defaultDesi: 4 });
      expect(res.statusCode).toBe(409); expect(res.json()).toEqual({ code: 'shipping_configuration_activation_pending',
        message: 'Unconfigured shipping setup is not active yet. Retry after the compatibility migration.' });
      expect(await state(id)).toEqual(before);
    });
    it('preserves validation precedence before the schema activation check', async () => {
      const id = await vendor();
      for (const [payload, message] of [
        [{ defaultDesi: -1 }, 'defaultDesi must be greater than zero.'],
        [{ warehouses: [{ warehouseId: 'bad' }] }, 'warehouseId must be numeric.'],
        [{ warehouses: [{ warehouseId: '112668' }] }, 'Warehouse provider is required when no provider is configured.'],
        [{ outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO' }, 'Shopify Location GID is required for Sopyo outbound shipping.'],
      ] as const) { const res = await put(id, payload); expect(res.statusCode).toBe(400); expect(res.json()).toEqual({ message }); }
      expect((await state(id)).config).toBeNull();
    });
    it('rejects the complete captured legacy payload without partial writes', async () => {
      const id = await vendor(); const before = await state(id); const res = await put(id, legacyPayload);
      expect(res.statusCode).toBe(409); expect(res.json()).toEqual({ code: 'shipping_provider_selection_confirmation_required',
        message: 'Reload shipping configuration and explicitly select the provider before saving.' });
      expect(await state(id)).toEqual(before);
    });
    it('creates explicit Kargonomi and preserves existing-row omission without an upsert create arm', async () => {
      const id = await vendor(); expect((await put(id, { ...legacyPayload, preferredProviderSelection: 'explicit' })).statusCode).toBe(200);
      const before = (await state(id)).config!;
      expect((await put(id, { defaultDesi: 5, outboundMethod: 'KARGONOMI' })).statusCode).toBe(200);
      const after = (await state(id)).config!;
      expect(after).toMatchObject({ id: before.id, preferredProvider: 'KARGONOMI', outboundMethod: 'KARGONOMI' });
      expect(after.warehouses[0].id).toBe(before.warehouses[0].id);
      expect(Number(after.defaultDesi)).toBe(5);
    });
    it('allows the legacy same-provider full save after explicit selection', async () => {
      const id = await vendor('KARGONOMI'); expect((await put(id, legacyPayload)).statusCode).toBe(200);
      expect((await state(id)).config?.preferredProvider).toBe('KARGONOMI');
    });
    it.each(['HEPSIJET', 'TRY_OTO', 'NAVLUNGO'] as const)('preserves strict historical %s and blocks ambiguous transitions', async provider => {
      const id = await vendor(provider); expect((await put(id, { defaultDesi: 4 })).statusCode).toBe(200);
      const before = await state(id); expect((await put(id, legacyPayload)).statusCode).toBe(409);
      expect(await state(id)).toEqual(before); expect(before.config?.preferredProvider).toBe(provider);
    });
    it('keeps a first independent outbound save pending but existing-row saves available', async () => {
      const id = await vendor(); expect((await put(id, { outboundMethod: 'KARGONOMI' })).statusCode).toBe(409);
      const existing = await vendor('KARGONOMI'); expect((await put(existing, { outboundMethod: 'KARGONOMI' })).statusCode).toBe(200);
    });
    it('authenticates Admin and rejects missing, invalid and retired sessions', async () => {
      const id = await vendor();
      expect((await app.inject({ method: 'GET', url: `/admin/vendors/${id}/shipping-config` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/admin/vendors/${id}/shipping-config`, headers: { authorization: 'Bearer invalid' } })).statusCode).toBe(401);
      const login = await auth.login({ email: `${prefix}admin@example.test`, password: 'synthetic-i05b-password' });
      await db.user.update({ where: { id: prefix + 'ADMIN' }, data: { credentialVersion: { increment: 1 } } });
      expect((await app.inject({ method: 'GET', url: `/admin/vendors/${id}/shipping-config`, headers: { authorization: `Bearer ${login!.token}` } })).statusCode).toBe(401);
      tokens.ADMIN = (await auth.login({ email: `${prefix}admin@example.test`, password: 'synthetic-i05b-password' }))!.token;
    });
    it.each(['VENDOR', 'SUPPORT', 'FINANCE'])('rejects %s configuration writes through real authentication', async role => {
      const id = await vendor(); const before = await state(id);
      expect((await put(id, { defaultDesi: 4 }, role)).statusCode).toBe(403); expect(await state(id)).toEqual(before);
    });
    it('enforces Vendor read scope and Admin-only diagnostics', async () => {
      const id = await vendor('KARGONOMI'); const other = await vendor('HEPSIJET');
      await db.userVendorAccess.create({ data: { userId: prefix + 'VENDOR', vendorId: id } });
      expect((await app.inject({ method: 'GET', url: '/shipping/config', headers: headers('VENDOR', id) })).json()).toMatchObject({ vendorId: id, preferredProvider: 'kargonomi' });
      expect((await app.inject({ method: 'GET', url: '/shipping/config', headers: headers('VENDOR', other) })).statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: `/admin/vendors/${other}/shipping-config`, headers: headers('VENDOR') })).statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: '/admin/shipments/provider-config?provider=kargonomi', headers: headers('VENDOR', id) })).statusCode).toBe(403);
    });
    it('retains cookie session CSRF enforcement', async () => {
      const id = await vendor('KARGONOMI'); const cookie = `sporgym_session=${encodeURIComponent(tokens.ADMIN)}`;
      expect((await app.inject({ method: 'PUT', url: `/admin/vendors/${id}/shipping-config`, headers: { cookie }, payload: { defaultDesi: 4 } })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: `/admin/vendors/${id}/shipping-config`, headers: { cookie, 'x-csrf-token': auth.createCsrfToken(tokens.ADMIN) }, payload: { defaultDesi: 4 } })).statusCode).toBe(200);
    });
  });

  describe.sequential('expanded physical schema, same application artifact', () => {
    beforeAll(async () => {
      if (!identityVerified) throw new Error('Refusing test-only DDL without verified disposable identity.');
      await db.$executeRawUnsafe('ALTER TABLE "VendorShippingConfig" ALTER COLUMN "preferredProvider" DROP DEFAULT, ALTER COLUMN "preferredProvider" DROP NOT NULL');
      expect(await physical()).toEqual({ is_nullable: 'YES', column_default: null });
    });
    it('reads existing concrete configuration after expansion', async () => {
      const id = await vendor('KARGONOMI'); expect(await shipping.getVendorShippingConfig(id)).toMatchObject({ preferredProvider: 'kargonomi', source: 'configured' });
    });
    it('creates and reads unconfigured state and preserves null on partial updates', async () => {
      const id = await vendor(); const res = await put(id, { defaultDesi: 4 }); expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ preferredProvider: null, source: 'configured' });
      expect((await put(id, { shippingEnabled: false })).statusCode).toBe(200);
      expect((await state(id)).config).toMatchObject({ preferredProvider: null, shippingEnabled: false });
    });
    it('rejects late legacy selection on null and accepts prepared explicit selection', async () => {
      const id = await vendor(null); const before = await state(id);
      expect((await put(id, legacyPayload)).statusCode).toBe(409); expect(await state(id)).toEqual(before);
      expect((await put(id, { ...legacyPayload, preferredProviderSelection: 'explicit' })).statusCode).toBe(200);
      expect((await state(id)).config?.preferredProvider).toBe('KARGONOMI');
    });
    it.each(['HEPSIJET', 'TRY_OTO', 'NAVLUNGO'] as const)('preserves expanded historical %s', async provider => {
      const id = await vendor(provider); const before = (await state(id)).config!;
      expect((await put(id, { defaultDesi: 5 })).statusCode).toBe(200);
      expect((await state(id)).config).toMatchObject({ id: before.id, preferredProvider: provider, providerMetadata: before.providerMetadata });
    });
    it.each([null, '', 'unknown', 'hepsijet', 'try_oto', 'navlungo'])('rejects invalid or prohibited provider %s without writes', async provider => {
      const id = await vendor('KARGONOMI'); const before = await state(id);
      expect((await put(id, { preferredProvider: provider, defaultDesi: 9 })).statusCode).toBe(400); expect(await state(id)).toEqual(before);
    });
    it.each(['automatic', '', null, 1])('rejects malformed marker %s without writes', async marker => {
      const id = await vendor(); const before = await state(id);
      expect((await put(id, { preferredProviderSelection: marker })).statusCode).toBe(400); expect(await state(id)).toEqual(before);
    });
    it('saves independent Vendor Integration without selecting a local provider', async () => {
      const id = await vendor(); const res = await put(id, { outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO', shopifyLocationGid: 'gid://shopify/Location/101' });
      expect(res.statusCode).toBe(200); expect(res.json()).toMatchObject({ preferredProvider: null, outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO' });
    });
    it('preserves concrete warehouses while synchronizing a null preference', async () => {
      const id = await vendor(); expect((await put(id, { warehouses: [{ warehouseId: '112668', provider: 'kargonomi', isDefault: true }] })).statusCode).toBe(200);
      const before = (await state(id)).config!;
      await shipping.syncKargonomiWarehouseDetails(id, '112668', env, { client: {
        getWarehouse: async () => ({ ok: true, status: 200, body: { contact_name: 'Synthetic receiver', phone: '+905551112233', address: 'Synthetic address', state: 'Istanbul', city: 'Kartal' } }),
        listStates: async () => ({ ok: true, status: 200, body: [{ id: 34, name: 'Istanbul' }] }),
        listCities: async () => ({ ok: true, status: 200, body: [{ id: 828, name: 'Kartal' }] }),
      } });
      const after = (await state(id)).config!; expect(after.preferredProvider).toBeNull();
      expect(after.outboundMethod).toBe(before.outboundMethod); expect(after.warehouses[0].id).toBe(before.warehouses[0].id);
    });
    it('preserves frozen allocation and historical shipment financial evidence', async () => {
      const id = await vendor('KARGONOMI');
      const order = await db.shopifyOrder.create({ data: { sourceShopifyOrderId: id, sourceShopifyOrderNumber: id } });
      const allocation = await db.vendorAllocation.create({ data: { sourceShopifyOrderId: order.id, sourceShopifyOrderNumber: id,
        originalVendorId: id, assignedVendorId: id, outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' } });
      const shipment = await db.shipmentExecution.create({ data: { allocationId: allocation.id, vendorId: id, provider: 'HEPSIJET',
        id: prefix + 'historical-shipment', requestSnapshot: { historical: true }, shipmentStatus: 'CREATED', trackingNumber: 'SYNTHETIC', labelUrl: 'https://example.test/historical.pdf', shippingCost: 12, shippingVat: 2, currency: 'TRY' } });
      const cost = await db.shipmentShippingCost.create({ data: { id: prefix + 'historical-cost', vendorId: id,
        allocationId: allocation.id, sourceShopifyOrderId: order.id, providerName: 'hepsijet',
        providerReference: shipment.id, shippingCost: 12, shippingVatAmount: 2, currency: 'TRY' } });
      expect((await put(id, { defaultDesi: 4, outboundMethod: 'KARGONOMI' })).statusCode).toBe(200);
      expect(await db.shipmentShippingCost.findUnique({ where: { id: cost.id } })).toEqual(cost);
      expect(await db.vendorAllocation.findUnique({ where: { id: allocation.id } })).toEqual(allocation);
      expect(await db.shipmentExecution.findUnique({ where: { id: shipment.id } })).toEqual(shipment);
    });
    // Historical title retained for the mandatory 37-case CI inventory. Exact B
    // recovery is separately exercised against an applied C migration.
    it('keeps the B migration tree deployable without reversing expanded schema', async () => {
      execFileSync(process.execPath, ['backend/node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'],
        { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
      expect(await physical()).toEqual({ is_nullable: 'YES', column_default: null });
    }, 30_000);
  });
});
