import type {ScheduledJobHistoryPage,ScheduledJobRunRecord,ScheduledJobEvidenceKind} from '../lib/api/contracts';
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
  createSettlementScheduleDrafts,
  createSettlementReplacementDraft,
  getSettlementScheduleAutoDraftJobStatus,
  getScheduledJobHistory, getScheduledJobHistoryDetail, getScheduledJobEvidence,
  getSettlementScheduleDryRun,
  getSettlementReplacementAssessment,
  type SettlementReplacementAssessmentResponse,
  type SettlementReplacementDraftResponse,
  type SettlementScheduleAutoDraftJobStatusResponse,
  type SettlementScheduleCreateDraftsResponse,
  type SettlementScheduleDryRunResponse,
  type SettlementScheduleDryRunVendor,
  type SettlementScheduleState,
} from '../features/finance/api';
import { formatCurrency, formatBusinessDateTime as formatDateTime, safeStatusLabel } from '../services/real/formatting';

import { useAppReadiness } from '../lib/appReadiness';
import { getPageReadinessState } from '../lib/pageReadiness';
import { getCurrentVendorContext, onVendorChange, onSessionReset } from '../lib/auth';

const STATE_LABELS: Record<SettlementScheduleState, string> = {
  READY: 'Ready',
  NOT_DUE: 'Not Due',
  AUTO_DRAFT_DISABLED: 'Blocked',
  NO_ELIGIBLE_ROWS: 'Blocked',
  CONFIG_MISSING: 'Blocked',
  BLOCKED: 'Blocked',
  DRAFT_EXISTS: 'In Review',
  SETTLEMENT_EXISTS: 'In Review',
};

type WorkflowTab = 'all' | 'due_today' | 'ready_for_draft' | 'blocked' | 'already_drafted' | 'not_due';
type StatusFilter = 'all' | WorkflowTab;
type ScheduleIssue = 'Refund' | 'Hold' | 'Schedule mismatch' | 'Ready';
type ScheduleNextAction = 'Create Draft' | 'Investigate' | 'View';
type PanelScheduleAction = 'Create Scheduled Drafts' | 'Preview Schedule' | 'Investigate' | 'No action available';

const HIGH_VALUE_SCHEDULED_SETTLEMENT_MINOR = 100000;
const NO_RECENT_RUN_COPY = 'No recent run';
const WORKFLOW_TABS: Array<{ id: WorkflowTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'due_today', label: 'Due Today' },
  { id: 'ready_for_draft', label: 'Ready' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'already_drafted', label: 'In Review' },
  { id: 'not_due', label: 'Not Due' },
];

const STATUS_FILTER_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'due_today', label: 'Due Today' },
  { value: 'ready_for_draft', label: 'Ready' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'already_drafted', label: 'In Review' },
  { value: 'not_due', label: 'Not Due' },
];

const WEEKDAY_LABELS: Record<string, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
};

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function formatMinor(amountMinor: number | null | undefined, currency = 'TRY') {
  return formatCurrency((Number(amountMinor ?? 0) / 100).toFixed(2), currency);
}

function getVendorName(vendor: SettlementScheduleDryRunVendor) {
  return vendor.vendorName || vendor.vendorId;
}

function getStateTone(state: SettlementScheduleState): 'success' | 'attention' | 'warning' | 'danger' | 'neutral' | 'info' {
  if (state === 'READY') return 'success';
  if (state === 'DRAFT_EXISTS' || state === 'SETTLEMENT_EXISTS') return 'info';
  if (state === 'NOT_DUE' || state === 'AUTO_DRAFT_DISABLED' || state === 'NO_ELIGIBLE_ROWS') return 'attention';
  if (state === 'CONFIG_MISSING') return 'danger';
  return 'warning';
}

function isBlockedScheduleState(state: SettlementScheduleState) {
  return ['AUTO_DRAFT_DISABLED', 'NO_ELIGIBLE_ROWS', 'BLOCKED', 'CONFIG_MISSING'].includes(state);
}

function isAlreadyDraftedState(state: SettlementScheduleState) {
  return state === 'DRAFT_EXISTS' || state === 'SETTLEMENT_EXISTS';
}

function matchesWorkflow(vendor: SettlementScheduleDryRunVendor, workflow: WorkflowTab) {
  if (workflow === 'all') return true;
  if (workflow === 'due_today') return vendor.due;
  if (workflow === 'ready_for_draft') return vendor.state === 'READY';
  if (workflow === 'blocked') return isBlockedScheduleState(vendor.state);
  if (workflow === 'already_drafted') return isAlreadyDraftedState(vendor.state);
  return vendor.state === 'NOT_DUE';
}

function matchesStatusFilter(vendor: SettlementScheduleDryRunVendor, statusFilter: StatusFilter) {
  return statusFilter === 'all' || matchesWorkflow(vendor, statusFilter);
}

function hasReadyForDraftVendor(vendors: SettlementScheduleDryRunVendor[]) {
  return vendors.some((vendor) => vendor.state === 'READY');
}

function hasDueActionVendor(vendors: SettlementScheduleDryRunVendor[]) {
  return vendors.some((vendor) => vendor.due && (vendor.state === 'READY' || isBlockedScheduleState(vendor.state)));
}

function getDefaultWorkflowTab(vendors: SettlementScheduleDryRunVendor[]): WorkflowTab {
  if (hasReadyForDraftVendor(vendors)) {
    return 'ready_for_draft';
  }
  if (hasDueActionVendor(vendors)) {
    return 'due_today';
  }
  return 'ready_for_draft';
}

function getScheduleSortRank(vendor: SettlementScheduleDryRunVendor) {
  if (vendor.state === 'READY') return 0;
  if (isBlockedScheduleState(vendor.state)) return 1;
  if (isAlreadyDraftedState(vendor.state)) return 2;
  if (vendor.state === 'NOT_DUE') return 3;
  return 4;
}

function sortScheduledVendors(vendors: SettlementScheduleDryRunVendor[]) {
  return [...vendors].sort((left, right) => {
    const rankDifference = getScheduleSortRank(left) - getScheduleSortRank(right);
    if (rankDifference !== 0) return rankDifference;
    return getVendorName(left).localeCompare(getVendorName(right));
  });
}

function getOpenSettlementHref(approvalId: string) {
  return `/admin/finance/settlement-approvals?approvalId=${encodeURIComponent(approvalId)}`;
}

function getScheduleSummary(vendor: SettlementScheduleDryRunVendor) {
  const frequency = safeStatusLabel(vendor.schedule.settlementFrequencyType);
  const weekday = WEEKDAY_LABELS[vendor.schedule.weeklySettlementDay] ?? safeStatusLabel(vendor.schedule.weeklySettlementDay);
  return {
    primary: `${vendor.schedule.settlementDelayDays} days delay`,
    secondary: `${frequency} · ${weekday}`,
    detail: `${vendor.schedule.settlementDelayDays} days delay · ${frequency} on ${weekday}`,
  };
}

function getVendorBlockers(vendor: SettlementScheduleDryRunVendor) {
  return [vendor.blockedReason, ...vendor.warnings].filter((item): item is string => Boolean(item));
}

