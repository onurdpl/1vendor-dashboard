import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';

const url = process.env.I04F_TEST_DATABASE_URL;

describe.skipIf(!url)('I04F Return operation control persistence on disposable PostgreSQL', () => {
  let db: PrismaClient;
  const gid = (n: number) => `gid://shopify/Return/${n}`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I04F_TEST_DATABASE_ISOLATED !== '1' || process.env.GITHUB_ACTIONS === 'true' ||
        target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' ||
        target.pathname !== '/sporgym_i04f_test' || target.search !== '?schema=public' ||
        !['55416', '5432'].includes(target.port) || target.username !== 'onur' || target.password) {
      throw new Error('I04F refuses an unverified or nonlocal test database');
    }
    const { PrismaClient } = await import('../backend/node_modules/@prisma/client/index.js');
    db = new PrismaClient({ datasources: { db: { url } } });
    const [identity] = await db.$queryRaw<Array<{ name: string; version: string; address: string; port: number; owner: string; comment: string | null }>>`
      SELECT current_database() AS name, current_setting('server_version_num') AS version,
        host(inet_server_addr()) AS address, inet_server_port() AS port,
        pg_get_userbyid(d.datdba) AS owner, shobj_description(d.oid, 'pg_database') AS comment
      FROM pg_database d WHERE d.datname = current_database()`;
    expect(identity).toMatchObject({ name: 'sporgym_i04f_test', address: '127.0.0.1', port: Number(target.port), owner: 'onur', comment: 'sporgym-i04f-disposable' });
    expect([16, 18]).toContain(Math.floor(Number(identity.version) / 10000));
    expect(await db.returnRecord.count()).toBe(0);
    await db.vendor.create({ data: { id: 'i04f-vendor', name: 'Synthetic I04F Vendor' } });
    await db.user.create({ data: { id: 'i04f-actor', email: 'i04f@example.invalid', name: 'Synthetic Actor', role: 'ADMIN', passwordHash: 'synthetic' } });
    await db.shopifyOrder.create({ data: { id: 'i04f-order', sourceShopifyOrderId: 'i04f-external-order', sourceShopifyOrderNumber: '#I04F' } });
    await db.vendorAllocation.create({ data: { id: 'i04f-allocation', sourceShopifyOrderId: 'i04f-order', sourceShopifyOrderNumber: '#I04F', originalVendorId: 'i04f-vendor', assignedVendorId: 'i04f-vendor' } });
    for (const [id, sourceShopifyReturnGid] of [['i04f-return-a', gid(1)], ['i04f-return-b', gid(1)], ['i04f-return-c', gid(2)]] as const) {
      await db.returnRecord.create({ data: { id, vendorAllocationId: 'i04f-allocation', sourceShopifyOrderId: 'i04f-external-order', sourceShopifyOrderNumber: '#I04F', sourceShopifyReturnId: id, sourceShopifyReturnGid, sourceShopifyLineItemId: 'i04f-line', status: 'requested' } });
    }
  });
  afterAll(async () => { await db?.$disconnect(); });

  it('scopes one normalized canonical Return control by shop and permits independent Returns', async () => {
    const first = await db.shopifyReturnOperationControl.create({ data: { id: 'i04f-control-a', shopDomain: 'shop-a.myshopify.com', sourceShopifyReturnGid: gid(1) } });
    await expect(db.shopifyReturnOperationControl.create({ data: { shopDomain: first.shopDomain, sourceShopifyReturnGid: gid(1) } })).rejects.toThrow();
    await expect(db.shopifyReturnOperationControl.create({ data: { shopDomain: ' SHOP-A.myshopify.com ', sourceShopifyReturnGid: gid(1) } })).rejects.toThrow();
    await expect(db.shopifyReturnOperationControl.create({ data: { shopDomain: first.shopDomain, sourceShopifyReturnGid: 'bad-id' } })).rejects.toThrow();
    await db.shopifyReturnOperationControl.create({ data: { id: 'i04f-control-b', shopDomain: first.shopDomain, sourceShopifyReturnGid: gid(2) } });
    await db.shopifyReturnOperationControl.create({ data: { shopDomain: 'shop-b.myshopify.com', sourceShopifyReturnGid: gid(1) } });
    expect(await db.shopifyReturnOperationControl.count()).toBe(3);
    await expect(db.shopifyReturnOperationControl.update({ where: { id: first.id }, data: { shopDomain: 'changed.myshopify.com' } })).rejects.toThrow();
  });

  it('retains attempt generations and distinguishes request outcome from canonical observation', async () => {
    const prepared = await db.shopifyReturnCancellationAttempt.create({ data: { id: 'i04f-attempt-a', operationControlId: 'i04f-control-a', generation: 1, state: 'PREPARED' } });
    expect(prepared.requestOutcome).toBe('NOT_SUBMITTED');
    await expect(db.shopifyReturnCancellationAttempt.create({ data: { operationControlId: prepared.operationControlId, generation: 2, state: 'SUBMITTING' } })).rejects.toThrow();
    const submitted = await db.shopifyReturnCancellationAttempt.update({ where: { id: prepared.id }, data: { state: 'SUBMITTING', submittingAt: new Date('2026-12-01T10:00:00Z') } });
    expect(submitted.submittingAt).not.toBeNull();
    const uncertain = await db.shopifyReturnCancellationAttempt.update({ where: { id: submitted.id }, data: { state: 'RECONCILIATION_REQUIRED', requestOutcome: 'UNKNOWN', lastObservedShopifyStatus: 'OPEN', lastObservedAt: new Date('2026-12-01T10:01:00Z') } });
    expect(uncertain.requestOutcome).toBe('UNKNOWN');
    await expect(db.shopifyReturnCancellationAttempt.create({ data: { operationControlId: prepared.operationControlId, generation: 2, state: 'PREPARED' } })).rejects.toThrow();
    await db.shopifyReturnCancellationAttempt.update({ where: { id: uncertain.id }, data: { state: 'CONFIRMED_CANCELLED', lastObservedShopifyStatus: 'CANCELED', resolvedAt: new Date('2026-12-01T10:02:00Z') } });
    const next = await db.shopifyReturnCancellationAttempt.create({ data: { operationControlId: prepared.operationControlId, generation: 2, state: 'CONFIRMED_NOT_CANCELLED', requestOutcome: 'RESPONSE_REJECTED' } });
    expect(next.id).not.toBe(prepared.id);
    expect(await db.shopifyReturnCancellationAttempt.count({ where: { operationControlId: prepared.operationControlId } })).toBe(2);
    await expect(db.shopifyReturnCancellationAttempt.delete({ where: { id: prepared.id } })).rejects.toThrow();
  });

  it('records physical arrival for multiple local records without operational receipt, decision, or refund', async () => {
    const before = await db.returnRecord.findUniqueOrThrow({ where: { id: 'i04f-return-a' } });
    const arrivedAt = new Date('2026-12-02T09:00:00Z');
    for (const returnRecordId of ['i04f-return-a', 'i04f-return-b']) {
      await db.returnPhysicalArrivalEvidence.create({ data: { returnRecordId, operationControlId: 'i04f-control-a', sourceShopifyReturnGid: gid(1), cancellationAttemptId: 'i04f-attempt-a', recordedByUserId: 'i04f-actor', arrivedAt } });
    }
    expect(await db.returnPhysicalArrivalEvidence.count({ where: { operationControlId: 'i04f-control-a' } })).toBe(2);
    expect(await db.returnRecord.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await db.returnDecisionSubmission.count()).toBe(0);
    expect(await db.refundRecord.count()).toBe(0);
    expect(await db.operationalJob.count()).toBe(0);
  });

  it('rejects cross-Return, cross-attempt, and unknown actor associations and preserves arrival history', async () => {
    const data = { returnRecordId: 'i04f-return-c', operationControlId: 'i04f-control-a', sourceShopifyReturnGid: gid(1), recordedByUserId: 'i04f-actor', arrivedAt: new Date() };
    await expect(db.returnPhysicalArrivalEvidence.create({ data })).rejects.toThrow();
    const otherAttempt = await db.shopifyReturnCancellationAttempt.create({ data: { operationControlId: 'i04f-control-b', generation: 1, state: 'PREPARED' } });
    await expect(db.returnPhysicalArrivalEvidence.create({ data: { ...data, returnRecordId: 'i04f-return-a', cancellationAttemptId: otherAttempt.id } })).rejects.toThrow();
    await expect(db.returnPhysicalArrivalEvidence.create({ data: { ...data, returnRecordId: 'i04f-return-a', cancellationAttemptId: 'missing-attempt' } })).rejects.toThrow();
    await expect(db.returnPhysicalArrivalEvidence.create({ data: { ...data, returnRecordId: 'i04f-return-a', recordedByUserId: 'missing-user' } })).rejects.toThrow();
    const existing = await db.returnPhysicalArrivalEvidence.findFirstOrThrow({ where: { returnRecordId: 'i04f-return-a' } });
    await expect(db.returnPhysicalArrivalEvidence.update({ where: { id: existing.id }, data: { arrivedAt: new Date() } })).rejects.toThrow();
    await expect(db.returnPhysicalArrivalEvidence.delete({ where: { id: existing.id } })).rejects.toThrow();
  });
});
