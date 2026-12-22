import {
  OperationalJobStatus,
  OperationalJobType,
  OperationalSignalSeverity,
  OperationalSignalSourceArea,
  OperationalSignalStatus,
  Prisma,
  type OperationalJob,
  type WebhookEvent,
} from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { AppEnv } from '../../config/env.js';
import { buildFinanceAuditRuntimeMetadata } from '../../config/database-source-diagnostics.js';
import { logDashboardTiming, startDashboardTimer, withDashboardTiming } from '../../lib/dashboard-timing.js';
import { createShopifyAdminService } from '../shopify/shopify-admin.service.js';
import { createOrdersCreateProcessingService } from '../shopify/orders-create-processing.service.js';
import { claimWebhookEvent } from '../shopify/webhook-idempotency.service.js';
import {
  claimOrdersCreateEventForAdminRecovery,
  createOrdersCreateFencedExecutionContext,
  finalizeRetryableOrdersCreateFailureWithState,
  finalizeTerminalOrdersCreateFailure,
  getOrdersCreateLeaseState,
  heartbeatOrdersCreateOwnership,
  ORDERS_CREATE_HEARTBEAT_CADENCE_MS,
  ORDERS_CREATE_PROCESSING_LEASE_MS,
  type OrdersCreateLeaseState,
} from '../shopify/orders-create-ownership.service.js';
import { ingestVerifiedShopifyRefund } from '../shopify/refund-ingestion.service.js';
import {
  buildCanonicalRefundEvidenceTransport,
  classifyCanonicalRefundMonetaryEvidence,
  findCanonicalRefundItemEvidence,
  isRefundEvidenceBlocked,
  REFUND_MONETARY_CLASSIFICATIONS,
} from '../shopify/shopify-refund-monetary-evidence.js';
import {
  applyReturnLifecycleStatusWebhook,
  ingestReturnRequestWebhook,
} from '../shopify/return-lifecycle-ingestion.service.js';
import { ingestFulfillmentWebhook } from '../shopify/fulfillment-ingestion.service.js';
import type { ShopifyOrdersCreateWebhookPayload } from '../shopify/order-ingestion.types.js';
import type { OrdersCreateFencedExecutionContext } from '../shopify/order-ingestion.types.js';
import { classifyOrderIngestionException } from '../shopify/order-ingestion.service.js';
import type { ShopifyRefundsCreateWebhookPayload } from '../shopify/refund-ingestion.types.js';
import type { ReturnLifecycleWebhookPayload } from '../shopify/return-lifecycle-ingestion.types.js';
import type { FulfillmentWebhookPayload, FulfillmentWebhookTopic } from '../shopify/fulfillment-ingestion.types.js';
import {
  createOperationalJob,
  markOperationalJobCompleted,
  markOperationalJobFailed,
  markOperationalJobProcessing,
  markOperationalJobRetrying,
  serializeOperationalJob,
} from '../operational-jobs/operational-jobs.service.js';
import type {
  AdminWebhookDiagnosticDetail,
  AdminWebhookDiagnosticsEvent,
  AdminWebhookDiagnosticsResponse,
  ReconciliationItem,
  ReconciliationResponse,
  SyncDiagnosticItem,
  SyncDiagnosticsResponse,
  SyncDiagnosticSeverity,
  WebhookRecoverResponse,
  OperationalJobRetryResponse,
  WebhookReplayResponse,
  ReturnVisibilityDiagnostic,
  OrderStateInspectorDiagnostic,
} from './diagnostics.types.js';
import { isFullOrderCancelled } from '../orders/full-order-cancellation-policy.js';

const SHOPIFY_ORDER_WEBHOOK_ROUTES: Record<string, string> = {
  ORDERS_CREATE: '/webhooks/shopify/orders-create',
  ORDERS_PAID: '/webhooks/shopify/orders-paid',
  ORDERS_CANCELLED: '/webhooks/shopify/orders-cancelled',
  ORDERS_UPDATED: '/webhooks/shopify/orders-updated',
};

// Stored-payload replay is intentionally narrower than failed-event recovery.
// Refund creation is an immutable, idempotently persisted event; order and
// fulfillment payloads can become stale relative to current Shopify state.
const SAFE_REPLAY_TOPICS = new Set(['refunds/create']);

const SUPPORTED_RECOVER_TOPICS = new Set([
  'orders/create',
  'refunds/create',
  'returns/request',
  'returns/approve',
  'returns/decline',
  'returns/close',
  'returns/cancel',
  'fulfillments/create',
  'fulfillments/update',
  'fulfillment_events/create',
  'fulfillment_orders/cancelled',
]);

const PAYLOAD_PREVIEW_LIMIT = 1200;
const ORDER_INSPECTOR_WEBHOOK_LIMIT = 50;
const ORDER_INSPECTOR_SIGNAL_LIMIT = 50;
const ORDER_INSPECTOR_FINANCE_EVENT_LIMIT = 100;
const ORDER_INSPECTOR_REPAIR_HISTORY_LIMIT = 20;
const CURRENT_STATE_REPAIR_OPERATION = 'shopify_current_state_order_repair';
const PROCESSING_REVIEW_THRESHOLD_MS = 15 * 60 * 1000;
const PROCESSING_REVIEW_SIGNAL_TYPE = 'shopify_orders_create_processing_review_required';
const PROCESSING_REVIEW_SIGNAL_RULE_KEY = 'diagnostics.shopify_orders_create_processing_review_required';
const PROCESSING_REVIEW_SIGNAL_ID_PREFIX = 'signal-diagnostics-shopify-orders-create-processing-review';
const PROCESSING_REVIEW_INFERENCE =
  'Execution may have been interrupted. Current records cannot prove whether the original execution has ended.';
const SAFE_SIGNAL_METADATA_KEYS = new Set([
  'allocationId',
  'conflictType',
  'currentStatus',
  'expectedStatus',
  'financeLedgerEntryId',
  'orderNumber',
  'reason',
  'reconciliationStatus',
  'sourceShopifyOrderId',
  'status',
]);

export type InvoiceExecutionCleanupReadinessClassification =
  | 'READY_TO_REMOVE'
  | 'ARCHIVE_REQUIRED'
  | 'REMOVED'
  | 'UNKNOWN';

const INVOICE_EXECUTION_REMOVED_MESSAGE =
  'Legacy InvoiceExecution schema was removed in C4 after production archive export.';

function toIsoString(value: Date | null | undefined) {
  return value ? value.toISOString() : null;
}

function sanitizeSignalMetadata(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) =>
        SAFE_SIGNAL_METADATA_KEYS.has(key) &&
        (item === null || ['string', 'number', 'boolean'].includes(typeof item)))
      .slice(0, 12),
  ) as Record<string, string | number | boolean | null>;
}

function readSafeRepairJobPayload(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const payload = value as Record<string, unknown>;
  if (payload.operation !== CURRENT_STATE_REPAIR_OPERATION) {
    return null;
  }
  return {
    repairSource: typeof payload.repairSource === 'string' ? payload.repairSource : 'shopify_admin_current_state',
    dryRun: payload.dryRun === true,
    executed: payload.executed === true,
    actorUserId: typeof payload.actorUserId === 'string' ? payload.actorUserId : null,
    actorEmail: typeof payload.actorEmail === 'string' ? payload.actorEmail : null,
  };
}

type ProcessingReviewLocalCommerceClassification = NonNullable<
  ReconciliationItem['localCommerceClassification']
>;

type ProcessingReviewIdentity = {
  sourceShopifyOrderId: string | null;
  sourceShopifyOrderNumber: string | null;
};

function buildProcessingReviewSignalId(webhookEventId: string) {
  return `${PROCESSING_REVIEW_SIGNAL_ID_PREFIX}-${webhookEventId}`;
}

function safeShopifyOrderId(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const gidMatch = trimmed.match(/^gid:\/\/shopify\/Order\/(\d+)$/i);
  return gidMatch?.[1] ?? null;
}

function safeShopifyOrderNumber(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^#?(\d+)$/);
  return match ? `#${match[1]}` : null;
}

function getProcessingReviewIdentity(event: {
  topic: string;
  rawPayload: string | null;
  shopifyOrder?: { sourceShopifyOrderId: string; sourceShopifyOrderNumber: string } | null;
}): ProcessingReviewIdentity {
  const affected = inferAffectedEntities(event);
  return {
    sourceShopifyOrderId: safeShopifyOrderId(affected.shopifyOrderId),
    sourceShopifyOrderNumber: safeShopifyOrderNumber(affected.shopifyOrderNumber),
  };
}

function readProcessingReviewSignalMetadata(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const metadata = value as Record<string, unknown>;
  return {
    webhookEventId: typeof metadata.webhookEventId === 'string' ? metadata.webhookEventId : null,
    resolutionReason: typeof metadata.resolutionReason === 'string' ? metadata.resolutionReason : null,
  };
}

function processingReviewMetadata(input: {
  webhookEventId: string;
  shopifyWebhookId: string | null;
  identity: ProcessingReviewIdentity;
  receivedAt: Date;
  firstDetectedAt: Date;
  lastObservedAt: Date;
  classification: ProcessingReviewLocalCommerceClassification;
  allocationCount: number;
  saleLedgerCount: number;
  latestJob: OperationalJob | null;
  processingGeneration: number;
  executionAttemptCount: number;
  executionMaxAttempts: number;
  processingLeaseExpiresAt: Date | null;
  leaseState: OrdersCreateLeaseState;
  executorEnabled: boolean;
}) {
  return {
    webhookEventId: input.webhookEventId,
    ...(input.shopifyWebhookId ? { shopifyWebhookId: input.shopifyWebhookId } : {}),
    ...(input.identity.sourceShopifyOrderId
      ? { sourceShopifyOrderId: input.identity.sourceShopifyOrderId }
      : {}),
    ...(input.identity.sourceShopifyOrderNumber
      ? { sourceShopifyOrderNumber: input.identity.sourceShopifyOrderNumber }
      : {}),
    topic: 'orders/create',
    webhookStatus: 'PROCESSING',
    eventReceivedAt: input.receivedAt.toISOString(),
    reviewThresholdMs: PROCESSING_REVIEW_THRESHOLD_MS,
    thresholdPurpose: 'diagnostic_only',
    inference: PROCESSING_REVIEW_INFERENCE,
    firstDetectedAt: input.firstDetectedAt.toISOString(),
    lastObservedAt: input.lastObservedAt.toISOString(),
    localCommerceClassification: input.classification,
    allocationCount: input.allocationCount,
    saleLedgerCount: input.saleLedgerCount,
    processingGeneration: input.processingGeneration,
    executionAttemptCount: input.executionAttemptCount,
    executionMaxAttempts: input.executionMaxAttempts,
    processingLeaseExpiresAt: input.processingLeaseExpiresAt?.toISOString() ?? null,
    leaseState: input.leaseState,
    executorEnabled: input.executorEnabled,
    executionExhausted: input.executionAttemptCount >= input.executionMaxAttempts,
    operationalJobAuthority: false,
    ...(input.latestJob
      ? {
          latestJobId: input.latestJob.id,
          latestJobStatus: input.latestJob.status,
          currentJobSuppressesMissedOrderDiscovery: false,
        }
      : { currentJobSuppressesMissedOrderDiscovery: false }),
  } satisfies Prisma.InputJsonObject;
}

function normalizeStateToken(value: string | null | undefined) {
  return value?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') ?? '';
}

function uniqueStrings(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value?.trim()))));
}

function buildInvoiceExecutionRemovedDiagnosticBase(env: AppEnv) {
  const financeAuditMetadata = buildFinanceAuditRuntimeMetadata({
    environment: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    schemaReady: true,
  });
  const databaseIdentity = {
    databaseHost: financeAuditMetadata.databaseHost,
    databaseName: financeAuditMetadata.databaseName,
    databaseSourceLabel: financeAuditMetadata.databaseSourceLabel,
    schemaReady: financeAuditMetadata.schemaReady,
  };

  return {
    ok: true,
    writesPerformed: false,
    databaseIdentity,
    warnings: financeAuditMetadata.warnings,
  };
}

export async function getInvoiceExecutionCleanupReadiness(env: AppEnv) {
  const base = buildInvoiceExecutionRemovedDiagnosticBase(env);
  return {
    ...base,
    schemaRemoved: true,
    totalInvoiceExecutionRows: null,
    countsByProviderStatus: [],
    oldestCreatedAt: null,
    newestCreatedAt: null,
    rowsExist: false,
    cleanupReadiness: 'REMOVED' as const,
    archiveRequired: false,
    message: INVOICE_EXECUTION_REMOVED_MESSAGE,
    error: null,
  };
}

export async function getInvoiceExecutionArchiveDiagnostic(env: AppEnv) {
  const generatedAt = new Date().toISOString();
  const base = buildInvoiceExecutionRemovedDiagnosticBase(env);
  return {
    ...base,
    schemaRemoved: true,
    archiveMetadata: {
      generatedAt,
      totalRows: 0,
      writesPerformed: false,
    },
    archiveStatus: 'NOT_APPLICABLE' as const,
    rows: [],
    message: INVOICE_EXECUTION_REMOVED_MESSAGE,
    error: null,
  };
}

function inferNeedsAttention(status: string, errorMessage: string | null) {
  return status === 'FAILED' || Boolean(errorMessage);
}

function buildWebhookEventSummary(events: AdminWebhookDiagnosticsEvent[]): AdminWebhookDiagnosticsResponse['summary'] {
  return events.reduce(
    (summary, event) => {
      summary.total += 1;

      if (event.status === 'RECEIVED') {
        summary.received += 1;
      }

      if (event.status === 'PROCESSED') {
        summary.processed += 1;
      }

      if (event.status === 'FAILED') {
        summary.failed += 1;
      }

      if (event.duplicate) {
        summary.duplicates += 1;
      }

      if (inferNeedsAttention(event.status, event.errorMessage)) {
        summary.needsAttention += 1;
      }

      return summary;
    },
    {
      total: 0,
      received: 0,
      processed: 0,
      failed: 0,
      duplicates: 0,
      needsAttention: 0,
    },
  );
}

function detectWebhookFailureSeverity(errorMessage: string | null): SyncDiagnosticSeverity {
  const message = (errorMessage ?? '').toLowerCase();

  if (
    message.includes('seller_info') ||
    message.includes('unresolved') ||
    message.includes('missing') ||
    message.includes('vendor')
  ) {
    return 'critical';
  }

  return 'warning';
}

function summarizeError(message: string | null | undefined) {
  if (!message) {
    return null;
  }

  return message.length > 220 ? `${message.slice(0, 217)}...` : message;
}

function normalizeEntryType(value: string) {
  return value.trim().toLowerCase();
}

function stringifyEntityId(value: unknown) {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }

  return null;
}

function getStringField(payload: Record<string, unknown> | null, key: string) {
  if (!payload) {
    return null;
  }

  return stringifyEntityId(payload[key]);
}

