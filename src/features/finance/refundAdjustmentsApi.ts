import {assertHistoryResponse,type RefundHistoryPage,type HistoryReadQuery} from '../../lib/api/contracts';
import { apiClient } from '../../lib/api-client';

export type RefundAdjustmentStatus = 'pending' | 'partially_applied' | 'applied' | 'blocked' | 'cancelled';

export type RefundAdjustmentApplication = {
  id: string;
  settlementApprovalId: string;
  settlementApprovalLineId: string;
  amountMinor: number;
  currencyCode: string;
  status: 'active' | 'cancelled';
  createdAt: string;
  updatedAt: string;
};

export type RefundAdjustmentEvent = {
  id: string;
  eventType: 'created' | 'partially_applied' | 'applied' | 'application_cancelled' | 'adjustment_cancelled';
  createdAt: string;
  metadataJson?: unknown;
};

export type RefundAdjustmentRecord = {
  id: string;
  refundRecordId: string;
  refundFinanceLedgerEntryId: string;
  vendorId: string;
  originalOrderId: string;
  originalSettlementApprovalId: string | null;
  originalSettlementApprovalLineId: string | null;
  originalSettlementCommissionInvoiceId: string | null;
  status: RefundAdjustmentStatus;
  amountMinor: number;
  originalAmountMinor: number;
  appliedAmountMinor: number;
  remainingAmountMinor: number;
  currencyCode: string;
  reason: string;
  createdAt: string;
  updatedAt: string;
  appliedSettlementApprovalId: string | null;
  appliedSettlementApprovalLineId: string | null;
  blockedReason: string | null;
  createdBy: string | null;
  applications: RefundAdjustmentApplication[];
  events: RefundAdjustmentEvent[];
  references?: {
    orderLabel: string;
    refundLabel: string;
    originalSettlementLabel: string | null;
    originalCommissionInvoiceLabel: string | null;
  };
};

export type RefundAdjustmentsListResponse = {
  ok: true;
  writesPerformed: false;
  count: number;
  statuses: Partial<Record<RefundAdjustmentStatus, number>>;
  records: RefundAdjustmentRecord[];
};

export function listRefundAdjustments(input: { vendorId?: string | null; signal?: AbortSignal } = {}) {
  const params = new URLSearchParams();
  if (input.vendorId?.trim()) {
    params.set('vendorId', input.vendorId.trim());
  }
  const query = params.toString();
  return apiClient.get<RefundAdjustmentsListResponse>(
    `/admin/finance/refund-adjustments${query ? `?${query}` : ''}`,
    { signal: input.signal },
  );
}

export type TerminalRefundReview = {
  type: 'terminal_conflict';
  id: string;
  status: TerminalRefundReviewStatus;
  resolutionOutcome: TerminalRefundReviewResolutionOutcome | null;
  sourceShopifyRefundId: string;
  sourceShopifyOrderId: string;
  vendorAllocationId: string;
  economicVendorId: string;
  vendorName: string | null;
  terminalRefundFinanceLedgerEntryId: string;
  storedEvidenceSnapshotId: string | null;
  conflictCategory: string;
  storedEvidenceHash: string | null;
  incomingEvidenceHash: string | null;
  occurrenceCount: number;
  firstObservedAt: string;
  lastObservedAt: string;
  createdAt: string;
  updatedAt: string;
  acceptedRecordedAmount: string;
  acceptedRecordedCurrency: string | null;
};

export type TerminalRefundReviewStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
export type TerminalRefundReviewResolutionOutcome =
  | 'NO_CORRECTION_NEEDED'
  | 'CORRECTION_REQUIRED'
  | 'INSUFFICIENT_EVIDENCE';

export type TerminalRefundReviewEvent = {
  id: string;
  eventType: 'DETECTED' | 'ACKNOWLEDGED' | 'RESOLVED' | 'REOPENED';
  actorUserId: string | null;
  actorName: string | null;
  note: string | null;
  resolutionOutcome: TerminalRefundReviewResolutionOutcome | null;
  createdAt: string;
};

