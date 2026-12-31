import { matchesFinanceLegacyReferences } from '../../../backend/src/modules/finance/financePresentation';
import type { FinanceLegacyReference } from '../../../backend/src/modules/finance/financePresentation';
import { runtimeServices } from '../../services/runtime-services';
import { apiClient } from '../api-client';
import type {
  SettlementScheduleAutoDraftJobResponse,
  SettlementScheduleAutoDraftJobStatusResponse,
  SettlementScheduleCreateDraftsResponse,
  SettlementScheduleDryRunResponse,
  SettlementReplacementAssessmentResponse,
  SettlementReplacementDraftResponse,
  VendorDebtHistory,
  VendorFinancialProfile,
} from './contracts';
import type { FinanceTransactionReference } from './contracts';

export function getFinanceDashboard(options: { vendorId?: string | null; signal?: AbortSignal } = {}) {
  return runtimeServices.finance.dashboard(options.vendorId ?? undefined, { signal: options.signal });
}

export function getFinanceTransactions(options: {
  vendorId?: string | null; search?: string; status?: string; category?: string; createdFrom?:string; createdBefore?:string;
  workflow?: string; cursor?: string | null; reference?: FinanceTransactionReference; legacyReferences?: FinanceLegacyReference[];
  audience: 'admin' | 'vendor'; signal?: AbortSignal;
}) {
  return runtimeServices.finance.transactions(options.vendorId ?? undefined, options);
}

export function getFinanceRecordById(options: { vendorId: string; ledgerId: string; signal?: AbortSignal }) {
  return runtimeServices.finance.recordById(options.vendorId, options.ledgerId, { signal: options.signal });
}

export function getFinanceProfile(options: { vendorId?: string | null; signal?: AbortSignal } = {}) {
  return runtimeServices.finance.profile(options.vendorId ?? undefined, { signal: options.signal });
}

export function getAdminVendorFinancialProfile(vendorId: string, options: { signal?: AbortSignal } = {}) {
  return runtimeServices.finance.adminProfile(vendorId, { signal: options.signal });
}

export function getVendorDebtHistory(options: { vendorId?: string | null; signal?: AbortSignal } = {}): Promise<VendorDebtHistory> {
  return runtimeServices.finance.vendorDebtHistory(options.vendorId ?? undefined, { signal: options.signal });
}

export function getPayoutOffsetObligations(options: { signal?: AbortSignal } = {}) {
  return apiClient.get<{
    vendorId: string; currency: string; status: 'VERIFIED' | 'BLOCKED' | 'UNKNOWN';
    outstandingRefundAmount: string | null; outstandingDebtAmount: string | null;
    reservedRefundAmount: string | null; reservedDebtAmount: string | null;
    availableAfterReservationsRefundAmount: string | null;
    availableAfterReservationsDebtAmount: string | null;
  }>('/finance/payout-offset-obligations', { signal: options.signal });
}

export function getReturnFinanceRecords(options: {
  shopifyRefundId?: string | null;
  shopifyOrderNumber?: string | number | null;
  vendorId?: string | null;
  signal?: AbortSignal;
} = {}) {
  return runtimeServices.finance.returnRecords(
    {
      shopifyRefundId: options.shopifyRefundId,
      shopifyOrderNumber: options.shopifyOrderNumber,
      vendorId: options.vendorId,
    },
    { signal: options.signal },
  );
}

export function updateVendorFinancialProfile(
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
) {
  return runtimeServices.finance.updateProfile(vendorId, input);
}

export function getSettlementScheduleDryRun(options: {
  runDate?: string | null;
  vendorId?: string | null;
  limit?: number | null;
  signal?: AbortSignal;
} = {}): Promise<SettlementScheduleDryRunResponse> {
  return runtimeServices.finance.settlementScheduleDryRun(options, { signal: options.signal });
}

export function createSettlementScheduleDrafts(input: {
  runDate?: string | null;
  vendorId?: string | null;
  limit?: number | null;
  confirmAutoSettlementDrafts: true;
}): Promise<SettlementScheduleCreateDraftsResponse> {
  return runtimeServices.finance.createSettlementScheduleDrafts(input);
}

