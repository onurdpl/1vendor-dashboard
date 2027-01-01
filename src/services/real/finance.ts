import type { FinanceLegacyReference } from '../../../backend/src/modules/finance/financePresentation';
import {assertHistoryResponse,type HistoryReadQuery,type DebtEventHistoryPage,type DebtOffsetHistoryPage,type VendorDebtHistoryEvent} from '../../lib/api/contracts';
import {registryRequest,assertRegistryPage} from '../../lib/api/contracts';
import { apiClient } from '../../lib/api-client';
import { ApiError } from '../../lib/api/errors';
import type {
  FinanceDashboard,
  FinanceDashboardSummary,
  FinanceTransaction,
  FinanceTransactionReference,
  VendorDebtHistory,
  PayoutBatch,
  ReturnFinanceRecordsResponse,
  SettlementScheduleAutoDraftJobResponse,
  SettlementScheduleAutoDraftJobStatusResponse,
  SettlementScheduleCreateDraftsResponse,
  SettlementScheduleDryRunResponse,
  SettlementReplacementAssessmentResponse,
  SettlementReplacementDraftResponse,
  FinanceIntegrityAlertAcknowledgeResult,
  EconomicTransferRetryResult,
  FinanceIntegrityAlertRescanResult,
  FinanceIntegrityAlertResolveResult,
  TransferRecoveryDiagnostics,
  VendorFinancialProfile,
} from '../../lib/api/contracts';
import { formatCurrency } from './formatting';

type FinanceDashboardDto = {
  summary: {
    grossSales: string;
    refunds: string;
    netRevenue: string;
    platformFee: string;
    commissionVat?: string;
    shippingDeductions?: string;
    payoutEstimate: string;
    payoutStatus: string;
    pendingReviewBalance?: string;
    accruedBalance?: string;
    payableBalance?: string;
    heldBalance?: string;
    refundedBalance?: string;
    pendingSettlement?: string;
    vendorBalance?: string;
    outstandingVendorDebt?: string;
    netPayableAfterDebt?: string;
  };
  profile?: VendorFinancialProfile;
  payoutBatchSummary?: FinanceDashboard['payoutBatchSummary'];
  records: Array<{
    id: string;
    type: string;
    amount: string;
    status: string;
    payoutStatus?: string;
    description: string | null;
    relatedOrderId: string | null;
    relatedOrderNumber: string | null;
    relatedReturnId: string | null;
    relatedRefundId: string | null;
    createdAt: string;
    payoutCalculation?: FinanceTransaction['payoutCalculation'];
    settlement?: FinanceTransaction['settlement'];
    payoutBatch?: FinanceTransaction['payoutBatch'];
    settlementRefundAdjustments?: FinanceTransaction['settlementRefundAdjustments'];
    splitFinanceSummary?: FinanceTransaction['splitFinanceSummary'];
  }>;
};

type FinanceDashboardSummaryDto = {
  summary: Pick<FinanceDashboardDto['summary'], 'grossSales' | 'refunds' | 'netRevenue' | 'payoutEstimate'>;
  latestCompletedPayment?: {
    id: string;
    netAmount: string;
    currency: string;
    paidAt: string;
  } | null;
};

type ReturnFinanceRecordsResponseDto = {
  records: Array<{
    id: string;
    category: string;
    amount: number;
    status: string;
    date: string;
    settlementRefundAdjustments?: FinanceTransaction['settlementRefundAdjustments'];
  }>;
};

function mapTransactionCategory(type: string): FinanceTransaction['category'] {
  const normalized = type.trim().toLowerCase();
  if (normalized === 'refund') {
    return 'Refund';
  }
  if (normalized === 'payout') {
    return 'Payout';
  }
  if (normalized === 'fee' || normalized === 'adjustment') {
    return 'Adjustment';
  }
  return 'Invoice';
}

function mapTransactionStatus(status: string): FinanceTransaction['status'] {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'paid' || normalized === 'completed') {
    return 'Completed';
  }
  if (normalized === 'approved' || normalized === 'reconciled') {
    return 'Reconciled';
  }
  if (normalized === 'hold' || normalized === 'recorded' || normalized === 'synced') {
    return 'Recorded';
  }
  if (normalized === 'failed' || normalized === 'error') {
    return 'Failed';
  }
  return 'Pending';
}