function parsePayloadForHints(rawPayload: string | null) {
  if (!rawPayload) {
    return null;
  }

  try {
    return JSON.parse(rawPayload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function inferAffectedEntities(event: {
  topic: string;
  rawPayload?: string | null;
  shopifyOrder?: { sourceShopifyOrderId: string; sourceShopifyOrderNumber?: string | number | null } | null;
}) {
  const payload = parsePayloadForHints(event.rawPayload ?? null);
  const adminGraphqlId = getStringField(payload, 'admin_graphql_api_id');
  const payloadId = getStringField(payload, 'id');
  const fulfillmentId = getStringField(payload, 'fulfillment_id');
  const orderId = getStringField(payload, 'order_id');
  const orderNumber = getStringField(payload, 'order_number') ?? getStringField(payload, 'name');

  return {
    shopifyOrderId:
      event.shopifyOrder?.sourceShopifyOrderId ??
      orderId ??
      (event.topic === 'orders/create' ? payloadId : null),
    shopifyOrderNumber: event.shopifyOrder?.sourceShopifyOrderNumber
      ? String(event.shopifyOrder.sourceShopifyOrderNumber)
      : orderNumber,
    shopifyReturnId: event.topic.startsWith('returns/')
      ? adminGraphqlId ?? payloadId
      : null,
    shopifyRefundId: event.topic === 'refunds/create' ? payloadId : null,
    shopifyFulfillmentId:
      event.topic.startsWith('fulfillments/') || event.topic.startsWith('fulfillment_events/')
        ? adminGraphqlId ?? fulfillmentId ?? payloadId
        : null,
    vendorId: null,
  };
}

function buildPayloadPreview(rawPayload: string | null) {
  if (!rawPayload) {
    return {
      payloadPreview: null,
      payloadPreviewTruncated: false,
    };
  }

  const preview = rawPayload.slice(0, PAYLOAD_PREVIEW_LIMIT);
  return {
    payloadPreview: preview,
    payloadPreviewTruncated: rawPayload.length > PAYLOAD_PREVIEW_LIMIT,
  };
}

function getReplayBlockedReason(event: {
  topic: string;
  status: string;
  rawPayload?: string | null;
  payloadAvailable?: boolean;
  payloadHash: string | null;
}) {
  if (!SAFE_REPLAY_TOPICS.has(event.topic)) {
    return `Stored webhook replay is not safe for topic ${event.topic}. Use failed-event recovery or current-state reconciliation instead.`;
  }

  if (!(event.payloadAvailable ?? Boolean(event.rawPayload))) {
    return 'Webhook payload is not available for replay.';
  }

  if (!event.payloadHash) {
    return 'Webhook payload hash is not available for replay.';
  }

  if (event.status !== 'FAILED') {
    return event.status === 'PROCESSED'
      ? 'Successfully processed webhook events are not replay candidates.'
      : `Webhook event in status ${event.status} is not a safe replay candidate.`;
  }

  return null;
}

function getRecoverBlockedReason(event: {
  topic: string;
  status: string;
  rawPayload?: string | null;
  payloadAvailable?: boolean;
  payloadHash: string | null;
  executionAttemptCount?: number;
  executionMaxAttempts?: number;
}) {
  if (!SUPPORTED_RECOVER_TOPICS.has(event.topic)) {
    return `Recover is not supported for topic ${event.topic}.`;
  }

  if (!(event.payloadAvailable ?? Boolean(event.rawPayload))) {
    return 'Webhook payload is not available for recovery.';
  }

  if (!event.payloadHash) {
    return 'Webhook payload hash is not available for recovery.';
  }

  if (event.status === 'PROCESSED') {
    return 'Processed webhook events are not recoverable.';
  }

  if (event.status !== 'RECEIVED' && event.status !== 'FAILED') {
    return `Webhook event in status ${event.status} is not recoverable.`;
  }

  if (
    event.topic === 'orders/create' &&
    event.executionAttemptCount !== undefined &&
    event.executionMaxAttempts !== undefined &&
    event.executionAttemptCount >= event.executionMaxAttempts
  ) {
    return 'Shopify orders/create execution attempt budget is exhausted. Use Current-State Repair dry-run for supervised canonical recovery.';
  }

  return null;
}

export const __diagnosticsRecoveryPolicyTesting = {
  getReplayBlockedReason,
  getRecoverBlockedReason,
};

function getRecommendedAction(event: {
  topic: string;
  status: string;
  rawPayload?: string | null;
  payloadAvailable?: boolean;
  payloadHash: string | null;
  errorMessage: string | null;
}) {
  const recoverBlockedReason = getRecoverBlockedReason(event);
  const replayBlockedReason = getReplayBlockedReason(event);

  if (event.status === 'PROCESSED') {
    return 'No action needed. Event processed successfully.';
  }

  if (event.status === 'RECEIVED' && !recoverBlockedReason) {
    return 'Recover recommended: payload is stored and event is stuck in RECEIVED.';
  }

  if (event.status === 'FAILED' && !recoverBlockedReason) {
    return 'Recover recommended after confirming the root cause is resolved.';
  }

  if (event.status === 'FAILED' && !replayBlockedReason) {
    return 'Replay is available if idempotent reprocessing is intentional.';
  }

  if (!(event.payloadAvailable ?? Boolean(event.rawPayload))) {
    return 'Manual investigation required because payload is unavailable.';
  }

  if (event.status === 'PROCESSING') {
    return 'Monitor processing before taking action.';
  }

  return event.errorMessage ? 'Review error summary before choosing recovery.' : 'Review event metadata.';
}

function buildWebhookDiagnosticsEvent(event: {
  id: string;
  topic: string;
  sourceShopDomain: string;
  webhookId: string | null;
  idempotencyKey: string | null;
  payloadHash: string | null;
  rawPayload?: string | null;
  payloadAvailable?: boolean;
  status: string;
  receivedAt: Date;
  processedAt: Date | null;
  errorMessage: string | null;
  shopifyOrder?: { sourceShopifyOrderId: string; sourceShopifyOrderNumber?: string | number | null } | null;
  operationalJobs?: OperationalJob[];
}): AdminWebhookDiagnosticsEvent {
  const replayBlockedReason = getReplayBlockedReason(event);
  const recoverBlockedReason = getRecoverBlockedReason(event);

  return {
    id: event.id,
    topic: event.topic,
    shopDomain: event.sourceShopDomain,
    shopifyWebhookId: event.webhookId,
    eventId: event.webhookId,
    idempotencyKey: event.idempotencyKey,
    payloadHash: event.payloadHash,
    status: event.status,
    processingStatus: event.status,
    receivedAt: event.receivedAt.toISOString(),
    processedAt: toIsoString(event.processedAt),
    errorMessage: event.errorMessage,
    lastErrorSummary: summarizeError(event.errorMessage),
    duplicate: false,
    payloadAvailable: event.payloadAvailable ?? Boolean(event.rawPayload),
    replayEligible: !replayBlockedReason,
    replayBlockedReason,
    recoverEligible: !recoverBlockedReason,
    recoverBlockedReason,
    recommendedAction: getRecommendedAction(event),
    affectedEntities: inferAffectedEntities(event),
    relatedJobs: (event.operationalJobs ?? []).map(serializeOperationalJob),
    createdAt: toIsoString(event.receivedAt),
    updatedAt: toIsoString(event.processedAt ?? event.receivedAt),
  };
}

export async function listWebhookDiagnostics(options: { limit?: number; offset?: number; search?: string; topic?: string; status?: string; payload?: string; eligibility?: string } = {}): Promise<AdminWebhookDiagnosticsResponse> {
  return prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const events: AdminWebhookDiagnosticsEvent[] = [];
  const topics = new Set<string>();
  let matchingCount = 0;
  const search = options.search?.trim().toLowerCase() ?? '';
  const directPage = !search && [options.topic, options.status, options.payload, options.eligibility].every(value => !value || value === 'all');
  const completeCount = directPage ? await tx.webhookEvent.count() : null;
  if (directPage) {
    const allTopics = await tx.webhookEvent.findMany({ select: { topic: true }, distinct: ['topic'] });
    allTopics.forEach(row => topics.add(row.topic));
  }
  for (let batchOffset = directPage ? options.offset ?? 0 : 0;; batchOffset += 100) {
  const webhookEvents = await tx.webhookEvent.findMany({
    select: {
      id: true,
      topic: true,
      sourceShopDomain: true,
      webhookId: true,
      idempotencyKey: true,
      payloadHash: true,
      rawPayload: true,
      status: true,
      receivedAt: true,
      processedAt: true,
      errorMessage: true,
      shopifyOrder: {
        select: {
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
        },
      },
      operationalJobs: {
        orderBy: {
          createdAt: 'desc',
        },
        take: 5,
      },
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: directPage ? options.limit ?? 100 : 100,
    skip: batchOffset,
  });

  for (const raw of webhookEvents) {
    const event = buildWebhookDiagnosticsEvent(raw);
    topics.add(event.topic);
    if (options.topic && options.topic !== 'all' && event.topic !== options.topic) continue;
    if (options.status && options.status !== 'all' && event.status !== options.status) continue;
    if (options.payload === 'available' && !event.payloadAvailable || options.payload === 'missing' && event.payloadAvailable) continue;
    if (options.eligibility === 'replayable' && !event.replayEligible || options.eligibility === 'recoverable' && !event.recoverEligible || options.eligibility === 'blocked' && (event.replayEligible || event.recoverEligible)) continue;
    const searchable = [event.id,event.topic,event.status,event.processingStatus,event.shopDomain,event.shopifyWebhookId,event.eventId,event.payloadHash,event.lastErrorSummary,event.recommendedAction,event.affectedEntities.shopifyOrderId,event.affectedEntities.shopifyOrderNumber,event.affectedEntities.shopifyReturnId,event.affectedEntities.shopifyRefundId,event.affectedEntities.shopifyFulfillmentId].filter(Boolean).join(' ').toLowerCase();
    if (search && !searchable.includes(search)) continue;
    const index = matchingCount++;
    if ((directPage || index >= (options.offset ?? 0)) && events.length < (options.limit ?? 100)) events.push(event);
  }
  if (directPage || webhookEvents.length < 100) break;
  }

  return {
    summary: buildWebhookEventSummary(events),
    events,
    coverage: { matchingCount: completeCount ?? matchingCount, returnedCount: events.length, offset: options.offset ?? 0, pageSize: options.limit ?? 100, hasMore: (options.offset ?? 0) + events.length < (completeCount ?? matchingCount) },
    topics: [...topics].sort(),
  };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getWebhookDiagnosticById(webhookEventId: string): Promise<AdminWebhookDiagnosticDetail | null> {
  const event = await prisma.webhookEvent.findUnique({
    where: {
      id: webhookEventId,
    },
    include: {
      shopifyOrder: {
        select: {
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
        },
      },
      operationalJobs: {
        orderBy: {
          createdAt: 'desc',
        },
      },
    },
  });

  if (!event) {
    return null;
  }

  const replayBlockedReason = getReplayBlockedReason(event);
  const recoverBlockedReason = getRecoverBlockedReason(event);
  const payloadPreview = buildPayloadPreview(event.rawPayload);

  return {
    id: event.id,
    topic: event.topic,
    shopDomain: event.sourceShopDomain,
    shopifyWebhookId: event.webhookId,
    eventId: event.webhookId,
    idempotencyKey: event.idempotencyKey,
    payloadHash: event.payloadHash,
    ...payloadPreview,
    payloadAvailable: Boolean(event.rawPayload),
    status: event.status,
    processingStatus: event.status,
    errorMessage: event.errorMessage,
    lastErrorSummary: summarizeError(event.errorMessage),
    replayEligible: !replayBlockedReason,
    replayBlockedReason,
    recoverEligible: !recoverBlockedReason,
    recoverBlockedReason,
    recommendedAction: getRecommendedAction(event),
    affectedEntities: inferAffectedEntities(event),
    relatedJobs: event.operationalJobs.map(serializeOperationalJob),
    receivedAt: event.receivedAt.toISOString(),
    processedAt: toIsoString(event.processedAt),
    createdAt: toIsoString(event.receivedAt),
    updatedAt: toIsoString(event.processedAt ?? event.receivedAt),
    relatedShopifyOrderId: event.sourceShopifyOrderId ?? event.shopifyOrder?.sourceShopifyOrderId ?? null,
  };
}

function normalizeDiagnosticOrderNumber(value: string) {
  const trimmed = value.trim();
  return {
    plain: trimmed.replace(/^#/, ''),
    hash: trimmed.startsWith('#') ? trimmed : `#${trimmed}`,
  };
}

function parseDiagnosticPayload(rawPayload: string | null | undefined) {
  if (!rawPayload?.trim()) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawPayload) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readDiagnosticRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readDiagnosticString(value: Record<string, unknown> | null | undefined, keys: string[]) {
  if (!value) {
    return null;
  }

  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return String(candidate);
    }
  }

  return null;
}

function readRuntimeEnvString(key: string) {
  const value = process.env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function resolveExpectedOrderWebhookBaseUrl() {
  return readRuntimeEnvString('SHOPIFY_ORDER_WEBHOOK_BASE_URL')?.replace(/\/+$/, '') ?? null;
}

function normalizeWebhookTopic(value: string | null | undefined) {
  return value?.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_') ?? '';
}

function routeForShopifyTopic(topic: string) {
  return SHOPIFY_ORDER_WEBHOOK_ROUTES[normalizeWebhookTopic(topic)] ?? null;
}

function callbackMatchesExpectedRoute(input: { topic: string; callbackUrl: string; expectedBaseUrl: string | null }) {
  const routePath = routeForShopifyTopic(input.topic);
  if (!routePath) {
    return false;
  }

  if (input.expectedBaseUrl) {
    return input.callbackUrl === `${input.expectedBaseUrl}${routePath}`;
  }

  try {
    return new URL(input.callbackUrl).pathname === routePath;
  } catch {
    return false;
  }
}

function readGraphqlErrorMessage(value: unknown) {
  if (!Array.isArray(value)) {
    return null;
  }

  const messages = value
    .map((entry) => readDiagnosticRecord(entry))
    .map((entry) => readDiagnosticString(entry, ['message']))
    .filter((message): message is string => Boolean(message));
  return messages.join('; ') || null;
}

const DISTRICT_CANDIDATE_KEYS = [
  'district',
  'district_name',
  'districtName',
  'city_area',
  'cityArea',
  'county',
  'county_name',
  'countyName',
  'address2',
  'province',
  'province_name',
  'provinceName',
] as const;

function isDiagnosticTurkeyAddress(address: Record<string, unknown> | null) {
  const countryCode = readDiagnosticString(address, ['country_code'])?.toUpperCase();
  if (countryCode === 'TR') {
    return true;
  }

  const country = readDiagnosticString(address, ['country'])?.toLocaleLowerCase('tr-TR');
  return country === 'turkey' || country === 'türkiye' || country === 'turkiye';
}

function readRawDistrictCandidate(address: Record<string, unknown> | null, prefix: 'shipping_address' | 'billing_address') {
  if (!address) {
    return null;
  }

  for (const key of DISTRICT_CANDIDATE_KEYS) {
    if (key === 'address2' && !isDiagnosticTurkeyAddress(address)) {
      continue;
    }
    const value = readDiagnosticString(address, [key]);
    if (value) {
      return {
        field: `${prefix}.${key}`,
        value,
      };
    }
  }

  return null;
}

function buildRawDistrictCandidateKeyPresence(address: Record<string, unknown> | null) {
  return Object.fromEntries(
    DISTRICT_CANDIDATE_KEYS.map((key) => [
      key,
      key === 'address2' ? isDiagnosticTurkeyAddress(address) && Boolean(readDiagnosticString(address, [key])) : Boolean(readDiagnosticString(address, [key])),
    ]),
  );
}

function findPersistedDistrictSource(input: {
  persistedValue: string | null;
  address: Record<string, unknown> | null;
  prefix: 'shipping_address' | 'billing_address';
}) {
  const persistedValue = input.persistedValue?.trim();
  if (!persistedValue) {
    return null;
  }

  const rawSource = readRawDistrictCandidate(input.address, input.prefix);
  if (rawSource?.value === persistedValue) {
    return rawSource;
  }

  return {
    field: input.prefix === 'shipping_address' ? 'ShopifyOrder.shippingDistrict' : 'ShopifyOrder.billingDistrict',
    value: persistedValue,
  };
}

function readKargonomiDiagnosticId(value: unknown, keys: string[]) {
  const text = readDiagnosticString(readDiagnosticRecord(value), keys);
  if (!text) {
    return null;
  }

  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function buildReturnSenderPreviewDiagnostic(input: {
  shippingDistrict: string | null;
  billingDistrict: string | null;
  rawDistrict: string | null;
  configMetadata: unknown;
}) {
  const senderDistrict = input.shippingDistrict?.trim() || input.billingDistrict?.trim() || input.rawDistrict?.trim() || null;
  const senderStateId = readKargonomiDiagnosticId(input.configMetadata, [
    'kargonomiReturnSenderStateId',
    'returnSenderStateId',
    'fallbackBuyerStateId',
    'buyerStateId',
    'buyer_state_id',
  ]);
  const senderCityId = readKargonomiDiagnosticId(input.configMetadata, [
    'kargonomiReturnSenderCityId',
    'returnSenderCityId',
    'fallbackBuyerCityId',
    'buyerCityId',
    'buyer_city_id',
  ]);

  return {
    senderCityIdPresent: Boolean(senderCityId),
    senderStateIdPresent: Boolean(senderStateId),
    senderDistrictPresent: Boolean(senderDistrict),
    senderDestinationResolution: {
      source: senderCityId || senderStateId ? 'metadata_ids_no_lookup' : 'stored_order_fields_no_lookup',
      senderCityIdPresent: Boolean(senderCityId),
      senderStateIdPresent: Boolean(senderStateId),
      senderDistrictPresent: Boolean(senderDistrict),
      lookupAttempted: false,
      reason: senderDistrict ? null : 'missing_district_text',
    },
  };
}

export async function getOrderDistrictReadinessDiagnostic(orderNumber: string) {
  const normalized = normalizeDiagnosticOrderNumber(orderNumber);
  const order = await prisma.shopifyOrder.findFirst({
    where: {
      sourceShopifyOrderNumber: {
        in: [normalized.plain, normalized.hash],
      },
    },
    include: {
      webhookEvents: {
        where: {
          topic: 'orders/create',
          rawPayload: {
            not: null,
          },
        },
        orderBy: [
          {
            processedAt: 'desc',
          },
          {
            receivedAt: 'desc',
          },
        ],
        take: 1,
        select: {
          rawPayload: true,
        },
      },
      allocations: {
        select: {
          id: true,
          assignedVendorId: true,
          returnRecords: {
            select: {
              id: true,
            },
          },
        },
      },
    },
  });

  if (!order) {
    return null;
  }

  const payload = parseDiagnosticPayload(order.webhookEvents[0]?.rawPayload);
  const shippingAddress = readDiagnosticRecord(payload?.shipping_address);
  const billingAddress = readDiagnosticRecord(payload?.billing_address);
  const rawShippingDistrict = readRawDistrictCandidate(shippingAddress, 'shipping_address');
  const rawBillingDistrict = readRawDistrictCandidate(billingAddress, 'billing_address');
  const rawDistrict = rawShippingDistrict ?? rawBillingDistrict;
  const districtSource =
    findPersistedDistrictSource({
      persistedValue: order.shippingDistrict,
      address: shippingAddress,
      prefix: 'shipping_address',
    }) ??
    findPersistedDistrictSource({
      persistedValue: order.billingDistrict,
      address: billingAddress,
      prefix: 'billing_address',
    }) ??
    rawDistrict;
  const returnIds = order.allocations.flatMap((allocation) => allocation.returnRecords.map((record) => record.id));
  const firstReturnAllocation = order.allocations.find((allocation) => allocation.returnRecords.length > 0) ?? null;
  const config = firstReturnAllocation
    ? await prisma.vendorShippingConfig.findUnique({
        where: {
          vendorId: firstReturnAllocation.assignedVendorId,
        },
        select: {
          providerMetadata: true,
        },
      })
    : null;

  return {
    ok: true,
    orderNumber: order.sourceShopifyOrderNumber,
    orderId: order.id,
    allocationIds: order.allocations.map((allocation) => allocation.id),
    returnIds,
    shippingDistrict: order.shippingDistrict,
    billingDistrict: order.billingDistrict,
    shippingCity: order.shippingCity,
    billingCity: order.billingCity,
    shippingProvince: readDiagnosticString(shippingAddress, ['province', 'province_name', 'provinceName']),
    billingProvince: readDiagnosticString(billingAddress, ['province', 'province_name', 'provinceName']),
    districtPresent: Boolean(order.shippingDistrict?.trim() || order.billingDistrict?.trim() || rawDistrict?.value),
    districtSourceField: districtSource?.field ?? null,
    districtSourceValue: districtSource?.value ?? null,
    rawDistrictCandidateKeysPresent: {
      shipping_address: buildRawDistrictCandidateKeyPresence(shippingAddress),
      billing_address: buildRawDistrictCandidateKeyPresence(billingAddress),
    },
    kargonomiReturnSenderPreview: returnIds.length
      ? buildReturnSenderPreviewDiagnostic({
          shippingDistrict: order.shippingDistrict,
          billingDistrict: order.billingDistrict,
          rawDistrict: rawDistrict?.value ?? null,
          configMetadata: config?.providerMetadata ?? null,
        })
      : undefined,
  };
}

type AddressPersistenceComparison = 'yes' | 'no' | 'unknown';

const SAFE_ADDRESS_VALUE_KEYS = [
  'district',
  'district_name',
  'districtName',
  'city_area',
  'cityArea',
  'county',
  'county_name',
  'countyName',
  'province',
  'province_name',
  'provinceName',
  'province_code',
  'provinceCode',
  'address',
  'address1',
  'address2',
  'company',
  'city',
  'zip',
  'postcode',
  'country',
  'country_code',
  'countryCode',
] as const;

const SAFE_ADDRESS_PRESENCE_KEYS = [
  'latitude',
  'longitude',
  'lat',
  'lng',
] as const;

function readAddressObjectKeys(address: Record<string, unknown> | null) {
  return address ? Object.keys(address).sort() : [];
}

function readSafeAddressValueMap(address: Record<string, unknown> | null) {
  return Object.fromEntries(
    SAFE_ADDRESS_VALUE_KEYS.map((key) => [key, readDiagnosticString(address, [key])]),
  );
}

function readSafeAddressPresenceMap(address: Record<string, unknown> | null) {
  return Object.fromEntries(
    SAFE_ADDRESS_PRESENCE_KEYS.map((key) => [key, address ? address[key] !== undefined && address[key] !== null : false]),
  );
}

function readSafeLocalizedOrCustomAddressFields(address: Record<string, unknown> | null) {
  if (!address) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(address)
      .filter(([key]) => /locali[sz]ed|custom/i.test(key))
      .map(([key, value]) => {
        if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
          return [key, value];
        }

        if (Array.isArray(value)) {
          return [key, { present: true, type: 'array', length: value.length }];
        }

        if (typeof value === 'object') {
          return [key, { present: true, type: 'object', keys: Object.keys(value as Record<string, unknown>).sort() }];
        }

        return [key, { present: true, type: typeof value }];
      }),
  );
}

function readSafeAddressFields(address: Record<string, unknown> | null) {
  return {
    keys: readAddressObjectKeys(address),
    ...readSafeAddressValueMap(address),
    address1: readDiagnosticString(address, ['address1']),
    address2: readDiagnosticString(address, ['address2']),
    city: readDiagnosticString(address, ['city']),
    province: readDiagnosticString(address, ['province', 'province_name', 'provinceName']),
    province_code: readDiagnosticString(address, ['province_code', 'provinceCode']),
    zip: readDiagnosticString(address, ['zip', 'postcode']),
    country: readDiagnosticString(address, ['country']),
    country_code: readDiagnosticString(address, ['country_code', 'countryCode']),
    company: readDiagnosticString(address, ['company']),
    coordinatePresence: readSafeAddressPresenceMap(address),
    localizedOrCustomFields: readSafeLocalizedOrCustomAddressFields(address),
    phonePresent: Boolean(readDiagnosticString(address, ['phone'])),
  };
}

function addressValuePresent(value: string | null | undefined) {
  return Boolean(value?.trim());
}

function composeRawAddress(address: Record<string, unknown> | null) {
  const direct = readDiagnosticString(address, ['address']);
  if (direct) {
    return direct;
  }

  const parts = [
    readDiagnosticString(address, ['address1']),
    readDiagnosticString(address, ['address2']),
  ].filter((part): part is string => Boolean(part));
  return parts.join(', ') || null;
}

function comparePersistedValue(persisted: string | null, raw: string | null): AddressPersistenceComparison {
  if (!raw) {
    return 'unknown';
  }

  return persisted?.trim() === raw.trim() ? 'yes' : 'no';
}

function compareBillingAddressPersistence(input: {
  persistedAddress1: string | null;
  persistedAddress2: string | null;
  rawAddress: Record<string, unknown> | null;
}): AddressPersistenceComparison {
  const rawAddress1 = readDiagnosticString(input.rawAddress, ['address1']);
  const rawAddress2 = readDiagnosticString(input.rawAddress, ['address2']);
  if (!rawAddress1 && !rawAddress2) {
    return 'unknown';
  }

  return input.persistedAddress1?.trim() === (rawAddress1 ?? '') &&
    (input.persistedAddress2?.trim() || null) === (rawAddress2 ?? null)
    ? 'yes'
    : 'no';
}

function getShippingDistrictSource(address: Record<string, unknown> | null): 'address2' | 'district' | 'province' | 'missing' | 'unknown' {
  if (!address) {
    return 'unknown';
  }

  if (
    readDiagnosticString(address, ['district']) ||
    readDiagnosticString(address, ['district_name', 'districtName']) ||
    readDiagnosticString(address, ['city_area', 'cityArea'])
  ) {
    return 'district';
  }

  if (isDiagnosticTurkeyAddress(address) && readDiagnosticString(address, ['address2'])) {
    return 'address2';
  }

  if (readDiagnosticString(address, ['province', 'province_name', 'provinceName'])) {
    return 'province';
  }

  return 'missing';
}

function hasRawAddressData(address: Record<string, unknown> | null) {
  return Boolean(
    readDiagnosticString(address, ['address', 'address1', 'address2', 'city', 'province', 'zip', 'postcode', 'country', 'country_code', 'company']),
  );
}

function isPlaceholderAddressValue(value: string | null | undefined) {
  const normalized = value?.replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    !normalized ||
    normalized === 'null' ||
    normalized === '-' ||
    /^(?:na|n\/a)(?: (?:na|n\/a))*$/.test(normalized)
  );
}

function hasUsableAddressHistoryData(address: SafeAddressHistoryFields | null) {
  if (!address) {
    return false;
  }

  return [address.address1, address.address2, address.city, address.province, address.zip, address.country].some(
    (value) => !isPlaceholderAddressValue(value),
  );
}

function deriveAddressPersistenceRootCause(input: {
  rawShippingAddress: Record<string, unknown> | null;
  rawBillingAddress: Record<string, unknown> | null;
  persistedShippingAny: boolean;
  persistedBillingAny: boolean;
  shippingAddressPersistedFromRaw: AddressPersistenceComparison;
  shippingCityPersistedFromRaw: AddressPersistenceComparison;
  billingAddressPersistedFromRaw: AddressPersistenceComparison;
}) {
  const rawPresent = hasRawAddressData(input.rawShippingAddress) || hasRawAddressData(input.rawBillingAddress);
  if (!rawPresent) {
    return 'raw_missing' as const;
  }

  if (!input.persistedShippingAny && !input.persistedBillingAny) {
    return 'persistence_missing' as const;
  }

  if (
    input.shippingAddressPersistedFromRaw === 'no' ||
    input.shippingCityPersistedFromRaw === 'no' ||
    input.billingAddressPersistedFromRaw === 'no'
  ) {
    return 'ingestion_missing' as const;
  }

  if (input.persistedShippingAny || input.persistedBillingAny) {
    return 'rendering_issue' as const;
  }

  return 'unknown' as const;
}

function readSafeAddressHistoryFields(address: Record<string, unknown> | null) {
  return {
    keys: readAddressObjectKeys(address),
    ...readSafeAddressValueMap(address),
    address1: readDiagnosticString(address, ['address1']),
    address2: readDiagnosticString(address, ['address2']),
    city: readDiagnosticString(address, ['city']),
    province: readDiagnosticString(address, ['province', 'province_name', 'provinceName']),
    province_code: readDiagnosticString(address, ['province_code', 'provinceCode']),
    zip: readDiagnosticString(address, ['zip', 'postcode']),
    country: readDiagnosticString(address, ['country']),
    country_code: readDiagnosticString(address, ['country_code', 'countryCode']),
    coordinatePresence: readSafeAddressPresenceMap(address),
    localizedOrCustomFields: readSafeLocalizedOrCustomAddressFields(address),
  };
}

type SafeAddressHistoryFields = ReturnType<typeof readSafeAddressHistoryFields>;

function addressHistoryFieldsEqual(left: SafeAddressHistoryFields | null, right: SafeAddressHistoryFields | null) {
  if (!left || !right) {
    return false;
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  return SAFE_ADDRESS_VALUE_KEYS.every((key) => {
    const leftRaw = leftRecord[key];
    const rightRaw = rightRecord[key];
    const leftValue = typeof leftRaw === 'string' ? leftRaw.trim() || null : leftRaw ?? null;
    const rightValue = typeof rightRaw === 'string' ? rightRaw.trim() || null : rightRaw ?? null;
    return leftValue === rightValue;
  });
}

function currentPersistedShippingFieldsMatchWebhook(
  persisted: {
    shippingAddress: string | null;
    shippingCity: string | null;
    shippingPostcode: string | null;
    shippingCountry: string | null;
  },
  webhookShipping: SafeAddressHistoryFields | null,
) {
  if (!webhookShipping) {
    return false;
  }

  return (
    comparePersistedValue(persisted.shippingAddress, [webhookShipping.address1, webhookShipping.address2].filter(Boolean).join(', ') || null) === 'yes' &&
    comparePersistedValue(persisted.shippingCity, webhookShipping.city) === 'yes' &&
    comparePersistedValue(persisted.shippingPostcode, webhookShipping.zip) === 'yes'
  );
}

function payloadMatchesOrder(payload: Record<string, unknown> | null, order: {
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string;
}) {
  const affected = inferAffectedEntities({ topic: 'orders/create', rawPayload: payload ? JSON.stringify(payload) : null });
  const hint = getPayloadOrderHint(payload);
  return [hint, affected.shopifyOrderId, affected.shopifyOrderNumber]
    .filter((value): value is string => Boolean(value))
    .some((value) => {
      const normalized = value.replace(/^#/, '');
      return (
        value === order.sourceShopifyOrderId ||
        value === order.sourceShopifyOrderNumber ||
        normalized === order.sourceShopifyOrderNumber.replace(/^#/, '') ||
        normalized === order.sourceShopifyOrderId
      );
    });
}

function isOrderAddressHistoryTopic(topic: string) {
  const normalized = topic.toLowerCase();
  return normalized.startsWith('orders/') || normalized.includes('order/edit') || normalized.includes('order_update');
}

function deriveAddressHistoryRootCause(input: {
  firstCreateShipping: SafeAddressHistoryFields | null;
  latestUpdateShipping: SafeAddressHistoryFields | null;
  ordersUpdatedExists: boolean;
  addressChangedAfterCreate: boolean;
  persistedMatchesLatestWebhook: boolean;
  persistedMatchesFirstCreate: boolean;
}) {
  if (input.ordersUpdatedExists && input.addressChangedAfterCreate && !input.persistedMatchesLatestWebhook) {
    return 'update_ignored' as const;
  }

  if (input.ordersUpdatedExists && input.persistedMatchesLatestWebhook) {
    return 'update_processed' as const;
  }

  if (!input.ordersUpdatedExists && !hasUsableAddressHistoryData(input.firstCreateShipping)) {
    return 'create_payload_missing' as const;
  }

  if (input.latestUpdateShipping && !input.persistedMatchesLatestWebhook) {
    return 'persistence_issue' as const;
  }

  if (input.persistedMatchesLatestWebhook || (!input.latestUpdateShipping && input.persistedMatchesFirstCreate)) {
    return 'rendering_issue' as const;
  }

  return 'unknown' as const;
}

export async function getOrderAddressPersistenceDiagnostic(orderNumber: string) {
  const normalized = normalizeDiagnosticOrderNumber(orderNumber);
  const order = await prisma.shopifyOrder.findFirst({
    where: {
      OR: [
        {
          sourceShopifyOrderNumber: {
            in: [normalized.plain, normalized.hash],
          },
        },
        {
          sourceShopifyOrderId: normalized.plain,
        },
      ],
    },
    select: {
      id: true,
      sourceShopifyOrderId: true,
      sourceShopifyOrderNumber: true,
      customerPhone: true,
      billingFullName: true,
      billingCompany: true,
      billingPhone: true,
      billingCity: true,
      billingDistrict: true,
      billingAddress1: true,
      billingAddress2: true,
      billingPostcode: true,
      shippingCountry: true,
      shippingPostcode: true,
      shippingCity: true,
      shippingDistrict: true,
      shippingAddress: true,
      webhookEvents: {
        where: {
          topic: 'orders/create',
          rawPayload: {
            not: null,
          },
        },
        orderBy: [
          {
            processedAt: 'desc',
          },
          {
            receivedAt: 'desc',
          },
        ],
        take: 1,
        select: {
          rawPayload: true,
        },
      },
    },
  });

  if (!order) {
    return null;
  }

  const payload = parseDiagnosticPayload(order.webhookEvents[0]?.rawPayload);
  const shippingAddress = readDiagnosticRecord(payload?.shipping_address);
  const billingAddress = readDiagnosticRecord(payload?.billing_address);
  const rawShippingAddress = readSafeAddressFields(shippingAddress);
  const rawBillingAddress = readSafeAddressFields(billingAddress);
  const shippingAddressPersistedFromRaw = comparePersistedValue(order.shippingAddress, composeRawAddress(shippingAddress));
  const shippingCityPersistedFromRaw = comparePersistedValue(
    order.shippingCity,
    readDiagnosticString(shippingAddress, ['city']),
  );
  const billingAddressPersistedFromRaw = compareBillingAddressPersistence({
    persistedAddress1: order.billingAddress1,
    persistedAddress2: order.billingAddress2,
    rawAddress: billingAddress,
  });
  const persistedShippingFields = {
    shippingAddress: order.shippingAddress,
    shippingCity: order.shippingCity,
    shippingDistrict: order.shippingDistrict,
    shippingPostcode: order.shippingPostcode,
    shippingCountry: order.shippingCountry,
    customerPhonePresent: Boolean(order.customerPhone?.trim()),
  };
  const persistedBillingFields = {
    billingFullName: order.billingFullName,
    billingCompany: order.billingCompany,
    billingPhonePresent: Boolean(order.billingPhone?.trim()),
    billingCity: order.billingCity,
    billingDistrict: order.billingDistrict,
    billingAddress1: order.billingAddress1,
    billingAddress2: order.billingAddress2,
    billingPostcode: order.billingPostcode,
  };

  const persistedShippingAny = Object.values(persistedShippingFields).some((value) =>
    typeof value === 'boolean' ? value : addressValuePresent(value),
  );
  const persistedBillingAny = Object.values(persistedBillingFields).some((value) =>
    typeof value === 'boolean' ? value : addressValuePresent(value),
  );

  return {
    ok: true,
    orderNumber: order.sourceShopifyOrderNumber,
    orderId: order.id,
    shopifyOrderId: order.sourceShopifyOrderId,
    persistedShippingFields,
    persistedBillingFields,
    rawOrdersCreateWebhook: {
      shipping_address: rawShippingAddress,
      billing_address: rawBillingAddress,
    },
    derived: {
      shippingAddressPersistedFromRaw,
      shippingCityPersistedFromRaw,
      shippingDistrictSource: getShippingDistrictSource(shippingAddress),
      billingAddressPersistedFromRaw,
      likelyRootCause: deriveAddressPersistenceRootCause({
        rawShippingAddress: shippingAddress,
        rawBillingAddress: billingAddress,
        persistedShippingAny,
        persistedBillingAny,
        shippingAddressPersistedFromRaw,
        shippingCityPersistedFromRaw,
        billingAddressPersistedFromRaw,
      }),
    },
  };
}

export async function listShopifyWebhookSubscriptionDiagnostics(env: AppEnv) {
  const expectedOrderWebhookBaseUrl = resolveExpectedOrderWebhookBaseUrl();
  const config = {
    shopDomainConfigured: Boolean(env.SHOPIFY_SHOP_DOMAIN),
    adminAccessTokenConfigured: Boolean(env.SHOPIFY_ADMIN_ACCESS_TOKEN),
    apiVersion: env.SHOPIFY_API_VERSION,
    expectedOrderWebhookBaseUrl,
  };

  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ADMIN_ACCESS_TOKEN) {
    return {
      ok: false,
      config,
      subscriptions: [],
      derived: {
        ordersCreateSubscribed: false,
        ordersUpdatedSubscribed: false,
        ordersUpdatedCallbackMatchesExpected: false,
        likelyRootCause: 'unknown' as const,
      },
      error: 'Shopify Admin API configuration is missing.',
    };
  }

  const edges: unknown[] = [];
  let hasNextPage = true;
  let cursor: string | null = null;

  while (hasNextPage) {
    const response = await fetch(
      `https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/${env.SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shopify-access-token': env.SHOPIFY_ADMIN_ACCESS_TOKEN,
        },
        body: JSON.stringify({
          query: `
            query WebhookSubscriptions($after: String) {
              webhookSubscriptions(first: 100, after: $after) {
                edges {
                  cursor
                  node {
                    id
                    topic
                    endpoint {
                      __typename
                      ... on WebhookHttpEndpoint {
                        callbackUrl
                      }
                    }
                  }
                }
                pageInfo {
                  hasNextPage
                }
              }
            }
          `,
          variables: {
            after: cursor,
          },
        }),
      },
    );

    if (!response.ok) {
      return {
        ok: false,
        config,
        subscriptions: [],
        derived: {
          ordersCreateSubscribed: false,
          ordersUpdatedSubscribed: false,
          ordersUpdatedCallbackMatchesExpected: false,
          likelyRootCause: 'unknown' as const,
        },
        error: `Shopify Admin API webhook subscription query failed with status ${response.status}.`,
      };
    }

    const payload = await response.json() as Record<string, unknown>;
    const graphqlError = readGraphqlErrorMessage(payload.errors);
    if (graphqlError) {
      return {
        ok: false,
        config,
        subscriptions: [],
        derived: {
          ordersCreateSubscribed: false,
          ordersUpdatedSubscribed: false,
          ordersUpdatedCallbackMatchesExpected: false,
          likelyRootCause: 'unknown' as const,
        },
        error: `Shopify Admin API webhook subscription query returned GraphQL errors: ${graphqlError}`,
      };
    }

    const data = readDiagnosticRecord(payload.data);
    const connection = readDiagnosticRecord(data?.webhookSubscriptions);
    const pageEdges = Array.isArray(connection?.edges) ? connection.edges : [];
    edges.push(...pageEdges);
    const pageInfo = readDiagnosticRecord(connection?.pageInfo);
    hasNextPage = Boolean(pageInfo?.hasNextPage);
    cursor = hasNextPage
      ? readDiagnosticString(readDiagnosticRecord(pageEdges.at(-1)), ['cursor'])
      : null;
    if (hasNextPage && !cursor) {
      hasNextPage = false;
    }
  }

  const subscriptions = edges
    .map((edge) => readDiagnosticRecord(edge))
    .map((edge) => readDiagnosticRecord(edge?.node))
    .filter((node): node is Record<string, unknown> => Boolean(node))
    .map((node) => {
      const endpoint = readDiagnosticRecord(node.endpoint);
      const topic = readDiagnosticString(node, ['topic']) ?? 'UNKNOWN';
      const callbackUrl = endpoint?.__typename === 'WebhookHttpEndpoint'
        ? readDiagnosticString(endpoint, ['callbackUrl'])
        : null;
      return {
        id: readDiagnosticString(node, ['id']),
        topic,
        endpointType: readDiagnosticString(endpoint, ['__typename']),
        callbackUrl,
        expectedRoutePath: routeForShopifyTopic(topic),
        callbackMatchesExpectedRoute: callbackUrl
          ? callbackMatchesExpectedRoute({ topic, callbackUrl, expectedBaseUrl: expectedOrderWebhookBaseUrl })
          : false,
      };
    });

  const ordersCreateSubscriptions = subscriptions.filter((subscription) => subscription.topic === 'ORDERS_CREATE');
  const ordersUpdatedSubscriptions = subscriptions.filter((subscription) => subscription.topic === 'ORDERS_UPDATED');
  const ordersUpdatedCallbackMatchesExpected = ordersUpdatedSubscriptions.some(
    (subscription) => subscription.callbackMatchesExpectedRoute,
  );
  const ordersUpdatedSubscribed = ordersUpdatedSubscriptions.length > 0;

  return {
    ok: true,
    config,
    subscriptions,
    derived: {
      ordersCreateSubscribed: ordersCreateSubscriptions.length > 0,
      ordersUpdatedSubscribed,
      ordersUpdatedCallbackMatchesExpected,
      likelyRootCause: !ordersUpdatedSubscribed
        ? 'orders_updated_not_subscribed'
        : 'unknown',
    },
  };
}

export async function getOrderWebhookEventsDiagnostic(orderNumber: string, options: { limit?: number; offset?: number } = {}, tx?: Prisma.TransactionClient, resolvedOrder?: { id: string; sourceShopifyOrderId: string; sourceShopifyOrderNumber: string }) {
  if (tx) return readOrderWebhookEventsDiagnostic(orderNumber, options, tx, resolvedOrder);
  return prisma.$transaction(async snapshot => {
    await snapshot.$executeRaw`SET TRANSACTION READ ONLY`;
    return readOrderWebhookEventsDiagnostic(orderNumber, options, snapshot, resolvedOrder);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

async function readOrderWebhookEventsDiagnostic(orderNumber: string, options: { limit?: number; offset?: number } = {}, tx: Prisma.TransactionClient = prisma, resolvedOrder?: { id: string; sourceShopifyOrderId: string; sourceShopifyOrderNumber: string }) {
  const normalized = normalizeDiagnosticOrderNumber(orderNumber);
  const order = resolvedOrder ?? await tx.shopifyOrder.findFirst({
    where: {
      OR: [
        {
          sourceShopifyOrderNumber: {
            in: [normalized.plain, normalized.hash],
          },
        },
        {
          sourceShopifyOrderId: normalized.plain,
        },
      ],
    },
    select: {
      id: true,
      sourceShopifyOrderId: true,
      sourceShopifyOrderNumber: true,
    },
  });

  if (!order) {
    return null;
  }

  const webhookEvents = [];
  const eventLimit = Math.min(Math.max(options.limit ?? 100, 1), 100);
  let matchingCount = 0;
  let ordersUpdatedStored = false;
  let ordersUpdatedProcessed = false;
  for (let offset = 0;; offset += 100) {
  const batch = await tx.webhookEvent.findMany({
    where: {
      OR: [
        { shopifyOrderId: order.id },
        { rawPayload: { contains: order.sourceShopifyOrderId } },
        { rawPayload: { contains: order.sourceShopifyOrderNumber } },
        { rawPayload: { contains: order.sourceShopifyOrderNumber.replace(/^#/, '') } },
      ],
    },
    orderBy: [
      {
        receivedAt: 'asc',
      }, { id: 'asc' },
    ],
    take: 100,
    skip: offset,
    select: {
      id: true,
      topic: true,
      webhookId: true,
      receivedAt: true,
      processedAt: true,
      status: true,
      errorMessage: true,
      shopifyOrderId: true,
      rawPayload: true,
    },
  });

  for (const event of batch) {
      const payload = parseDiagnosticPayload(event.rawPayload);
      const affected = inferAffectedEntities({ topic: event.topic, rawPayload: event.rawPayload });
      const payloadOrderHint = getPayloadOrderHint(payload);
      const payloadMatches = payloadMatchesOrder(payload, order);
      if (event.shopifyOrderId !== order.id && !payloadMatches) continue;
      if (event.topic === 'orders/updated') {
        ordersUpdatedStored = true;
        ordersUpdatedProcessed ||= Boolean(event.processedAt && event.status === 'PROCESSED');
      }
      const index = matchingCount++;
      if (index < (options.offset ?? 0) || webhookEvents.length >= eventLimit) continue;
      webhookEvents.push({
        webhookEventId: event.id,
        webhookId: event.webhookId,
        topic: event.topic,
        receivedAt: event.receivedAt.toISOString(),
        processedAt: toIsoString(event.processedAt),
        status: event.status,
        errorMessage: event.errorMessage,
        hasRawPayload: Boolean(event.rawPayload),
        linkedToOrder: event.shopifyOrderId === order.id,
        payloadMatchesOrder: payloadMatches,
        safeOrder: {
          shopifyOrderId: affected.shopifyOrderId ?? payloadOrderHint,
          shopifyOrderNumber: affected.shopifyOrderNumber,
        },
        shipping_address: readSafeAddressHistoryFields(readDiagnosticRecord(payload?.shipping_address)),
        billing_address: readSafeAddressHistoryFields(readDiagnosticRecord(payload?.billing_address)),
      });
    }
    if (batch.length < 100) break;
  }

  return {
    ok: true,
    orderNumber: order.sourceShopifyOrderNumber,
    orderId: order.id,
    shopifyOrderId: order.sourceShopifyOrderId,
    coverage: { matchingCount, offset: options.offset ?? 0, pageSize: eventLimit, hasMore: (options.offset ?? 0) + eventLimit < matchingCount },
    webhookEvents: webhookEvents.map(({ linkedToOrder, payloadMatchesOrder: _payloadMatchesOrder, ...event }) => event),
    derived: {
      ordersUpdatedStored,
      ordersUpdatedProcessed,
      likelyRootCause: ordersUpdatedStored && !ordersUpdatedProcessed ? 'orders_updated_stored_but_not_processed' : 'unknown',
    },
  };
}

export type DiagnosticHistoryKind = 'finance-events' | 'signals' | 'repairs' | 'webhooks';

// Historical discovery only: never assign scope or feed these rows into evaluation.
async function readVerifiedProcessingReviewSignalIds(
  tx: Prisma.TransactionClient,
  order: { id: string; sourceShopifyOrderId: string },
) {
  const externalId = safeShopifyOrderId(order.sourceShopifyOrderId);
  if (!externalId) return [] as string[];
  const candidates = await tx.$queryRaw<Array<{
    id: string; rawPayload: string | null; sourceShopifyOrderId: string | null;
    recordedOrderId: string | null; recordedTopic: string | null;
  }>>(Prisma.sql`
    SELECT s.id, w."rawPayload", w."sourceShopifyOrderId",
      s.metadata->>'sourceShopifyOrderId' AS "recordedOrderId", s.metadata->>'topic' AS "recordedTopic"
    FROM "OperationalSignal" s JOIN "WebhookEvent" w ON w.id=s.metadata->>'webhookEventId'
    WHERE s.type=${PROCESSING_REVIEW_SIGNAL_TYPE} AND s."ruleKey"=${PROCESSING_REVIEW_SIGNAL_RULE_KEY}
      AND s."sourceArea"='DIAGNOSTICS' AND s."vendorId" IS NULL
      AND s."allocationId" IS NULL AND s."financeLedgerEntryId" IS NULL
      AND jsonb_typeof(s.metadata)='object' AND jsonb_typeof(s.metadata->'webhookEventId')='string'
      AND (s.metadata->'sourceShopifyOrderId' IS NULL OR jsonb_typeof(s.metadata->'sourceShopifyOrderId') IN ('null','string'))
      AND s.id=${PROCESSING_REVIEW_SIGNAL_ID_PREFIX} || '-' || w.id
      AND w.topic='orders/create' AND (w."shopifyOrderId" IS NULL OR w."shopifyOrderId"=${order.id})
      AND (w."shopifyOrderId"=${order.id} OR w."sourceShopifyOrderId" IN (${externalId}, ${`gid://shopify/Order/${externalId}`}))
  `);
  return candidates.filter(candidate => {
    // Canonical references must agree. Displayed Order numbers are never authority.
    if (candidate.sourceShopifyOrderId !== null && safeShopifyOrderId(candidate.sourceShopifyOrderId) !== externalId) return false;
    if (candidate.recordedOrderId !== null && safeShopifyOrderId(candidate.recordedOrderId) !== externalId) return false;
    if (candidate.recordedTopic !== null && candidate.recordedTopic !== 'orders/create') return false;
    const payloadIdentity = getProcessingReviewIdentity({ topic: 'orders/create', rawPayload: candidate.rawPayload });
    return payloadIdentity.sourceShopifyOrderId === null || payloadIdentity.sourceShopifyOrderId === externalId;
  }).map(candidate => candidate.id);
}

const diagnosticSignalHistorySelect = {
  id: true, allocationId: true, financeLedgerEntryId: true, type: true, severity: true,
  status: true, sourceArea: true, title: true, description: true, suggestedAction: true,
  triggeredAt: true, resolvedAt: true, metadata: true,
} as const;

function mapDiagnosticSignalHistoryRow<T extends { metadata: unknown; type: string }>(row: T) {
  const { metadata, ...record } = row;
  const safe = sanitizeSignalMetadata(metadata);
  if (row.type === PROCESSING_REVIEW_SIGNAL_TYPE && metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const evidence = metadata as Record<string, unknown>;
    // Recorded evidence, not inferred ownership or a new signal lifecycle.
    for (const key of ['webhookEventId', 'firstDetectedAt', 'resolutionReason', 'resolvedAt', 'repairJobId', 'repairCompletedAt', 'resolutionSummary', 'latestJobId', 'latestJobStatus']) {
      if (typeof evidence[key] === 'string') safe[key] = evidence[key];
    }
  }
  return { ...record, metadata: safe };
}

export async function getProcessingReviewSignalHistory(options: {
  limit: number; offset: number; status?: OperationalSignalStatus; signalId?: string;
}) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const where: Prisma.OperationalSignalWhereInput = {
      type: PROCESSING_REVIEW_SIGNAL_TYPE, ruleKey: PROCESSING_REVIEW_SIGNAL_RULE_KEY,
      sourceArea: OperationalSignalSourceArea.DIAGNOSTICS,
      status: options.status, id: options.signalId,
    };
    const matchingCount = await tx.operationalSignal.count({ where });
    const rows = await tx.operationalSignal.findMany({ where,
      orderBy: [{ triggeredAt: 'desc' }, { id: 'desc' }], skip: options.offset, take: options.limit,
      select: diagnosticSignalHistorySelect,
    });
    return { records: rows.map(mapDiagnosticSignalHistoryRow), matchingCount, offset: options.offset,
      pageSize: options.limit, hasMore: options.offset + rows.length < matchingCount,
      status: options.status ?? 'ALL', signalId: options.signalId ?? null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getOrderDiagnosticHistory(orderId: string, kind: DiagnosticHistoryKind, options: { limit: number; offset: number }) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const order = await tx.shopifyOrder.findUnique({ where: { id: orderId }, select: { id: true, sourceShopifyOrderId: true, sourceShopifyOrderNumber: true, allocations: { select: { id: true, financeEntries: { select: { id: true } } } } } });
    if (!order) return null;
    const { limit, offset } = options;
    if (kind === 'webhooks') {
      const result = await getOrderWebhookEventsDiagnostic(order.sourceShopifyOrderId, options, tx, order);
      if (!result) return null;
      // Address content belongs to the existing exact inspection contract, not this new metadata history.
      return { orderId, kind, records: result.webhookEvents.map((e) => ({ id: e.webhookEventId, topic: e.topic, status: e.status, receivedAt: e.receivedAt, processedAt: e.processedAt, payloadAvailable: e.hasRawPayload })), ...result.coverage };
    }
    if (kind === 'finance-events') {
      const where = { shopifyOrderId: orderId };
      const matchingCount = await tx.financeEvent.count({ where });
      const records = await tx.financeEvent.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: offset, take: limit, select: { id: true, vendorId: true, financeLedgerEntryId: true, eventType: true, amountMinor: true, currency: true, createdAt: true } });
      return { orderId, kind, records, matchingCount, offset, pageSize: limit, hasMore: offset + records.length < matchingCount };
    }
    if (kind === 'signals') {
      const allocationIds = order.allocations.map(a => a.id);
      const ledgerIds = order.allocations.flatMap(a => a.financeEntries.map(e => e.id));
      const processingReviewIds = await readVerifiedProcessingReviewSignalIds(tx, order);
      const where: Prisma.OperationalSignalWhereInput = { OR: [
        { AND: [ { OR: [{ allocationId: { in: allocationIds } }, { financeLedgerEntryId: { in: ledgerIds } }] }, { OR: [{ allocationId: null }, { allocationId: { in: allocationIds } }] } ] },
        { id: { in: processingReviewIds } },
      ] };
      const matchingCount = await tx.operationalSignal.count({ where });
      const rows = await tx.operationalSignal.findMany({ where, orderBy: [{ triggeredAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit, select: diagnosticSignalHistorySelect });
      return { orderId, kind, records: rows.map(mapDiagnosticSignalHistoryRow), matchingCount, offset, pageSize: limit, hasMore: offset + rows.length < matchingCount };
    }
    const where: Prisma.OperationalJobWhereInput = { sourceShopifyOrderId: order.sourceShopifyOrderId, jobType: OperationalJobType.RECONCILIATION, payload: { path: ['operation'], equals: CURRENT_STATE_REPAIR_OPERATION } };
    const matchingCount = await tx.operationalJob.count({ where });
    const rows = await tx.operationalJob.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit, select: { id: true, status: true, payload: true, createdAt: true, startedAt: true, completedAt: true, failedAt: true } });
    return { orderId, kind, records: rows.map(({ payload, ...row }) => { const repair = readSafeRepairJobPayload(payload); return { ...row, repairSource: repair?.repairSource, executed: repair?.executed, dryRun: repair?.dryRun }; }), matchingCount, offset, pageSize: limit, hasMore: offset + rows.length < matchingCount };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getOrderStateInspectorDiagnostic(
  orderIdentifier: string,
): Promise<OrderStateInspectorDiagnostic | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return readOrderStateInspectorDiagnostic(tx, orderIdentifier);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

async function readOrderStateInspectorDiagnostic(
  tx: Prisma.TransactionClient,
  orderIdentifier: string,
): Promise<OrderStateInspectorDiagnostic | null> {
  const normalized = normalizeDiagnosticOrderNumber(orderIdentifier);
  const order = await tx.shopifyOrder.findFirst({
    where: {
      OR: [
        { sourceShopifyOrderNumber: { in: [normalized.plain, normalized.hash] } },
        { sourceShopifyOrderId: normalized.plain },
        { id: normalized.plain },
      ],
    },
    select: {
      id: true,
      sourceShopifyOrderId: true,
      sourceShopifyOrderNumber: true,
      shopifyCreatedAt: true,
      currency: true,
      financialStatus: true,
      cancelledAt: true,
      cancelReason: true,
      createdAt: true,
      updatedAt: true,
      lineItems: {
        select: {
          originalVendorId: true,
        },
      },
      financeEvents: {
        orderBy: { createdAt: 'asc' },
        take: ORDER_INSPECTOR_FINANCE_EVENT_LIMIT,
        select: {
          id: true,
          vendorId: true,
          financeLedgerEntryId: true,
          eventType: true,
          amountMinor: true,
          currency: true,
          createdAt: true,
        },
      },
      allocations: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          originalVendorId: true,
          assignedVendorId: true,
          allocationStatus: true,
          fulfillmentStatus: true,
          shippingStatus: true,
          cancellationReason: true,
          trackingNumber: true,
          carrier: true,
          createdAt: true,
          updatedAt: true,
          originalVendor: { select: { id: true, name: true } },
          assignedVendor: { select: { id: true, name: true } },
          fulfillment: {
            select: {
              fulfillmentStatus: true,
              trackingNumber: true,
              carrier: true,
              fulfilledAt: true,
              shipmentCreatedAt: true,
            },
          },
          shipmentExecutions: {
            orderBy: { createdAt: 'asc' },
            select: {
              provider: true,
              shipmentStatus: true,
              trackingNumber: true,
              labelUrl: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          returnRecords: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              ownerVendorId: true,
              sourceShopifyRefundId: true,
              sourceShopifyReturnId: true,
              returnRequestSource: true,
              requestCreatedAt: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          refundRecords: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              sourceShopifyRefundId: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          financeEntries: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              vendorId: true,
              entryType: true,
              payoutStatus: true,
              settlementStatus: true,
              settledAt: true,
              voidedAt: true,
              voidReason: true,
              createdAt: true,
              updatedAt: true,
              settlementApprovalLines: {
                select: {
                  settlementApproval: { select: { status: true } },
                },
              },
              payoutBatchLines: {
                select: {
                  payoutBatch: { select: { status: true, paidAt: true } },
                },
              },
              operationalSignals: {
                orderBy: { triggeredAt: 'desc' },
                take: ORDER_INSPECTOR_SIGNAL_LIMIT,
                select: {
                  id: true,
                  allocationId: true,
                  financeLedgerEntryId: true,
                  type: true,
                  severity: true,
                  status: true,
                  sourceArea: true,
                  title: true,
                  description: true,
                  suggestedAction: true,
                  triggeredAt: true,
                  resolvedAt: true,
                  metadata: true,
                },
              },
            },
          },
          operationalSignals: {
            orderBy: { triggeredAt: 'desc' },
            take: ORDER_INSPECTOR_SIGNAL_LIMIT,
            select: {
              id: true,
              allocationId: true,
              financeLedgerEntryId: true,
              type: true,
              severity: true,
              status: true,
              sourceArea: true,
              title: true,
              description: true,
              suggestedAction: true,
              triggeredAt: true,
              resolvedAt: true,
              metadata: true,
            },
          },
        },
      },
    },
  });

  if (!order) {
    return null;
  }

  const repairJobs = await tx.operationalJob.findMany({
    where: {
      sourceShopifyOrderId: order.sourceShopifyOrderId,
      jobType: OperationalJobType.RECONCILIATION,
      payload: { path: ['operation'], equals: CURRENT_STATE_REPAIR_OPERATION },
    },
    select: {
      id: true,
      status: true,
      payload: true,
      startedAt: true,
      completedAt: true,
      failedAt: true,
      createdAt: true,
      errorSummary: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ORDER_INSPECTOR_REPAIR_HISTORY_LIMIT,
  });
  const repairHistory = repairJobs
    .map((job) => {
      const payload = readSafeRepairJobPayload(job.payload);
      if (!payload) {
        return null;
      }
      return {
        jobId: job.id,
        repairSource: payload.repairSource,
        repairTimestamp: (job.completedAt ?? job.failedAt ?? job.startedAt ?? job.createdAt).toISOString(),
        dryRun: payload.dryRun,
        executed: payload.executed,
        status: job.status,
        actorUserId: payload.actorUserId,
        actorEmail: payload.actorEmail,
        errorSummary: summarizeError(job.errorSummary),
      };
    })
    .filter((job): job is NonNullable<typeof job> => Boolean(job))
    .slice(0, ORDER_INSPECTOR_REPAIR_HISTORY_LIMIT);

  const webhookDiagnostic = await getOrderWebhookEventsDiagnostic(order.sourceShopifyOrderId, {
    limit: ORDER_INSPECTOR_WEBHOOK_LIMIT,
  }, tx, order);
  const allocationIds = new Set(order.allocations.map((allocation) => allocation.id));
  const ledgers = order.allocations.flatMap((allocation) =>
    allocation.financeEntries.map((entry) => ({ ...entry, allocationId: allocation.id })),
  );
  const returnRecords = order.allocations.flatMap((allocation) =>
    allocation.returnRecords.map((record) => ({ ...record, allocationId: allocation.id })),
  );
  const refundRecords = order.allocations.flatMap((allocation) =>
    allocation.refundRecords.map((record) => ({ ...record, allocationId: allocation.id })),
  );
  const scopedSignalMap = new Map(
    order.allocations
      .flatMap((allocation) => [
        ...allocation.operationalSignals,
        ...allocation.financeEntries.flatMap((entry) => entry.operationalSignals),
      ])
      .map((signal) => [signal.id, signal]),
  );
  const operationalSignals = Array.from(scopedSignalMap.values())
    .filter((signal) => !signal.allocationId || allocationIds.has(signal.allocationId))
    .sort((left, right) => right.triggeredAt.getTime() - left.triggeredAt.getTime())
    .slice(0, ORDER_INSPECTOR_SIGNAL_LIMIT);
  const isCancelled = isFullOrderCancelled(order);

  const operationalEvidence = [
    {
      type: 'fulfillment',
      source: 'VendorAllocation/Fulfillment',
      recordCount: order.allocations.filter((allocation) =>
        ['fulfilled', 'partially_fulfilled'].includes(normalizeStateToken(allocation.fulfillmentStatus)) ||
        Boolean(allocation.fulfillment?.fulfilledAt),
      ).length,
    },
    {
      type: 'shipment',
      source: 'ShipmentExecution',
      recordCount: order.allocations.reduce((count, allocation) => count + allocation.shipmentExecutions.length, 0),
    },
    {
      type: 'tracking',
      source: 'VendorAllocation/Fulfillment/ShipmentExecution',
      recordCount: order.allocations.filter((allocation) =>
        Boolean(
          allocation.trackingNumber?.trim() ||
          allocation.fulfillment?.trackingNumber?.trim() ||
          allocation.shipmentExecutions.some((execution) => execution.trackingNumber?.trim()),
        ),
      ).length,
    },
    {
      type: 'return_request',
      source: 'ReturnRecord:returnRequestSource=shopify_return_request',
      recordCount: returnRecords.filter((record) => record.returnRequestSource === 'shopify_return_request').length,
    },
    {
      type: 'refund_derived_return',
      source: 'ReturnRecord:refund-derived',
      recordCount: returnRecords.filter((record) => record.returnRequestSource !== 'shopify_return_request').length,
    },
    {
      type: 'refund',
      source: 'RefundRecord',
      recordCount: refundRecords.length,
    },
    {
      type: 'approved_settlement',
      source: 'SettlementApprovalLine',
      recordCount: ledgers.filter((entry) =>
        entry.settlementApprovalLines.some((line) => line.settlementApproval.status === 'APPROVED')).length,
    },
    {
      type: 'payout_batch',
      source: 'PayoutBatchLine',
      recordCount: ledgers.filter((entry) =>
        entry.payoutBatchLines.some((line) => line.payoutBatch.status !== 'CANCELLED')).length,
    },
    {
      type: 'payment',
      source: 'PayoutBatch:paid evidence',
      recordCount: ledgers.filter((entry) =>
        entry.payoutBatchLines.some((line) => line.payoutBatch.status === 'PAID' && Boolean(line.payoutBatch.paidAt))).length,
    },
  ].filter((item) => item.recordCount > 0);
  const conflictReasons = operationalEvidence.map((item) => `${item.type}:${item.recordCount}`);
  const hasOperationalConflict = isCancelled && conflictReasons.length > 0;
  const saleLedgers = ledgers.filter((entry) => normalizeStateToken(entry.entryType) === 'sale');
  const cancelledSaleClosureIncomplete = isCancelled && saleLedgers.some((entry) => !entry.voidedAt);
  // Complete review evidence is independent of the sampled all-status history above.
  // Preserve the original Allocation conflict exclusion for ledger-linked signals.
  const financialSignals = await tx.operationalSignal.findMany({
    where: {
      status: OperationalSignalStatus.ACTIVE,
      sourceArea: { in: [OperationalSignalSourceArea.PAYOUT, OperationalSignalSourceArea.REFUND, OperationalSignalSourceArea.SETTLEMENT] },
      OR: [
        { allocationId: { in: [...allocationIds] } },
        {
          financeLedgerEntryId: { in: ledgers.map((entry) => entry.id) },
          OR: [{ allocationId: null }, { allocationId: { in: [...allocationIds] } }],
        },
      ],
    },
    orderBy: [{ triggeredAt: 'desc' }, { id: 'asc' }],
    select: {
      id: true, allocationId: true, financeLedgerEntryId: true,
      title: true, description: true, suggestedAction: true,
      status: true, severity: true, sourceArea: true,
    },
  });
  const reviewReasons: OrderStateInspectorDiagnostic['financeState']['reviewReasons'] = [];
  if (hasOperationalConflict) reviewReasons.push({
    id: 'cancellation-conflict', kind: 'CANCELLATION_CONFLICT',
    title: 'Cancelled Order has preserved operational or financial evidence',
    description: conflictReasons.join(', '), allocationId: null, ledgerEntryId: null,
  });
  if (cancelledSaleClosureIncomplete) {
    for (const entry of saleLedgers.filter((entry) => !entry.voidedAt)) reviewReasons.push({
      id: `unvoided-sale:${entry.id}`, kind: 'UNVOIDED_SALE',
      title: 'Cancelled Order has an unvoided SALE ledger',
      description: 'Scoped SALE closure is incomplete and requires Finance review.',
      allocationId: entry.allocationId, ledgerEntryId: entry.id,
    });
  }
  if (!isCancelled) {
    for (const entry of ledgers.filter((entry) => entry.payoutStatus === 'HOLD' || ['HELD', 'DISPUTED'].includes(entry.settlementStatus))) reviewReasons.push({
      id: `ledger-hold:${entry.id}`, kind: 'LEDGER_HOLD',
      title: 'Existing ledger hold or dispute',
      description: `Payout status: ${entry.payoutStatus}; Settlement status: ${entry.settlementStatus}. Existing financial guards remain authoritative.`,
      allocationId: entry.allocationId, ledgerEntryId: entry.id,
    });
  }
  for (const signal of financialSignals) reviewReasons.push({
    id: signal.id, kind: 'SIGNAL', title: signal.title, description: signal.description,
    allocationId: signal.allocationId, ledgerEntryId: signal.financeLedgerEntryId,
    status: signal.status, severity: signal.severity, sourceArea: signal.sourceArea,
    suggestedAction: signal.suggestedAction,
  });
  const financeReviewRequired = reviewReasons.length > 0;

  const shippingState = order.allocations.map((allocation) => {
    const blockingExecution = allocation.shipmentExecutions.find((execution) =>
      !['FAILED', 'CANCELLED'].includes(execution.shipmentStatus));
    const blockedReason = isCancelled
      ? 'full_order_cancelled'
      : allocation.cancellationReason
        ? 'allocation_cancelled'
        : allocation.allocationStatus !== 'ACTIVE'
          ? 'allocation_not_active'
          : blockingExecution
            ? 'shipment_record_exists'
            : null;

    return {
      allocationId: allocation.id,
      shipmentRecordCount: allocation.shipmentExecutions.length,
      labelExists: allocation.shipmentExecutions.some((execution) => Boolean(execution.labelUrl)),
      trackingPresent: Boolean(
        allocation.trackingNumber?.trim() ||
        allocation.fulfillment?.trackingNumber?.trim() ||
        allocation.shipmentExecutions.some((execution) => execution.trackingNumber?.trim()),
      ),
      carrier: allocation.carrier?.trim() || allocation.fulfillment?.carrier?.trim() || null,
      providerStatuses: allocation.shipmentExecutions.map((execution) => ({
        provider: execution.provider,
        status: execution.shipmentStatus,
        createdAt: execution.createdAt.toISOString(),
        updatedAt: execution.updatedAt.toISOString(),
      })),
      eligibility: {
        eligibleFromPersistedOrderState: !blockedReason,
        blockedReason,
        scope: 'persisted_order_state_only' as const,
      },
    };
  });

  const assignedVendors = new Map<string, string>();
  for (const allocation of order.allocations) {
    assignedVendors.set(allocation.originalVendor.id, allocation.originalVendor.name);
    assignedVendors.set(allocation.assignedVendor.id, allocation.assignedVendor.name);
  }
  const mappingCounts = new Map<string, number>();
  for (const lineItem of order.lineItems) {
    if (lineItem.originalVendorId) {
      mappingCounts.set(lineItem.originalVendorId, (mappingCounts.get(lineItem.originalVendorId) ?? 0) + 1);
    }
  }

  const projectionReasons = isCancelled
    ? [
      'ShopifyOrder.cancelledAt is the canonical full-order cancellation source.',
      'Raw allocation, fulfillment, and shipping values are preserved as ownership and history; they do not grant operational eligibility.',
    ]
    : ['No persisted ShopifyOrder.cancelledAt value exists.'];
  const conflictProjectionReasons = hasOperationalConflict
    ? operationalEvidence.map((item) => `${item.recordCount} ${item.type} evidence record(s) are persisted.`)
    : ['No fulfillment, shipment, tracking, return, or refund evidence conflicts with cancellation.'];
  const firstAllocation = order.allocations[0] ?? null;
  const actionBlockedReason = isCancelled ? 'full_order_cancelled' : null;
  const activeAllocationExists = order.allocations.some((allocation) =>
    allocation.allocationStatus === 'ACTIVE' && !allocation.cancellationReason);

  let currentStateSummary: string;
  if (order.allocations.length === 0) {
    currentStateSummary = isCancelled
      ? 'This order is cancelled, but no local vendor allocation exists. Current-state repair is required before operational history can be reconciled.'
      : 'This order exists locally, but no vendor allocation was created. Current-state repair is required.';
  } else if (hasOperationalConflict) {
    currentStateSummary = 'This order is cancelled, but existing operational evidence requires review. New operational writes and finance progression are blocked by the full-order cancellation policy.';
  } else if (isCancelled) {
    currentStateSummary = saleLedgers.length > 0 && saleLedgers.every((entry) => Boolean(entry.voidedAt))
      ? 'This order was cancelled before fulfillment. Shipment and tracking actions are blocked, and sale ledger rows are voided.'
      : saleLedgers.length === 0
        ? 'This order was cancelled before fulfillment. Shipment and tracking actions are blocked, and no sale ledger row is present.'
        : 'This order was cancelled before fulfillment, but scoped sale ledger closure is incomplete and requires Finance review.';
  } else {
    currentStateSummary = `This order is active with ${order.allocations.length} vendor allocation(s). Current operational state is derived from persisted allocation, shipping, return, and finance records.`;
  }

  let repairReadiness: OrderStateInspectorDiagnostic['repairReadiness'];
  if (order.allocations.length === 0) {
    repairReadiness = {
      repairNeeded: true,
      repairSupported: true,
      repairClassification: 'current_state_repair_required',
      blockers: ['The local ShopifyOrder exists without a VendorAllocation.'],
      recommendedNextStep: 'Run the admin current-state repair endpoint in dry-run mode, review the summary, then execute explicitly if safe.',
    };
  } else if (hasOperationalConflict) {
    repairReadiness = {
      repairNeeded: false,
      repairSupported: false,
      repairClassification: 'cancellation_conflict_review_required',
      blockers: conflictProjectionReasons,
      recommendedNextStep: 'Review the preserved operational evidence. This inspector does not perform repair or replay.',
    };
  } else if (financeReviewRequired) {
    repairReadiness = {
      repairNeeded: false,
      repairSupported: false,
      repairClassification: 'finance_review_required',
      blockers: ['Persisted finance state requires review.'],
      recommendedNextStep: 'Use the existing Admin Finance workflow to review the scoped ledger and signal evidence.',
    };
  } else {
    repairReadiness = {
      repairNeeded: false,
      repairSupported: false,
      repairClassification: 'no_repair_needed',
      blockers: [],
      recommendedNextStep: 'No repair is indicated by the available persisted evidence.',
    };
  }

  return {
    orderIdentity: {
      localOrderId: order.id,
      shopifyOrderId: order.sourceShopifyOrderId,
      orderNumber: order.sourceShopifyOrderNumber,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      shopifyCreatedAt: toIsoString(order.shopifyCreatedAt),
      vendors: Array.from(assignedVendors, ([vendorId, vendorName]) => ({ vendorId, vendorName })),
    },
    shopifyState: {
      source: 'persisted_local_truth',
      financialStatus: order.financialStatus,
      cancelledAt: toIsoString(order.cancelledAt),
      cancelReason: order.cancelReason,
      currency: order.currency,
      lineItemCount: order.lineItems.length,
      mappedLineItemCount: order.lineItems.filter((lineItem) => Boolean(lineItem.originalVendorId)).length,
      unmappedLineItemCount: order.lineItems.filter((lineItem) => !lineItem.originalVendorId).length,
      vendorMapping: Array.from(mappingCounts, ([vendorId, lineItemCount]) => ({ vendorId, lineItemCount })),
    },
    localOrderState: {
      exists: true,
      allocationCount: order.allocations.length,
      isCancelled,
      hasOperationalConflict,
    },
    allocations: order.allocations.map((allocation) => ({
      allocationId: allocation.id,
      originalVendor: { vendorId: allocation.originalVendor.id, vendorName: allocation.originalVendor.name },
      assignedVendor: { vendorId: allocation.assignedVendor.id, vendorName: allocation.assignedVendor.name },
      allocationStatus: allocation.allocationStatus,
      fulfillmentStatus: allocation.fulfillmentStatus,
      shippingStatus: allocation.shippingStatus,
      cancellationReason: allocation.cancellationReason,
      trackingPresent: Boolean(allocation.trackingNumber?.trim() || allocation.fulfillment?.trackingNumber?.trim()),
      carrierPresent: Boolean(allocation.carrier?.trim() || allocation.fulfillment?.carrier?.trim()),
      createdAt: allocation.createdAt.toISOString(),
      updatedAt: allocation.updatedAt.toISOString(),
    })),
    shippingState,
    returnRefundState: {
      returnRequests: returnRecords
        .filter((record) => record.returnRequestSource === 'shopify_return_request')
        .map((record) => ({
          id: record.id,
          allocationId: record.allocationId,
          vendorId: record.ownerVendorId,
          sourceType: 'shopify_return_request' as const,
          sourceShopifyReturnId: record.sourceShopifyReturnId,
          status: record.status,
          requestedAt: toIsoString(record.requestCreatedAt),
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
        })),
      refundDerivedReturns: returnRecords
        .filter((record) => record.returnRequestSource !== 'shopify_return_request')
        .map((record) => ({
          id: record.id,
          allocationId: record.allocationId,
          vendorId: record.ownerVendorId,
          sourceType: 'shopify_refund_derived' as const,
          sourceShopifyRefundId: record.sourceShopifyRefundId,
          status: record.status,
          requestedAt: toIsoString(record.requestCreatedAt),
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
        })),
      refundRecords: refundRecords.map((record) => ({
        id: record.id,
        allocationId: record.allocationId,
        sourceShopifyRefundId: record.sourceShopifyRefundId,
        status: record.status,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
      })),
    },
    financeState: {
      ledgerCount: ledgers.length,
      saleLedgerCount: saleLedgers.length,
      ledgers: ledgers.map((entry) => ({
        id: entry.id,
        allocationId: entry.allocationId,
        vendorId: entry.vendorId,
        entryType: entry.entryType,
        payoutStatus: entry.payoutStatus,
        settlementStatus: entry.settlementStatus,
        voidedAt: toIsoString(entry.voidedAt),
        voidReason: entry.voidReason,
        approvedSettlementPresent: entry.settlementApprovalLines.some((line) => line.settlementApproval.status === 'APPROVED'),
        payoutBatchPresent: entry.payoutBatchLines.length > 0,
        paidEvidencePresent: entry.payoutBatchLines.some((line) => line.payoutBatch.status === 'PAID' && Boolean(line.payoutBatch.paidAt)),
        createdAt: entry.createdAt.toISOString(),
        updatedAt: entry.updatedAt.toISOString(),
      })),
      financeReviewRequired,
      reviewEvaluation: 'COMPLETE',
      reviewReasons,
      events: order.financeEvents.slice(0, ORDER_INSPECTOR_FINANCE_EVENT_LIMIT).map((event) => ({
        id: event.id,
        vendorId: event.vendorId,
        ledgerEntryId: event.financeLedgerEntryId,
        eventType: event.eventType,
        amountMinor: event.amountMinor,
        currency: event.currency,
        createdAt: event.createdAt.toISOString(),
      })),
    },
    operationalSignals: operationalSignals.map((signal) => ({
      id: signal.id,
      allocationId: signal.allocationId,
      financeLedgerEntryId: signal.financeLedgerEntryId,
      type: signal.type,
      severity: signal.severity,
      status: signal.status,
      sourceArea: signal.sourceArea,
      title: signal.title,
      description: signal.description,
      suggestedAction: signal.suggestedAction,
      triggeredAt: signal.triggeredAt.toISOString(),
      resolvedAt: toIsoString(signal.resolvedAt),
      metadata: sanitizeSignalMetadata(signal.metadata),
    })),
    webhookHistory: (webhookDiagnostic?.webhookEvents ?? []).map((event) => ({
      webhookEventId: event.webhookEventId,
      topic: event.topic,
      status: event.status,
      receivedAt: event.receivedAt,
      processedAt: event.processedAt,
      errorMessage: summarizeError(event.errorMessage),
      shopifyOrderId: event.safeOrder.shopifyOrderId,
      shopifyOrderNumber: event.safeOrder.shopifyOrderNumber,
      webhookId: event.webhookId,
      payloadAvailable: event.hasRawPayload,
    })),
    repairHistory,
    projectionExplanation: {
      orderStatus: {
        label: isCancelled ? 'Cancelled' : 'Active',
        reasons: projectionReasons,
      },
      fulfillment: {
        label: isCancelled && !hasOperationalConflict
          ? 'Fulfillment not required'
          : firstAllocation?.fulfillmentStatus?.trim() || 'Unknown',
        reasons: hasOperationalConflict ? conflictProjectionReasons : projectionReasons,
      },
      shipment: {
        label: isCancelled && !hasOperationalConflict
          ? 'Shipment not required'
          : firstAllocation?.shippingStatus?.trim() || 'Unknown',
        reasons: hasOperationalConflict ? conflictProjectionReasons : projectionReasons,
      },
      tracking: {
        label: isCancelled && !hasOperationalConflict
          ? 'Tracking not required'
          : shippingState.some((state) => state.trackingPresent) ? 'Tracking recorded' : 'Tracking pending',
        reasons: hasOperationalConflict ? conflictProjectionReasons : projectionReasons,
      },
      finance: {
        label: financeReviewRequired ? 'Review required' : isCancelled ? 'Sale voided' : 'Current ledger state',
        reasons: financeReviewRequired
          ? reviewReasons.map((reason) => `${reason.title}: ${reason.description}`)
          : saleLedgers.length > 0 && saleLedgers.every((entry) => Boolean(entry.voidedAt))
            ? ['All scoped sale ledger rows are voided.']
            : ['No persisted finance review requirement was found.'],
      },
      cancellationConflict: {
        active: hasOperationalConflict,
        reasons: conflictProjectionReasons,
      },
      operationalEvidence,
      queueState: {
        included: !isCancelled && activeAllocationExists,
        reasons: isCancelled
          ? ['Full-cancelled orders are excluded from active operational queues.']
          : activeAllocationExists
            ? ['At least one active allocation remains operational.']
            : ['No active allocation is available for operational queues.'],
      },
      actions: ['create_shipment', 'update_tracking', 'vendor_reject', 'allocation_split', 'vendor_integration_write'].map((action) => {
        const available = action === 'create_shipment'
          ? shippingState.some((state) => state.eligibility.eligibleFromPersistedOrderState)
          : !isCancelled && activeAllocationExists;
        return {
          action,
          available,
          blockedReason: available
            ? null
            : actionBlockedReason ?? (action === 'create_shipment'
              ? shippingState.find((state) => state.eligibility.blockedReason)?.eligibility.blockedReason ?? 'no_active_allocation'
              : 'no_active_allocation'),
        };
      }),
    },
    currentStateSummary,
    repairReadiness,
    limits: {
      webhookHistory: ORDER_INSPECTOR_WEBHOOK_LIMIT,
      operationalSignals: ORDER_INSPECTOR_SIGNAL_LIMIT,
      financeEvents: ORDER_INSPECTOR_FINANCE_EVENT_LIMIT,
      repairHistory: ORDER_INSPECTOR_REPAIR_HISTORY_LIMIT,
    },
  };
}

export async function getOrderAddressHistoryDiagnostic(orderNumber: string) {
  const normalized = normalizeDiagnosticOrderNumber(orderNumber);
  const order = await prisma.shopifyOrder.findFirst({
    where: {
      OR: [
        {
          sourceShopifyOrderNumber: {
            in: [normalized.plain, normalized.hash],
          },
        },
        {
          sourceShopifyOrderId: normalized.plain,
        },
      ],
    },
    select: {
      id: true,
      sourceShopifyOrderId: true,
      sourceShopifyOrderNumber: true,
      shippingAddress: true,
      shippingCity: true,
      shippingDistrict: true,
      shippingPostcode: true,
      shippingCountry: true,
    },
  });

  if (!order) {
    return null;
  }

  const webhookEvents = await prisma.webhookEvent.findMany({
    where: {
      AND: [
        {
          topic: {
            startsWith: 'orders/',
          },
        },
        {
          OR: [
            { shopifyOrderId: order.id },
            { rawPayload: { contains: order.sourceShopifyOrderId } },
            { rawPayload: { contains: order.sourceShopifyOrderNumber } },
            { rawPayload: { contains: order.sourceShopifyOrderNumber.replace(/^#/, '') } },
          ],
        },
      ],
    },
    orderBy: [
      {
        receivedAt: 'asc',
      },
    ],
    select: {
      id: true,
      topic: true,
      receivedAt: true,
      processedAt: true,
      shopifyOrderId: true,
      rawPayload: true,
    },
  });

  const timeline = webhookEvents
    .filter((event) => isOrderAddressHistoryTopic(event.topic))
    .map((event) => {
      const payload = parseDiagnosticPayload(event.rawPayload);
      const shippingAddress = readDiagnosticRecord(payload?.shipping_address);
      const billingAddress = readDiagnosticRecord(payload?.billing_address);
      return {
        webhookEventId: event.id,
        topic: event.topic,
        receivedAt: event.receivedAt.toISOString(),
        processedAt: toIsoString(event.processedAt),
        linkedToOrder: event.shopifyOrderId === order.id,
        payloadMatchesOrder: payloadMatchesOrder(payload, order),
        shipping_address: readSafeAddressHistoryFields(shippingAddress),
        billing_address: readSafeAddressHistoryFields(billingAddress),
      };
    })
    .filter((event) => event.linkedToOrder || event.payloadMatchesOrder);

  const firstCreate = timeline.find((event) => event.topic === 'orders/create') ?? null;
  const latestUpdate = [...timeline].reverse().find((event) => event.topic !== 'orders/create') ?? null;
  const currentPersistedOrder = {
    shippingAddress: order.shippingAddress,
    shippingCity: order.shippingCity,
    shippingDistrict: order.shippingDistrict,
    shippingPostcode: order.shippingPostcode,
    shippingCountry: order.shippingCountry,
  };
  const addressChangedAfterCreate = Boolean(
    firstCreate &&
      latestUpdate &&
      !addressHistoryFieldsEqual(firstCreate.shipping_address, latestUpdate.shipping_address),
  );
  const persistedMatchesLatestWebhook = latestUpdate
    ? currentPersistedShippingFieldsMatchWebhook(currentPersistedOrder, latestUpdate.shipping_address)
    : false;
  const persistedMatchesFirstCreate = firstCreate
    ? currentPersistedShippingFieldsMatchWebhook(currentPersistedOrder, firstCreate.shipping_address)
    : false;
  const ordersUpdatedExists = timeline.some((event) => event.topic === 'orders/updated');

  return {
    ok: true,
    orderNumber: order.sourceShopifyOrderNumber,
    orderId: order.id,
    shopifyOrderId: order.sourceShopifyOrderId,
    timeline: timeline.map(({ linkedToOrder, payloadMatchesOrder: _payloadMatchesOrder, ...event }) => event),
    comparison: {
      firstCreate: {
        shipping_address: firstCreate?.shipping_address ?? null,
      },
      latestUpdate: {
        shipping_address: latestUpdate?.shipping_address ?? null,
      },
      currentPersistedOrder,
    },
    derived: {
      addressChangedAfterCreate,
      ordersUpdatedExists,
      persistedMatchesLatestWebhook,
      likelyRootCause: deriveAddressHistoryRootCause({
        firstCreateShipping: firstCreate?.shipping_address ?? null,
        latestUpdateShipping: latestUpdate?.shipping_address ?? null,
        ordersUpdatedExists,
        addressChangedAfterCreate,
        persistedMatchesLatestWebhook,
        persistedMatchesFirstCreate,
      }),
    },
  };
}

function normalizeOrderLookup(value: string) {
  const trimmed = value.trim();
  return {
    raw: trimmed,
    number: trimmed.startsWith('#') ? trimmed : `#${trimmed}`,
  };
}

function getPayloadOrderHint(payload: Record<string, unknown> | null) {
  const orderId = getStringField(payload, 'order_id');
  const orderNumber = getStringField(payload, 'order_number');
  const name = getStringField(payload, 'name');
  const orderObject = payload?.order && typeof payload.order === 'object' && !Array.isArray(payload.order)
    ? (payload.order as Record<string, unknown>)
    : null;
  const nestedOrderId = getStringField(orderObject, 'id');
  const nestedOrderGid = getStringField(orderObject, 'admin_graphql_api_id');

  return orderId ?? nestedOrderId ?? nestedOrderGid ?? orderNumber ?? name;
}

export async function getReturnVisibilityDiagnostic(query: string): Promise<ReturnVisibilityDiagnostic> {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return readReturnVisibilityDiagnostic(tx, query);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

async function readReturnVisibilityDiagnostic(tx: Prisma.TransactionClient, query: string): Promise<ReturnVisibilityDiagnostic> {
  const lookup = normalizeOrderLookup(query);
  const localOrder = await tx.shopifyOrder.findFirst({
    where: {
      OR: [
        { sourceShopifyOrderId: lookup.raw },
        { sourceShopifyOrderNumber: lookup.raw },
        { sourceShopifyOrderNumber: lookup.number },
      ],
    },
    include: {
      allocations: {
        include: {
          lineItems: {
            include: {
              shopifyOrderLineItem: true,
            },
          },
          returnRecords: true,
          refundRecords: true,
          financeEntries: true,
        },
        orderBy: {
          createdAt: 'asc',
        },
      },
    },
  });

  const matchingWebhookEvents = [];
  for (let offset = 0;; offset += 250) {
  const batch = await tx.webhookEvent.findMany({
    where: {
      topic: {
        startsWith: 'returns/',
      },
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: 250, skip: offset,
  });
  matchingWebhookEvents.push(...batch
    .map((event) => {
      const payload = parsePayloadForHints(event.rawPayload);
      const payloadOrderHint = getPayloadOrderHint(payload);
      const affected = inferAffectedEntities({ topic: event.topic, rawPayload: event.rawPayload });
      const matchesOrder =
        localOrder?.id && event.shopifyOrderId === localOrder.id
          ? true
          : [payloadOrderHint, affected.shopifyOrderId, affected.shopifyOrderNumber]
              .filter((value): value is string => Boolean(value))
              .some((value) => value === lookup.raw || value === lookup.number || value.endsWith(`/${lookup.raw}`));

      return {
        event,
        payload,
        payloadOrderHint,
        affected,
        matchesOrder,
      };
    })
    .filter((entry) => entry.matchesOrder));
    if (batch.length < 250) break;
  }

  const allocations = localOrder?.allocations ?? [];
  const returnRecords = allocations.flatMap((allocation) =>
    allocation.returnRecords.map((record) => ({
      id: record.id,
      vendorAllocationId: allocation.id,
      vendorId: allocation.assignedVendorId,
      sourceShopifyReturnId: record.sourceShopifyReturnId,
      sourceShopifyReturnGid: record.sourceShopifyReturnGid,
      sourceShopifyLineItemId: record.sourceShopifyLineItemId,
      status: record.status,
      returnRequestSource: record.returnRequestSource,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    })),
  );
  const financeLedger = allocations.flatMap((allocation) =>
    allocation.financeEntries.map((entry) => ({
      id: entry.id,
      vendorId: entry.vendorId,
      vendorAllocationId: entry.vendorAllocationId,
      entryType: entry.entryType,
      amount: String(entry.amount),
      payoutStatus: entry.payoutStatus,
    })),
  );
  const returnsRequestWebhookFound = matchingWebhookEvents.some((entry) => entry.event.topic === 'returns/request');
  const failedReturnsRequestWebhookFound = matchingWebhookEvents.some(
    (entry) => entry.event.topic === 'returns/request' && entry.event.status === 'FAILED',
  );
  const mappingIssueLikely = matchingWebhookEvents.some((entry) =>
    (entry.event.errorMessage ?? '').toLowerCase().includes('mapping') ||
    (entry.event.errorMessage ?? '').toLowerCase().includes('allocation') ||
    (entry.event.errorMessage ?? '').toLowerCase().includes('seller_info'),
  );

  return {
    query: lookup.raw,
    localOrder: {
      found: Boolean(localOrder),
      id: localOrder?.id ?? null,
      sourceShopifyOrderId: localOrder?.sourceShopifyOrderId ?? null,
      sourceShopifyOrderNumber: localOrder?.sourceShopifyOrderNumber ?? null,
      allocationCount: allocations.length,
    },
    allocations: allocations.map((allocation) => ({
      id: allocation.id,
      vendorId: allocation.assignedVendorId,
      originalVendorId: allocation.originalVendorId,
      assignedVendorId: allocation.assignedVendorId,
      lineItems: allocation.lineItems.map((lineItem) => ({
        sourceLineItemId: lineItem.shopifyOrderLineItem.sourceLineItemId,
        sku: lineItem.shopifyOrderLineItem.sku,
        title: lineItem.shopifyOrderLineItem.title,
        quantity: lineItem.quantity,
      })),
    })),
    returnRecords,
    webhookEvents: matchingWebhookEvents.map((entry) => ({
      id: entry.event.id,
      topic: entry.event.topic,
      status: entry.event.status,
      receivedAt: entry.event.receivedAt.toISOString(),
      processedAt: toIsoString(entry.event.processedAt),
      errorSummary: summarizeError(entry.event.errorMessage),
      shopifyReturnId: entry.affected.shopifyReturnId,
      payloadOrderHint: entry.payloadOrderHint,
      payloadAvailable: Boolean(entry.event.rawPayload),
    })),
    financeLedger,
    findings: {
      localAllocationFound: allocations.length > 0,
      returnsRequestWebhookFound,
      failedReturnsRequestWebhookFound,
      returnRecordFound: returnRecords.length > 0,
      refundLedgerFound: financeLedger.some((entry) => normalizeEntryType(entry.entryType) === 'refund'),
      mappingIssueLikely,
      productionRepairNeeded: returnsRequestWebhookFound && returnRecords.length === 0,
    },
  };
}

export async function listSyncDiagnostics(): Promise<SyncDiagnosticsResponse> {
  const [failedWebhookEvents, fulfillmentFailures] = await Promise.all([
    prisma.webhookEvent.findMany({
      where: {
        status: 'FAILED',
      },
      include: {
        shopifyOrder: {
          select: {
            sourceShopifyOrderId: true,
          },
        },
      },
      orderBy: {
        receivedAt: 'desc',
      },
    }),
    prisma.fulfillment.findMany({
      where: {
        syncStatus: 'fulfillment_sync_failed',
      },
      include: {
        vendorAllocation: {
          include: {
            order: {
              select: {
                sourceShopifyOrderId: true,
              },
            },
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    }),
  ]);

  const webhookItems: SyncDiagnosticItem[] = failedWebhookEvents.map((event) => ({
    id: `webhook-${event.id}`,
    type: 'webhook_ingestion_failure',
    severity: detectWebhookFailureSeverity(event.errorMessage),
    title: 'Webhook ingestion needs attention',
    description: event.errorMessage ?? 'Webhook event failed during verification or ingestion.',
    relatedWebhookEventId: event.id,
    relatedShopifyOrderId: event.sourceShopifyOrderId ?? event.shopifyOrder?.sourceShopifyOrderId ?? null,
    relatedAllocationId: null,
    status: event.status,
    createdAt: event.receivedAt.toISOString(),
  }));

  const fulfillmentItems: SyncDiagnosticItem[] = fulfillmentFailures.map((fulfillment) => ({
    id: `fulfillment-${fulfillment.id}`,
    type: 'fulfillment_sync_failed',
    severity: 'warning',
    title: 'Fulfillment sync failed',
    description: fulfillment.errorMessage ?? 'Shopify fulfillment tracking sync failed.',
    relatedWebhookEventId: null,
    relatedShopifyOrderId: fulfillment.vendorAllocation.order.sourceShopifyOrderId,
    relatedAllocationId: fulfillment.vendorAllocationId,
    status: fulfillment.syncStatus ?? 'fulfillment_sync_failed',
    createdAt: fulfillment.updatedAt.toISOString(),
  }));

  const items = [...webhookItems, ...fulfillmentItems].sort((a, b) => {
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return {
    items,
  };
}

type ReplayPayloadResult =
  | {
      ok: true;
      payload: Record<string, unknown>;
    }
  | {
      ok: false;
      message: string;
    };

function parseStoredPayload(rawPayload: string | null): ReplayPayloadResult {
  if (!rawPayload) {
    return {
      ok: false,
      message: 'Webhook payload is not available for replay',
    };
  }

  try {
    return {
      ok: true,
      payload: JSON.parse(rawPayload) as Record<string, unknown>,
    };
  } catch {
    return {
      ok: false,
      message: 'Stored webhook payload is not valid JSON and cannot be replayed.',
    };
  }
}

async function markWebhookProcessing(eventId: string) {
  await prisma.webhookEvent.update({
    where: { id: eventId },
    data: {
      status: 'PROCESSING',
      errorMessage: null,
    },
  });
}

async function markWebhookFailed(eventId: string, message: string) {
  await prisma.webhookEvent.update({
    where: { id: eventId },
    data: {
      status: 'FAILED',
      errorMessage: message,
    },
  });
}

async function markWebhookProcessed(eventId: string) {
  await prisma.webhookEvent.update({
    where: { id: eventId },
    data: {
      status: 'PROCESSED',
      processedAt: new Date(),
      errorMessage: null,
    },
  });
}

async function processWebhookEvent(
  env: AppEnv,
  event: WebhookEvent,
  payload: Record<string, unknown>,
  executionContext?: OrdersCreateFencedExecutionContext,
  scheduleOrdersCreateRetry = true,
): Promise<WebhookReplayResponse> {
  if (event.topic === 'orders/create') {
    const typedPayload = payload as ShopifyOrdersCreateWebhookPayload;
    const processingService = createOrdersCreateProcessingService({
      env,
      shopifyAdminService: createShopifyAdminService(env),
      logger: {
        warn(context, message) {
          console.warn(`[diagnostics] ${message}`, context);
        },
      },
      propagateProcessingExceptions: true,
    });
    let ingestionResult;
    try {
      ingestionResult = await processingService.process({
        event,
        payload: typedPayload,
        mode: 'missing_order_only',
        executionContext,
      });
    } catch (error) {
      if (executionContext && !executionContext.signal.aborted) {
        const failure = classifyOrderIngestionException(error);
        if (failure.failureDisposition === 'RETRYABLE' && scheduleOrdersCreateRetry) {
          await finalizeRetryableOrdersCreateFailureWithState(executionContext, error);
        } else {
          await finalizeTerminalOrdersCreateFailure(executionContext, error);
        }
      }
      throw error;
    }

    if (!ingestionResult.ok && executionContext) {
      if (ingestionResult.failureDisposition === 'RETRYABLE' && scheduleOrdersCreateRetry) {
        await finalizeRetryableOrdersCreateFailureWithState(executionContext, new Error(ingestionResult.error));
      } else {
        await finalizeTerminalOrdersCreateFailure(executionContext, new Error(ingestionResult.error));
      }
    } else if (!ingestionResult.ok) {
      await markWebhookFailed(event.id, ingestionResult.error);
    }

    return ingestionResult.ok
      ? {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          shopifyOrderId: ingestionResult.shopifyOrderId,
          allocationCount: ingestionResult.allocationCount,
        }
      : {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          message: ingestionResult.error,
        };
  }

  if (event.topic === 'refunds/create') {
    const typedPayload = payload as ShopifyRefundsCreateWebhookPayload;
    const sourceShopifyOrderId = typedPayload.order_id !== undefined && typedPayload.order_id !== null
      ? String(typedPayload.order_id)
      : '';
    const sourceShopifyRefundId = typedPayload.id !== undefined && typedPayload.id !== null
      ? String(typedPayload.id)
      : '';
    if (!sourceShopifyOrderId || !sourceShopifyRefundId) {
      const message = 'Stored refunds/create payload did not include an order and refund id.';
      await markWebhookFailed(event.id, message);
      return {
        ok: true,
        topic: event.topic,
        action: 'received_needs_attention',
        processingStatus: 'needs_attention',
        message,
      };
    }

    let canonicalRefunds;
    try {
      canonicalRefunds = await createShopifyAdminService(env).fetchCanonicalRefundsForOrder(sourceShopifyOrderId);
    } catch {
      canonicalRefunds = null;
    }
    if (!canonicalRefunds || canonicalRefunds.refunds.length === 0) {
      const message = 'Canonical Shopify refund verification is unavailable.';
      await markWebhookFailed(event.id, message);
      return {
        ok: true,
        topic: event.topic,
        action: 'received_needs_attention',
        processingStatus: 'needs_attention',
        message,
      };
    }
    const monetaryEvidence = classifyCanonicalRefundMonetaryEvidence(canonicalRefunds);
    const refundEvidence = findCanonicalRefundItemEvidence(monetaryEvidence, sourceShopifyRefundId);
    if (isRefundEvidenceBlocked(monetaryEvidence) || !refundEvidence) {
      const message = `Canonical Shopify refund verification blocked: ${monetaryEvidence.reasonCode}.`;
      await markWebhookFailed(event.id, message);
      return {
        ok: true,
        topic: event.topic,
        action: 'received_needs_attention',
        processingStatus: 'needs_attention',
        reasonCode: monetaryEvidence.reasonCode,
        message,
      };
    }
    if (refundEvidence.classification === REFUND_MONETARY_CLASSIFICATIONS.zeroValueVoid) {
      await markWebhookProcessed(event.id);
      return {
        ok: true,
        topic: event.topic,
        action: 'accepted',
        processingStatus: 'processed',
        shopifyOrderId: sourceShopifyOrderId,
        refundAllocationCount: 0,
        refundClassification: refundEvidence.classification,
        reasonCode: refundEvidence.reasonCode,
      };
    }
    if (refundEvidence.classification !== REFUND_MONETARY_CLASSIFICATIONS.monetaryRefund) {
      const message = `Canonical Shopify refund verification blocked: ${refundEvidence.reasonCode}.`;
      await markWebhookFailed(event.id, message);
      return {
        ok: true,
        topic: event.topic,
        action: 'received_needs_attention',
        processingStatus: 'needs_attention',
        reasonCode: refundEvidence.reasonCode,
        message,
      };
    }

    const canonicalRefund = canonicalRefunds.refunds.find(
      (refund) => refund.sourceShopifyRefundId === sourceShopifyRefundId,
    );
    if (!canonicalRefund) {
      const message = 'Canonical Shopify refund evidence is unavailable for the verified refund.';
      await markWebhookFailed(event.id, message);
      return {
        ok: true,
        topic: event.topic,
        action: 'received_needs_attention',
        processingStatus: 'needs_attention',
        message,
      };
    }

    const ingestionResult = await ingestVerifiedShopifyRefund({
      event,
      payload: typedPayload,
      monetaryEvidence: refundEvidence,
      canonicalEvidence: buildCanonicalRefundEvidenceTransport({
        collection: canonicalRefunds,
        refund: canonicalRefund,
        monetaryEvidence: refundEvidence,
      }),
      canonicalFinancialStatus: canonicalRefunds.displayFinancialStatus,
    });

    return ingestionResult.ok
      ? {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          shopifyOrderId: ingestionResult.shopifyOrderId,
          refundAllocationCount: ingestionResult.refundAllocationCount,
        }
      : {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          message: ingestionResult.error,
        };
  }

  if (event.topic === 'returns/request') {
    const ingestionResult = await ingestReturnRequestWebhook(env, {
      event,
      payload: payload as ReturnLifecycleWebhookPayload,
    });

    return ingestionResult.ok
      ? {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          affectedRecordCount: ingestionResult.affectedRecordCount,
        }
      : {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          message: ingestionResult.error,
        };
  }

  if (
    event.topic === 'returns/approve' ||
    event.topic === 'returns/decline' ||
    event.topic === 'returns/close' ||
    event.topic === 'returns/cancel'
  ) {
    const ingestionResult = await applyReturnLifecycleStatusWebhook(env, event.topic, {
      event,
      payload: payload as ReturnLifecycleWebhookPayload,
    });

    return ingestionResult.ok
      ? {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          affectedRecordCount: ingestionResult.affectedRecordCount,
        }
      : {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          message: ingestionResult.error,
        };
  }

  if (
    event.topic === 'fulfillments/create' ||
    event.topic === 'fulfillments/update' ||
    event.topic === 'fulfillment_events/create' ||
    event.topic === 'fulfillment_orders/cancelled'
  ) {
    const ingestionResult = await ingestFulfillmentWebhook(env, {
      event,
      payload: payload as FulfillmentWebhookPayload,
      topic: event.topic as FulfillmentWebhookTopic,
    });

    return ingestionResult.ok
      ? {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          shopifyOrderId: ingestionResult.shopifyOrderId,
          affectedAllocationCount: ingestionResult.affectedAllocationCount,
        }
      : {
          ok: true,
          topic: event.topic,
          action: ingestionResult.action,
          processingStatus: ingestionResult.processingStatus,
          message: ingestionResult.error,
        };
  }

  return {
    ok: true,
    topic: event.topic,
    action: 'not_recoverable',
    processingStatus: 'needs_attention',
    message: `Replay/recover is not supported for topic ${event.topic}.`,
  };
}

export const __diagnosticsWebhookProcessingTesting = {
  processWebhookEvent,
};

async function getWebhookStatus(webhookEventId: string) {
  const event = await prisma.webhookEvent.findUnique({
    where: {
      id: webhookEventId,
    },
    select: {
      status: true,
      errorMessage: true,
    },
  });

  return {
    afterStatus: event?.status ?? null,
    errorSummary: summarizeError(event?.errorMessage),
  };
}

function buildBlockedReplayResponse(input: {
  event: Pick<WebhookEvent, 'id' | 'topic' | 'status'> | null;
  action: 'replay' | 'recover';
  reason: string;
}) {
  return {
    ok: false,
    topic: input.event?.topic ?? 'unknown',
    webhookEventId: input.event?.id,
    action: input.action,
    beforeStatus: input.event?.status ?? null,
    afterStatus: input.event?.status ?? null,
    replayStatus: input.action === 'replay' ? 'not_replayable' : undefined,
    recoveryStatus: input.action === 'recover' ? 'not_recoverable' : undefined,
    processingStatus: 'not_recoverable',
    skippedReason: input.reason,
    message: input.reason,
  } satisfies WebhookReplayResponse;
}

async function createDiagnosticsOperationalJob(input: {
  jobType: 'replay' | 'recovery';
  webhookEventId: string;
  payloadRef: string | null;
  sourceShopifyOrderId?: string | null;
}) {
  try {
    return await createOperationalJob({
      jobType: input.jobType,
      webhookEventId: input.webhookEventId,
      payloadRef: input.payloadRef,
      sourceShopifyOrderId: input.sourceShopifyOrderId ?? null,
      priority: 10,
    });
  } catch {
    return null;
  }
}

async function markDiagnosticsJobCompleted(jobId: string | null | undefined) {
  try {
    await markOperationalJobCompleted(jobId);
  } catch {
    // Diagnostics action execution remains canonical; job persistence is retry metadata only.
  }
}

async function markDiagnosticsJobFailed(jobId: string | null | undefined, error: unknown) {
  try {
    await markOperationalJobFailed(jobId, error);
  } catch {
    // Diagnostics action execution remains canonical; job persistence is retry metadata only.
  }
}

async function markDiagnosticsJobProcessing(jobId: string | null | undefined) {
  try {
    await markOperationalJobProcessing(jobId);
  } catch {
    // Diagnostics action execution remains canonical; job persistence is retry metadata only.
  }
}

function buildBlockedOperationalJobRetry(input: {
  jobId?: string;
  webhookEventId?: string | null;
  jobStatus?: string | null;
  reason: string;
}): OperationalJobRetryResponse {
  return {
    ok: false,
    operationalJobId: input.jobId,
    webhookEventId: input.webhookEventId ?? null,
    jobStatus: input.jobStatus ?? null,
    retryStatus: 'not_retryable',
    processingStatus: 'not_retryable',
    skippedReason: input.reason,
    message: input.reason,
  };
}

export async function replayWebhookEvent(
  env: AppEnv,
  webhookEventId: string,
): Promise<
  | { ok: false; statusCode: 404 | 409; response: WebhookReplayResponse }
  | { ok: true; response: WebhookReplayResponse }
> {
  const event = await prisma.webhookEvent.findUnique({
    where: {
      id: webhookEventId,
    },
  });

  if (!event) {
    return {
      ok: false,
      statusCode: 404,
      response: buildBlockedReplayResponse({
        event: null,
        action: 'replay',
        reason: 'Webhook event not found.',
      }),
    };
  }

  const replayBlockedReason = getReplayBlockedReason(event);
  if (replayBlockedReason) {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedReplayResponse({
        event,
        action: 'replay',
        reason: replayBlockedReason,
      }),
    };
  }

  const parsedPayload = parseStoredPayload(event.rawPayload);
  if (!parsedPayload.ok) {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedReplayResponse({
        event,
        action: 'replay',
        reason: parsedPayload.message,
      }),
    };
  }

  const beforeStatus = event.status;
  const operationalJob = await createDiagnosticsOperationalJob({
    jobType: 'replay',
    webhookEventId: event.id,
    payloadRef: event.payloadHash,
  });
  await markDiagnosticsJobProcessing(operationalJob?.id);
  let response: WebhookReplayResponse;
  try {
    response = await processWebhookEvent(env, event, parsedPayload.payload);
  } catch (error) {
    await markDiagnosticsJobFailed(operationalJob?.id, error);
    throw error;
  }
  const { afterStatus, errorSummary } = await getWebhookStatus(event.id);
  const replayStatus: WebhookReplayResponse['replayStatus'] =
    response.processingStatus === 'processed' ? 'replayed' : 'failed';
  if (replayStatus === 'replayed') {
    await markDiagnosticsJobCompleted(operationalJob?.id);
  } else {
    await markDiagnosticsJobFailed(operationalJob?.id, response.message ?? errorSummary ?? 'Replay did not complete.');
  }

  return {
    ok: true,
    response: {
      ...response,
      webhookEventId: event.id,
      beforeStatus,
      afterStatus,
      replayStatus,
      errorSummary,
    },
  };
}

export async function retryOperationalJob(
  env: AppEnv,
  operationalJobId: string,
): Promise<
  | { ok: false; statusCode: 404 | 409; response: OperationalJobRetryResponse }
  | { ok: true; response: OperationalJobRetryResponse }
> {
  const job = await prisma.operationalJob.findUnique({
    where: { id: operationalJobId },
    include: {
      webhookEvent: true,
    },
  });

  if (!job) {
    return {
      ok: false,
      statusCode: 404,
      response: buildBlockedOperationalJobRetry({
        jobId: operationalJobId,
        reason: 'Operational job not found.',
      }),
    };
  }

  if (job.status === 'COMPLETED') {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: 'Completed operational jobs are not retryable.',
      }),
    };
  }

  if (job.status === 'PROCESSING' || job.status === 'RETRYING') {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: 'Operational job is already processing.',
      }),
    };
  }

  if (!job.webhookEvent) {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: 'Only webhook-linked operational jobs can be retried by this endpoint.',
      }),
    };
  }

  if (job.webhookEvent.topic === 'orders/create') {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: 'OperationalJob is diagnostic metadata for orders/create. Use explicit webhook recovery or Current-State Repair.',
      }),
    };
  }

  const replayBlockedReason = getReplayBlockedReason(job.webhookEvent);
  const recoverBlockedReason = getRecoverBlockedReason(job.webhookEvent);
  if (replayBlockedReason && recoverBlockedReason) {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: recoverBlockedReason,
      }),
    };
  }

  const parsedPayload = parseStoredPayload(job.webhookEvent.rawPayload);
  if (!parsedPayload.ok) {
    return {
      ok: false,
      statusCode: 409,
      response: buildBlockedOperationalJobRetry({
        jobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: job.status,
        reason: parsedPayload.message,
      }),
    };
  }

  await markOperationalJobRetrying(job.id);
  await markWebhookProcessing(job.webhookEvent.id);

  let response: WebhookReplayResponse;
  try {
    response = await processWebhookEvent(env, job.webhookEvent, parsedPayload.payload);
  } catch (error) {
    const failedJob = await markOperationalJobFailed(job.id, error);
    return {
      ok: true,
      response: {
        ok: true,
        operationalJobId: job.id,
        webhookEventId: job.webhookEventId,
        jobStatus: failedJob?.status ?? null,
        retryStatus: 'failed',
        processingStatus: 'failed',
        errorSummary: error instanceof Error ? error.message : 'Operational job retry failed.',
        message: error instanceof Error ? error.message : 'Operational job retry failed.',
      },
    };
  }

  const failedReason = response.message ?? 'Retry did not complete.';
  const finalJob =
    response.processingStatus === 'processed'
      ? await markOperationalJobCompleted(job.id)
      : await markOperationalJobFailed(job.id, failedReason);
  const { afterStatus, errorSummary } = await getWebhookStatus(job.webhookEvent.id);
  const retryStatus: OperationalJobRetryResponse['retryStatus'] =
    response.processingStatus === 'processed' ? 'retried' : 'failed';

  return {
    ok: true,
    response: {
      ok: true,
      operationalJobId: job.id,
      webhookEventId: job.webhookEventId,
      jobStatus: finalJob?.status ?? null,
      retryStatus,
      processingStatus: response.processingStatus,
      errorSummary,
      message:
        retryStatus === 'retried'
          ? `Operational job retry completed. Webhook status is ${afterStatus ?? 'unknown'}.`
          : failedReason,
    },
  };
}

