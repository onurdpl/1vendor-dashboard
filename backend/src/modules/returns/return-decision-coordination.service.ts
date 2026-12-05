import { Prisma } from '@prisma/client';

/** Shared decision authorization; status changes take the conflicting exclusive lock. */
export async function lockReturnVendorAuthorization(
  tx: Prisma.TransactionClient,
  vendorId: string,
  exclusive = false,
) {
  const key = `return-vendor-authorization:${vendorId}`;
  if (exclusive) {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`);
  } else {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))::text`);
  }
}

/** Existing allocation row protects the decision/refund eligibility boundary. */
export async function lockReturnAllocation(tx: Prisma.TransactionClient, allocationId: string, exclusive = false) {
  return exclusive
    ? tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "VendorAllocation" WHERE "id" = ${allocationId} FOR NO KEY UPDATE
      `)
    : tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "VendorAllocation" WHERE "id" = ${allocationId} FOR SHARE
      `);
}

/** Return-linked Support writers and decisions acquire this row before ticket state. */
export async function lockReturnRecord(tx: Prisma.TransactionClient, returnRecordId: string) {
  return tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "ReturnRecord" WHERE "id" = ${returnRecordId} FOR UPDATE
  `);
}
