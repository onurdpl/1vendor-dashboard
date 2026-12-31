import {assertHistoryResponse,type PaymentHistoryPage,type HistoryReadQuery} from '../../lib/api/contracts';
import {mapFinanceDashboardResponse} from '../../services/real/finance';
import { apiClient } from '../../lib/api-client';
import { getFinanceDashboard } from '../../lib/api/finance';
import type { FinanceDashboard, PayoutBatch, PayoutBatchStatus } from '../../lib/api/contracts';

export type { FinanceDashboard, PayoutBatch, PayoutBatchStatus } from '../../lib/api/contracts';

export type PayoutOffsetObligations = {
  vendorId: string;
  currency: string;
  status: 'VERIFIED' | 'BLOCKED' | 'UNKNOWN';
  outstandingRefundAmount: string | null;
  outstandingDebtAmount: string | null;
  reservedRefundAmount: string | null;
  reservedDebtAmount: string | null;
  availableAfterReservationsRefundAmount: string | null;
  availableAfterReservationsDebtAmount: string | null;
  reasons: string[];
  writesPerformed: false;
};

export function getR1PayoutStatus(signal?: AbortSignal) {
  return apiClient.get<{ enabled: boolean }>('/admin/finance/r1-payout-status', { signal });
}

export function getAdminPayoutOffsetObligations(vendorId: string, signal?: AbortSignal) {
  return apiClient.get<PayoutOffsetObligations>(
    `/admin/finance/r1-payout-obligations/${encodeURIComponent(vendorId)}`, { signal },
  );
}

export function listPayoutBatches(input: { vendorId?: string | null; signal?: AbortSignal } = {}) {
  const params = new URLSearchParams();
  if (input.vendorId?.trim()) {
    params.set('vendorId', input.vendorId.trim());
  }
  const query = params.toString();
  return apiClient.get<PayoutBatch[]>(`/admin/payout-batches${query ? `?${query}` : ''}`, {
    signal: input.signal,
  });
}

export function getPaymentPreparationReadiness(input: { vendorId?: string | null; signal?: AbortSignal } = {}) {
  const vendorId = input.vendorId?.trim();
  if (!vendorId) {
    return Promise.resolve(null as FinanceDashboard | null);
  }
  return getFinanceDashboard({ vendorId, signal: input.signal });
}

export function preparePayoutBatch(vendorId: string, settlementId: string, requestId?: string) {
  return apiClient.post<import('../../lib/api/contracts').SettlementPaymentPreparation>('/admin/payout-batches/prepare', { vendorId, settlementId, ...(requestId ? { requestId } : {}) });
}

export function markPayoutBatchReview(batchId: string) {
  return apiClient.post<PayoutBatch>(`/admin/payout-batches/${encodeURIComponent(batchId)}/mark-review`, {});
}

export function markPayoutBatchPaid(
  batchId: string,
  input: { eftDeclaredAt?: string | null; eftAmountMinor?: number; reconciliation?: {confirmExecutedToFrozenDestination:true;amountMinor:number;currency:string;reason:string}; paymentReference?: string | null; internalNote?: string | null } = {},
) {
  const paymentReference = input.paymentReference?.trim();
  const internalNote = input.internalNote?.trim();
  return apiClient.post<PayoutBatch>(`/admin/payout-batches/${encodeURIComponent(batchId)}/mark-paid`, {
    paidAt: new Date().toISOString(),
    ...(input.eftDeclaredAt ? { eftDeclaredAt: input.eftDeclaredAt } : {}),
    ...(input.eftAmountMinor !== undefined ? { eftAmountMinor: input.eftAmountMinor } : {}),
    ...(input.reconciliation ? { reconciliation:input.reconciliation } : {}),
    ...(paymentReference ? { paymentReference } : {}),
    ...(internalNote ? { internalNote } : {}),
  });
}

export function cancelR1ReviewPayout(batchId: string, reason: string) {
  return apiClient.post<PayoutBatch>(`/admin/payout-batches/${encodeURIComponent(batchId)}/r1-cancel-review`, {
    reason, confirmEftNotSent: true,
  });
}