// Statement-local verification only: no explicit locks, transaction owner or retries.
function processingReviewSignalObservation(signal: Record<string, unknown>, alias = 's') {
  const fields = ['id', 'type', 'severity', 'sourceArea', 'vendorId', 'allocationId', 'financeLedgerEntryId', 'payoutBatchId', 'operationalJobId', 'title', 'description', 'suggestedAction', 'status', 'ruleKey'];
  const clauses = fields.filter((field) => signal[field] !== undefined).map((field) =>
    Prisma.sql`to_jsonb(${Prisma.raw(alias)}) -> ${field} IS NOT DISTINCT FROM ${JSON.stringify(signal[field])}::jsonb`);
  for (const field of ['triggeredAt', 'resolvedAt', 'createdAt']) {
    if (signal[field] !== undefined) clauses.push(Prisma.sql`${Prisma.raw(`${alias}."${field}"`)} IS NOT DISTINCT FROM ${signal[field]}::timestamp`);
  }
  if (signal.metadata === null) clauses.push(Prisma.sql`(${Prisma.raw(alias)}.metadata IS NULL OR ${Prisma.raw(alias)}.metadata = 'null'::jsonb)`);
  else if (signal.metadata !== undefined) clauses.push(Prisma.sql`${Prisma.raw(alias)}.metadata IS NOT DISTINCT FROM ${JSON.stringify(signal.metadata)}::jsonb`);
  return Prisma.sql`(${Prisma.join(clauses, ' AND ')})`;
}