function mapRecordStatusLabel(status: string): FinanceTransaction['status'] {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'processed' || normalized === 'settled' || normalized === 'completed' || normalized === 'posted') {
    return 'Completed';
  }
  if (normalized === 'hold' || normalized === 'recorded' || normalized === 'synced') {
    return 'Recorded';
  }
  if (normalized === 'verified' || normalized === 'reconciled') {
    return 'Reconciled';
  }
  if (normalized === 'failed' || normalized === 'error') {
    return 'Failed';
  }
  return mapTransactionStatus(status);
}

export const __financeStatusMapping = {
  mapTransactionStatus,
  mapRecordStatusLabel,
};

function readVendorRequestOptions(options: { vendorId?: string | null; signal?: AbortSignal; headers?: HeadersInit } = {}) {
  const requestOptions: { vendorId?: string; signal?: AbortSignal; headers?: HeadersInit } = {};
  if (options.vendorId) requestOptions.vendorId = options.vendorId;
  if (options.signal) requestOptions.signal = options.signal;
  if (options.headers) requestOptions.headers = options.headers;
  return Object.keys(requestOptions).length > 0 ? requestOptions : undefined;
}

export function mapFinanceRecords(records: FinanceDashboardDto['records']): FinanceTransaction[] {
  return records.map((record) => ({
      id: record.id,
      date: record.createdAt,
      description:
        record.description ??
        `Backend ${record.type} record${record.relatedOrderId ? ` for order ${record.relatedOrderId}` : ''}`,
      counterparty: record.relatedRefundId ?? record.relatedReturnId ?? record.relatedOrderId ?? 'Platform ledger',
      category: mapTransactionCategory(record.type),
      amount: formatCurrency(record.amount),
      status: mapRecordStatusLabel(record.status),
      payoutStatus: record.payoutStatus ?? record.status,
      shopifyOrderNumber: record.relatedOrderNumber ?? undefined,
      shopifyOrderId: record.relatedOrderId ?? undefined,
      shopifyRefundId: record.relatedRefundId ?? undefined,
      settlement: record.settlement,
      settlementRefundAdjustments: record.settlementRefundAdjustments ?? [],
      splitFinanceSummary: record.splitFinanceSummary ?? null,
      payoutBatch: record.payoutBatch
        ? {
            ...record.payoutBatch,
            netAmount: formatCurrency(record.payoutBatch.netAmount),
          }
        : null,
      payoutCalculation: record.payoutCalculation
        ? {
            grossAmount: formatCurrency(record.payoutCalculation.grossAmount),
            commission: formatCurrency(record.payoutCalculation.commission),
            commissionVat: formatCurrency(record.payoutCalculation.commissionVat),
            shippingDeduction: formatCurrency(record.payoutCalculation.shippingDeduction),
            shippingVatAmount: record.payoutCalculation.shippingVatAmount
              ? formatCurrency(record.payoutCalculation.shippingVatAmount)
              : undefined,
            shippingDeductionSource: record.payoutCalculation.shippingDeductionSource,
            shippingCostProvider: record.payoutCalculation.shippingCostProvider,
            shippingCostSnapshot: record.payoutCalculation.shippingCostSnapshot
              ? formatCurrency(record.payoutCalculation.shippingCostSnapshot)
              : record.payoutCalculation.shippingCostSnapshot,
            shippingCostStatus: record.payoutCalculation.shippingCostStatus,
            refundImpact: formatCurrency(record.payoutCalculation.refundImpact),
            estimatedPayout: formatCurrency(record.payoutCalculation.estimatedPayout),
            shippingApplied: record.payoutCalculation.shippingApplied,
            shippingMode: record.payoutCalculation.shippingMode,
            profileSource: record.payoutCalculation.profileSource,
            commissionPercent: record.payoutCalculation.commissionPercent,
            commissionVatPercent: record.payoutCalculation.commissionVatPercent,
          }
        : null,
    }));
}