export function completeR1CashlessPayout(batchId: string, reason: string) {
  return apiClient.post<PayoutBatch>(`/admin/payout-batches/${encodeURIComponent(batchId)}/r1-complete-cashless`, {
    reason, confirmCashlessCompletion: true, confirmEftNotSent: true,
  });
}

export function cancelPayoutBatch(batchId: string, evidence?: {reason:string; confirmEftNotSent?:boolean}) {
  return apiClient.post<PayoutBatch>(`/admin/payout-batches/${encodeURIComponent(batchId)}/cancel`, evidence ?? {});
}

export function isPaymentBatchStatus(value: string): value is PayoutBatchStatus {
  return ['draft', 'review', 'approved', 'cancelled', 'execution_pending', 'paid', 'paid_placeholder'].includes(value);
}

export type PayoutPreparationFailure = {
  id: string;
  historicalVendorId: string;
  occurredAt: string;
  classification: string;
  correlationReference: string | null;
  recoveryGuidance: string;
  status: 'OPEN' | 'RESOLVED';
};
export type PayoutPreparationFailureDetail = PayoutPreparationFailure & {
  events: Array<{ fromStatus: 'OPEN'; toStatus: 'RESOLVED'; actorId: string; reason: string; resolvedAt: string }>;
};
export type PayoutPreparationFailurePage = { items: PayoutPreparationFailure[]; nextCursor: string | null };

export function listPayoutPreparationFailures(input: { vendorId?: string; cursor?: string; signal?: AbortSignal }) {
  const params = new URLSearchParams();
  if (input.vendorId) params.set('vendorId', input.vendorId);
  if (input.cursor) params.set('cursor', input.cursor);
  return apiClient.get<PayoutPreparationFailurePage>(`/admin/payout-preparation-failures?${params}`, { signal: input.signal });
}

export function getPayoutPreparationFailure(id: string, vendorId?: string, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (vendorId) params.set('vendorId', vendorId);
  return apiClient.get<PayoutPreparationFailureDetail>(`/admin/payout-preparation-failures/${encodeURIComponent(id)}?${params}`, { signal });
}


export function resolvePayoutPreparationFailure(id: string, reason: string, signal?: AbortSignal) {
  return apiClient.post<PayoutPreparationFailureDetail>(
    `/admin/payout-preparation-failures/${encodeURIComponent(id)}/resolve`, { reason }, { signal },
  );
}

export async function listPayoutHistory(input:{vendorId:string;query:HistoryReadQuery;signal?:AbortSignal}):Promise<PaymentHistoryPage>{
 const query={...input.query,pagination:'keyset',vendorId:input.vendorId};const data=await apiClient.get<Omit<PaymentHistoryPage,'ready'>&{ready:Parameters<typeof mapFinanceDashboardResponse>[0]|null}>('/admin/payout-batches?'+new URLSearchParams(query),{signal:input.signal});
 assertHistoryResponse(data,input.vendorId,'ADMIN',query,data.items.length+Number(Boolean(data.ready)));if(new Set(data.items.map(r=>r.id)).size!==data.items.length)throw Error('Duplicate history identity.');if(data.ready?.payoutBatchSummary?.latestBatch&&data.ready.payoutBatchSummary.latestBatch.vendorId!==input.vendorId)throw Error('Readiness payment does not match the selected Vendor.');if(data.items.some(r=>r.vendorId!==input.vendorId))throw Error('Payment history row scope mismatch.');return {...data,ready:data.ready?mapFinanceDashboardResponse(data.ready):null};
}
export async function getPaymentHistoryDetail(vendorId:string,id:string,signal?:AbortSignal){const data=await apiClient.get<PayoutBatch>('/admin/payout-batches/'+encodeURIComponent(id),{signal});if(data.vendorId!==vendorId||data.id!==id)throw Error('Payment detail scope mismatch.');return data;}

export {getPaymentEvidence} from '../../lib/api/finance';