function processingReviewEventObservation(event: Record<string, unknown>) {
  const clauses = ['id', 'topic', 'status', 'rawPayload', 'shopifyOrderId', 'sourceShopifyOrderId', 'processingGeneration', 'executionAttemptCount', 'executionMaxAttempts']
    .filter((field) => event[field] !== undefined).map((field) =>
      Prisma.sql`to_jsonb(e) -> ${field} IS NOT DISTINCT FROM ${JSON.stringify(event[field])}::jsonb`);
  for (const field of ['receivedAt', 'processingLeaseExpiresAt']) {
    if (event[field] !== undefined) clauses.push(Prisma.sql`e.${Prisma.raw(`"${field}"`)} IS NOT DISTINCT FROM ${event[field]}::timestamp`);
  }
  if ('shopifyOrder' in event) {
    const order = event.shopifyOrder as { sourceShopifyOrderId: string; sourceShopifyOrderNumber?: string } | null;
    clauses.push(order
      ? Prisma.sql`EXISTS (SELECT 1 FROM "ShopifyOrder" linked WHERE linked.id=e."shopifyOrderId" AND linked."sourceShopifyOrderId"=${order.sourceShopifyOrderId} AND linked."sourceShopifyOrderNumber" IS NOT DISTINCT FROM ${order.sourceShopifyOrderNumber ?? null})`
      : Prisma.sql`NOT EXISTS (SELECT 1 FROM "ShopifyOrder" linked WHERE linked.id=e."shopifyOrderId")`);
  }
  if (Array.isArray(event.operationalJobs)) {
    const latest = event.operationalJobs[0] as OperationalJob | undefined;
    clauses.push(latest
      ? Prisma.sql`EXISTS (SELECT 1 FROM "OperationalJob" j WHERE j."webhookEventId"=e.id AND j.id=${latest.id} AND j.status=${latest.status}::"OperationalJobStatus" AND j."retryCount"=${latest.retryCount}
          AND j."updatedAt"=${latest.updatedAt}::timestamp AND j."startedAt" IS NOT DISTINCT FROM ${latest.startedAt}::timestamp AND j."lastAttemptAt" IS NOT DISTINCT FROM ${latest.lastAttemptAt}::timestamp)
          AND NOT EXISTS (SELECT 1 FROM "OperationalJob" j WHERE j."webhookEventId"=e.id AND j."updatedAt">${latest.updatedAt}::timestamp)`
      : Prisma.sql`NOT EXISTS (SELECT 1 FROM "OperationalJob" j WHERE j."webhookEventId"=e.id)`);
  }
  return Prisma.sql`EXISTS (SELECT 1 FROM "WebhookEvent" e WHERE ${Prisma.join(clauses, ' AND ')})`;
}

