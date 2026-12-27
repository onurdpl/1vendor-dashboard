import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionFeedback } from '../components/ActionFeedback';
import {
  DiagnosticsActionPanel,
  DiagnosticsEmptyState,
  DiagnosticsTechnicalDetails,
} from '../components/diagnostics/DiagnosticsPresentation';
import { OrderStateInspector } from '../components/diagnostics/OrderStateInspector';
import {
  EmptyStatePanel,
  FilterBar,
  KPIStatCard,
  MetadataGroup,
  MetadataRow,
  OperationalActionGroup,
  OperationalSection,
  OperationalTable,
  OperationalTableRow,
  OperationalToolbar,
  SearchInput,
  SectionErrorRetry,
  SectionSkeleton,
  SeverityBadge,
  SideDetailPanel,
  StatusBadge,
  TimelineBlock,
} from '../components/OperationalPrimitives';
import { useMutationAction } from '../hooks/useMutationAction';
import { useQueryResource } from '../hooks/useQueryResource';
import { useAppReadiness } from '../lib/appReadiness';
import { getPageReadinessState } from '../lib/pageReadiness';
import { queryKeys } from '../lib/api/queryKeys';
import { useActionFeedback } from '../lib/ui';
import { runtimeConfig } from '../config/runtime';
import { runtimeServices } from '../services/runtime-services';
import { formatBusinessDateTime as formatDateTime, safeStatusLabel, toTitleCaseLabel } from '../services/real/formatting';

function formatDate(value: string | null | undefined) {
  if (!value) {
    return 'Not synced';
  }

  return formatDateTime(value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }, 'Not synced');
}

function formatDuration(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return 'Not recorded';
  }
  if (value < 1000) {
    return `${value} ms`;
  }
  return `${Math.round(value / 1000)}s`;
}

function getSeverityTone(severity: 'critical' | 'high' | 'warning' | 'attention' | 'normal') {
  if (severity === 'critical' || severity === 'high') {
    return 'danger' as const;
  }
  if (severity === 'warning') {
    return 'warning' as const;
  }
  if (severity === 'attention') {
    return 'attention' as const;
  }
  return 'neutral' as const;
}

