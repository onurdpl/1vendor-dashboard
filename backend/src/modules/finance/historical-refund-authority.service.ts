import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { calculateRefundOffsetAmounts } from './refund-offset.service.js';

import { historicalRefundProof as proof } from './historical-refund-evidence.js';

// Only the pinned pre-snapshot Order can use its original processed event.
async function verifyOriginalOrderCurrency(tx: Prisma.TransactionClient) {
  const event = await tx.webhookEvent.findUnique({ where: { id: proof.orderWebhook },
    select: { status: true, topic: true, shopifyOrderId: true, payloadHash: true, rawPayload: true } });
  if (event?.status !== 'PROCESSED' || event.topic !== 'orders/create' || event.shopifyOrderId !== proof.order ||
      event.payloadHash?.toLowerCase() !== proof.orderDigest || !event.rawPayload ||
      createHash('sha256').update(event.rawPayload).digest('hex') !== proof.orderDigest) return false;
  try {
    const order = JSON.parse(event.rawPayload);
    const line = order?.line_items?.[0];
    return String(order?.id) === proof.externalOrder && order.currency === 'TRY' &&
      order.total_price_set?.shop_money?.currency_code === 'TRY' &&
      Array.isArray(order.line_items) && order.line_items.length === 1 && String(line?.id) === proof.externalLine &&
      line.price_set?.shop_money?.currency_code === 'TRY' && line.price_set.shop_money.amount === '3399.00';
  } catch {
    return false;
  }
}