function processingReviewRepairObservation(sourceShopifyOrderId: string | null, receivedAt: Date, repair: OperationalJob | null) {
  if (!sourceShopifyOrderId) return Prisma.sql`TRUE`;
  // Match readSafeRepairJobPayload exactly, including missing/non-boolean dryRun.
  const qualifies = Prisma.sql`r."sourceShopifyOrderId"=${sourceShopifyOrderId}
    AND r."jobType"='RECONCILIATION' AND r.status='COMPLETED'
    AND r."completedAt">=${receivedAt}::timestamp
    AND jsonb_typeof(r.payload)='object'
    AND r.payload->'operation'=to_jsonb(${CURRENT_STATE_REPAIR_OPERATION}::text)
    AND r.payload->'executed'='true'::jsonb
    AND (r.payload->'dryRun') IS DISTINCT FROM 'true'::jsonb`;
  if (!repair) return Prisma.sql`NOT EXISTS (SELECT 1 FROM "OperationalJob" r WHERE ${qualifies})`;
  return Prisma.sql`EXISTS (SELECT 1 FROM "OperationalJob" r WHERE ${qualifies} AND r.id=${repair.id} AND r."completedAt"=${repair.completedAt}::timestamp)
    AND NOT EXISTS (SELECT 1 FROM "OperationalJob" r WHERE ${qualifies} AND r."completedAt">${repair.completedAt}::timestamp)`;
}