function formatReceivedAge(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Age unavailable';
  const minutes = Math.max(0, Math.floor(value / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function processingReviewLocalStateLabel(value: string | null | undefined) {
  if (value === 'LOCAL_ORDER_ABSENT') return 'Local order absent';
  if (value === 'LOCAL_ORDER_EXISTS') return 'Local order present';
  if (value === 'LOCAL_ORDER_EXISTS_WITH_ALLOCATIONS') return 'Local order + allocations';
  if (value === 'LOCAL_ORDER_EXISTS_WITH_FINANCE') return 'Local commerce + finance present';
  return 'Local state unavailable';
}

function normalizedShopifyOrderIdentity(value: string | null | undefined) {
  return value?.trim().replace(/^#/, '') || null;
}

function getStatusTone(status?: string | null) {
  if (!status) {
    return 'neutral' as const;
  }

  const normalized = status.toLowerCase();
  if (normalized === 'failed' || normalized === 'dead_letter_ready' || normalized === 'permanently_failed') {
    return 'danger' as const;
  }
  if (normalized === 'processed' || normalized === 'completed') {
    return 'success' as const;
  }
  if (normalized === 'processing' || normalized === 'retrying' || normalized === 'retry_scheduled') {
    return 'info' as const;
  }
  return 'attention' as const;
}

function getHealthTone(status?: string | null) {
  const normalized = status?.trim().toLowerCase();
  if (normalized === 'healthy' || normalized === 'ok' || normalized === 'completed') {
    return 'success' as const;
  }
  if (normalized === 'failed' || normalized === 'critical') {
    return 'danger' as const;
  }
  if (normalized === 'warning' || normalized === 'degraded' || normalized === 'needs_review') {
    return 'warning' as const;
  }
  if (normalized === 'processing' || normalized === 'scheduled') {
    return 'info' as const;
  }
  return 'neutral' as const;
}

function getRecoveryActionTone(input: {
  status?: string | null;
  replayEligible: boolean;
  recoverEligible: boolean;
}) {
  if (input.recoverEligible || input.replayEligible) {
    return 'attention' as const;
  }
  if (input.status?.toUpperCase() === 'PROCESSED') {
    return 'success' as const;
  }
  if (input.status?.toUpperCase() === 'FAILED') {
    return 'warning' as const;
  }
  return 'neutral' as const;
}

function canRetryOperationalJob(status?: string | null) {
  return ['failed', 'retry_scheduled', 'dead_letter_ready'].includes((status ?? '').toLowerCase());
}

function formatWebhookTopic(topic?: string | null) {
  if (!topic) {
    return 'Unknown topic';
  }

  return topic
    .split('/')
    .map((part) => safeStatusLabel(part, 'Unknown'))
    .join(' / ');
}

function formatRecoverability(input: {
  payloadAvailable: boolean;
  status: string;
  replayEligible: boolean;
  recoverEligible: boolean;
}) {
  if (!input.payloadAvailable) {
    return 'Manual recovery required';
  }
  if (input.recoverEligible) {
    return 'Recovery allowed';
  }
  if (input.replayEligible) {
    return 'Stored replay allowed';
  }
  if (input.status === 'PROCESSING') {
    return 'Monitor processing';
  }
  if (input.status === 'PROCESSED') {
    return 'No recovery action needed';
  }
  return 'Review required';
}

function formatWebhookActionExplanation(input: {
  status: string;
  replayEligible: boolean;
  recoverEligible: boolean;
  replayBlockedReason: string | null;
  recoverBlockedReason: string | null;
}) {
  if (input.recoverEligible) {
    return 'Recovery is available for this failed event.';
  }
  if (input.replayEligible) {
    return 'Stored replay is available for this event.';
  }
  if (input.status === 'PROCESSED') {
    return 'No recovery action needed.';
  }

  const blockers = [
    input.recoverBlockedReason ? `Recovery blocked: ${input.recoverBlockedReason}` : null,
    input.replayBlockedReason ? `Stored replay blocked: ${input.replayBlockedReason}` : null,
  ].filter(Boolean);

  return blockers.length ? blockers.join(' · ') : 'Review current state before taking action.';
}

function getPrimaryEntityLabel(entities: {
  shopifyOrderId: string | null;
  shopifyOrderNumber: string | null;
  shopifyReturnId: string | null;
  shopifyRefundId: string | null;
  shopifyFulfillmentId: string | null;
}) {
  if (entities.shopifyReturnId) {
    return `Return ${entities.shopifyReturnId}`;
  }

  if (entities.shopifyRefundId) {
    return `Refund ${entities.shopifyRefundId}`;
  }

  if (entities.shopifyFulfillmentId) {
    return `Fulfillment ${entities.shopifyFulfillmentId}`;
  }

  if (entities.shopifyOrderNumber) {
    return `Order #${String(entities.shopifyOrderNumber).replace(/^#/, '')}`;
  }

  if (entities.shopifyOrderId) {
    return `Order ${entities.shopifyOrderId}`;
  }

  return 'Not inferable';
}

function ProcessingReviewSignalHistory() {
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<import('../services/real/diagnostics').ProcessingReviewHistoryStatus>('ALL');
  const [inputId, setInputId] = useState('');
  const [signalId, setSignalId] = useState('');
  const query = useQueryResource(['admin', 'diagnostics', 'processing-review-history', status, signalId, offset],
    ({ signal }) => runtimeServices.diagnostics.processingReviewHistory(offset, status, signalId, { signal }), { placeholderData: () => undefined });
  const result = !query.error && query.data?.offset === offset && query.data.status === status && query.data.signalId === (signalId || null) ? query.data : null;
  return <section aria-label="Historical processing-review signals" className="order-state-section-stack">
    <h3>Historical processing-review signals</h3>
    <p>Persisted records, including resolved warnings. This independent read does not evaluate signals or execute repairs. Recorded references do not assign an Order or Vendor; verified Order associations are available in the Inspector's general signal history.</p>
    <label>Recorded processing-review status <select value={status} onChange={event => { setOffset(0); setStatus(event.target.value as typeof status); }}>
      {(['ALL', 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED'] as const).map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    <form onSubmit={event => { event.preventDefault(); setOffset(0); setSignalId(inputId.trim()); }}>
      <label>Exact processing-review signal ID <input value={inputId} onChange={event => setInputId(event.target.value)} /></label>
      <button type="submit">Find recorded signal</button>
    </form>
    {query.error ? <p role="alert">History could not be verified. {query.error} <button type="button" onClick={() => void query.refetch()}>Retry processing-review history</button></p> : !result ? <p>Loading processing-review history…</p> : <>
      <p>Returned {result.records.length} of {result.matchingCount} matching persisted signals. Separate pages are live reads.</p>
      {result.records.length ? result.records.map(row => <article key={row.id} className="order-state-record">
        <code style={{ overflowWrap: 'anywhere' }}>{row.id}</code><p>Recorded status: {row.status}</p>
        <strong>{row.title}</strong><p>{row.description}</p><p>Originally detected: {formatDate(row.triggeredAt)} · Resolved: {formatDate(row.resolvedAt)}</p>
        <DiagnosticsTechnicalDetails label="Recorded processing-review evidence"><MetadataGroup>{Object.entries(row).filter(([key]) => !['id', 'status', 'title', 'description', 'triggeredAt', 'resolvedAt'].includes(key)).map(([key, value]) => <MetadataRow key={key} label={key} value={value == null ? 'Not recorded' : typeof value === 'object' ? JSON.stringify(value) : String(value)} />)}</MetadataGroup></DiagnosticsTechnicalDetails>
      </article>) : <p>No matching persisted processing-review signals.</p>}
    </>}
    <button type="button" disabled={!offset || query.isLoading} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous processing-review history</button>{' '}
    <button type="button" disabled={!result?.hasMore || query.isLoading} onClick={() => setOffset(offset + 50)}>Next processing-review history</button>
  </section>;
}

function ReconciliationEvidenceHistory() {
  const [offset, setOffset] = useState(0);
  const query = useQueryResource(['admin', 'diagnostics', 'reconciliation-history', offset], ({ signal }) => runtimeServices.diagnostics.reconciliationHistory(offset, { signal }), { placeholderData: () => undefined });
  const result = query.error ? null : query.data;
  return <section aria-label="Complete current reconciliation evidence"><h3>Complete current reconciliation evidence</h3><p>Current unresolved records, including scheduled reconciliation jobs and missing-Order signals. This read does not evaluate signals or execute reconciliation. Processing-review results remain in their dedicated section above.</p>
    {query.error ? <p role="alert">Evidence could not be verified. {query.error} <button type="button" onClick={() => void query.refetch()}>Retry reconciliation evidence</button></p> : !result ? <p>Loading evidence…</p> : <><p>Returned {result.items.length} of {result.matchingCount} matching records.</p>{result.items.map(item => <article key={item.id} className="order-state-record"><strong>{item.title}</strong><p>{item.description}</p><code style={{ overflowWrap: 'anywhere' }}>{item.id}</code><p>{item.status} · {item.createdAt}</p>{item.operationalJobId ? <code style={{ overflowWrap: 'anywhere' }}>{item.operationalJobId}</code> : null}</article>)}</>}
    <button type="button" disabled={!offset || query.isLoading} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous reconciliation evidence</button> <button type="button" disabled={!result?.hasMore || query.isLoading} onClick={() => setOffset(offset + 50)}>Next reconciliation evidence</button>
  </section>;
}

export function AdminDiagnosticsPage() {
  const appReadiness = useAppReadiness();
  const { message, tone, showFeedback } = useActionFeedback();
  const [selectedWebhookEventId, setSelectedWebhookEventId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [webhookOffset, setWebhookOffset] = useState(0);
  const [webhookWorkspaceLoaded, setWebhookWorkspaceLoaded] = useState(false);
  const [topicFilter, setTopicFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [payloadFilter, setPayloadFilter] = useState('all');
  const [eligibilityFilter, setEligibilityFilter] = useState('all');
  const [showPayloadPreview, setShowPayloadPreview] = useState(false);
  const [repairCandidateCount, setRepairCandidateCount] = useState(0);
  const [selectedMissingOrderIdentifier, setSelectedMissingOrderIdentifier] = useState<string>();
  const [selectedProcessingReview, setSelectedProcessingReview] = useState<{
    identifier: string;
    identifierKind: 'order_number' | 'shopify_order_id';
    localCommerceClassification: string | null;
  } | null>(null);
  const [pendingWebhookAction, setPendingWebhookAction] = useState<{
    action: 'replay' | 'recover';
    webhookEventId: string;
    topic: string;
  } | null>(null);
  const isRealMode = runtimeConfig.apiMode === 'real';
  const pageReadiness = getPageReadinessState(appReadiness, {
    requiresVendorContext: false,
  });

  const webhooksQuery = useQueryResource([...queryKeys.admin.diagnostics.webhooks(), webhookOffset, searchTerm, topicFilter, statusFilter, payloadFilter, eligibilityFilter], ({ signal }) =>
    runtimeServices.diagnostics.webhooks({ signal, offset: webhookOffset, search: searchTerm, topic: topicFilter, status: statusFilter, payload: payloadFilter, eligibility: eligibilityFilter }),
    { enabled: pageReadiness.ready, placeholderData: () => undefined },
  );
  useEffect(() => { if (!pageReadiness.ready) setWebhookWorkspaceLoaded(false); else if (webhooksQuery.data) setWebhookWorkspaceLoaded(true); }, [pageReadiness.ready, webhooksQuery.data]);
  const reconciliationQuery = useQueryResource(queryKeys.admin.diagnostics.reconciliation(), ({ signal }) =>
    runtimeServices.diagnostics.reconciliation({ signal }),
    { enabled: pageReadiness.ready },
  );
  const syncEventsQuery = useQueryResource(queryKeys.admin.diagnostics.syncEvents(), ({ signal }) =>
    runtimeServices.diagnostics.syncEvents({ signal }),
    { enabled: pageReadiness.ready },
  );
  const canonicalReconciliationQuery = useQueryResource(queryKeys.admin.diagnostics.canonicalReconciliation(), ({ signal }) =>
    runtimeServices.diagnostics.canonicalReconciliationSummary({ signal }),
    { enabled: pageReadiness.ready },
  );
  const observabilityQuery = useQueryResource(queryKeys.admin.observability.summary(), ({ signal }) =>
    runtimeServices.observability.summary({ signal }),
    { enabled: pageReadiness.ready },
  );
  const runtimeHealthQuery = useQueryResource(queryKeys.admin.runtime.health(), ({ signal }) =>
    runtimeServices.runtime.health({ signal }),
    { enabled: pageReadiness.ready && isRealMode },
  );

  const latestWebhookEventId = selectedWebhookEventId ?? webhooksQuery.data?.events[0]?.id ?? null;

  useEffect(() => {
    setShowPayloadPreview(false);
    setPendingWebhookAction(null);
  }, [latestWebhookEventId]);

  const webhookDetailQuery = useQueryResource(
    latestWebhookEventId
      ? queryKeys.admin.diagnostics.webhookDetail(latestWebhookEventId)
      : queryKeys.admin.diagnostics.webhooks(),
    ({ signal }) => {
      if (!latestWebhookEventId) {
        throw new Error('Webhook event not found.');
      }

      return runtimeServices.diagnostics.webhookDetail(latestWebhookEventId, { signal });
    },
    {
      enabled: pageReadiness.ready && Boolean(latestWebhookEventId) && isRealMode,
      placeholderData: () => undefined,
    },
  );

  const invalidateDiagnostics = [
    queryKeys.admin.diagnostics.webhooks(),
    queryKeys.admin.diagnostics.syncEvents(),
    queryKeys.admin.diagnostics.reconciliation(),
    queryKeys.admin.diagnostics.canonicalReconciliation(),
    ...(latestWebhookEventId ? [queryKeys.admin.diagnostics.webhookDetail(latestWebhookEventId)] : []),
  ];

  const replayMutation = useMutationAction(
    async (webhookEventId: string) => runtimeServices.diagnostics.replay(webhookEventId),
    {
      invalidateQueryKeys: invalidateDiagnostics,
      onSuccess: (result) => {
        setPendingWebhookAction(null);
        showFeedback(result.message ?? `Stored webhook replay finished with ${result.processingStatus}.`, 'info');
      },
      onError: (error) => {
        setPendingWebhookAction(null);
        showFeedback(error instanceof Error ? error.message : 'Stored webhook replay request failed.', 'error');
      },
    },
  );

  const recoverMutation = useMutationAction(
    async (webhookEventId: string) => runtimeServices.diagnostics.recover(webhookEventId),
    {
      invalidateQueryKeys: invalidateDiagnostics,
      onSuccess: (result) => {
        setPendingWebhookAction(null);
        showFeedback(result.message ?? `Failed webhook recovery finished with ${result.recoveryStatus}.`, result.recoveryStatus === 'recovered' ? 'success' : 'info');
      },
      onError: (error) => {
        setPendingWebhookAction(null);
        showFeedback(error instanceof Error ? error.message : 'Failed webhook recovery request failed.', 'error');
      },
    },
  );

  const retryOperationalJobMutation = useMutationAction(
    async (operationalJobId: string) => runtimeServices.diagnostics.retryOperationalJob(operationalJobId),
    {
      invalidateQueryKeys: invalidateDiagnostics,
      onSuccess: (result) => {
        showFeedback(result.message ?? `Retry finished with ${result.retryStatus}.`, result.retryStatus === 'retried' ? 'success' : 'info');
      },
      onError: (error) => showFeedback(error instanceof Error ? error.message : 'Operational job retry failed.', 'error'),
    },
  );

  const reconcileAllocationMutation = useMutationAction(
    async (allocationId: string) => runtimeServices.diagnostics.reconcileAllocation(allocationId),
    {
      invalidateQueryKeys: invalidateDiagnostics,
      onSuccess: (result) => {
        showFeedback(
          `Reconciliation ${result.reconciliationStatus}: repaired ${result.repairedFields.length} field(s).`,
          result.reconciliationStatus === 'needs_attention' ? 'info' : 'success',
        );
      },
      onError: (error) => showFeedback(error instanceof Error ? error.message : 'Reconciliation failed.', 'error'),
    },
  );

  const reconcileShopifyOrderMutation = useMutationAction(
    async (shopifyOrderId: string) => runtimeServices.diagnostics.reconcileShopifyOrder(shopifyOrderId),
    {
      invalidateQueryKeys: invalidateDiagnostics,
      onSuccess: (result) => {
        showFeedback(
          `Order reconciliation ${result.reconciliationStatus}: repaired ${result.repairedFields.length} field(s).`,
          result.reconciliationStatus === 'needs_attention' ? 'info' : 'success',
        );
      },
      onError: (error) => showFeedback(error instanceof Error ? error.message : 'Order reconciliation failed.', 'error'),
    },
  );

  const filteredWebhooks = useMemo(() => {
    if (isRealMode && webhooksQuery.data && 'coverage' in webhooksQuery.data) return webhooksQuery.error ? [] : webhooksQuery.data.events;
    const query = searchTerm.trim().toLowerCase();
    return (webhooksQuery.data?.events ?? []).filter((event) => {
      const matchesTopic = topicFilter === 'all' || event.topic === topicFilter;
      const matchesStatus = statusFilter === 'all' || event.status === statusFilter;
      const matchesPayload =
        payloadFilter === 'all' ||
        (payloadFilter === 'available' && event.payloadAvailable) ||
        (payloadFilter === 'missing' && !event.payloadAvailable);
      const matchesEligibility =
        eligibilityFilter === 'all' ||
        (eligibilityFilter === 'replayable' && event.replayEligible) ||
        (eligibilityFilter === 'recoverable' && event.recoverEligible) ||
        (eligibilityFilter === 'blocked' && !event.replayEligible && !event.recoverEligible);
      const searchableText = [
        event.id,
        event.topic,
        event.status,
        event.processingStatus ?? '',
        event.shopDomain,
        event.shopifyWebhookId ?? '',
        event.eventId ?? '',
        event.payloadHash ?? '',
        event.lastErrorSummary ?? '',
        event.recommendedAction,
        event.affectedEntities.shopifyOrderId ?? '',
        event.affectedEntities.shopifyOrderNumber ?? '',
        event.affectedEntities.shopifyReturnId ?? '',
        event.affectedEntities.shopifyRefundId ?? '',
        event.affectedEntities.shopifyFulfillmentId ?? '',
      ]
        .join(' ')
        .toLowerCase();

      return matchesTopic && matchesStatus && matchesPayload && matchesEligibility && (!query || searchableText.includes(query));
    });
  }, [eligibilityFilter, payloadFilter, searchTerm, statusFilter, topicFilter, webhooksQuery.data?.events, webhooksQuery.error, isRealMode]);

  const topicOptions = useMemo(() => {
    return webhooksQuery.data && 'topics' in webhooksQuery.data && webhooksQuery.data.topics ? webhooksQuery.data.topics : Array.from(new Set((webhooksQuery.data?.events ?? []).map((event) => event.topic))).sort();
  }, [webhooksQuery.data?.events]);

  const selectedWebhook = webhookDetailQuery.data?.id === latestWebhookEventId ? webhookDetailQuery.data : null;
  const canonicalRun = canonicalReconciliationQuery.data?.lastRun ?? null;
  const visibleWebhooks = filteredWebhooks;
  const visibleSyncEvents = syncEventsQuery.data?.items ?? [];
  const processingReviewItems = reconciliationQuery.data?.items.filter((item) =>
    item.type === 'processing_review_required' && ['active', 'acknowledged', 'processing'].includes(item.status.toLowerCase())) ?? [];
  const processingReviewOrderIdentities = new Set(processingReviewItems.flatMap((item) => [
    normalizedShopifyOrderIdentity(item.relatedShopifyOrderId),
    normalizedShopifyOrderIdentity(item.relatedShopifyOrderNumber),
  ].filter((value): value is string => Boolean(value))));
  const visibleReconciliationItems = reconciliationQuery.data?.items
    .filter((item) => item.type !== 'shopify_order_missing_local' && item.type !== 'processing_review_required')
    ?? [];
  const missingShopifyOrders = reconciliationQuery.data?.items.filter((item) =>
    item.type === 'shopify_order_missing_local' &&
    ['active', 'acknowledged'].includes(item.status.toLowerCase()) &&
    ![
      normalizedShopifyOrderIdentity(item.relatedShopifyOrderId),
      normalizedShopifyOrderIdentity(item.relatedShopifyOrderNumber),
    ].some((identity) => identity && processingReviewOrderIdentities.has(identity))) ?? [];

  const isLoading = (!webhookWorkspaceLoaded && webhooksQuery.isLoading) || reconciliationQuery.isLoading || syncEventsQuery.isLoading || canonicalReconciliationQuery.isLoading;
  const pageError = (!webhookWorkspaceLoaded ? webhooksQuery.error : null) ?? reconciliationQuery.error ?? syncEventsQuery.error ?? canonicalReconciliationQuery.error;
  const pageDiagnostics = webhooksQuery.diagnostics
    ?? reconciliationQuery.diagnostics
    ?? syncEventsQuery.diagnostics
    ?? canonicalReconciliationQuery.diagnostics
    ?? webhookDetailQuery.diagnostics
    ?? observabilityQuery.diagnostics
    ?? runtimeHealthQuery.diagnostics;

  const combinedCounts = useMemo(() => {
    return {
      stuck: reconciliationQuery.data?.summary.stuckReceived ?? 0,
      processingReviewRequired: reconciliationQuery.data?.summary.processingReviewRequiredCount ?? 0,
      failed: webhooksQuery.data?.summary.failed ?? 0,
      fulfillmentFailures: reconciliationQuery.data?.summary.fulfillmentSyncFailures ?? 0,
      missingPayload: reconciliationQuery.data?.summary.missingPayload ?? 0,
      staleAllocations: reconciliationQuery.data?.summary.staleAllocations ?? 0,
      missingShopifyOrders: reconciliationQuery.data?.summary.missingShopifyOrders ?? 0,
      scheduledReconciliationJobs: reconciliationQuery.data?.summary.scheduledReconciliationJobs ?? 0,
      retryPressure: observabilityQuery.data?.retryPressure.pressureScore ?? 0,
      deadLetterReady: observabilityQuery.data
        ? observabilityQuery.data.retryPressure.deadLetterReady + observabilityQuery.data.retryPressure.permanentlyFailed
        : 0,
      replayable: webhooksQuery.data?.events.filter((event) => event.replayEligible).length ?? 0,
      recoverable: webhooksQuery.data?.events.filter((event) => event.recoverEligible).length ?? 0,
    };
  }, [observabilityQuery.data, reconciliationQuery.data, webhooksQuery.data]);
  const hasActionRequired = Boolean(
    webhooksQuery.data?.summary.needsAttention ||
    combinedCounts.stuck ||
    combinedCounts.processingReviewRequired ||
    combinedCounts.failed ||
    combinedCounts.fulfillmentFailures ||
    combinedCounts.missingPayload ||
    combinedCounts.staleAllocations ||
    combinedCounts.missingShopifyOrders ||
    combinedCounts.retryPressure ||
    repairCandidateCount,
  );
  const activeWebhookFilters = [
    searchTerm.trim() ? ['Search', searchTerm.trim()] : null,
    topicFilter !== 'all' ? ['Topic', formatWebhookTopic(topicFilter)] : null,
    statusFilter !== 'all' ? ['Status', safeStatusLabel(statusFilter)] : null,
    payloadFilter !== 'all' ? ['Stored payload', payloadFilter === 'available' ? 'Stored' : 'Missing'] : null,
    eligibilityFilter !== 'all'
      ? ['Next step', eligibilityFilter === 'replayable'
        ? 'Stored replay allowed'
        : eligibilityFilter === 'recoverable'
          ? 'Recovery allowed'
          : 'Blocked or no recovery needed']
      : null,
  ].filter((filter): filter is [string, string] => Boolean(filter));

  if (!isRealMode) {
    return (
      <section className="op-page diagnostics-control-center">
        <div className="op-page-heading">
          <div>
            <p className="eyebrow">Admin diagnostics</p>
            <h2>Diagnostics are available in real mode</h2>
            <p className="page-description">
              This workspace reads live backend webhook, reconciliation, and sync visibility.
            </p>
          </div>
        </div>
        <EmptyStatePanel
          title="Switch to real API mode"
          description="Inspect operational recovery state after switching modes."
        />
      </section>
    );
  }

  if (pageReadiness.status === 'unauthorized') {
    return (
      <section className="op-page diagnostics-control-center">
        <div className="op-page-heading">
          <div>
            <p className="eyebrow">Admin diagnostics</p>
            <h2>Diagnostics workspace</h2>
            <p className="page-description">Sign in before loading diagnostics.</p>
          </div>
        </div>
        <SectionErrorRetry
          title="Sign in required"
          description="An authenticated admin session is required to load diagnostics."
          onRetry={() => void webhooksQuery.refetch()}
        />
      </section>
    );
  }

  if (isLoading) {
    return (
      <section className="op-page diagnostics-control-center">
        <div className="op-page-heading">
          <div>
            <p className="eyebrow">Admin diagnostics</p>
            <h2>Diagnostics workspace</h2>
            <p className="page-description">Collecting live webhook, reconciliation, and sync recovery signals.</p>
          </div>
        </div>
        <SectionSkeleton title="Loading diagnostics workspace" description="Fetching diagnostics in the background." />
      </section>
    );
  }

  if (pageError || (!webhookWorkspaceLoaded && !webhooksQuery.data) || !reconciliationQuery.data || !syncEventsQuery.data) {
    return (
      <section className="op-page diagnostics-control-center">
        <div className="op-page-heading">
          <div>
            <p className="eyebrow">Admin diagnostics</p>
            <h2>Diagnostics workspace</h2>
            <p className="page-description">Diagnostics workspace could not be loaded.</p>
          </div>
        </div>
        <SectionErrorRetry
          title="Diagnostics unavailable"
          description={pageError ?? 'Diagnostics workspace could not be loaded.'}
        />
        {pageDiagnostics?.endpoint ? (
          <MetadataGroup>
            <MetadataRow label="Endpoint" value={pageDiagnostics.endpoint} />
            <MetadataRow label="HTTP status" value={pageDiagnostics.status ?? 'Unknown'} />
          </MetadataGroup>
        ) : null}
      </section>
    );
  }

  const canRecover = selectedWebhook?.recoverEligible === true;
  const canReplay = selectedWebhook?.replayEligible === true;

  return (
    <section className="op-page diagnostics-control-center">
      <div className="op-page-heading">
        <div>
          <p className="eyebrow">Admin diagnostics</p>
          <h2>Diagnostics workspace</h2>
          <p className="page-description">
            Webhook recovery, order inspection, reconciliation, and deployment checks.
          </p>
        </div>
      </div>

      <OperationalSection
        title="Overview"
      >
      <div className="op-kpi-row diagnostics-summary-strip">
        <KPIStatCard
          label="Operational health"
          value={observabilityQuery.data?.health ?? 'Unknown'}
          detail="Current system health"
          tone={getHealthTone(observabilityQuery.data?.health)}
          metadata={{ scope: 'System diagnostics', timeWindow: 'Current observability summary', generatedAt: 'Current diagnostics load' }}
        />
        <KPIStatCard
          label="Failed / stuck"
          value={`${webhooksQuery.data?.summary.failed ?? 'Unknown'} / ${combinedCounts.stuck}`}
          detail="Failed webhooks / stuck received"
          tone={(webhooksQuery.data?.summary.failed ?? 0) > 0 ? 'danger' : combinedCounts.stuck > 0 ? 'attention' : 'success'}
          metadata={{ scope: 'System diagnostics', timeWindow: 'Current stuck received records', generatedAt: 'Current diagnostics load' }}
        />
        <KPIStatCard
          label="Needs attention"
          value={webhooksQuery.data?.summary.needsAttention ?? 'Unknown'}
          detail="Webhook records needing attention"
          tone={(webhooksQuery.data?.summary.needsAttention ?? 0) > 0 ? 'attention' : 'success'}
          metadata={{ scope: 'System diagnostics', timeWindow: 'Current listed webhook records', generatedAt: 'Current diagnostics load' }}
        />
        <KPIStatCard
          label="Recovery candidates"
          value={combinedCounts.recoverable}
          detail={`${combinedCounts.replayable} stored replay allowed`}
          tone={combinedCounts.recoverable > 0 ? 'attention' : 'success'}
          metadata={{ scope: 'System diagnostics', timeWindow: 'Current listed webhook records', generatedAt: 'Current diagnostics load' }}
        />
        <KPIStatCard
          label="Repair candidates"
          value={repairCandidateCount}
          detail="Missing local order from current inspection"
          tone={repairCandidateCount > 0 ? 'warning' : 'neutral'}
          metadata={{ scope: 'Order State Inspector', timeWindow: 'Current explicit order inspection', generatedAt: 'Current diagnostics load' }}
        />
        <KPIStatCard
          label="Canonical reconciliation"
          value={canonicalRun?.status ?? 'No run yet'}
          detail={
            canonicalRun
              ? `${canonicalRun.repairOpportunities} repair opportunities · ${canonicalRun.errors.length} errors`
              : 'No canonical reconciliation run'
          }
          tone={getHealthTone(canonicalRun?.status)}
          metadata={{
            scope: 'Canonical Shopify reconciliation',
            timeWindow: canonicalRun ? `Lookback ${canonicalRun.lookbackDays}d` : 'No run recorded',
            generatedAt: canonicalRun ? formatDate(canonicalRun.finishedAt ?? canonicalRun.startedAt) : 'Not synced',
          }}
        />
      </div>
      </OperationalSection>

      <OperationalSection
        title="Needs attention"
      >
        {hasActionRequired ? (
          <div className="op-kpi-row diagnostics-action-metrics">
            <KPIStatCard label="Failed webhooks" value={combinedCounts.failed} detail="Current failed records" tone={combinedCounts.failed ? 'danger' : 'success'} />
            <KPIStatCard label="Stuck processing" value={combinedCounts.stuck} detail="Received, not processed" tone={combinedCounts.stuck ? 'attention' : 'success'} />
            <KPIStatCard label="Missing payload" value={combinedCounts.missingPayload} detail="Recovery blocked" tone={combinedCounts.missingPayload ? 'warning' : 'success'} />
            <KPIStatCard label="Stale allocations" value={combinedCounts.staleAllocations} detail="Reconciliation review" tone={combinedCounts.staleAllocations ? 'attention' : 'success'} />
            <KPIStatCard label="Retry pressure" value={combinedCounts.retryPressure} detail={`${combinedCounts.deadLetterReady} dead-letter`} tone={combinedCounts.retryPressure ? 'warning' : 'success'} />
          </div>
        ) : (
          <DiagnosticsEmptyState
            title="No items need attention"
            description="Current diagnostics are clear."
            status="No action required"
            tone="success"
          />
        )}
      </OperationalSection>

      <OperationalSection title="Processing review required">
        <ActionFeedback
          tone="info"
          message="`PROCESSING` does not prove that the original webhook request has ended. Before running Current-State Repair, confirm that the original deployment or request can no longer still be executing. This workflow does not replay, reset, or take ownership of the webhook."
        />
        {processingReviewItems.length === 0 ? (
          <DiagnosticsEmptyState
            title="No processing reviews required"
            description="No orders/create webhook has crossed the diagnostic review threshold."
            status="No action required"
            tone="success"
          />
        ) : (
          <div className="op-event-list reconciliation-event-list">
            {processingReviewItems.map((item) => {
              const identifier = item.relatedShopifyOrderNumber ?? item.relatedShopifyOrderId ?? null;
              return (
                <article key={item.id} className="op-event-row reconciliation-event-row">
                  <SeverityBadge tone={getSeverityTone(item.severity)}>{item.severity}</SeverityBadge>
                  <div>
                    <strong>{item.relatedShopifyOrderNumber ?? item.relatedShopifyOrderId ?? 'Shopify order identity unavailable'}</strong>
                    <p>{item.description}</p>
                    <div className="reconciliation-meta">
                      <span>{item.status.toUpperCase()}</span>
                      <span>Received age {formatReceivedAge(item.receivedAgeMs)}</span>
                      <span>Job {item.latestJobStatus ? item.latestJobStatus.toUpperCase() : 'Not linked'}</span>
                      <span>Lease {item.leaseState ?? 'LEGACY_NO_LEASE'}</span>
                      <span>Attempt {item.executionAttemptCount ?? 0}/{item.executionMaxAttempts ?? 0}</span>
                      <span>{processingReviewLocalStateLabel(item.localCommerceClassification)}</span>
                      <span>{item.allocationCount ?? 0} allocation(s)</span>
                      <span>{item.saleLedgerCount ?? 0} sale ledger(s)</span>
                    </div>
                    <DiagnosticsTechnicalDetails label="Processing review technical evidence">
                      <MetadataGroup>
                        <MetadataRow label="WebhookEvent ID" value={item.webhookEventId ?? item.relatedWebhookEventId ?? 'Not recorded'} />
                        <MetadataRow label="Shopify webhook ID" value={item.shopifyWebhookId ?? 'Not recorded'} />
                        <MetadataRow label="Topic" value="orders/create" />
                        <MetadataRow label="Received" value={formatDate(item.receivedAt)} />
                        <MetadataRow label="Retained payload" value={item.payloadAvailable ? 'Available' : 'Unavailable'} />
                        <MetadataRow label="Latest job ID" value={item.latestJobId ?? 'Not recorded'} />
                        <MetadataRow label="Job started" value={formatDate(item.latestJobStartedAt)} />
                        <MetadataRow label="Job last attempt" value={formatDate(item.latestJobLastAttemptAt)} />
                        <MetadataRow label="Job updated" value={formatDate(item.latestJobUpdatedAt)} />
                        <MetadataRow label="Retry count" value={item.latestJobRetryCount ?? 'Not recorded'} />
                        <MetadataRow label="Processing generation" value={item.processingGeneration ?? 'Not recorded'} />
                        <MetadataRow label="Lease state" value={item.leaseState ?? 'LEGACY_NO_LEASE'} />
                        <MetadataRow label="Lease expires" value={formatDate(item.processingLeaseExpiresAt)} />
                        <MetadataRow label="Executor enabled" value={item.executorEnabled ? 'Yes' : 'No'} />
                        <MetadataRow
                          label="Suppresses missed-order discovery"
                          value={item.currentJobSuppressesMissedOrderDiscovery ? 'Yes' : 'No'}
                        />
                      </MetadataGroup>
                    </DiagnosticsTechnicalDetails>
                  </div>
                  <OperationalActionGroup>
                    <button
                      type="button"
                      className="button button-secondary button-compact"
                      disabled={!identifier}
                      onClick={() => {
                        if (!identifier) return;
                        setSelectedProcessingReview({
                          identifier,
                          identifierKind: item.relatedShopifyOrderNumber ? 'order_number' : 'shopify_order_id',
                          localCommerceClassification: item.localCommerceClassification ?? null,
                        });
                        setSelectedMissingOrderIdentifier(identifier);
                      }}
                    >
                      Inspect
                    </button>
                  </OperationalActionGroup>
                </article>
              );
            })}
          </div>
        )}
      </OperationalSection>

      <OperationalSection title="Missing Shopify orders" description="Current signal summary, up to 100 returned records. Complete current reconciliation evidence below provides access to every matching record.">
        {missingShopifyOrders.length === 0 ? (
          <DiagnosticsEmptyState
            title="No missing Shopify orders detected"
            description="The Shopify-first discovery signal queue is clear."
            status="No action required"
            tone="success"
          />
        ) : (
          <div className="op-event-list reconciliation-event-list">
            {missingShopifyOrders.map((item) => (
              <article key={item.id} className="op-event-row reconciliation-event-row">
                <SeverityBadge tone="danger">critical</SeverityBadge>
                <div>
                  <strong>{item.relatedShopifyOrderNumber ?? 'Shopify order'}</strong>
                  <p>{item.description}</p>
                  <div className="reconciliation-meta">
                    <span>ID {item.relatedShopifyOrderId ?? 'Not recorded'}</span>
                    <span>Created {formatDate(item.shopifyCreatedAt)}</span>
                    <span>Detected {formatDate(item.firstDetectedAt ?? item.createdAt)}</span>
                    <span>{safeStatusLabel(item.status)}</span>
                  </div>
                </div>
                <OperationalActionGroup>
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    onClick={() => {
                      setSelectedProcessingReview(null);
                      setSelectedMissingOrderIdentifier(item.relatedShopifyOrderNumber ?? item.relatedShopifyOrderId ?? undefined);
                    }}
                  >
                    Inspect
                  </button>
                </OperationalActionGroup>
              </article>
            ))}
          </div>
        )}
      </OperationalSection>

      <OrderStateInspector
        initialOrderIdentifier={selectedMissingOrderIdentifier}
        processingReviewContext={selectedProcessingReview}
        onRepairCandidateChange={(isCandidate) => setRepairCandidateCount(isCandidate ? 1 : 0)}
      />

      <OperationalSection
        title="Webhooks"
      >
      <div className="op-control-layout diagnostics-layout-redesign">
        <div className="op-main-column">
          <OperationalToolbar>
            <SearchInput
              placeholder="Search topic, payload hash, entity, error..."
              value={searchTerm}
              onChange={(event) => { setWebhookOffset(0); setSearchTerm(event.target.value); }}
            />
            <FilterBar>
              <select value={topicFilter} onChange={(event) => { setWebhookOffset(0); setTopicFilter(event.target.value); }}>
                <option value="all">All topics</option>
                {topicOptions.map((topic) => (
                  <option key={topic} value={topic}>
                    {formatWebhookTopic(topic)}
                  </option>
                ))}
              </select>
              <select value={statusFilter} onChange={(event) => { setWebhookOffset(0); setStatusFilter(event.target.value); }}>
                <option value="all">All statuses</option>
                <option value="RECEIVED">Received</option>
                <option value="PROCESSING">Processing</option>
                <option value="PROCESSED">Processed</option>
                <option value="FAILED">Failed</option>
              </select>
              <select value={payloadFilter} onChange={(event) => { setWebhookOffset(0); setPayloadFilter(event.target.value); }}>
                <option value="all">All payloads</option>
                <option value="available">Stored payload available</option>
                <option value="missing">Payload missing</option>
              </select>
              <select value={eligibilityFilter} onChange={(event) => { setWebhookOffset(0); setEligibilityFilter(event.target.value); }}>
                <option value="all">All action states</option>
                <option value="replayable">Stored replay allowed</option>
                <option value="recoverable">Recovery allowed</option>
                <option value="blocked">Blocked or no recovery needed</option>
              </select>
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={() => {
                  setWebhookOffset(0);
                  setSearchTerm('');
                  setTopicFilter('all');
                  setStatusFilter('all');
                  setPayloadFilter('all');
                  setEligibilityFilter('all');
                }}
              >
                Reset
              </button>
            </FilterBar>
          </OperationalToolbar>

          <div className="diagnostics-filter-summary" aria-label="Webhook history navigation">
            <button type="button" className="button button-secondary" disabled={!webhookOffset || webhooksQuery.isLoading} onClick={() => setWebhookOffset(Math.max(0, webhookOffset - 100))}>Previous webhook page</button>
            <span>Returned {visibleWebhooks.length}; matching {webhooksQuery.data && 'coverage' in webhooksQuery.data ? webhooksQuery.data.coverage?.matchingCount ?? 'unavailable' : 'unavailable'}</span>
            <button type="button" className="button button-secondary" disabled={webhooksQuery.isLoading || !webhooksQuery.data || !('coverage' in webhooksQuery.data) || !webhooksQuery.data.coverage?.hasMore} onClick={() => setWebhookOffset(webhookOffset + 100)}>Next webhook page</button>
          </div>
          <div className="diagnostics-filter-summary" aria-label="Webhook result summary">
            <strong>
              {visibleWebhooks.length < filteredWebhooks.length
                ? `Showing ${visibleWebhooks.length} of ${filteredWebhooks.length} matching webhook events`
                : `Showing ${filteredWebhooks.length} ${filteredWebhooks.length === 1 ? 'webhook event' : 'webhook events'}`}
            </strong>
            {activeWebhookFilters.length ? (
              <>
                <span className="diagnostics-filter-summary-label">Active filters</span>
                {activeWebhookFilters.map(([label, value]) => (
                  <span key={label}>{label}: {value}</span>
                ))}
              </>
            ) : (
              <span>No active filters</span>
            )}
          </div>

          {webhooksQuery.error ? <p role="alert">Webhook history could not be verified. {webhooksQuery.error} <button type="button" onClick={() => void webhooksQuery.refetch()}>Retry webhook history</button></p> : webhooksQuery.isLoading ? <p>Loading webhook history…</p> : visibleWebhooks.length === 0 ? (
            <DiagnosticsEmptyState
              title="No webhook events recorded"
              description="No stored webhook events match the current filters."
              status="No matching events"
              tone="info"
            />
          ) : (
            <OperationalTable
              columns={['Status', 'Topic', 'Stored payload', 'Next step', 'Affected entity', 'Received', 'Actions']}
              className="diagnostics-op-table diagnostics-op-table-v2"
            >
              {visibleWebhooks.map((event) => (
                <OperationalTableRow
                  key={event.id}
                  selected={latestWebhookEventId === event.id}
                  onSelect={() => {
                    setPendingWebhookAction(null);
                    setSelectedWebhookEventId(event.id);
                  }}
                >
                  <StatusBadge tone={getStatusTone(event.status)}>{event.status}</StatusBadge>
                  <span>
                    <strong>{formatWebhookTopic(event.topic)}</strong>
                    <small>{event.shopDomain}</small>
                  </span>
                  <StatusBadge tone={event.payloadAvailable ? 'success' : 'warning'}>
                    {event.payloadAvailable ? 'Payload stored' : 'Payload missing'}
                  </StatusBadge>
                  <span>
                    <strong>{event.recoverEligible ? 'Recovery allowed' : event.replayEligible ? 'Stored replay allowed' : 'No recovery needed'}</strong>
                    <small>{event.recoverBlockedReason ?? event.replayBlockedReason ?? event.lastErrorSummary ?? event.recommendedAction}</small>
                  </span>
                  <span>{getPrimaryEntityLabel(event.affectedEntities)}</span>
                  <span>{formatDate(event.receivedAt)}</span>
                  <OperationalActionGroup>
                    <button
                      type="button"
                      className="button button-secondary button-compact"
                      onClick={(clickEvent) => {
                        clickEvent.stopPropagation();
                        setPendingWebhookAction(null);
                        setSelectedWebhookEventId(event.id);
                      }}
                    >
                      View
                    </button>
                    <button
                      type="button"
                      className="button button-secondary button-compact"
                      disabled={!event.replayEligible || replayMutation.isPending}
                      onClick={(clickEvent) => {
                        clickEvent.stopPropagation();
                        setPendingWebhookAction({ action: 'replay', webhookEventId: event.id, topic: event.topic });
                      }}
                    >
                      Replay Stored Webhook
                    </button>
                    <button
                      type="button"
                      className={`button button-compact ${event.recoverEligible ? 'button-primary' : 'button-secondary diagnostics-action-unavailable'}`}
                      disabled={!event.recoverEligible || recoverMutation.isPending}
                      onClick={(clickEvent) => {
                        clickEvent.stopPropagation();
                        setPendingWebhookAction({ action: 'recover', webhookEventId: event.id, topic: event.topic });
                      }}
                    >
                      Recover Failed Webhook
                    </button>
                  </OperationalActionGroup>
                </OperationalTableRow>
              ))}
            </OperationalTable>
          )}

        </div>

        <SideDetailPanel
          eyebrow="Webhook detail"
          title={selectedWebhook ? formatWebhookTopic(selectedWebhook.topic) : latestWebhookEventId ? 'Selected webhook' : 'No event selected'}
          action={
            selectedWebhook?.relatedShopifyOrderId ? (
              <Link className="button button-secondary button-compact" to={`/admin/orders/${selectedWebhook.relatedShopifyOrderId}`}>
                Shopify order
              </Link>
            ) : null
          }
        >
          {webhookDetailQuery.error ? (
            <SectionErrorRetry
              title="Webhook detail unavailable"
              description={webhookDetailQuery.error}
              onRetry={() => void webhookDetailQuery.refetch()}
            />
          ) : selectedWebhook ? (
            <>
              <MetadataGroup title="Webhook state">
                <MetadataRow
                  label="Status"
                  value={<StatusBadge tone={getStatusTone(selectedWebhook.status)}>{selectedWebhook.status}</StatusBadge>}
                />
                <MetadataRow
                  label="Stored payload"
                  value={<StatusBadge tone={selectedWebhook.payloadAvailable ? 'success' : 'warning'}>{selectedWebhook.payloadAvailable ? 'Stored' : 'Missing'}</StatusBadge>}
                />
                <MetadataRow label="Processing state" value={selectedWebhook.processingStatus ?? selectedWebhook.status} />
                <MetadataRow label="Latest safe error" value={selectedWebhook.lastErrorSummary ?? selectedWebhook.errorMessage ?? 'No error recorded'} />
              </MetadataGroup>
              <DiagnosticsActionPanel
                recommendation={selectedWebhook.recommendedAction}
                stateLabel={formatRecoverability({
                  payloadAvailable: selectedWebhook.payloadAvailable,
                  status: selectedWebhook.status,
                  replayEligible: selectedWebhook.replayEligible,
                  recoverEligible: selectedWebhook.recoverEligible,
                })}
                tone={getRecoveryActionTone({
                  status: selectedWebhook.status,
                  replayEligible: selectedWebhook.replayEligible,
                  recoverEligible: selectedWebhook.recoverEligible,
                })}
              >
                <OperationalActionGroup>
                  <button
                    type="button"
                    className={`button button-compact ${canRecover ? 'button-primary' : 'button-secondary diagnostics-action-unavailable'}`}
                    disabled={!canRecover || recoverMutation.isPending}
                    onClick={() => setPendingWebhookAction({ action: 'recover', webhookEventId: selectedWebhook.id, topic: selectedWebhook.topic })}
                  >
                    {recoverMutation.isPending ? 'Recovering...' : 'Recover Failed Webhook'}
                  </button>
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    disabled={!canReplay || replayMutation.isPending}
                    onClick={() => setPendingWebhookAction({ action: 'replay', webhookEventId: selectedWebhook.id, topic: selectedWebhook.topic })}
                  >
                    {replayMutation.isPending ? 'Replaying...' : 'Replay Stored Webhook'}
                  </button>
                </OperationalActionGroup>
                <p className="queue-muted-action diagnostics-inline-note">
                  {formatWebhookActionExplanation(selectedWebhook)}
                </p>
              </DiagnosticsActionPanel>
              <MetadataGroup title="Affected entities">
                <MetadataRow
                  label="Shopify order"
                  value={
                    selectedWebhook.affectedEntities?.shopifyOrderNumber ??
                    selectedWebhook.affectedEntities?.shopifyOrderId ??
                    selectedWebhook.relatedShopifyOrderId ??
                    'Not synced'
                  }
                />
                <MetadataRow label="Shopify return" value={selectedWebhook.affectedEntities?.shopifyReturnId ?? 'Not synced'} />
                <MetadataRow label="Shopify refund" value={selectedWebhook.affectedEntities?.shopifyRefundId ?? 'Not synced'} />
                <MetadataRow label="Shopify fulfillment" value={selectedWebhook.affectedEntities?.shopifyFulfillmentId ?? 'Not synced'} />
                <MetadataRow label="Received At" value={formatDate(selectedWebhook.receivedAt)} />
                <MetadataRow label="Processed At" value={formatDate(selectedWebhook.processedAt)} />
              </MetadataGroup>
              <div className="op-panel-section diagnostics-job-section">
                <h4>Linked processing jobs</h4>
                {(selectedWebhook.relatedJobs ?? []).length > 0 ? (
                  (selectedWebhook.relatedJobs ?? []).map((job) => (
                    <div key={job.id} className="diagnostics-job-row">
                      <div className="diagnostics-job-summary">
                        <strong>{toTitleCaseLabel(job.jobType)}</strong>
                        <small>Attempts {job.retryCount}/{job.maxRetries}</small>
                        <small>Received {formatDate(job.startedAt ?? job.createdAt)} · Processed {formatDate(job.completedAt)}</small>
                        <small>Affected entity: {job.sourceShopifyOrderId ?? job.vendorAllocationId ?? job.refundRecordId ?? job.returnRecordId ?? 'Not recorded'}</small>
                        <small>Error state: {job.errorSummary ?? 'No error recorded'}</small>
                      </div>
                      <div className="diagnostics-job-actions">
                        <StatusBadge tone={getStatusTone(job.status)}>{toTitleCaseLabel(job.status)}</StatusBadge>
                        {canRetryOperationalJob(job.status) ? (
                          <button
                            type="button"
                            className="button button-secondary button-compact"
                            disabled={retryOperationalJobMutation.isPending}
                            onClick={() => retryOperationalJobMutation.mutate(job.id)}
                          >
                            Retry
                          </button>
                        ) : null}
                      </div>
                      <DiagnosticsTechnicalDetails label="Job timeline and technical details">
                        <MetadataGroup>
                          <MetadataRow label="Operational job ID" value={<code className="diagnostics-id-block">{job.id}</code>} />
                          <MetadataRow label="Scheduled" value={formatDate(job.scheduledAt)} />
                          <MetadataRow label="Next retry" value={formatDate(job.nextRetryAt)} />
                          <MetadataRow label="Last attempt" value={formatDate(job.lastAttemptAt)} />
                          <MetadataRow label="Failed" value={formatDate(job.failedAt)} />
                          <MetadataRow label="Failure category" value={job.failureCategory ? toTitleCaseLabel(job.failureCategory) : 'Not recorded'} />
                          <MetadataRow label="Escalation" value={job.escalationReason ?? 'Not recorded'} />
                        </MetadataGroup>
                      </DiagnosticsTechnicalDetails>
                    </div>
                  ))
                ) : (
                  <DiagnosticsEmptyState
                    title="No linked processing jobs"
                    description="This webhook has no linked job."
                    status="No linked job"
                    tone="info"
                  />
                )}
              </div>
              <div className="op-panel-section">
                <h4>Timeline</h4>
                <TimelineBlock
                  items={[
                    { label: 'Received', at: formatDate(selectedWebhook.receivedAt) },
                    { label: 'Processing', detail: selectedWebhook.status === 'RECEIVED' ? 'Not started or stuck before processing.' : 'Processing boundary reached.' },
                    { label: selectedWebhook.status, at: formatDate(selectedWebhook.processedAt) },
                    { label: selectedWebhook.lastErrorSummary ? 'Error recorded' : 'No error recorded', detail: selectedWebhook.lastErrorSummary ?? 'Clear' },
                  ]}
                />
              </div>
              <DiagnosticsTechnicalDetails label="Technical webhook identifiers">
                <MetadataGroup title="Event identity">
                  <MetadataRow label="Topic" value={formatWebhookTopic(selectedWebhook.topic)} />
                  <MetadataRow label="Webhook event ID" value={<code className="diagnostics-id-block">{selectedWebhook.id}</code>} />
                  <MetadataRow label="Shopify webhook ID" value={<code className="diagnostics-id-block">{selectedWebhook.shopifyWebhookId ?? 'Not provided'}</code>} />
                  <MetadataRow label="Event ID" value={<code className="diagnostics-id-block">{selectedWebhook.eventId ?? 'Not provided'}</code>} />
                  <MetadataRow label="Shop domain" value={selectedWebhook.shopDomain} />
                  <MetadataRow label="Payload hash" value={<code className="diagnostics-id-block">{selectedWebhook.payloadHash ?? 'Not synced'}</code>} />
                  <MetadataRow label="Idempotency key" value={<code className="diagnostics-id-block">{selectedWebhook.idempotencyKey ?? 'Not synced'}</code>} />
                </MetadataGroup>
              </DiagnosticsTechnicalDetails>
              <DiagnosticsTechnicalDetails label="Stored payload">
                <div className="diagnostics-compact-section-heading">
                  {selectedWebhook.payloadPreview ? (
                    <button
                      type="button"
                      className="button button-secondary button-compact"
                      onClick={() => setShowPayloadPreview((current) => !current)}
                    >
                      {showPayloadPreview ? 'Hide payload preview' : 'Show payload preview'}
                    </button>
                    ) : null}
                </div>
                {selectedWebhook.payloadPreview && showPayloadPreview ? (
                  <pre className="diagnostics-payload-preview" aria-label="Payload preview">
                    {selectedWebhook.payloadPreview}
                    {selectedWebhook.payloadPreviewTruncated ? '\n...' : ''}
                  </pre>
                ) : selectedWebhook.payloadPreview ? (
                  <p className="page-description diagnostics-inline-note">Preview collapsed.</p>
                ) : (
                  <p className="page-description diagnostics-inline-note">No stored payload preview.</p>
                )}
              </DiagnosticsTechnicalDetails>
            </>
          ) : (
            <DiagnosticsEmptyState title="Select a webhook event" description="Choose an event to inspect its state and available action." status="Select an event" tone="info" />
          )}
        </SideDetailPanel>
      </div>
      </OperationalSection>

      <OperationalSection
        title="Reconciliation and sync evidence"
      >
        <ProcessingReviewSignalHistory />
        <ReconciliationEvidenceHistory />
        <div className="op-secondary-grid diagnostics-evidence-grid">
          <OperationalSection
            title="Reconciliation queue"
            description="Current summary, including up to 25 scheduled jobs. Use complete current reconciliation evidence above for all matching records."
          >
            {visibleReconciliationItems.length === 0 ? (
              <DiagnosticsEmptyState
                title="No active reconciliation work"
                description="The reconciliation queue is clear."
                status="No action required"
                tone="success"
              />
            ) : (
              <div className="op-event-list reconciliation-event-list">
                {visibleReconciliationItems.map((item) => (
                  <article key={item.id} className="op-event-row reconciliation-event-row">
                    <SeverityBadge tone={getSeverityTone(item.severity)}>{item.severity}</SeverityBadge>
                    <div>
                      <strong>{item.title}</strong>
                      <p>{item.description}</p>
                      <small>Recommended action: {item.suggestedAction}</small>
                      <div className="reconciliation-meta">
                        <span>{toTitleCaseLabel(item.type)}</span>
                        <span>{item.status === 'processed' ? 'No-op / processed' : item.status}</span>
                        {item.reconciliationReason ? <span>{toTitleCaseLabel(item.reconciliationReason)}</span> : null}
                        {item.nextAttemptAt ? <span>Next {formatDate(item.nextAttemptAt)}</span> : null}
                      </div>
                      <DiagnosticsTechnicalDetails>
                        <MetadataGroup>
                          <MetadataRow label="Queue item ID" value={<code className="diagnostics-id-block">{item.id}</code>} />
                          <MetadataRow label="Operational job ID" value={<code className="diagnostics-id-block">{item.operationalJobId ?? 'Not provided'}</code>} />
                          <MetadataRow label="Allocation ID" value={<code className="diagnostics-id-block">{item.relatedAllocationId ?? 'Not provided'}</code>} />
                          <MetadataRow label="Shopify order ID" value={<code className="diagnostics-id-block">{item.relatedShopifyOrderId ?? 'Not provided'}</code>} />
                        </MetadataGroup>
                      </DiagnosticsTechnicalDetails>
                    </div>
                    <OperationalActionGroup>
                      <StatusBadge tone={item.payloadAvailable === false ? 'warning' : 'neutral'}>
                        {item.payloadAvailable === null ? 'No payload needed' : item.payloadAvailable ? 'Payload stored' : 'Payload missing'}
                      </StatusBadge>
                      {item.relatedAllocationId ? (
                        <button
                          type="button"
                          className="button button-secondary button-compact"
                          disabled={reconcileAllocationMutation.isPending}
                          onClick={() => reconcileAllocationMutation.mutate(item.relatedAllocationId as string)}
                        >
                          Reconcile allocation
                        </button>
                      ) : null}
                      {!item.relatedAllocationId && item.relatedShopifyOrderId ? (
                        <button
                          type="button"
                          className="button button-secondary button-compact"
                          disabled={reconcileShopifyOrderMutation.isPending}
                          onClick={() => reconcileShopifyOrderMutation.mutate(item.relatedShopifyOrderId as string)}
                        >
                          Reconcile order
                        </button>
                      ) : null}
                      {!item.relatedAllocationId && !item.relatedShopifyOrderId ? (
                        <span className="queue-muted-action">No reconcile action available</span>
                      ) : null}
                    </OperationalActionGroup>
                  </article>
                ))}
              </div>
            )}
          </OperationalSection>

          <OperationalSection
            title="Sync event stream"
            description="All returned current failures; these records are not an immutable synchronization-attempt history."
          >
            {visibleSyncEvents.length === 0 ? (
              <DiagnosticsEmptyState
                title="No sync failures recorded"
                description="Current sync events are clear."
                status="No action required"
                tone="success"
              />
            ) : (
              <div className="op-event-list">
                {visibleSyncEvents.map((item) => (
                  <article key={item.id} className="op-event-row">
                    <StatusBadge tone={getSeverityTone(item.severity)}>{item.severity}</StatusBadge>
                    <div>
                      <strong>{item.title}</strong>
                      <p>{item.description}</p>
                      <small>{item.type}</small>
                    </div>
                    <span>{formatDate(item.createdAt)}</span>
                  </article>
                ))}
              </div>
            )}
          </OperationalSection>
        </div>

        <OperationalSection
          title="Canonical reconciliation"
        >
          {canonicalRun ? (
            <div className="deployment-runtime-grid">
              <MetadataGroup title="Last run">
                <MetadataRow label="Mode" value={canonicalRun.mode === 'dry-run' ? 'Dry-run' : 'Repair'} />
                <MetadataRow label="Status" value={<StatusBadge tone={getHealthTone(canonicalRun.status)}>{canonicalRun.status}</StatusBadge>} />
                <MetadataRow label="Started" value={formatDate(canonicalRun.startedAt)} />
                <MetadataRow label="Finished" value={formatDate(canonicalRun.finishedAt)} />
                <MetadataRow label="Duration" value={formatDuration(canonicalRun.durationMs)} />
              </MetadataGroup>
              <MetadataGroup title="Dry-run summary">
                <MetadataRow label="Orders scanned" value={canonicalRun.ordersScanned} />
                <MetadataRow label="Repair opportunities" value={canonicalRun.repairOpportunities} />
                <MetadataRow label="Would create signals" value={canonicalRun.wouldCreateSignals} />
                <MetadataRow label="Would repair ledgers" value={canonicalRun.wouldRepairLedgers} />
                <MetadataRow label="Errors" value={canonicalRun.errors.length} />
              </MetadataGroup>
              <MetadataGroup title="Report scope">
                <MetadataRow label="Orders" value={canonicalRun.wouldRepairOrders} />
                <MetadataRow label="Fulfillment" value={canonicalRun.wouldRepairFulfillment} />
                <MetadataRow label="Refunds" value={canonicalRun.wouldRepairRefunds} />
                <MetadataRow label="Returns" value={canonicalRun.wouldRepairReturns} />
                <MetadataRow label="Cancellations" value={canonicalRun.wouldRepairCancellations} />
                <p className="page-description diagnostics-inline-note">
                  Dry-run reports are audit-only and do not mutate orders, refunds, returns, ledgers, payouts, settlements, or operational signals.
                </p>
              </MetadataGroup>
            </div>
          ) : (
            <DiagnosticsEmptyState
              title="No canonical reconciliation run yet"
              description="No scheduler or manual run has been recorded."
              status="No run yet"
              tone="neutral"
            />
          )}
        </OperationalSection>
      </OperationalSection>

      <OperationalSection
        title="Deployment/runtime verification"
      >
        <div className="op-kpi-row diagnostics-runtime-status-grid">
          <KPIStatCard
            label="Frontend"
            value={runtimeConfig.startupIssues.length ? 'Needs review' : 'Frontend configured'}
            detail={`${runtimeConfig.appEnvironment} · ${runtimeConfig.appVersion}`}
            tone={runtimeConfig.startupIssues.length ? 'warning' : 'success'}
          />
          <KPIStatCard
            label="Backend"
            value={runtimeHealthQuery.data?.status ?? (runtimeHealthQuery.isError ? 'Unavailable' : 'Checking')}
            detail={runtimeHealthQuery.data?.environment ?? 'Environment unknown'}
            tone={getHealthTone(runtimeHealthQuery.data?.status ?? (runtimeHealthQuery.isError ? 'Unavailable' : 'Unknown'))}
          />
          <KPIStatCard
            label="Database"
            value={runtimeHealthQuery.data?.dbReachable ? 'Reachable' : 'Not confirmed'}
            detail={`Migration table: ${runtimeHealthQuery.data?.migrationsReachable ? 'Reachable' : 'Not confirmed'}`}
            tone={runtimeHealthQuery.data?.dbReachable && runtimeHealthQuery.data?.migrationsReachable ? 'success' : 'neutral'}
          />
        </div>
        <div className="deployment-check-links diagnostics-deployment-links">
          <Link to="/orders" className="button button-secondary button-compact">Orders</Link>
          <Link to="/returns" className="button button-secondary button-compact">Returns</Link>
          <Link to="/finance" className="button button-secondary button-compact">Finance</Link>
          <Link to="/support" className="button button-secondary button-compact">Support</Link>
          <Link to="/admin/operations" className="button button-secondary button-compact">Operations</Link>
        </div>
        <p className="page-description diagnostics-inline-note">
          Open workspaces after deploy when runtime status changes.
        </p>
      </OperationalSection>

      <OperationalSection
        title="Deployment details"
      >
        <DiagnosticsTechnicalDetails label="Runtime identifiers">
          <div className="deployment-runtime-grid">
            <MetadataGroup title="Frontend build">
              <MetadataRow label="Mode" value={runtimeConfig.apiMode} />
              <MetadataRow label="Environment" value={runtimeConfig.appEnvironment} />
              <MetadataRow label="Version" value={runtimeConfig.appVersion} />
              <MetadataRow label="Git commit" value={<code className="diagnostics-id-block">{runtimeConfig.gitCommit ?? 'Not provided'}</code>} />
              <MetadataRow label="Build timestamp" value={runtimeConfig.buildTimestamp ?? 'Not provided'} />
              <MetadataRow label="API origin" value={<code className="diagnostics-id-block">{runtimeConfig.apiBaseOrigin}</code>} />
              <MetadataRow label="Startup checks" value={runtimeConfig.startupIssues.length ? runtimeConfig.startupIssues.join(' ') : 'Clear'} />
            </MetadataGroup>
            <MetadataGroup title="Backend health">
              <MetadataRow label="Status" value={runtimeHealthQuery.data?.status ?? (runtimeHealthQuery.isError ? 'Unavailable' : 'Checking')} />
              <MetadataRow label="Environment" value={runtimeHealthQuery.data?.environment ?? 'Unknown'} />
              <MetadataRow label="Version" value={runtimeHealthQuery.data?.version ?? 'Unknown'} />
              <MetadataRow label="Git commit" value={<code className="diagnostics-id-block">{runtimeHealthQuery.data?.gitCommit ?? 'Not provided'}</code>} />
              <MetadataRow label="Database" value={runtimeHealthQuery.data?.dbReachable ? 'Reachable' : 'Not confirmed'} />
              <MetadataRow label="Migration table" value={runtimeHealthQuery.data?.migrationsReachable ? 'Reachable' : 'Not confirmed'} />
              <MetadataRow label="Checked at" value={runtimeHealthQuery.data ? formatDate(runtimeHealthQuery.data.timestamp) : 'Not checked'} />
            </MetadataGroup>
          </div>
        </DiagnosticsTechnicalDetails>
      </OperationalSection>

      {pendingWebhookAction ? (
        <div className="support-modal-backdrop" role="presentation">
          <section className="support-modal" role="dialog" aria-modal="true" aria-labelledby="webhook-recovery-confirmation-title">
            <div className="support-modal-header">
              <div>
                <p className="eyebrow">Stored webhook action</p>
                <h3 id="webhook-recovery-confirmation-title">
                  {pendingWebhookAction.action === 'replay' ? 'Replay Stored Webhook?' : 'Recover Failed Webhook?'}
                </h3>
              </div>
              <button
                type="button"
                className="support-modal-close"
                aria-label="Close webhook action confirmation"
                onClick={() => setPendingWebhookAction(null)}
              >
                X
              </button>
            </div>
            {pendingWebhookAction.action === 'replay' ? (
              <>
                <p>Historical payload will be replayed.</p>
                <p>{pendingWebhookAction.topic === 'refunds/create'
                  ? 'Current Shopify monetary evidence will be verified before any refund finance mutation.'
                  : 'This does NOT use current Shopify state.'}</p>
              </>
            ) : (
              <>
                <p>Stored webhook processing will resume.</p>
                <p>{pendingWebhookAction.topic === 'refunds/create'
                  ? 'The stored payload will be reprocessed only after current Shopify monetary evidence is verified.'
                  : 'This reprocesses the stored webhook payload. It does NOT fetch current Shopify state.'}</p>
              </>
            )}
            <div className="support-modal-actions">
              <button type="button" className="button button-secondary" onClick={() => setPendingWebhookAction(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                disabled={replayMutation.isPending || recoverMutation.isPending}
                onClick={() => {
                  if (pendingWebhookAction.action === 'replay') {
                    replayMutation.mutate(pendingWebhookAction.webhookEventId);
                  } else {
                    recoverMutation.mutate(pendingWebhookAction.webhookEventId);
                  }
                }}
              >
                {pendingWebhookAction.action === 'replay' ? 'Replay Stored Webhook' : 'Recover Failed Webhook'}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {message ? <ActionFeedback tone={tone} message={message} /> : null}
    </section>
  );
}
