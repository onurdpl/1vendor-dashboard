import {queryClient} from '../lib/api/queryClient';
import {formatFinanceTimestamp} from '../lib/financePositionPresentation';
import {useSearchParams} from 'react-router-dom';
import {useFinanceHistory,FinanceHistoryNavigation} from '../features/finance/FinanceHistoryPagination';
import {listRefundAdjustmentHistory,getRefundAdjustmentHistoryDetail} from '../features/finance/refundAdjustmentsApi';
import {FinancialSourceHistory} from '../features/finance/FinancialSourceHistory';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  EmptyStatePanel,
  MetadataGroup,
  MetadataRow,
  OperationalTable,
  OperationalTableRow,
  SectionErrorRetry,
  StatusBadge,
} from '../components/OperationalPrimitives';
import {
  listAdminRefundReviews,
  listRefundAdjustments,
  acknowledgeAdminRefundReview,
  getAdminRefundReview,
  getAdminFinancialCorrectionPreview,
  getZeroNetReconciliationAcknowledgement,
  acknowledgeZeroNetReconciliation,
  getPaidFinancialCorrectionState,
  applyPaidFinancialCorrectionDebt,
  getPaidFinancialCorrectionCreditState,
  applyPaidFinancialCorrectionCredit,
  getBeforeSettlementFinancialCorrectionCreditState,
  applyBeforeSettlementFinancialCorrectionCredit,
  getApprovedSettlementFinancialCorrectionCreditState,
  applyApprovedSettlementFinancialCorrectionCredit,
  getBeforeSettlementFinancialCorrectionDeductionState,
  applyBeforeSettlementFinancialCorrectionDeduction,
  getApprovedSettlementFinancialCorrectionDeductionState,
  applyApprovedSettlementFinancialCorrectionDeduction,
  getDraftPayoutFinancialCorrectionState,
  applyDraftPayoutFinancialCorrection,
  getReviewPayoutFinancialCorrectionState,
  applyReviewPayoutFinancialCorrection,
  reopenAdminRefundReview,
  resolveAdminRefundReview,
  acknowledgeAdminLegacyRefundReview,
  getAdminLegacyRefundReview,
  reopenAdminLegacyRefundReview,
  resolveAdminLegacyRefundReview,
  syncLegacyRefundReviews,
  type LegacyRefundReviewResolutionOutcome,
  type LegacyRefundReviewStatus,
  type AdminRefundReviewsResponse,
  type RefundAdjustmentRecord,
  type RefundAdjustmentStatus,
  type TerminalRefundReviewResolutionOutcome,
  type TerminalRefundReviewStatus,
} from '../features/finance/refundAdjustmentsApi';
import { useQueryResource, type QueryResourceContext } from '../hooks/useQueryResource';
import { useAppReadiness } from '../lib/appReadiness';
import { getPageReadinessState } from '../lib/pageReadiness';
import { getCurrentVendorContext, onVendorChange, onSessionReset } from '../lib/auth';
import { formatCurrency } from '../services/real/formatting';

type WorkflowTab = 'all' | 'needs_review' | 'partially_applied' | 'applied' | 'blocked' | 'cancelled';
type StatusFilter = 'all' | RefundAdjustmentStatus;
type NextAction = 'Apply' | 'Investigate' | 'View';

const HIGH_VALUE_AMOUNT_MINOR = 100000;
const REVIEW_PAGE_SIZE = 25;

const WORKFLOW_TABS: Array<{ id: WorkflowTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'needs_review', label: 'Needs Review' },
  { id: 'partially_applied', label: 'In Review' },
  { id: 'applied', label: 'Approved' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'cancelled', label: 'Cancelled' },
];

const STATUS_LABELS: Record<RefundAdjustmentStatus, string> = {
  pending: 'Needs Review',
  partially_applied: 'In Review',
  applied: 'Approved',
  blocked: 'Blocked',
  cancelled: 'Cancelled',
};

function formatMinor(amountMinor: number | null | undefined, currency = 'TRY') {
  return formatCurrency((Number(amountMinor ?? 0) / 100).toFixed(2), currency);
}

function formatSignedMinor(amountMinor: number | null | undefined, currency = 'TRY') {
  const amount = Number(amountMinor ?? 0);
  const prefix = amount < 0 ? '-' : amount > 0 ? '+' : '';
  return `${prefix}${formatMinor(Math.abs(amount), currency)}`;
}

function formatDate(value: string | null | undefined) {
  if (!value) {
    return 'No finance activity recorded yet.';
  }
  return formatFinanceTimestamp(value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },'en-US');
}

function formatRecordedMoney(amount: string | null, amountMinor: number | null, currency: string | null) {
  if (!currency) {
    if (amount !== null) return `${amount} (currency UNKNOWN)`;
    if (amountMinor !== null) return `${amountMinor} minor units (currency UNKNOWN)`;
    return 'UNKNOWN';
  }
  if (amount !== null) return formatCurrency(amount, currency);
  if (amountMinor !== null) return formatCurrency((amountMinor / 100).toFixed(2), currency);
  return 'UNKNOWN';
}

function formatReviewOutcome(outcome: TerminalRefundReviewResolutionOutcome | null) {
  if (!outcome) return 'Not resolved';
  if (outcome === 'NO_CORRECTION_NEEDED') return 'No correction needed';
  if (outcome === 'CORRECTION_REQUIRED') return 'Correction required';
  return 'Insufficient evidence';
}

function formatReviewJson(value: unknown) {
  if (value === null || value === undefined) return 'UNKNOWN';
  return JSON.stringify(value);
}

function getStatusTone(status: RefundAdjustmentStatus) {
  if (status === 'applied') return 'success' as const;
  if (status === 'blocked') return 'danger' as const;
  if (status === 'cancelled') return 'neutral' as const;
  if (status === 'partially_applied') return 'warning' as const;
  return 'attention' as const;
}

function getNextAction(adjustment: RefundAdjustmentRecord): NextAction {
  if (adjustment.status === 'pending') {
    return 'Apply';
  }
  if (adjustment.status === 'partially_applied') {
    return adjustment.remainingAmountMinor > 0 ? 'Apply' : 'View';
  }
  if (adjustment.status === 'blocked') {
    return 'Investigate';
  }
  return 'View';
}

function getAdjustmentType(adjustment: RefundAdjustmentRecord) {
  const reason = adjustment.reason.toLowerCase();
  if (reason.includes('debt')) {
    return 'Vendor debt';
  }
  if (adjustment.status === 'partially_applied' || adjustment.appliedAmountMinor > 0) {
    return 'Balance offset';
  }
  if (reason.includes('payment')) {
    return 'Payment adjustment';
  }
  return 'Refund deduction';
}

function getWaitingReason(adjustment: RefundAdjustmentRecord) {
  if (adjustment.status === 'pending') {
    return 'Refund review required';
  }
  if (adjustment.status === 'partially_applied') {
    return 'Balance offset pending';
  }
  if (adjustment.status === 'blocked') {
    return adjustment.blockedReason || 'Blocked adjustment';
  }
  return null;
}

function isLikelyRawIdentifier(value: string | null | undefined) {
  if (!value) {
    return false;
  }
  return /^[0-9a-f]{8}-[0-9a-f-]{18,}$/i.test(value) || /^[a-z_]+-[0-9a-f]{8,}/i.test(value);
}

function safeReferenceLabel(value: string | null | undefined, fallback: string) {
  if (!value || isLikelyRawIdentifier(value)) {
    return fallback;
  }
  if (/^(Order|Refund|Settlement|Invoice) [0-9a-f-]{8,}$/i.test(value)) {
    return fallback;
  }
  return value;
}

function getOrderLabel(adjustment: RefundAdjustmentRecord) {
  return safeReferenceLabel(adjustment.references?.orderLabel, 'Order unavailable');
}

function getRefundLabel(adjustment: RefundAdjustmentRecord) {
  return safeReferenceLabel(adjustment.references?.refundLabel, 'Refund Recorded');
}

function getRefundReferenceLabel(adjustment: RefundAdjustmentRecord) {
  const label = getRefundLabel(adjustment);
  if (label === 'Refund Recorded') {
    return label;
  }
  return `Refund reference ${label.replace(/^Refund\s*#?/i, '').trim() || label}`;
}

function getSettlementLabel(adjustment: RefundAdjustmentRecord) {
  const label = safeReferenceLabel(adjustment.references?.originalSettlementLabel, '');
  return label || (adjustment.originalSettlementApprovalId ? 'Linked settlement' : 'No linked settlement');
}

function getVendorLabel(adjustment: RefundAdjustmentRecord, currentVendorId: string, currentVendorName: string) {
  if (adjustment.vendorId === currentVendorId && currentVendorName) {
    return currentVendorName;
  }
  return adjustment.vendorId || 'Vendor unavailable';
}

function matchesWorkflow(adjustment: RefundAdjustmentRecord, workflow: WorkflowTab) {
  if (workflow === 'all') {
    return true;
  }
  if (workflow === 'needs_review') {
    return adjustment.status === 'pending';
  }
  if (workflow === 'partially_applied') {
    return adjustment.status === 'partially_applied';
  }
  return adjustment.status === workflow;
}

function eventTimestamp(adjustment: RefundAdjustmentRecord, eventType: RefundAdjustmentRecord['events'][number]['eventType']) {
  return adjustment.events.find((event) => event.eventType === eventType)?.createdAt ?? null;
}