type ProcessingReviewChange = {
  status: OperationalSignalStatus;
  metadata: Prisma.InputJsonObject;
  now: Date;
  severity?: OperationalSignalSeverity;
  operationalJobId?: string | null;
  title?: string;
  description?: string;
  suggestedAction?: string;
};

async function commitProcessingReviewDecision(signalId: string, observed: Record<string, unknown> | null, verification: Prisma.Sql, change?: ProcessingReviewChange) {
  let statement: Prisma.Sql;
  if (!change) {
    const current = observed
      ? Prisma.sql`EXISTS (SELECT 1 FROM "OperationalSignal" s WHERE s.id=${signalId} AND ${processingReviewSignalObservation(observed)})`
      : Prisma.sql`NOT EXISTS (SELECT 1 FROM "OperationalSignal" s WHERE s.id=${signalId})`;
    statement = Prisma.sql`SELECT ${signalId}::text AS id WHERE ${current} AND (${verification})`;
  } else {
    const first = observed?.triggeredAt instanceof Date ? observed.triggeredAt : change.now;
    const metadata = { ...change.metadata, firstDetectedAt: first.toISOString() };
    if (!observed) {
      statement = Prisma.sql`INSERT INTO "OperationalSignal" (id,type,severity,"sourceArea","operationalJobId",title,description,"suggestedAction",status,"ruleKey","triggeredAt",metadata,"createdAt","updatedAt")
        SELECT ${signalId},${PROCESSING_REVIEW_SIGNAL_TYPE},${change.severity}::"OperationalSignalSeverity",'DIAGNOSTICS'::"OperationalSignalSourceArea",${change.operationalJobId ?? null},${change.title},${change.description},${change.suggestedAction},${change.status}::"OperationalSignalStatus",${PROCESSING_REVIEW_SIGNAL_RULE_KEY},${first}::timestamp,${JSON.stringify(metadata)}::jsonb,CURRENT_TIMESTAMP AT TIME ZONE 'UTC',CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
        WHERE (${verification}) ON CONFLICT(id) DO NOTHING RETURNING id`;
    } else {
      const updates = [Prisma.sql`status=${change.status}::"OperationalSignalStatus"`,
        Prisma.sql`"resolvedAt"=${change.status === OperationalSignalStatus.RESOLVED ? change.now : null}::timestamp`,
        Prisma.sql`metadata=${JSON.stringify(metadata)}::jsonb`,
        Prisma.sql`"updatedAt"=CURRENT_TIMESTAMP AT TIME ZONE 'UTC'`];
      for (const field of ['operationalJobId', 'title', 'description', 'suggestedAction'] as const) {
        if (change[field] !== undefined) updates.push(Prisma.sql`${Prisma.raw(`"${field}"`)}=${change[field]}`);
      }
      if (change.severity !== undefined) updates.push(Prisma.sql`severity=${change.severity}::"OperationalSignalSeverity"`);
      statement = Prisma.sql`UPDATE "OperationalSignal" s SET ${Prisma.join(updates)} WHERE s.id=${signalId}
        AND ${processingReviewSignalObservation(observed)} AND (${verification}) RETURNING s.id`;
    }
  }
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(statement);
  if (rows.length !== 1) throw new Error('Unable to verify processing-review signal after a concurrent change.');
}

