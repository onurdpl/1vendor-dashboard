import { beforeAll, afterAll, describe, expect, it } from 'vitest';

const url = process.env.I04C_TEST_DATABASE_URL;
const databaseName = 'sporgym_i04c_test';

describe.skipIf(!url)('I04C guarded Return decision service on disposable PostgreSQL', () => {
  let db: typeof import('../backend/src/db/prisma.js').prisma;
  let confirm: typeof import('../backend/src/modules/returns/return-decision-evidence.service.js').confirmReturnDecisionEvidence;
  let next = 0;
  const id = () => `i04c-${++next}`;
  const vendorActor = { userId: 'i04c-vendor-user', role: 'vendor' as const, vendorId: 'i04c-vendor' };
  const adminActor = { userId: 'i04c-admin-user', role: 'admin' as const };

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I04C_TEST_DATABASE_ISOLATED !== '1' || process.env.GITHUB_ACTIONS === 'true' ||
        target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' ||
        target.pathname !== `/${databaseName}` || target.search !== '?schema=public' || target.hash ||
        !['55416', '5432'].includes(target.port) || target.username !== 'onur' || target.password ||
        process.env.DATABASE_URL !== url) {
      throw new Error('I04C refuses an unverified or nonlocal test database');
    }
    ({ prisma: db } = await import('../backend/src/db/prisma.js'));
    ({ confirmReturnDecisionEvidence: confirm } = await import('../backend/src/modules/returns/return-decision-evidence.service.js'));
    const [identity] = await db.$queryRaw<Array<{ name: string; version: string; address: string; port: number; owner: string; comment: string | null }>>`
      SELECT current_database() AS name, current_setting('server_version_num') AS version,
        host(inet_server_addr()) AS address, inet_server_port() AS port,
        pg_get_userbyid(d.datdba) AS owner, shobj_description(d.oid, 'pg_database') AS comment
      FROM pg_database d WHERE d.datname = current_database()`;
    expect(identity).toMatchObject({ name: databaseName, address: '127.0.0.1', port: Number(target.port), owner: 'onur', comment: 'sporgym-i04c-disposable' });
    expect([16, 18]).toContain(Math.floor(Number(identity.version) / 10000));
    expect(await db.returnRecord.count()).toBe(0);
    await db.vendor.create({ data: { id: 'i04c-vendor', name: 'Synthetic I04C Vendor' } });
    await db.vendor.create({ data: { id: 'i04c-other-vendor', name: 'Other Synthetic Vendor' } });
    for (const [userId, role] of [['i04c-vendor-user', 'VENDOR'], ['i04c-admin-user', 'ADMIN'],
      ['i04c-support-user', 'SUPPORT'], ['i04c-finance-user', 'FINANCE'], ['i04c-other-user', 'VENDOR']] as const) {
      await db.user.create({ data: { id: userId, email: `${userId}@example.invalid`, name: userId, role, passwordHash: 'synthetic' } });
    }
    await db.userVendorAccess.create({ data: { userId: 'i04c-vendor-user', vendorId: 'i04c-vendor' } });
    await db.userVendorAccess.create({ data: { userId: 'i04c-other-user', vendorId: 'i04c-other-vendor' } });
    await db.shopifyOrder.create({ data: { id: 'i04c-order', sourceShopifyOrderId: 'i04c-external-order', sourceShopifyOrderNumber: '#I04C' } });
    await db.shopifyOrderLineItem.create({ data: { id: 'i04c-order-line', shopifyOrderId: 'i04c-order', sourceLineItemId: 'i04c-original-line', sku: 'SYNTHETIC' } });
    await db.vendorAllocation.create({ data: { id: 'i04c-allocation', sourceShopifyOrderId: 'i04c-order', sourceShopifyOrderNumber: '#I04C', originalVendorId: 'i04c-vendor', assignedVendorId: 'i04c-vendor' } });
    await db.vendorAllocationLineItem.create({ data: { vendorAllocationId: 'i04c-allocation', shopifyLineItemId: 'i04c-order-line', quantity: 3 } });
  });
  afterAll(async () => { await db?.$disconnect(); });

  async function freshReturn(quantity = 3, received = true) {
    const returnRecordId = id();
    const sourceShopifyReturnId = id();
    await db.returnRecord.create({ data: { id: returnRecordId, vendorAllocationId: 'i04c-allocation',
      sourceShopifyOrderId: 'i04c-external-order', sourceShopifyOrderNumber: '#I04C',
      sourceShopifyReturnId, sourceShopifyReturnGid: `gid://shopify/Return/${sourceShopifyReturnId}`,
      sourceShopifyLineItemId: 'i04c-original-line',
      status: 'requested', returnRequestSource: 'shopify_return_request',
      vendorReceivedAt: received ? new Date() : null } });
    const item = await db.returnItemEvidence.create({ data: { returnRecordId,
      sourceShopifyReturnLineItemGid: `gid://shopify/ReturnLineItem/${id()}`,
      sourceShopifyLineItemId: 'i04c-original-line', requestedQuantity: quantity } });
    return { returnRecordId, item };
  }
  const line = (returnItemEvidenceId: string, quantity: number, decision: 'ACCEPTED' | 'REJECTED',
    extras: { reason?: string; vendorRejectionDecisionLineId?: string } = {}) => ({
    returnItemEvidenceId, quantity, decision, ...extras,
  });
  const submit = (returnRecordId: string, actor: typeof vendorActor | typeof adminActor, lines: ReturnType<typeof line>[], submissionKey = id()) =>
    confirm({ returnRecordId, actor, lines, submissionKey });

  it('records Vendor acceptance for all requested units without refund or Finance work', async () => {
    const { returnRecordId, item } = await freshReturn();
    const result = await submit(returnRecordId, vendorActor, [line(item.id, 3, 'ACCEPTED')]);
    expect(result.decisionLines[0].quantity).toBe(3);
    expect(result.actorRole).toBe('VENDOR');
    expect(await db.refundRecord.count()).toBe(0);
    expect(await db.financeLedgerEntry.count()).toBe(0);
    expect(await db.operationalJob.count()).toBe(0);
  });

  it('records accepted two and rejected one with a durable reason', async () => {
    const { returnRecordId, item } = await freshReturn();
    const result = await submit(returnRecordId, vendorActor, [line(item.id, 2, 'ACCEPTED'), line(item.id, 1, 'REJECTED', { reason: 'Synthetic reason' })]);
    expect(result.decisionLines.map(({ quantity }) => quantity).sort()).toEqual([1, 2]);
    expect(result.decisionLines.find(({ decision }) => decision === 'REJECTED')?.reason).toBe('Synthetic reason');
  });

  it('confirms separate exact items under one Return without combining their quantity caps', async () => {
    const { returnRecordId, item } = await freshReturn(1);
    const second = await db.returnItemEvidence.create({ data: { returnRecordId,
      sourceShopifyReturnLineItemGid: `gid://shopify/ReturnLineItem/${id()}`,
      sourceShopifyLineItemId: 'i04c-original-line', requestedQuantity: 2 } });
    const result = await submit(returnRecordId, vendorActor, [
      line(item.id, 1, 'ACCEPTED'), line(second.id, 2, 'REJECTED', { reason: 'Second item' }),
    ]);
    expect(result.decisionLines).toHaveLength(2);
    expect(new Set(result.decisionLines.map(({ returnItemEvidenceId }) => returnItemEvidenceId)).size).toBe(2);
  });

  it.each(['ACCEPTED', 'REJECTED'] as const)('records Admin %s of the rejected unit while preserving Vendor evidence', async (outcome) => {
    const { returnRecordId, item } = await freshReturn();
    const vendor = await submit(returnRecordId, vendorActor, [line(item.id, 2, 'ACCEPTED'), line(item.id, 1, 'REJECTED', { reason: 'Original reason' })]);
    const rejected = vendor.decisionLines.find(({ decision }) => decision === 'REJECTED')!;
    const admin = await submit(returnRecordId, adminActor, [line(item.id, 1, outcome, { ...(outcome === 'REJECTED' ? { reason: 'Admin reason' } : {}), vendorRejectionDecisionLineId: rejected.id })]);
    expect(admin.decisionLines[0].vendorRejectionDecisionLineId).toBe(rejected.id);
    expect((await db.returnDecisionLine.findUniqueOrThrow({ where: { id: rejected.id } })).reason).toBe('Original reason');
    await expect(db.returnDecisionLine.update({ where: { id: rejected.id }, data: { reason: 'Changed' } })).rejects.toThrow();
  });

  it('rejects missing rejection reason, invalid and excessive quantities', async () => {
    const { returnRecordId, item } = await freshReturn();
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 1, 'REJECTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 0, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 4, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 2, 'ACCEPTED'), line(item.id, 2, 'REJECTED', { reason: 'Too many' })])).rejects.toThrow();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(0);
  });

  it('limits Admin review to the original rejection and refuses Vendor acceptance references', async () => {
    const { returnRecordId, item } = await freshReturn();
    const vendor = await submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED'), line(item.id, 2, 'REJECTED', { reason: 'Original' })]);
    const accepted = vendor.decisionLines.find(({ decision }) => decision === 'ACCEPTED')!;
    const rejected = vendor.decisionLines.find(({ decision }) => decision === 'REJECTED')!;
    await expect(submit(returnRecordId, adminActor, [line(item.id, 1, 'ACCEPTED', { vendorRejectionDecisionLineId: accepted.id })])).rejects.toThrow();
    await expect(submit(returnRecordId, adminActor, [line(item.id, 3, 'ACCEPTED', { vendorRejectionDecisionLineId: rejected.id })])).rejects.toThrow();
    await submit(returnRecordId, adminActor, [line(item.id, 1, 'ACCEPTED', { vendorRejectionDecisionLineId: rejected.id })]);
    await expect(submit(returnRecordId, adminActor, [line(item.id, 2, 'ACCEPTED', { vendorRejectionDecisionLineId: rejected.id })])).rejects.toThrow();
  });

  it('rejects cross-item and cross-Return references', async () => {
    const first = await freshReturn(); const second = await freshReturn();
    const vendor = await submit(first.returnRecordId, vendorActor, [line(first.item.id, 1, 'REJECTED', { reason: 'Original' })]);
    await expect(submit(second.returnRecordId, adminActor, [line(second.item.id, 1, 'ACCEPTED', { vendorRejectionDecisionLineId: vendor.decisionLines[0].id })])).rejects.toThrow();
    await expect(submit(first.returnRecordId, vendorActor, [line(second.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
  });

  it('rejects unrelated and restricted Vendors and Support/Finance role claims', async () => {
    const { returnRecordId, item } = await freshReturn();
    await expect(submit(returnRecordId, { userId: 'i04c-other-user', role: 'vendor', vendorId: 'i04c-other-vendor' }, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, { userId: 'i04c-support-user', role: 'vendor', vendorId: 'i04c-vendor' }, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, { userId: 'i04c-support-user', role: 'support' } as never, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, { userId: 'i04c-finance-user', role: 'finance' } as never, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await db.vendor.update({ where: { id: 'i04c-vendor' }, data: { status: 'restricted' } });
    try { await expect(submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow(); }
    finally { await db.vendor.update({ where: { id: 'i04c-vendor' }, data: { status: 'active' } }); }
  });

  it('rejects missing item evidence, terminal refund state and reassigned Vendor ownership', async () => {
    const absent = await freshReturn();
    await db.returnItemEvidence.delete({ where: { id: absent.item.id } });
    await expect(submit(absent.returnRecordId, vendorActor, [line(absent.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    const terminal = await freshReturn();
    await db.returnRecord.update({ where: { id: terminal.returnRecordId }, data: {
      status: 'closed', returnLifecycleStatus: 'closed', sourceShopifyRefundId: 'synthetic-refund',
    } });
    await expect(submit(terminal.returnRecordId, vendorActor, [line(terminal.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    const reassigned = await freshReturn();
    await db.vendorAllocation.update({ where: { id: 'i04c-allocation' }, data: { assignedVendorId: 'i04c-other-vendor' } });
    try { await expect(submit(reassigned.returnRecordId, vendorActor, [line(reassigned.item.id, 1, 'ACCEPTED')])).rejects.toThrow(); }
    finally { await db.vendorAllocation.update({ where: { id: 'i04c-allocation' }, data: { assignedVendorId: 'i04c-vendor' } }); }
    const mapped = await db.vendorAllocationLineItem.findUniqueOrThrow({ where: {
      vendorAllocationId_shopifyLineItemId: { vendorAllocationId: 'i04c-allocation', shopifyLineItemId: 'i04c-order-line' },
    } });
    await db.vendorAllocationLineItem.delete({ where: { id: mapped.id } });
    try { await expect(submit(reassigned.returnRecordId, vendorActor, [line(reassigned.item.id, 1, 'ACCEPTED')])).rejects.toThrow(); }
    finally { await db.vendorAllocationLineItem.create({ data: { id: mapped.id, vendorAllocationId: mapped.vendorAllocationId, shopifyLineItemId: mapped.shopifyLineItemId, quantity: mapped.quantity } }); }
  });

  it('requires receipt and blocks active Support tickets, while resolved tickets release the block', async () => {
    const missing = await freshReturn(1, false);
    await expect(submit(missing.returnRecordId, vendorActor, [line(missing.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    const present = await freshReturn(1);
    const ticket = await db.supportTicket.create({ data: { createdByUserId: vendorActor.userId,
      createdByRole: 'VENDOR', vendorId: vendorActor.vendorId, subject: 'Synthetic', message: 'Synthetic',
      contextType: 'return', contextId: present.returnRecordId } });
    await expect(submit(present.returnRecordId, vendorActor, [line(present.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(present.returnRecordId, adminActor, [line(present.item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await db.supportTicket.update({ where: { id: ticket.id }, data: { status: 'RESOLVED' } });
    await submit(present.returnRecordId, vendorActor, [line(present.item.id, 1, 'ACCEPTED')]);
  });

  it.each(['IN_REVIEW', 'WAITING_FOR_VENDOR'] as const)('blocks %s Support tickets for both decision roles', async (status) => {
    const { returnRecordId, item } = await freshReturn(1);
    await db.supportTicket.create({ data: { createdByUserId: vendorActor.userId,
      createdByRole: 'VENDOR', vendorId: vendorActor.vendorId, subject: 'Synthetic', message: 'Synthetic',
      contextType: 'return', contextId: returnRecordId, status } });
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    await expect(submit(returnRecordId, adminActor, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
  });

  it('allows a closed Support ticket under the existing inactive-status rule', async () => {
    const { returnRecordId, item } = await freshReturn(1);
    await db.supportTicket.create({ data: { createdByUserId: vendorActor.userId,
      createdByRole: 'VENDOR', vendorId: vendorActor.vendorId, subject: 'Synthetic', message: 'Synthetic',
      contextType: 'return', contextId: returnRecordId, status: 'CLOSED' } });
    await submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')]);
  });

  it('waits for a concurrent Support ticket reopening before checking the block', async () => {
    const { returnRecordId, item } = await freshReturn(1);
    const ticket = await db.supportTicket.create({ data: { createdByUserId: vendorActor.userId,
      createdByRole: 'VENDOR', vendorId: vendorActor.vendorId, subject: 'Synthetic', message: 'Synthetic',
      contextType: 'return', contextId: returnRecordId, status: 'RESOLVED' } });
    let signalReady!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { signalReady = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reopening = db.$transaction(async (tx) => {
      await tx.supportTicket.update({ where: { id: ticket.id }, data: { status: 'OPEN' } });
      signalReady();
      await gate;
    });
    await ready;
    const decision = submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await reopening;
    await expect(decision).rejects.toThrow();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(0);
  });

  it('waits for concurrent terminal refund evidence before confirming a decision', async () => {
    const { returnRecordId, item } = await freshReturn(1);
    let signalReady!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { signalReady = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const refundEvidence = db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('LOCK TABLE "RefundRecord" IN ROW EXCLUSIVE MODE');
      await tx.returnRecord.update({ where: { id: returnRecordId }, data: {
        status: 'closed', returnLifecycleStatus: 'closed', sourceShopifyRefundId: 'synthetic-concurrent-refund',
      } });
      signalReady();
      await gate;
    });
    await ready;
    const decision = submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await refundEvidence;
    await expect(decision).rejects.toThrow();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(0);
  });

  it('rechecks Vendor membership after a concurrent revocation', async () => {
    const { returnRecordId, item } = await freshReturn(1);
    let signalReady!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { signalReady = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const revoking = db.$transaction(async (tx) => {
      await tx.userVendorAccess.delete({ where: { userId_vendorId: {
        userId: vendorActor.userId, vendorId: vendorActor.vendorId,
      } } });
      signalReady();
      await gate;
    });
    await ready;
    const decision = submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await revoking;
    try { await expect(decision).rejects.toThrow(); }
    finally { await db.userVendorAccess.create({ data: { userId: vendorActor.userId, vendorId: vendorActor.vendorId } }); }
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(0);
  });

  it('prevents concurrent over-allocation and duplicate submission identities', async () => {
    const { returnRecordId, item } = await freshReturn();
    const results = await Promise.allSettled([
      submit(returnRecordId, vendorActor, [line(item.id, 2, 'ACCEPTED')], 'concurrent-a'),
      submit(returnRecordId, vendorActor, [line(item.id, 2, 'ACCEPTED')], 'concurrent-b'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await db.returnDecisionLine.aggregate({ where: { returnRecordId }, _sum: { quantity: true } })).toMatchObject({ _sum: { quantity: 2 } });
    const key = id();
    await submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')], key);
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')], key)).rejects.toThrow();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(2);
  });

  it('does not convert a historical shared decision into a new submission', async () => {
    const { returnRecordId, item } = await freshReturn();
    await db.returnRecord.update({ where: { id: returnRecordId }, data: { vendorDecision: 'approved', vendorDecisionReason: 'Historical' } });
    await expect(submit(returnRecordId, vendorActor, [line(item.id, 1, 'ACCEPTED')])).rejects.toThrow();
    expect(await db.returnDecisionSubmission.count({ where: { returnRecordId } })).toBe(0);
    expect(await db.refundRecord.count()).toBe(0);
  });
});