export async function getFinanceTransactions(options: {
  createdFrom?:string; createdBefore?:string;
  vendorId?: string | null;
  search?: string;
  status?: string;
  category?: string;
  workflow?: string;
  cursor?: string | null;
  reference?: FinanceTransactionReference; legacyReferences?: FinanceLegacyReference[];
  signal?: AbortSignal;
}): Promise<{ vendorId: string; records: FinanceTransaction[]; hasNextPage: boolean; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (options.createdFrom) params.set('createdFrom',options.createdFrom);
  if (options.createdBefore) params.set('createdBefore',options.createdBefore);
  if (options.search) params.set('search', options.search);
  if (options.status && options.status !== 'all') params.set('status', options.status);
  if (options.category && options.category !== 'all') params.set('category', options.category);
  if (options.workflow && options.workflow !== 'all') params.set('workflow', options.workflow);
  if (options.cursor) params.set('cursor', options.cursor);
  if (options.reference) params.set(options.reference.type, options.reference.id);
  if (options.legacyReferences) params.set('legacyReferences', JSON.stringify(options.legacyReferences));
  const response = await apiClient.get<{
    vendorId: string; records: FinanceDashboardDto['records']; hasNextPage: boolean; nextCursor: string | null;
  }>(`/finance/transactions?${params.toString()}`, readVendorRequestOptions(options));
  return { ...response, records: mapFinanceRecords(response.records) };
}

export async function getFinanceRecordById(options: {
  vendorId: string; ledgerId: string; signal?: AbortSignal;
}): Promise<{ vendorId: string; record: FinanceTransaction | null }> {
  try {
    const response = await apiClient.get<{ vendorId: string; record: FinanceDashboardDto['records'][number] }>(
      `/finance/transactions/${encodeURIComponent(options.ledgerId)}`,
      readVendorRequestOptions(options),
    );
    return { vendorId: response.vendorId, record: mapFinanceRecords([response.record])[0] ?? null };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { vendorId: options.vendorId, record: null };
    }
    throw error;
  }
}

export async function getFinanceDashboard(options: { limit?: number; offset?: number; vendorId?: string | null; signal?: AbortSignal; headers?: HeadersInit } = {}): Promise<FinanceDashboard> {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.offset) params.set('offset', String(options.offset));
  const path = `/finance${params.size ? `?${params.toString()}` : ''}`;
  const requestOptions = readVendorRequestOptions(options);
  const response = await (requestOptions
    ? apiClient.get<FinanceDashboardDto>(path, requestOptions)
    : apiClient.get<FinanceDashboardDto>(path));
  return mapFinanceDashboardResponse(response);
}
export function mapFinanceDashboardResponse(response:FinanceDashboardDto):FinanceDashboard {
  const grossSales = formatCurrency(response.summary.grossSales);
  const refunds = formatCurrency(response.summary.refunds);
  const netRevenue = formatCurrency(response.summary.netRevenue);
  const platformFee = formatCurrency(response.summary.platformFee);
  const payoutEstimate = formatCurrency(response.summary.payoutEstimate);

  return {
    summary: {
      grossSales,
      refunds,
      netRevenue,
      platformFee,
      commissionVat: response.summary.commissionVat ? formatCurrency(response.summary.commissionVat) : undefined,
      shippingDeductions: response.summary.shippingDeductions
        ? formatCurrency(response.summary.shippingDeductions)
        : undefined,
      payoutEstimate,
      totalRevenue: grossSales,
      availableBalance: payoutEstimate,
      pendingPayouts: response.summary.pendingReviewBalance
        ? formatCurrency(response.summary.pendingReviewBalance)
        : payoutEstimate,
      refundsThisMonth: refunds,
      accruedBalance: response.summary.accruedBalance ? formatCurrency(response.summary.accruedBalance) : undefined,
      payableBalance: response.summary.payableBalance ? formatCurrency(response.summary.payableBalance) : undefined,
      heldBalance: response.summary.heldBalance ? formatCurrency(response.summary.heldBalance) : undefined,
      refundedBalance: response.summary.refundedBalance ? formatCurrency(response.summary.refundedBalance) : undefined,
      pendingSettlement: response.summary.pendingSettlement ? formatCurrency(response.summary.pendingSettlement) : undefined,
      vendorBalance: response.summary.vendorBalance ? formatCurrency(response.summary.vendorBalance) : undefined,
      outstandingVendorDebt: response.summary.outstandingVendorDebt
        ? formatCurrency(response.summary.outstandingVendorDebt)
        : undefined,
      netPayableAfterDebt: response.summary.netPayableAfterDebt
        ? formatCurrency(response.summary.netPayableAfterDebt)
        : undefined,
    },
    profile: response.profile,
    payoutBatchSummary: response.payoutBatchSummary
      ? {
          ...response.payoutBatchSummary,
          eligibleNetAmount: formatCurrency(response.payoutBatchSummary.eligibleNetAmount),
          outstandingDebtAmount: response.payoutBatchSummary.outstandingDebtAmount
            ? formatCurrency(response.payoutBatchSummary.outstandingDebtAmount)
            : undefined,
          debtOffsetPreviewAmount: response.payoutBatchSummary.debtOffsetPreviewAmount
            ? formatCurrency(response.payoutBatchSummary.debtOffsetPreviewAmount)
            : undefined,
          netEligibleAfterDebtOffset: response.payoutBatchSummary.netEligibleAfterDebtOffset
            ? formatCurrency(response.payoutBatchSummary.netEligibleAfterDebtOffset)
            : undefined,
          remainingDebtAfterPreview: response.payoutBatchSummary.remainingDebtAfterPreview
            ? formatCurrency(response.payoutBatchSummary.remainingDebtAfterPreview)
            : undefined,
          latestBatch: response.payoutBatchSummary.latestBatch
            ? {
                ...response.payoutBatchSummary.latestBatch,
                grossAmount: formatCurrency(response.payoutBatchSummary.latestBatch.grossAmount),
                commissionAmount: formatCurrency(response.payoutBatchSummary.latestBatch.commissionAmount),
                commissionVatAmount: formatCurrency(response.payoutBatchSummary.latestBatch.commissionVatAmount),
                shippingDeductionAmount: formatCurrency(response.payoutBatchSummary.latestBatch.shippingDeductionAmount),
                refundAmount: formatCurrency(response.payoutBatchSummary.latestBatch.refundAmount),
                payableBeforeDebtOffset: response.payoutBatchSummary.latestBatch.payableBeforeDebtOffset
                  ? formatCurrency(response.payoutBatchSummary.latestBatch.payableBeforeDebtOffset)
                  : undefined,
                outstandingDebtAmount: response.payoutBatchSummary.latestBatch.outstandingDebtAmount
                  ? formatCurrency(response.payoutBatchSummary.latestBatch.outstandingDebtAmount)
                  : undefined,
                debtOffsetAmount: response.payoutBatchSummary.latestBatch.debtOffsetAmount
                  ? formatCurrency(response.payoutBatchSummary.latestBatch.debtOffsetAmount)
                  : undefined,
                netAmount: formatCurrency(response.payoutBatchSummary.latestBatch.netAmount),
                remainingDebtAmount: response.payoutBatchSummary.latestBatch.remainingDebtAmount
                  ? formatCurrency(response.payoutBatchSummary.latestBatch.remainingDebtAmount)
                  : undefined,
              }
            : null,
        }
      : undefined,
    transactions: mapFinanceRecords(response.records),
  };
}