export async function verifyHistoricalRefundAuthority(
  tx: Prisma.TransactionClient, vendorId: string, adjustmentId: string,
) {
  if (vendorId !== proof.vendor || adjustmentId !== proof.adjustment) return null;
  const a = await tx.settlementRefundAdjustment.findUniqueOrThrow({
    where: { id: adjustmentId },
    include: {
      originalOrder: true, originalSettlementApproval: true, originalSettlementApprovalLine: true,
      refundRecord: { include: { lineItems: true, terminalEvidenceReviews: true } },
      refundFinanceLedgerEntry: { include: { vendorAllocation: true, payoutBatchLines: true } },
      applications: true, payoutOffsetClaims: true,
    },
  });
  const r = a.refundRecord;
  const ledger = a.refundFinanceLedgerEntry;
  const allocation = ledger.vendorAllocation;
  const line = a.originalSettlementApprovalLine;
  const approval = a.originalSettlementApproval;
  const reservation = a.applications.find(row => row.id === proof.application);
  if (a.vendorId !== vendorId || a.currencyCode !== 'TRY' || !a.createdBy ||
      a.createdAt.toISOString() !== proof.createdAt || a.originalOrderId !== proof.order ||
      (a.originalOrder.currency !== 'TRY' && a.originalOrder.currency !== null) ||
      a.originalOrder.sourceShopifyOrderId !== proof.externalOrder ||
      a.originalAmountMinor !== 299792 || a.amountMinor !== 299792 || a.blockedReason ||
      a.originalSettlementCommissionInvoiceId || a.originalSettlementApprovalId !== proof.approval ||
      approval?.vendorId !== vendorId || approval.currency !== 'TRY' || approval.status !== 'APPROVED' ||
      line?.id !== proof.line || line.settlementApprovalId !== approval.id || line.lineType !== 'SALE' ||
      line.financeLedgerEntryId !== proof.sale || line.amountMinor !== 339900 || line.commissionMinor !== 33990 ||
      line.commissionVatMinor !== 6118 || line.payableImpactMinor !== 299792) return null;
  if (r.id !== proof.refund || r.sourceShopifyOrderId !== proof.externalOrder ||
      r.sourceShopifyRefundId !== proof.externalRefund || r.vendorAllocationId !== proof.allocation ||
      r.status !== 'processed' || !r.amount?.equals(3399) || r.terminalEvidenceReviews.length ||
      ledger.id !== proof.ledger || ledger.entryType !== 'refund' || ledger.vendorId !== vendorId ||
      !ledger.amount.equals(3399) || ledger.voidedAt || ledger.supersededByLedgerId ||
      ledger.settlementHoldReason || ledger.payoutBatchLines.length || ledger.payoutStatus !== 'HOLD' || ledger.settlementStatus !== 'PENDING' ||
      allocation?.id !== proof.allocation || allocation.sourceShopifyOrderId !== proof.order ||
      allocation.originalVendorId !== vendorId || allocation.assignedVendorId !== vendorId ||
      a.payoutOffsetClaims.some(claim => claim.status !== 'RELEASED')) return null;
  if (!reservation || reservation.settlementApprovalId !== proof.draft ||
      reservation.settlementApprovalLineId !== proof.draftLine || reservation.amountMinor !== 262400 ||
      reservation.currencyCode !== 'TRY') return null;

  const [sale, sync, event, reviews, corrections] = await Promise.all([
    tx.financeLedgerEntry.findMany({
      where: { vendorAllocationId: proof.allocation, entryType: 'sale', voidedAt: null, supersededByLedgerId: null },
    }),
    tx.shopifyRefund.findUnique({ where: { id: proof.sync }, include: { lineItems: true } }),
    tx.webhookEvent.findUnique({ where: { id: proof.webhook },
      select: { status: true, topic: true, shopifyOrderId: true, payloadHash: true, rawPayload: true } }),
    tx.legacyRefundFinanceReview.count({ where: { OR: [
      { vendorAllocationId: proof.allocation }, { sourceShopifyRefundId: proof.externalRefund },
    ] } }),
    tx.financialCorrectionAuthority.count({ where: { vendorAllocationId: proof.allocation } }),
  ]);
  const original = sale[0];
  if (sale.length !== 1 || original.id !== proof.sale || original.vendorId !== vendorId ||
      original.settlementHoldReason || original.payoutStatus !== 'PENDING' || original.settledAt ||
      !original.amount.equals(3399) || !original.commissionPercentSnapshot?.equals(10) ||
      !original.commissionVatPercentSnapshot?.equals(18) ||
      calculateRefundOffsetAmounts({
        refundAmount: ledger.amount,
        commissionPercentSnapshot: ledger.commissionPercentSnapshot ?? original.commissionPercentSnapshot,
        commissionVatPercentSnapshot: ledger.commissionVatPercentSnapshot ?? original.commissionVatPercentSnapshot,
      }).vendorPayableReversalMinor !== a.originalAmountMinor || reviews || corrections) return null;

  const synced = sync?.lineItems[0];
  if (sync?.shopifyOrderId !== proof.order || sync.sourceShopifyOrderId !== proof.externalOrder ||
      sync.sourceShopifyRefundId !== proof.externalRefund || sync.lineItems.length !== 1 ||
      r.lineItems.length !== 1 || synced?.id !== proof.syncLine || synced.refundRecordId !== r.id ||
      synced.sourceLineItemId !== proof.externalLine || synced.sourceRefundLineItemId !== proof.externalRefundLine ||
      synced.quantity !== 1 || !synced.subtotal?.equals(3399)) return null;
  if (event?.status !== 'PROCESSED' || event.topic !== 'refunds/create' || event.shopifyOrderId !== proof.order ||
      event.payloadHash?.toLowerCase() !== proof.digest || !event.rawPayload ||
      createHash('sha256').update(event.rawPayload).digest('hex') !== proof.digest) return null;

  const missingCurrency = a.originalOrder.currency === null;
  if (missingCurrency && !await verifyOriginalOrderCurrency(tx)) return null;

  return {
    ...(missingCurrency ? { orderCurrencyEvidenceId: proof.orderWebhook, orderCurrencyDigest: proof.orderDigest } : {}),
    basis: 'VERIFIED_HISTORICAL_ADJUSTMENT_CREATION',
    establishedAt: proof.createdAt, adjustmentId, vendorId, originalSaleId: proof.sale,
    refundLedgerId: proof.ledger, refundRecordId: proof.refund, allocationId: proof.allocation,
    originalOrderId: proof.order, sourceShopifyRefundId: proof.externalRefund, webhookId: proof.webhook, webhookDigest: proof.digest,
  };
}