export function getSettlementReplacementAssessment(originalId: string, vendorId: string): Promise<SettlementReplacementAssessmentResponse> {
  return runtimeServices.finance.settlementReplacementAssessment(originalId, vendorId);
}

export function createSettlementReplacementDraft(originalId: string, input: {
  vendorId: string;
  requestId: string;
  reason: string;
  confirmCreateReplacementDraft: true;
}): Promise<SettlementReplacementDraftResponse> {
  return runtimeServices.finance.createSettlementReplacementDraft(originalId, input);
}

export function getSettlementScheduleAutoDraftJobStatus(options: {
  signal?: AbortSignal;
} = {}): Promise<SettlementScheduleAutoDraftJobStatusResponse> {
  return runtimeServices.finance.settlementScheduleAutoDraftJobStatus({ signal: options.signal });
}

export function runSettlementScheduleAutoDraftJob(input: {
  runDate?: string | null;
  confirmScheduledSettlementAutoDraftJob: true;
}): Promise<SettlementScheduleAutoDraftJobResponse> {
  return runtimeServices.finance.runSettlementScheduleAutoDraftJob(input);
}

export function acknowledgeFinanceIntegrityAlert(alertId: string, input: { note: string }) {
  return runtimeServices.finance.acknowledgeFinanceIntegrityAlert(alertId, input);
}

export function rescanFinanceIntegrityAlert(alertId: string, input: { dryRun?: boolean } = {}) {
  return runtimeServices.finance.rescanFinanceIntegrityAlert(alertId, input);
}

export function resolveFinanceIntegrityAlert(alertId: string, input: { note: string; confirmResolve: true }) {
  return runtimeServices.finance.resolveFinanceIntegrityAlert(alertId, input);
}

export function getTransferRecoveryDiagnostics(transferId: string, options: { signal?: AbortSignal } = {}) {
  return runtimeServices.finance.getTransferRecoveryDiagnostics(transferId, options);
}

export function retryEconomicTransfer(transferId: string, input: { note: string; confirmRetry: true }) {
  return runtimeServices.finance.retryEconomicTransfer(transferId, input);
}

export function preparePayoutBatch(vendorId: string, settlementId: string) {
  return runtimeServices.finance.preparePayoutBatch(vendorId, settlementId);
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
  return runtimeServices.finance.attachShippingCost(input);
}

export function getFinancePosition(scope:import('./contracts').FinancePositionScope,options:{signal?:AbortSignal}={}) {
  return runtimeServices.finance.position(scope,options);
}

export function getSettlementRegistry(vendorId:string,options:{signal?:AbortSignal;query?:import('./contracts').RegistryQuery&{cursor?:string}}={}){return runtimeServices.finance.settlements(vendorId,options);}
export function getSettlementDetail(vendorId:string,id:string,options:{signal?:AbortSignal}={}):Promise<import('./contracts').SettlementOrderDetail>{return runtimeServices.finance.settlement(vendorId,id,options);}

export function getFinancialSources(vendorId:string,audience:'ADMIN'|'VENDOR',options:{signal?:AbortSignal;query?:import('./contracts').RegistryQuery&{cursor?:string}}={}){return runtimeServices.finance.sources(vendorId,audience,options);}
export function getFinancialSource(vendorId:string,audience:'ADMIN'|'VENDOR',type:import('./contracts').FinancialSourceType,id:string,options:{signal?:AbortSignal}={}){return runtimeServices.finance.source(vendorId,audience,type,id,options);}

export const getDebtHistoryPage=(vendorId:string,audience:'ADMIN'|'VENDOR',view:'events'|'offsets',query:import('./contracts').HistoryReadQuery,signal?:AbortSignal)=>runtimeServices.finance.debtHistoryPage(vendorId,audience,view,query,{signal});
export const getDebtHistoryEvent=(vendorId:string,id:string,signal?:AbortSignal)=>runtimeServices.finance.debtHistoryEvent(vendorId,id,{signal});