export async function getFinanceSummary(options: { vendorId?: string | null; signal?: AbortSignal; headers?: HeadersInit } = {}): Promise<FinanceDashboardSummary> {
  const requestOptions = readVendorRequestOptions(options);
  const response = await (requestOptions
    ? apiClient.get<FinanceDashboardSummaryDto>('/finance/summary', requestOptions)
    : apiClient.get<FinanceDashboardSummaryDto>('/finance/summary'));

  return {
    summary: {
      grossSales: formatCurrency(response.summary.grossSales),
      refunds: formatCurrency(response.summary.refunds),
      netRevenue: formatCurrency(response.summary.netRevenue),
      payoutEstimate: formatCurrency(response.summary.payoutEstimate),
    },
    latestCompletedPayment: response.latestCompletedPayment
      ? {
          ...response.latestCompletedPayment,
          netAmount: formatCurrency(response.latestCompletedPayment.netAmount, response.latestCompletedPayment.currency),
        }
      : null,
  };
}

export async function getFinanceProfile(options: { vendorId?: string | null; signal?: AbortSignal; headers?: HeadersInit } = {}): Promise<VendorFinancialProfile> {
  const requestOptions = readVendorRequestOptions(options);
  return requestOptions
    ? apiClient.get<VendorFinancialProfile>('/finance/profile', requestOptions)
    : apiClient.get<VendorFinancialProfile>('/finance/profile');
}

export async function getAdminVendorFinancialProfile(vendorId: string, options: { signal?: AbortSignal } = {}): Promise<VendorFinancialProfile> {
  return apiClient.get<VendorFinancialProfile>(`/admin/vendors/${encodeURIComponent(vendorId)}/financial-profile`, options);
}

