import {formatFinanceMinor} from '../lib/financePositionPresentation';
import {createPortal} from 'react-dom';
import {SettlementPaymentSelection,preparationMessage} from '../features/finance/SettlementPaymentSelection';
import {queryClient} from '../lib/api/queryClient';
import {getPaymentPreparationGuidance,type PaymentPreparationIssue} from '../lib/financeOperationalProjection';
import {formatFinanceTimestamp} from '../lib/financePositionPresentation';
import {useSearchParams} from 'react-router-dom';
import {getPaymentEvidence} from '../features/finance/paymentPreparationApi';
import {PaymentEvidenceAmounts,PaymentEvidenceRelationships,PaymentEvidenceTimeline,PaymentBankEvidence} from '../features/finance/VendorPaymentsPanel';
import {useFinanceHistory,FinanceHistoryNavigation} from '../features/finance/FinanceHistoryPagination';
import {listPayoutHistory,getPaymentHistoryDetail} from '../features/finance/paymentPreparationApi';
import { PayoutPreparationFailureHistory } from '../features/finance/PayoutPreparationFailureHistory';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  cancelPayoutBatch,
  cancelR1ReviewPayout,
  completeR1CashlessPayout,
  getAdminPayoutOffsetObligations,
  getPaymentPreparationReadiness,
  getR1PayoutStatus,
  listPayoutBatches,
  markPayoutBatchPaid,
  markPayoutBatchReview,
  preparePayoutBatch,
  type FinanceDashboard,
  type PayoutBatch,
  type PayoutBatchStatus,
} from '../features/finance/paymentPreparationApi';
import { useQueryResource } from '../hooks/useQueryResource';
import { useAppReadiness } from '../lib/appReadiness';
import { getPageReadinessState } from '../lib/pageReadiness';
import { onVendorChange, onSessionReset } from '../lib/auth';
import { getCurrentVendorContext } from '../lib/auth/vendorContext';
import { formatCurrency, formatDateTime, parseSafeDate } from '../services/real/formatting';

type WorkflowTab = 'all' | 'ready_to_prepare' | 'draft' | 'review' | 'approved' | 'paid' | 'cashless_completed' | 'cancelled';
type StatusFilter = 'all' | 'ready_to_prepare' | PayoutBatchStatus;
type QueueStatus = 'Preparation estimate' | 'Needs Review' | 'In Review' | 'Approved' | 'Paid' | 'Cashless Completed' | 'Cancelled';
type NextAction = 'Request preparation' | 'Mark for Review' | 'Mark Paid' | 'Complete Cashless' | 'No action available';
type IssueLabel = PaymentPreparationIssue;
type PaymentAction = 'prepare' | 'mark_review' | 'mark_paid' | 'cancel' | 'cancel_review' | 'complete_cashless';

type PaymentQueueItem =
  | {
      source: 'ready';
      id: string;
      vendorId: string;
      dashboard: FinanceDashboard;
    }
  | {
      source: 'batch';
      id: string;
      vendorId: string;
      batch: PayoutBatch;
    };

type PendingPaymentAction = {
  action: PaymentAction;
  itemId: string;
  source: PaymentQueueItem['source'];
  vendorId: string;
  batchId: string | null;
  vendorFilter: string;
  requestId: string | null;
  r1Payment: boolean;
  compatible?: PayoutBatch['compatiblePayment'];
  ownerKey: string;
  paymentLabel: string;
  targetIdentity: string;
};

const HIGH_VALUE_AMOUNT = 100000;

const WORKFLOW_TABS: Array<{ id: WorkflowTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ready_to_prepare', label: 'To prepare' },
  { id: 'draft', label: 'Needs Review' },
  { id: 'review', label: 'In Review' },
  { id: 'approved', label: 'Approved' },
  { id: 'paid', label: 'Paid' },
  { id: 'cashless_completed', label: 'Cashless' },
  { id: 'cancelled', label: 'Cancelled' },
];

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'ready_to_prepare', label: 'To prepare' },
  { value: 'draft', label: 'Needs Review' },
  { value: 'review', label: 'In Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'execution_pending', label: 'In Review' },
  { value: 'paid', label: 'Paid' },
  { value: 'cashless_completed', label: 'Cashless completed' },
  { value: 'paid_placeholder', label: 'Payment evidence pending' },
  { value: 'cancelled', label: 'Cancelled' },
];

function formatDate(value: string | null | undefined) {
  return value?formatFinanceTimestamp(value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },'en-US'):'Current estimate — no persisted Payout date';
}

function formatShortDate(value: string | null | undefined) {
  return value?formatFinanceTimestamp(value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  },'en-US'):'No payment period';
}

function getAmountValue(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  const trimmed = value.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    return numeric;
  }

  const sanitized = trimmed.replace(/[^\d,.-]/g, '');
  const lastComma = sanitized.lastIndexOf(',');
  const lastDot = sanitized.lastIndexOf('.');
  const decimalSeparator = lastComma > lastDot ? ',' : '.';
  const normalized = sanitized
    .replace(decimalSeparator === ',' ? /\./g : /,/g, '')
    .replace(decimalSeparator, '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatPaymentAmount(value: string | null | undefined, currency = 'TRY') {
  if (!value) {
    return 'Amount unavailable';
  }
  if (!/\d/.test(value)) {
    return value;
  }
  const amount = getAmountValue(value);
  if (!Number.isFinite(amount)) {
    return 'Amount unavailable';
  }
  return formatCurrency(amount.toFixed(2), currency);
}

function formatOptionalPaymentAmount(value: string | null | undefined, emptyLabel: string) {
  return value ? formatPaymentAmount(value) : emptyLabel;
}

function hasAmount(value: string | null | undefined) {
  return Math.abs(getAmountValue(value)) > 0.0001;
}

function parseEnteredEftMinor(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Enter the exact bank EFT amount with at most two decimal places.');
  const minor = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new Error('Bank EFT amount must be positive and exact.');
  return minor;
}

function getSafeVendorLabel(vendorId: string, currentVendorId: string, currentVendorName: string) {
  if (vendorId === currentVendorId && currentVendorName) {
    return currentVendorName;
  }
  if (!vendorId) {
    return 'Vendor unavailable';
  }
  if (/^[0-9a-f]{8}-[0-9a-f-]{18,}$/i.test(vendorId)) {
    return 'Vendor unavailable';
  }
  return vendorId;
}

