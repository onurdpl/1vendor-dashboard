import type { Prisma } from '@prisma/client';
import { order1001, pairs, retirement } from './order-1001-scope.js';

export function order1001Event(vendor: string) {
  return `${retirement}:${vendor}`;
}

// An existing CANCELLED status, by itself, cannot remove a financial source.
// Only the two exact, audited pairs with both ledger tombstones qualify.
export async function retiredOrder1001Adjustment(tx: Prisma.TransactionClient, id: string) {
  const pair = pairs.find(p => p.adjustment === id);
  if (!pair) return false;
  const [a, ledgers, event] = await Promise.all([
    tx.settlementRefundAdjustment.findUnique({ where: { id }, include: {
      applications: true, monetaryApplications: true, payoutOffsetClaims: true,
    } }),
    tx.financeLedgerEntry.findMany({ where: { vendorAllocationId: pair.allocation },
      include: { settlementApprovalLines: true, payoutBatchLines: true, directRefundApplications: true,
        vendorBalanceEvents: true, refundEvidenceSnapshot: true } }),
    tx.settlementRefundAdjustmentEvent.findUnique({ where: { id: order1001Event(pair.vendor) } }),
  ]);
  if (!a || a.status !== 'CANCELLED' || a.originalOrderId !== order1001 || a.vendorId !== pair.vendor ||
      a.refundFinanceLedgerEntryId !== pair.refund || a.refundRecordId !== pair.refundRecord ||
      a.originalSettlementApprovalId !== pair.approval || a.originalSettlementApprovalLineId ||
      a.appliedSettlementApprovalId || a.appliedSettlementApprovalLineId ||
      a.currencyCode !== 'TRY' || a.amountMinor !== pair.net || a.originalAmountMinor !== pair.net ||
      a.appliedAmountMinor || a.remainingAmountMinor !== pair.net ||
      a.applications.length || a.monetaryApplications.length || a.payoutOffsetClaims.length ||
      event?.settlementRefundAdjustmentId !== id || event.eventType !== 'ADJUSTMENT_CANCELLED') return false;
  const metadata = event.metadataJson as Prisma.JsonObject | null;
  if (metadata?.operation !== retirement || metadata.orderId !== order1001 ||
      metadata.vendorId !== pair.vendor || metadata.amountMinor !== pair.net) return false;
  return ledgers.length === 2 && ledgers.every(l =>
    (l.id === pair.sale && l.entryType === 'sale' || l.id === pair.refund && l.entryType === 'refund') &&
    l.vendorId === pair.vendor && l.amount.mul(100).equals(pair.gross) &&
    l.voidedAt && l.voidReason === retirement && !l.supersededByLedgerId &&
    l.payoutStatus !== 'PAID' && !l.settledAt && !l.settlementApprovalLines.length &&
    !l.payoutBatchLines.length && !l.directRefundApplications.length && !l.vendorBalanceEvents.length &&
    !l.refundEvidenceSnapshot);
}