export async function getVendorDebtHistory(options: { vendorId?: string | null; signal?: AbortSignal; headers?: HeadersInit } = {}): Promise<VendorDebtHistory> {
  const requestOptions = readVendorRequestOptions(options);
  return requestOptions
    ? apiClient.get<VendorDebtHistory>('/finance/vendor-debt-history', requestOptions)
    : apiClient.get<VendorDebtHistory>('/finance/vendor-debt-history');
}

export async function getReturnFinanceRecords(options: {
  shopifyRefundId?: string | null;
  shopifyOrderNumber?: string | number | null;
  vendorId?: string | null;
  signal?: AbortSignal;
  headers?: HeadersInit;
} = {}): Promise<ReturnFinanceRecordsResponse> {
  const params = new URLSearchParams();
  if (options.shopifyRefundId) params.set('shopifyRefundId', String(options.shopifyRefundId));
  if (options.shopifyOrderNumber) params.set('shopifyOrderNumber', String(options.shopifyOrderNumber));
  const path = `/finance/return-records${params.size ? `?${params.toString()}` : ''}`;
  const requestOptions = readVendorRequestOptions(options);
  const response = await (requestOptions
    ? apiClient.get<ReturnFinanceRecordsResponseDto>(path, requestOptions)
    : apiClient.get<ReturnFinanceRecordsResponseDto>(path));

  return {
    records: response.records.map((record) => ({
      id: record.id,
      category: mapTransactionCategory(record.category),
      amount: formatCurrency(record.amount),
      status: mapRecordStatusLabel(record.status),
      date: record.date,
      settlementRefundAdjustments: record.settlementRefundAdjustments ?? [],
    })),
  };
}

export async function updateVendorFinancialProfile(
  vendorId: string,
  input: {
    commissionPercent: number;
    commissionVatPercent: number;
    deductShippingEnabled: boolean;
    shippingMode: VendorFinancialProfile['shippingMode'];
    fixedShippingFee: number | null;
    settlementDelayDays: number;
    settlementFrequencyType: VendorFinancialProfile['settlementFrequencyType'];
    weeklySettlementDay: VendorFinancialProfile['weeklySettlementDay'];
    autoSettlementDraftEnabled: boolean;
    autoSettlementApproveEnabled: boolean;
    autoSettlementInvoiceEnabled: boolean;
  },
): Promise<VendorFinancialProfile> {
  return apiClient.put<VendorFinancialProfile>(`/admin/vendors/${encodeURIComponent(vendorId)}/financial-profile`, input);
}

export async function getSettlementScheduleDryRun(options: {
  runDate?: string | null;
  vendorId?: string | null;
  limit?: number | null;
  signal?: AbortSignal;
  headers?: HeadersInit;
} = {}): Promise<SettlementScheduleDryRunResponse> {
  const params = new URLSearchParams();
  if (options.runDate) params.set('runDate', options.runDate);
  if (options.vendorId) params.set('vendorId', options.vendorId);
  if (options.limit) params.set('limit', String(options.limit));
  const path = `/admin/finance/settlement-schedules/dry-run${params.size ? `?${params.toString()}` : ''}`;
  return apiClient.get<SettlementScheduleDryRunResponse>(path, {
    skipVendorContext: true,
    signal: options.signal,
    headers: options.headers,
  });
}

export function createSettlementScheduleDrafts(input: {
  runDate?: string | null;
  vendorId?: string | null;
  limit?: number | null;
  confirmAutoSettlementDrafts: true;
}): Promise<SettlementScheduleCreateDraftsResponse> {
  return apiClient.post<SettlementScheduleCreateDraftsResponse>(
    '/admin/finance/settlement-schedules/create-drafts',
    input,
    { skipVendorContext: true },
  );
}

export function getSettlementReplacementAssessment(originalId: string, vendorId: string): Promise<SettlementReplacementAssessmentResponse> {
  const path = `/admin/finance/settlement-approvals/${encodeURIComponent(originalId)}/replacement-assessment`;
  const params = new URLSearchParams({ vendorId });
  return apiClient.get<SettlementReplacementAssessmentResponse>(`${path}?${params}`, { skipVendorContext: true });
}

export function createSettlementReplacementDraft(originalId: string, input: {
  vendorId: string;
  requestId: string;
  reason: string;
  confirmCreateReplacementDraft: true;
}): Promise<SettlementReplacementDraftResponse> {
  return apiClient.post<SettlementReplacementDraftResponse>(
    `/admin/finance/settlement-approvals/${encodeURIComponent(originalId)}/replacement-draft`,
    input,
    { skipVendorContext: true },
  );
}

