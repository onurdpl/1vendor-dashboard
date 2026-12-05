import { randomUUID } from 'node:crypto';
import { Prisma, type ReturnQuantityDecision } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { normalizeShopifyShopDomain } from '../shopify/webhook.service.js';
import { lockReturnAllocation, lockReturnRecord, lockReturnVendorAuthorization } from './return-decision-coordination.service.js';
import {
  ACTIVE_RETURN_SUPPORT_TICKET_STATUSES,
  isTerminalRefundedReturnRecord,
  ReturnReviewError,
} from './returns.service.js';

export type ReturnDecisionActor = {
  userId: string;
  role: 'admin' | 'vendor' | 'support' | 'finance';
  vendorId?: string | null;
};

export type ReturnDecisionLineInput = {
  returnItemEvidenceId: string;
  decision: ReturnQuantityDecision;
  quantity: number;
  reason?: string | null;
  vendorRejectionDecisionLineId?: string | null;
};

export type ConfirmReturnDecisionInput = {
  returnRecordId: string;
  submissionKey: string;
  actor: ReturnDecisionActor;
  lines: ReturnDecisionLineInput[];
};

/** Internal persistence boundary only. No route or refund executor calls this in I04C. */
export async function confirmReturnDecisionEvidence(input: ConfirmReturnDecisionInput) {
  if (input.actor.role !== 'vendor' && input.actor.role !== 'admin') {
    throw new ReturnReviewError('Admin or Vendor access required for Return decisions.', 403);
  }
  if (!input.returnRecordId || !input.actor.userId || !input.submissionKey.trim() || !input.lines.length) {
    throw new ReturnReviewError('Return decision identity and lines are required.', 400);
  }
  if (input.lines.some((line) => !line.returnItemEvidenceId ||
      (line.decision !== 'ACCEPTED' && line.decision !== 'REJECTED') ||
      !Number.isSafeInteger(line.quantity) || line.quantity <= 0)) {
    throw new ReturnReviewError('Return decision lines require exact items and positive quantities.', 400);
  }

  return prisma.$transaction(async (tx) => {
    const preliminary = await tx.returnRecord.findUnique({
      where: { id: input.returnRecordId },
      select: { vendorAllocationId: true, sourceShopifyReturnGid: true,
        returnRequestSource: true, vendorAllocation: { select: { assignedVendorId: true } } },
    });
    if (!preliminary) throw new ReturnReviewError('Return record not found.', 404);
    const vendorId = preliminary.vendorAllocation.assignedVendorId;
    await lockReturnVendorAuthorization(tx, vendorId);
    const shopDomain = normalizeShopifyShopDomain(process.env.SHOPIFY_SHOP_DOMAIN);
    if (!shopDomain || preliminary.returnRequestSource !== 'shopify_return_request' ||
        !/^gid:\/\/shopify\/Return\/[^/\s]+$/.test(preliminary.sourceShopifyReturnGid ?? '')) {
      throw new ReturnReviewError('Authoritative Shopify Return shop and request identity are required.', 409);
    }
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "ShopifyReturnOperationControl" ("id", "shopDomain", "sourceShopifyReturnGid", "updatedAt")
      VALUES (${randomUUID()}, ${shopDomain}, ${preliminary.sourceShopifyReturnGid}, CURRENT_TIMESTAMP)
      ON CONFLICT ("shopDomain", "sourceShopifyReturnGid") DO NOTHING
    `);
    await tx.$queryRaw(Prisma.sql`
      SELECT "id" FROM "ShopifyReturnOperationControl"
      WHERE "shopDomain" = ${shopDomain} AND "sourceShopifyReturnGid" = ${preliminary.sourceShopifyReturnGid}
      FOR SHARE
    `);
    const lockedAllocation = await lockReturnAllocation(tx, preliminary.vendorAllocationId);
    if (lockedAllocation.length !== 1) throw new ReturnReviewError('Return allocation is unavailable.', 409);
    const lockedReturn = await lockReturnRecord(tx, input.returnRecordId);
    if (lockedReturn.length !== 1) throw new ReturnReviewError('Return record not found.', 404);
    const lockedVendor = await tx.$queryRaw<Array<{ id: string; status: string }>>(Prisma.sql`
      SELECT "id", "status" FROM "Vendor" WHERE "id" = ${vendorId}
    `);
    if (lockedVendor.length !== 1) throw new ReturnReviewError('Return Vendor is unavailable.', 409);

    const record = await tx.returnRecord.findUniqueOrThrow({
      where: { id: input.returnRecordId },
      include: {
        vendorAllocation: { select: { id: true, assignedVendorId: true,
          refundRecords: { select: { id: true, sourceShopifyRefundId: true } } } },
        itemEvidence: { include: { decisionLines: { include: { submission: true } } } },
      },
    });
    if (record.vendorAllocation.assignedVendorId !== vendorId ||
        record.vendorAllocationId !== preliminary.vendorAllocationId ||
        record.sourceShopifyReturnGid !== preliminary.sourceShopifyReturnGid) {
      throw new ReturnReviewError('Return ownership changed during decision confirmation.', 409);
    }
    const allocationLines = await tx.$queryRaw<Array<{ sourceLineItemId: string }>>(Prisma.sql`
      SELECT sli."sourceLineItemId" FROM "VendorAllocationLineItem" ali
      JOIN "ShopifyOrderLineItem" sli ON sli."id" = ali."shopifyLineItemId"
      WHERE ali."vendorAllocationId" = ${record.vendorAllocation.id}
      FOR SHARE OF ali, sli
    `);
    const allocationLineIds = new Set(allocationLines.map((line) => line.sourceLineItemId));
    if (record.itemEvidence.some((item) => !allocationLineIds.has(item.sourceShopifyLineItemId))) {
      throw new ReturnReviewError('Return item no longer maps to the current allocation.', 409);
    }
    if (input.actor.role === 'vendor' && (input.actor.vendorId !== vendorId ||
        lockedVendor[0].status.trim().toLowerCase() !== 'active')) {
      throw new ReturnReviewError('Return record not found or Vendor is restricted.', 403);
    }
    const [user] = await tx.$queryRaw<Array<{ role: string }>>(Prisma.sql`
      SELECT "role" FROM "User" WHERE "id" = ${input.actor.userId} FOR SHARE
    `);
    if (!user || user.role !== input.actor.role.toUpperCase()) {
      throw new ReturnReviewError('Return decision actor is not authorized.', 403);
    }
    if (input.actor.role === 'vendor') {
      const membership = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "UserVendorAccess"
        WHERE "userId" = ${input.actor.userId} AND "vendorId" = ${vendorId} FOR SHARE
      `);
      if (membership.length !== 1) throw new ReturnReviewError('Return record not found.', 404);
    }
    if (isTerminalRefundedReturnRecord(record)) {
      throw new ReturnReviewError('Return is already closed and refunded.', 409);
    }
    if (record.returnRequestSource !== 'shopify_return_request' ||
        !record.sourceShopifyReturnGid?.startsWith('gid://shopify/Return/')) {
      throw new ReturnReviewError('Authoritative Shopify Return request identity is required.', 409);
    }
    if (record.vendorDecision || record.vendorReviewedAt) {
      throw new ReturnReviewError('Historical shared Return decisions cannot be confirmed again.', 409);
    }
    if (!record.vendorReceivedAt) {
      throw new ReturnReviewError('Return must be marked received before review.', 409);
    }
    const activeTicket = await tx.supportTicket.findFirst({
      where: { vendorId, contextType: 'return', contextId: record.id,
        status: { in: [...ACTIVE_RETURN_SUPPORT_TICKET_STATUSES] } },
      select: { id: true },
    });
    if (activeTicket) {
      throw new ReturnReviewError('Return decision is blocked while a support ticket is active.', 409);
    }
    const duplicate = await tx.returnDecisionSubmission.findUnique({
      where: { returnRecordId_submissionKey: { returnRecordId: record.id, submissionKey: input.submissionKey } },
      select: { id: true },
    });
    if (duplicate) throw new ReturnReviewError('Return decision submission already exists.', 409);

    const items = new Map(record.itemEvidence.map((item) => [item.id, item]));
    const requestedTotals = new Map<string, number>();
    const reviewedTotals = new Map<string, number>();
    for (const line of input.lines) {
      const item = items.get(line.returnItemEvidenceId);
      if (!item) throw new ReturnReviewError('Return item evidence not found.', 409);
      if (line.decision === 'REJECTED' && !line.reason?.trim()) {
        throw new ReturnReviewError('Rejected returns require a reason.', 400);
      }
      if (input.actor.role === 'vendor') {
        if (line.vendorRejectionDecisionLineId) {
          throw new ReturnReviewError('Vendor decisions cannot reference Admin review evidence.', 400);
        }
        const alreadyDecided = item.decisionLines
          .filter((entry) => entry.submission.actorRole === 'VENDOR')
          .reduce((sum, entry) => sum + entry.quantity, 0);
        const total = (requestedTotals.get(item.id) ?? alreadyDecided) + line.quantity;
        if (total > item.requestedQuantity) {
          throw new ReturnReviewError('Vendor decisions exceed requested Return quantity.', 409);
        }
        requestedTotals.set(item.id, total);
      } else {
        const reference = item.decisionLines.find((entry) =>
          entry.id === line.vendorRejectionDecisionLineId &&
          entry.decision === 'REJECTED' && entry.submission.actorRole === 'VENDOR');
        if (!reference) {
          throw new ReturnReviewError('Admin review requires an original Vendor rejection for the same item.', 409);
        }
        const alreadyReviewed = item.decisionLines
          .filter((entry) => entry.vendorRejectionDecisionLineId === reference.id &&
            entry.submission.actorRole === 'ADMIN')
          .reduce((sum, entry) => sum + entry.quantity, 0);
        const total = (reviewedTotals.get(reference.id) ?? alreadyReviewed) + line.quantity;
        if (total > reference.quantity) {
          throw new ReturnReviewError('Admin review exceeds the original Vendor-rejected quantity.', 409);
        }
        reviewedTotals.set(reference.id, total);
      }
    }

    const submission = await tx.returnDecisionSubmission.create({
      data: {
        returnRecordId: record.id,
        submissionKey: input.submissionKey,
        actorUserId: input.actor.userId,
        actorRole: input.actor.role === 'vendor' ? 'VENDOR' : 'ADMIN',
        actorVendorId: input.actor.role === 'vendor' ? vendorId : null,
      },
    });
    await tx.returnDecisionLine.createMany({
      data: input.lines.map((line) => ({
          returnRecordId: record.id,
          submissionId: submission.id,
          returnItemEvidenceId: line.returnItemEvidenceId,
          decision: line.decision,
          quantity: line.quantity,
          reason: line.reason?.trim() || null,
          vendorRejectionDecisionLineId: line.vendorRejectionDecisionLineId ?? null,
        })),
    });
    return tx.returnDecisionSubmission.findUniqueOrThrow({
      where: { id: submission.id },
      include: { decisionLines: true },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000 });
}
