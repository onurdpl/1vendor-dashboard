import { Prisma } from '@prisma/client';

/**
 * The caller owns the transaction. Acquire economic Vendors in sorted order,
 * before source/header/attempt locks and before financial decisions. RC readers
 * re-read authority after acquisition; S/RR readers must abort if their snapshot
 * predates a participating writer. A lock alone does not refresh that snapshot.
 *
 * Raw self-assignment intentionally creates a physical row version without
 * changing logical fields (including Prisma-managed updatedAt). Preserve FOR
 * UPDATE: FK key-share conflicts are part of the existing coordination boundary.
 * Never call this from the separate read-only Replacement bridge transaction.
 * No retry or successor authority is granted here.
 */
export async function coordinateFinancialVendor(
  tx: Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>,
  vendorId: string,
): Promise<Array<{ id: string }>> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "Vendor" WHERE "id" = ${vendorId} FOR UPDATE
  `);
  if (rows.length === 0) return rows; // Preserve caller-specific missing-Vendor handling.
  const changed = await tx.$executeRaw(Prisma.sql`
    UPDATE "Vendor" SET "id" = "id" WHERE "id" = ${vendorId}
  `);
  if (rows.length !== 1 || changed !== 1) throw new Error('FINANCIAL_VENDOR_COORDINATION_CHANGED');
  return rows;
}

/** Existing historical SALE ownership, never assignedVendorId as monetary authority.
 * Includes historical SALE owners whose frozen financial lines may still exist.
 * Provisional membership is revalidated after coordination. This does not claim
 * protection against uncoordinated economic transfers or new SALE publishers.
 */
export async function coordinateAllocationFinancialVendors(
  tx: Pick<Prisma.TransactionClient,'financeLedgerEntry'|'$queryRaw'|'$executeRaw'>,
  allocationIds: readonly string[],
  additionalVendorIds: readonly string[] = [],
): Promise<void> {
  const ids = [...new Set(allocationIds)].sort();
  if (!ids.length && !additionalVendorIds.length) return;
  const read = () => tx.financeLedgerEntry.findMany({
    where: { vendorAllocationId: { in: ids }, entryType: 'sale' },
    select: { id: true, vendorId: true, vendorAllocationId: true },
    orderBy: { id: 'asc' },
  });
  const before = await read();
  for (const id of [...new Set([...before.map(row => row.vendorId), ...additionalVendorIds])].sort()) {
    if ((await coordinateFinancialVendor(tx, id)).length !== 1) {
      throw new Error('FINANCIAL_VENDOR_COORDINATION_CHANGED');
    }
  }
  if (JSON.stringify(before) !== JSON.stringify(await read())) {
    throw new Error('FINANCIAL_ALLOCATION_AUTHORITY_CHANGED');
  }
}

/** The caller already owns the existing order advisory lock. Coordinate the full
 * batch before allocation/ledger/FK writes and before inherited refund/Return
 * helpers; their same-transaction reentry must not discover a lower Vendor key.
 */
export async function coordinateOrderFinancialVendors(
  tx: Prisma.TransactionClient, sourceShopifyOrderId: string, additionalVendorIds: readonly string[] = [],
) {
  const read = () => tx.vendorAllocation.findMany({where:{order:{sourceShopifyOrderId}},
    select:{id:true,assignedVendorId:true},orderBy:{id:'asc'}});
  const before=await read();
  await coordinateAllocationFinancialVendors(tx,before.map(row=>row.id),[...additionalVendorIds,...before.map(row=>row.assignedVendorId)]);
  if(JSON.stringify(before)!==JSON.stringify(await read())) throw new Error('FINANCIAL_ORDER_SCOPE_CHANGED');
}