export type TerminalRefundReviewDetail = TerminalRefundReview & {
  evidenceVersion: string | null;
  normalizationVersion: string | null;
  conflictSummary: unknown;
  events: TerminalRefundReviewEvent[];
};

export type LegacyRefundFinanceCandidate = {
  type: 'legacy_refund_finance';
  id: string;
  status: LegacyRefundReviewStatus;
  resolutionOutcome: LegacyRefundReviewResolutionOutcome | null;
  attribution: 'exact' | 'ambiguous';
  sourceShopifyOrderId: string | null;
  sourceShopifyRefundId: string | null;
  vendorAllocationId: string | null;
  observedVendorId: string | null;
  vendorName: string | null;
  sourceCount: number;
  firstObservedAt: string;
  lastObservedAt: string;
  occurrenceCount: number;
  createdAt: string;
  updatedAt: string;
};

export type LegacyRefundReviewStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
export type LegacyRefundReviewResolutionOutcome = TerminalRefundReviewResolutionOutcome;
export type LegacyRefundReviewSource = {
  id: string; artifactType: string; artifactId: string; observedAt: string; sourceState: string | null;
  recordedAmount: string | null; recordedAmountMinor: number | null; currency: string | null;
  voidedAt: string | null; supersededByLedgerId: string | null;
};
export type LegacyRefundReviewEvent = TerminalRefundReviewEvent;
export type LegacyRefundReviewDetail = Omit<LegacyRefundFinanceCandidate, 'type' | 'sourceCount'> & {
  sources: LegacyRefundReviewSource[];
  events: LegacyRefundReviewEvent[];
};

type ReviewPage<T> = { error: string | null; count: number; limit: number; offset: number; items: T[] };

export type AdminRefundReviewsResponse = {
  ok: true;
  writesPerformed: false;
  terminalReviews: ReviewPage<TerminalRefundReview>;
  legacyCandidates: ReviewPage<LegacyRefundFinanceCandidate>;
};

export function listAdminRefundReviews(input: {
  vendorId?: string | null;
  terminalLimit?: number;
  terminalOffset?: number;
  legacyLimit?: number;
  legacyOffset?: number;
  terminalStatus?: TerminalRefundReviewStatus | null;
  terminalResolutionOutcome?: TerminalRefundReviewResolutionOutcome | null;
  legacyStatus?: LegacyRefundReviewStatus | null;
  legacyResolutionOutcome?: LegacyRefundReviewResolutionOutcome | null;
  legacyAttribution?: 'EXACT' | 'AMBIGUOUS' | null;
  legacyArtifactType?: 'REFUND_LEDGER' | 'SETTLEMENT_REFUND_ADJUSTMENT' | 'VENDOR_DEBT_EVENT' | 'FINANCE_EVENT' | null;
  signal?: AbortSignal;
} = {}) {
  const params = new URLSearchParams();
  if (input.vendorId?.trim()) params.set('vendorId', input.vendorId.trim());
  params.set('terminalLimit', String(input.terminalLimit ?? 25));
  params.set('terminalOffset', String(input.terminalOffset ?? 0));
  params.set('legacyLimit', String(input.legacyLimit ?? 25));
  params.set('legacyOffset', String(input.legacyOffset ?? 0));
  if (input.terminalStatus) params.set('terminalStatus', input.terminalStatus);
  if (input.terminalResolutionOutcome) params.set('terminalResolutionOutcome', input.terminalResolutionOutcome);
  if (input.legacyStatus) params.set('legacyStatus', input.legacyStatus);
  if (input.legacyResolutionOutcome) params.set('legacyResolutionOutcome', input.legacyResolutionOutcome);
  if (input.legacyAttribution) params.set('legacyAttribution', input.legacyAttribution);
  if (input.legacyArtifactType) params.set('legacyArtifactType', input.legacyArtifactType);
  return apiClient.get<AdminRefundReviewsResponse>(`/admin/finance/refund-reviews?${params}`, { signal: input.signal, skipVendorContext: true });
}