export function getSettlementScheduleAutoDraftJobStatus(options: {
  signal?: AbortSignal;
  headers?: HeadersInit;
} = {}): Promise<SettlementScheduleAutoDraftJobStatusResponse> {
  return apiClient.get<SettlementScheduleAutoDraftJobStatusResponse>(
    '/admin/finance/settlement-schedules/auto-draft-job-status',
    {
      skipVendorContext: true,
      signal: options.signal,
      headers: options.headers,
    },
  );
}

export function runSettlementScheduleAutoDraftJob(input: {
  runDate?: string | null;
  confirmScheduledSettlementAutoDraftJob: true;
}): Promise<SettlementScheduleAutoDraftJobResponse> {
  return apiClient.post<SettlementScheduleAutoDraftJobResponse>(
    '/admin/finance/settlement-schedules/run-auto-draft-job',
    input,
    { skipVendorContext: true },
  );
}

export function acknowledgeFinanceIntegrityAlert(
  alertId: string,
  input: { note: string },
): Promise<FinanceIntegrityAlertAcknowledgeResult> {
  return apiClient.post<FinanceIntegrityAlertAcknowledgeResult>(
    `/admin/finance-integrity/alerts/${encodeURIComponent(alertId)}/acknowledge`,
    input,
    { skipVendorContext: true },
  );
}

export function rescanFinanceIntegrityAlert(
  alertId: string,
  input: { dryRun?: boolean } = {},
): Promise<FinanceIntegrityAlertRescanResult> {
  return apiClient.post<FinanceIntegrityAlertRescanResult>(
    `/admin/finance-integrity/alerts/${encodeURIComponent(alertId)}/rescan`,
    input,
    { skipVendorContext: true },
  );
}

export function resolveFinanceIntegrityAlert(
  alertId: string,
  input: { note: string; confirmResolve: true },
): Promise<FinanceIntegrityAlertResolveResult> {
  return apiClient.post<FinanceIntegrityAlertResolveResult>(
    `/admin/finance-integrity/alerts/${encodeURIComponent(alertId)}/resolve`,
    input,
    { skipVendorContext: true },
  );
}

export function getTransferRecoveryDiagnostics(
  transferId: string,
  options: { signal?: AbortSignal; headers?: HeadersInit } = {},
): Promise<TransferRecoveryDiagnostics> {
  return apiClient.get<TransferRecoveryDiagnostics>(
    `/admin/finance-integrity/transfers/${encodeURIComponent(transferId)}/diagnostics`,
    {
      skipVendorContext: true,
      signal: options.signal,
      headers: options.headers,
    },
  );
}

export function retryEconomicTransfer(
  transferId: string,
  input: { note: string; confirmRetry: true },
): Promise<EconomicTransferRetryResult> {
  return apiClient.post<EconomicTransferRetryResult>(
    `/admin/finance-integrity/transfers/${encodeURIComponent(transferId)}/retry`,
    input,
    { skipVendorContext: true },
  );
}

export function preparePayoutBatch(vendorId: string, settlementId: string): Promise<import('../../lib/api/contracts').SettlementPaymentPreparation> {
  return apiClient.post('/admin/payout-batches/prepare', {vendorId, settlementId, requestId: crypto.randomUUID() });
}

export function attachShippingCost(input: {
  vendorId: string;
  financeLedgerEntryId: string;
  providerName: string;
  providerReference: string | null;
  shippingCost: number;
  shippingVatAmount: number | null;
  status: 'pending' | 'confirmed' | 'disputed' | 'ignored';
  sourceType: 'manual' | 'imported' | 'external_provider';
}) {
  return apiClient.post('/admin/shipping-costs', input);
}

/** Explicit scope; global Admin reads never inherit the current Vendor header. */
export async function getFinancePosition(scope:import('../../lib/api/contracts').FinancePositionScope,options:{signal?:AbortSignal}={}) {
  const {assertFinancePositionScope}=await import('../../lib/financePositionContract');
  const path=scope.audience==='ADMIN'
    ? `/admin/finance/position${scope.vendorId?`?vendorId=${encodeURIComponent(scope.vendorId)}`:''}`
    : '/finance/position';
  const data=await apiClient.get<import('../../lib/api/contracts').FinancePositionResponse>(path,{
    signal:options.signal,skipVendorContext:scope.audience==='ADMIN',
    ...(scope.audience==='VENDOR'?{vendorId:scope.vendorId}:{}),
  });
  return assertFinancePositionScope(data,scope);
}