function getScheduleIssue(vendor: SettlementScheduleDryRunVendor): ScheduleIssue {
  const blockers = getVendorBlockers(vendor);
  if (isBlockedScheduleState(vendor.state) && vendor.state !== 'NO_ELIGIBLE_ROWS') {
    return 'Hold';
  }
  if (blockers.length && vendor.state !== 'NOT_DUE' && vendor.state !== 'NO_ELIGIBLE_ROWS') {
    return 'Hold';
  }
  if (vendor.state === 'NOT_DUE') {
    return 'Schedule mismatch';
  }
  if (vendor.pendingRefundAdjustmentCount > 0) {
    return 'Refund';
  }
  if (vendor.state === 'NO_ELIGIBLE_ROWS' || vendor.eligibleLineCount === 0) {
    return 'Hold';
  }
  return 'Ready';
}

function getScheduleIssueTone(issue: ScheduleIssue) {
  if (issue === 'Ready') return 'success' as const;
  if (issue === 'Refund') return 'attention' as const;
  if (issue === 'Hold') return 'warning' as const;
  return 'neutral' as const;
}

function getScheduleNextAction(vendor: SettlementScheduleDryRunVendor): ScheduleNextAction {
  if (vendor.state === 'READY') return 'Create Draft';
  if (isAlreadyDraftedState(vendor.state)) return 'View';
  if (isBlockedScheduleState(vendor.state)) return 'Investigate';
  return 'View';
}

function getPanelNextAction(vendor: SettlementScheduleDryRunVendor): PanelScheduleAction {
  if (vendor.state === 'READY') return 'Create Scheduled Drafts';
  if (vendor.state === 'NOT_DUE') return 'Preview Schedule';
  if (isBlockedScheduleState(vendor.state)) return 'Investigate';
  return 'No action available';
}

function getWaitingReason(vendor: SettlementScheduleDryRunVendor) {
  if (vendor.state === 'NOT_DUE') {
    return 'This vendor is not scheduled for the selected settlement run.';
  }
  if (vendor.state === 'DRAFT_EXISTS') {
    return 'Existing draft already exists';
  }
  if (vendor.state === 'SETTLEMENT_EXISTS') {
    return 'Existing settlement already exists';
  }
  if (vendor.state === 'NO_ELIGIBLE_ROWS') {
    return 'No eligible rows';
  }
  if (vendor.state === 'BLOCKED' && vendor.blockedReason) {
    return vendor.blockedReason;
  }
  if (vendor.pendingRefundAdjustmentCount > 0 && !vendor.canCreateDraft) {
    return 'Refund adjustment pending';
  }
  if (getVendorBlockers(vendor).length) {
    return getVendorBlockers(vendor)[0];
  }
  if (isBlockedScheduleState(vendor.state)) {
    return 'Schedule mismatch';
  }
  return null;
}

function CreateDraftsModal({
  onCancel,
  onConfirm,
  submitting,
  vendorName,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
  vendorName: string;
}) {
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="scheduled-settlements-modal" role="dialog" aria-modal="true" aria-labelledby="scheduled-create-drafts-title">
      <div className="scheduled-settlements-modal-card">
        <p className="eyebrow">Scheduled settlements</p>
        <h3 id="scheduled-create-drafts-title">Create scheduled drafts for {vendorName}?</h3>
        <p className="page-description">
          This will create settlement drafts only for {vendorName} in the selected run date.
        </p>
        <label className="scheduled-settlements-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>I understand this creates drafts only for {vendorName} in the selected run date.</span>
        </label>
        <div className="scheduled-settlements-modal-actions">
          <button type="button" className="button button-secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="button button-primary" onClick={onConfirm} disabled={!confirmed || submitting}>
            {submitting ? 'Creating drafts...' : 'Create drafts'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminScheduledSettlementsPage() {
  const readiness = useAppReadiness();
  const generationRef = useRef(0);
  const [generation, setGeneration] = useState(0);
  const [jobRefresh, setJobRefresh] = useState(0);
  useEffect(() => {
    const invalidate = () => { generationRef.current += 1; setGeneration(generationRef.current); };
    const vendor = onVendorChange(invalidate), session = onSessionReset(invalidate);
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'vendor-dashboard.current-vendor-id') invalidate();
    };
    window.addEventListener('storage', storage);
    return () => { vendor(); session(); window.removeEventListener('storage', storage); };
  }, []);
  const { currentVendor: vendor, currentUser: user } = readiness;
  const ready = user?.role === 'admin' &&
    getPageReadinessState(readiness, { requiresVendorContext: true, currentVendorId: vendor.vendorId }).ready &&
    Boolean(vendor.vendorId) && getCurrentVendorContext().vendorId === vendor.vendorId;
  const current = () => generationRef.current === generation && getCurrentVendorContext().vendorId === vendor.vendorId;
  if (user?.role !== 'admin') return <p role="alert">Admin permission is required.</p>;
  return <section className="op-page scheduled-settlements-page">
    <div className="op-page-heading"><div><p className="eyebrow">ADMIN FINANCE</p><h1>Scheduled Settlements</h1>
      <p className="page-description">Review scheduled settlement preparation for the selected Vendor.</p></div></div>
    {ready ? <ScheduledVendorWorkspace key={JSON.stringify([user.email, generation, vendor.vendorId])}
      vendorId={vendor.vendorId} vendorName={vendor.vendorName || vendor.vendorId} isCurrent={current} onCreated={() => setJobRefresh(value => value + 1)}/>
      : <section role="status" className="op-panel-section"><h3>Verified Vendor selection required</h3>
        <p>Use the shared Vendor selector. Working previews and manual actions remain unavailable until selection and session verification complete.</p></section>}
    {readiness.sessionReady ? <SystemJobInspection key={user.email} refresh={jobRefresh}/> : null}
  </section>;
}

