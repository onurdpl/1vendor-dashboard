import { assertHistoricalMonetaryPreparation } from './settlement-monetary-application.service.js';
import { Prisma } from '@prisma/client';

/**
 * Experimental common authority for the existing refund-adjustment source.
 * The caller owns the transaction and has already locked the economic Vendor.
 * The source locks are held until the caller commits or rolls back.
 */
export async function lockAvailableRefundAdjustmentAuthority(
  tx: Prisma.TransactionClient,
  vendorId: string,
  targetCalculation = false,
): Promise<void> {
  if(!targetCalculation) await assertHistoricalMonetaryPreparation(tx,vendorId);
  await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "SettlementRefundAdjustment"
    WHERE "vendorId" = ${vendorId} AND "status" IN ('PENDING', 'PARTIALLY_APPLIED')
    ORDER BY "id" FOR UPDATE
  `);
}

/** Existing conservation rule: finalized claims are already in appliedAmountMinor. */
export async function assertRefundAdjustmentAuthorityConserved(
  tx: Prisma.TransactionClient,
  vendorId: string,
  sourceIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(sourceIds)];
  if (ids.length === 0) return;
  const sources = await tx.settlementRefundAdjustment.findMany({
    where: { id: { in: ids }, vendorId },
    select: { id: true, originalAmountMinor: true, appliedAmountMinor: true, remainingAmountMinor: true },
  });
  if (sources.length !== ids.length) throw new Error('R1_REFUND_ADJUSTMENT_AUTHORITY_MISSING');
  const claims = await tx.payoutOffsetClaim.groupBy({
    by: ['settlementRefundAdjustmentId'],
    where: { settlementRefundAdjustmentId: { in: ids }, vendorId, status: 'RESERVED' },
    _sum: { reservedAmountMinor: true },
  });
  const reserved = new Map(claims.map((claim) =>
    [claim.settlementRefundAdjustmentId, claim._sum.reservedAmountMinor ?? 0]));
  for (const source of sources) {
    const activeUse = source.appliedAmountMinor + (reserved.get(source.id) ?? 0);
    if (source.originalAmountMinor < 0 || source.appliedAmountMinor < 0 ||
        source.remainingAmountMinor !== source.originalAmountMinor - source.appliedAmountMinor ||
        activeUse > source.originalAmountMinor) {
      throw new Error('R1_REFUND_ADJUSTMENT_AUTHORITY_OVER_ALLOCATED');
    }
  }
}