function getItemUpdatedAt(item: PaymentQueueItem) {
  return item.source === 'batch' ? item.batch.updatedAt : null;
}

function getPaymentPeriodKey(item: PaymentQueueItem) {
  if (item.source === 'ready') {
    return 'current';
  }
  const date = parseSafeDate(item.batch.createdAt || item.batch.updatedAt);
  return date ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}` : 'unknown';
}

export function getPaymentPeriodLabel(key: string) {
  if (key === 'current') {
    return 'Current estimate';
  }
  if (key === 'unknown') {
    return 'No payment period';
  }
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) {
    return 'No payment period';
  }
  return formatDateTime(Date.UTC(year, month - 1, 1), { month: 'short', year: 'numeric',timeZone:'UTC' }, 'No payment period');
}

function getPaymentLabel(item: PaymentQueueItem) {
  if (item.source === 'ready') {
    return {
      primary: item.dashboard.payoutBatchSummary?.eligibleClosureCount &&
        item.dashboard.payoutBatchSummary.eligibleClosureCount===item.dashboard.payoutBatchSummary.eligibleSettlementCount
        ? 'Financial closure without EFT' : 'Preparation estimate',
      secondary: `${item.dashboard.payoutBatchSummary?.eligibleRowCount ?? 0} eligible ledger records${(item.dashboard.payoutBatchSummary?.eligibleCreditCount ?? 0) > 0 ? ` · ${item.dashboard.payoutBatchSummary?.eligibleCreditCount} correction credit` : ''}`,
    };
  }
  return {
    primary: 'Payment draft',
    secondary: formatShortDate(item.batch.createdAt),
  };
}

function getGrossAmount(item: PaymentQueueItem) {
  if (item.source === 'ready') {
    return item.dashboard.payoutBatchSummary?.eligibleNetAmount ?? 'Estimate unavailable';
  }
  return item.batch.grossAmount;
}

function getNetPayable(item: PaymentQueueItem) {
  if (item.source === 'ready') {
    const summary = item.dashboard.payoutBatchSummary;
    return summary?.netEligibleAfterDebtOffset ?? summary?.eligibleNetAmount ?? 'Estimate unavailable';
  }
  return item.batch.netAmount;
}

function getQueueStatus(item: PaymentQueueItem): QueueStatus {
  if (item.source === 'ready') {
    return 'Preparation estimate';
  }
  if (item.batch.status === 'draft') {
    return 'Needs Review';
  }
  if (item.batch.status === 'review') {
    return 'In Review';
  }
  if (item.batch.status === 'approved') {
    return 'Approved';
  }
  if (item.batch.status === 'execution_pending') {
    return 'In Review';
  }
  if (item.batch.status === 'paid') {
    return 'Paid';
  }
  if (item.batch.status === 'cashless_completed') {
    return 'Cashless Completed';
  }
  if (item.batch.status === 'paid_placeholder') {
    return 'In Review';
  }
  if (item.batch.status === 'cancelled') {
    return 'Cancelled';
  }
  return 'In Review';
}

function getStatusTone(status: QueueStatus) {
  if (status === 'Preparation estimate') return 'neutral' as const;
  if ( status === 'Approved' || status === 'Paid' || status === 'Cashless Completed') return 'success' as const;
  if (status === 'Needs Review') return 'info' as const;
  if (status === 'In Review') return 'attention' as const;
  if (status === 'Cancelled') return 'neutral' as const;
  return 'neutral' as const;
}

function getIssues(item: PaymentQueueItem): IssueLabel[] { return getPaymentPreparationGuidance(item).issues; }

function getWaitingReason(item: PaymentQueueItem) { return getPaymentPreparationGuidance(item).guidance; }

function getNextAction(item: PaymentQueueItem): NextAction {
  if (item.source === 'ready') {
    return 'Request preparation';
  }
  if (item.batch.status === 'draft') {
    return 'Mark for Review';
  }
  if (item.batch.status === 'review') {
    return hasAmount(item.batch.r1OffsetAmount) && !hasAmount(item.batch.netAmount) ? 'Complete Cashless' : 'Mark Paid';
  }
  return 'No action available';
}

function getSupportedPaymentActions(item: PaymentQueueItem): PaymentAction[] {
  if (item.source === 'ready') {
    return ['prepare'];
  }
  if (item.batch.status === 'draft') {
    return ['mark_review', 'cancel'];
  }
  if (item.batch.status === 'review') {
    if (item.batch.compatiblePayment) return ['mark_paid','cancel_review'];
    return hasAmount(item.batch.r1OffsetAmount) && !hasAmount(item.batch.netAmount)
      ? ['complete_cashless', 'cancel_review'] : hasAmount(item.batch.r1OffsetAmount)
        ? ['mark_paid', 'cancel_review'] : ['mark_paid'];
  }
  return [];
}

function matchesWorkflow(item: PaymentQueueItem, workflow: WorkflowTab) {
  if (workflow === 'all') {
    return true;
  }
  if (workflow === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  if (item.source !== 'batch') {
    return false;
  }
  if (workflow === 'paid') {
    return item.batch.status === 'paid';
  }
  if (workflow === 'approved') {
    return item.batch.status === 'approved' || item.batch.status === 'execution_pending';
  }
  return item.batch.status === workflow;
}

function matchesStatusFilter(item: PaymentQueueItem, statusFilter: StatusFilter) {
  if (statusFilter === 'all') {
    return true;
  }
  if (statusFilter === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  return item.source === 'batch' && item.batch.status === statusFilter;
}

function buildSearchHaystack(item: PaymentQueueItem, vendorLabel: string) {
  const payment = getPaymentLabel(item);
  return [
    vendorLabel,
    item.vendorId,
    payment.primary,
    payment.secondary,
    ...(item.source==='batch'?[item.batch.id,item.batch.paymentReference]:[]),
    getQueueStatus(item),
    item.source==='ready'?'ready_to_prepare ready':null,
    getNextAction(item),
    getIssues(item).join(' '),
    getWaitingReason(item),
    getGrossAmount(item),
    getNetPayable(item),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function buildQueueItems(vendorId: string, dashboard: FinanceDashboard | null, batches: PayoutBatch[]) {
  const items: PaymentQueueItem[] = [];
  const summary = dashboard?.payoutBatchSummary;
  if (vendorId && summary && (summary.eligibleSettlementCount ?? (summary.eligibleCreditCount ?? 0) + summary.eligibleRowCount) > 0) {
    items.push({
      source: 'ready',
      id: `ready:${vendorId}`,
      vendorId,
      dashboard,
    });
  }
  for (const batch of batches) {
    items.push({
      source: 'batch',
      id: `batch:${batch.id}`,
      vendorId: batch.vendorId,
      batch,
    });
  }
  return items;
}

function PaymentActionConfirmationModal({
  action,
  target,
  eftDate,
  eftTime,
  eftUtcOffset,
  paymentReference,
  internalNote,
  actionReason,
  confirmNoEft,
  confirmCashless,
  eftAmount,
  r1Payment,
  submitting,
  onCancel,
  onConfirm,
  onEftDateChange,
  onEftTimeChange,
  onEftUtcOffsetChange,
  onPaymentReferenceChange,
  onInternalNoteChange,
  onActionReasonChange,
  onConfirmNoEftChange,
  onConfirmCashlessChange,
  onEftAmountChange,
}: {
  action: PaymentAction;
  target: PendingPaymentAction;
  eftDate: string;
  eftTime: string;
  eftUtcOffset: string;
  paymentReference: string;
  internalNote: string;
  actionReason: string;
  confirmNoEft: boolean;
  confirmCashless: boolean;
  eftAmount: string;
  r1Payment: boolean;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: (settlementId?:string) => void;
  onEftDateChange: (value: string) => void;
  onEftTimeChange: (value: string) => void;
  onEftUtcOffsetChange: (value: string) => void;
  onPaymentReferenceChange: (value: string) => void;
  onInternalNoteChange: (value: string) => void;
  onActionReasonChange: (value: string) => void;
  onConfirmNoEftChange: (value: boolean) => void;
  onConfirmCashlessChange: (value: boolean) => void;
  onEftAmountChange: (value: string) => void;
}) {
  const actionConfig: Record<PaymentAction, { title: string; body: string; confirmLabel: string; pendingLabel: string }> = {
    prepare: {
      title: 'Prepare payout batch?',
      body: 'Confirm the exact approved Settlement for preparation.',
      confirmLabel: 'Request preparation',
      pendingLabel: 'Preparing...',
    },
    mark_review: {
      title: 'Mark payment batch for review?',
      body: 'This payment batch will move into Finance review.',
      confirmLabel: 'Mark for Review',
      pendingLabel: 'Moving...',
    },
    mark_paid: {
      title: 'Mark payment paid?',
      body: 'Confirm that accounting has completed the EFT outside the application.',
      confirmLabel: 'Mark Paid',
      pendingLabel: 'Marking paid...',
    },
    cancel: {
      title: 'Cancel payment batch?',
      body: 'This will cancel the selected payment batch.',
      confirmLabel: 'Cancel Batch',
      pendingLabel: 'Cancelling...',
    },
    cancel_review: {
      title: 'Cancel R1 review before EFT?',
      body: 'Confirm no external bank EFT was sent. The exact reservations will be released for controlled repreparation.',
      confirmLabel: 'Cancel Review',
      pendingLabel: 'Cancelling...',
    },
    complete_cashless: {
      title: 'Complete zero-cash offset?',
      body: 'Confirm the verified obligations fully consume this payment and no EFT was sent. This is not Mark Paid.',
      confirmLabel: 'Complete Cashless',
      pendingLabel: 'Completing...',
    },
  };
  const config = actionConfig[action];
  if (target.compatible && action==='cancel_review') {
    config.title='Cancel review before EFT?';
    config.body='Confirm no external bank EFT was sent. The payment allocation will be released. Finalized Settlement applications remain in place.';
  }

  return createPortal(
    <div className="scheduled-settlements-modal" role="dialog" aria-modal="true" aria-labelledby="payment-action-confirmation-title">
      <div className="scheduled-settlements-modal-card" style={{maxHeight:"calc(100dvh - 2rem)",overflowY:"auto",overflowWrap:"anywhere"}}>
        <p className="eyebrow">Payment preparation</p>
        <h3 id="payment-action-confirmation-title">{config.title}</h3>
        <p className="page-description">{config.body}</p>
        <p className="page-description">Vendor: {target.vendorId} · Payment: {target.paymentLabel}
          {target.batchId ? ` · Batch: ${target.batchId}` : ''}</p>
        {action==='prepare' && <SettlementPaymentSelection vendorId={target.vendorId} owner={target.ownerKey}
          disabled={submitting} onConfirm={onConfirm}/>}
        {target.compatible && <p>Settlement {target.compatible.settlementId} · {target.compatible.currency} {(target.compatible.amountMinor/100).toFixed(2)}</p>}
        {action === 'mark_paid' ? (
          <div className="op-form-grid">
            <p className="page-description">Enter the actual bank-record EFT time. This is your Admin attestation, not bank verification.</p>
            <label>
              <span>Bank EFT execution date</span>
              <input type="date" value={eftDate} onChange={(event) => onEftDateChange(event.currentTarget.value)} required />
            </label>
            <label>
              <span>Bank EFT execution time</span>
              <input type="time" step="1" value={eftTime} onChange={(event) => onEftTimeChange(event.currentTarget.value)} required />
            </label>
            <label>
              <span>Bank record UTC offset (for example +03:00)</span>
              <input value={eftUtcOffset} onChange={(event) => onEftUtcOffsetChange(event.currentTarget.value)} placeholder="+03:00" required />
            </label>
            {r1Payment || target.compatible ? (
              <label>
                <span>Actual bank EFT amount (TRY)</span>
                <input inputMode="decimal" value={eftAmount} onChange={(event) => onEftAmountChange(event.currentTarget.value)} required />
              </label>
            ) : null}
            <label>
              <span>Payment reference {target.compatible ? 'required' : 'optional'}</span>
              <input
                value={paymentReference}
                onChange={(event) => onPaymentReferenceChange(event.currentTarget.value)}
              />
            </label>
            <label>
              <span>Internal note optional</span>
              <textarea
                value={internalNote}
                onChange={(event) => onInternalNoteChange(event.currentTarget.value)}
                rows={3}
              />
            </label>
          </div>
        ) : null}
        {action==='mark_paid' && target.compatible?.destination && <details>
          <summary>Reconcile EFT sent to the frozen destination</summary>
          <p>{target.compatible.destination.beneficiary} · {target.compatible.destination.iban}</p>
          <label><input type="checkbox" checked={confirmCashless} onChange={event=>onConfirmCashlessChange(event.currentTarget.checked)}/>
            I confirm the EFT was sent to this frozen destination.</label>
          {confirmCashless && <label>Reconciliation reason<textarea value={actionReason} onChange={event=>onActionReasonChange(event.currentTarget.value)}/></label>}
        </details>}
        {action === 'cancel_review' || action === 'complete_cashless' || (action==='cancel' && target.compatible) ? (
          <div className="op-form-grid">
            <label><span>Written reason</span><textarea value={actionReason}
              onChange={(event) => onActionReasonChange(event.currentTarget.value)} rows={3} required /></label>
            {action!=='cancel' && <label className="op-checkbox-row"><input type="checkbox" checked={confirmNoEft}
              onChange={(event) => onConfirmNoEftChange(event.currentTarget.checked)} />
              <span>I confirm no external EFT was sent.</span></label>}
            {action === 'complete_cashless' ? (
              <label className="op-checkbox-row"><input type="checkbox" checked={confirmCashless}
                onChange={(event) => onConfirmCashlessChange(event.currentTarget.checked)} />
                <span>I confirm zero-cash offset completion; this is not a bank payment.</span></label>
            ) : null}
          </div>
        ) : null}
        <div className="scheduled-settlements-modal-actions">
          <button type="button" className="button button-secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          {action!=='prepare' && <button type="button" className="button button-primary" onClick={()=>onConfirm()} disabled={submitting}>
            {submitting ? config.pendingLabel : config.confirmLabel}
          </button>}
        </div>
      </div>
    </div>, document.body
  );
}

export function AdminPaymentPreparationPage() {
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
  return <section className="op-page payment-preparation-page">
    <div className="op-page-heading"><div><p className="eyebrow">ADMIN FINANCE</p><h1>Payment Preparation</h1>
      <p className="page-description">Prepare approved vendor payments before payout execution.</p></div></div>
    {ready ? <PaymentVendorWorkspace key={workingKey} ownerKey={workingKey} currentVendorId={vendor.vendorId}
      currentVendorName={vendor.vendorName || vendor.vendorId} isCurrent={currentWorking}/>
      : <section role="status" className="op-panel-section"><h2>Verified Vendor selection required</h2>
        <p>Use the shared Vendor selector. Ordinary financial reads and payment actions require verified selection and session.</p></section>}
    {readiness.sessionReady ? <details className="scheduled-advanced-details" onToggle={event => setInspectionOpen(event.currentTarget.open)}>
      <summary>Existing preparation failure inspection (all Vendors)</summary>
      <p>Existing paginated failure history, separate from selected-Vendor financial work. Global inspection is read-only; select the historical Vendor manually for existing resolution controls. This is not complete Finance exception coverage.</p>
      {inspectionOpen ? <PayoutPreparationFailureHistory key={inspectionKey} isCurrent={currentInspection} inspection/> : null}
    </details> : null}
  </section>;
}

function PaymentVendorWorkspace({currentVendorId, currentVendorName, ownerKey, isCurrent}: {
  currentVendorId: string; currentVendorName: string; ownerKey: string; isCurrent: () => boolean;
}) {
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const current = () => active.current && isCurrent();
  function useWorkingResource<T>(key: Parameters<typeof useQueryResource>[0], fn: (context: {signal: AbortSignal}) => Promise<T>, options: Parameters<typeof useQueryResource<NoInfer<T>>>[2] = {}) {
    return useQueryResource<T>([ownerKey, ...key], async context => {
      if (!current()) throw new Error('Payment context changed.');
      const data = await fn(context);
      if (!current()) throw new Error('Payment context changed.');
      return data;
    }, {...options, placeholderData: () => undefined});
  }
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>('all');
  const [search, setSearch] = useState('');
  const vendorFilter = currentVendorId;
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [periodFilter, setPeriodFilter] = useState('all');
  const [highValueOnly, setHighValueOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [linkedParams,setLinkedParams]=useSearchParams();
  const linkedPaymentId=linkedParams.get('paymentId')?.trim()??'';
  const linked=useWorkingResource(['linked-payment',linkedPaymentId||'inactive'],({signal})=>getPaymentHistoryDetail(currentVendorId,linkedPaymentId,signal),{enabled:Boolean(linkedPaymentId)});
  const [pendingAction, setPendingAction] = useState<PendingPaymentAction | null>(null);
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const contextVersionRef = useRef(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [eftDate, setEftDate] = useState('');
  const [eftTime, setEftTime] = useState('');
  const [eftUtcOffset, setEftUtcOffset] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [confirmNoEft, setConfirmNoEft] = useState(false);
  const [confirmCashless, setConfirmCashless] = useState(false);
  const [eftAmount, setEftAmount] = useState('');
  const normalizedVendorFilter = vendorFilter.trim();

  const r1StatusQuery = useWorkingResource(
    ['admin', 'finance', 'r1-payout-status'],
    ({ signal }) => getR1PayoutStatus(signal),
    { routeName: 'Payment preparation', endpoint: '/admin/finance/r1-payout-status' },
  );
  const r1Enabled = r1StatusQuery.data?.enabled === true;
  const obligationsQuery = useWorkingResource(
    ['admin', 'finance', 'r1-obligations', normalizedVendorFilter],
    async ({ signal }) => { const data = await getAdminPayoutOffsetObligations(normalizedVendorFilter, signal); if (data.vendorId !== normalizedVendorFilter) throw new Error('Obligations do not match the selected Vendor.'); return data; },
    { enabled: r1Enabled && Boolean(normalizedVendorFilter), routeName: 'Payment preparation',
      endpoint: '/admin/finance/r1-payout-obligations', placeholderData: () => undefined },
  );

  const historyQuery=useMemo(()=>({q:search.trim().toLowerCase(),status:statusFilter,workflow:workflowTab,period:periodFilter,highValueOnly:String(highValueOnly),labelTimeZone:'Europe/Istanbul'}),[search,statusFilter,workflowTab,periodFilter,highValueOnly]);
  const history=useFinanceHistory('payouts','ADMIN',currentVendorId,ownerKey,historyQuery,async(query,signal)=>{if(!current())throw Error('Payment context changed.');const data=await listPayoutHistory({vendorId:currentVendorId,query,signal});if(!current())throw Error('Payment context changed.');return data;});
  const batchesQuery={...history,data:history.data?.items??null};
  const readinessQuery={...history,data:history.data?.ready??null};
  const batches=batchesQuery.data??[],readiness=readinessQuery.data;
  const mismatchedBatch=batches.some(b=>b.vendorId!==currentVendorId);
  const queueItems=useMemo<PaymentQueueItem[]>(()=>[...(readiness?[{source:'ready' as const,id:'ready:'+currentVendorId,vendorId:currentVendorId,dashboard:readiness}]:[]),...batches.map(batch=>({source:'batch' as const,id:'batch:'+batch.id,vendorId:batch.vendorId,batch}))],[readiness,batches,currentVendorId]);
  const periodOptions=history.data?.periodOptions??[];
  const workflowCounts=history.data?.workflowCounts??Object.fromEntries(WORKFLOW_TABS.map(t=>[t.id,0]));
  const visibleItems=queueItems;
  const queueSelectedItem=visibleItems.find(i=>i.id===selectedId)??visibleItems[0]??null;
  const baseSelectedItem=linkedPaymentId?(linked.data?{source:'batch' as const,id:'batch:'+linked.data.id,vendorId:currentVendorId,batch:linked.data}:null):queueSelectedItem;
  const exact=useWorkingResource(['admin','payment-history-detail',baseSelectedItem?.source==='batch'?baseSelectedItem.batch.id:'inactive',baseSelectedItem?.source==='batch'?baseSelectedItem.batch.updatedAt:'',baseSelectedItem?.source==='batch'?baseSelectedItem.batch.status:''],({signal})=>getPaymentHistoryDetail(currentVendorId,baseSelectedItem!.source==='batch'?baseSelectedItem!.batch.id:'',signal),{enabled:baseSelectedItem?.source==='batch',placeholderData:()=>undefined});
  const selectedItem:PaymentQueueItem|null=baseSelectedItem?.source==='batch'&&exact.data?.id===baseSelectedItem.batch.id?{...baseSelectedItem,batch:exact.data}:baseSelectedItem;
  useEffect(()=>{setSelectedId(null);setPendingAction(null);},[history.data?.page.requestCursor,historyQuery]);
  const evidence=useWorkingResource(['payment-evidence',selectedItem?.source==='batch'?selectedItem.batch.id:'inactive',selectedItem?.source==='batch'?selectedItem.batch.updatedAt:''],({signal})=>getPaymentEvidence(currentVendorId,'ADMIN',selectedItem!.source==='batch'?selectedItem!.batch.id:'',signal),{enabled:selectedItem?.source==='batch'});
  const selectedTarget = selectedItem && !history.error && !exact.error && (selectedItem.source==='ready'||Boolean(exact.data)) && !exact.isFetching && !batchesQuery.isFetching && !readinessQuery.isFetching ? JSON.stringify(selectedItem) : '';
  const selectedTargetRef = useRef(''); selectedTargetRef.current = selectedTarget;
  const selectedWaitingReason = selectedItem ? getWaitingReason(selectedItem) : null;
  const supportedActions = selectedItem ? getSupportedPaymentActions(selectedItem) : [];
  const loading = history.isFetching;
  const blockingError = batchesQuery.isError || readinessQuery.isError || mismatchedBatch;
  const errorDescription =
    (mismatchedBatch ? 'Payment records do not match the selected Vendor.' : null) ??
    batchesQuery.error ?? readinessQuery.error ?? 'Unable to load payment preparation data.';

  useEffect(() => { if (pendingAction && pendingAction.action!=='prepare' && pendingAction.targetIdentity !== selectedTarget) setPendingAction(null); }, [pendingAction, selectedTarget]);

  async function refetchQueue() {
    if (!current()) return;
    await Promise.all([
      history.refetch(),
      ...(baseSelectedItem?.source==='batch'?[exact.refetch()]:[]),
      ...(r1Enabled && normalizedVendorFilter ? [obligationsQuery.refetch()] : []),
    ]);
  }

  function openAction(action: PaymentAction) {
    if (!current() || !selectedTarget || !selectedItem || selectedItem.vendorId !== currentVendorId || blockingError || loading || submittingRef.current || !supportedActions.includes(action)) return;
    setActionError(null);
    setActionSuccess(null);
    setPaymentReference('');
    setEftDate('');
    setEftTime('');
    setEftUtcOffset('');
    setInternalNote('');
    setActionReason('');
    setConfirmNoEft(false);
    setConfirmCashless(false);
    setEftAmount('');
    setPendingAction({
      action,
      itemId: selectedItem.id,
      source: selectedItem.source,
      vendorId: selectedItem.vendorId,
      batchId: selectedItem.source === 'batch' ? selectedItem.batch.id : null,
      vendorFilter: normalizedVendorFilter,
      requestId: action === 'prepare' ? crypto.randomUUID() : null,
      ownerKey, compatible:selectedItem.source==='batch' ? selectedItem.batch.compatiblePayment : undefined,
      r1Payment: selectedItem.source === 'batch' && hasAmount(selectedItem.batch.r1OffsetAmount),
      paymentLabel: getPaymentLabel(selectedItem).primary,
      targetIdentity: selectedTarget,
    });
  }

  async function handleConfirmAction(settlementId?:string) {
    if (!current() || !pendingAction || submittingRef.current) {
      return;
    }
    const target = pendingAction;
    if (target.action !== 'prepare' && (!selectedItem || selectedItem.vendorId !== currentVendorId || target.targetIdentity !== selectedTargetRef.current || blockingError || loading || target.vendorFilter !== normalizedVendorFilter ||
      target.itemId !== selectedItem.id || target.source !== selectedItem.source ||
      target.vendorId !== selectedItem.vendorId ||
      target.batchId !== (selectedItem.source === 'batch' ? selectedItem.batch.id : null) ||
      !supportedActions.includes(target.action))) {
      setPendingAction(null);
      setActionError('Payment selection changed. Select the item again.');
      return;
    }
    if (target.action==='prepare' && (!settlementId || target.vendorId!==currentVendorId || target.ownerKey!==ownerKey || blockingError || loading)) return;
    const contextVersion = contextVersionRef.current;
    const relevant = () => current() && contextVersionRef.current === contextVersion && (target.action==='prepare' || selectedTargetRef.current === target.targetIdentity);
    const verifyResult = (result: PayoutBatch) => { if (!result.id || result.vendorId !== target.vendorId || (target.batchId && result.id !== target.batchId)) throw new Error('Payment result does not match the confirmed identity. Refresh current financial information before trying again.'); };
    submittingRef.current = true;
    setActionSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      let successMessage: string;
      let preparedBatchId: string | undefined;
      if (target.action === 'prepare' && target.requestId && settlementId) {
        const result = await preparePayoutBatch(target.vendorId, settlementId, target.requestId);
        successMessage = preparationMessage(result,target.vendorId,settlementId);
        if (result.kind==='PAYOUT') preparedBatchId=result.batch.id;
      } else if (target.action === 'mark_review' && target.batchId) {
        verifyResult(await markPayoutBatchReview(target.batchId));
        successMessage = 'Payment batch moved to review.';
      } else if (target.action === 'mark_paid' && target.batchId) {
        if (!eftDate || !eftTime || !/^(Z|[+-]\d{2}:\d{2})$/.test(eftUtcOffset.trim())) {
          throw new Error('Enter the bank EFT date, time and explicit UTC offset.');
        }
        const seconds = eftTime.length === 5 ? ':00' : '';
        verifyResult(await markPayoutBatchPaid(target.batchId, {
          eftDeclaredAt: `${eftDate}T${eftTime}${seconds}${eftUtcOffset.trim()}`,
          ...(target.compatible && confirmCashless ? {reconciliation:{confirmExecutedToFrozenDestination:true as const,
            amountMinor:parseEnteredEftMinor(eftAmount),currency:target.compatible.currency,reason:actionReason.trim()}} : {}),
          ...(target.r1Payment || target.compatible ? { eftAmountMinor: parseEnteredEftMinor(eftAmount) } : {}),
          paymentReference: paymentReference.trim() || undefined,
          internalNote: internalNote.trim() || undefined,
        }));
        successMessage = 'Payment marked paid.';
      } else if (target.action === 'cancel' && target.batchId) {
        if (target.compatible && !actionReason.trim()) throw new Error('Written reason is required.');
        verifyResult(target.compatible ? await cancelPayoutBatch(target.batchId,{reason:actionReason.trim()}) : await cancelPayoutBatch(target.batchId));
        successMessage = 'Payment batch cancelled.';
      } else if (target.action === 'cancel_review' && target.batchId) {
        if (!actionReason.trim() || !confirmNoEft) throw new Error('Written reason and no-EFT confirmation are required.');
        if (target.compatible) {
          verifyResult(await cancelPayoutBatch(target.batchId,{reason:actionReason.trim(),confirmEftNotSent:true}));
          successMessage = 'Review cancelled. Payment allocation released.';
        } else {
          verifyResult(await cancelR1ReviewPayout(target.batchId, actionReason.trim()));
          successMessage = 'R1 review cancelled; reservations released.';
        }
      } else if (target.action === 'complete_cashless' && target.batchId) {
        if (!actionReason.trim() || !confirmNoEft || !confirmCashless) {
          throw new Error('Written reason, no-EFT and cashless confirmations are required.');
        }
        verifyResult(await completeR1CashlessPayout(target.batchId, actionReason.trim()));
        successMessage = 'Cashless offset completed. No bank payment recorded.';
      } else {
        throw new Error('Payment target is unavailable. Select the item again.');
      }
      if (relevant()) {
        setActionSuccess(successMessage);
        setPendingAction(null);
        await queryClient.invalidateQueries({queryKey:['finance']});
        await refetchQueue();
        if (preparedBatchId && relevant() && !linkedPaymentId) setSelectedId('batch:'+preparedBatchId);
      }
    } catch (error) {
      if (relevant()) {
        setActionError(error instanceof Error ? error.message : 'Payment preparation action failed.');
      }
    } finally {
      submittingRef.current = false;
      if (current()) setActionSubmitting(false);
    }
  }

  return (
    <section className="payment-preparation-workspace" aria-label="Selected Vendor payment working area">
      <p>Selected Vendor: <strong>{currentVendorName}</strong> · {currentVendorId}</p>
      {!readiness && !loading && !blockingError && <button type="button" disabled={actionSubmitting}
        onClick={()=>{if(current())setPendingAction({action:'prepare',source:'ready',itemId:'ready:'+currentVendorId,
          vendorId:currentVendorId,vendorFilter:currentVendorId,batchId:null,requestId:crypto.randomUUID(),
          r1Payment:false,ownerKey,paymentLabel:'Exact Settlement',targetIdentity:selectedTarget});}}>Request preparation</button>}
      {linked.error ? <p role="alert">The referenced payment is unavailable in this Vendor context. Verify the reference and switch Vendor manually if appropriate.</p> : null}
      {actionSuccess ? <p className="action-feedback action-success" role="status">{actionSuccess}</p> : null}
      {actionError ? <p className="action-feedback action-error" role="alert">{actionError}</p> : null}

      <section className="settlement-review-queue payment-preparation-queue" aria-label="Payment preparation queue">
        <div className="orders-workflow-tabs settlement-review-tabs payment-preparation-tabs" aria-label="Payment preparation workflow tabs">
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

        <FinanceHistoryNavigation history={history}/>
        {history.data&&<p>{history.data.payoutMatchingCount} matching / {history.data.payoutTotalRecords} authorized persisted payments · {history.data.readinessMatches} preparation estimate. Navigation totals include the estimate.</p>}
        <div className="op-toolbar settlement-review-filters payment-preparation-filters" aria-label="Payment preparation filters">
          <label className="op-search-input">
            <span>Search</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Vendor, payment, issue" />
          </label>
          <label>
            <span>Status</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Preparation month (UTC)</span>
            <select value={periodFilter} onChange={(event) => setPeriodFilter(event.target.value)}>
              <option value="all">All periods</option>
              {periodOptions.map((option) => (
                <option key={option} value={option}>{getPaymentPeriodLabel(option)}</option>
              ))}
            </select>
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

        {loading ? <p className="page-description">Loading payment preparation queue...</p> : null}
        {blockingError ? (
          <SectionErrorRetry
            description={errorDescription}
            onRetry={() => {
              void batchesQuery.refetch();
              void readinessQuery.refetch();
            }}
          />
        ) : null}

        {!loading && !blockingError && queueItems.length === 0 ? (
          <EmptyStatePanel
            title="No vendor payments found"
            description="Approved payment preparation items will appear here when existing settlement and payout data is available."
          />
        ) : null}

        {!loading && !blockingError && queueItems.length > 0 && visibleItems.length === 0 ? (
          <p className="settlement-compact-empty">No payment preparation items match the selected workflow and filters.</p>
        ) : null}

        {!loading && !blockingError && visibleItems.length > 0 ? (
          <div className="settlement-review-layout payment-preparation-layout">
            <OperationalTable
              columns={['Vendor', 'Payment', 'Amount', 'Status', 'Issues', 'Next Action', 'Updated']}
              className="settlement-review-table payment-preparation-table"
              stickyHeader={false}
            >
              {visibleItems.map((item) => {
                const vendorLabel = getSafeVendorLabel(item.vendorId, currentVendorId, currentVendorName);
                const payment = getPaymentLabel(item);
                const issues = getIssues(item);
                const status = getQueueStatus(item);
                return (
                  <OperationalTableRow
                    key={item.id}
                    selected={item.id === selectedItem?.id}
                    onSelect={() => {
                      if (linkedPaymentId || item.id !== selectedItem?.id) {
                        if(linkedPaymentId){const next=new URLSearchParams(linkedParams);next.delete('paymentId');setLinkedParams(next,{replace:true});}
                        contextVersionRef.current += 1;
                        setPendingAction(null);
                        setSelectedId(item.id);
                      }
                    }}
                  >
                    <span><strong>{vendorLabel}</strong></span>
                    <span>
                      <strong>{payment.primary}</strong>
                      <small>{payment.secondary}</small>
                    </span>
                    <span>
                      <strong>{formatPaymentAmount(getGrossAmount(item))}{item.source==='ready'?' estimate':''}</strong>
                      <small>{item.source==='ready'?'After debt preview':'Net payable'} {formatPaymentAmount(getNetPayable(item))}</small>
                    </span>
                    <span>
                      <StatusBadge tone={getStatusTone(status)}>{status}</StatusBadge>
                    </span>
                    <span className="settlement-review-issue-list payment-preparation-issues">
                      {issues.map((issue) => (
                        <StatusBadge key={issue} tone={issue === 'Review required' ? 'warning' : 'neutral'}>{issue}</StatusBadge>
                      ))}
                    </span>
                    <span><strong>{getNextAction(item)}</strong></span>
                    <span>{formatDate(getItemUpdatedAt(item))}</span>
                  </OperationalTableRow>
                );
              })}
            </OperationalTable>

            <aside className="op-side-panel settlement-review-panel payment-preparation-panel" aria-label="Payment preparation detail panel">
              {selectedItem ? (
                <>
                  <MetadataGroup title="Summary">
                    {selectedItem.source==='batch'&&<><MetadataRow label="Exact payment identity" value={selectedItem.batch.id}/><MetadataRow label="Currency" value={selectedItem.batch.currency}/></>}
                    <MetadataRow label="Vendor" value={getSafeVendorLabel(selectedItem.vendorId, currentVendorId, currentVendorName)} />
                    <MetadataRow label="Preparation month (UTC)" value={getPaymentPeriodLabel(getPaymentPeriodKey(selectedItem))} />
                    <MetadataRow label={selectedItem.source==='ready'?'Ledger / Credit net estimate':'Gross Amount'} value={formatPaymentAmount(getGrossAmount(selectedItem))} />
                    <MetadataRow label={selectedItem.source==='ready'?'After debt preview':'Net Payable'} value={formatPaymentAmount(getNetPayable(selectedItem))} />
                    <MetadataRow label="Current Status" value={getQueueStatus(selectedItem)} />
                  </MetadataGroup>

                  {selectedWaitingReason ? (
                    <section className="op-panel-section">
                      <h4>{selectedItem.source==='ready'?'Preparation guidance':'Payment context'}</h4>
                      <p className="page-description">{selectedWaitingReason}</p>
                    </section>
                  ) : null}

                  <MetadataGroup title="Next Action">
                    <MetadataRow label="Action" value={getNextAction(selectedItem)} />
                    {supportedActions.length ? (
                      <div className="scheduled-panel-actions">
                        {supportedActions.includes('prepare') ? (
                          <button
                            type="button"
                            className="button button-primary"
                            onClick={() => openAction('prepare')}
                            disabled={actionSubmitting}
                          >
                            Request preparation
                          </button>
                        ) : null}
                        {supportedActions.includes('mark_review') ? (
                          <button
                            type="button"
                            className="button button-primary"
                            onClick={() => openAction('mark_review')}
                            disabled={actionSubmitting}
                          >
                            Mark for Review
                          </button>
                        ) : null}
                        {supportedActions.includes('mark_paid') ? (
                          <button
                            type="button"
                            className="button button-primary"
                            onClick={() => openAction('mark_paid')}
                            disabled={actionSubmitting}
                          >
                            Mark Paid
                          </button>
                        ) : null}
                        {supportedActions.includes('complete_cashless') ? (
                          <button type="button" className="button button-primary"
                            onClick={() => openAction('complete_cashless')} disabled={actionSubmitting}>
                            Complete Cashless Offset
                          </button>
                        ) : null}
                        {supportedActions.includes('cancel_review') ? (
                          <button type="button" className="button button-secondary"
                            onClick={() => openAction('cancel_review')} disabled={actionSubmitting}>
                            Cancel Review (No EFT)
                          </button>
                        ) : null}
                        {supportedActions.includes('cancel') ? (
                          <button
                            type="button"
                            className="button button-secondary"
                            onClick={() => openAction('cancel')}
                            disabled={actionSubmitting}
                          >
                            Cancel Batch
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </MetadataGroup>

                  {selectedItem.source === 'batch' && hasAmount(selectedItem.batch.r1OffsetAmount) ? (
                    <MetadataGroup title="Verified R1 payment authority">
                      <MetadataRow label="Approved payable (before R1 offsets)"
                        value={formatPaymentAmount(selectedItem.batch.r1ApprovedPayable)} />
                      <MetadataRow label="Refund already in approved settlement"
                        value={formatPaymentAmount(selectedItem.batch.refundAmount)} />
                      <MetadataRow label="Additional exact refund offset"
                        value={selectedItem.batch.r1RefundOffsetAmount === null ? 'Unknown' :
                          formatPaymentAmount(selectedItem.batch.r1RefundOffsetAmount)} />
                      <MetadataRow label="Exact Vendor Debt offset"
                        value={selectedItem.batch.r1DebtOffsetAmount === null ? 'Unknown' :
                          formatPaymentAmount(selectedItem.batch.r1DebtOffsetAmount)} />
                      <MetadataRow label="Net bank payment"
                        value={selectedItem.batch.status === 'cashless_completed' ? 'No EFT — cashless completion' :
                          formatPaymentAmount(selectedItem.batch.netAmount)} />
                    </MetadataGroup>
                  ) : null}
                  {r1Enabled && selectedItem.vendorId === normalizedVendorFilter ? (
                    <MetadataGroup title="Current outstanding obligations">
                      <MetadataRow label="Authority" value={obligationsQuery.data?.status ?? 'Unknown'} />
                      <MetadataRow label="Refund obligations outstanding (including reservations)"
                        value={obligationsQuery.data?.outstandingRefundAmount ?? 'Unknown'} />
                      <MetadataRow label="Vendor Debt outstanding (including reservations)"
                        value={obligationsQuery.data?.outstandingDebtAmount ?? 'Unknown'} />
                      <MetadataRow label="Reserved refund / debt"
                        value={obligationsQuery.data?.status === 'VERIFIED'
                          ? `${obligationsQuery.data.reservedRefundAmount} / ${obligationsQuery.data.reservedDebtAmount}`
                          : 'Unknown'} />
                      <MetadataRow label="Remaining available after reserved offsets (refund / debt)"
                        value={obligationsQuery.data?.status === 'VERIFIED'
                          ? `${obligationsQuery.data.availableAfterReservationsRefundAmount} / ${obligationsQuery.data.availableAfterReservationsDebtAmount}`
                          : 'Unknown'} />
                    </MetadataGroup>
                  ) : null}

                  {selectedItem.source==='batch'&&(evidence.error?<SectionErrorRetry title="Payment inspection evidence unavailable" description={evidence.error} onRetry={()=>void evidence.refetch()}/>:evidence.data?<PaymentEvidenceAmounts detail={evidence.data}/>:<p>Loading payment inspection evidence…</p>)}
                  {selectedItem.source==='batch'&&<MetadataGroup title="Payment Impact">
                    <MetadataRow label="Commission VAT" value={formatPaymentAmount(selectedItem.batch.commissionVatAmount)}/>
                    {hasAmount(selectedItem.batch.correctionCreditAmount)&&<MetadataRow label="Financial correction credit" value={formatPaymentAmount(selectedItem.batch.correctionCreditAmount)}/>}
                    {hasAmount(selectedItem.batch.correctionDeductionAmount)&&<MetadataRow label="Financial correction deduction" value={`-${formatPaymentAmount(selectedItem.batch.correctionDeductionAmount)}`}/>}
                    {evidence.data?.sources.filter(s=>s.reference.type==='DIRECT_REFUND').map(s=>
                      <MetadataRow key={s.recordId} label="Direct refund applied at Settlement Approval"
                        value={formatFinanceMinor(s.amountMinor,evidence.data!.currency)}/>)}
                    <MetadataRow label="Settlement refund deductions" value={formatOptionalPaymentAmount(selectedItem.batch.refundAmount,'No recorded refund deduction')}/>
                    {hasAmount(selectedItem.batch.r1OffsetAmount)&&<MetadataRow label="Verified R1 payout offsets (refund/debt)" value={formatPaymentAmount(selectedItem.batch.r1OffsetAmount)}/>}
                    <MetadataRow label="Recorded debt offset" value={formatOptionalPaymentAmount(selectedItem.batch.debtOffsetAmount??selectedItem.batch.outstandingDebtAmount,'No recorded debt offset')}/>
                    <MetadataRow label="Other recorded components" value={`Commission ${formatPaymentAmount(selectedItem.batch.commissionAmount)} · Shipping ${formatPaymentAmount(selectedItem.batch.shippingDeductionAmount)}`}/>
                  </MetadataGroup>}

                  {selectedItem.source==='ready'&&<MetadataGroup title="Estimate scope"><MetadataRow label="Eligible ledger records" value={String(selectedItem.dashboard.payoutBatchSummary?.eligibleRowCount??0)}/><MetadataRow label="Eligible Correction Credits" value={String(selectedItem.dashboard.payoutBatchSummary?.eligibleCreditCount??0)}/>{hasAmount(selectedItem.dashboard.payoutBatchSummary?.eligibleCreditAmount)&&<MetadataRow label="Included Correction Credit" value={formatPaymentAmount(selectedItem.dashboard.payoutBatchSummary?.eligibleCreditAmount)}/>}<MetadataRow label="Debt offset preview" value={formatOptionalPaymentAmount(selectedItem.dashboard.payoutBatchSummary?.debtOffsetPreviewAmount,'Estimate unavailable')}/></MetadataGroup>}
                  {selectedItem.source==='batch'&&evidence.data&&<><PaymentEvidenceRelationships detail={evidence.data}/><PaymentBankEvidence detail={evidence.data}/><PaymentEvidenceTimeline detail={evidence.data}/></>}
                  {selectedItem.source==='ready'&&<p>No persisted payment evidence yet.</p>}
                </>
              ) : (
                <p className="settlement-compact-empty">Select a payment preparation item to review.</p>
              )}
            </aside>
          </div>
        ) : null}
      </section>
      <PayoutPreparationFailureHistory key={ownerKey} vendorId={normalizedVendorFilter} isCurrent={current} />

      {pendingAction ? (
        <PaymentActionConfirmationModal
          action={pendingAction.action}
          target={pendingAction}
          eftDate={eftDate}
          eftTime={eftTime}
          eftUtcOffset={eftUtcOffset}
          paymentReference={paymentReference}
          internalNote={internalNote}
          actionReason={actionReason}
          confirmNoEft={confirmNoEft}
          confirmCashless={confirmCashless}
          eftAmount={eftAmount}
          r1Payment={pendingAction.r1Payment}
          submitting={actionSubmitting}
          onCancel={() => setPendingAction(null)}
          onConfirm={id => void handleConfirmAction(id)}
          onEftDateChange={setEftDate}
          onEftTimeChange={setEftTime}
          onEftUtcOffsetChange={setEftUtcOffset}
          onPaymentReferenceChange={setPaymentReference}
          onInternalNoteChange={setInternalNote}
          onActionReasonChange={setActionReason}
          onConfirmNoEftChange={setConfirmNoEft}
          onConfirmCashlessChange={setConfirmCashless}
          onEftAmountChange={setEftAmount}
        />
      ) : null}
    </section>
  );
}