/** Complete related-record retrieval for one verified Order, not a Vendor-wide history download. */
export async function getOrderFinanceRecords(options: {
  vendorId: string; sourceShopifyOrderId: string; audience: 'admin' | 'vendor'; signal?: AbortSignal;
}) {
  if (!options.vendorId.trim() || !options.sourceShopifyOrderId.trim()) throw new Error('Exact Order and Vendor scope are required.');
  const records: import('./contracts').FinanceTransaction[] = [];
  const cursors = new Set<string>();
  const identities = new Set<string>();
  let cursor: string | null = null;
  do {
    if (options.signal?.aborted) throw new DOMException('Order finance request aborted.', 'AbortError');
    const page = await getFinanceTransactions({ vendorId: options.vendorId, audience: options.audience,
      reference: { type: 'sourceShopifyOrderId', id: options.sourceShopifyOrderId }, cursor, signal: options.signal });
    if (page.vendorId !== options.vendorId) throw new Error('Order finance Vendor scope mismatch.');
    for (const record of page.records) {
      if (identities.has(record.id)) throw new Error('Order finance traversal repeated a record.');
      identities.add(record.id); records.push(record);
    }
    if (!page.hasNextPage) break;
    if (!page.nextCursor || cursors.has(page.nextCursor)) throw new Error('Order finance continuation is invalid.');
    cursors.add(page.nextCursor); cursor = page.nextCursor;
  } while (true);
  if (options.signal?.aborted) throw new DOMException('Order finance request aborted.', 'AbortError');
  return { vendorId: options.vendorId, records };
}

/** Complete candidate-only discovery. Never decide uniqueness from a partial traversal. */
export async function getFinanceReferenceCandidates(options: {
  vendorId: string; aliases: FinanceLegacyReference[]; audience: 'admin' | 'vendor'; signal?: AbortSignal;
}) {
  if (!options.vendorId.trim() || !options.aliases.length || options.aliases.some(a =>
    !['ledger','refund','order','shopifyOrder'].includes(a.type) || !a.value.trim() || a.value.length > 200)) {
    throw new Error('Valid financial references and Vendor scope are required.');
  }
  const records: import('./contracts').FinanceTransaction[] = [];
  const cursors = new Set<string>();
  const identities = new Set<string>();
  let cursor: string | null = null;
  do {
    if (options.signal?.aborted) throw new DOMException('Reference lookup aborted.', 'AbortError');
    const page = await getFinanceTransactions({vendorId:options.vendorId, audience:options.audience,
      legacyReferences:options.aliases, cursor, signal:options.signal});
    if (page.vendorId !== options.vendorId || !Array.isArray(page.records) || typeof page.hasNextPage !== 'boolean') {
      throw new Error('Financial reference verification failed.');
    }
    for (const record of page.records) {
      if (!record.id || identities.has(record.id) || !matchesFinanceLegacyReferences(record, options.aliases)) throw new Error('Financial reference traversal returned an invalid identity.');
      identities.add(record.id); records.push(record);
    }
    if (!page.hasNextPage) {
      if (page.nextCursor) throw new Error('Financial reference continuation is invalid.');
      break;
    }
    if (!page.nextCursor || cursors.has(page.nextCursor)) throw new Error('Financial reference continuation is invalid.');
    cursors.add(page.nextCursor); cursor = page.nextCursor;
  } while (true);
  if (options.signal?.aborted) throw new DOMException('Reference lookup aborted.', 'AbortError');
  return {vendorId:options.vendorId, records};
}

export const getScheduledJobHistory=(options:{cursor?:string;signal?:AbortSignal}={})=>runtimeServices.finance.scheduledJobHistory(options);
export const getScheduledJobHistoryDetail=(id:string,options:{signal?:AbortSignal}={})=>runtimeServices.finance.scheduledJobHistoryDetail(id,options);
export const getScheduledJobEvidence=(id:string,kind:import('./contracts').ScheduledJobEvidenceKind,options:{cursor?:string;signal?:AbortSignal}={})=>runtimeServices.finance.scheduledJobEvidence(id,kind,options);

export const getPaymentRegistry=(vendorId:string,audience:'ADMIN'|'VENDOR',query:import('./contracts').HistoryReadQuery,signal?:AbortSignal)=>runtimeServices.finance.payments(vendorId,audience,query,signal);
export const getPaymentEvidence=(vendorId:string,audience:'ADMIN'|'VENDOR',id:string,signal?:AbortSignal)=>runtimeServices.finance.payment(vendorId,audience,id,signal);