async function resolveProcessingReviewSignalsForEventsNoLongerProcessing(now: Date) {
  const signals = await prisma.operationalSignal.findMany({
    where: {
      type: PROCESSING_REVIEW_SIGNAL_TYPE,
      status: { in: [OperationalSignalStatus.ACTIVE, OperationalSignalStatus.ACKNOWLEDGED] },
    },
  });

  for (const signal of signals) {
    const metadata = readProcessingReviewSignalMetadata(signal.metadata);
    if (!metadata?.webhookEventId) continue;
    const event = await prisma.webhookEvent.findUnique({
      where: { id: metadata.webhookEventId },
      select: { status: true },
    });
    if (!event || event.status === 'PROCESSING') continue;

    await commitProcessingReviewDecision(signal.id, signal, processingReviewEventObservation({ id: metadata.webhookEventId, status: event.status }), {
      status: OperationalSignalStatus.RESOLVED,
      now,
      metadata: {
        ...(signal.metadata && typeof signal.metadata === 'object' && !Array.isArray(signal.metadata)
          ? signal.metadata as Prisma.InputJsonObject : {}),
        resolutionReason: 'event_left_processing',
        resolvedAt: now.toISOString(),
        lastObservedWebhookStatus: event.status,
      },
    });
  }
}

async function classifyProcessingReviewCommerce(identity: ProcessingReviewIdentity): Promise<{
  classification: ProcessingReviewLocalCommerceClassification;
  localOrderExists: boolean | null;
  allocationCount: number;
  saleLedgerCount: number;
  hasCompleteLocalCommerce: boolean;
  resolvedSourceShopifyOrderId: string | null;
  verification: Prisma.Sql;
}> {
  if (!identity.sourceShopifyOrderId && !identity.sourceShopifyOrderNumber) {
    return {
      verification: Prisma.sql`TRUE`,
      classification: 'AMBIGUOUS_QUERY_FAILED',
      localOrderExists: null,
      allocationCount: 0,
      saleLedgerCount: 0,
      hasCompleteLocalCommerce: false,
      resolvedSourceShopifyOrderId: null,
    };
  }

  const match = Prisma.sql`(${identity.sourceShopifyOrderId
    ? Prisma.sql`o."sourceShopifyOrderId"=${identity.sourceShopifyOrderId}` : Prisma.sql`FALSE`}
    OR ${identity.sourceShopifyOrderNumber ? Prisma.sql`o."sourceShopifyOrderNumber"=${identity.sourceShopifyOrderNumber}` : Prisma.sql`FALSE`})`;
  try {
    const orders = await prisma.shopifyOrder.findMany({
      where: {
        OR: [
          ...(identity.sourceShopifyOrderId
            ? [{ sourceShopifyOrderId: identity.sourceShopifyOrderId }]
            : []),
          ...(identity.sourceShopifyOrderNumber
            ? [{ sourceShopifyOrderNumber: identity.sourceShopifyOrderNumber }]
            : []),
        ],
      },
      select: {
        id: true,
        sourceShopifyOrderId: true,
        allocations: {
          select: {
            id: true,
            financeEntries: {
              where: { entryType: 'sale' },
              select: { id: true },
            },
          },
        },
      },
      take: 2,
    });

    const population = Prisma.sql`(SELECT count(*) FROM "ShopifyOrder" o WHERE ${match})`;
    if (orders.length > 1) {
      return {
        verification: Prisma.sql`${population} >= 2`,
        classification: 'AMBIGUOUS_QUERY_FAILED',
        localOrderExists: null,
        allocationCount: 0,
        saleLedgerCount: 0,
        hasCompleteLocalCommerce: false,
        resolvedSourceShopifyOrderId: null,
      };
    }

    const order = orders[0];
    if (!order) {
      return {
        verification: Prisma.sql`${population} = 0`,
        classification: 'LOCAL_ORDER_ABSENT',
        localOrderExists: false,
        allocationCount: 0,
        saleLedgerCount: 0,
        hasCompleteLocalCommerce: false,
        resolvedSourceShopifyOrderId: identity.sourceShopifyOrderId,
      };
    }

    const allocationCount = order.allocations.length;
    const saleLedgerCount = order.allocations.reduce(
      (count, allocation) => count + allocation.financeEntries.length,
      0,
    );
    const hasCompleteLocalCommerce = allocationCount > 0 &&
      order.allocations.every((allocation) => allocation.financeEntries.length > 0);
    const classification: ProcessingReviewLocalCommerceClassification = allocationCount === 0
      ? 'LOCAL_ORDER_EXISTS'
      : saleLedgerCount === 0
        ? 'LOCAL_ORDER_EXISTS_WITH_ALLOCATIONS'
        : 'LOCAL_ORDER_EXISTS_WITH_FINANCE';

    const graph = Object.fromEntries(order.allocations.map((allocation) => [allocation.id,
      Object.fromEntries(allocation.financeEntries.map((entry) => [entry.id, true]))]));
    const verification = Prisma.sql`${population} = 1 AND EXISTS (SELECT 1 FROM "ShopifyOrder" o WHERE ${match}
      AND o.id=${order.id} AND o."sourceShopifyOrderId"=${order.sourceShopifyOrderId})
      AND (SELECT coalesce(jsonb_object_agg(a.id,
        (SELECT coalesce(jsonb_object_agg(l.id,true),'{}'::jsonb) FROM "FinanceLedgerEntry" l WHERE l."vendorAllocationId"=a.id AND l."entryType"='sale')),'{}'::jsonb)
        FROM "VendorAllocation" a WHERE a."sourceShopifyOrderId"=${order.id}) = ${JSON.stringify(graph)}::jsonb`;
    return {
      verification,
      classification,
      localOrderExists: true,
      allocationCount,
      saleLedgerCount,
      hasCompleteLocalCommerce,
      resolvedSourceShopifyOrderId: order.sourceShopifyOrderId,
    };
  } catch {
    return {
      verification: Prisma.sql`TRUE`,
      classification: 'AMBIGUOUS_QUERY_FAILED',
      localOrderExists: null,
      allocationCount: 0,
      saleLedgerCount: 0,
      hasCompleteLocalCommerce: false,
      resolvedSourceShopifyOrderId: null,
    };
  }
}

async function findSuccessfulCurrentStateRepair(sourceShopifyOrderId: string | null, receivedAt: Date) {
  if (!sourceShopifyOrderId) return null;
  const jobs = await prisma.operationalJob.findMany({
    where: {
      sourceShopifyOrderId,
      jobType: OperationalJobType.RECONCILIATION,
      status: OperationalJobStatus.COMPLETED,
      completedAt: { gte: receivedAt },
    },
    orderBy: { completedAt: 'desc' },
  });
  return jobs.find((job) => {
    if (job.status !== OperationalJobStatus.COMPLETED) return false;
    const payload = readSafeRepairJobPayload(job.payload);
    return payload?.executed === true && payload.dryRun === false;
  }) ?? null;
}

export async function evaluateProcessingReviewSignals(options: {
  now?: Date;
  thresholdMs?: number;
  executorEnabled?: boolean;
} = {}): Promise<ReconciliationItem[]> {
  const now = options.now ?? new Date();
  const thresholdMs = options.thresholdMs ?? PROCESSING_REVIEW_THRESHOLD_MS;
  const executorEnabled = options.executorEnabled === true;
  await resolveProcessingReviewSignalsForEventsNoLongerProcessing(now);

  const events = await prisma.webhookEvent.findMany({
    where: {
      topic: 'orders/create',
      status: 'PROCESSING',
      receivedAt: { lte: new Date(now.getTime() - thresholdMs) },
    },
    include: {
      shopifyOrder: {
        select: {
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
        },
      },
      operationalJobs: {
        orderBy: { updatedAt: 'desc' },
        take: 1,
      },
    },
    orderBy: { receivedAt: 'asc' },
  });

  const items: ReconciliationItem[] = [];
  for (const event of events) {
    const signalId = buildProcessingReviewSignalId(event.id);
    const existingSignal = await prisma.operationalSignal.findUnique({
      where: { id: signalId },
    });
    const eventVerification = processingReviewEventObservation(event);
    const leaseState = getOrdersCreateLeaseState({
      processingLeaseExpiresAt: event.processingLeaseExpiresAt ?? null,
    }, now);
    if (leaseState === 'ACTIVE') {
      if (existingSignal && (
        existingSignal.status === OperationalSignalStatus.ACTIVE ||
        existingSignal.status === OperationalSignalStatus.ACKNOWLEDGED
      )) {
        await commitProcessingReviewDecision(signalId, existingSignal, eventVerification, {
          status: OperationalSignalStatus.RESOLVED, now,
          metadata: {
            ...(existingSignal.metadata && typeof existingSignal.metadata === 'object' && !Array.isArray(existingSignal.metadata)
              ? existingSignal.metadata as Prisma.InputJsonObject : {}),
            resolutionReason: 'authoritative_active_lease', resolvedAt: now.toISOString(),
            processingGeneration: event.processingGeneration, executionAttemptCount: event.executionAttemptCount,
            executionMaxAttempts: event.executionMaxAttempts,
            processingLeaseExpiresAt: event.processingLeaseExpiresAt?.toISOString() ?? null, leaseState, executorEnabled,
          },
        });
      } else {
        await commitProcessingReviewDecision(signalId, existingSignal, eventVerification);
      }
      continue;
    }
    const identity = getProcessingReviewIdentity(event);
    const commerce = await classifyProcessingReviewCommerce(identity);
    const resolvedIdentity = {
      ...identity,
      sourceShopifyOrderId: commerce.resolvedSourceShopifyOrderId ?? identity.sourceShopifyOrderId,
    };
    const successfulRepair = await findSuccessfulCurrentStateRepair(
      resolvedIdentity.sourceShopifyOrderId,
      event.receivedAt,
    );
    const verification = Prisma.sql`(${eventVerification}) AND (${commerce.verification})
      AND (${processingReviewRepairObservation(resolvedIdentity.sourceShopifyOrderId, event.receivedAt, successfulRepair)})`;
    const firstDetectedAt = existingSignal?.triggeredAt ?? now;
    const latestJob = event.operationalJobs[0] ?? null;
    const metadata = processingReviewMetadata({
      webhookEventId: event.id,
      shopifyWebhookId: event.webhookId,
      identity: resolvedIdentity,
      receivedAt: event.receivedAt,
      firstDetectedAt,
      lastObservedAt: now,
      classification: commerce.classification,
      allocationCount: commerce.allocationCount,
      saleLedgerCount: commerce.saleLedgerCount,
      latestJob,
      processingGeneration: event.processingGeneration,
      executionAttemptCount: event.executionAttemptCount,
      executionMaxAttempts: event.executionMaxAttempts,
      processingLeaseExpiresAt: event.processingLeaseExpiresAt,
      leaseState,
      executorEnabled,
    });

    if (successfulRepair) {
      if (existingSignal && (
        existingSignal.status === OperationalSignalStatus.ACTIVE ||
        existingSignal.status === OperationalSignalStatus.ACKNOWLEDGED
      )) {
        await commitProcessingReviewDecision(signalId, existingSignal, verification, {
          status: OperationalSignalStatus.RESOLVED, now,
          metadata: { ...metadata, resolutionReason: 'commerce_repaired_from_canonical_current_state',
            resolvedAt: now.toISOString(), repairJobId: successfulRepair.id,
            repairCompletedAt: successfulRepair.completedAt?.toISOString() ?? now.toISOString(),
            resolutionSummary: 'Commerce repaired from canonical current state; original webhook execution record preserved.',
          },
        });
      } else {
        await commitProcessingReviewDecision(signalId, existingSignal, verification);
      }
      continue;
    }

    const hasCompleteLocalCommerce = commerce.hasCompleteLocalCommerce;
    const exhausted = event.executionAttemptCount >= event.executionMaxAttempts;
    const severity = exhausted
      ? OperationalSignalSeverity.HIGH
      : hasCompleteLocalCommerce
      ? OperationalSignalSeverity.WARNING
      : OperationalSignalSeverity.HIGH;
    const inference = exhausted
      ? 'Execution attempt budget is exhausted while the event remains PROCESSING; terminalization did not complete.'
      : leaseState === 'EXPIRED'
        ? 'The execution lease expired and the event remains PROCESSING beyond the supervised review threshold; executor takeover has not resolved it.'
        : PROCESSING_REVIEW_INFERENCE;
    await commitProcessingReviewDecision(signalId, existingSignal, verification, {
      severity, operationalJobId: latestJob?.id ?? null,
      title: 'Processing review required', description: inference,
      suggestedAction: 'Inspect the order. Use Current-State Repair dry-run only after confirming the original request can no longer still be executing.',
      status: existingSignal?.status === OperationalSignalStatus.ACKNOWLEDGED
        ? OperationalSignalStatus.ACKNOWLEDGED : OperationalSignalStatus.ACTIVE,
      metadata, now,
    });

    const receivedAgeMs = Math.max(0, now.getTime() - event.receivedAt.getTime());
    items.push({
      id: signalId,
      signalId,
      type: 'processing_review_required',
      severity: exhausted ? 'high' : hasCompleteLocalCommerce ? 'warning' : 'high',
      title: 'Processing review required',
      description: inference,
      relatedWebhookEventId: event.id,
      webhookEventId: event.id,
      shopifyWebhookId: event.webhookId,
      relatedShopifyOrderId: resolvedIdentity.sourceShopifyOrderId,
      relatedShopifyOrderNumber: resolvedIdentity.sourceShopifyOrderNumber,
      relatedAllocationId: null,
      status: event.status,
      createdAt: firstDetectedAt.toISOString(),
      firstDetectedAt: firstDetectedAt.toISOString(),
      receivedAt: event.receivedAt.toISOString(),
      receivedAgeMs,
      suggestedAction:
        'Inspect the order. Current-State Repair remains canonical, dry-run first, and explicitly executed.',
      payloadAvailable: Boolean(event.rawPayload),
      operationalJobId: latestJob?.id ?? null,
      latestJobId: latestJob?.id ?? null,
      latestJobStatus: latestJob?.status ?? null,
      latestJobStartedAt: toIsoString(latestJob?.startedAt),
      latestJobLastAttemptAt: toIsoString(latestJob?.lastAttemptAt),
      latestJobUpdatedAt: toIsoString(latestJob?.updatedAt),
      latestJobRetryCount: latestJob?.retryCount ?? null,
      currentJobSuppressesMissedOrderDiscovery: false,
      processingGeneration: event.processingGeneration,
      executionAttemptCount: event.executionAttemptCount,
      executionMaxAttempts: event.executionMaxAttempts,
      processingLeaseExpiresAt: event.processingLeaseExpiresAt?.toISOString() ?? null,
      leaseState,
      executorEnabled,
      executionExhausted: exhausted,
      localCommerceClassification: commerce.classification,
      localOrderExists: commerce.localOrderExists,
      allocationCount: commerce.allocationCount,
      saleLedgerCount: commerce.saleLedgerCount,
    });
  }

  return items;
}

