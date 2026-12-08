import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('I06-D2 safe replacement execution on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let rejectAllocation: typeof import('../backend/src/modules/orders/orders.service.js')['rejectVendorOrderAllocation'];
  let transferEconomics: typeof import('../backend/src/modules/finance/economic-transfer.service.js')['transferAllocationEconomics'];
  let getDetail: typeof import('../backend/src/modules/orders/orders.service.js')['getVendorOrderByIdForUser'];
  let createExecution: typeof import('../backend/src/modules/shipping/shipping-execution.service.js')['createShipmentExecution'];
  let KargonomiAdapter: typeof import('../backend/src/modules/shipping/kargonomi-provider.adapter.js')['KargonomiAdapter'];
  const suffix = `i06d2-${process.pid}-${Date.now()}`;
  const vendorA = `${suffix}-a`;
  const vendorB = `${suffix}-b`;
  const orderId = `${suffix}-order`;
  const allocationId = `${suffix}-allocation`;

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    if (process.env.I06D2_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname !== '/sporgym_i06d2_validation' || target.search !== '?schema=public') {
      throw new Error('I06-D2 requires its task-owned disposable loopback database.');
    }
    process.env.DATABASE_URL = databaseUrl;
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await db.$connect();
    expect(await db.vendor.count()).toBe(0);
    expect(await db.vendorAllocation.count()).toBe(0);
    ({ rejectVendorOrderAllocation: rejectAllocation, getVendorOrderByIdForUser: getDetail } =
      await import('../backend/src/modules/orders/orders.service.js'));
    ({ transferAllocationEconomics: transferEconomics } =
      await import('../backend/src/modules/finance/economic-transfer.service.js'));
    ({ createShipmentExecution: createExecution } =
      await import('../backend/src/modules/shipping/shipping-execution.service.js'));

    await db.vendor.createMany({ data: [
      { id: vendorA, name: 'Synthetic Vendor A' },
      { id: vendorB, name: 'Synthetic Vendor B' },
    ] });
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${suffix}`,
      sourceShopifyOrderNumber: `#${suffix}`, customerName: '   ',
      customerEmail: 'synthetic@example.test',
      customerPhone: '+905551112233', shippingAddress: 'Synthetic address',
      shippingCity: 'Istanbul', shippingDistrict: 'Kadikoy', shippingCountry: 'TR',
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorA, assignedVendorId: vendorA,
    } });
    await db.financeLedgerEntry.create({ data: {
      id: `${suffix}-sale`, vendorAllocationId: allocationId, vendorId: vendorA,
      entryType: 'sale', amount: '100.00',
    } });
    await db.vendorShippingConfig.createMany({ data: [vendorA, vendorB].map(vendorId => ({
      vendorId, preferredProvider: 'KARGONOMI', shippingEnabled: true,
      defaultWarehouseId: '112668', providerMetadata: { kargonomiBuyerStateId: '34', kargonomiBuyerCityId: '828' },
    })) });
    ({ KargonomiAdapter } = await import('../backend/src/modules/shipping/kargonomi-provider.adapter.js'));
  });

  afterAll(async () => {
    if (!db) return;
    await db.shopifyOrder.deleteMany({ where: { id: orderId } });
    await db.vendor.deleteMany({ where: { id: { in: [vendorA, vendorB] } } });
    await db.$disconnect();
  });

  it('preserves A history through economic transfer and creates independent B execution after verified pre-call failure', async () => {
    const providerRequest = vi.fn();
    const env = { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
      SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never;
    const failed = await createExecution({ allocationId, provider: 'kargonomi' }, {
      env, vendorId: vendorA, adapter: new KargonomiAdapter(env, { createShipmentDraft: providerRequest } as never),
    });
    expect(failed.shipmentStatus).toBe('failed');
    expect(providerRequest).not.toHaveBeenCalled();
    const aBefore = await db.shipmentExecution.findUniqueOrThrow({ where: { id: failed.id } });
    expect(aBefore.responseSnapshot).toMatchObject({ providerApiCallAttempted: false,
      providerCallClaimKind: 'create', lastProviderStage: 'destination_resolution' });
    await rejectAllocation(vendorA, allocationId, {
      reason: 'VENDOR_CANCELLED', note: 'Synthetic transfer identity test',
    });
    const transfer = await transferEconomics({
      vendorAllocationId: allocationId, toVendorId: vendorB,
      reason: 'Synthetic transfer identity test', confirmTransfer: true,
    });
    expect(transfer.status).toBe('COMPLETED');
    expect(await db.shipmentExecution.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({
      id: failed.id, allocationId, vendorId: vendorA, shipmentStatus: 'FAILED',
    });

    const standard = await getDetail(vendorB, allocationId);
    const admin = await getDetail(vendorB, allocationId, { includeShipmentProviderResponseSummary: true });
    expect(standard?.shipmentExecution).toBeNull();
    expect(admin?.shipmentExecution).toBeNull();

    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn(async () => ({
      providerShipmentId: null, trackingNumber: null, trackingUrl: null, labelUrl: null,
      shipmentStatus: 'pending', shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: { dryRun: true },
    })) };
    const created = await createExecution({ allocationId, provider: 'kargonomi', customerOverrides: { name: 'Synthetic Buyer' } }, {
      env, vendorId: vendorB, adapter: adapter as never,
    });
    expect(created.id).not.toBe(failed.id);
    const reused = await createExecution({ allocationId, provider: 'kargonomi', customerOverrides: { name: 'Synthetic Buyer' } }, {
      env, vendorId: vendorB, adapter: adapter as never,
    });
    expect(reused.id).toBe(created.id);
    expect(adapter.createShipment).toHaveBeenCalledTimes(1);
    expect(await db.shipmentExecution.count({ where: { allocationId } })).toBe(2);
    expect(await db.shipmentExecution.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject(aBefore);
    expect((await getDetail(vendorB, allocationId))?.shipmentExecution?.id).toBe(created.id);
  });

  it('keeps concurrent same-Vendor creation on one execution identity', async () => {
    const concurrentId = `${suffix}-concurrent`;
    await db.vendorAllocation.create({ data: {
      id: concurrentId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorB, assignedVendorId: vendorB,
    } });
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn(async () => ({
      providerShipmentId: null, trackingNumber: null, trackingUrl: null, labelUrl: null,
      shipmentStatus: 'pending', shippingCost: null, shippingVat: null, currency: 'TRY',
      responseSnapshot: { dryRun: true },
    })) };
    const options = { env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true,
      SHIPPING_SANDBOX_MODE: false, SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never };

    const [first, second] = await Promise.all([
      createExecution({ allocationId: concurrentId, provider: 'kargonomi' }, options),
      createExecution({ allocationId: concurrentId, provider: 'kargonomi' }, options),
    ]);

    expect(first.id).toBe(second.id);
    expect(first.vendorId).toBe(vendorB);
    expect(await db.shipmentExecution.count({ where: { allocationId: concurrentId, vendorId: vendorB } })).toBe(1);
    expect(adapter.createShipment).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['failed without adapter evidence', 'FAILED', { providerApiCallAttempted: null }],
    ['interrupted provider call', 'FAILED', { providerApiCallAttempted: true }],
    ['pending uncertain claim', 'PENDING', { providerCallClaimKind: 'create' }],
    ['snapshot-only draft', 'FAILED', { shipmentId: 'synthetic-draft' }],
    ['existing provider shipment ID', 'FAILED', {}],
    ['earlier retry', 'FAILED', { retryEndpointUsed: '/shipments/:id/retry' }],
    ['conflicting draft-call marker', 'FAILED', { createShipmentDraftCalled: true }],
  ] as const)('rejects %s without a new provider call', async (label, shipmentStatus, extra) => {
    const id = `${suffix}-${label.replace(/[^a-z]+/g, '-')}`;
    await db.vendorAllocation.create({ data: {
      id, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorA, assignedVendorId: vendorB,
    } });
    await db.allocationAssignmentHistory.create({ data: {
      vendorAllocationId: id, action: 'economic_transfer_completed', fromVendorId: vendorA, toVendorId: vendorB,
    } });
    await db.shipmentExecution.create({ data: {
      id: `${id}-historical`, allocationId: id, vendorId: vendorA, provider: 'KARGONOMI',
      shipmentStatus,
      ...(label === 'existing provider shipment ID' ? { providerShipmentId: 'synthetic-provider-id' } : {}),
      requestSnapshot: {}, responseSnapshot: {
        provider: 'kargonomi', flow: 'forward', providerCallClaimKind: 'create',
        providerApiCallAttempted: false, lastProviderStage: 'destination_resolution',
        createShipmentDraftCalled: false, createShipmentCalled: false, ...extra,
      },
    } });
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    await expect(createExecution({ allocationId: id, provider: 'kargonomi', customerOverrides: { name: 'Synthetic Buyer' } }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
    })).rejects.toThrow('Previous Vendor shipment execution requires external shipment absence verification.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(await db.shipmentExecution.count({ where: { allocationId: id } })).toBe(1);
  });

  it('keeps the frozen Vendor Integration new-creation prohibition', async () => {
    const id = `${suffix}-frozen`;
    await db.vendorAllocation.create({ data: {
      id, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorB, assignedVendorId: vendorB,
      outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO',
    } });
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    await expect(createExecution({ allocationId: id, provider: 'kargonomi', customerOverrides: { name: 'Synthetic Buyer' } }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
    })).rejects.toThrow('Vendor Integration');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(await db.shipmentExecution.count({ where: { allocationId: id } })).toBe(0);
  });

  it('requires a persisted completed economic transfer even with a safe first-attempt snapshot', async () => {
    const id = `${suffix}-no-transfer`;
    await db.vendorAllocation.create({ data: {
      id, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorA, assignedVendorId: vendorB,
    } });
    await db.shipmentExecution.create({ data: {
      id: `${id}-historical`, allocationId: id, vendorId: vendorA, provider: 'KARGONOMI',
      shipmentStatus: 'FAILED', requestSnapshot: {}, responseSnapshot: {
        provider: 'kargonomi', flow: 'forward', providerCallClaimKind: 'create',
        providerApiCallAttempted: false, lastProviderStage: 'destination_resolution',
        createShipmentDraftCalled: false, createShipmentCalled: false,
      },
    } });
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    await expect(createExecution({ allocationId: id, provider: 'kargonomi', customerOverrides: { name: 'Synthetic Buyer' } }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
    })).rejects.toThrow('Previous Vendor shipment execution requires external shipment absence verification.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('I07 blocks a frozen Kargonomi tracking pair before preview and creates no execution', async () => {
    const id = `${suffix}-tracking-pair`;
    await db.vendorAllocation.create({ data: {
      id, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorB, assignedVendorId: vendorB, outboundMethodSnapshot: 'KARGONOMI',
      carrier: 'Kargonomi', trackingNumber: 'SYNTHETIC-TRACK',
    } });
    const env = { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true,
      SHIPPING_SANDBOX_MODE: false, DATABASE_URL: databaseUrl } as never;
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    await expect(createExecution({ allocationId: id, provider: 'kargonomi' }, {
      env, vendorId: vendorB, adapter: adapter as never,
    })).rejects.toThrow('carrier and tracking number');
    expect(await db.shipmentExecution.count({ where: { allocationId: id } })).toBe(0);
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('I07 rejects a tracking pair committed after the first read but before the durable claim', async () => {
    const id = `${suffix}-tracking-race`;
    await db.vendorAllocation.create({ data: {
      id, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: `#${suffix}`,
      originalVendorId: vendorB, assignedVendorId: vendorB, outboundMethodSnapshot: 'KARGONOMI',
    } });
    let beginLookup!: () => void;
    let releaseLookup!: () => void;
    const lookupStarted = new Promise<void>((resolve) => { beginLookup = resolve; });
    const lookupReleased = new Promise<void>((resolve) => { releaseLookup = resolve; });
    const kargonomiDestinationClient = {
      listStates: vi.fn(async () => {
        beginLookup();
        await lookupReleased;
        return { ok: true, status: 200, contentType: 'application/json',
          body: { data: [{ id: 34, name: 'Istanbul' }] } };
      }),
      listCities: vi.fn(async () => ({ ok: true, status: 200, contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kadikoy' }] } })),
    };
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    const operation = createExecution({ allocationId: id, provider: 'kargonomi' }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
      kargonomiDestinationClient: kargonomiDestinationClient as never,
    });
    await lookupStarted;
    await db.vendorAllocation.update({ where: { id }, data: {
      carrier: 'Kargonomi', trackingNumber: 'SYNTHETIC-LATE-TRACK',
    } });
    releaseLookup();
    await expect(operation).rejects.toThrow('carrier and tracking number');
    expect(await db.shipmentExecution.count({ where: { allocationId: id } })).toBe(0);
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });
});