function buildSearchHaystack(adjustment: RefundAdjustmentRecord, vendorLabel: string) {
  return [
    vendorLabel,
    adjustment.vendorId,
    getOrderLabel(adjustment),
    getRefundLabel(adjustment),
    getAdjustmentType(adjustment),
    STATUS_LABELS[adjustment.status],
    getNextAction(adjustment),
    adjustment.reason,
    adjustment.blockedReason,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function validateReviewScope(data: AdminRefundReviewsResponse, vendorId: string | null) {
  if (data.legacyCandidates.items.some(row => typeof row.id !== 'string' || !row.id ||
      !(row.observedVendorId === null || (typeof row.observedVendorId === 'string' && row.observedVendorId.trim())))) {
    throw new Error('Legacy review response has invalid identity evidence.');
  }
  if (vendorId && (data.terminalReviews.items.some(row => row.economicVendorId !== vendorId) ||
      data.legacyCandidates.items.some(row => row.observedVendorId !== vendorId))) {
    throw new Error('Review response does not match the selected Vendor.');
  }
  return data;
}

export function AdminRefundAdjustmentsPage() {
  const [linkedParams]=useSearchParams();
  const readiness = useAppReadiness();
  const generationRef = useRef(0), sessionRef = useRef(0);
  const [generation, setGeneration] = useState(0), [sessionGeneration, setSessionGeneration] = useState(0);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  useEffect(() => {
    const invalidate = () => { generationRef.current += 1; setGeneration(generationRef.current); };
    const invalidateSession = () => { invalidate(); sessionRef.current += 1; setSessionGeneration(sessionRef.current); };
    const vendor = onVendorChange(invalidate), session = onSessionReset(invalidateSession);
    const storage = (event: StorageEvent) => {
      if (event.key === null || ['vendor-dashboard.current-user', 'vendor-dashboard.session-token', 'vendor-dashboard.session-transition'].includes(event.key)) invalidateSession();
      else if (event.key === 'vendor-dashboard.current-vendor-id') invalidate();
    };
    window.addEventListener('storage', storage);
    return () => { vendor(); session(); window.removeEventListener('storage', storage); };
  }, []);
  const { currentVendor: vendor, currentUser: user } = readiness;
  const ready = user?.role === 'admin' && getPageReadinessState(readiness, { requiresVendorContext: true, currentVendorId: vendor.vendorId }).ready &&
    Boolean(vendor.vendorId) && getCurrentVendorContext().vendorId === vendor.vendorId;
  const currentWorking = () => generationRef.current === generation && sessionRef.current === sessionGeneration && getCurrentVendorContext().vendorId === vendor.vendorId;
  const currentInspection = () => sessionRef.current === sessionGeneration;
  if (user?.role !== 'admin') return <p role="alert">Admin permission is required.</p>;
  const workingKey = JSON.stringify([user.email, sessionGeneration, generation, vendor.vendorId]);
  const inspectionKey = JSON.stringify([user.email, sessionGeneration, 'legacy-inspection']);
  return <section className="op-page refund-adjustments-page">
    <div className="op-page-heading"><div><p className="eyebrow">ADMIN FINANCE</p><h1>Refund Adjustments</h1>
      <p className="page-description">Review selected-Vendor adjustments and refund conflicts before vendor payment.</p></div></div>
    {ready ? <><FinancialSourceHistory initialReference={linkedParams.get('sourceType')&&linkedParams.get('sourceId')?{type:linkedParams.get('sourceType')!,id:linkedParams.get('sourceId')!}:undefined} key={'sources:'+workingKey} vendorId={vendor.vendorId} audience="ADMIN" ownerKey={workingKey} enabled={ready}/><RefundVendorWorkspace key={workingKey} ownerKey={workingKey} currentVendorId={vendor.vendorId}
      currentVendorName={vendor.vendorName || vendor.vendorId} isCurrent={currentWorking}/></>
      : <section role="status" className="op-panel-section"><h2>Verified Vendor selection required</h2>
        <p>Use the shared Vendor selector. Ordinary financial reads, actions and Legacy Sync require verified selection and session.</p></section>}
    {readiness.sessionReady ? <details className="scheduled-advanced-details" onToggle={event => setInspectionOpen(event.currentTarget.open)}>
      <summary>Existing legacy inspection (all Vendors)</summary>
      <p>Existing paginated legacy review access, separate from selected-Vendor financial work. This is not complete Finance exception coverage.</p>
      {inspectionOpen ? <LegacyRefundReviews key={inspectionKey} ownerKey={inspectionKey} vendorId={null} isCurrent={currentInspection} inspection/> : null}
    </details> : null}
  </section>;
}

function RefundVendorWorkspace({ currentVendorId, currentVendorName, ownerKey, isCurrent }: {
  currentVendorId: string; currentVendorName: string; ownerKey: string; isCurrent: () => boolean;
}) {
  const active = useRef(true);
  const busy = useRef(false);
  const reviewTargetRef = useRef('');
  const financialTargetRef = useRef('');
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const current = () => active.current && isCurrent();
  function useWorkingResource<T>(key: readonly unknown[], loader: (context: QueryResourceContext) => Promise<T>, options: Parameters<typeof useQueryResource<NoInfer<T>>>[2] = {}) {
    return useQueryResource<T>([ownerKey, ...key], async context => {
      if (!current()) throw new Error('Working context changed.');
      const value = await loader(context);
      if (!current()) throw new Error('Working context changed.');
      return value;
    }, { ...options, placeholderData: () => undefined });
  }
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>('all');
  const [search, setSearch] = useState('');
  const vendorFilter = currentVendorId;
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [highValueOnly, setHighValueOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [terminalOffset, setTerminalOffset] = useState(0);
  const [selectedTerminalId, setSelectedTerminalId] = useState<string | null>(null);
  const [terminalStatusFilter, setTerminalStatusFilter] = useState<'all' | TerminalRefundReviewStatus>('all');
  const [terminalOutcomeFilter, setTerminalOutcomeFilter] = useState<'all' | TerminalRefundReviewResolutionOutcome>('all');
  const [terminalActionNote, setTerminalActionNote] = useState('');
  const [terminalResolutionOutcome, setTerminalResolutionOutcome] = useState<TerminalRefundReviewResolutionOutcome | ''>('');
  const [terminalActionPending, setTerminalActionPending] = useState(false);
  const [terminalActionError, setTerminalActionError] = useState<string | null>(null);
  const [zeroNetPending, setZeroNetPending] = useState(false);
  const [zeroNetError, setZeroNetError] = useState<string | null>(null);
  const [paidCorrectionReason, setPaidCorrectionReason] = useState<{ reviewId: string; target: string; value: string }>({ reviewId: '', target: '', value: '' });
  const [paidCorrectionPending, setPaidCorrectionPending] = useState(false);
  const [paidCorrectionError, setPaidCorrectionError] = useState<string | null>(null);
  const [paidCreditPending, setPaidCreditPending] = useState(false);
  const [paidCreditError, setPaidCreditError] = useState<string | null>(null);
  const [beforeSettlementCreditPending, setBeforeSettlementCreditPending] = useState(false);
  const [beforeSettlementCreditError, setBeforeSettlementCreditError] = useState<string | null>(null);
  const [approvedSettlementCreditPending, setApprovedSettlementCreditPending] = useState(false);
  const [approvedSettlementCreditError, setApprovedSettlementCreditError] = useState<string | null>(null);
  const [beforeSettlementDeductionPending, setBeforeSettlementDeductionPending] = useState(false);
  const [beforeSettlementDeductionError, setBeforeSettlementDeductionError] = useState<string | null>(null);
  const [approvedSettlementDeductionPending, setApprovedSettlementDeductionPending] = useState(false);
  const [approvedSettlementDeductionError, setApprovedSettlementDeductionError] = useState<string | null>(null);
  const [draftPayoutCorrectionPending, setDraftPayoutCorrectionPending] = useState(false);
  const [draftPayoutCorrectionError, setDraftPayoutCorrectionError] = useState<string | null>(null);
  const [reviewPayoutCorrectionPending, setReviewPayoutCorrectionPending] = useState(false);
  const [reviewPayoutCorrectionError, setReviewPayoutCorrectionError] = useState<string | null>(null);
  const [reviewEftNotSentConfirmation, setReviewEftNotSentConfirmation] = useState<{ reviewId: string; target: string; value: boolean }>({ reviewId: '', target: '', value: false });

  const historyQuery=useMemo(()=>({q:search.trim().toLowerCase(),status:statusFilter,workflow:workflowTab,periodStart,periodEnd,highValueOnly:String(highValueOnly)}),[search,statusFilter,workflowTab,periodStart,periodEnd,highValueOnly]);
  const query=useFinanceHistory('adjustments','ADMIN',currentVendorId,ownerKey,historyQuery,async(query,signal)=>{if(!current())throw Error('Working context changed.');const data=await listRefundAdjustmentHistory({vendorId:currentVendorId,query,signal});if(!current())throw Error('Working context changed.');return data;});
  const reviewQuery = useWorkingResource(
    ['admin', 'finance', 'refund-reviews', vendorFilter, terminalOffset, terminalStatusFilter, terminalOutcomeFilter],
    ({ signal }) => listAdminRefundReviews({
      vendorId: vendorFilter || null,
      terminalLimit: REVIEW_PAGE_SIZE,
      terminalOffset,
      legacyLimit: 1,
      legacyOffset: 0,
      terminalStatus: terminalStatusFilter === 'all' ? null : terminalStatusFilter,
      terminalResolutionOutcome: terminalOutcomeFilter === 'all' ? null : terminalOutcomeFilter,
      signal,
    }).then(data => validateReviewScope(data, currentVendorId)),
    { routeName: 'Refund reviews', endpoint: '/admin/finance/refund-reviews', placeholderData: () => undefined },
  );
  const terminalPage = reviewQuery.data?.terminalReviews;
  const selectedTerminalReview = terminalPage?.items.find((review) => review.id === selectedTerminalId)
    ?? terminalPage?.items[0]
    ?? null;
  const terminalDetailQuery = useWorkingResource(
    ['admin', 'finance', 'refund-review', selectedTerminalReview?.id ?? 'none'],
    async ({ signal }) => {
      const result = await getAdminRefundReview(selectedTerminalReview!.id, signal);
      if (result.review.id !== selectedTerminalReview!.id || result.review.economicVendorId !== currentVendorId) throw new Error('Refund review detail ownership mismatch.');
      return result;
    },
    {
      routeName: 'Refund review detail',
      endpoint: selectedTerminalReview ? `/admin/finance/refund-reviews/${selectedTerminalReview.id}` : '/admin/finance/refund-reviews',
      enabled: Boolean(selectedTerminalReview),
      placeholderData: () => undefined,
    },
  );
  const terminalDetail = selectedTerminalReview && !terminalDetailQuery.isFetching && !terminalDetailQuery.error && terminalDetailQuery.data?.review.id === selectedTerminalReview.id
    && terminalDetailQuery.data.review.economicVendorId === selectedTerminalReview.economicVendorId
    && (!vendorFilter.trim() || terminalDetailQuery.data.review.economicVendorId === vendorFilter.trim())
    ? terminalDetailQuery.data.review : null;
  const eligibleTerminalDetail = terminalDetail && selectedTerminalReview && terminalDetail.id === selectedTerminalReview.id
    && terminalDetail.status === 'RESOLVED'
    && terminalDetail.resolutionOutcome === 'CORRECTION_REQUIRED'
    ? terminalDetail : null;
  const correctionPreviewQuery = useWorkingResource(
    ['admin', 'finance', 'financial-correction-preview', eligibleTerminalDetail?.id ?? 'none', eligibleTerminalDetail?.updatedAt ?? 'none', eligibleTerminalDetail?.occurrenceCount ?? 0],
    async ({ signal }) => {
      const result = await getAdminFinancialCorrectionPreview(eligibleTerminalDetail!.id, signal);
      if (result.preview.reviewId !== eligibleTerminalDetail!.id || result.preview.vendorId !== currentVendorId ||
          result.preview.vendorAllocationId !== eligibleTerminalDetail!.vendorAllocationId ||
          result.preview.acceptedRefundFinanceLedgerEntryId !== eligibleTerminalDetail!.terminalRefundFinanceLedgerEntryId ||
          result.preview.sourceShopifyRefundId !== eligibleTerminalDetail!.sourceShopifyRefundId ||
          result.preview.sourceShopifyOrderId !== eligibleTerminalDetail!.sourceShopifyOrderId ||
          (eligibleTerminalDetail!.storedEvidenceSnapshotId !== null && result.preview.acceptedEvidence.id !== eligibleTerminalDetail!.storedEvidenceSnapshotId)) throw new Error('Correction preview ownership mismatch.');
      return result;
    },
    {
      routeName: 'Financial correction preview',
      endpoint: eligibleTerminalDetail
        ? `/admin/finance/refund-reviews/${eligibleTerminalDetail.id}/financial-correction-preview`
        : '/admin/finance/refund-reviews',
      enabled: Boolean(eligibleTerminalDetail),
    },
  );
  const correctionPreview = eligibleTerminalDetail && !correctionPreviewQuery.isFetching && !correctionPreviewQuery.error
    && correctionPreviewQuery.data?.preview.reviewId === eligibleTerminalDetail.id
    ? correctionPreviewQuery.data.preview : null;
  const zeroNetQuery = useWorkingResource(
    ['admin', 'finance', 'zero-net-reconciliation-acknowledgement', terminalDetail?.id ?? 'none'],
    async ({ signal }) => {
      const result = await getZeroNetReconciliationAcknowledgement(terminalDetail!.id, signal);
      if (result.acknowledgement && result.acknowledgement.reviewId !== terminalDetail!.id) throw new Error('Acknowledgement identity mismatch.');
      return result;
    },
    {
      routeName: 'Zero-net reconciliation acknowledgement',
      endpoint: terminalDetail
        ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-zero-net-acknowledgement`
        : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const zeroNetAcknowledgement = terminalDetail && zeroNetQuery.data?.acknowledgement?.reviewId === terminalDetail.id
    ? zeroNetQuery.data.acknowledgement : null;
  const paidCorrectionQuery = useWorkingResource(
    ['admin', 'finance', 'paid-financial-correction', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getPaidFinancialCorrectionState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Paid financial correction',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-paid-debt` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const paidCorrectionState = terminalDetail && !paidCorrectionQuery.isFetching && !paidCorrectionQuery.error
    ? paidCorrectionQuery.data : null;
  const paidCorrectionApplication = paidCorrectionState?.application?.reviewId === terminalDetail?.id
    ? paidCorrectionState?.application ?? null : null;
  const paidCreditQuery = useWorkingResource(
    ['admin', 'finance', 'paid-financial-correction-credit', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getPaidFinancialCorrectionCreditState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Paid financial correction credit',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-paid-credit` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const paidCreditState = terminalDetail && !paidCreditQuery.isFetching && !paidCreditQuery.error
    ? paidCreditQuery.data : null;
  const paidCreditApplication = paidCreditState && paidCreditState.application?.reviewId === terminalDetail?.id
    ? paidCreditState.application : null;
  const beforeSettlementCreditQuery = useWorkingResource(
    ['admin', 'finance', 'before-settlement-correction-credit', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getBeforeSettlementFinancialCorrectionCreditState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Before-settlement correction credit',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-before-settlement-credit` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const beforeSettlementCreditState = terminalDetail && !beforeSettlementCreditQuery.isFetching && !beforeSettlementCreditQuery.error
    ? beforeSettlementCreditQuery.data : null;
  const beforeSettlementCreditApplication = beforeSettlementCreditState && beforeSettlementCreditState.application?.reviewId === terminalDetail?.id
    ? beforeSettlementCreditState.application : null;
  const approvedSettlementCreditQuery = useWorkingResource(
    ['admin', 'finance', 'approved-settlement-correction-credit', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getApprovedSettlementFinancialCorrectionCreditState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Approved-settlement correction credit',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-approved-settlement-credit` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const approvedSettlementCreditState = terminalDetail && !approvedSettlementCreditQuery.isFetching && !approvedSettlementCreditQuery.error
    ? approvedSettlementCreditQuery.data : null;
  const approvedSettlementCreditApplication = approvedSettlementCreditState && approvedSettlementCreditState.application?.reviewId === terminalDetail?.id
    ? approvedSettlementCreditState.application : null;
  const beforeSettlementDeductionQuery = useWorkingResource(
    ['admin', 'finance', 'before-settlement-correction-deduction', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getBeforeSettlementFinancialCorrectionDeductionState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Before-settlement correction deduction',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-before-settlement-deduction` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const beforeSettlementDeductionState = terminalDetail && !beforeSettlementDeductionQuery.isFetching && !beforeSettlementDeductionQuery.error
    ? beforeSettlementDeductionQuery.data : null;
  const beforeSettlementDeductionApplication = beforeSettlementDeductionState && beforeSettlementDeductionState.application?.reviewId === terminalDetail?.id
    ? beforeSettlementDeductionState.application : null;
  const approvedSettlementDeductionQuery = useWorkingResource(
    ['admin', 'finance', 'approved-settlement-correction-deduction', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getApprovedSettlementFinancialCorrectionDeductionState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Approved-settlement correction deduction',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-approved-settlement-deduction` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const approvedSettlementDeductionState = terminalDetail && !approvedSettlementDeductionQuery.isFetching && !approvedSettlementDeductionQuery.error
    ? approvedSettlementDeductionQuery.data : null;
  const approvedSettlementDeductionApplication = approvedSettlementDeductionState && approvedSettlementDeductionState.application?.reviewId === terminalDetail?.id
    ? approvedSettlementDeductionState.application : null;
  const draftPayoutCorrectionQuery = useWorkingResource(
    ['admin', 'finance', 'draft-payout-correction', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getDraftPayoutFinancialCorrectionState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Draft payout financial correction',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-draft-payout` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const draftPayoutCorrectionState = terminalDetail && !draftPayoutCorrectionQuery.isFetching && !draftPayoutCorrectionQuery.error
    ? draftPayoutCorrectionQuery.data : null;
  const draftPayoutCorrectionApplication = draftPayoutCorrectionState && draftPayoutCorrectionState.application?.reviewId === terminalDetail?.id
    ? draftPayoutCorrectionState.application : null;
  const reviewPayoutCorrectionQuery = useWorkingResource(
    ['admin', 'finance', 'review-payout-correction', terminalDetail?.id ?? 'none', terminalDetail?.updatedAt ?? 'none'],
    async ({ signal }) => {
      const result = await getReviewPayoutFinancialCorrectionState(terminalDetail!.id, signal);
      if (result.application && result.application.reviewId !== terminalDetail!.id) throw new Error('Correction history identity mismatch.');
      return result;
    },
    {
      routeName: 'Review payout financial correction',
      endpoint: terminalDetail ? `/admin/finance/refund-reviews/${terminalDetail.id}/financial-correction-review-payout` : '/admin/finance/refund-reviews',
      enabled: Boolean(terminalDetail),
    },
  );
  const reviewPayoutCorrectionState = terminalDetail && !reviewPayoutCorrectionQuery.isFetching && !reviewPayoutCorrectionQuery.error
    ? reviewPayoutCorrectionQuery.data : null;
  const reviewPayoutCorrectionApplication = reviewPayoutCorrectionState && reviewPayoutCorrectionState.application?.reviewId === terminalDetail?.id
    ? reviewPayoutCorrectionState.application : null;
  const reviewTarget = terminalDetail && !reviewQuery.isFetching && !reviewQuery.error ? JSON.stringify([terminalDetail.id, terminalDetail.economicVendorId, terminalDetail.updatedAt, terminalDetail.occurrenceCount]) : '';
  const financialTarget = correctionPreview && reviewTarget ? JSON.stringify([reviewTarget, correctionPreview.previewFingerprint]) : '';
  reviewTargetRef.current = reviewTarget;
  financialTargetRef.current = financialTarget;
  const invalidateTarget = () => { reviewTargetRef.current = ''; financialTargetRef.current = ''; };
  const currentReviewEftNotSentConfirmation = reviewEftNotSentConfirmation.reviewId === terminalDetail?.id && reviewEftNotSentConfirmation.target === financialTarget
    ? reviewEftNotSentConfirmation.value : false;
  const currentPaidReason = paidCorrectionReason.reviewId === terminalDetail?.id && paidCorrectionReason.target === financialTarget ? paidCorrectionReason.value : '';
  useEffect(() => { setTerminalActionNote(''); setTerminalResolutionOutcome(''); }, [reviewTarget]);

  const runPaidCorrection = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !paidCorrectionState?.eligible || paidCorrectionApplication ||
        paidCorrectionPending || !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_DEDUCTION' ||
        correctionPreview.difference.vendorPayableReversalMinor <= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setPaidCorrectionPending(true);
    setPaidCorrectionError(null);
    try {
      await applyPaidFinancialCorrectionDebt(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint,
        reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await paidCorrectionQuery.refetch();
    } catch (error) {
      if (!relevant()) return;
      setPaidCorrectionError(error instanceof Error ? error.message : 'Financial correction could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), paidCorrectionQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setPaidCorrectionPending(false);
    }
  };

  const runPaidCredit = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !paidCreditState?.eligible || paidCreditApplication ||
        paidCreditPending || !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_CREDIT' ||
        correctionPreview.difference.vendorPayableReversalMinor >= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setPaidCreditPending(true);
    setPaidCreditError(null);
    try {
      await applyPaidFinancialCorrectionCredit(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint,
        reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([paidCreditQuery.refetch(), paidCorrectionQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setPaidCreditError(error instanceof Error ? error.message : 'Financial correction credit could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), paidCreditQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setPaidCreditPending(false);
    }
  };

  const runBeforeSettlementCredit = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !beforeSettlementCreditState?.eligible ||
        beforeSettlementCreditApplication || beforeSettlementCreditPending ||
        !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_CREDIT' ||
        correctionPreview.difference.vendorPayableReversalMinor >= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setBeforeSettlementCreditPending(true);
    setBeforeSettlementCreditError(null);
    try {
      await applyBeforeSettlementFinancialCorrectionCredit(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint, reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([beforeSettlementCreditQuery.refetch(), paidCreditQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setBeforeSettlementCreditError(error instanceof Error ? error.message : 'Before-settlement credit could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), beforeSettlementCreditQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setBeforeSettlementCreditPending(false);
    }
  };

  const runBeforeSettlementDeduction = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !beforeSettlementDeductionState?.eligible ||
        beforeSettlementDeductionApplication || beforeSettlementDeductionPending ||
        !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_DEDUCTION' ||
        correctionPreview.difference.vendorPayableReversalMinor <= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setBeforeSettlementDeductionPending(true);
    setBeforeSettlementDeductionError(null);
    try {
      await applyBeforeSettlementFinancialCorrectionDeduction(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint, reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([beforeSettlementDeductionQuery.refetch(), paidCorrectionQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setBeforeSettlementDeductionError(error instanceof Error ? error.message : 'Before-settlement deduction could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), beforeSettlementDeductionQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setBeforeSettlementDeductionPending(false);
    }
  };

  const runApprovedSettlementCredit = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !approvedSettlementCreditState?.eligible ||
        approvedSettlementCreditApplication || approvedSettlementCreditPending ||
        !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_CREDIT' ||
        correctionPreview.difference.vendorPayableReversalMinor >= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setApprovedSettlementCreditPending(true);
    setApprovedSettlementCreditError(null);
    try {
      await applyApprovedSettlementFinancialCorrectionCredit(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint, reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([approvedSettlementCreditQuery.refetch(), beforeSettlementCreditQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setApprovedSettlementCreditError(error instanceof Error ? error.message : 'Approved-settlement credit could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), approvedSettlementCreditQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setApprovedSettlementCreditPending(false);
    }
  };

  const runApprovedSettlementDeduction = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !approvedSettlementDeductionState?.eligible ||
        typeof approvedSettlementDeductionState.approvedSettlement?.monetaryTarget !== 'boolean' ||
        approvedSettlementDeductionApplication || approvedSettlementDeductionPending ||
        !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection !== 'VENDOR_DEDUCTION' ||
        correctionPreview.difference.vendorPayableReversalMinor <= 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setApprovedSettlementDeductionPending(true);
    setApprovedSettlementDeductionError(null);
    try {
      await applyApprovedSettlementFinancialCorrectionDeduction(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint, reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([approvedSettlementDeductionQuery.refetch(), beforeSettlementDeductionQuery.refetch(),
        queryClient.invalidateQueries({queryKey:['finance']})]);
    } catch (error) {
      if (!relevant()) return;
      setApprovedSettlementDeductionError(error instanceof Error ? error.message : 'Approved-settlement deduction could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), approvedSettlementDeductionQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setApprovedSettlementDeductionPending(false);
    }
  };

  const runDraftPayoutCorrection = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !draftPayoutCorrectionState?.eligible ||
        !draftPayoutCorrectionState.draftPayout || draftPayoutCorrectionApplication || draftPayoutCorrectionPending ||
        !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection === 'NONE') return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setDraftPayoutCorrectionPending(true);
    setDraftPayoutCorrectionError(null);
    try {
      await applyDraftPayoutFinancialCorrection(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint, reason: currentPaidReason.trim(),
      });
      if (!relevant()) return;
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([draftPayoutCorrectionQuery.refetch(), approvedSettlementCreditQuery.refetch(),
        approvedSettlementDeductionQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setDraftPayoutCorrectionError(error instanceof Error ? error.message : 'Draft payout correction could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), draftPayoutCorrectionQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setDraftPayoutCorrectionPending(false);
    }
  };

  const runReviewPayoutCorrection = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!eligibleTerminalDetail || !correctionPreview || !reviewPayoutCorrectionState?.eligible ||
        !reviewPayoutCorrectionState.reviewPayout || reviewPayoutCorrectionApplication || reviewPayoutCorrectionPending ||
        !currentReviewEftNotSentConfirmation || !currentPaidReason.trim() || currentPaidReason.trim().length > 500 ||
        correctionPreview.economicDirection === 'NONE') return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setReviewPayoutCorrectionPending(true);
    setReviewPayoutCorrectionError(null);
    try {
      await applyReviewPayoutFinancialCorrection(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint,
        reason: currentPaidReason.trim(),
        confirmEftNotSent: true,
      });
      if (!relevant()) return;
      setReviewEftNotSentConfirmation({ reviewId: eligibleTerminalDetail.id, target: '', value: false });
      setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: '', value: '' });
      await Promise.all([reviewPayoutCorrectionQuery.refetch(), approvedSettlementCreditQuery.refetch(),
        approvedSettlementDeductionQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setReviewPayoutCorrectionError(error instanceof Error ? error.message : 'Review payout correction could not be applied.');
      await Promise.all([correctionPreviewQuery.refetch(), reviewPayoutCorrectionQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setReviewPayoutCorrectionPending(false);
    }
  };

  const runZeroNetAcknowledgement = async () => {
    if (!current() || busy.current || !financialTarget || financialTargetRef.current !== financialTarget) return;
    if (!correctionPreview || !eligibleTerminalDetail || zeroNetPending || zeroNetQuery.isFetching ||
        zeroNetQuery.error || zeroNetAcknowledgement || correctionPreview.currency !== 'TRY' ||
        correctionPreview.economicDirection !== 'NONE' ||
        correctionPreview.difference.vendorPayableReversalMinor !== 0) return;
    busy.current = true;
    const target = financialTarget;
    const relevant = () => current() && financialTargetRef.current === target;
    setZeroNetPending(true);
    setZeroNetError(null);
    try {
      await acknowledgeZeroNetReconciliation(eligibleTerminalDetail.id, {
        previewFingerprint: correctionPreview.previewFingerprint,
      });
      if (!relevant()) return;
      await zeroNetQuery.refetch();
    } catch (error) {
      if (!relevant()) return;
      setZeroNetError(error instanceof Error ? error.message : 'Zero-net reconciliation acknowledgement failed.');
      await Promise.all([correctionPreviewQuery.refetch(), zeroNetQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setZeroNetPending(false);
    }
  };

  const runTerminalReviewAction = async (action: 'acknowledge' | 'resolve' | 'reopen') => {
    if (!current() || busy.current || !reviewTarget || reviewTargetRef.current !== reviewTarget) return;
    if (!terminalDetail || terminalActionPending) return;
    busy.current = true;
    const target = reviewTarget;
    const relevant = () => current() && reviewTargetRef.current === target;
    setTerminalActionPending(true);
    setTerminalActionError(null);
    const freshness = {
      expectedStatus: terminalDetail.status,
      expectedUpdatedAt: terminalDetail.updatedAt,
      expectedOccurrenceCount: terminalDetail.occurrenceCount,
      note: terminalActionNote || null,
    };
    try {
      if (action === 'acknowledge') await acknowledgeAdminRefundReview(terminalDetail.id, freshness);
      if (!relevant()) return;
      if (action === 'reopen') await reopenAdminRefundReview(terminalDetail.id, freshness);
      if (!relevant()) return;
      if (action === 'resolve') {
        if (!terminalResolutionOutcome) {
          setTerminalActionError('Select a resolution outcome.');
          return;
        }
        await resolveAdminRefundReview(terminalDetail.id, {
          ...freshness,
          resolutionOutcome: terminalResolutionOutcome,
        });
      if (!relevant()) return;
      }
      setTerminalActionNote('');
      setTerminalResolutionOutcome('');
      await Promise.all([reviewQuery.refetch(), terminalDetailQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setTerminalActionError(error instanceof Error ? error.message : 'Refund review action failed.');
      await Promise.all([reviewQuery.refetch(), terminalDetailQuery.refetch()]);
    } finally {
      busy.current = false;
      if (!current()) return;
      setTerminalActionPending(false);
    }
  };


  const records = query.data?.records ?? [];
  const workflowCounts=query.data?.workflowCounts??Object.fromEntries(WORKFLOW_TABS.map(t=>[t.id,0]));
  const visibleRecords=records;
  const baseAdjustment=visibleRecords.find(r=>r.id===selectedId)??visibleRecords[0]??null;
  const exactAdjustment=useWorkingResource(['adjustment-history-detail',baseAdjustment?.id??'inactive',baseAdjustment?.updatedAt??''],({signal})=>getRefundAdjustmentHistoryDetail(currentVendorId,baseAdjustment!.id,signal),{enabled:Boolean(baseAdjustment),placeholderData:()=>undefined});
  const selectedAdjustment=exactAdjustment.data?.id===baseAdjustment?.id?exactAdjustment.data:baseAdjustment;
  useEffect(()=>setSelectedId(null),[query.data?.page.requestCursor,historyQuery]);
  const selectedWaitingReason = selectedAdjustment ? getWaitingReason(selectedAdjustment) : null;

  return (
    <section aria-label="Selected Vendor refund working area">
      <p>Selected Vendor: <strong>{currentVendorName}</strong> · {currentVendorId}</p>
      <section className="settlement-review-queue refund-adjustments-queue" aria-label="Refund adjustments queue">
        <div className="orders-workflow-tabs settlement-review-tabs refund-adjustments-tabs" aria-label="Refund adjustment workflow tabs">
          {WORKFLOW_TABS.map((tab) => (
            <button
              type="button"
              key={tab.id}
              className={workflowTab === tab.id ? 'is-active' : ''}
              onClick={() => setWorkflowTab(tab.id)}
            >
              <span>{tab.label}</span>
              <strong>{workflowCounts[tab.id]}</strong>
            </button>
          ))}
        </div>

        <FinanceHistoryNavigation history={query}/>
        <div className="op-toolbar settlement-review-filters refund-adjustments-filters" aria-label="Refund adjustment filters">
          <label className="op-search-input">
            <span>Search</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Vendor, order, refund" />
          </label>
          <label>
            <span>Status</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
              <option value="all">All statuses</option>
              <option value="pending">Needs Review</option>
              <option value="partially_applied">In Review</option>
              <option value="applied">Approved</option>
              <option value="blocked">Blocked</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
          <label>
            <span>Updated day from (UTC)</span>
            <input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
          </label>
          <label>
            <span>Updated day through (UTC)</span>
            <input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
          </label>
          <label className="op-checkbox-row settlement-review-high-value">
            <input
              type="checkbox"
              checked={highValueOnly}
              onChange={(event) => setHighValueOnly(event.currentTarget.checked)}
            />
            <span>High Value only</span>
          </label>
        </div>

        {query.isLoading ? <p className="page-description">Loading refund adjustments...</p> : null}
        {query.isError ? (
          <SectionErrorRetry
            description={query.error ?? 'Unable to load refund adjustments.'}
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {!query.isLoading && !query.isError && records.length === 0 ? (
          <EmptyStatePanel title="No refund adjustments found" description="Refund-driven payment adjustments will appear here when they require finance review." />
        ) : null}

        {!query.isLoading && !query.isError && records.length > 0 && visibleRecords.length === 0 ? (
          <p className="settlement-compact-empty">No refund adjustments match the selected workflow and filters.</p>
        ) : null}

        {!query.isLoading && !query.isError && visibleRecords.length > 0 ? (
          <div className="settlement-review-layout refund-adjustments-layout">
            <OperationalTable
              columns={['Vendor', 'Refund', 'Adjustment', 'Amount', 'Status', 'Next Action', 'Updated']}
              className="settlement-review-table refund-adjustments-table"
              stickyHeader={false}
            >
              {visibleRecords.map((adjustment) => {
                const vendorLabel = getVendorLabel(adjustment, currentVendorId, currentVendorName);
                return (
                  <OperationalTableRow
                    key={adjustment.id}
                    selected={adjustment.id === selectedAdjustment?.id}
                    onSelect={() => setSelectedId(adjustment.id)}
                  >
                    <span>
                      <strong>{vendorLabel}</strong>
                    </span>
                    <span>
                      <strong>{getOrderLabel(adjustment)}</strong>
                      <small>{getRefundReferenceLabel(adjustment)}</small>
                    </span>
                    <span>
                      <strong>{getAdjustmentType(adjustment)}</strong>
                      <small>{adjustment.reason}</small>
                    </span>
                    <span>
                      <strong>{formatSignedMinor(-Math.abs(adjustment.amountMinor), adjustment.currencyCode)}</strong>
                      <small>Remaining {formatMinor(adjustment.remainingAmountMinor, adjustment.currencyCode)}</small>
                    </span>
                    <span>
                      <StatusBadge tone={getStatusTone(adjustment.status)}>{STATUS_LABELS[adjustment.status]}</StatusBadge>
                    </span>
                    <span><strong>{getNextAction(adjustment)}</strong></span>
                    <span>{formatDate(adjustment.updatedAt)}</span>
                  </OperationalTableRow>
                );
              })}
            </OperationalTable>

            <aside className="op-side-panel settlement-review-panel refund-adjustments-panel" aria-label="Refund adjustment detail panel">
              {selectedAdjustment ? (
                <>
                  <MetadataGroup title="Summary">
                    <MetadataRow label="Vendor" value={getVendorLabel(selectedAdjustment, currentVendorId, currentVendorName)} />
                    <MetadataRow label="Order / Return" value={`${getOrderLabel(selectedAdjustment)} · ${getRefundReferenceLabel(selectedAdjustment)}`} />
                    <MetadataRow label="Refund Amount" value={formatMinor(selectedAdjustment.originalAmountMinor, selectedAdjustment.currencyCode)} />
                    <MetadataRow label="Adjustment Amount" value={formatSignedMinor(-Math.abs(selectedAdjustment.amountMinor), selectedAdjustment.currencyCode)} />
                    <MetadataRow label="Current Status" value={STATUS_LABELS[selectedAdjustment.status]} />
                  </MetadataGroup>

                  {selectedWaitingReason ? (
                    <section className="op-panel-section">
                      <h4>Current Blocker</h4>
                      <p className="page-description">{selectedWaitingReason}</p>
                    </section>
                  ) : null}

                  <MetadataGroup title="Next Action">
                    <MetadataRow label="Action" value={getNextAction(selectedAdjustment)} />
                  </MetadataGroup>

                  <MetadataGroup title="Payment Impact">
                    <MetadataRow
                      label="Remaining impact"
                      value={formatSignedMinor(-Math.abs(selectedAdjustment.remainingAmountMinor || selectedAdjustment.amountMinor), selectedAdjustment.currencyCode)}
                    />
                    <MetadataRow
                      label="Debt adjustment"
                      value={selectedAdjustment.appliedAmountMinor > 0 ? formatMinor(selectedAdjustment.appliedAmountMinor, selectedAdjustment.currencyCode) : 'No debt adjustment'}
                    />
                  </MetadataGroup>

                  <MetadataGroup title="Related Records">
                    <MetadataRow label="Order" value={getOrderLabel(selectedAdjustment)} />
                    <MetadataRow label="Return" value={getRefundReferenceLabel(selectedAdjustment)} />
                    <MetadataRow label="Settlement" value={getSettlementLabel(selectedAdjustment)} />
                    <MetadataRow label="Support" value="No linked support" />
                  </MetadataGroup>

                  <section className="op-panel-section">
                    <h4>Timeline</h4>
                    <ul className="settlement-review-timeline">
                      <li><strong>Refund recorded</strong><span>{formatDate(selectedAdjustment.createdAt)}</span></li>
                      <li><strong>Adjustment created</strong><span>{formatDate(eventTimestamp(selectedAdjustment, 'created') ?? selectedAdjustment.createdAt)}</span></li>
                      {selectedAdjustment.status === 'pending' ? <li><strong>Review started</strong><span>{formatDate(selectedAdjustment.createdAt)}</span></li> : null}
                      {eventTimestamp(selectedAdjustment, 'applied') || selectedAdjustment.status === 'applied' ? (
                        <li><strong>Applied</strong><span>{formatDate(eventTimestamp(selectedAdjustment, 'applied') ?? selectedAdjustment.updatedAt)}</span></li>
                      ) : null}
                      {selectedAdjustment.status === 'blocked' ? <li><strong>Blocked</strong><span>{formatDate(selectedAdjustment.updatedAt)}</span></li> : null}
                      {selectedAdjustment.status === 'cancelled' ? <li><strong>Cancelled</strong><span>{formatDate(selectedAdjustment.updatedAt)}</span></li> : null}
                    </ul>
                  </section>
                </>
              ) : (
                <p className="settlement-compact-empty">Select a refund adjustment to review.</p>
              )}
            </aside>
          </div>
        ) : null}
      </section>

      <section className="settlement-review-queue refund-review-queue" aria-label="Refund evidence conflicts">
        <div className="op-page-heading"><div><h2>Refund evidence conflicts</h2><p className="page-description">Terminal refund evidence requiring Admin investigation.</p></div></div>
        <div className="op-toolbar refund-review-filters" aria-label="Refund evidence conflict filters">
          <label>
            <span>Status</span>
            <select value={terminalStatusFilter} onChange={(event) => {
              setTerminalStatusFilter(event.target.value as 'all' | TerminalRefundReviewStatus);
              setTerminalOffset(0);
              invalidateTarget(); setSelectedTerminalId(null);
              setReviewEftNotSentConfirmation({ reviewId: '', target: '', value: false });
            }}>
              <option value="all">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="ACKNOWLEDGED">Acknowledged</option>
              <option value="RESOLVED">Resolved</option>
            </select>
          </label>
          <label>
            <span>Resolution outcome</span>
            <select value={terminalOutcomeFilter} onChange={(event) => {
              setTerminalOutcomeFilter(event.target.value as 'all' | TerminalRefundReviewResolutionOutcome);
              setTerminalOffset(0);
              invalidateTarget(); setSelectedTerminalId(null);
              setReviewEftNotSentConfirmation({ reviewId: '', target: '', value: false });
            }}>
              <option value="all">All outcomes</option>
              <option value="NO_CORRECTION_NEEDED">No correction needed</option>
              <option value="CORRECTION_REQUIRED">Correction required</option>
              <option value="INSUFFICIENT_EVIDENCE">Insufficient evidence</option>
            </select>
          </label>
        </div>
        {reviewQuery.isLoading ? <p className="page-description">Loading refund evidence conflicts...</p> : null}
        {reviewQuery.isError || terminalPage?.error ? <SectionErrorRetry
          description={terminalPage?.error ?? reviewQuery.error ?? 'Unable to load refund evidence conflicts.'}
          onRetry={() => void reviewQuery.refetch()}
        /> : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !terminalPage?.error && terminalPage?.count === 0 ? (
          <EmptyStatePanel title="No refund evidence conflicts" description="No terminal refund evidence conflicts are recorded for this vendor scope." />
        ) : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !terminalPage?.error && terminalPage?.count && terminalPage.items.length === 0 ? (
          <p className="settlement-compact-empty">No refund evidence conflicts on this page.</p>
        ) : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !terminalPage?.error && terminalPage?.items.length ? (
          <div className="settlement-review-layout refund-review-layout">
            <OperationalTable columns={['Order / refund', 'Vendor', 'Allocation', 'Conflict', 'Accepted refund', 'Status', 'Observed']} className="refund-review-table" stickyHeader={false}>
              {terminalPage.items.map((review) => <OperationalTableRow
                key={review.id}
                selected={review.id === selectedTerminalReview?.id}
                onSelect={() => {
                  invalidateTarget(); setSelectedTerminalId(review.id);
                  setReviewEftNotSentConfirmation({ reviewId: '', target: '', value: false });
                  setTerminalActionNote('');
                  setTerminalResolutionOutcome('');
                  setTerminalActionError(null);
                }}
              >
                <span><strong>{review.sourceShopifyOrderId}</strong><small>Refund {review.sourceShopifyRefundId}</small></span>
                <span>{review.vendorName ?? review.economicVendorId}</span>
                <span>{review.vendorAllocationId}</span>
                <span><strong>{review.conflictCategory}</strong><small>Stored {review.storedEvidenceHash?.slice(0, 12) ?? 'UNKNOWN'} · Incoming {review.incomingEvidenceHash?.slice(0, 12) ?? 'UNKNOWN'}</small></span>
                <span>{formatRecordedMoney(review.acceptedRecordedAmount, null, review.acceptedRecordedCurrency)}</span>
                <span><StatusBadge tone={review.status === 'RESOLVED' ? 'neutral' : 'attention'}>{review.status}</StatusBadge>{review.resolutionOutcome ? <small>{formatReviewOutcome(review.resolutionOutcome)}</small> : null}<small>{review.occurrenceCount} observation(s)</small></span>
                <span><strong>{formatDate(review.lastObservedAt)}</strong><small>First {formatDate(review.firstObservedAt)}</small></span>
              </OperationalTableRow>)}
            </OperationalTable>
            <aside className="op-side-panel refund-review-detail-panel" aria-label="Refund evidence review detail panel">
              {terminalDetailQuery.isLoading ? <p className="page-description">Loading review...</p> : null}
              {terminalDetailQuery.isError ? <SectionErrorRetry
                description={terminalDetailQuery.error ?? 'Unable to load refund evidence review.'}
                onRetry={() => void terminalDetailQuery.refetch()}
              /> : null}
              {terminalDetail ? (
                <>
                  <div className="op-side-panel-heading">
                    <div><p className="eyebrow">TERMINAL REFUND REVIEW</p><h3>{terminalDetail.sourceShopifyRefundId}</h3></div>
                    <StatusBadge tone={terminalDetail.status === 'RESOLVED' ? 'neutral' : 'attention'}>{terminalDetail.status}</StatusBadge>
                  </div>
                  <p className="page-description">Review actions do not change accepted finance.</p>
                  {terminalDetail.resolutionOutcome === 'CORRECTION_REQUIRED' && paidCorrectionState &&
                    !paidCorrectionApplication && !paidCreditApplication && !beforeSettlementCreditApplication &&
                    !beforeSettlementDeductionApplication ? (
                    <p className="op-alert op-tone-attention">Financial correction required. No financial correction has been applied.</p>
                  ) : null}

                  <MetadataGroup title="Review">
                    <MetadataRow label="Status" value={terminalDetail.status} />
                    <MetadataRow label="Resolution outcome" value={formatReviewOutcome(terminalDetail.resolutionOutcome)} />
                    <MetadataRow label="Conflict category" value={terminalDetail.conflictCategory} />
                    <MetadataRow label="Occurrences" value={terminalDetail.occurrenceCount} />
                    <MetadataRow label="First observed" value={formatDate(terminalDetail.firstObservedAt)} />
                    <MetadataRow label="Last observed" value={formatDate(terminalDetail.lastObservedAt)} />
                  </MetadataGroup>

                  <MetadataGroup title="References">
                    <MetadataRow label="Order" value={<Link to={`/admin/orders/${encodeURIComponent(terminalDetail.sourceShopifyOrderId)}`}>{terminalDetail.sourceShopifyOrderId}</Link>} />
                    <MetadataRow label="Refund" value={terminalDetail.sourceShopifyRefundId} />
                    <MetadataRow label="Vendor" value={terminalDetail.vendorName ?? terminalDetail.economicVendorId} />
                    <MetadataRow label="Allocation" value={terminalDetail.vendorAllocationId} />
                  </MetadataGroup>

                  <MetadataGroup title="Accepted finance">
                    <MetadataRow label="Accepted refund" value={formatRecordedMoney(terminalDetail.acceptedRecordedAmount, null, terminalDetail.acceptedRecordedCurrency)} />
                    <MetadataRow label="Currency" value={terminalDetail.acceptedRecordedCurrency ?? 'UNKNOWN'} />
                    <MetadataRow label="Ledger reference" value={terminalDetail.terminalRefundFinanceLedgerEntryId} />
                    <MetadataRow label="Snapshot reference" value={terminalDetail.storedEvidenceSnapshotId ?? 'UNKNOWN'} />
                  </MetadataGroup>

                  <MetadataGroup title="Evidence">
                    <MetadataRow label="Stored hash" value={terminalDetail.storedEvidenceHash ?? 'UNKNOWN'} />
                    <MetadataRow label="Incoming hash" value={terminalDetail.incomingEvidenceHash ?? 'UNKNOWN'} />
                    <MetadataRow label="Evidence version" value={terminalDetail.evidenceVersion ?? 'UNKNOWN'} />
                    <MetadataRow label="Normalization version" value={terminalDetail.normalizationVersion ?? 'UNKNOWN'} />
                    <MetadataRow label="Conflict summary" value={<code>{formatReviewJson(terminalDetail.conflictSummary)}</code>} />
                  </MetadataGroup>

                  {eligibleTerminalDetail ? (
                    <section className="op-panel-section" aria-label="Financial correction preview">
                      <h4>Financial correction preview</h4>
                      <p className="page-description">{paidCorrectionApplication || paidCreditApplication || beforeSettlementCreditApplication || beforeSettlementDeductionApplication || draftPayoutCorrectionApplication || reviewPayoutCorrectionApplication
                        ? 'Read-only calculation. Applied correction is shown below.'
                        : paidCorrectionState && paidCreditState && beforeSettlementCreditState && beforeSettlementDeductionState
                          ? 'Read-only calculation. No financial correction has been applied.'
                          : 'Read-only calculation. Checking correction history...'}</p>
                      {correctionPreviewQuery.isFetching ? <p className="page-description">Loading correction preview...</p> : null}
                      {correctionPreviewQuery.error ? <p className="op-alert op-tone-attention" role="status">Correction preview unavailable: {correctionPreviewQuery.error}</p> : null}
                      {correctionPreview ? (
                        <>
                          <MetadataGroup title="Authority">
                            <MetadataRow label="Vendor" value={correctionPreview.vendorId} />
                            <MetadataRow label="Allocation" value={correctionPreview.vendorAllocationId} />
                            <MetadataRow label="Refund" value={correctionPreview.sourceShopifyRefundId} />
                            <MetadataRow label="Historical SALE ledger" value={correctionPreview.historicalSaleFinanceLedgerEntryId} />
                            <MetadataRow label="Accepted REFUND ledger" value={correctionPreview.acceptedRefundFinanceLedgerEntryId} />
                            <MetadataRow label="Currency" value={correctionPreview.currency} />
                            <MetadataRow label="Evidence verification" value="Accepted and incoming evidence verified" />
                            <MetadataRow label="Preview identity" value={correctionPreview.previewFingerprint} />
                          </MetadataGroup>
                          <MetadataGroup title="Allocation-scoped refund effect">
                            <MetadataRow label="Accepted refund amount" value={formatMinor(correctionPreview.accepted.refundAmountMinor)} />
                            <MetadataRow label="Corrected refund amount" value={formatMinor(correctionPreview.corrected.refundAmountMinor)} />
                            <MetadataRow label="Refund difference" value={formatSignedMinor(correctionPreview.difference.refundAmountMinor)} />
                            <MetadataRow label="Accepted commission reversal" value={formatMinor(correctionPreview.accepted.commissionReversalMinor)} />
                            <MetadataRow label="Corrected commission reversal" value={formatMinor(correctionPreview.corrected.commissionReversalMinor)} />
                            <MetadataRow label="Commission difference" value={formatSignedMinor(correctionPreview.difference.commissionReversalMinor)} />
                            <MetadataRow label="Accepted commission VAT reversal" value={formatMinor(correctionPreview.accepted.commissionVatReversalMinor)} />
                            <MetadataRow label="Corrected commission VAT reversal" value={formatMinor(correctionPreview.corrected.commissionVatReversalMinor)} />
                            <MetadataRow label="Commission VAT difference" value={formatSignedMinor(correctionPreview.difference.commissionVatReversalMinor)} />
                            <MetadataRow label="Accepted vendor-payable effect" value={formatMinor(correctionPreview.accepted.vendorPayableReversalMinor)} />
                            <MetadataRow label="Corrected vendor-payable effect" value={formatMinor(correctionPreview.corrected.vendorPayableReversalMinor)} />
                            <MetadataRow label="Final vendor-payable difference" value={formatSignedMinor(correctionPreview.difference.vendorPayableReversalMinor)} />
                            <MetadataRow label="Economic direction" value={correctionPreview.economicDirection === 'VENDOR_DEDUCTION'
                              ? beforeSettlementDeductionState?.eligible || beforeSettlementDeductionApplication ||
                                  approvedSettlementDeductionState?.eligible || approvedSettlementDeductionApplication ||
                                  draftPayoutCorrectionState?.eligible || draftPayoutCorrectionApplication ||
                                  reviewPayoutCorrectionState?.eligible || reviewPayoutCorrectionApplication
                                ? 'Unpaid vendor entitlement decreases' : 'Vendor owes Sporgym more'
                              : correctionPreview.economicDirection === 'VENDOR_CREDIT'
                                ? 'Sporgym owes vendor more'
                                : 'No vendor monetary effect'} />
                          </MetadataGroup>
                          {correctionPreview.currency === 'TRY' && correctionPreview.economicDirection === 'NONE'
                            && correctionPreview.difference.vendorPayableReversalMinor === 0 ? (
                              <section className="op-panel-section" aria-label="Zero-net reconciliation">
                                <h5>Zero-net reconciliation</h5>
                                <p className="page-description">Acknowledgement records review of this calculation. It does not move money.</p>
                                {!zeroNetAcknowledgement && !zeroNetQuery.isFetching && !zeroNetQuery.error ? (
                                  <button type="button" disabled={zeroNetPending} onClick={() => void runZeroNetAcknowledgement()}>
                                    {zeroNetPending ? 'Acknowledging...' : 'Acknowledge zero-net reconciliation'}
                                  </button>
                                ) : null}
                                {zeroNetError ? <p className="op-alert op-tone-danger" role="alert">{zeroNetError}</p> : null}
                              </section>
                            ) : null}
                          {draftPayoutCorrectionState?.eligible && draftPayoutCorrectionState.draftPayout &&
                            !draftPayoutCorrectionApplication && correctionPreview.economicDirection !== 'NONE' ? (
                              <section className="op-panel-section" aria-label="Draft payout correction application">
                                <h5>Cancel draft payout &amp; apply correction</h5>
                                <p className="page-description">Current DRAFT payout {draftPayoutCorrectionState.draftPayout.id}: {formatMinor(draftPayoutCorrectionState.draftPayout.netAmountMinor)}. {correctionPreview.economicDirection === 'VENDOR_CREDIT'
                                  ? `Vendor credit: +${formatMinor(-correctionPreview.difference.vendorPayableReversalMinor)}. The credit requires a separate approved correction settlement before replacement payout preparation.`
                                  : `Vendor deduction: -${formatMinor(correctionPreview.difference.vendorPayableReversalMinor)}. This reduces the next payout entitlement and does not create vendor debt.`} The DRAFT payout will be cancelled but remain visible in history. No replacement payout is created automatically; prepare one afterward.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={draftPayoutCorrectionPending || !currentPaidReason.trim()} onClick={() => void runDraftPayoutCorrection()}>
                                  {draftPayoutCorrectionPending ? 'Applying...' : 'Cancel Draft Payout & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {reviewPayoutCorrectionState?.eligible && reviewPayoutCorrectionState.reviewPayout &&
                            !reviewPayoutCorrectionApplication && correctionPreview.economicDirection !== 'NONE' ? (
                              <section className="op-panel-section" aria-label="Review payout correction application">
                                <h5>Cancel review payout &amp; apply correction</h5>
                                <p className="page-description">Current REVIEW payout {reviewPayoutCorrectionState.reviewPayout.id}: gross {formatMinor(reviewPayoutCorrectionState.reviewPayout.grossAmountMinor)}, net {formatMinor(reviewPayoutCorrectionState.reviewPayout.netAmountMinor)}. {correctionPreview.economicDirection === 'VENDOR_CREDIT'
                                  ? `Vendor credit: +${formatMinor(-correctionPreview.difference.vendorPayableReversalMinor)}. The credit requires a separate approved correction settlement before replacement payout preparation.`
                                  : `Vendor deduction: -${formatMinor(correctionPreview.difference.vendorPayableReversalMinor)}. This reduces the next payout entitlement and does not create vendor debt.`} The REVIEW payout will be cancelled but remain visible in history. No replacement payout is created automatically; prepare one afterward.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <label><input type="checkbox" checked={currentReviewEftNotSentConfirmation} onChange={(event) => setReviewEftNotSentConfirmation({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.checked })} /> I confirm that no external bank/EFT instruction for this payout has been sent.</label>
                                <button type="button" disabled={reviewPayoutCorrectionPending || !currentPaidReason.trim() || !currentReviewEftNotSentConfirmation} onClick={() => void runReviewPayoutCorrection()}>
                                  {reviewPayoutCorrectionPending ? 'Applying...' : 'Cancel Review Payout & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_DEDUCTION' &&
                            correctionPreview.difference.vendorPayableReversalMinor > 0 && paidCorrectionState?.eligible &&
                            !paidCorrectionApplication ? (
                              <section className="op-panel-section" aria-label="Paid correction debt application">
                                <h5>Paid payout vendor debt</h5>
                                <p className="page-description">Applying {formatMinor(correctionPreview.difference.vendorPayableReversalMinor)} creates a new future vendor debt. The historical PAID payout remains unchanged.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={paidCorrectionPending || !currentPaidReason.trim()} onClick={() => void runPaidCorrection()}>
                                  {paidCorrectionPending ? 'Applying...' : 'Approve & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_DEDUCTION' &&
                            correctionPreview.difference.vendorPayableReversalMinor > 0 &&
                            beforeSettlementDeductionState?.eligible && !beforeSettlementDeductionApplication ? (
                              <section className="op-panel-section" aria-label="Before-settlement correction deduction application">
                                <h5>Before-settlement vendor entitlement reduction</h5>
                                <p className="page-description">Gross Financial Correction deduction: {formatMinor(correctionPreview.difference.vendorPayableReversalMinor)}. No current settlement or payout exists for the affected finance. This reduces unpaid entitlement; it does not create vendor debt.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={beforeSettlementDeductionPending || !currentPaidReason.trim()} onClick={() => void runBeforeSettlementDeduction()}>
                                  {beforeSettlementDeductionPending ? 'Applying...' : 'Approve & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_DEDUCTION' &&
                            correctionPreview.difference.vendorPayableReversalMinor > 0 &&
                            approvedSettlementDeductionState?.eligible && !approvedSettlementDeductionApplication ? (
                              <section className="op-panel-section" aria-label="Approved-settlement correction deduction application">
                                <h5>Approved settlement vendor entitlement reduction</h5>
                                {approvedSettlementDeductionState.approvedSettlement?.monetaryTarget ? (
                                  <p className="page-description">Original approved Settlement remains {formatMinor(approvedSettlementDeductionState.approvedSettlement.netPayableMinor)}. The {formatMinor(correctionPreview.difference.vendorPayableReversalMinor)} deduction carries forward to subsequent eligible Settlement authority.</p>
                                ) : approvedSettlementDeductionState.approvedSettlement?.monetaryTarget === false ? (
                                <p className="page-description">Historical approved settlement: {formatMinor(approvedSettlementDeductionState.approvedSettlement?.netPayableMinor)}. Financial Correction: -{formatMinor(correctionPreview.difference.vendorPayableReversalMinor)}. Expected first payout entitlement before existing vendor debt: {formatMinor((approvedSettlementDeductionState.approvedSettlement?.netPayableMinor ?? 0) - correctionPreview.difference.vendorPayableReversalMinor)}. The historical approved settlement remains unchanged. This does not create vendor debt.</p>
                                ) : <p role="alert">Settlement contract unavailable. Refresh before applying.</p>}
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={typeof approvedSettlementDeductionState.approvedSettlement?.monetaryTarget !== 'boolean' || approvedSettlementDeductionPending || !currentPaidReason.trim()} onClick={() => void runApprovedSettlementDeduction()}>
                                  {approvedSettlementDeductionPending ? 'Applying...' : 'Approve & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_CREDIT' &&
                            correctionPreview.difference.vendorPayableReversalMinor < 0 && paidCreditState?.eligible &&
                            !paidCreditApplication ? (
                              <section className="op-panel-section" aria-label="Paid correction credit application">
                                <h5>Paid payout vendor credit</h5>
                                <p className="page-description">Applying {formatMinor(-correctionPreview.difference.vendorPayableReversalMinor)} creates a standalone future vendor payable credit. The historical PAID payout remains unchanged.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={paidCreditPending || !currentPaidReason.trim()} onClick={() => void runPaidCredit()}>
                                  {paidCreditPending ? 'Applying...' : 'Approve & Apply Credit'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_CREDIT' &&
                            correctionPreview.difference.vendorPayableReversalMinor < 0 &&
                            beforeSettlementCreditState?.eligible && !beforeSettlementCreditApplication ? (
                              <section className="op-panel-section" aria-label="Before-settlement correction credit application">
                                <h5>Before-settlement vendor credit</h5>
                                <p className="page-description">Sporgym owes vendor {formatMinor(-correctionPreview.difference.vendorPayableReversalMinor)}. This creates a separate gross future payable source. No current settlement or payout exists for the affected finance.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={beforeSettlementCreditPending || !currentPaidReason.trim()} onClick={() => void runBeforeSettlementCredit()}>
                                  {beforeSettlementCreditPending ? 'Applying...' : 'Approve & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_CREDIT' &&
                            correctionPreview.difference.vendorPayableReversalMinor < 0 &&
                            approvedSettlementCreditState?.eligible && !approvedSettlementCreditApplication ? (
                              <section className="op-panel-section" aria-label="Approved-settlement correction credit application">
                                <h5>Approved settlement vendor credit</h5>
                                <p className="page-description">Historical approved settlement: {formatMinor(approvedSettlementCreditState.approvedSettlement?.netPayableMinor)}. Sporgym owes vendor an additional {formatMinor(-correctionPreview.difference.vendorPayableReversalMinor)}. No payout has been created. The historical settlement stays unchanged; this separate credit must enter an approved correction settlement before the first payout can be prepared.</p>
                                <label><span>Required Admin reason</span><textarea maxLength={500} value={currentPaidReason} onChange={(event) => setPaidCorrectionReason({ reviewId: eligibleTerminalDetail.id, target: financialTarget, value: event.target.value })} /></label>
                                <button type="button" disabled={approvedSettlementCreditPending || !currentPaidReason.trim()} onClick={() => void runApprovedSettlementCredit()}>
                                  {approvedSettlementCreditPending ? 'Applying...' : 'Approve & Apply Correction'}
                                </button>
                              </section>
                            ) : null}
                          {correctionPreview.economicDirection === 'VENDOR_CREDIT' &&
                            !paidCreditState?.eligible && !beforeSettlementCreditState?.eligible &&
                            !approvedSettlementCreditState?.eligible && !draftPayoutCorrectionState?.eligible &&
                            !reviewPayoutCorrectionState?.eligible && !reviewPayoutCorrectionApplication &&
                            !paidCreditApplication && !beforeSettlementCreditApplication && !approvedSettlementCreditApplication &&
                            !paidCreditQuery.isFetching && !beforeSettlementCreditQuery.isFetching && !approvedSettlementCreditQuery.isFetching &&
                            !reviewPayoutCorrectionQuery.isFetching ? (
                              <p className="op-alert op-tone-attention">Vendor credit application is unavailable for this review.</p>
                            ) : null}
                        </>
                      ) : null}
                    </section>
                  ) : null}
                  {paidCorrectionError ? <p className="op-alert op-tone-danger" role="alert">{paidCorrectionError}</p> : null}
                  {paidCorrectionQuery.error ? <p className="op-alert op-tone-attention" role="status">Paid correction history unavailable: {paidCorrectionQuery.error}</p> : null}
                  {paidCorrectionApplication ? (
                    <MetadataGroup title="Applied financial correction">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor deduction" />
                      <MetadataRow label="Correction debt" value={formatMinor(paidCorrectionApplication.authorizedDebtMinor)} />
                      <MetadataRow label="Admin actor" value={paidCorrectionApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(paidCorrectionApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={paidCorrectionApplication.id} />
                      <MetadataRow label="Debt event" value={paidCorrectionApplication.vendorBalanceEventId} />
                      <MetadataRow label="Historical PAID payout" value={paidCorrectionApplication.historicalPayoutBatchId} />
                      <MetadataRow label="Historical payout paid at" value={formatDate(paidCorrectionApplication.historicalPayoutPaidAt)} />
                      <MetadataRow label="Reason" value={paidCorrectionApplication.reason} />
                      <p className="page-description">The historical PAID payout was not modified. This debt affects future payout balance.</p>
                    </MetadataGroup>
                  ) : null}
                  {paidCreditError ? <p className="op-alert op-tone-danger" role="alert">{paidCreditError}</p> : null}
                  {paidCreditQuery.error ? <p className="op-alert op-tone-attention" role="status">Paid credit history unavailable: {paidCreditQuery.error}</p> : null}
                  {paidCreditApplication ? (
                    <MetadataGroup title="Applied financial correction credit">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor credit" />
                      <MetadataRow label="Gross credit" value={formatMinor(paidCreditApplication.grossCreditMinor)} />
                      <MetadataRow label="Admin actor" value={paidCreditApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(paidCreditApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={paidCreditApplication.id} />
                      <MetadataRow label="Credit source" value={paidCreditApplication.creditId} />
                      <MetadataRow label="Historical PAID payout" value={paidCreditApplication.historicalPayoutBatchId} />
                      <MetadataRow label="Historical payout paid at" value={formatDate(paidCreditApplication.historicalPayoutPaidAt)} />
                      <MetadataRow label="Settlement" value={paidCreditApplication.settlementApprovalId ?? 'Not yet settled'} />
                      <MetadataRow label="Payout" value={paidCreditApplication.payoutBatchId ?? 'Not yet paid'} />
                      <MetadataRow label="Reason" value={paidCreditApplication.reason} />
                      <p className="page-description">The historical PAID payout was not modified. This separate gross credit can enter a future settlement and payout.</p>
                    </MetadataGroup>
                  ) : null}
                  {beforeSettlementCreditError ? <p className="op-alert op-tone-danger" role="alert">{beforeSettlementCreditError}</p> : null}
                  {beforeSettlementCreditQuery.error ? <p className="op-alert op-tone-attention" role="status">Before-settlement credit history unavailable: {beforeSettlementCreditQuery.error}</p> : null}
                  {beforeSettlementCreditApplication ? (
                    <MetadataGroup title="Applied before-settlement financial correction credit">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor credit" />
                      <MetadataRow label="Gross credit" value={formatMinor(beforeSettlementCreditApplication.grossCreditMinor)} />
                      <MetadataRow label="Admin actor" value={beforeSettlementCreditApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(beforeSettlementCreditApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={beforeSettlementCreditApplication.id} />
                      <MetadataRow label="Credit source" value={beforeSettlementCreditApplication.creditId} />
                      <MetadataRow label="Route" value="Before settlement" />
                      <MetadataRow label="Settlement" value={beforeSettlementCreditApplication.settlementApprovalId ?? 'Not yet settled'} />
                      <MetadataRow label="Payout" value={beforeSettlementCreditApplication.payoutBatchId ?? 'Not yet paid'} />
                      <MetadataRow label="Reason" value={beforeSettlementCreditApplication.reason} />
                      <p className="page-description">This separate gross credit can enter a future settlement and payout.</p>
                    </MetadataGroup>
                  ) : null}
                  {approvedSettlementCreditError ? <p className="op-alert op-tone-danger" role="alert">{approvedSettlementCreditError}</p> : null}
                  {approvedSettlementCreditQuery.error ? <p className="op-alert op-tone-attention" role="status">Approved-settlement credit history unavailable: {approvedSettlementCreditQuery.error}</p> : null}
                  {approvedSettlementCreditApplication ? (
                    <MetadataGroup title="Applied approved-settlement financial correction credit">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor credit" />
                      <MetadataRow label="Gross credit" value={formatMinor(approvedSettlementCreditApplication.grossCreditMinor)} />
                      <MetadataRow label="Admin actor" value={approvedSettlementCreditApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(approvedSettlementCreditApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={approvedSettlementCreditApplication.id} />
                      <MetadataRow label="Credit source" value={approvedSettlementCreditApplication.creditId} />
                      <MetadataRow label="Historical approved settlement" value={approvedSettlementCreditApplication.historicalApprovedSettlementId} />
                      <MetadataRow label="Historical approved amount" value={formatMinor(approvedSettlementCreditApplication.historicalApprovedSettlementNetMinor)} />
                      <MetadataRow label="Correction settlement" value={approvedSettlementCreditApplication.settlementApprovalId ?? 'Not yet settled'} />
                      <MetadataRow label="Payout" value={approvedSettlementCreditApplication.payoutBatchId ?? 'Not yet paid'} />
                      <MetadataRow label="Reason" value={approvedSettlementCreditApplication.reason} />
                      <p className="page-description">The historical approved settlement was not modified. This separate gross credit must be approved for settlement before payout preparation.</p>
                    </MetadataGroup>
                  ) : null}
                  {beforeSettlementDeductionError ? <p className="op-alert op-tone-danger" role="alert">{beforeSettlementDeductionError}</p> : null}
                  {beforeSettlementDeductionQuery.error ? <p className="op-alert op-tone-attention" role="status">Before-settlement deduction history unavailable: {beforeSettlementDeductionQuery.error}</p> : null}
                  {beforeSettlementDeductionApplication ? (
                    <MetadataGroup title="Applied before-settlement financial correction deduction">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor entitlement reduction" />
                      <MetadataRow label="Gross deduction" value={formatMinor(beforeSettlementDeductionApplication.grossDeductionMinor)} />
                      <MetadataRow label="Admin actor" value={beforeSettlementDeductionApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(beforeSettlementDeductionApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={beforeSettlementDeductionApplication.id} />
                      <MetadataRow label="Deduction source" value={beforeSettlementDeductionApplication.deductionId} />
                      <MetadataRow label="Route" value="Before settlement" />
                      <MetadataRow label="Settlement" value={beforeSettlementDeductionApplication.settlementApprovalId ?? 'Not yet settled'} />
                      <MetadataRow label="Payout" value={beforeSettlementDeductionApplication.payoutBatchId ?? 'Not yet paid'} />
                      <MetadataRow label="Reason" value={beforeSettlementDeductionApplication.reason} />
                      <p className="page-description">This is a separate reduction of unpaid entitlement, not vendor debt.</p>
                    </MetadataGroup>
                  ) : null}
                  {approvedSettlementDeductionError ? <p className="op-alert op-tone-danger" role="alert">{approvedSettlementDeductionError}</p> : null}
                  {approvedSettlementDeductionQuery.error ? <p className="op-alert op-tone-attention" role="status">Approved-settlement deduction history unavailable: {approvedSettlementDeductionQuery.error}</p> : null}
                  {approvedSettlementDeductionApplication ? (
                    <MetadataGroup title="Applied approved-settlement financial correction deduction">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value="Vendor entitlement reduction" />
                      <MetadataRow label="Gross deduction" value={formatMinor(approvedSettlementDeductionApplication.grossDeductionMinor)} />
                      <MetadataRow label="Admin actor" value={approvedSettlementDeductionApplication.authorizedByUserId} />
                      <MetadataRow label="Applied at" value={formatDate(approvedSettlementDeductionApplication.appliedAt)} />
                      <MetadataRow label="Correction authority" value={approvedSettlementDeductionApplication.id} />
                      <MetadataRow label="Deduction source" value={approvedSettlementDeductionApplication.deductionId} />
                      {approvedSettlementDeductionApplication.route === 'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1' ? <>
                        <MetadataRow label="Original approved Settlement" value={approvedSettlementDeductionApplication.historicalApprovedSettlementId} />
                        <MetadataRow label="Original approved amount" value={formatMinor(approvedSettlementDeductionApplication.historicalApprovedSettlementNetMinor)} />
                        <p className="page-description">The original approved amount remains unchanged. This deduction carries forward to subsequent eligible Settlement authority.</p>
                      </> : <>
                      <MetadataRow label="Historical approved settlement" value={approvedSettlementDeductionApplication.historicalApprovedSettlementId} />
                      <MetadataRow label="Reserved coverage" value={formatMinor(approvedSettlementDeductionApplication.coverageAmountMinor)} />
                      <MetadataRow label="Coverage" value={approvedSettlementDeductionApplication.coverageId} />
                      <p className="page-description">The historical approved settlement was not modified. This separate deduction reduces the first payout entitlement; it is not vendor debt.</p>
                      <MetadataRow label="Payout" value={approvedSettlementDeductionApplication.payoutBatchId ?? 'Not yet paid'} />
                      </>}
                      <MetadataRow label="Reason" value={approvedSettlementDeductionApplication.reason} />
                    </MetadataGroup>
                  ) : null}
                  {draftPayoutCorrectionError ? <p className="op-alert op-tone-danger" role="alert">{draftPayoutCorrectionError}</p> : null}
                  {draftPayoutCorrectionQuery.error ? <p className="op-alert op-tone-attention" role="status">Draft payout correction history unavailable: {draftPayoutCorrectionQuery.error}</p> : null}
                  {draftPayoutCorrectionApplication ? (
                    <MetadataGroup title="Applied draft payout financial correction">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value={draftPayoutCorrectionApplication.direction === 'VENDOR_CREDIT' ? 'Vendor credit' : 'Vendor deduction'} />
                      <MetadataRow label="Correction amount" value={formatMinor(draftPayoutCorrectionApplication.amountMinor)} />
                      <MetadataRow label="Cancelled DRAFT payout" value={draftPayoutCorrectionApplication.historicalPayoutBatchId} />
                      <MetadataRow label="Original payout amount" value={formatMinor(draftPayoutCorrectionApplication.historicalPayoutNetMinor)} />
                      <MetadataRow label="Cancelled at" value={formatDate(draftPayoutCorrectionApplication.historicalPayoutCancelledAt)} />
                      <MetadataRow label="Correction authority" value={draftPayoutCorrectionApplication.id} />
                      <MetadataRow label="Admin actor" value={draftPayoutCorrectionApplication.authorizedByUserId} />
                      <MetadataRow label="Reason" value={draftPayoutCorrectionApplication.reason} />
                      <p className="page-description">The original payout snapshot remains in history. Prepare a new payout separately from current financial sources.</p>
                    </MetadataGroup>
                  ) : null}
                  {reviewPayoutCorrectionError ? <p className="op-alert op-tone-danger" role="alert">{reviewPayoutCorrectionError}</p> : null}
                  {reviewPayoutCorrectionQuery.error ? <p className="op-alert op-tone-attention" role="status">Review payout correction history unavailable: {reviewPayoutCorrectionQuery.error}</p> : null}
                  {reviewPayoutCorrectionApplication ? (
                    <MetadataGroup title="Applied review payout financial correction">
                      <MetadataRow label="Status" value="Applied" />
                      <MetadataRow label="Direction" value={reviewPayoutCorrectionApplication.direction === 'VENDOR_CREDIT' ? 'Vendor credit' : 'Vendor deduction'} />
                      <MetadataRow label="Correction amount" value={formatMinor(reviewPayoutCorrectionApplication.amountMinor)} />
                      <MetadataRow label="Cancelled REVIEW payout" value={reviewPayoutCorrectionApplication.historicalPayoutBatchId} />
                      <MetadataRow label="Original payout amount" value={formatMinor(reviewPayoutCorrectionApplication.historicalPayoutNetMinor)} />
                      <MetadataRow label="Cancelled at" value={formatDate(reviewPayoutCorrectionApplication.historicalPayoutCancelledAt)} />
                      <MetadataRow label="EFT not sent confirmed at" value={formatDate(reviewPayoutCorrectionApplication.eftNotSentConfirmedAt)} />
                      <MetadataRow label="Confirmation" value="No external bank/EFT instruction for this payout had been sent" />
                      <MetadataRow label="Correction authority" value={reviewPayoutCorrectionApplication.id} />
                      <MetadataRow label="Admin actor" value={reviewPayoutCorrectionApplication.authorizedByUserId} />
                      <MetadataRow label="Reason" value={reviewPayoutCorrectionApplication.reason} />
                      <p className="page-description">The original payout snapshot remains in history. Prepare a new payout separately from current financial sources.</p>
                    </MetadataGroup>
                  ) : null}
                  {zeroNetQuery.error ? <p className="op-alert op-tone-attention" role="status">Zero-net acknowledgement history unavailable: {zeroNetQuery.error}</p> : null}
                  {zeroNetAcknowledgement ? (
                    <MetadataGroup title="Zero-net reconciliation acknowledgement">
                      <MetadataRow label="Status" value="Acknowledged — no vendor monetary effect" />
                      <MetadataRow label="Admin actor" value={zeroNetAcknowledgement.acknowledgedByUserId} />
                      <MetadataRow label="Acknowledged at" value={formatDate(zeroNetAcknowledgement.acknowledgedAt)} />
                      {zeroNetAcknowledgement.note ? <MetadataRow label="Note" value={zeroNetAcknowledgement.note} /> : null}
                    </MetadataGroup>
                  ) : null}

                  <section className="op-panel-section">
                    <h4>History</h4>
                    <ul className="settlement-review-timeline">
                      {terminalDetail.events.map((event) => (
                        <li key={event.id}>
                          <strong>{event.eventType}</strong>
                          <span>{formatDate(event.createdAt)}</span>
                          {event.actorName || event.actorUserId ? <small>{event.actorName ?? event.actorUserId}</small> : null}
                          {event.resolutionOutcome ? <small>{formatReviewOutcome(event.resolutionOutcome)}</small> : null}
                          {event.note ? <small>{event.note}</small> : null}
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="op-panel-section" aria-label="Refund evidence review actions">
                    <h4>Review action</h4>
                    {terminalDetail.status === 'ACKNOWLEDGED' ? (
                      <label>
                        <span>Resolution outcome</span>
                        <select value={terminalResolutionOutcome} onChange={(event) => setTerminalResolutionOutcome(event.target.value as TerminalRefundReviewResolutionOutcome)}>
                          <option value="">Select outcome</option>
                          <option value="NO_CORRECTION_NEEDED">No correction needed</option>
                          <option value="CORRECTION_REQUIRED">Correction required</option>
                          <option value="INSUFFICIENT_EVIDENCE">Insufficient evidence</option>
                        </select>
                      </label>
                    ) : null}
                    <label>
                      <span>Optional note</span>
                      <textarea value={terminalActionNote} onChange={(event) => setTerminalActionNote(event.target.value)} />
                    </label>
                    {terminalActionError ? <p className="op-alert op-tone-danger" role="alert">{terminalActionError}</p> : null}
                    {terminalDetail.status === 'ACTIVE' ? <button type="button" disabled={terminalActionPending} onClick={() => void runTerminalReviewAction('acknowledge')}>Acknowledge</button> : null}
                    {terminalDetail.status === 'ACKNOWLEDGED' ? <button type="button" disabled={terminalActionPending || !terminalResolutionOutcome} onClick={() => void runTerminalReviewAction('resolve')}>Resolve</button> : null}
                    {terminalDetail.status === 'RESOLVED' ? <button type="button" disabled={terminalActionPending} onClick={() => void runTerminalReviewAction('reopen')}>Reopen</button> : null}
                  </section>
                </>
              ) : null}
            </aside>
          </div>
        ) : null}
        {terminalPage && !terminalPage.error && (terminalPage.count > REVIEW_PAGE_SIZE || terminalOffset > 0) ? <div className="op-toolbar refund-review-pagination">
          <button type="button" disabled={terminalOffset === 0} onClick={() => { setReviewEftNotSentConfirmation({ reviewId: '', target: '', value: false }); setTerminalOffset(Math.max(0, terminalOffset - REVIEW_PAGE_SIZE)); }}>Previous conflicts</button>
          <span>{terminalPage.items.length ? `${terminalOffset + 1}–${Math.min(terminalOffset + REVIEW_PAGE_SIZE, terminalPage.count)}` : '0'} of {terminalPage.count}</span>
          <button type="button" disabled={terminalOffset + REVIEW_PAGE_SIZE >= terminalPage.count} onClick={() => { setReviewEftNotSentConfirmation({ reviewId: '', target: '', value: false }); setTerminalOffset(terminalOffset + REVIEW_PAGE_SIZE); }}>Next conflicts</button>
        </div> : null}
      </section>

      <LegacyRefundReviews vendorId={currentVendorId} ownerKey={ownerKey} isCurrent={current} inspection={false}/>

    </section>
  );
}


// Existing legacy presentation reused in selected work and in the approved inspection exception.
function LegacyRefundReviews({ vendorId, ownerKey, isCurrent, inspection }: {
  vendorId: string | null; ownerKey: string; isCurrent: () => boolean; inspection: boolean;
}) {
  const active = useRef(true), busy = useRef(false), targetRef = useRef('');
  const [syncPending, setSyncPending] = useState(false), [syncError, setSyncError] = useState<string | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const current = () => active.current && isCurrent();
  const invalidateTarget = () => { targetRef.current = ''; };
  const [legacyOffset, setLegacyOffset] = useState(0);
  const [selectedLegacyId, setSelectedLegacyId] = useState<string | null>(null);
  const [legacyStatusFilter, setLegacyStatusFilter] = useState<'all' | LegacyRefundReviewStatus>('all');
  const [legacyOutcomeFilter, setLegacyOutcomeFilter] = useState<'all' | LegacyRefundReviewResolutionOutcome>('all');
  const [legacyAttributionFilter, setLegacyAttributionFilter] = useState<'all' | 'EXACT' | 'AMBIGUOUS'>('all');
  const [legacyActionNote, setLegacyActionNote] = useState('');
  const [legacyResolutionOutcome, setLegacyResolutionOutcome] = useState<LegacyRefundReviewResolutionOutcome | ''>('');
  const [legacyActionPending, setLegacyActionPending] = useState(false);
  const [legacyActionError, setLegacyActionError] = useState<string | null>(null);
  const reviewQuery = useQueryResource([ownerKey, 'legacy', vendorId, legacyOffset, legacyStatusFilter, legacyOutcomeFilter, legacyAttributionFilter],
    async ({ signal }) => {
      if (!current()) throw new Error('Admin review context changed.');
      const result = await listAdminRefundReviews({ vendorId, terminalLimit: 1, terminalOffset: 0,
        legacyLimit: REVIEW_PAGE_SIZE, legacyOffset,
        legacyStatus: legacyStatusFilter === 'all' ? null : legacyStatusFilter,
        legacyResolutionOutcome: legacyOutcomeFilter === 'all' ? null : legacyOutcomeFilter,
        legacyAttribution: legacyAttributionFilter === 'all' ? null : legacyAttributionFilter, signal });
      if (!current()) throw new Error('Admin review context changed.');
      return validateReviewScope(result, vendorId);
    }, { placeholderData: () => undefined });
  const legacyPage = reviewQuery.data?.legacyCandidates;
  const selectedLegacyReview = legacyPage?.items.find(row => row.id === selectedLegacyId) ?? legacyPage?.items[0] ?? null;
  const legacyDetailQuery = useQueryResource([ownerKey, 'legacy-detail', selectedLegacyReview?.id ?? 'none', selectedLegacyReview?.observedVendorId],
    async ({ signal }) => {
      if (!current() || !selectedLegacyReview) throw new Error('Admin review target changed.');
      const result = await getAdminLegacyRefundReview(selectedLegacyReview.id, signal);
      if (!current()) throw new Error('Admin review context changed.');
      if (result.review.id !== selectedLegacyReview.id || result.review.observedVendorId !== selectedLegacyReview.observedVendorId ||
          (vendorId !== null && result.review.observedVendorId !== vendorId)) throw new Error('Legacy review detail ownership mismatch.');
      return result;
    }, { enabled: Boolean(selectedLegacyReview), placeholderData: () => undefined });
  const legacyDetail = selectedLegacyReview && !legacyDetailQuery.isFetching && !legacyDetailQuery.error && legacyDetailQuery.data?.review.id === selectedLegacyReview.id
    && legacyDetailQuery.data.review.observedVendorId === selectedLegacyReview.observedVendorId
    ? legacyDetailQuery.data.review : null;
  const allowsAction = Boolean(legacyDetail && (!inspection || legacyDetail.observedVendorId === null));
  const canAct = allowsAction && !reviewQuery.isFetching && !reviewQuery.error;
  const target = legacyDetail ? JSON.stringify([legacyDetail.id, legacyDetail.observedVendorId, legacyDetail.status, legacyDetail.updatedAt, legacyDetail.occurrenceCount]) : '';
  targetRef.current = target;
  useEffect(() => { setLegacyActionNote(''); setLegacyResolutionOutcome(''); }, [target]);
  async function syncSelected() {
    if (inspection || !vendorId || !current() || busy.current) return;
    busy.current = true; setSyncPending(true); setSyncError(null); invalidateTarget();
    try {
      await syncLegacyRefundReviews(vendorId);
      if (!current()) return;
      setLegacyOffset(0); setSelectedLegacyId(null); await reviewQuery.refetch();
    } catch (error) {
      if (current()) setSyncError(error instanceof Error ? error.message : 'Legacy Sync failed.');
    } finally { busy.current = false; if (current()) setSyncPending(false); }
  }
  const runLegacyReviewAction = async (action: 'acknowledge' | 'resolve' | 'reopen') => {
    if (!current() || !canAct || !legacyDetail || busy.current || !target || targetRef.current !== target || legacyActionPending) return;
    if (action === 'resolve' && !legacyResolutionOutcome) { setLegacyActionError('Select a resolution outcome.'); return; }
    busy.current = true;
    const actionTarget = target;
    const relevant = () => current() && targetRef.current === actionTarget;
    setLegacyActionPending(true);
    setLegacyActionError(null);
    const freshness = { expectedStatus: legacyDetail.status, expectedUpdatedAt: legacyDetail.updatedAt, expectedOccurrenceCount: legacyDetail.occurrenceCount, note: legacyActionNote || null };
    try {
      if (action === 'acknowledge') await acknowledgeAdminLegacyRefundReview(legacyDetail.id, freshness);
      if (action === 'reopen') await reopenAdminLegacyRefundReview(legacyDetail.id, freshness);
      if (action === 'resolve') {
        if (!legacyResolutionOutcome) { setLegacyActionError('Select a resolution outcome.'); return; }
        await resolveAdminLegacyRefundReview(legacyDetail.id, { ...freshness, resolutionOutcome: legacyResolutionOutcome });
      }
      if (!relevant()) return;
      setLegacyActionNote(''); setLegacyResolutionOutcome('');
      await Promise.all([reviewQuery.refetch(), legacyDetailQuery.refetch()]);
    } catch (error) {
      if (!relevant()) return;
      setLegacyActionError(error instanceof Error ? error.message : 'Legacy refund finance review action failed.');
      await Promise.all([reviewQuery.refetch(), legacyDetailQuery.refetch()]);
    } finally { busy.current = false; if (current()) setLegacyActionPending(false); }
  };

  return (
      <section className="settlement-review-queue refund-review-queue" aria-label={inspection ? 'Existing global legacy inspection' : 'Legacy refund finance'}>
        <div className="op-page-heading"><div><h2>{inspection ? 'Legacy refund finance — inspection' : 'Legacy refund finance'}</h2><p className="page-description">Reviews persisted historical finance without recalculating or changing it.</p></div>{!inspection ? <button type="button" disabled={syncPending} onClick={() => void syncSelected()}>Sync legacy reviews</button> : null}</div>
        {syncError ? <p role="alert">{syncError}</p> : null}
        <p>Observed Vendor is source attribution, not proof of economic ownership. Resolve records the review outcome only; it does not apply financial Correction, create accepted evidence or clear financial blockers.</p>
        <div className="op-toolbar refund-review-filters" aria-label="Legacy refund finance filters">
          <label><span>Status</span><select value={legacyStatusFilter} onChange={(event) => { setLegacyStatusFilter(event.target.value as 'all' | LegacyRefundReviewStatus); setLegacyOffset(0); invalidateTarget(); setSelectedLegacyId(null); }}><option value="all">All statuses</option><option value="ACTIVE">Active</option><option value="ACKNOWLEDGED">Acknowledged</option><option value="RESOLVED">Resolved</option></select></label>
          <label><span>Resolution outcome</span><select value={legacyOutcomeFilter} onChange={(event) => { setLegacyOutcomeFilter(event.target.value as 'all' | LegacyRefundReviewResolutionOutcome); setLegacyOffset(0); invalidateTarget(); setSelectedLegacyId(null); }}><option value="all">All outcomes</option><option value="NO_CORRECTION_NEEDED">No correction needed</option><option value="CORRECTION_REQUIRED">Correction required</option><option value="INSUFFICIENT_EVIDENCE">Insufficient evidence</option></select></label>
          <label><span>Attribution</span><select value={legacyAttributionFilter} onChange={(event) => { setLegacyAttributionFilter(event.target.value as 'all' | 'EXACT' | 'AMBIGUOUS'); setLegacyOffset(0); invalidateTarget(); setSelectedLegacyId(null); }}><option value="all">All attribution</option><option value="EXACT">Exact</option><option value="AMBIGUOUS">Ambiguous</option></select></label>
        </div>
        {reviewQuery.isLoading ? <p className="page-description">Loading legacy refund finance...</p> : null}
        {reviewQuery.isError || legacyPage?.error ? <SectionErrorRetry
          description={legacyPage?.error ?? reviewQuery.error ?? 'Unable to load legacy refund finance.'}
          onRetry={() => void reviewQuery.refetch()}
        /> : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !legacyPage?.error && legacyPage?.count === 0 ? (
          <EmptyStatePanel title="No legacy refund finance" description="No historical refund-finance candidates are recorded for this vendor scope." />
        ) : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !legacyPage?.error && legacyPage?.count && legacyPage.items.length === 0 ? (
          <p className="settlement-compact-empty">No legacy refund finance on this page.</p>
        ) : null}
        {!reviewQuery.isLoading && !reviewQuery.isError && !legacyPage?.error && legacyPage?.items.length ? (
          <div className="settlement-review-layout refund-review-layout">
          <OperationalTable columns={['Order / refund', 'Vendor', 'Allocation', 'Sources', 'Attribution', 'Status', 'Observed']} className="refund-review-table" stickyHeader={false}>
            {legacyPage.items.map((candidate) => <OperationalTableRow key={candidate.id} selected={candidate.id === selectedLegacyReview?.id} onSelect={() => { invalidateTarget(); setSelectedLegacyId(candidate.id); setLegacyActionNote(''); setLegacyResolutionOutcome(''); setLegacyActionError(null); }}>
              <span><strong>{candidate.sourceShopifyOrderId ?? 'UNKNOWN'}</strong><small>Refund {candidate.sourceShopifyRefundId ?? 'UNKNOWN'}</small></span>
              <span>{candidate.vendorName ?? candidate.observedVendorId ?? 'UNKNOWN'}</span>
              <span>{candidate.vendorAllocationId ?? 'UNKNOWN'}</span>
              <span><strong>{candidate.sourceCount}</strong><small>{candidate.occurrenceCount} observation(s)</small></span>
              <span><StatusBadge tone={candidate.attribution === 'exact' ? 'neutral' : 'attention'}>{candidate.attribution}</StatusBadge></span>
              <span><StatusBadge tone={candidate.status === 'RESOLVED' ? 'neutral' : 'attention'}>{candidate.status}</StatusBadge>{candidate.resolutionOutcome ? <small>{formatReviewOutcome(candidate.resolutionOutcome)}</small> : null}</span>
              <span><strong>{formatDate(candidate.lastObservedAt)}</strong><small>First {formatDate(candidate.firstObservedAt)}</small></span>
            </OperationalTableRow>)}
          </OperationalTable>
          <aside className="op-side-panel refund-review-detail-panel" aria-label="Legacy refund finance review detail panel">
            {legacyDetailQuery.isLoading ? <p className="page-description">Loading legacy review...</p> : null}
            {legacyDetailQuery.isError ? <SectionErrorRetry description={legacyDetailQuery.error ?? 'Unable to load legacy refund finance review.'} onRetry={() => void legacyDetailQuery.refetch()} /> : null}
            {legacyDetail ? <>
              <div className="op-side-panel-heading"><div><p className="eyebrow">LEGACY FINANCE REVIEW</p><h3>{legacyDetail.sourceShopifyRefundId ?? 'UNKNOWN refund'}</h3></div><StatusBadge tone={legacyDetail.status === 'RESOLVED' ? 'neutral' : 'attention'}>{legacyDetail.status}</StatusBadge></div>
              <p className="page-description">This review records investigation of persisted historical finance. It does not recalculate or change finance.</p>
              {legacyDetail.resolutionOutcome === 'CORRECTION_REQUIRED' ? <p className="op-alert op-tone-attention">Financial correction required. No financial correction has been applied.</p> : null}
              <MetadataGroup title="Review"><MetadataRow label="Status" value={legacyDetail.status} /><MetadataRow label="Resolution outcome" value={formatReviewOutcome(legacyDetail.resolutionOutcome)} /><MetadataRow label="Attribution" value={legacyDetail.attribution} /><MetadataRow label="Occurrences" value={legacyDetail.occurrenceCount} /><MetadataRow label="First observed" value={formatDate(legacyDetail.firstObservedAt)} /><MetadataRow label="Last observed" value={formatDate(legacyDetail.lastObservedAt)} /></MetadataGroup>
              <MetadataGroup title="References"><MetadataRow label="Order" value={legacyDetail.sourceShopifyOrderId ? <Link to={`/admin/orders/${encodeURIComponent(legacyDetail.sourceShopifyOrderId)}`}>{legacyDetail.sourceShopifyOrderId}</Link> : 'UNKNOWN'} /><MetadataRow label="Refund" value={legacyDetail.sourceShopifyRefundId ?? 'UNKNOWN'} /><MetadataRow label="Vendor" value={legacyDetail.vendorName ?? legacyDetail.observedVendorId ?? 'UNKNOWN'} /><MetadataRow label="Allocation" value={legacyDetail.vendorAllocationId ?? 'UNKNOWN'} /></MetadataGroup>
              <section className="op-panel-section"><h4>Source artifacts</h4><ul className="settlement-review-timeline">{legacyDetail.sources.map((source) => <li key={source.id}><strong>{source.artifactType.replaceAll('_', ' ')}</strong><span>{source.artifactId}</span><small>{formatRecordedMoney(source.recordedAmount, source.recordedAmountMinor, source.currency)}</small><small>{source.sourceState ?? 'State UNKNOWN'} · {formatDate(source.observedAt)}</small>{source.voidedAt ? <small>Voided {formatDate(source.voidedAt)}</small> : null}{source.supersededByLedgerId ? <small>Superseded</small> : null}</li>)}</ul></section>
              <section className="op-panel-section"><h4>History</h4><ul className="settlement-review-timeline">{legacyDetail.events.map((event) => <li key={event.id}><strong>{event.eventType}</strong><span>{formatDate(event.createdAt)}</span>{event.actorName || event.actorUserId ? <small>{event.actorName ?? event.actorUserId}</small> : null}{event.resolutionOutcome ? <small>{formatReviewOutcome(event.resolutionOutcome)}</small> : null}{event.note ? <small>{event.note}</small> : null}</li>)}</ul></section>
              {allowsAction ? <section className="op-panel-section" aria-label="Legacy refund finance review actions"><h4>Review action</h4>{legacyDetail.status === 'ACKNOWLEDGED' ? <label><span>Resolution outcome</span><select value={legacyResolutionOutcome} onChange={(event) => setLegacyResolutionOutcome(event.target.value as LegacyRefundReviewResolutionOutcome)}><option value="">Select outcome</option><option value="NO_CORRECTION_NEEDED">No correction needed</option><option value="CORRECTION_REQUIRED">Correction required</option><option value="INSUFFICIENT_EVIDENCE">Insufficient evidence</option></select></label> : null}<label><span>Optional note</span><textarea value={legacyActionNote} onChange={(event) => setLegacyActionNote(event.target.value)} /></label>{legacyActionError ? <p className="op-alert op-tone-danger" role="alert">{legacyActionError}</p> : null}{legacyDetail.status === 'ACTIVE' ? <button type="button" disabled={legacyActionPending || !canAct} onClick={() => void runLegacyReviewAction('acknowledge')}>Acknowledge</button> : null}{legacyDetail.status === 'ACKNOWLEDGED' ? <button type="button" disabled={legacyActionPending || !canAct || !legacyResolutionOutcome} onClick={() => void runLegacyReviewAction('resolve')}>Resolve</button> : null}{legacyDetail.status === 'RESOLVED' ? <button type="button" disabled={legacyActionPending || !canAct} onClick={() => void runLegacyReviewAction('reopen')}>Reopen</button> : null}</section> : <p role="status">Observed Vendor {legacyDetail.observedVendorId}: select that Vendor manually in the shared selector to use its working review controls. Inspection does not switch Vendor.</p>}
            </> : null}
          </aside>
          </div>
        ) : null}
        {legacyPage && !legacyPage.error && (legacyPage.count > REVIEW_PAGE_SIZE || legacyOffset > 0) ? <div className="op-toolbar refund-review-pagination">
          <button type="button" disabled={legacyOffset === 0} onClick={() => setLegacyOffset(Math.max(0, legacyOffset - REVIEW_PAGE_SIZE))}>Previous legacy</button>
          <span>{legacyPage.items.length ? `${legacyOffset + 1}–${Math.min(legacyOffset + REVIEW_PAGE_SIZE, legacyPage.count)}` : '0'} of {legacyPage.count}</span>
          <button type="button" disabled={legacyOffset + REVIEW_PAGE_SIZE >= legacyPage.count} onClick={() => setLegacyOffset(legacyOffset + REVIEW_PAGE_SIZE)}>Next legacy</button>
        </div> : null}
      </section>
  );
}
