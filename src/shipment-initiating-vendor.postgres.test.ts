import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), 5_000)),
  ]);
}

describeWithPostgres('initiating Vendor shipment claim on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let createShipmentExecution: typeof import('../backend/src/modules/shipping/shipping-execution.service.js')['createShipmentExecution'];
  let acquireShopifyOrderTransactionLock: typeof import('../backend/src/modules/shopify/orders-create-ownership.service.js')['acquireShopifyOrderTransactionLock'];
  const suffix = `i06b-${process.pid}-${Date.now()}`;
  const vendorA = `${suffix}-a`;
  const vendorB = `${suffix}-b`;
  const orderId = `${suffix}-order`;
  const sourceOrderId = `gid://shopify/Order/${suffix}`;
  const allocationId = `${suffix}-allocation`;
  const lineId = `${suffix}-line`;
  const env = {
    NODE_ENV: 'test', SHIPPING_EXECUTION_ENABLED: true, SHIPPING_SANDBOX_MODE: false,
    SHIPPING_PROVIDER: 'kargonomi', DATABASE_URL: testDatabaseUrl,
  };

  beforeAll(async () => {
    const target = new URL(testDatabaseUrl!);
    if (process.env.I06B_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname.slice(1) !== 'sporgym_i06b_validation') {
      throw new Error('I06B requires its disposable loopback database.');
    }
    process.env.DATABASE_URL = testDatabaseUrl;
    ({ createShipmentExecution } = await import('../backend/src/modules/shipping/shipping-execution.service.js'));
    ({ acquireShopifyOrderTransactionLock } = await import('../backend/src/modules/shopify/orders-create-ownership.service.js'));
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl }) });
    await db.$connect();
    await db.vendor.createMany({ data: [
      { id: vendorA, name: 'Synthetic Vendor A' },
      { id: vendorB, name: 'Synthetic Vendor B' },
    ] });
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: sourceOrderId, sourceShopifyOrderNumber: '#I06B',
      customerName: 'Synthetic Customer', customerEmail: 'synthetic@example.test', customerPhone: '+905551112233',
      shippingAddress: 'Synthetic address', shippingCity: 'Istanbul',
      shippingDistrict: 'Kadikoy', shippingCountry: 'TR',
      lineItems: { create: { id: lineId, sourceLineItemId: `gid://shopify/LineItem/${suffix}`, quantity: 1 } },
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: '#I06B',
      originalVendorId: vendorA, assignedVendorId: vendorA,
      lineItems: { create: { shopifyLineItemId: lineId, quantity: 1, lineAmount: 100 } },
    } });
    await db.vendorShippingConfig.create({ data: {
      vendorId: vendorA, preferredProvider: 'KARGONOMI', shippingEnabled: true,
      defaultWarehouseId: 'synthetic-warehouse',
      providerMetadata: { kargonomiBuyerStateId: '34', kargonomiBuyerCityId: '828' },
    } });
  });

  afterAll(async () => {
    if (!db) return;
    await db.shopifyOrder.deleteMany({ where: { id: orderId } });
    await db.vendor.deleteMany({ where: { id: { in: [vendorA, vendorB] } } });
    await db.$disconnect();
  });

  it('rejects an old request after ownership changes while its locked claim is waiting', async () => {
    const lookupStarted = deferred<void>();
    const releaseLookup = deferred<void>();
    const lockHeld = deferred<number>();
    const releaseLock = deferred<void>();
    const adapter = { provider: 'KARGONOMI', createShipment: vi.fn() };
    const destinationClient = {
      listStates: vi.fn(async () => {
        lookupStarted.resolve();
        await releaseLookup.promise;
        return { ok: true, status: 200, contentType: 'application/json',
          body: { data: [{ id: 34, name: 'Istanbul' }] } };
      }),
      listCities: vi.fn(async () => ({ ok: true, status: 200, contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kadikoy' }] } })),
    };
    const create = createShipmentExecution({ allocationId }, {
      env: env as never, vendorId: vendorA, adapter: adapter as never,
      kargonomiDestinationClient: destinationClient as never,
    });
    void create.catch(() => undefined);
    let transfer: Promise<void> | undefined;
    try {
      await withTimeout(lookupStarted.promise, 'destination lookup');
      transfer = db.$transaction(async (tx) => {
        const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid()::integer AS "pid"`;
        await acquireShopifyOrderTransactionLock(tx, sourceOrderId);
        lockHeld.resolve(pid);
        await releaseLock.promise;
        await tx.vendorAllocation.update({ where: { id: allocationId }, data: {
          assignedVendorId: vendorB, allocationStatus: 'ACTIVE',
        } });
      });
      const blockerPid = await withTimeout(lockHeld.promise, 'transfer lock');
      releaseLookup.resolve();
      const deadline = Date.now() + 5_000;
      let blocked = false;
      while (Date.now() < deadline) {
        const [{ count }] = await db.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*)::bigint AS "count" FROM pg_stat_activity
          WHERE ${blockerPid}::integer = ANY(pg_blocking_pids(pid))
        `;
        if (count > 0n) { blocked = true; break; }
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
      releaseLock.resolve();
      await withTimeout(transfer, 'ownership transfer');
      await expect(withTimeout(create, 'obsolete create')).rejects.toThrow(
        'Allocation is no longer available for shipment execution.',
      );
      expect(await db.shipmentExecution.count({ where: { allocationId } })).toBe(0);
      expect(await db.shipmentShippingCost.count({ where: { allocationId } })).toBe(0);
      expect(adapter.createShipment).not.toHaveBeenCalled();
    } finally {
      releaseLookup.resolve();
      releaseLock.resolve();
      await transfer?.catch(() => undefined);
      await create.catch(() => undefined);
    }
  });
});