export async function getSettlementRegistry(vendorId:string,options:{signal?:AbortSignal;query?:import('../../lib/api/contracts').RegistryQuery&{cursor?:string}}={}){
 const request=registryRequest('settlements',options.query);
 const data=await apiClient.get<import('../../lib/api/contracts').SettlementRegistry>('/finance/settlements?'+request.params,{vendorId,signal:options.signal});
 if(data.version!==1||data.vendorId!==vendorId||!Array.isArray(data.settlements)||data.settlements.some(s=>s.vendorId!==vendorId))throw new Error('Settlement registry scope mismatch.');
 assertRegistryPage(data.page,data.coverage,data.settlements.length,request);if(new Set(data.settlements.map(s=>s.settlementId)).size!==data.settlements.length)throw new Error('Duplicate registry identity.');
 return data;
}
export async function getSettlementDetail(vendorId:string,id:string,options:{signal?:AbortSignal}={}){
 const data=await apiClient.get<import('../../lib/api/contracts').SettlementOrderDetail>(`/finance/settlements/${encodeURIComponent(id)}`,{vendorId,signal:options.signal});
 if(data.version!==1||data.vendorId!==vendorId||data.settlementId!==id||!Array.isArray(data.orders)||!Array.isArray(data.applications)||!Array.isArray(data.directRefunds))throw new Error('Settlement detail scope mismatch.');
 return data;
}

