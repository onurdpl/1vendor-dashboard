import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../backend/node_modules/@prisma/client/index.js';

const url = process.env.I04B_TEST_DATABASE_URL;
const databaseName = 'sporgym_i04b_test';

describe.skipIf(!url)('I04B Return item and decision persistence on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let nextId = 0;
  const id = (name: string) => `i04b-${name}-${++nextId}`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I04B_TEST_DATABASE_ISOLATED !== '1' || process.env.GITHUB_ACTIONS === 'true' ||
        target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' ||
        target.pathname !== `/${databaseName}` || target.search !== '?schema=public' || target.hash ||
        !['55416', '5432'].includes(target.port) || target.username !== 'onur' || target.password) {
      throw new Error('I04B refuses an unverified or nonlocal test database');
    }
    const { PrismaClient } = await import('../backend/node_modules/@prisma/client/index.js');
    db = new PrismaClient({ datasources: { db: { url } } });
    const [identity] = await db.$queryRaw<Array<{ name: string; version: string; address: string; port: number; owner: string; comment: string | null }>>`
      SELECT current_database() AS name, current_setting('server_version_num') AS version,
        host(inet_server_addr()) AS address, inet_server_port() AS port,
        pg_get_userbyid(d.datdba) AS owner, shobj_description(d.oid, 'pg_database') AS comment
      FROM pg_database d WHERE d.datname = current_database()`;
    expect(identity).toMatchObject({ name: databaseName, address: '127.0.0.1', port: Number(target.port), owner: 'onur', comment: 'sporgym-i04b-disposable' });
    expect([16, 18]).toContain(Math.floor(Number(identity.version) / 10000));
    expect(await db.returnRecord.count()).toBe(0);
    await db.vendor.create({ data: { id: 'i04b-vendor', name: 'Synthetic I04B Vendor' } });
    await db.user.create({ data: { id: 'i04b-vendor-user', email: 'i04b-vendor@example.invalid', name: 'Synthetic Vendor', role: 'VENDOR', passwordHash: 'synthetic' } });
    await db.user.create({ data: { id: 'i04b-admin-user', email: 'i04b-admin@example.invalid', name: 'Synthetic Admin', role: 'ADMIN', passwordHash: 'synthetic' } });
    await db.shopifyOrder.create({ data: { id: 'i04b-order', sourceShopifyOrderId: 'i04b-external-order', sourceShopifyOrderNumber: '#I04B' } });
    await db.vendorAllocation.create({ data: { id: 'i04b-allocation', sourceShopifyOrderId: 'i04b-order', sourceShopifyOrderNumber: '#I04B', originalVendorId: 'i04b-vendor', assignedVendorId: 'i04b-vendor' } });
    for (const n of [1, 2, 3]) {
      await db.returnRecord.create({ data: { id: `i04b-return-${n}`, vendorAllocationId: 'i04b-allocation', sourceShopifyOrderId: 'i04b-external-order', sourceShopifyOrderNumber: '#I04B', sourceShopifyReturnId: `i04b-shopify-return-${n}`, sourceShopifyLineItemId: 'i04b-original-line', status: 'requested', ...(n === 3 ? { vendorDecision: 'approved', vendorDecisionReason: 'Historical shared value' } : {}) } });
    }
  });

  afterAll(async () => { await db?.$disconnect(); });

  const item = (returnRecordId = 'i04b-return-1', quantity = 3, sourceShopifyLineItemId = 'i04b-original-line') =>
    db.returnItemEvidence.create({ data: { id: id('item'), returnRecordId, sourceShopifyReturnLineItemGid: `gid://shopify/ReturnLineItem/${id('gid')}`, sourceShopifyLineItemId, requestedQuantity: quantity } });
  const submission = (returnRecordId = 'i04b-return-1', role: 'VENDOR' | 'ADMIN' = 'VENDOR') =>
    db.returnDecisionSubmission.create({ data: { id: id('submission'), returnRecordId, submissionKey: id('key'), actorUserId: role === 'VENDOR' ? 'i04b-vendor-user' : 'i04b-admin-user', actorRole: role, actorVendorId: role === 'VENDOR' ? 'i04b-vendor' : null } });
  const line = (returnRecordId: string, submissionId: string, returnItemEvidenceId: string, quantity: number, decision: 'ACCEPTED' | 'REJECTED', reason?: string, vendorRejectionDecisionLineId?: string) =>
    db.returnDecisionLine.create({ data: { id: id('line'), returnRecordId, submissionId, returnItemEvidenceId, quantity, decision, reason, vendorRejectionDecisionLineId } });

  it('stores one exact item under the existing ReturnRecord identity', async () => {
    const value = await item();
    expect(value.sourceShopifyReturnLineItemGid).toContain('gid://shopify/ReturnLineItem/');
    expect((await db.returnRecord.findUniqueOrThrow({ where: { id: value.returnRecordId }, include: { itemEvidence: true } })).itemEvidence).toContainEqual(value);
  });

  it('stores multiple distinct Shopify items under one existing ReturnRecord', async () => {
    const first = await item(); const second = await item();
    expect(first.returnRecordId).toBe(second.returnRecordId);
    expect(first.sourceShopifyReturnLineItemGid).not.toBe(second.sourceShopifyReturnLineItemGid);
  });

  it('keeps separate Returns for the same original order line', async () => {
    const first = await item('i04b-return-1'); const second = await item('i04b-return-2');
    expect(first.sourceShopifyLineItemId).toBe(second.sourceShopifyLineItemId);
    expect(first.returnRecordId).not.toBe(second.returnRecordId);
  });

  it('stores acceptance of requested quantity 3 without creating refund work', async () => {
    const value = await item(); const decision = await submission();
    const accepted = await line(value.returnRecordId, decision.id, value.id, 3, 'ACCEPTED');
    expect(accepted.quantity).toBe(value.requestedQuantity);
    expect(await db.refundRecord.count()).toBe(0);
    expect(await db.operationalJob.count()).toBe(0);
  });

  it('stores acceptance 2 and rejection 1 as separate lines for the same item', async () => {
    const value = await item(); const decision = await submission();
    const accepted = await line(value.returnRecordId, decision.id, value.id, 2, 'ACCEPTED');
    const rejected = await line(value.returnRecordId, decision.id, value.id, 1, 'REJECTED', 'Synthetic reason');
    expect(accepted.quantity + rejected.quantity).toBe(value.requestedQuantity);
    expect(rejected.reason).toBe('Synthetic reason');
  });

  it.each(['ACCEPTED', 'REJECTED'] as const)('records Admin %s of a rejected quantity without changing the Vendor line', async (outcome) => {
    const value = await item(); const vendor = await submission();
    const rejected = await line(value.returnRecordId, vendor.id, value.id, 3, 'REJECTED', 'Original Vendor reason');
    const admin = await submission(value.returnRecordId, 'ADMIN');
    const reviewed = await line(value.returnRecordId, admin.id, value.id, 3, outcome, undefined, rejected.id);
    expect(reviewed.vendorRejectionDecisionLineId).toBe(rejected.id);
    expect(await db.returnDecisionLine.findUniqueOrThrow({ where: { id: rejected.id } })).toEqual(rejected);
  });

  it('rejects update and delete of confirmed submission and original decision evidence', async () => {
    const value = await item(); const vendor = await submission();
    const rejected = await line(value.returnRecordId, vendor.id, value.id, 1, 'REJECTED', 'Original reason');
    await expect(db.returnDecisionLine.update({ where: { id: rejected.id }, data: { reason: 'Changed' } })).rejects.toThrow();
    await expect(db.returnDecisionLine.delete({ where: { id: rejected.id } })).rejects.toThrow();
    await expect(db.returnDecisionSubmission.update({ where: { id: vendor.id }, data: { actorRole: 'ADMIN' } })).rejects.toThrow();
    await expect(db.returnDecisionSubmission.delete({ where: { id: vendor.id } })).rejects.toThrow();
    expect((await db.returnDecisionLine.findUniqueOrThrow({ where: { id: rejected.id } })).reason).toBe('Original reason');
  });

  it('keeps exact item identity fixed and freezes requested quantity once a decision exists', async () => {
    const value = await item();
    await expect(db.returnItemEvidence.update({ where: { id: value.id }, data: { sourceShopifyReturnLineItemGid: `gid://shopify/ReturnLineItem/${id('replacement')}` } })).rejects.toThrow();
    const vendor = await submission();
    await line(value.returnRecordId, vendor.id, value.id, 1, 'ACCEPTED');
    await expect(db.returnItemEvidence.update({ where: { id: value.id }, data: { requestedQuantity: 2 } })).rejects.toThrow();
    await expect(db.returnItemEvidence.delete({ where: { id: value.id } })).rejects.toThrow();
    expect(await db.returnItemEvidence.findUniqueOrThrow({ where: { id: value.id } })).toEqual(value);
  });

  it('rejects zero and negative requested or decided quantities at the database', async () => {
    await expect(item('i04b-return-1', 0)).rejects.toThrow();
    await expect(item('i04b-return-1', -1)).rejects.toThrow();
    const value = await item(); const vendor = await submission();
    await expect(line(value.returnRecordId, vendor.id, value.id, 0, 'ACCEPTED')).rejects.toThrow();
    await expect(line(value.returnRecordId, vendor.id, value.id, -1, 'ACCEPTED')).rejects.toThrow();
  });

  it('rejects one Shopify item GID claimed by another ReturnRecord', async () => {
    const first = await item();
    await expect(db.returnItemEvidence.create({ data: { returnRecordId: 'i04b-return-2', sourceShopifyReturnLineItemGid: first.sourceShopifyReturnLineItemGid, sourceShopifyLineItemId: first.sourceShopifyLineItemId, requestedQuantity: 3 } })).rejects.toThrow();
  });

  it('rejects an item whose original order line differs from its parent ReturnRecord', async () => {
    await expect(item('i04b-return-1', 1, 'another-original-order-line')).rejects.toThrow();
  });

  it('rejects cross-Return submission, item and Admin-review references', async () => {
    const first = await item(); const other = await item('i04b-return-2');
    const vendor = await submission(first.returnRecordId);
    await expect(line(other.returnRecordId, vendor.id, other.id, 1, 'ACCEPTED')).rejects.toThrow();
    await expect(line(first.returnRecordId, vendor.id, other.id, 1, 'ACCEPTED')).rejects.toThrow();
    const rejected = await line(first.returnRecordId, vendor.id, first.id, 1, 'REJECTED', 'Original reason');
    const admin = await submission(other.returnRecordId, 'ADMIN');
    await expect(line(other.returnRecordId, admin.id, other.id, 1, 'ACCEPTED', undefined, rejected.id)).rejects.toThrow();
    const second = await item(first.returnRecordId);
    const secondAdmin = await submission(first.returnRecordId, 'ADMIN');
    await expect(line(first.returnRecordId, secondAdmin.id, second.id, 1, 'ACCEPTED', undefined, rejected.id)).rejects.toThrow();
  });

  it('preserves historical shared decisions without new submission or automatic refund work', async () => {
    const historical = await db.returnRecord.findUniqueOrThrow({ where: { id: 'i04b-return-3' } });
    expect(historical.vendorDecision).toBe('approved');
    expect(historical.sourceShopifyReturnLineItemGid).toBeNull();
    expect(historical.requestedReturnQuantity).toBeNull();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId: historical.id } })).toBe(0);
    expect(await db.refundRecord.count()).toBe(0);
    expect(await db.operationalJob.count()).toBe(0);
  });

  it('retains existing nullable I03A item evidence while new related evidence is stored', async () => {
    const before = await db.returnRecord.findUniqueOrThrow({ where: { id: 'i04b-return-2' } });
    expect(before.sourceShopifyReturnLineItemGid).toBeNull();
    await item(before.id);
    const after = await db.returnRecord.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.sourceShopifyReturnLineItemGid).toBeNull();
    expect(after.requestedReturnQuantity).toBeNull();
  });

  it('enforces actor-role shape and submission-key uniqueness without deciding duplicate response semantics', async () => {
    await expect(db.returnDecisionSubmission.create({ data: { returnRecordId: 'i04b-return-1', submissionKey: id('bad-role'), actorUserId: 'i04b-vendor-user', actorRole: 'SUPPORT' } })).rejects.toThrow();
    const first = await submission();
    await expect(db.returnDecisionSubmission.create({ data: { returnRecordId: first.returnRecordId, submissionKey: first.submissionKey, actorUserId: first.actorUserId, actorRole: first.actorRole, actorVendorId: first.actorVendorId } })).rejects.toThrow();
  });
});
