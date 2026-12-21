import { Prisma } from '@prisma/client';

type Reader = Pick<Prisma.TransactionClient, '$queryRaw'>;
export type SettlementFinancialContract = {
  settlementId: string;
  vendorId: string;
  currency: string;
  status: string;
  netPayableMinor: number;
  contract: 'HISTORICAL' | 'SETTLEMENT_SOURCES_V1';
  /** Historical approved net may still require the existing payout-side contract. */
  requiresHistoricalPayoutCalculation: boolean;
};

/** Read-only durable identity, never an activation/continuation/replay grant.
 * Writers call inside their existing Vendor-owned transaction. Standalone reads
 * require a consistent snapshot; no timestamp heuristics or historical rewrite.
 * No extension means historical. An extension must be internally coherent;
 * malformed/unknown target metadata must never fall back to historical money.
 */
export async function resolveSettlementFinancialContract(
  tx: Reader, settlementId: string, expectedVendorId?: string,
): Promise<SettlementFinancialContract> {
  const rows = await tx.$queryRaw<Array<{
    id: string; vendorId: string; currency: string; status: string; netPayableMinor: number;
    contractVersion: string | null; calculationStatus: string | null;
    baseNetMinor: number | null; negativeAppliedMinor: number | null;
    applicationConflict: boolean; negativeTotal: bigint;
  }>>(Prisma.sql`
    SELECT s."id",s."vendorId",s."currency",s."status",s."netPayableMinor",
      c."contractVersion",c."status" AS "calculationStatus",c."baseNetMinor",c."negativeAppliedMinor",
      EXISTS (SELECT 1 FROM "SettlementMonetaryApplication" a
        WHERE a."settlementApprovalId"=s."id" AND
        (a."vendorId"<>s."vendorId" OR a."currency"<>s."currency" OR a."status"<>c."status")) AS "applicationConflict",
      COALESCE((SELECT sum(a."amountMinor") FROM "SettlementMonetaryApplication" a
        WHERE a."settlementApprovalId"=s."id" AND a."sourceType"<>'CORRECTION_CREDIT'),0)::bigint AS "negativeTotal"
    FROM "SettlementApproval" s LEFT JOIN "SettlementMonetaryCalculation" c ON c."settlementApprovalId"=s."id"
    WHERE s."id"=${settlementId}
  `);
  const row=rows[0];
  if(!row || (expectedVendorId!==undefined && row.vendorId!==expectedVendorId))
    throw new Error('SETTLEMENT_FINANCIAL_CONTRACT_IDENTITY_UNRESOLVED');
  if(row.contractVersion!==null){
    const expectedState={DRAFT:'PROVISIONAL',APPROVED:'FINALIZED',CANCELLED:'RELEASED'}[row.status];
    if(row.contractVersion!=='SETTLEMENT_SOURCES_V1' || !expectedState ||
      row.calculationStatus!==expectedState || row.currency!=='TRY' || row.applicationConflict ||
      Number(row.negativeTotal)!==row.negativeAppliedMinor ||
      row.baseNetMinor===null || row.negativeAppliedMinor===null ||
      row.baseNetMinor-row.negativeAppliedMinor!==row.netPayableMinor)
      throw new Error('SETTLEMENT_FINANCIAL_CONTRACT_TARGET_INCONSISTENT');
  }
  return {settlementId:row.id,vendorId:row.vendorId,currency:row.currency,status:row.status,
    netPayableMinor:row.netPayableMinor,contract:row.contractVersion===null?'HISTORICAL':'SETTLEMENT_SOURCES_V1',
    requiresHistoricalPayoutCalculation:row.contractVersion===null};
}

/** Existing Payout consumers cannot execute target net by summing old gross
 * lines. Check exact selected authority, not every Settlement of the Vendor;
 * unrelated target records do not prevent legitimate historical continuation.
 * Includes pre-FK historical payout lines by their ledger membership. This is
 * exclusion only;01B3.5 must implement a separately compatible target consumer.
 */
export async function assertHistoricalPayoutFinancialContract(tx: Reader, payoutBatchId: string) {
  const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
    SELECT c."settlementApprovalId" AS id FROM "SettlementMonetaryCalculation" c WHERE
      EXISTS (SELECT 1 FROM "PayoutBatchLine" p JOIN "SettlementApprovalLine" l ON
        (p."settlementApprovalLineId"=l."id" OR
          (p."settlementApprovalLineId" IS NULL AND p."financeLedgerEntryId"=l."financeLedgerEntryId"))
        WHERE p."payoutBatchId"=${payoutBatchId} AND l."settlementApprovalId"=c."settlementApprovalId")
      OR EXISTS (SELECT 1 FROM "FinancialCorrectionCreditPayoutLine" p
        JOIN "FinancialCorrectionCreditSettlementLine" l ON p."settlementCreditLineId"=l."id"
        WHERE p."payoutBatchId"=${payoutBatchId} AND l."settlementApprovalId"=c."settlementApprovalId")
      OR EXISTS (SELECT 1 FROM "FinancialCorrectionDeductionPayoutLine" p
        JOIN "FinancialCorrectionDeductionSettlementLine" l ON p."settlementDeductionLineId"=l."id"
        WHERE p."payoutBatchId"=${payoutBatchId} AND l."settlementApprovalId"=c."settlementApprovalId")
      OR EXISTS (SELECT 1 FROM "FinancialCorrectionApprovedDeductionPayoutLine" p
        JOIN "FinancialCorrectionApprovedDeductionCoverage" l ON p."coverageId"=l."id"
        WHERE p."payoutBatchId"=${payoutBatchId} AND l."settlementApprovalId"=c."settlementApprovalId")
    LIMIT 1
  `);
  if(rows.length)throw new Error('SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER');
}