export function getAdminRefundReview(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; review: TerminalRefundReviewDetail }>(
    `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}`,
    { signal },
  );
}

export type FinancialCorrectionPreviewState = {
  refundAmountMinor: number;
  commissionReversalMinor: number;
  commissionVatReversalMinor: number;
  vendorPayableReversalMinor: number;
};

export type AdminFinancialCorrectionPreview = {
  previewFingerprint: string;
  reviewId: string;
  sourceShopifyRefundId: string;
  sourceShopifyOrderId: string;
  vendorAllocationId: string;
  vendorId: string;
  historicalSaleFinanceLedgerEntryId: string;
  acceptedRefundFinanceLedgerEntryId: string;
  currency: 'TRY';
  acceptedEvidence: { id: string; hash: string; version: number; normalizationVersion: number };
  incomingEvidence: { id: string; hash: string; version: number; normalizationVersion: number };
  commissionPercent: string;
  commissionVatPercent: string;
  accepted: FinancialCorrectionPreviewState;
  corrected: FinancialCorrectionPreviewState;
  difference: FinancialCorrectionPreviewState;
  economicDirection: 'VENDOR_DEDUCTION' | 'VENDOR_CREDIT' | 'NONE';
};

export function getAdminFinancialCorrectionPreview(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; preview: AdminFinancialCorrectionPreview }>(
    `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-preview`,
    { signal },
  );
}

export type ZeroNetReconciliationAcknowledgement = {
  id: string;
  reviewId: string;
  resolvedReviewEventId: string;
  acceptedEvidenceSnapshotId: string;
  incomingConflictEvidenceId: string;
  previewFingerprint: string;
  economicDirection: 'NONE';
  vendorPayableDifferenceMinor: 0;
  acknowledgedByUserId: string;
  acknowledgedAt: string;
  note: string | null;
};

const zeroNetPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-zero-net-acknowledgement`;

export function getZeroNetReconciliationAcknowledgement(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; acknowledgement: ZeroNetReconciliationAcknowledgement | null }>(
    zeroNetPath(reviewId), { signal },
  );
}

export function acknowledgeZeroNetReconciliation(reviewId: string, input: { previewFingerprint: string; note?: string | null }) {
  return apiClient.post<{ ok: true; acknowledgement: ZeroNetReconciliationAcknowledgement }>(zeroNetPath(reviewId), input);
}

export type PaidFinancialCorrectionApplication = {
  id: string;
  reviewId: string;
  status: 'APPLIED';
  economicDirection: 'VENDOR_DEDUCTION';
  authorizedDebtMinor: number;
  currency: 'TRY';
  authorizedByUserId: string;
  reason: string;
  authorizedAt: string;
  appliedAt: string;
  previewFingerprint: string;
  historicalPayoutBatchId: string;
  historicalPayoutPaidAt: string;
  vendorBalanceEventId: string;
};

const paidCorrectionPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-paid-debt`;

export function getPaidFinancialCorrectionState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; application: PaidFinancialCorrectionApplication | null; eligible: boolean; reasonCode: string | null }>(
    paidCorrectionPath(reviewId), { signal },
  );
}

export function applyPaidFinancialCorrectionDebt(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: PaidFinancialCorrectionApplication }>(paidCorrectionPath(reviewId), input);
}

export type PaidFinancialCorrectionCreditApplication = {
  id: string;
  reviewId: string;
  creditId: string;
  grossCreditMinor: number;
  currency: 'TRY';
  status: 'APPLIED';
  direction: 'VENDOR_CREDIT';
  authorizedByUserId: string;
  authorizedAt: string;
  appliedAt: string;
  reason: string;
  previewFingerprint: string;
  historicalPayoutBatchId: string;
  historicalPayoutPaidAt: string;
  settlementApprovalId: string | null;
  settlementStatus: string | null;
  payoutBatchId: string | null;
  payoutStatus: string | null;
};

const paidCreditPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-paid-credit`;

export function getPaidFinancialCorrectionCreditState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; application: PaidFinancialCorrectionCreditApplication | null; eligible: boolean; reasonCode: string | null }>(
    paidCreditPath(reviewId), { signal },
  );
}

export function applyPaidFinancialCorrectionCredit(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: PaidFinancialCorrectionCreditApplication }>(paidCreditPath(reviewId), input);
}

export type BeforeSettlementFinancialCorrectionCreditApplication = Omit<
  PaidFinancialCorrectionCreditApplication, 'historicalPayoutBatchId' | 'historicalPayoutPaidAt'
> & { route: 'BEFORE_SETTLEMENT_VENDOR_CREDIT' };

const beforeSettlementCreditPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-before-settlement-credit`;

export function getBeforeSettlementFinancialCorrectionCreditState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; application: BeforeSettlementFinancialCorrectionCreditApplication | null; eligible: boolean; reasonCode: string | null }>(
    beforeSettlementCreditPath(reviewId), { signal },
  );
}

export function applyBeforeSettlementFinancialCorrectionCredit(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: BeforeSettlementFinancialCorrectionCreditApplication }>(beforeSettlementCreditPath(reviewId), input);
}

export type ApprovedSettlementFinancialCorrectionCreditApplication = Omit<
  BeforeSettlementFinancialCorrectionCreditApplication, 'route'
> & {
  route: 'APPROVED_SETTLEMENT_VENDOR_CREDIT';
  historicalApprovedSettlementId: string;
  historicalApprovedSettlementAt: string;
  historicalApprovedSettlementNetMinor: number;
};

const approvedSettlementCreditPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-approved-settlement-credit`;

export function getApprovedSettlementFinancialCorrectionCreditState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false;
    application: ApprovedSettlementFinancialCorrectionCreditApplication | null;
    eligible: boolean; reasonCode: string | null;
    approvedSettlement: { id: string; approvedAt: string; netPayableMinor: number } | null }>(
    approvedSettlementCreditPath(reviewId), { signal },
  );
}

export function applyApprovedSettlementFinancialCorrectionCredit(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: ApprovedSettlementFinancialCorrectionCreditApplication }>(
    approvedSettlementCreditPath(reviewId), input,
  );
}

export type BeforeSettlementFinancialCorrectionDeductionApplication = {
  id: string;
  reviewId: string;
  deductionId: string;
  status: 'APPLIED';
  direction: 'VENDOR_DEDUCTION';
  route: 'BEFORE_SETTLEMENT_VENDOR_DEDUCTION';
  grossDeductionMinor: number;
  currency: 'TRY';
  authorizedByUserId: string;
  reason: string;
  authorizedAt: string;
  appliedAt: string;
  previewFingerprint: string;
  settlementApprovalId: string | null;
  settlementStatus: string | null;
  payoutBatchId: string | null;
  payoutStatus: string | null;
};

const beforeSettlementDeductionPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-before-settlement-deduction`;

export function getBeforeSettlementFinancialCorrectionDeductionState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false; application: BeforeSettlementFinancialCorrectionDeductionApplication | null; eligible: boolean; reasonCode: string | null }>(
    beforeSettlementDeductionPath(reviewId), { signal },
  );
}

export function applyBeforeSettlementFinancialCorrectionDeduction(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: BeforeSettlementFinancialCorrectionDeductionApplication }>(beforeSettlementDeductionPath(reviewId), input);
}

export type ApprovedSettlementFinancialCorrectionDeductionApplication = Omit<
  BeforeSettlementFinancialCorrectionDeductionApplication, 'route' | 'settlementApprovalId' | 'settlementStatus'
> & {
  route: 'APPROVED_SETTLEMENT_VENDOR_DEDUCTION' | 'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1';
  historicalApprovedSettlementId: string;
  historicalApprovedSettlementAt: string;
  historicalApprovedSettlementNetMinor: number;
  coverageId: string | null;
  coverageAmountMinor: number | null;
  coverageStatus: 'ACTIVE' | 'RELEASED' | null;
};

const approvedSettlementDeductionPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-approved-settlement-deduction`;

export function getApprovedSettlementFinancialCorrectionDeductionState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; writesPerformed: false;
    application: ApprovedSettlementFinancialCorrectionDeductionApplication | null;
    eligible: boolean; reasonCode: string | null;
    approvedSettlement: { id: string; approvedAt: string; netPayableMinor: number;
      availableCoverageMinor: number; monetaryTarget: boolean } | null }>(approvedSettlementDeductionPath(reviewId), { signal });
}

export function applyApprovedSettlementFinancialCorrectionDeduction(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: ApprovedSettlementFinancialCorrectionDeductionApplication }>(
    approvedSettlementDeductionPath(reviewId), input,
  );
}

export type DraftPayoutFinancialCorrectionApplication = {
  id: string;
  reviewId: string;
  route: 'DRAFT_PAYOUT_VENDOR_CREDIT' | 'DRAFT_PAYOUT_VENDOR_DEDUCTION';
  status: 'APPLIED';
  direction: 'VENDOR_CREDIT' | 'VENDOR_DEDUCTION';
  amountMinor: number;
  currency: 'TRY';
  creditId: string | null;
  deductionId: string | null;
  coverageId: string | null;
  historicalApprovedSettlementId: string;
  historicalPayoutBatchId: string;
  historicalPayoutNetMinor: number;
  historicalPayoutGrossMinor: number;
  historicalPayoutDebtOffsetMinor: number;
  historicalPayoutCancelledAt: string;
  authorizedByUserId: string;
  reason: string;
  authorizedAt: string;
  appliedAt: string;
  previewFingerprint: string;
};

export type DraftPayoutFinancialCorrectionState = {
  ok: true;
  writesPerformed: false;
  application: DraftPayoutFinancialCorrectionApplication | null;
  eligible: boolean;
  reasonCode: string | null;
  draftPayout: { id: string; status: 'DRAFT'; netAmountMinor: number;
    grossAmountMinor: number; debtOffsetMinor: number } | null;
};

const draftPayoutCorrectionPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-draft-payout`;

export function getDraftPayoutFinancialCorrectionState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<DraftPayoutFinancialCorrectionState>(draftPayoutCorrectionPath(reviewId), { signal });
}

export function applyDraftPayoutFinancialCorrection(reviewId: string, input: { previewFingerprint: string; reason: string }) {
  return apiClient.post<{ ok: true; application: DraftPayoutFinancialCorrectionApplication }>(
    draftPayoutCorrectionPath(reviewId), input,
  );
}

export type ReviewPayoutFinancialCorrectionApplication = Omit<DraftPayoutFinancialCorrectionApplication,
  'route'> & {
  route: 'REVIEW_PAYOUT_VENDOR_CREDIT' | 'REVIEW_PAYOUT_VENDOR_DEDUCTION';
  eftNotSentConfirmedAt: string;
  eftNotSentConfirmationVersion: 'review-eft-not-sent-v1';
  observedPayoutStatus: 'REVIEW';
};

export type ReviewPayoutFinancialCorrectionState = {
  ok: true;
  writesPerformed: false;
  application: ReviewPayoutFinancialCorrectionApplication | null;
  eligible: boolean;
  reasonCode: string | null;
  reviewPayout: { id: string; status: 'REVIEW'; netAmountMinor: number;
    grossAmountMinor: number; debtOffsetMinor: number } | null;
};

const reviewPayoutCorrectionPath = (reviewId: string) =>
  `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/financial-correction-review-payout`;

export function getReviewPayoutFinancialCorrectionState(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<ReviewPayoutFinancialCorrectionState>(reviewPayoutCorrectionPath(reviewId), { signal });
}

export function applyReviewPayoutFinancialCorrection(reviewId: string, input: {
  previewFingerprint: string; reason: string; confirmEftNotSent: true;
}) {
  return apiClient.post<{ ok: true; application: ReviewPayoutFinancialCorrectionApplication }>(
    reviewPayoutCorrectionPath(reviewId), input,
  );
}

type RefundReviewActionInput = {
  expectedStatus: TerminalRefundReviewStatus;
  expectedUpdatedAt: string;
  expectedOccurrenceCount: number;
  note?: string | null;
};

