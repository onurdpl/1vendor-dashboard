import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const targetUrl = process.env.TEST_DATABASE_URL;
const enabled = process.env.I08B_PG_ISOLATED === '1' && Boolean(targetUrl);

describe.skipIf(!enabled)('I08 Orders final-page shipment evidence on disposable PostgreSQL', () => {
  let db: any;
  let listVendorOrders: typeof import('../backend/src/modules/orders/orders.service.js').listVendorOrders;
  let getVendorOrderById: typeof import('../backend/src/modules/orders/orders.service.js').getVendorOrderById;
  const statements: string[] = [];
  const vendorA = 'i08b-vendor-a';
  const vendorB = 'i08b-vendor-b';

  beforeAll(async () => {
    const url = new URL(targetUrl!);
    if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
      !['5432', '55416', '55418'].includes(url.port) ||
      url.pathname !== '/sporgym_i08b_test' || url.search !== '?schema=public') {
      throw new Error('I08B requires the named disposable PostgreSQL database on loopback.');
    }
    process.env.DATABASE_URL = targetUrl;
    const { PrismaClient } = await import('../backend/node_modules/@prisma/client/index.js');
    const { PrismaPg } = await import('../backend/node_modules/@prisma/adapter-pg/dist/index.mjs');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: targetUrl }), log: [{ emit: 'event', level: 'query' }] });
    db.$on('query', (event: { query: string }) => statements.push(event.query));
    await db.$connect();
    const [identity] = await db.$queryRaw`
      SELECT current_database() AS database, current_setting('server_version_num') AS version
    `;
    expect(identity.database).toBe('sporgym_i08b_test');
    expect([16, 18]).toContain(Math.floor(Number(identity.version) / 10000));
    expect(await db.vendorAllocation.count()).toBe(0);
    await db.vendor.createMany({ data: [{ id: vendorA, name: 'I08 A' }, { id: vendorB, name: 'I08 B' }] });
    const rows = Array.from({ length: 301 }, (_, index) => index);
    await db.shopifyOrder.createMany({ data: rows.map((index) => ({
      id: `i08b-order-${index}`, sourceShopifyOrderId: `gid://shopify/Order/i08b-${index}`,
      sourceShopifyOrderNumber: `#i08b-${index}`,
    })) });
    await db.vendorAllocation.createMany({ data: rows.map((index) => ({
      id: `i08b-allocation-${String(index).padStart(3, '0')}`,
      sourceShopifyOrderId: `i08b-order-${index}`, sourceShopifyOrderNumber: `#i08b-${index}`,
      originalVendorId: vendorA, assignedVendorId: vendorA,
      outboundMethodSnapshot: 'KARGONOMI',
      shippingStatus: index >= 260 ? 'Awaiting Shipment' : 'delivered',
      updatedAt: new Date(Date.UTC(2026, 10, 30, 0, 0, 301 - index)),
    })) });
    await db.shipmentExecution.createMany({ data: [
      { id: 'i08b-previous', allocationId: 'i08b-allocation-000', vendorId: vendorB,
        provider: 'KARGONOMI', shipmentStatus: 'CREATED', requestSnapshot: {}, labelUrl: 'previous-vendor-label' },
      { id: 'i08b-current', allocationId: 'i08b-allocation-001', vendorId: vendorA,
        provider: 'KARGONOMI', shipmentStatus: 'CREATED', requestSnapshot: {}, labelUrl: 'current-vendor-label' },
      { id: 'i08b-current-older-provider', allocationId: 'i08b-allocation-001', vendorId: vendorA,
        provider: 'TRY_OTO', shipmentStatus: 'FAILED', requestSnapshot: {}, createdAt: new Date('2026-01-01T00:00:00Z') },
    ] });
    (globalThis as { prisma?: unknown }).prisma = db;
    ({ listVendorOrders, getVendorOrderById } = await import('../backend/src/modules/orders/orders.service.js'));
  }, 120_000);

  afterAll(async () => {
    delete (globalThis as { prisma?: unknown }).prisma;
    await db?.$disconnect();
  });

  function snapshot() { statements.length = 0; }
  function evidenceStatements() { return statements.filter((sql) => sql.includes('page_executions')); }

  it('uses one bounded evidence statement for one and 101 final rows without loading label payloads', async () => {
    snapshot();
    const one = await listVendorOrders(vendorA, { limit: 1 });
    const oneSql = statements.length;
    expect(one).toHaveLength(1);
    expect(evidenceStatements()).toHaveLength(1);
    expect(one[0].shipmentActionEvidence).toMatchObject({ allocationExecutionEvidence: 'present', currentVendorExecution: null });
    snapshot();
    const hundred = await listVendorOrders(vendorA, { limit: 100 });
    const hundredSql = statements.length;
    expect(hundred).toHaveLength(100);
    expect(evidenceStatements()).toHaveLength(1);
    snapshot();
    const many = await listVendorOrders(vendorA, { limit: 101 });
    const manySql = statements.length;
    expect(many).toHaveLength(101);
    expect(evidenceStatements()).toHaveLength(1);
    expect(many[1].shipmentActionEvidence).toMatchObject({
      allocationExecutionEvidence: 'present',
      currentVendorExecution: { id: 'i08b-current', provider: 'kargonomi', shipmentStatus: 'created', hasLabel: true },
    });
    expect(many[2].shipmentActionEvidence).toMatchObject({
      allocationExecutionEvidence: 'absent', currentVendorExecution: null,
      newOutboundEligibility: { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE' },
    });
    for (const order of many.slice(0, 3)) {
      const detail = await getVendorOrderById(vendorA, order.id);
      expect(detail?.newOutboundEligibility).toEqual(order.shipmentActionEvidence?.newOutboundEligibility);
    }
    expect((await getVendorOrderById(vendorA, 'i08b-allocation-000'))?.shipmentExecution).toBeNull();
    expect((await getVendorOrderById(vendorA, 'i08b-allocation-001'))?.shipmentExecution?.labelUrl)
      .toBe('current-vendor-label');
    expect(await getVendorOrderById(vendorB, 'i08b-allocation-000')).toBeNull();
    expect(await listVendorOrders(vendorB, { limit: 1 })).toEqual([]);
    const serialized = JSON.stringify(many);
    const previousShapeBytes = Buffer.byteLength(JSON.stringify(many.map(({ shipmentActionEvidence: _evidence, ...row }) => row)));
    expect(serialized).not.toContain('previous-vendor-label');
    expect(serialized).not.toContain('current-vendor-label');
    expect(serialized).not.toContain('i08b-previous');
    expect(serialized).not.toContain('requestSnapshot');
    console.info(JSON.stringify({ oneRows: 1, oneSql, hundredRows: 100, hundredSql, manyRows: 101, manySql,
      evidenceSqlEach: 1, oneBytes: Buffer.byteLength(JSON.stringify(one)),
      manyBytes: Buffer.byteLength(serialized), previousShapeBytes,
      evidenceAddedBytes: Buffer.byteLength(serialized) - previousShapeBytes }));
  });

  it('enriches only a final display-filter page after scanning more than 250 allocations', async () => {
    snapshot();
    const filtered = await listVendorOrders(vendorA, { limit: 2, shippingStatus: 'Awaiting Shipment' });
    expect(filtered).toHaveLength(2);
    expect(filtered.map((row) => row.id)).toEqual(['i08b-allocation-260', 'i08b-allocation-261']);
    expect(evidenceStatements()).toHaveLength(1);
    const query = evidenceStatements()[0];
    expect(query).toContain('"allocationId" IN ($1,$2)');
    console.info(JSON.stringify({ filteredRows: 2, filteredSql: statements.length, evidenceSql: 1,
      responseBytes: Buffer.byteLength(JSON.stringify(filtered)) }));
  });

  it('skips enrichment on an empty final page', async () => {
    snapshot();
    expect(await listVendorOrders(vendorA, { limit: 2, offset: 999 })).toEqual([]);
    expect(evidenceStatements()).toHaveLength(0);
  });
});
