import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('I04 retired configuration on disposable PostgreSQL', () => {
  let database: typeof import('../backend/src/db/prisma.js')['prisma'];
  let save: typeof import('../backend/src/modules/shipping/shipping-execution.service.js')['upsertVendorShippingConfig'];
  const vendorIds: string[] = [];
  let sequence = 0;
  const providers = ['TRY_OTO', 'NAVLUNGO', 'HEPSIJET'] as const;

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    if (!['postgresql:', 'postgres:'].includes(target.protocol) ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) || !target.port ||
        !/^vendor_dashboard_i04_[a-z0-9_]+$/.test(target.pathname.slice(1)) ||
        target.searchParams.get('schema') !== 'public') {
      throw new Error('I04 requires an explicit loopback disposable vendor_dashboard_i04_* database.');
    }
    process.env.DATABASE_URL = databaseUrl;
    ({ prisma: database } = await import('../backend/src/db/prisma.js'));
    const [identity] = await database.$queryRaw<Array<{ name: string; user: string; owner: string; version: number; cluster: string; comment: string | null }>>`
      SELECT current_database() AS name, current_user AS "user", pg_get_userbyid(datdba) AS owner,
        current_setting('server_version_num')::integer AS version,
        (pg_control_system()).system_identifier::text AS cluster, shobj_description(oid, 'pg_database') AS comment
      FROM pg_database WHERE datname = current_database()`;
    expect(identity.name).toBe(target.pathname.slice(1));
    expect(identity.user).toBe(decodeURIComponent(target.username));
    expect([16, 18]).toContain(Math.floor(identity.version / 10000));
    expect(identity.owner).toBe(identity.user);
    if (process.env.CI === 'true') {
      expect(process.env.I04_TEST_DATABASE_ISOLATED).toBe('1');
      expect(Math.floor(identity.version / 10000)).toBe(Number(process.env.FIN_AUTO_CI_PG_MAJOR));
      expect(identity.cluster).toBe(process.env.FIN_AUTO_CI_CLUSTER_ID);
      expect(process.env.FIN_AUTO_CI_DB_PROOF).toMatch(/^[a-f0-9]{64}$/);
      expect(identity.comment).toBe(`fin-auto-ci:${process.env.FIN_AUTO_CI_DB_PROOF}`);
    }
    ({ upsertVendorShippingConfig: save } = await import('../backend/src/modules/shipping/shipping-execution.service.js'));
  });

  afterAll(async () => {
    if (!database) return;
    await database.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await database.$disconnect();
  });

  async function vendor(provider?: typeof providers[number] | 'KARGONOMI') {
    const id = `i04-${process.pid}-${++sequence}`;
    vendorIds.push(id);
    await database.vendor.create({ data: { id, name: 'Synthetic I04 vendor' } });
    if (provider) await database.vendorShippingConfig.create({ data: {
      vendorId: id, preferredProvider: provider, defaultDesi: 3,
      cargoIntegrationId: '2547', defaultWarehouseId: '112668', providerMetadata: { historicalEvidence: 'preserve' },
      warehouses: { create: { vendorId: id, provider, warehouseId: '112668', isDefault: true, name: 'Synthetic stored warehouse' } },
    } });
    return id;
  }

  it.each(providers)('rejects new explicit %s configuration without persistence', async provider => {
    const id = await vendor();
    await expect(save(id, { preferredProvider: provider.toLowerCase() as 'try_oto' | 'navlungo' | 'hepsijet' }))
      .rejects.toThrow(/passive|retired/i);
    expect(await database.vendorShippingConfig.count({ where: { vendorId: id } })).toBe(0);
  });

  it.each(providers)('preserves the actual I03 %s payload without conversion', async provider => {
    const id = await vendor(provider);
    const before = await database.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId: id }, include: { warehouses: true } });
    const result = await save(id, { defaultDesi: 4, cargoIntegrationId: before.cargoIntegrationId,
      defaultWarehouseId: before.defaultWarehouseId, providerMetadata: before.providerMetadata,
      warehouses: [{ warehouseId: '112668', provider: provider.toLowerCase() as 'try_oto' | 'navlungo' | 'hepsijet',
        name: before.warehouses[0].name, address: before.warehouses[0].address, isDefault: true }] });
    const after = await database.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId: id }, include: { warehouses: true } });
    expect(result.preferredProvider).toBe(provider.toLowerCase());
    expect(after.preferredProvider).toBe(provider);
    expect(Number(after.defaultDesi)).toBe(4);
    expect(after.providerMetadata).toEqual(before.providerMetadata);
    expect(after.cargoIntegrationId).toBe(before.cargoIntegrationId);
    expect(after.warehouses).toHaveLength(1);
    expect(after.warehouses[0]).toMatchObject({ id: before.warehouses[0].id, provider, warehouseId: '112668' });
  });

  it.each(providers)('rejects a new %s warehouse atomically with the other config edits', async provider => {
    const id = await vendor('KARGONOMI');
    await expect(save(id, { defaultDesi: 9, warehouses: [
      { warehouseId: '112668', provider: 'kargonomi' },
      { warehouseId: '999999', provider: provider.toLowerCase() as 'try_oto' | 'navlungo' | 'hepsijet' },
    ] })).rejects.toThrow(/passive|retired/i);
    const stored = await database.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId: id }, include: { warehouses: true } });
    expect(Number(stored.defaultDesi)).toBe(3);
    expect(stored.warehouses).toHaveLength(1);
    expect(stored.warehouses[0].provider).toBe('KARGONOMI');
  });

  it('rejects inherited retired warehouse creation while keeping unrelated partial writes valid', async () => {
    const id = await vendor('HEPSIJET');
    await save(id, { defaultDesi: 4 });
    await expect(save(id, { warehouses: [{ warehouseId: '999999' }] })).rejects.toThrow(/passive|retired/i);
    const stored = await database.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId: id }, include: { warehouses: true } });
    expect(stored.preferredProvider).toBe('HEPSIJET');
    expect(Number(stored.defaultDesi)).toBe(4);
    expect(stored.warehouses).toHaveLength(1);
  });
});