export const __processingReviewTesting = {
  PROCESSING_REVIEW_THRESHOLD_MS,
  PROCESSING_REVIEW_SIGNAL_TYPE,
  PROCESSING_REVIEW_SIGNAL_RULE_KEY,
  buildProcessingReviewSignalId,
};

export async function getReconciliationHistory(options: { limit: number; offset: number }) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const result = await getReconciliationDiagnostics({ historyOnly: true }, tx);
    // These are current unresolved-work predicates, not an immutable attempt registry.
    const items = result.items.sort((a,b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    return { items: items.slice(options.offset, options.offset + options.limit), matchingCount: items.length, offset: options.offset, pageSize: options.limit, hasMore: options.offset + options.limit < items.length };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getReconciliationDiagnostics(options: { executorEnabled?: boolean; historyOnly?: boolean } = {}, reader: Prisma.TransactionClient = prisma): Promise<ReconciliationResponse> {
  const olderThan = new Date(Date.now() - 5 * 60 * 1000);
  const [
    processingReviewItems,
    stuckReceived,
    failedWebhookEvents,
    fulfillmentFailures,
    payloadUnknownEvents,
    staleAllocations,
    scheduledReconciliationJobs,
    missingShopifyOrderSignals,
  ] = await Promise.all([
    options.historyOnly ? Promise.resolve([] as ReconciliationItem[]) : withDashboardTiming('diagnostics.processing_review_evaluation', () => evaluateProcessingReviewSignals({
      executorEnabled: options.executorEnabled,
    })),
    withDashboardTiming('diagnostics.stuck_received_webhooks_fetch', () => reader.webhookEvent.findMany({
      where: {
        status: 'RECEIVED',
        receivedAt: {
          lt: olderThan,
        },
      },
      include: {
        shopifyOrder: {
          select: {
            sourceShopifyOrderId: true,
          },
        },
      },
      orderBy: {
        receivedAt: 'desc',
      },
    })),
    withDashboardTiming('diagnostics.failed_webhooks_fetch', () => reader.webhookEvent.findMany({
      where: {
        status: 'FAILED',
      },
      include: {
        shopifyOrder: {
          select: {
            sourceShopifyOrderId: true,
          },
        },
      },
      orderBy: {
        receivedAt: 'desc',
      },
    })),
    withDashboardTiming('diagnostics.fulfillment_failures_fetch', () => reader.fulfillment.findMany({
      where: {
        syncStatus: 'fulfillment_sync_failed',
      },
      include: {
        vendorAllocation: {
          include: {
            order: {
              select: {
                sourceShopifyOrderId: true,
              },
            },
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    })),
    withDashboardTiming('diagnostics.missing_payload_webhooks_fetch', () => reader.webhookEvent.findMany({
      where: {
        rawPayload: null,
      },
      include: {
        shopifyOrder: {
          select: {
            sourceShopifyOrderId: true,
          },
        },
      },
      orderBy: {
        receivedAt: 'desc',
      },
    })),
    withDashboardTiming('diagnostics.stale_allocations_fetch', () => reader.vendorAllocation.findMany({
      where: {
        OR: [
          {
            fulfillmentStatus: {
              in: ['fulfilled', 'partially_fulfilled', 'fulfillment_submitted'],
            },
            fulfillment: null,
          },
          {
            trackingNumber: {
              not: null,
            },
            fulfillment: {
              syncStatus: {
                in: ['shopify_inbound_cancelled', 'shopify_reconciled_cancelled'],
              },
            },
          },
        ],
      },
      include: {
        order: {
          select: {
            sourceShopifyOrderId: true,
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    })),
    withDashboardTiming('diagnostics.scheduled_reconciliation_jobs_fetch', () => reader.operationalJob.findMany({
      where: {
        jobType: OperationalJobType.RECONCILIATION,
        status: {
          in: [
            OperationalJobStatus.PENDING,
            OperationalJobStatus.PROCESSING,
            OperationalJobStatus.RETRY_SCHEDULED,
            OperationalJobStatus.RETRYING,
            OperationalJobStatus.FAILED,
            OperationalJobStatus.DEAD_LETTER_READY,
          ],
        },
      },
      include: {
        vendorAllocation: {
          include: {
            order: {
              select: {
                sourceShopifyOrderId: true,
              },
            },
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
      ...(options.historyOnly ? {} : { take: 25 }),
    })),
    withDashboardTiming('diagnostics.missing_shopify_orders_fetch', () => reader.operationalSignal.findMany({
      where: {
        type: 'shopify_order_missing_local',
        status: { in: ['ACTIVE', 'ACKNOWLEDGED'] },
      },
      orderBy: { triggeredAt: 'desc' },
      ...(options.historyOnly ? {} : { take: 100 }),
    })),
  ]);
  const aggregationStartedAt = startDashboardTimer();

  const stuckItems: ReconciliationItem[] = stuckReceived.map((event) => ({
    id: `reconciliation-stuck-${event.id}`,
    type: 'stuck_webhook',
    severity: 'attention',
    title: 'Webhook event is stuck in received state',
    description: `Webhook ${event.topic} has remained in RECEIVED for more than 5 minutes.`,
    relatedWebhookEventId: event.id,
    relatedShopifyOrderId: event.sourceShopifyOrderId ?? event.shopifyOrder?.sourceShopifyOrderId ?? null,
    relatedAllocationId: null,
    status: event.status,
    createdAt: event.receivedAt.toISOString(),
    suggestedAction: event.rawPayload
      ? 'Use diagnostics recover endpoint to resume stuck processing.'
      : 'Payload missing. Manual recovery from Shopify source data is required.',
    payloadAvailable: Boolean(event.rawPayload),
    processingGeneration: event.topic === 'orders/create' ? event.processingGeneration : null,
    executionAttemptCount: event.topic === 'orders/create' ? event.executionAttemptCount : null,
    executionMaxAttempts: event.topic === 'orders/create' ? event.executionMaxAttempts : null,
    processingLeaseExpiresAt: event.topic === 'orders/create' ? event.processingLeaseExpiresAt?.toISOString() ?? null : null,
    executorEnabled: event.topic === 'orders/create' ? options.executorEnabled === true : null,
    executionExhausted: event.topic === 'orders/create'
      ? event.executionAttemptCount >= event.executionMaxAttempts
      : null,
  }));

  const failedItems: ReconciliationItem[] = failedWebhookEvents.map((event) => ({
    id: `reconciliation-failed-${event.id}`,
    type: 'failed_webhook',
    severity: event.topic === 'orders/create' && event.executionAttemptCount >= event.executionMaxAttempts
      ? 'high'
      : detectWebhookFailureSeverity(event.errorMessage),
    title: event.topic === 'orders/create' && event.executionAttemptCount >= event.executionMaxAttempts
      ? 'Webhook execution exhausted'
      : 'Webhook processing failed',
    description: event.errorMessage ?? `Webhook ${event.topic} failed without a recorded error message.`,
    relatedWebhookEventId: event.id,
    relatedShopifyOrderId: event.sourceShopifyOrderId ?? event.shopifyOrder?.sourceShopifyOrderId ?? null,
    relatedAllocationId: null,
    status: event.status,
    createdAt: event.receivedAt.toISOString(),
    suggestedAction: event.topic === 'orders/create' && event.executionAttemptCount >= event.executionMaxAttempts
      ? 'Inspect the retained evidence and use Current-State Repair dry-run for supervised canonical recovery.'
      : event.rawPayload
        ? 'Use diagnostics recover/replay after confirming the mapping issue is resolved.'
        : 'Payload missing. Manual recovery from Shopify source data is required.',
    payloadAvailable: Boolean(event.rawPayload),
    processingGeneration: event.topic === 'orders/create' ? event.processingGeneration : null,
    executionAttemptCount: event.topic === 'orders/create' ? event.executionAttemptCount : null,
    executionMaxAttempts: event.topic === 'orders/create' ? event.executionMaxAttempts : null,
    processingLeaseExpiresAt: event.topic === 'orders/create' ? event.processingLeaseExpiresAt?.toISOString() ?? null : null,
    executorEnabled: event.topic === 'orders/create' ? options.executorEnabled === true : null,
    executionExhausted: event.topic === 'orders/create'
      ? event.executionAttemptCount >= event.executionMaxAttempts
      : null,
  }));

  const fulfillmentItems: ReconciliationItem[] = fulfillmentFailures.map((fulfillment) => ({
    id: `reconciliation-fulfillment-${fulfillment.id}`,
    type: 'fulfillment_sync_failed',
    severity: 'warning',
    title: 'Fulfillment sync failed',
    description: fulfillment.errorMessage ?? 'Fulfillment sync failed and needs manual review.',
    relatedWebhookEventId: null,
    relatedShopifyOrderId: fulfillment.vendorAllocation.order.sourceShopifyOrderId,
    relatedAllocationId: fulfillment.vendorAllocationId,
    status: fulfillment.syncStatus ?? 'fulfillment_sync_failed',
    createdAt: fulfillment.updatedAt.toISOString(),
    suggestedAction: 'Review fulfillment-order mapping and retry the tracking mutation manually.',
    payloadAvailable: null,
  }));

  const missingPayloadItems: ReconciliationItem[] = payloadUnknownEvents.map((event) => ({
    id: `reconciliation-payload-${event.id}`,
    type: 'missing_payload',
    severity: 'attention',
    title: 'Webhook payload is unavailable for replay',
    description: `Webhook ${event.topic} was persisted before raw payload retention was enabled or payload storage is missing.`,
    relatedWebhookEventId: event.id,
    relatedShopifyOrderId: event.shopifyOrder?.sourceShopifyOrderId ?? null,
    relatedAllocationId: null,
    status: event.status,
    createdAt: event.receivedAt.toISOString(),
    suggestedAction: 'Manual recovery required: payload unavailable for recover/replay.',
    payloadAvailable: false,
  }));

  const staleAllocationItems: ReconciliationItem[] = staleAllocations.map((allocation) => ({
    id: `reconciliation-stale-allocation-${allocation.id}`,
    type: 'stale_allocation',
    severity: 'attention',
    title: 'Allocation may be stale against Shopify',
    description: `Allocation ${allocation.id} has local fulfillment/tracking state that should be checked against canonical Shopify state.`,
    relatedWebhookEventId: null,
    relatedShopifyOrderId: allocation.order.sourceShopifyOrderId,
    relatedAllocationId: allocation.id,
    status: allocation.fulfillmentStatus,
    createdAt: allocation.updatedAt.toISOString(),
    suggestedAction: 'Run admin reconciliation to re-fetch canonical Shopify fulfillment state and repair safe local fields.',
    payloadAvailable: null,
  }));

  const scheduledReconciliationItems: ReconciliationItem[] = scheduledReconciliationJobs.map((job) => {
    const payload = typeof job.payload === 'object' && job.payload !== null && !Array.isArray(job.payload)
      ? job.payload as Record<string, unknown>
      : {};
    const reason = typeof payload.reason === 'string' ? payload.reason : job.escalationReason;
    const candidateType = typeof payload.candidateType === 'string' ? payload.candidateType : 'scheduled_reconciliation';

    return {
      id: `reconciliation-job-${job.id}`,
      type: 'scheduled_reconciliation',
      severity: job.status === OperationalJobStatus.DEAD_LETTER_READY || job.status === OperationalJobStatus.FAILED
        ? 'warning'
        : 'attention',
      title: 'Scheduled reconciliation job pending',
      description: reason ?? 'A scheduled reconciliation job is waiting for operator review or execution.',
      relatedWebhookEventId: job.webhookEventId,
      relatedShopifyOrderId: job.sourceShopifyOrderId ?? job.vendorAllocation?.order.sourceShopifyOrderId ?? null,
      relatedAllocationId: job.vendorAllocationId,
      status: job.status,
      createdAt: job.updatedAt.toISOString(),
      suggestedAction: job.vendorAllocationId || job.sourceShopifyOrderId
        ? 'Run admin reconciliation to refresh canonical Shopify state.'
        : 'Inspect job metadata before reconciliation can run.',
      payloadAvailable: null,
      operationalJobId: job.id,
      nextAttemptAt: toIsoString(job.nextRetryAt ?? job.scheduledAt),
      lastAttemptAt: toIsoString(job.lastAttemptAt),
      reconciliationReason: candidateType,
    };
  });

  const missingShopifyOrderItems: ReconciliationItem[] = missingShopifyOrderSignals.map((signal) => {
    const metadata = typeof signal.metadata === 'object' && signal.metadata !== null && !Array.isArray(signal.metadata)
      ? signal.metadata as Record<string, unknown>
      : {};
    const text = (key: string) => typeof metadata[key] === 'string' ? metadata[key] as string : null;
    return {
      id: signal.id,
      type: 'shopify_order_missing_local',
      severity: 'critical',
      title: signal.title,
      description: signal.description,
      relatedWebhookEventId: null,
      relatedShopifyOrderId: text('sourceShopifyOrderId'),
      relatedShopifyOrderNumber: text('sourceShopifyOrderNumber'),
      relatedAllocationId: null,
      status: signal.status.toLowerCase(),
      createdAt: signal.triggeredAt.toISOString(),
      firstDetectedAt: text('firstDetectedAt') ?? signal.triggeredAt.toISOString(),
      shopifyCreatedAt: text('shopifyCreatedAt'),
      suggestedAction: signal.suggestedAction ?? 'Inspect this order and use Current-State Repair dry-run.',
      payloadAvailable: null,
    };
  });

  const items = [
    ...processingReviewItems,
    ...stuckItems,
    ...failedItems,
    ...fulfillmentItems,
    ...missingPayloadItems,
    ...staleAllocationItems,
    ...scheduledReconciliationItems,
    ...missingShopifyOrderItems,
  ].sort((a, b) => {
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const response = {
    summary: {
      stuckReceived: stuckItems.length,
      processingReviewRequiredCount: processingReviewItems.length,
      failedWebhooks: failedItems.length,
      fulfillmentSyncFailures: fulfillmentItems.length,
      missingPayload: missingPayloadItems.length,
      staleAllocations: staleAllocationItems.length,
      scheduledReconciliationJobs: scheduledReconciliationItems.length,
      missingShopifyOrders: missingShopifyOrderItems.length,
      total: items.length,
    },
    items,
  };
  logDashboardTiming('diagnostics.reconciliation_aggregation', aggregationStartedAt);
  return response;
}

export async function recoverWebhookEvent(
  env: AppEnv,
  webhookEventId: string,
): Promise<
  | { ok: false; statusCode: 404 | 409; response: WebhookRecoverResponse }
  | { ok: true; response: WebhookRecoverResponse }
> {
  const event = await prisma.webhookEvent.findUnique({
    where: { id: webhookEventId },
  });

  if (!event) {
    return {
      ok: false,
      statusCode: 404,
      response: {
        ...buildBlockedReplayResponse({
          event: null,
          action: 'recover',
          reason: 'Webhook event not found.',
        }),
        recoveryStatus: 'not_recoverable',
      },
    };
  }

  const recoverBlockedReason = getRecoverBlockedReason(event);
  if (recoverBlockedReason) {
    return {
      ok: false,
      statusCode: 409,
      response: {
        ...buildBlockedReplayResponse({
          event,
          action: 'recover',
          reason: recoverBlockedReason,
        }),
        recoveryStatus: 'not_recoverable',
      },
    };
  }

  const parsedPayload = parseStoredPayload(event.rawPayload);
  if (!parsedPayload.ok) {
    return {
      ok: false,
      statusCode: 409,
      response: {
        ...buildBlockedReplayResponse({
          event,
          action: 'recover',
          reason: parsedPayload.message,
        }),
        recoveryStatus: 'not_recoverable',
      },
    };
  }

  const beforeStatus = event.status;
  const ordersCreateLeaseMs = env.SHOPIFY_ORDERS_CREATE_LEASE_MS ?? ORDERS_CREATE_PROCESSING_LEASE_MS;
  const ordersCreateHeartbeatMs = env.SHOPIFY_ORDERS_CREATE_HEARTBEAT_MS ?? ORDERS_CREATE_HEARTBEAT_CADENCE_MS;
  const sourceShopifyOrderId = event.topic === 'orders/create'
    ? safeShopifyOrderId(stringifyEntityId(parsedPayload.payload.id))
    : null;
  const legacyUnenrolledOrdersCreate = event.topic === 'orders/create' &&
    event.sourceShopifyOrderId === null &&
    event.executionAvailableAt === null &&
    event.processingLeaseExpiresAt === null;
  if (event.topic === 'orders/create' && !sourceShopifyOrderId) {
    return {
      ok: false,
      statusCode: 409,
      response: {
        ...buildBlockedReplayResponse({
          event,
          action: 'recover',
          reason: 'Stored orders/create payload does not contain a safe Shopify order identity.',
        }),
        recoveryStatus: 'not_recoverable',
      },
    };
  }
  const ordersCreateClaim = event.topic === 'orders/create'
    ? await claimOrdersCreateEventForAdminRecovery({
        eventId: event.id,
        expectedStatus: beforeStatus as 'RECEIVED' | 'FAILED',
        sourceShopifyOrderId: sourceShopifyOrderId!,
        leaseDurationMs: ordersCreateLeaseMs,
      })
    : null;
  const claimResult = ordersCreateClaim ?? await claimWebhookEvent({
    eventId: event.id,
    expectedStatus: beforeStatus as 'RECEIVED' | 'FAILED',
  });
  if (!claimResult.acquired) {
    const currentEvent = await prisma.webhookEvent.findUnique({ where: { id: event.id } });
    const currentStatus = currentEvent?.status ?? null;
    return {
      ok: false,
      statusCode: 409,
      response: {
        ...buildBlockedReplayResponse({
          event: currentEvent ?? event,
          action: 'recover',
          reason: `Webhook recovery ownership was not acquired; current status is ${currentStatus ?? 'unknown'}.`,
        }),
        beforeStatus,
        afterStatus: currentStatus,
        recoveryStatus: 'not_recoverable',
      },
    };
  }

  const operationalJob = await createDiagnosticsOperationalJob({
    jobType: 'recovery',
    webhookEventId: event.id,
    payloadRef: event.payloadHash,
    sourceShopifyOrderId,
  });
  await markDiagnosticsJobProcessing(operationalJob?.id);

  let response: WebhookReplayResponse;
  const controller = new AbortController();
  const fencedContext: OrdersCreateFencedExecutionContext | undefined = ordersCreateClaim?.acquired
    ? {
        ...createOrdersCreateFencedExecutionContext(ordersCreateClaim.ownership, controller.signal),
        shopifyAdminRequestTimeoutMs: Math.max(1, Math.floor(ordersCreateLeaseMs / 2)),
      }
    : undefined;
  let heartbeatFailure: unknown = null;
  let heartbeatInFlight: Promise<void> | null = null;
  const heartbeatTimer = fencedContext
    ? globalThis.setInterval(() => {
        if (heartbeatInFlight) return;
        heartbeatInFlight = heartbeatOrdersCreateOwnership(fencedContext, ordersCreateLeaseMs)
          .then(() => undefined)
          .catch((error) => {
            heartbeatFailure = error;
            controller.abort(error);
          })
          .finally(() => {
            heartbeatInFlight = null;
          });
      }, ordersCreateHeartbeatMs)
    : null;
  heartbeatTimer?.unref?.();
  try {
    response = await processWebhookEvent(
      env,
      event,
      parsedPayload.payload,
      fencedContext,
      !legacyUnenrolledOrdersCreate,
    );
    if (heartbeatTimer) globalThis.clearInterval(heartbeatTimer);
    if (heartbeatInFlight) await heartbeatInFlight;
    if (heartbeatFailure) throw heartbeatFailure;
  } catch (error) {
    await markDiagnosticsJobFailed(operationalJob?.id, error);
    throw error;
  } finally {
    if (heartbeatTimer) globalThis.clearInterval(heartbeatTimer);
  }
  const { afterStatus, errorSummary } = await getWebhookStatus(event.id);
  const recoveryStatus: WebhookRecoverResponse['recoveryStatus'] =
    response.processingStatus === 'processed' ? 'recovered' : 'failed';
  if (recoveryStatus === 'recovered') {
    await markDiagnosticsJobCompleted(operationalJob?.id);
  } else {
    await markDiagnosticsJobFailed(operationalJob?.id, response.message ?? errorSummary ?? 'Recovery did not complete.');
  }

  return {
    ok: true,
    response: {
      ...response,
      webhookEventId: event.id,
      beforeStatus,
      afterStatus,
      recoveryStatus,
      errorSummary,
    },
  };
}