export async function getFinancialSources(vendorId:string,audience:'ADMIN'|'VENDOR',options:{signal?:AbortSignal;query?:import('../../lib/api/contracts').RegistryQuery&{cursor?:string}}={}){
 const request=registryRequest('sources',options.query);
 const data=await apiClient.get<import('../../lib/api/contracts').FinancialSourceRegistry>('/finance/obligations?'+request.params,{vendorId,signal:options.signal});
 if(data.version!==1||data.scope.vendorId!==vendorId||data.scope.audience!==audience||!Array.isArray(data.sources)||data.sources.some(s=>s.amounts.vendorId!==vendorId||s.currency!==s.amounts.currency||s.reference.type!==s.amounts.reference.type||s.reference.id!==s.amounts.reference.id))throw new Error('Financial source registry scope mismatch.');
 assertRegistryPage(data.page,data.coverage,data.sources.length,request);if(data.coverage.totalSourceRecords!==data.page.totalRecords||new Set(data.sources.map(s=>JSON.stringify(s.reference))).size!==data.sources.length)throw new Error('Source registry count/identity mismatch.');
 return data;
}
export async function getFinancialSource(vendorId:string,audience:'ADMIN'|'VENDOR',type:import('../../lib/api/contracts').FinancialSourceType,id:string,options:{signal?:AbortSignal}={}){
 const data=await apiClient.get<import('../../lib/api/contracts').FinancialSourceHistoryDetail>(`/finance/obligations/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,{vendorId,signal:options.signal});
 if(data.version!==1||data.scope.vendorId!==vendorId||data.scope.audience!==audience||data.reference.type!==type||data.reference.id!==id||data.amounts.vendorId!==vendorId||data.amounts.currency!==data.currency||data.amounts.reference.type!==type||data.amounts.reference.id!==id)throw new Error('Financial source detail scope mismatch.');
 return data;
}

export async function getDebtHistoryPage(vendorId:string,audience:'ADMIN'|'VENDOR',view:'events'|'offsets',filters:HistoryReadQuery,signal?:AbortSignal){const query={q:'',...filters,pagination:'keyset',view};const data=await apiClient.get<DebtEventHistoryPage|DebtOffsetHistoryPage>('/finance/vendor-debt-history?'+new URLSearchParams(query),{vendorId,signal});const rows='events'in data?data.events:data.offsets;assertHistoryResponse(data,vendorId,audience,query,rows.length);if('events'in data&&data.events.some(e=>e.vendorId!==vendorId))throw Error('Debt event scope mismatch.');return data;}
export async function getDebtHistoryEvent(vendorId:string,id:string,signal?:AbortSignal){const data=await apiClient.get<{scope:{vendorId:string};event:Omit<VendorDebtHistoryEvent,'offsetHistory'>}>('/finance/vendor-debt-history/'+encodeURIComponent(id),{vendorId,signal});if(data.scope.vendorId!==vendorId||data.event.vendorId!==vendorId||data.event.id!==id)throw Error('Debt event detail scope mismatch.');return data;}


function assertJobInspectionPage<T>(page: import('../../lib/api/contracts').ScheduledJobHistoryPage<T>) {
  const c=page?.coverage;
  if(page?.readOnly!==true || !Array.isArray(page.records) || !c || c.pageSize!==50 || c.returnedRecords!==page.records.length ||
    page.records.length>50 || !Number.isSafeInteger(c.knownRecords) || c.knownRecords<page.records.length || typeof c.available!=='boolean' || typeof c.hasNextPage!=='boolean' ||
    c.hasNextPage!==Boolean(c.nextCursor) || c.nextCursor!==null&&typeof c.nextCursor!=='string' ||
    c.available&&(!Number.isSafeInteger(c.totalRecords)||c.totalRecords!<page.records.length) ||
    !c.available&&c.totalRecords!==null) throw new Error('Recorded job inspection response could not be verified.');
  return page;
}
export async function getScheduledJobHistory(options:{cursor?:string;signal?:AbortSignal}={}) {
  const query=new URLSearchParams();if(options.cursor)query.set('cursor',options.cursor);
  return assertJobInspectionPage(await apiClient.get<import('../../lib/api/contracts').ScheduledJobHistoryPage<import('../../lib/api/contracts').ScheduledJobRunRecord>>(
    '/admin/finance/settlement-schedules/auto-draft-job-runs'+(query.size?'?'+query:''),{skipVendorContext:true,signal:options.signal}));
}
export async function getScheduledJobHistoryDetail(id:string,options:{signal?:AbortSignal}={}) {
  const value=await apiClient.get<import('../../lib/api/contracts').ScheduledJobHistoryDetail>(
    '/admin/finance/settlement-schedules/auto-draft-job-runs/'+encodeURIComponent(id),{skipVendorContext:true,signal:options.signal});
  if(value?.readOnly!==true||value.run?.id!==id)throw new Error('Recorded JobRun identity mismatch.');return value;
}
export async function getScheduledJobEvidence(id:string,kind:import('../../lib/api/contracts').ScheduledJobEvidenceKind,options:{cursor?:string;signal?:AbortSignal}={}) {
  const query=new URLSearchParams({kind});if(options.cursor)query.set('cursor',options.cursor);
  const value=await apiClient.get<import('../../lib/api/contracts').ScheduledJobEvidencePage>(
    '/admin/finance/settlement-schedules/auto-draft-job-runs/'+encodeURIComponent(id)+'/evidence?'+query,{skipVendorContext:true,signal:options.signal});
  if(value?.jobRunId!==id||value.kind!==kind)throw new Error('Recorded evidence identity mismatch.');
  assertJobInspectionPage(value);return value;
}

export async function getPaymentRegistry(vendorId:string,audience:'ADMIN'|'VENDOR',query:import('../../lib/api/contracts').HistoryReadQuery,signal?:AbortSignal){
 const request={q:'',status:'all',...query,pagination:'keyset'};
 const data=await apiClient.get<import('../../lib/api/contracts').PaymentHistoryRegistry>('/finance/payments?'+new URLSearchParams(request),{vendorId,signal});
 const {assertHistoryResponse}=await import('../../lib/api/contracts');assertHistoryResponse(data,vendorId,audience,request,data.items.length);
 if(data.version!==1||!data.readOnly||new Set(data.items.map(x=>x.id)).size!==data.items.length||data.items.some(x=>x.vendorId!==vendorId))throw Error('Payment registry identity mismatch.');return data;
}
export async function getPaymentEvidence(vendorId:string,audience:'ADMIN'|'VENDOR',id:string,signal?:AbortSignal){
 const data=await apiClient.get<import('../../lib/api/contracts').PaymentEvidence>('/finance/payments/'+encodeURIComponent(id),{vendorId,signal});
 if(data.version!==1||!data.readOnly||data.id!==id||data.vendorId!==vendorId||data.scope.vendorId!==vendorId||data.scope.audience!==audience||audience==='VENDOR'&&data.admin!==undefined)throw Error('Payment evidence scope mismatch.');return data;
}
