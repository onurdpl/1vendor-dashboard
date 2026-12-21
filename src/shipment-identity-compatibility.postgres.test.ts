import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('I06-D1 execution identity compatibility on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let rejectAllocation: typeof import('../backend/src/modules/orders/orders.service.js')['rejectVendorOrderAllocation'];
  let transferEconomics: typeof import('../backend/src/modules/finance/economic-transfer.service.js')['transferAllocationEconomics'];
  let getDetail: typeof import('../backend/src/modules/orders/orders.service.js')['getVendorOrderByIdForUser'];
  let createExecution: typeof import('../backend/src/modules/shipping/shipping-execution.service.js')['createShipmentExecution'];
  let getExecution: typeof import('../backend/src/modules/shipping/shipping-execution.service.js')['getShipmentExecutionById'];
  const suffix = `i06d1-${process.pid}-${Date.now()}`;
  const futureSchema = databaseUrl?.includes('future_validation') ?? false;
  const vendorA = `${suffix}-a`;
  const vendorB = `${suffix}-b`;
  const orderId = `${suffix}-order`;
  const allocationId = `${suffix}-allocation`;
  const executionId = `${suffix}-execution`;

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    if (process.env.I06D1_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        !['/sporgym_i06d1_strict_validation', '/sporgym_i06d1_future_validation'].includes(target.pathname) || target.search !== '?schema=public') {
      throw new Error('I06-D1 requires its task-owned disposable loopback database.');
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
    ({ createShipmentExecution: createExecution, getShipmentExecutionById: getExecution } =
      await import('../backend/src/modules/shipping/shipping-execution.service.js'));

    await db.vendor.createMany({ data: [
      { id: vendorA, name: 'Synthetic Vendor A' },
      { id: vendorB, name: 'Synthetic Vendor B' },
    ] });
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${suffix}`,
      sourceShopifyOrderNumber: `#${suffix}`, customerName: 'Synthetic Customer',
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
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId, vendorId: vendorA, provider: 'KARGONOMI',
      shipmentStatus: 'FAILED', requestSnapshot: {},
      responseSnapshot: { providerCallClaimedAt: '2026-06-01T10:00:00Z', providerCallClaimKind: 'create' },
    } });
    await db.vendorShippingConfig.create({ data: {
      vendorId: vendorB, preferredProvider: 'KARGONOMI', shippingEnabled: true,
      defaultWarehouseId: '112668', providerMetadata: { kargonomiBuyerStateId: '34', kargonomiBuyerCityId: '828' },
    } });
  });

  afterAll(async () => {
    if (!db) return;
    await db.shopifyOrder.deleteMany({ where: { id: orderId } });
    await db.vendor.deleteMany({ where: { id: { in: [vendorA, vendorB] } } });
    await db.$disconnect();
  });

  it('preserves A history through economic transfer and rejects B reuse without external absence proof', async () => {
    await rejectAllocation(vendorA, allocationId, {
      reason: 'VENDOR_CANCELLED', note: 'Synthetic transfer identity test',
    });
    const transfer = await transferEconomics({
      vendorAllocationId: allocationId, toVendorId: vendorB,
      reason: 'Synthetic transfer identity test', confirmTransfer: true,
    });
    expect(transfer.status).toBe('COMPLETED');
    expect(await db.shipmentExecution.findUniqueOrThrow({ where: { id: executionId } })).toMatchObject({
      id: executionId, allocationId, vendorId: vendorA, shipmentStatus: 'FAILED',
    });

    const standard = await getDetail(vendorB, allocationId);
    const admin = await getDetail(vendorB, allocationId, { includeShipmentProviderResponseSummary: true });
    expect(standard?.shipmentExecution).toBeNull();
    expect(admin?.shipmentExecution).toBeNull();

    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    await expect(createExecution({ allocationId, provider: 'kargonomi' }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
    })).rejects.toThrow('Previous Vendor shipment execution requires external shipment absence verification.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(await db.shipmentExecution.count({ where: { allocationId } })).toBe(1);
    expect((await db.shipmentExecution.findUniqueOrThrow({ where: { id: executionId } })).vendorId).toBe(vendorA);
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
    expect(first.id).toBe(`shipment-kargonomi-${concurrentId}`);
    expect(first.vendorId).toBe(vendorB);
    expect(await db.shipmentExecution.count({ where: { allocationId: concurrentId, vendorId: vendorB } })).toBe(1);
    expect(adapter.createShipment).toHaveBeenCalledTimes(1);
  });

  it('retains current physical uniqueness or selects the correct Vendor under future uniqueness', async () => {
    const replacementId = `${suffix}-replacement`;
    const replacement = {
      id: replacementId, allocationId, vendorId: vendorB, provider: 'KARGONOMI' as const,
      shipmentStatus: 'CREATED' as const, requestSnapshot: {}, labelUrl: 'https://example.test/replacement-label',
    };
    if (!futureSchema) {
      await expect(db.shipmentExecution.create({ data: replacement })).rejects.toMatchObject({ code: 'P2002' });
      expect(await db.shipmentExecution.count({ where: { allocationId, provider: 'KARGONOMI' } })).toBe(1);
      return;
    }

    await db.shipmentExecution.create({ data: replacement });
    expect(await db.shipmentExecution.count({ where: { allocationId, provider: 'KARGONOMI' } })).toBe(2);
    expect((await getExecution(executionId, vendorA))?.id).toBe(executionId);
    expect((await getExecution(replacementId, vendorB))?.id).toBe(replacementId);
    expect(await getExecution(executionId, vendorB)).toBeNull();

    const vendorDetail = await getDetail(vendorB, allocationId);
    const adminDetail = await getDetail(vendorB, allocationId, { includeShipmentProviderResponseSummary: true });
    expect(vendorDetail?.shipmentExecution?.id).toBe(replacementId);
    expect(adminDetail?.shipmentExecution?.id).toBe(replacementId);

    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    const reused = await createExecution({ allocationId, provider: 'kargonomi' }, {
      env: { NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
        SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: databaseUrl } as never,
      vendorId: vendorB, adapter: adapter as never,
    });
    expect(reused.id).toBe(replacementId);
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(await db.shipmentExecution.count({ where: { allocationId } })).toBe(2);
    expect((await db.shipmentExecution.findUniqueOrThrow({ where: { id: executionId } })).vendorId).toBe(vendorA);
  });
});