function ScheduledVendorWorkspace({ vendorId, vendorName, isCurrent, onCreated }: {
  vendorId: string; vendorName: string; isCurrent: () => boolean; onCreated: () => void;
}) {
  const [runDate, setRunDate] = useState(todayKey);
  const [search, setSearch] = useState('');
  const active = useRef(true);
  const previewGeneration = useRef(0);
  const replacementGeneration = useRef(0);
  const submitting = useRef(false);
  const confirmation = useRef<{ runDate: string; preview: SettlementScheduleDryRunResponse } | null>(null);
  const current = () => active.current && isCurrent();
  function validPreview(response: SettlementScheduleDryRunResponse, date: string) {
    if (response.runDate !== date || response.vendors.some(row => row.vendorId !== vendorId)) {
      throw new Error('Schedule response does not match the selected Vendor and run date.');
    }
  }
  function openCreate() {
    if (!current() || !dryRun || dryRun.runDate !== runDate || loading || !scheduledDraftCreationAllowed || readyCount === 0) return;
    confirmation.current = { runDate, preview: dryRun };
    setCreateOpen(true);
  }
  const [dryRun, setDryRun] = useState<SettlementScheduleDryRunResponse | null>(null);
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [createResult, setCreateResult] = useState<SettlementScheduleCreateDraftsResponse | null>(null);
  const [replacementTarget, setReplacementTarget] = useState<{ originalId: string; vendorId: string } | null>(null);
  const [replacementAssessment, setReplacementAssessment] = useState<SettlementReplacementAssessmentResponse | null>(null);
  const [replacementResult, setReplacementResult] = useState<SettlementReplacementDraftResponse | null>(null);
  const [replacementLoading, setReplacementLoading] = useState(false);
  const [replacementSubmitting, setReplacementSubmitting] = useState(false);
  const [replacementError, setReplacementError] = useState<string | null>(null);
  const [replacementReason, setReplacementReason] = useState('');
  const [replacementConfirmed, setReplacementConfirmed] = useState(false);
  const [replacementRequestId, setReplacementRequestId] = useState<string | null>(null);
  const [replacementAttempted, setReplacementAttempted] = useState(false);
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>('ready_for_draft');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [highValueOnly, setHighValueOnly] = useState(false);
  const workflowTouchedRef = useRef(false);

  async function loadDryRun(
    nextRunDate = runDate,
    options: { successMessage?: string } = {},
  ) {
    if (!current()) return;
    const request = ++previewGeneration.current;
    confirmation.current = null;
    setCreateOpen(false);
    setDryRun(null);
    setLoading(true);
    setError(null);
    const relevant = () => current() && request === previewGeneration.current;
    try {
      const response = await getSettlementScheduleDryRun({
        runDate: nextRunDate,
        vendorId,
      });
      if (!relevant()) return;
      validPreview(response, nextRunDate);
      setDryRun(response);
      const nextWorkflowTab = workflowTouchedRef.current ? workflowTab : getDefaultWorkflowTab(response.vendors);
      if (!workflowTouchedRef.current) {
        setWorkflowTab(nextWorkflowTab);
      }
      setSelectedVendorId((current) => {
        const nextWorkflowVendors = response.vendors.filter((vendor) => matchesWorkflow(vendor, nextWorkflowTab));
        if (current && nextWorkflowVendors.some((vendor) => vendor.vendorId === current)) {
          return current;
        }
        return nextWorkflowVendors[0]?.vendorId ?? response.vendors[0]?.vendorId ?? null;
      });
      if (options.successMessage) {
        setSuccessMessage(options.successMessage);
      }
    } catch (requestError) {
      if (!relevant()) return;
      setError(requestError instanceof Error ? requestError.message : 'Scheduled settlement dry run failed.');
      setSuccessMessage(null);
    } finally {
      if (relevant()) setLoading(false);
    }
  }

  useEffect(() => {
    active.current = true;
    void loadDryRun();
    return () => { active.current = false; previewGeneration.current += 1; replacementGeneration.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleWorkflowTabChange(tab: WorkflowTab) {
    workflowTouchedRef.current = true;
    setWorkflowTab(tab);
    setStatusFilter('all');
  }

  function handleShowAllSchedules() {
    workflowTouchedRef.current = true;
    setWorkflowTab('all');
    setStatusFilter('all');
    setHighValueOnly(false);
    setSearch('');
  }

  const filteredVendors = useMemo(() => {
    const vendors = dryRun?.vendors ?? [];
    const searchTerm = search.trim().toLowerCase();
    return sortScheduledVendors(vendors.filter((vendor) =>
      matchesWorkflow(vendor, workflowTab) &&
      matchesStatusFilter(vendor, statusFilter) &&
      (!searchTerm || [
        getVendorName(vendor),
        vendor.vendorId,
        STATE_LABELS[vendor.state],
        getScheduleSummary(vendor).detail,
        getScheduleIssue(vendor),
        getScheduleNextAction(vendor),
      ].some((value) => value.toLowerCase().includes(searchTerm))) &&
      (!highValueOnly || Math.abs(vendor.netPayableMinor ?? 0) >= HIGH_VALUE_SCHEDULED_SETTLEMENT_MINOR),
    ));
  }, [dryRun?.vendors, highValueOnly, search, statusFilter, workflowTab]);

  const selectedVendor = useMemo(
    () => filteredVendors.find((vendor) => vendor.vendorId === selectedVendorId) ?? filteredVendors[0] ?? null,
    [filteredVendors, selectedVendorId],
  );
  const readyCount = dryRun?.vendors.filter((vendor) => vendor.state === 'READY').length ?? 0;
  const scheduledDraftCreationAllowed = dryRun?.scheduledDraftCreationAllowed === true;

  async function handleCreateDrafts() {
    const target = confirmation.current;
    const request = previewGeneration.current;
    if (!current() || submitting.current || !createOpen || !target || target.preview !== dryRun || target.runDate !== runDate) return;
    submitting.current = true;
    setCreating(true);
    setCreateError(null);
    setSuccessMessage(null);
    try {
      const result = await createSettlementScheduleDrafts({
        runDate: target.runDate,
        vendorId,
        confirmAutoSettlementDrafts: true,
      });
      if (!current() || request !== previewGeneration.current) return;
      validPreview(result.dryRun, target.runDate);
      if ([...result.createdDrafts, ...result.skipped, ...result.failed].some(row => row.vendorId !== vendorId) || result.runDate !== target.runDate) {
        throw new Error('Creation response does not match the submitted Vendor and run date.');
      }
      setCreateResult(result);
      setCreateOpen(false);
      await loadDryRun(runDate);
      if (!current()) return;
      onCreated();
      setSuccessMessage('Scheduled settlement drafts created.');
    } catch (requestError) {
      if (!current()) return;
      setCreateError(requestError instanceof Error ? requestError.message : 'Scheduled draft creation failed.');
    } finally {
      submitting.current = false;
      if (current()) setCreating(false);
    }
  }

  async function reviewReplacement(originalId: string, targetVendorId: string) {
    if (!current() || targetVendorId !== vendorId) return;
    const request = ++replacementGeneration.current;
    const relevant = () => current() && request === replacementGeneration.current;
    if (replacementTarget?.originalId !== originalId || replacementTarget.vendorId !== vendorId) {
      setReplacementReason('');
      setReplacementConfirmed(false);
      setReplacementRequestId(null);
      setReplacementAttempted(false);
      setReplacementResult(null);
    }
    setReplacementTarget({ originalId, vendorId });
    setReplacementAssessment(null);
    setReplacementError(null);
    setReplacementLoading(true);
    try {
      const assessment = await getSettlementReplacementAssessment(originalId, vendorId);
      if (!relevant()) return;
      if (assessment.vendorId !== vendorId || assessment.originalSettlementApprovalId !== originalId) throw new Error('Replacement assessment ownership mismatch.');
      setReplacementAssessment(assessment);
    } catch (requestError) {
      if (!relevant()) return;
      setReplacementError(requestError instanceof Error ? requestError.message : 'Replacement assessment failed.');
    } finally {
      if (relevant()) setReplacementLoading(false);
    }
  }

  async function submitReplacement() {
    const target = replacementTarget;
    if (!current() || submitting.current || !target || target.vendorId !== vendorId || !replacementConfirmed || !replacementReason.trim() ||
        replacementAssessment?.outcome !== 'ELIGIBLE' ||
        replacementAssessment.safeForAdminConsideration !== true ||
        replacementAssessment.cancellationProvenance !== 'VERIFIED_DRAFT' ||
        replacementAssessment.replacementLineage !== 'CLEAR' || replacementSubmitting) return;
    const request = replacementGeneration.current;
    const relevant = () => current() && request === replacementGeneration.current;
    submitting.current = true;
    const acceptAssessment = (assessment: SettlementReplacementAssessmentResponse) => {
      if (assessment.vendorId !== vendorId || assessment.originalSettlementApprovalId !== target.originalId) throw new Error('Replacement assessment ownership mismatch.');
      setReplacementAssessment(assessment);
    };
    const requestId = replacementRequestId ?? crypto.randomUUID();
    setReplacementRequestId(requestId);
    setReplacementAttempted(true);
    setReplacementSubmitting(true);
    setReplacementError(null);
    try {
      const result = await createSettlementReplacementDraft(target.originalId, {
        vendorId: target.vendorId, requestId, reason: replacementReason.trim(),
        confirmCreateReplacementDraft: true,
      });
      if (!relevant()) return;
      if (result.vendorId !== vendorId || result.originalSettlementApprovalId !== target.originalId || result.requestId !== requestId) throw new Error('Replacement result ownership mismatch.');
      setReplacementResult(result);
      setSuccessMessage(`Replacement ${result.status} ${result.replacementSettlementApprovalId} is recorded; this action did not approve or pay.`);
      await loadDryRun(runDate);
      if (!relevant()) return;
      const assessment = await getSettlementReplacementAssessment(target.originalId, target.vendorId);
      if (relevant()) acceptAssessment(assessment);
    } catch (requestError) {
      if (!relevant()) return;
      // An uncertain network response is not evidence of failure or success. Inspect durable state first.
      try {
        const fresh = await getSettlementReplacementAssessment(target.originalId, target.vendorId);
        if (!relevant()) return;
        acceptAssessment(fresh);
        if (fresh.existingReplacement?.replacementRequestId === requestId) {
          setReplacementError(null);
          setSuccessMessage(`Server confirms replacement ${fresh.existingReplacement.status} ${fresh.existingReplacement.id}; this action did not approve or pay.`);
          await loadDryRun(runDate);
        } else {
          setReplacementError(requestError instanceof Error ? requestError.message : 'Replacement outcome is uncertain. Retry with the same request ID after reviewing server state.');
        }
      } catch {
        if (!relevant()) return;
        setReplacementError('Replacement outcome is uncertain. Server state could not be checked; retry this action with the same request ID.');
      }
    } finally {
      submitting.current = false;
      if (relevant()) setReplacementSubmitting(false);
    }
  }

  const allVendors = dryRun?.vendors ?? [];
  const readyVendorExists = hasReadyForDraftVendor(allVendors);
  const dueActionVendorExists = hasDueActionVendor(allVendors);
  const showOperationalEmpty = Boolean(dryRun && !readyVendorExists && !dueActionVendorExists && workflowTab !== 'all');
  const workflowCounts = useMemo(() => {
    const vendors = dryRun?.vendors ?? [];
    return WORKFLOW_TABS.reduce<Record<WorkflowTab, number>>((counts, tab) => {
      counts[tab.id] = vendors.filter((vendor) => matchesWorkflow(vendor, tab.id)).length;
      return counts;
    }, {
      all: vendors.length,
      due_today: 0,
      ready_for_draft: 0,
      blocked: 0,
      already_drafted: 0,
      not_due: 0,
    });
  }, [dryRun?.vendors]);
  const selectedState = selectedVendor?.state ?? null;
  const selectedBlockers = selectedVendor ? getVendorBlockers(selectedVendor) : [];
  const selectedWaitingReason = selectedVendor ? getWaitingReason(selectedVendor) : null;
  const selectedCreatedDraft = selectedVendor
    ? createResult?.createdDrafts.find((draft) => draft.vendorId === selectedVendor.vendorId) ?? null
    : null;
  return (
    <section aria-label="Selected Vendor scheduled working area">
      <p>Selected Vendor: <strong>{vendorName}</strong> · {vendorId}</p>
      {error ? <SectionErrorRetry title="Scheduled settlement dry run failed" description={error} onRetry={() => void loadDryRun()} /> : null}
      {createError ? <SectionErrorRetry title="Scheduled draft creation failed" description={createError} /> : null}
      {successMessage ? <p className="action-feedback action-success" role="status">{successMessage}</p> : null}

      <section className="settlement-review-queue scheduled-settlements-queue" aria-label="Scheduled settlement queue">
        <div className="orders-workflow-tabs settlement-review-tabs scheduled-settlements-tabs" aria-label="Scheduled settlement workflow tabs">
          {WORKFLOW_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={workflowTab === tab.id ? 'is-active' : undefined}
              onClick={() => handleWorkflowTabChange(tab.id)}
            >
              <span>{tab.label}</span>
              <strong>{workflowCounts[tab.id]}</strong>
            </button>
          ))}
        </div>

        <div className="op-toolbar settlement-review-filters scheduled-settlements-controls" aria-label="Scheduled settlement filters">
          <label className="op-search-input">
            <span>Search</span>
            <input type="text" placeholder="Vendor, status, issue" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <label>
            <span>Status</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
              {STATUS_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Run date</span>
            <input type="date" disabled={creating || replacementSubmitting} value={runDate} onChange={(event) => {
              previewGeneration.current += 1; replacementGeneration.current += 1;
              confirmation.current = null; setCreateOpen(false); setDryRun(null); setLoading(false);
              setReplacementTarget(null); setReplacementAssessment(null); setReplacementResult(null);
              setReplacementLoading(false); setReplacementError(null); setReplacementReason('');
              setReplacementConfirmed(false); setReplacementRequestId(null); setReplacementAttempted(false);
              setCreateResult(null); setSuccessMessage(null); setError(null); setCreateError(null);
              setRunDate(event.target.value);
            }} />
          </label>
          <label className="op-checkbox-row settlement-review-high-value">
            <input type="checkbox" checked={highValueOnly} onChange={(event) => setHighValueOnly(event.target.checked)} />
            <span>High Value only</span>
          </label>
          <div className="scheduled-header-actions" aria-label="Scheduled settlement actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void loadDryRun(runDate, { successMessage: 'Schedule preview updated.' })}
              disabled={loading || creating || replacementSubmitting}
            >
              {loading ? 'Previewing...' : 'Preview Schedule'}
            </button>
            <button type="button" className="button button-primary" onClick={openCreate} disabled={loading || creating || readyCount === 0 || !scheduledDraftCreationAllowed}>
              {creating ? 'Creating drafts...' : 'Create Scheduled Drafts'}
            </button>
          </div>
        </div>

        {dryRun && !scheduledDraftCreationAllowed ? (
          <p role="status">Preview readiness is not creation permission. Scheduled drafts for {dryRun.runDate} can be created after its UTC day ends at {dryRun.scheduledDraftAvailableAt}. Refresh the preview then; the server checks again on creation.</p>
        ) : null}

        {dryRun ? (
          <>
            <div className="settlement-review-layout scheduled-settlements-workspace">
              {showOperationalEmpty ? (
                <div className="scheduled-operational-empty" role="status">
                  <strong>Nothing requires settlement preparation today.</strong>
                  <span>The selected Vendor is not due or already prepared.</span>
                  <button type="button" className="button button-secondary" onClick={handleShowAllSchedules}>
                    Show all schedules
                  </button>
                </div>
              ) : (
                <OperationalTable
                  columns={['Vendor', 'Schedule', 'Amount', 'Status', 'Issues', 'Next Action', 'Updated']}
                  className="settlement-review-table scheduled-settlements-table"
                >
                  {filteredVendors.length ? (
                    filteredVendors.map((vendor) => {
                      const schedule = getScheduleSummary(vendor);
                      const issue = getScheduleIssue(vendor);
                      return (
                        <OperationalTableRow
                          key={vendor.vendorId}
                          selected={vendor.vendorId === selectedVendor?.vendorId}
                          onSelect={() => setSelectedVendorId(vendor.vendorId)}
                        >
                          <span>
                            <strong>{getVendorName(vendor)}</strong>
                            <small>{vendor.due ? 'Due for this run date' : 'Not due for this run date'}</small>
                          </span>
                          <span>
                            <strong>{schedule.primary}</strong>
                            <small>{schedule.secondary}</small>
                          </span>
                          <span>
                            <strong>{vendor.state === 'BLOCKED' && vendor.preview === null
                              ? 'Not evaluated' : formatMinor(vendor.netPayableMinor)}</strong>
                            <small>{vendor.eligibleLineCount} eligible row{vendor.eligibleLineCount === 1 ? '' : 's'}</small>
                          </span>
                          <StatusBadge tone={getStateTone(vendor.state)}>{STATE_LABELS[vendor.state]}</StatusBadge>
                          <span className="settlement-review-issue-list">
                            <StatusBadge tone={getScheduleIssueTone(issue)}>{issue}</StatusBadge>
                          </span>
                          <strong>{getScheduleNextAction(vendor)}</strong>
                          <span>
                            <strong>{dryRun.runDate}</strong>
                            <small>Selected run date preview</small>
                          </span>
                        </OperationalTableRow>
                      );
                    })
                  ) : (
                    <OperationalTableRow>
                      <span className="scheduled-table-empty">
                        <strong>No scheduled vendors match the current filters.</strong>
                        <small>Adjust the filters or show all schedules.</small>
                      </span>
                    </OperationalTableRow>
                  )}
                </OperationalTable>
              )}

              <aside className="op-side-panel settlement-review-panel scheduled-settlements-panel" aria-label="Scheduled settlement detail panel">
                {selectedVendor ? (
                  <>
                    <MetadataGroup title="Summary">
                      <MetadataRow label="Vendor" value={getVendorName(selectedVendor)} />
                      <MetadataRow label="Frequency" value={getScheduleSummary(selectedVendor).secondary} />
                      <MetadataRow label="Run Date" value={dryRun.runDate} />
                      <MetadataRow
                        label="Eligible before (UTC)"
                        value={formatDateTime(dryRun.periodEnd, { timeZone:'UTC', month: 'short', day: 'numeric', year: 'numeric' })}
                      />
                      <MetadataRow label="Estimated Net Payable" value={
                        selectedVendor.state === 'BLOCKED' && selectedVendor.preview === null
                          ? 'Not evaluated'
                          : formatMinor(selectedVendor.netPayableMinor)
                      } />
                      <MetadataRow label="Current Status" value={selectedState ? STATE_LABELS[selectedState] : 'Not Due'} />
                    </MetadataGroup>
                    {selectedWaitingReason ? (
                      <MetadataGroup title="Current Blocker">
                        <MetadataRow label="Reason" value={selectedWaitingReason} />
                      </MetadataGroup>
                    ) : null}
                    <MetadataGroup title="Next Action">
                      <MetadataRow label="Action" value={getPanelNextAction(selectedVendor)} />
                      {selectedVendor.state === 'READY' ? (
                        <div className="scheduled-panel-actions">
                          <button
                            type="button"
                            className="button button-primary"
                            onClick={openCreate}
                            disabled={loading || creating || readyCount === 0 || !scheduledDraftCreationAllowed}
                          >
                            {creating ? 'Creating drafts...' : 'Create Scheduled Drafts'}
                          </button>
                        </div>
                      ) : null}
                      {selectedVendor.state === 'NOT_DUE' ? (
                        <div className="scheduled-panel-actions">
                          <button
                            type="button"
                            className="button button-secondary"
                            onClick={() => void loadDryRun(runDate, { successMessage: 'Schedule preview updated.' })}
                            disabled={loading || creating || replacementSubmitting}
                          >
                            {loading ? 'Previewing...' : 'Preview Schedule'}
                          </button>
                        </div>
                      ) : null}
                      {selectedVendor.existingSettlementApprovalStatus === 'cancelled' &&
                      selectedVendor.existingSettlementApprovalId ? (
                        <div className="scheduled-panel-actions">
                          <button type="button" className="button button-secondary"
                            disabled={replacementLoading || replacementSubmitting}
                            onClick={() => void reviewReplacement(selectedVendor.existingSettlementApprovalId!, selectedVendor.vendorId)}>
                            {replacementLoading ? 'Reviewing...' : 'Review Replacement'}
                          </button>
                        </div>
                      ) : null}
                    </MetadataGroup>
                    {replacementTarget?.originalId === selectedVendor.existingSettlementApprovalId &&
                    replacementTarget.vendorId === selectedVendor.vendorId ? (
                      <section className="op-panel-section" aria-label="Controlled replacement review">
                        <h4>Controlled Replacement</h4>
                        <p>This action creates a separate DRAFT only. It does not approve a settlement or make a payment.</p>
                        <MetadataRow label="Original Settlement" value={replacementTarget.originalId} />
                        <MetadataRow label="Original Status" value={selectedVendor.existingSettlementApprovalStatus?.toUpperCase() ?? 'Unknown'} />
                        <MetadataRow label="Vendor" value={selectedVendor.vendorId} />
                        {replacementError ? <p role="alert">{replacementError}</p> : null}
                        {replacementAssessment ? (
                          <>
                            <MetadataRow label="Frozen Cutoff" value={replacementAssessment.originalCutoff ?? 'Unknown'} />
                            <MetadataRow label="Eligibility" value={replacementAssessment.outcome} />
                            {replacementAssessment.blockers.length ? (
                              <ul>{replacementAssessment.blockers.map((finding, index) =>
                                <li key={`${finding.code}-${index}`}>{finding.code}: {finding.detail}</li>)}</ul>
                            ) : null}
                            {replacementAssessment.unknowns.length ? (
                              <ul>{replacementAssessment.unknowns.map((finding, index) =>
                                <li key={`${finding.code}-${index}`}>{finding.code}: {finding.detail}</li>)}</ul>
                            ) : null}
                            <p>{replacementAssessment.outcome === 'ELIGIBLE' ? 'Verified late-refund evidence' : 'Post-cutoff refund evidence requiring review'}: {replacementAssessment.refundEvidence.filter((item) => item.afterCutoff).length}</p>
                            {replacementAssessment.refundEvidence.filter((item) => item.afterCutoff).map((item) =>
                              <p key={item.refundFinanceLedgerEntryId}>Refund ledger {item.refundFinanceLedgerEntryId} · captured {item.capturedAt}</p>)}
                            {replacementAssessment.existingReplacement ? (
                              <p>Existing replacement {replacementAssessment.existingReplacement.status}: <Link to={getOpenSettlementHref(replacementAssessment.existingReplacement.id)}>
                                Open Replacement</Link></p>
                            ) : null}
                            {replacementResult && !replacementAssessment.existingReplacement ? (
                              <p>Replacement {replacementResult.status}: <Link to={getOpenSettlementHref(replacementResult.replacementSettlementApprovalId)}>
                                Open Replacement</Link></p>
                            ) : null}
                            {replacementAssessment.outcome === 'ELIGIBLE' && replacementAssessment.safeForAdminConsideration &&
                            replacementAssessment.cancellationProvenance === 'VERIFIED_DRAFT' &&
                            replacementAssessment.replacementLineage === 'CLEAR' &&
                            !replacementAssessment.existingReplacement && !replacementResult ? (
                              <div className="scheduled-panel-actions">
                                <label>Admin reason
                                  <textarea value={replacementReason} maxLength={500} disabled={replacementAttempted || replacementSubmitting}
                                    onChange={(event) => setReplacementReason(event.target.value)} />
                                </label>
                                <label><input type="checkbox" checked={replacementConfirmed} disabled={replacementSubmitting}
                                  onChange={(event) => setReplacementConfirmed(event.target.checked)} />
                                  I confirm creation of a replacement DRAFT only.</label>
                                <button type="button" className="button button-primary" onClick={() => void submitReplacement()}
                                  disabled={replacementSubmitting || !replacementReason.trim() || !replacementConfirmed}>
                                  {replacementSubmitting ? 'Creating replacement...' : 'Create Replacement Draft'}
                                </button>
                              </div>
                            ) : null}
                          </>
                        ) : null}
                      </section>
                    ) : null}
                    <MetadataGroup title="Payment Impact">
                      <MetadataRow
                        label="Refund adjustments"
                        value={
                          selectedVendor.pendingRefundAdjustmentCount > 0
                            ? `${selectedVendor.pendingRefundAdjustmentCount} · ${formatMinor(selectedVendor.pendingRefundAdjustmentTotalMinor)}`
                            : 'No refund adjustment'
                        }
                      />
                    </MetadataGroup>
                    <MetadataGroup title="Related Records">
                      <MetadataRow
                        label="Existing Settlement"
                        value={
                          selectedVendor.existingSettlementApprovalId ? (
                            <Link to={getOpenSettlementHref(selectedVendor.existingSettlementApprovalId)}>Open Settlement</Link>
                          ) : (
                            'No existing settlement'
                          )
                        }
                      />
                      <MetadataRow
                        label="Refund"
                        value={selectedVendor.pendingRefundAdjustmentCount > 0 ? 'Refund adjustment pending' : 'No refund adjustment'}
                      />
                    </MetadataGroup>
                    <section className="op-panel-section">
                      <h4>Timeline</h4>
                      <ul className="settlement-review-timeline">
                        {selectedCreatedDraft ? (
                          <li>
                            <span>Draft created</span>
                            <strong>{formatMinor(selectedCreatedDraft.netPayableMinor)}</strong>
                          </li>
                        ) : null}
                        {!selectedCreatedDraft ? <li><strong>No finance activity recorded yet.</strong></li> : null}
                      </ul>
                    </section>
                  </>
                ) : (
                  <EmptyStatePanel title="No scheduled vendor selected" description="Preview a schedule and select a vendor to review the schedule state." />
                )}
              </aside>
            </div>

            <details className="scheduled-settlements-card scheduled-advanced-details" aria-label="Advanced run details">
              <summary>Advanced run details</summary>
              <section className="scheduled-advanced-section">
                <h3>Run Notes</h3>
                <ul className="scheduled-notes">
                  {dryRun.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                  <li>Preview Schedule does not create scheduled settlement drafts.</li>
                </ul>
              </section>

              {selectedVendor ? (
                <section className="scheduled-advanced-section">
                  <h3>Technical blockers</h3>
                  <MetadataGroup>
                    <MetadataRow label="Cycle key" value={selectedVendor.scheduledCycleKey} />
                    <MetadataRow label="Auto draft" value={selectedVendor.schedule.autoSettlementDraftEnabled ? 'Enabled' : 'Disabled'} />
                    <MetadataRow label="Excluded rows" value={selectedVendor.excludedActiveApprovalRowCount} />
                  </MetadataGroup>
                  {selectedBlockers.length ? (
                    <ul className="scheduled-detail-blockers">
                      {selectedBlockers.map((blocker) => (
                        <li key={blocker}>{blocker}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              {createResult ? (
                <section className="scheduled-advanced-section" aria-label="Scheduled draft creation result">
                  <h3>Draft Creation Result</h3>
                  <div className="scheduled-result-grid">
                    <MetadataRow label="Created" value={createResult.summary.created} />
                    <MetadataRow label="Skipped" value={createResult.summary.skipped} />
                    <MetadataRow label="Blocked" value={createResult.summary.failed} />
                    <MetadataRow label="Existing draft" value={createResult.skipped.filter((item) => /draft|approval/i.test(item.reason)).length} />
                  </div>
                  {createResult.createdDrafts.length ? (
                    <ul className="scheduled-result-list">
                      {createResult.createdDrafts.map((draft) => (
                        <li key={draft.settlementApprovalId}>
                          <span>{draft.vendorId}</span>
                          <Link to={getOpenSettlementHref(draft.settlementApprovalId)}>Open Settlement</Link>
                          <strong>{formatMinor(draft.netPayableMinor)}</strong>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {[...createResult.skipped, ...createResult.failed].length ? (
                    <ul className="scheduled-notes">
                      {[...createResult.skipped, ...createResult.failed].map((item) => (
                        <li key={`${item.vendorId}-${item.reason}`}>{item.vendorId}: {item.reason}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

            </details>
          </>
        ) : !loading && !error ? (
          <EmptyStatePanel title="No schedule preview yet" description="Preview Schedule to review vendors due for scheduled draft preparation." />
        ) : null}
      </section>


      {createOpen ? (
        <CreateDraftsModal
          vendorName={vendorName}
          submitting={creating}
          onCancel={() => setCreateOpen(false)}
          onConfirm={() => void handleCreateDrafts()}
        />
      ) : null}
    </section>
  );
}


// System-level inspection is deliberately independent of the selected working Vendor.
function SystemJobInspection({ refresh }: { refresh: number }) {
  const [sessionGeneration,setSessionGeneration]=useState(0);
  const [jobStatus, setJobStatus] = useState<SettlementScheduleAutoDraftJobStatusResponse | null>(null);
  const [jobStatusError, setJobStatusError] = useState<string | null>(null);
  const active = useRef(true);
  const request = useRef(0);
  async function load() {
    const version = ++request.current;
    setJobStatusError(null);
    try {
      const response = await getSettlementScheduleAutoDraftJobStatus();
      if (active.current && request.current === version) setJobStatus(response);
    } catch (error) {
      if (active.current && request.current === version) setJobStatusError(error instanceof Error ? error.message : 'System job inspection failed.');
    }
  }
  useEffect(()=>onSessionReset(()=>{request.current+=1;setJobStatus(null);setJobStatusError(null);setSessionGeneration(v=>v+1);}),[]);
  useEffect(() => {
    active.current = true; void load();
    return () => { active.current = false; request.current += 1; };
  }, [refresh,sessionGeneration]);
  return <section aria-label="System-wide scheduled job inspection">
    <h2>System-wide scheduled job inspection</h2>
    <p>Read-only system evidence; not the selected Vendor's working result.</p>
    <h3>Latest recorded status</h3>
    {jobStatusError ? <SectionErrorRetry title="Scheduled auto draft job status failed" description={jobStatusError} onRetry={() => void load()}/> : null}
    {jobStatus && !jobStatus.lastRun ? <p>{NO_RECENT_RUN_COPY}</p> : null}
      {jobStatus?.lastRun ? (
        <section className="scheduled-advanced-section" aria-label="Last scheduled job evidence">
          <h3>Last scheduled job evidence</h3>
          <p>System-wide inspection, independent of the selected Vendor. Job {jobStatus.lastRun.id} · started {formatDateTime(jobStatus.lastRun.startedAt)} · finished {formatDateTime(jobStatus.lastRun.finishedAt)}</p>
          <p>Job execution: {safeStatusLabel(jobStatus.lastRun.status)} · {jobStatus.lastRun.runDate}. Settlement records below show their current, separate status.</p>
          {jobStatus.evidence ? (
            <>
              {!jobStatus.evidence.createdClaimsAvailable ? <p>Job-created settlement metadata is unavailable; provenance is unknown.</p> : null}
              {jobStatus.evidence.jobError ? <p>Recorded job error: {jobStatus.evidence.jobError}</p> : null}
              {jobStatus.evidence.jobVendorOutcomes.length ? (
                <ul className="scheduled-notes">
                  {jobStatus.evidence.jobVendorOutcomes.map((outcome, index) => (
                    <li key={`${outcome.vendorId}-${outcome.state}-${index}`}>Job record · {outcome.vendorId} · {outcome.state}: {outcome.reason}</li>
                  ))}
                </ul>
              ) : null}
              {jobStatus.evidence.settlements.length ? (
                <ul className="scheduled-result-list">
                  {jobStatus.evidence.settlements.map((settlement) => (
                    <li key={settlement.id}>
                      <span>{settlement.vendorId}</span>
                      <Link to={getOpenSettlementHref(settlement.id)}>Open Settlement</Link>
                      <span>{safeStatusLabel(settlement.status)} · {settlement.lineCount} source line{settlement.lineCount === 1 ? '' : 's'}</span>
                      {!settlement.cycleAligned ? <span>Different scheduled cycle/date; not verified for this run</span> : null}
                      <span>{settlement.jobProvenance === 'MATCHED_METADATA' ? 'Job metadata matches this settlement' : 'Job origin UNKNOWN'}</span>
                      {settlement.sourceLines.length ? (
                        <details>
                          <summary>Source-line evidence</summary>
                          <p>Abbreviated summary. Open Settlement for complete authorized detail; switch Vendor manually where required.</p>
                          <ul>
                            {settlement.sourceLines.map((line) => <li key={line.id}>{line.lineType} · ledger {line.financeLedgerEntryId}</li>)}
                          </ul>
                          {settlement.sourceLinesTruncated ? <p>Additional source lines not shown.</p> : null}
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : <p>No cycle settlement is listed; this does not prove no vendor was attempted.</p>}
              {jobStatus.evidence.jobCreatedClaims.some((claim) => claim.evidence !== 'MATCHED') ? (
                <ul className="scheduled-notes">
                  {jobStatus.evidence.jobCreatedClaims.filter((claim) => claim.evidence !== 'MATCHED').map((claim) => (
                    <li key={`${claim.vendorId}-${claim.settlementApprovalId}`}>
                      Job metadata references {claim.vendorId} / {claim.settlementApprovalId}: {claim.evidence === 'CONTRADICTORY' ? 'contradictory settlement evidence' : 'settlement evidence UNKNOWN; manual investigation required'}.
                    </li>
                  ))}
                </ul>
              ) : null}
              {jobStatus.evidence.notes.map((note) => <p key={note}>{note}</p>)}
            </>
          ) : <p>Reconciled settlement evidence is unavailable.</p>}
        </section>
      ) : null}

    <RecordedJobHistory key={sessionGeneration} refresh={refresh}/>

  </section>;
}


// Same request-generation/active-response pattern as the existing system inspector; no shared context or polling.
function useJobInspectionRead<T>(identity:string,read:(signal:AbortSignal)=>Promise<T>) {
  const readRef=useRef(read);readRef.current=read;
  const [retry,setRetry]=useState(0);
  const [result,setResult]=useState<{identity:string;data:T|null;error:string|null;loading:boolean}>({identity:'',data:null,error:null,loading:true});
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    setResult({identity,data:null,error:null,loading:true});
    void readRef.current(controller.signal).then(data=>{if(active)setResult({identity,data,error:null,loading:false});})
      .catch(error=>{if(active)setResult({identity,data:null,error:error instanceof Error?error.message:'Inspection retrieval failed.',loading:false});});
    return()=>{active=false;controller.abort();};
  },[identity,retry]);
  return {...(result.identity===identity?result:{identity,data:null,error:null,loading:true}),retry:()=>setRetry(n=>n+1)};
}

function JobInspectionPager({title,page,index,onPrevious,onNext}:{title:string;page:ScheduledJobHistoryPage<unknown>;index:number;onPrevious:()=>void;onNext:()=>void}) {
  return <div role="navigation" aria-label={`${title} pages`}>
    <p>{page.coverage.available?`${page.coverage.returnedRecords} shown · ${page.coverage.totalRecords} persisted records in this registry`:`Known persisted entries: ${page.coverage.knownRecords}. Complete historical coverage UNKNOWN`}</p>
    <button type="button" className="button button-secondary" onClick={onPrevious} disabled={index===0}>Previous</button>{' '}
    <button type="button" className="button button-secondary" onClick={onNext} disabled={!page.coverage.hasNextPage}>Next</button>
    {page.coverage.available&&!page.coverage.hasNextPage?<p>End of results.</p>:null}
  </div>;
}

function RecordedJobHistory({refresh}:{refresh:number}) {
  const [cursors,setCursors]=useState<Array<string|undefined>>([undefined]),[index,setIndex]=useState(0);
  const [selectedId,setSelectedId]=useState<string|null>(null),[exactId,setExactId]=useState('');
  const history=useJobInspectionRead(JSON.stringify(['runs',refresh,cursors[index]]),signal=>getScheduledJobHistory({cursor:cursors[index],signal}));
  const reset=()=>{setCursors([undefined]);setIndex(0);history.retry();};
  return <section aria-label="Recorded job history" className="scheduled-advanced-section">
    <h3>Recorded job history</h3>
    <p>Recorded JobRuns only, not a complete scheduler invocation history. Each page contains up to 50 records with no total-history cap. Refresh for newer records.</p>
    <button type="button" className="button button-secondary" onClick={reset}>Refresh recorded history</button>
    {history.loading?<p role="status">Loading recorded job history…</p>:history.error?
      <SectionErrorRetry title="Recorded job history unavailable" description={history.error} onRetry={reset}/>:history.data?<>
      {!history.data.records.length?<p>No recorded JobRuns on this page.</p>:<ul className="scheduled-notes">{history.data.records.map((run:ScheduledJobRunRecord)=><li key={run.id}>
        <strong>{run.id}</strong> · {run.runDate} · {safeStatusLabel(run.status)} · started {formatDateTime(run.startedAt)} · finished {formatDateTime(run.finishedAt)}{' '}
        <button type="button" className="button button-secondary" aria-label={`Inspect ${run.id}`} onClick={()=>setSelectedId(run.id)}>Inspect execution</button>
      </li>)}</ul>}
      <JobInspectionPager title="Recorded job history" page={history.data} index={index} onPrevious={()=>setIndex(n=>Math.max(0,n-1))}
        onNext={()=>{const cursor=history.data?.coverage.nextCursor;if(cursor){setCursors(old=>[...old.slice(0,index+1),cursor]);setIndex(n=>n+1);}}}/>
    </>:null}
    <form onSubmit={event=>{event.preventDefault();if(exactId.trim())setSelectedId(exactId.trim());}}>
      <label>Exact JobRun ID<input value={exactId} onChange={event=>setExactId(event.target.value)} maxLength={200}/></label>{' '}
      <button type="submit" className="button button-secondary" disabled={!exactId.trim()}>Inspect recorded JobRun</button>
    </form>
    {selectedId?<SelectedRecordedJob key={selectedId} id={selectedId} refresh={refresh} onClose={()=>setSelectedId(null)}/>:null}
  </section>;
}

function SelectedRecordedJob({id,refresh,onClose}:{id:string;refresh:number;onClose:()=>void}) {
  const detail=useJobInspectionRead(JSON.stringify(['job',id,refresh]),signal=>getScheduledJobHistoryDetail(id,{signal}));
  const verified=detail.data?.run.id===id?detail.data:null;
  return <section aria-label="Selected recorded execution" className="scheduled-advanced-section">
    <h3>Selected recorded execution · {id}</h3>
    <button type="button" className="button button-secondary" onClick={onClose}>Close recorded execution</button>
    {detail.loading?<p role="status">Loading recorded execution…</p>:detail.error||detail.data&&!verified?
      <SectionErrorRetry title="Recorded execution unavailable" description={detail.error??'JobRun identity mismatch.'} onRetry={detail.retry}/>:verified?<>
      <MetadataGroup title="Recorded execution evidence">
        <MetadataRow label="Recorded status" value={safeStatusLabel(verified.run.status)}/>
        <MetadataRow label="UTC run date" value={verified.run.runDate}/>
        <MetadataRow label="Recorded start" value={formatDateTime(verified.run.startedAt)}/>
        <MetadataRow label="Recorded finish" value={formatDateTime(verified.run.finishedAt)}/>
        <MetadataRow label="Recorded created DRAFT counter" value={String(verified.run.recordedCounters.createdDrafts)}/>
        <MetadataRow label="Recorded skipped counter" value={String(verified.run.recordedCounters.skipped)}/>
        <MetadataRow label="Recorded blocked counter" value={String(verified.run.recordedCounters.blocked)}/>
      </MetadataGroup>
      {verified.jobError?<p>Recorded job error: {verified.jobError}</p>:null}
      {verified.notes.map(note=><p key={note}>{note}</p>)}
      <p>Current related state is not a historical financial snapshot. Each read is consistent; separate requests are not frozen together.</p>
      {(['outcomes','references','settlements'] as const).map(kind=><RecordedJobEvidence key={kind} id={id} kind={kind} refresh={refresh}/>)}
    </>:null}
  </section>;
}

function RecordedJobEvidence({id,kind,refresh}:{id:string;kind:ScheduledJobEvidenceKind;refresh:number}) {
  const title={outcomes:'Vendor outcomes',references:'Created metadata references',settlements:'Related Settlements'}[kind];
  const [cursors,setCursors]=useState<Array<string|undefined>>([undefined]),[index,setIndex]=useState(0);
  const resource=useJobInspectionRead(JSON.stringify([id,kind,refresh,cursors[index]]),signal=>getScheduledJobEvidence(id,kind,{cursor:cursors[index],signal}));
  const page=resource.data?.jobRunId===id&&resource.data.kind===kind?resource.data:null;
  const reset=()=>{setCursors([undefined]);setIndex(0);resource.retry();};
  return <section aria-label={title} className="scheduled-advanced-section">
    <h4>{title}</h4>
    {kind==='references'?<p>Persisted provenance references, not financial claims or processing tasks.</p>:null}
    {resource.loading?<p role="status">Loading {title.toLowerCase()}…</p>:resource.error||resource.data&&!page?
      <SectionErrorRetry title={`${title} unavailable`} description={resource.error??'Recorded evidence identity mismatch.'} onRetry={reset}/>:page?<>
      {!page.coverage.available?<p>Some historical metadata is missing or invalid — complete coverage UNKNOWN; verified remaining entries are listed.</p>:null}
      {!page.records.length?page.coverage.available?<p>No recorded entries in this registry.</p>:null:<ul className="scheduled-notes">{page.records.map(row=><li key={row.position}>
        <strong>Vendor {row.vendorId}</strong>{' '}
        {'reason'in row?<span>{row.state}: {row.reason}</span>:<>
          <span>{row.settlementApprovalId}</span>{' '}
          {'evidence'in row?<span>Metadata evidence: {row.evidence}</span>:<span>Current status: {safeStatusLabel(row.status)} · {row.lineCount} source lines · {row.jobProvenance}{!row.cycleAligned?' · Different recorded cycle':''}</span>}{' '}
          <Link to={getOpenSettlementHref(row.settlementApprovalId)}>Open Settlement</Link>
          <p>Complete authorized detail uses the existing Settlement workspace. Switch Vendor manually where required; this link does not switch Vendor.</p>
        </>}
      </li>)}</ul>}
      <JobInspectionPager title={title} page={page} index={index} onPrevious={()=>setIndex(n=>Math.max(0,n-1))}
        onNext={()=>{const cursor=page.coverage.nextCursor;if(cursor){setCursors(old=>[...old.slice(0,index+1),cursor]);setIndex(n=>n+1);}}}/>
      <p>Response captured {formatDateTime(page.asOf)}. Recorded counters and current registry counts have different meanings.</p>
    </>:null}
  </section>;
}