function postRefundReviewAction(reviewId: string, action: 'acknowledge' | 'resolve' | 'reopen', input: RefundReviewActionInput & {
  resolutionOutcome?: TerminalRefundReviewResolutionOutcome;
}) {
  return apiClient.post<{ ok: true; review: TerminalRefundReviewDetail }>(
    `/admin/finance/refund-reviews/${encodeURIComponent(reviewId)}/${action}`,
    input,
  );
}

export function acknowledgeAdminRefundReview(reviewId: string, input: RefundReviewActionInput) {
  return postRefundReviewAction(reviewId, 'acknowledge', input);
}

export function resolveAdminRefundReview(reviewId: string, input: RefundReviewActionInput & {
  resolutionOutcome: TerminalRefundReviewResolutionOutcome;
}) {
  return postRefundReviewAction(reviewId, 'resolve', input);
}

export function reopenAdminRefundReview(reviewId: string, input: RefundReviewActionInput) {
  return postRefundReviewAction(reviewId, 'reopen', input);
}

export function syncLegacyRefundReviews(vendorId?: string | null) {
  return apiClient.post<{ ok: true; candidates: number; createdReviews: number; updatedReviews: number; createdSources: number; updatedSources: number }>(
    '/admin/finance/legacy-refund-reviews/sync',
    { vendorId: vendorId?.trim() || null },
  );
}

export function getAdminLegacyRefundReview(reviewId: string, signal?: AbortSignal) {
  return apiClient.get<{ ok: true; review: LegacyRefundReviewDetail }>(
    `/admin/finance/legacy-refund-reviews/${encodeURIComponent(reviewId)}`,
    { signal, skipVendorContext: true },
  );
}

type LegacyReviewActionInput = {
  expectedStatus: LegacyRefundReviewStatus;
  expectedUpdatedAt: string;
  expectedOccurrenceCount: number;
  note?: string | null;
};

function postLegacyReviewAction(reviewId: string, action: 'acknowledge' | 'resolve' | 'reopen', input: LegacyReviewActionInput & { resolutionOutcome?: LegacyRefundReviewResolutionOutcome }) {
  return apiClient.post<{ ok: true; review: LegacyRefundReviewDetail }>(
    `/admin/finance/legacy-refund-reviews/${encodeURIComponent(reviewId)}/${action}`,
    input,
    { skipVendorContext: true },
  );
}

export function acknowledgeAdminLegacyRefundReview(reviewId: string, input: LegacyReviewActionInput) { return postLegacyReviewAction(reviewId, 'acknowledge', input); }
export function resolveAdminLegacyRefundReview(reviewId: string, input: LegacyReviewActionInput & { resolutionOutcome: LegacyRefundReviewResolutionOutcome }) { return postLegacyReviewAction(reviewId, 'resolve', input); }
export function reopenAdminLegacyRefundReview(reviewId: string, input: LegacyReviewActionInput) { return postLegacyReviewAction(reviewId, 'reopen', input); }

export async function listRefundAdjustmentHistory(input:{vendorId:string;query:HistoryReadQuery;signal?:AbortSignal}){const query={...input.query,pagination:'keyset',vendorId:input.vendorId};const data=await apiClient.get<RefundHistoryPage>('/admin/finance/refund-adjustments?'+new URLSearchParams(query),{signal:input.signal});assertHistoryResponse(data,input.vendorId,'ADMIN',query,data.records.length);if(new Set(data.records.map(r=>r.id)).size!==data.records.length)throw Error('Duplicate history identity.');if(data.records.some(r=>r.vendorId!==input.vendorId))throw Error('Adjustment history row scope mismatch.');return data;}
export async function getRefundAdjustmentHistoryDetail(vendorId:string,id:string,signal?:AbortSignal){const data=await apiClient.get<{adjustment:RefundAdjustmentRecord}>('/admin/finance/refund-adjustments/'+encodeURIComponent(id),{signal});if(data.adjustment.id!==id||data.adjustment.vendorId!==vendorId)throw Error('Adjustment detail scope mismatch.');return data.adjustment;}
