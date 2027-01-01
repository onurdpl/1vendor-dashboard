import type { Prisma } from '@prisma/client';

export const adjustmentOwnership = {
  originalSettlementApprovalLine: { include: { settlementApproval: true, financeLedgerEntry: true } },
  refundFinanceLedgerEntry: { include: { vendorAllocation: true, payoutBatchLines: true } },
  refundRecord: true,
  applications: { include: { settlementApproval: true, settlementApprovalLine: true } },
} satisfies Prisma.SettlementRefundAdjustmentInclude;

type Adjustment = Prisma.SettlementRefundAdjustmentGetPayload<{ include: typeof adjustmentOwnership }>;

// The applied counter already includes these applications. Split it for
// inspection, and require exact signed membership before accepting zero capacity.
export function inspectAdjustmentOwnership(a: Adjustment) {
  const ledger = a.refundFinanceLedgerEntry;
  const origin = a.originalSettlementApprovalLine;
  if (!origin || origin.lineType !== 'SALE' || origin.settlementApprovalId !== a.originalSettlementApprovalId ||
      origin.settlementApproval.vendorId !== a.vendorId || origin.settlementApproval.currency !== a.currencyCode ||
      origin.settlementApproval.status !== 'APPROVED' || origin.financeLedgerEntry.vendorId !== a.vendorId ||
      origin.financeLedgerEntry.vendorAllocationId !== ledger.vendorAllocationId ||
      origin.financeLedgerEntry.entryType !== 'sale' || origin.financeLedgerEntry.voidedAt ||
      origin.financeLedgerEntry.supersededByLedgerId || ledger.vendorId !== a.vendorId ||
      ledger.entryType !== 'refund' || ledger.voidedAt || ledger.supersededByLedgerId ||
      ledger.vendorAllocationId !== a.refundRecord.vendorAllocationId ||
      ledger.vendorAllocation?.sourceShopifyOrderId !== a.originalOrderId ||
      !a.refundRecord.amount?.equals(ledger.amount) || a.refundRecord.status !== 'processed' ||
      a.amountMinor !== a.originalAmountMinor || a.originalAmountMinor <= 0 ||
      ledger.payoutBatchLines.length) return null;

  let provisional = 0;
  let finalized = 0;
  let released = 0;
  for (const app of a.applications) {
    const parent = app.settlementApproval;
    const line = app.settlementApprovalLine;
    if (app.amountMinor <= 0 || parent.vendorId !== a.vendorId || parent.currency !== a.currencyCode ||
        app.currencyCode !== a.currencyCode || line.settlementApprovalId !== parent.id ||
        line.financeLedgerEntryId !== ledger.id || line.lineType !== 'REFUND_ADJUSTMENT' ||
        line.settlementRefundAdjustmentApplicationId !== app.id ||
        (line.settlementRefundAdjustmentId !== null && line.settlementRefundAdjustmentId !== a.id) ||
        line.payableImpactMinor !== -app.amountMinor) return null;
    if (app.status === 'CANCELLED' && parent.status === 'CANCELLED') released += app.amountMinor;
    else if (app.status === 'ACTIVE' && parent.status === 'DRAFT') provisional += app.amountMinor;
    else if (app.status === 'ACTIVE' && parent.status === 'APPROVED') finalized += app.amountMinor;
    else return null;
  }
  return { provisional, finalized, released };
}
