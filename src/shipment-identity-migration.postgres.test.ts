import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

const url = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!url)('I06-D2 populated identity migration on disposable PostgreSQL', () => {
  let db: PrismaClient;
  const suffix = `i06d2-migration-${process.pid}`;
  const vendorA = `${suffix}-a`;
  const vendorB = `${suffix}-b`;
  const orderId = `${suffix}-order`;
  const allocationId = `${suffix}-allocation`;
  const executionId = `${suffix}-execution`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I06D2_MIGRATION_TEST_DATABASE_ISOLATED !== '1' ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.pathname !== '/sporgym_i06d2_migration_validation' || target.search !== '?schema=public') {
      throw new Error('I06-D2 migration test requires its own disposable loopback database.');
    }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    await db.$connect();
    expect(await db.vendor.count()).toBe(0);
    expect(await db.vendorAllocation.count()).toBe(0);
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  it('preserves populated execution and references while replacing only the unique identity', async () => {
    const psqlUrl = new URL(url!);
    psqlUrl.search = '';
    const runSql = (sql: string) => execFileSync('psql', ['--dbname', psqlUrl.toString(), '--no-psqlrc', '--set', 'ON_ERROR_STOP=1'],
      { input: sql, encoding: 'utf8' });
    runSql('DROP INDEX "ShipmentExecution_allocationId_vendorId_provider_key";\n' +
      'CREATE UNIQUE INDEX "ShipmentExecution_allocationId_provider_key" ON "ShipmentExecution"("allocationId", "provider");');
    await db.vendor.createMany({ data: [{ id: vendorA, name: 'Synthetic A' }, { id: vendorB, name: 'Synthetic B' }] });
    await db.shopifyOrder.create({ data: {
      id: orderId, sourceShopifyOrderId: `gid://shopify/Order/${suffix}`, sourceShopifyOrderNumber: suffix,
    } });
    await db.vendorAllocation.create({ data: {
      id: allocationId, sourceShopifyOrderId: orderId, sourceShopifyOrderNumber: suffix,
      originalVendorId: vendorA, assignedVendorId: vendorA, outboundMethodSnapshot: 'KARGONOMI',
    } });
    await db.shipmentExecution.create({ data: {
      id: executionId, allocationId, vendorId: vendorA, provider: 'KARGONOMI',
      shipmentStatus: 'DELIVERED', providerShipmentId: 'synthetic-provider-reference',
      trackingNumber: 'SYNTHETIC-TRACKING', labelUrl: 'https://example.test/historical-label',
      requestSnapshot: {}, responseSnapshot: { historical: true },
    } });
    await db.shipmentShippingCost.create({ data: {
      id: `${suffix}-cost`, vendorId: vendorA, allocationId, sourceShopifyOrderId: orderId,
      providerName: 'Kargonomi', providerReference: 'synthetic-provider-reference', shippingCost: '12.34',
    } });
    await db.allocationDeliveredObservation.create({ data: {
      vendorAllocationId: allocationId, outboundMethod: 'KARGONOMI', sourceReference: 'synthetic-provider-reference',
      shipmentExecutionId: executionId,
    } });
    const original = await db.shipmentExecution.findUniqueOrThrow({ where: { id: executionId } });
    const sql = readFileSync(resolve(process.cwd(), 'backend/prisma/migrations/20261130180000_vendor_scoped_shipment_execution_identity/migration.sql'), 'utf8');
    runSql(sql);
    expect(await db.shipmentExecution.findUniqueOrThrow({ where: { id: executionId } })).toMatchObject(original);
    expect(await db.shipmentShippingCost.findUniqueOrThrow({ where: { id: `${suffix}-cost` } })).toMatchObject({
      allocationId, vendorId: vendorA, providerReference: 'synthetic-provider-reference',
    });
    expect((await db.allocationDeliveredObservation.findUniqueOrThrow({ where: { vendorAllocationId: allocationId } })).shipmentExecutionId).toBe(executionId);
    const indexes = await db.$queryRaw<Array<{ indexname: string }>>`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ShipmentExecution'`;
    expect(indexes.map((item) => item.indexname)).toContain('ShipmentExecution_allocationId_vendorId_provider_key');
    expect(indexes.map((item) => item.indexname)).not.toContain('ShipmentExecution_allocationId_provider_key');
    await db.shipmentExecution.create({ data: {
      id: `${executionId}-b`, allocationId, vendorId: vendorB, provider: 'KARGONOMI', requestSnapshot: {},
    } });
    await expect(db.shipmentExecution.create({ data: {
      id: `${executionId}-duplicate`, allocationId, vendorId: vendorB, provider: 'KARGONOMI', requestSnapshot: {},
    } })).rejects.toMatchObject({ code: 'P2002' });
    expect(await db.shipmentExecution.count({ where: { allocationId } })).toBe(2);
  });
});
