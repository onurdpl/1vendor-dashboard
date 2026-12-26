import { matchesFinanceLegacyReferences } from '../../backend/src/modules/finance/financePresentation';
import type { FinanceLegacyReference } from '../../backend/src/modules/finance/financePresentation';
import {registryRequest} from '../lib/api/contracts';
import { runtimeConfig } from '../config/runtime';
import {
  createMockSession,
  createCurrentUserFromVendorAccess,
  type CurrentUser,
  getCurrentUser,
  getDemoUserByCredentials,
  recordAuthDiagnostic,
} from '../lib/auth';
import { getCurrentVendorContext } from '../lib/auth/vendorContext';
import { ApiError } from '../lib/api/errors';
import { sameOrderNumber, sameShopifyIdentifier } from '../lib/shopifyIdentifiers';
import { getMockFinancePosition, getMockFinanceDashboard, getMockVendorDebtHistory } from '../lib/api/mockFinance';
import { getFinanceSearchableText, getPayoutActivityStatusLabel, getVendorFinanceScenario } from '../lib/financePresentation';
import { getSupportOperationalStory, ticketMatchesSupportActionBucket, type SupportActionBucket } from '../lib/supportOperationalStory';
import { getMockAutomationDashboard } from '../lib/api/mockAutomation';
import { getMockOrder, getShopifyOrderBreakdown, listMockOrders, rejectMockOrder } from '../lib/api/mockOrders';
import { getMockReturn, listMockReturns } from '../lib/api/mockReturns';
import { matchesReturnListFilters } from '../lib/returnsListFilters';
import type { ReturnsListFilters } from '../lib/api/returns';
import {
  getMockAdminOperationsAttention,
  listAdminOperationsQueue as listMockAdminOperationsQueue,
} from '../lib/api/operations';
import * as backendAuth from './backend-auth';
import * as realOrders from './real/orders';
import * as realReturns from './real/returns';
import * as realDashboard from './real/dashboard';
import * as realFinance from './real/finance';
import * as realAutomation from './real/automation';
import * as realOperations from './real/operations';
import * as realDiagnostics from './real/diagnostics';
import * as realObservability from './real/observability';
import * as realSignals from './real/signals';
import * as realNotifications from './real/notifications';
import * as realSupport from './real/support';
import * as realRuntime from './real/runtime';
import * as realVendorIntegration from './real/vendorIntegration';
import * as realVendors from './real/vendors';
import type {
  AllocationSplitExecutionResponse,
  AllocationSplitPlannerResponse,
  CreateSupportTicketInput,
  DashboardNotificationsResponse,
  DashboardOperationalSignalsResponse,
  DashboardOperationalSummary,
  DashboardReturnSummary,
  KargonomiReturnPreview,
  LogoIsbasiCommissionInvoicePreviewInput,
  LogoIsbasiInvoicePdfProbeResult,
  LogoIsbasiProductServiceDiscoveryResult,
  OperationsQueueDashboard,
  OperationsQueueItem,
  OperationsQueueTypeFilter,
  OrderSummary,
  VendorBlockedQueueScope,
  SupportAnalytics,
  SupportAttentionTicketsPage,
  SupportTicketsPage,
  SupportPageFilters,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketContextSummary,
  SupportTicketStatus,
  ShipmentCustomerOverrides,
  ShipmentExecution,
  ShippingProvider,
  VendorDirectoryResponse,
  VendorDirectoryStatusFilter,
  VendorBillingLegalSelfView,
  VendorBillingProfileInput,
  VendorProvisioningInput,
  VendorProvisioningResult,
  VendorLoginUsersResponse,
  VendorPasswordResetInput,
  VendorPasswordResetOperation,
  VendorPasswordResetResult,
  VendorStatusInput,
  VendorShippingConfig,
  VendorShippingConfigUpdate,
  VendorIntegrationProviderManagement,
  VendorIntegrationProviderRevokeResult,
  VendorIntegrationTokenCreateInput,
  VendorIntegrationTokenCreateResult,
  SopyoCredentialState,
  VendorOrdersWorkflow,
  VendorOrdersListFilters,
  FinanceTransactionReference,
  VendorOrdersWorkflowSummary,
} from '../lib/api/contracts';
import type {
  AdminCancelRefundReviewPayload,
  AdminResolutionNotePayload,
  AdminEconomicTransferPayload,
  AdminShopifyRefundExecutionPayload,
  AdminReturnToVendorPayload,
  AdminShopifyRefundPreviewPayload,
  AllocationSplitExecutePayload,
  AllocationSplitPlanPayload,
  RejectOrderPayload,
  SubmitFulfillmentTrackingPayload,
} from './real/orders';

function getCurrentVendorId() {
  return getCurrentVendorContext().vendorId;
}

function mockSupportPage(tickets: SupportTicket[], filters: SupportPageFilters, scope: 'admin' | 'vendor'): SupportTicketsPage {
  const search = filters.search?.trim().toLowerCase() ?? '';
  const bucketNames: SupportActionBucket[] = ['all', 'needs_assignment', 'needs_response', 'escalated', 'overdue', 'waiting_vendor', 'resolved'];
  const bucketCounts = scope === 'admin' ? Object.fromEntries(bucketNames.map((bucket) => [bucket, tickets.filter((ticket) =>
    bucket === 'all' ? !filters.unresolvedOnly || (ticket.status !== 'RESOLVED' && ticket.status !== 'CLOSED')
      : ticketMatchesSupportActionBucket(ticket, bucket)).length])) as NonNullable<SupportTicketsPage['bucketCounts']> : undefined;
  const matches = tickets.filter((ticket) => {
    if (scope === 'vendor') {
      if (ticket.vendorId !== getCurrentVendorId() || (filters.unreadOnly && ticket.vendorUnreadCount <= 0)) return false;
      if (filters.workflow === 'open-support-issues' && (ticket.closedAt || ticket.resolvedAt || ticket.status === 'CLOSED' || ticket.status === 'RESOLVED')) return false;
    } else {
      if (!ticketMatchesSupportActionBucket(ticket, (filters.bucket ?? 'all') as SupportActionBucket)) return false;
      if (filters.unresolvedOnly && (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED')) return false;
      if (filters.status && filters.status !== 'all' && ticket.status !== filters.status) return false;
      if (filters.category && filters.category !== 'all' && ticket.category !== filters.category) return false;
      if (filters.priority && filters.priority !== 'all' && ticket.priority !== filters.priority) return false;
      if (filters.assignee === 'unassigned' && ticket.assigneeUserId) return false;
      if (filters.assignee === 'me' && ticket.assigneeName !== getCurrentUser()?.name) return false;
    }
    if (!search) return true;
    const fields = scope === 'admin'
      ? [ticket.id, ticket.subject, ticket.vendorId, ticket.vendorName, ticket.assigneeName, ticket.assigneeUserId, ticket.contextId, JSON.stringify(ticket.contextSnapshot ?? {})]
      : [ticket.id, ticket.subject, ticket.message, ticket.vendorId, ticket.vendorName, ticket.contextType, ticket.contextId,
        ticket.assigneeName, ticket.assigneeUserId, ticket.lastReplyByRole, ticket.lastReplyAt, ticket.firstResponseDueAt,
        ticket.nextResponseDueAt, ticket.escalationReason, JSON.stringify(ticket.contextSnapshot ?? {}), JSON.stringify(ticket.contextSummary ?? {})];
    return fields.filter(Boolean).join(' ').toLowerCase().includes(search);
  }).sort((left, right) => {
    if (scope === 'admin') {
      const rank = (ticket: SupportTicket) => {
        const story = getSupportOperationalStory(ticket);
        return story.isEscalated ? 0 : story.isOverdue ? 1 : story.needsAssignment ? 2 : story.needsAdminResponse ? 3 : 4;
      };
      if (rank(left) !== rank(right)) return rank(left) - rank(right);
    }
    return right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id);
  });
  const offset = filters.cursor ? Number(filters.cursor) : 0;
  const items = matches.slice(offset, offset + 100);
  const hasNextPage = offset + 100 < matches.length;
  return { items, total: matches.length, hasNextPage, nextCursor: hasNextPage ? String(offset + 100) : null,
    ...(bucketCounts ? { bucketCounts } : {}) };
}

type ReadRequestOptions = { signal?: AbortSignal; headers?: HeadersInit; limit?: number; offset?: number };
type OrdersReadRequestOptions = ReadRequestOptions & VendorOrdersListFilters & { workflow?: VendorOrdersWorkflow; search?: string };
type ReturnsReadRequestOptions = ReadRequestOptions & ReturnsListFilters & { search?: string };
type OperationsReadRequestOptions = ReadRequestOptions & { type?: OperationsQueueTypeFilter; scope?: VendorBlockedQueueScope };

const mockSupportTickets: SupportTicket[] = [];
const mockSopyoConfiguredVendors = new Set<string>();

function buildOperationsQueueSummary(items: OperationsQueueItem[]): OperationsQueueDashboard['summary'] {
  return {
    total: items.length,
    critical: items.filter((item) => item.severity === 'critical').length,
    warning: items.filter((item) => item.severity === 'high').length,
    attention: items.filter((item) => item.severity === 'medium').length,
    normal: items.filter((item) => item.severity === 'low').length,
    pendingReassignment: items.filter((item) => item.type === 'pending_reassignment').length,
    vendorBlocked: items.filter((item) => item.type === 'vendor_blocked').length,
    awaitingShipment: items.filter((item) => item.type === 'awaiting_shipment').length,
    refundAttention: items.filter((item) => item.type === 'refund_attention').length,
    financeReview: items.filter((item) => item.type === 'finance_review').length,
    financeIntegrityAlerts: items.filter((item) => item.type === 'finance_integrity_alert').length,
    customerCancellationExceptions: items.filter((item) => item.type === 'customer_cancellation_exception').length,
    operationalSignals: items.filter((item) => item.type === 'operational_signal').length,
    automationActions: items.filter((item) => item.type === 'automation_action').length,
  };
}

function filterMockOperationsQueue(options: OperationsReadRequestOptions) {
  const typedItems = listMockAdminOperationsQueue().filter((item) => !options.type || item.type === options.type);
  return options.type === 'vendor_blocked' && options.scope === 'resolved' ? [] : typedItems;
}

function buildMockDashboardOperationalSummary(vendorId: string): DashboardOperationalSummary {
  const orders = listMockOrders(vendorId);
  const returns = listMockReturns(vendorId);
  const pendingReassignment = orders.filter((order) => order.allocationStatus === 'pending_reassignment').length;
  const vendorBlocked = orders.filter((order) => order.allocationStatus === 'vendor_blocked').length;

  return {
    vendorId,
    orders: {
      total: orders.length,
      awaitingShipment: orders.filter((order) => order.shippingStatus === 'Awaiting Shipment').length,
      blocked: pendingReassignment + vendorBlocked,
      pendingReassignment,
      vendorBlocked,
    },
    returns: {
      refundAttention: returns.filter((item) => item.status === 'Pending' || item.status === 'In Review').length,
    },
  };
}

function filterMockVendorOrdersByWorkflow(orders: OrderSummary[], workflow: VendorOrdersWorkflow = 'all') {
  if (workflow === 'all') return orders;
  if (workflow === 'trackingMissing') {
    return orders.filter((order) => !order.isCancelled && !order.trackingNumber && !order.carrier);
  }
  return orders.filter((order) => !order.isCancelled && order.shippingStatus === 'Awaiting Shipment');
}

function filterMockVendorOrdersByListFilters(orders: OrderSummary[], options: VendorOrdersListFilters) {
  const trackingScope = options.trackingMissing ? new Set(filterMockVendorOrdersByWorkflow(orders, 'trackingMissing').map((order) => order.id)) : null;
  return orders.filter((order) =>
    (!options.allocationStatus || order.allocationStatus === options.allocationStatus) &&
    (!options.fulfillmentStatus || order.fulfillmentStatus === options.fulfillmentStatus) &&
    (!options.shippingStatus || order.shippingStatus === options.shippingStatus) &&
    (!options.blocked || (!order.isCancelled &&
      (order.allocationStatus === 'vendor_blocked' || order.allocationStatus === 'pending_reassignment'))) &&
    (!trackingScope || trackingScope.has(order.id)),
  );
}

function buildMockVendorOrdersWorkflowSummary(vendorId: string): VendorOrdersWorkflowSummary {
  const orders = listMockOrders(vendorId);
  const awaitingShipment = filterMockVendorOrdersByWorkflow(orders, 'awaitingShipment').length;
  return {
    all: orders.length,
    awaitingShipment,
    shipmentReview: awaitingShipment,
    trackingMissing: filterMockVendorOrdersByWorkflow(orders, 'trackingMissing').length,
  };
}

function getMockVendorIntegrationProviderManagement(): VendorIntegrationProviderManagement {
  const now = new Date().toISOString();
  return {
    generatedAt: now,
    providers: [
      {
        clientId: 'mock-provider-sporjinal',
        providerName: 'Mock Provider',
        providerCode: 'SOPYO',
        vendorIdentifier: 'sporjinal',
        scopes: ['orders:read', 'status:write', 'shipment:write', 'invoice:write'],
        enabled: true,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: now,
        lastRequestAt: now,
        requestsLast24h: 12,
        rateLimitedLast24h: 0,
        authFailuresLast24h: null,
        recentAuditLogs: [
          {
            method: 'GET',
            path: '/api/vendor-integration/orders',
            statusCode: 200,
            requestId: 'mock-req-1',
            createdAt: now,
          },
        ],
      },
    ],
  };
}

function getMockVendorIntegrationProviderRevokeResult(clientId: string): VendorIntegrationProviderRevokeResult {
  return {
    clientId,
    vendorIdentifier: 'sporjinal',
    providerName: 'Mock Provider',
    enabled: false,
    revokedAt: new Date().toISOString(),
  };
}

function getMockVendorIntegrationTokenCreateResult(
  input: VendorIntegrationTokenCreateInput,
): VendorIntegrationTokenCreateResult {
  const vendorIdentifier = input.vendorIdentifier.trim();
  const providerName = input.providerName.trim();
  return {
    clientId: `mock-${vendorIdentifier || 'vendor'}-integration-client`,
    vendorIdentifier,
    providerName,
    providerCode: input.providerCode,
    scopes: [...input.scopes],
    token: `spg_vi_mock_${vendorIdentifier || 'vendor'}_${Date.now()}`,
    tokenWarning: 'Sensitive: this plaintext token is shown only once. Store it securely.',
  };
}

function calculateMockSupportDueAt(priority: SupportTicket['priority'], baseDate = new Date()) {
  const hours = priority === 'high' ? 4 : priority === 'low' ? 48 : 24;
  return new Date(baseDate.getTime() + hours * 60 * 60 * 1000).toISOString();
}

function buildMockSupportContextSummary(snapshot: unknown): SupportTicketContextSummary | null {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return null;
  }
  const source = snapshot as Record<string, unknown>;
  const summary: SupportTicketContextSummary = {};
  for (const key of ['route', 'path', 'orderNumber', 'returnNumber', 'status'] as const) {
    const value = source[key];
    if (typeof value === 'string' || typeof value === 'number') {
      summary[key] = String(value);
    }
  }
  const flags = ['trackingPresent', 'returnTrackingPresent', 'returnCarrierPresent', 'shipmentTrackingPresent', 'pdfAvailable', 'labelAvailable']
    .reduce<Record<string, boolean>>((accumulator, key) => {
      if (typeof source[key] === 'boolean') {
        accumulator[key] = source[key];
      }
      return accumulator;
    }, {});
  if (Object.keys(flags).length) {
    summary.flags = flags;
  }
  return Object.keys(summary).length ? summary : null;
}

function toMockVendorSupportTicket(ticket: SupportTicket): SupportTicket {
  const safeTicket: SupportTicket = {
    ...ticket,
    contextSnapshot: undefined,
    notes: undefined,
  };
  return {
    ...safeTicket,
    contextSummary: ticket.contextSummary ?? buildMockSupportContextSummary(ticket.contextSnapshot),
    firstResponseDueAt: null,
    nextResponseDueAt: null,
    escalatedAt: null,
    escalationReason: null,
    sla: null,
    notes: undefined,
  };
}

const supportCategories: SupportTicketCategory[] = ['ORDER', 'RETURN', 'REFUND', 'SHIPMENT', 'TRACKING', 'PAYOUT', 'INVOICE', 'OTHER'];

function buildMockSupportAnalytics(): SupportAnalytics {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const tickets = mockSupportTickets;
  const openTickets = tickets.filter((ticket) => ['OPEN', 'IN_REVIEW', 'WAITING_FOR_VENDOR'].includes(ticket.status));
  const overdueTickets = tickets.filter((ticket) => ticket.sla?.isOverdue);
  const resolvedTickets = tickets.filter((ticket) => ticket.resolvedAt || ticket.closedAt);
  const vendorMap = new Map<string, {
    vendorId: string;
    vendorName: string | null;
    ticketCount: number;
    unresolvedCount: number;
    overdueCount: number;
  }>();
  const assigneeMap = new Map<string, {
    assigneeName: string;
    ticketCount: number;
    overdueCount: number;
    unassignedOpenTickets: number;
  }>();

  for (const ticket of tickets) {
    const vendorEntry = vendorMap.get(ticket.vendorId) ?? {
      vendorId: ticket.vendorId,
      vendorName: ticket.vendorName,
      ticketCount: 0,
      unresolvedCount: 0,
      overdueCount: 0,
    };
    vendorEntry.ticketCount += 1;
    vendorEntry.unresolvedCount += ['OPEN', 'IN_REVIEW', 'WAITING_FOR_VENDOR'].includes(ticket.status) ? 1 : 0;
    vendorEntry.overdueCount += ticket.sla?.isOverdue ? 1 : 0;
    vendorMap.set(ticket.vendorId, vendorEntry);

    const assigneeName = ticket.assigneeName ?? 'Unassigned';
    const assigneeEntry = assigneeMap.get(assigneeName) ?? {
      assigneeName,
      ticketCount: 0,
      overdueCount: 0,
      unassignedOpenTickets: 0,
    };
    assigneeEntry.ticketCount += 1;
    assigneeEntry.overdueCount += ticket.sla?.isOverdue ? 1 : 0;
    assigneeEntry.unassignedOpenTickets += assigneeName === 'Unassigned' && ticket.status === 'OPEN' ? 1 : 0;
    assigneeMap.set(assigneeName, assigneeEntry);
  }

  return {
    generatedAt: now.toISOString(),
    kpis: {
      openTickets: openTickets.length,
      overdueTickets: overdueTickets.length,
      avgFirstResponseHours: null,
      avgResolutionHours: null,
      waitingOnVendor: tickets.filter((ticket) => ticket.status === 'WAITING_FOR_VENDOR').length,
      resolvedToday: resolvedTickets.filter((ticket) => (ticket.resolvedAt ?? ticket.closedAt)?.slice(0, 10) === today).length,
    },
    categoryInsights: supportCategories.map((category) => {
      const categoryTickets = tickets.filter((ticket) => ticket.category === category);
      const categoryOverdue = categoryTickets.filter((ticket) => ticket.sla?.isOverdue).length;
      return {
        category,
        ticketCount: categoryTickets.length,
        overdueCount: categoryOverdue,
        overduePercent: categoryTickets.length ? Math.round((categoryOverdue / categoryTickets.length) * 1000) / 10 : 0,
        avgResolutionHours: null,
      };
    }),
    vendorInsights: [...vendorMap.values()].map((entry) => ({
      ...entry,
      overduePercent: entry.ticketCount ? Math.round((entry.overdueCount / entry.ticketCount) * 1000) / 10 : 0,
      avgResolutionHours: null,
      needsAttention: entry.overdueCount > 0 || entry.unresolvedCount >= 3,
    })),
    slaInsights: {
      overdueTickets: overdueTickets.length,
      overduePercent: tickets.length ? Math.round((overdueTickets.length / tickets.length) * 1000) / 10 : 0,
      avgResponseDelayHours: null,
      avgResolutionHours: null,
      breachesByCategory: supportCategories
        .map((category) => ({
          category,
          overdueCount: tickets.filter((ticket) => ticket.category === category && ticket.sla?.isOverdue).length,
        }))
        .filter((entry) => entry.overdueCount > 0),
    },
    assignmentInsights: [...assigneeMap.values()].map((entry) => ({
      ...entry,
      avgFirstResponseHours: null,
    })),
    trends: Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now.getTime() - (6 - index) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return {
        date,
        created: tickets.filter((ticket) => ticket.createdAt.slice(0, 10) === date).length,
        resolved: resolvedTickets.filter((ticket) => (ticket.resolvedAt ?? ticket.closedAt)?.slice(0, 10) === date).length,
        overdue: 0,
      };
    }),
  };
}

const mockShippingConfigs = new Map<string, VendorShippingConfig>();
const mockShipmentAllocations = new Map<string, {
  allocationId: string; vendorId: string; provider: ShippingProvider;
  shipmentStatus: 'created'; hasLabel: boolean; execution?: ShipmentExecution;
}>();

function buildMockOrderListShipmentEvidence(order: OrderSummary): NonNullable<OrderSummary['shipmentActionEvidence']> {
  const known = [...mockShipmentAllocations].filter(([, execution]) => execution.allocationId === order.id);
  const current = known.find(([, execution]) => execution.vendorId === order.assignedVendorId);
  const allocationExecutionEvidence = known.length > 0 ? 'present' as const : 'not_loaded' as const;
  return {
    allocationExecutionEvidence,
    currentVendorExecution: current ? { id: current[0], provider: current[1].provider,
      shipmentStatus: current[1].shipmentStatus, hasLabel: current[1].hasLabel } : null,
    newOutboundEligibility: order.outboundMethodSnapshot === 'KARGONOMI' && known.length === 0 ? {
      assessment: 'not_evaluated', reasonCode: 'EXECUTION_EVIDENCE_NOT_LOADED',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'not_loaded',
    } : {
      assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY',
      coverage: 'outside_approved_policy', evidence: 'complete',
    },
  };
}

function getMockShipmentAllocation(shipmentExecutionId: string, vendorId: string) {
  const shipment = mockShipmentAllocations.get(shipmentExecutionId);
  if (!shipment || shipment.vendorId !== vendorId) {
    throw new ApiError('Shipment execution not found for the selected vendor.', 'server', { status: 404 });
  }
  return shipment.allocationId;
}

export const runtimeServices = {
  runtime: {
    health: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realRuntime.getBackendHealth({ signal: options.signal })
        : Promise.resolve({
            ok: true,
            status: 'ok' as const,
            service: 'vendor-dashboard-backend',
            version: 'mock',
            gitCommit: null,
            environment: 'mock',
            timestamp: new Date().toISOString(),
            dbReachable: false,
            migrationsReachable: false,
          }),
  },
  vendors: {
    directory: (
      options: ReadRequestOptions & { search?: string | null; status?: VendorDirectoryStatusFilter; cursor?: string | null } = {},
    ): Promise<VendorDirectoryResponse> => {
      if (runtimeConfig.apiMode === 'real') {
        return realVendors.listAdminVendors({
          signal: options.signal,
          search: options.search,
          status: options.status,
          limit: options.limit,
          cursor: options.cursor,
        });
      }

      const search = options.search?.trim().toLowerCase() ?? '';
      const status = options.status ?? 'all';
      const now = new Date().toISOString();
      const vendors = (getCurrentUser()?.vendorDetails ?? []).map((vendor) => {
        const restricted = String(vendor.status ?? 'active').toLowerCase() !== 'active';
        return {
          vendorId: vendor.vendorId,
          vendorName: vendor.vendorName,
          status: vendor.status ?? 'active',
          statusLabel: restricted ? 'Restricted' as const : 'Active' as const,
          restrictionReason: restricted ? vendor.restrictionReason ?? null : null,
          restrictedAt: restricted ? vendor.restrictionChangedAt ?? null : null,
          updatedAt: vendor.restrictionChangedAt ?? now,
          createdAt: now,
          profileUrl: `/admin/vendors/${encodeURIComponent(vendor.vendorId)}`,
        };
      }).filter((vendor) => {
        const matchesSearch = !search
          || vendor.vendorId.toLowerCase().includes(search)
          || vendor.vendorName.toLowerCase().includes(search);
        const matchesStatus = status === 'all'
          || (status === 'active' && vendor.status === 'active')
          || (status === 'restricted' && vendor.status !== 'active');
        return matchesSearch && matchesStatus;
      });

      return Promise.resolve({
        vendors,
        hasMore: false,
        nextCursor: null,
        generatedAt: now,
        filters: {
          search: search || null,
          status,
          limit: options.limit ?? 100,
        },
      });
    },
    status: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.getVendorStatus(vendorId, { signal: options.signal })
        : Promise.resolve({
            vendorId,
            vendorName: getCurrentVendorContext().vendorName || vendorId,
            status: getCurrentVendorContext().status ?? 'active',
            restricted: String(getCurrentVendorContext().status ?? 'active').toLowerCase() !== 'active',
            restrictionReason: getCurrentVendorContext().restrictionReason ?? null,
            changedByUserId: getCurrentVendorContext().restrictionChangedByUserId ?? null,
            changedByEmail: getCurrentVendorContext().restrictionChangedByEmail ?? null,
            changedAt: getCurrentVendorContext().restrictionChangedAt ?? null,
          }),
    billingProfile: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.getVendorBillingProfile(vendorId, { signal: options.signal })
        : Promise.resolve(null),
    billingLegalSelfView: (options: ReadRequestOptions = {}): Promise<VendorBillingLegalSelfView | null> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.getVendorBillingLegalSelfView({ signal: options.signal })
        : Promise.resolve(null),
    profileAuditLogs: (vendorId = getCurrentVendorId(), options: ReadRequestOptions & { section?: string | null; limit?: number } = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.listVendorProfileAuditLogs(vendorId, {
            signal: options.signal,
            section: options.section,
            limit: options.limit,
          })
        : Promise.resolve([]),
    updateBillingProfile: (vendorId: string, input: VendorBillingProfileInput) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.updateVendorBillingProfile(vendorId, input)
        : Promise.resolve({
            id: `mock-billing-profile-${vendorId}`,
            vendorId,
            legalCompanyName: input.legalCompanyName,
            taxNumber: input.taxNumber,
            taxOffice: input.taxOffice,
            billingAddress: input.billingAddress,
            billingCity: input.billingCity ?? null,
            billingDistrict: input.billingDistrict ?? null,
            iban: input.iban ?? null,
            authorizedPerson: input.authorizedPerson ?? null,
            billingEmail: input.billingEmail ?? null,
            billingPhone: input.billingPhone ?? null,
            legalEntityType: input.legalEntityType ?? null,
            logoIsbasiCustomerCode: input.logoIsbasiCustomerCode ?? null,
            logoIsbasiCustomerId: null,
            logoIsbasiEinvoiceEligible: null,
            logoIsbasiLastCheckedAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }),
    updateStatus: (vendorId: string, input: VendorStatusInput) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.updateVendorStatus(vendorId, input)
        : Promise.resolve({
            vendorId,
            vendorName: getCurrentVendorContext().vendorName || vendorId,
            status: input.status,
            restricted: input.status !== 'active',
            restrictionReason: input.reason ?? null,
            changedByUserId: null,
            changedByEmail: getCurrentUser()?.email ?? null,
            changedAt: new Date().toISOString(),
          }),
    provision: (input: VendorProvisioningInput): Promise<VendorProvisioningResult> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.provisionVendor(input)
        : Promise.resolve({
            vendorId: input.vendorId,
            vendorName: input.vendorName,
            adminUserId: `mock-admin-${input.vendorId}`,
            adminEmail: input.adminEmail,
            temporaryPassword: `mock-${input.vendorId}-temporary-password`,
            vendorStatus: 'inactive',
            restrictionReason: input.restrictionReason,
          }),
    loginUsers: (vendorId: string, options: ReadRequestOptions = {}): Promise<VendorLoginUsersResponse> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.listVendorLoginUsers(vendorId, { signal: options.signal })
        : Promise.resolve({ vendorId, users: [] }),
    resetPassword: (vendorId: string, userId: string, input: VendorPasswordResetInput): Promise<VendorPasswordResetResult> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.resetVendorUserPassword(vendorId, userId, input)
        : Promise.reject(new Error('Password reset requires the real Admin API.')),
    passwordResetOperation: (vendorId: string, operationId: string): Promise<VendorPasswordResetOperation> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.getVendorPasswordResetOperation(vendorId, operationId)
        : Promise.reject(new Error('Password reset history requires the real Admin API.')),
    probeLogoIsbasiLogin: () =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.probeLogoIsbasiLogin()
        : Promise.resolve({
            ok: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'login_probe' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            login: {
              responseKeys: ['data', 'ok'],
              accessTokenPresent: true,
              tenantIdPresent: true,
              userIdPresent: false,
              userEmailPresent: false,
              userNamePresent: false,
              tokenPreview: 'mock-t...oken',
            },
          }),
    discoverLogoIsbasiFirms: () =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.discoverLogoIsbasiFirms()
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'firms_discovery' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            count: 1,
            sampleFirms: [
              {
                id: 'mock-logo-firm-1',
                code: 'LOGO-MOCK-1',
                name: 'Mock Vendor Legal Name',
                firmType: 'customer',
                taxNumberMasked: '11******11',
                eInvoiceResponsible: true,
                eArchiveResponsible: false,
              },
            ],
          }),
    discoverLogoIsbasiInvoices: () =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.discoverLogoIsbasiInvoices()
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'invoice_list_discovery' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            count: 1,
            sampleInvoices: [
              {
                id: 'mock-logo-invoice-1',
                invoiceNumber: 'MCK202600001',
                date: '2026-06-08',
                amount: '120.00',
                currency: 'TL',
                scenario: 'TEMELFATURA',
                status: 'draft',
                invoiceType: 'SATIS',
                customerName: 'Mock Vendor Legal Name',
              },
            ],
          }),
    discoverLogoIsbasiIncomingEinvoices: () =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.discoverLogoIsbasiIncomingEinvoices()
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'incoming_einvoice_discovery' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            count: 1,
            responseKeys: ['data'],
            sampleInvoices: [
              {
                invoiceId: 'mock-incoming-einvoice-1',
                uuId: 'mock-uuid-1',
                type: '1',
                typeDesc: 'e-Fatura',
                issueDate: '2026-06-08',
                amount: '240.00',
                currency: 'TL',
                supplier: 'Mock Supplier Ltd.',
                supplierTcknVknMasked: '22******22',
                invoiceType: 'SATIS',
                status: 'received',
                statusCode: '100',
                eGovermentType: '1',
                eGovermentTypeDesc: 'e-Fatura',
              },
            ],
          }),
    discoverLogoIsbasiServices: (): Promise<LogoIsbasiProductServiceDiscoveryResult> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.discoverLogoIsbasiServices()
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'product_service_discovery' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            count: 1,
            responseKeys: ['data'],
            sampleItems: [
              {
                id: 'mock-service-1',
                code: 'SPORGYM-COMMISSION',
                name: 'Sporgym Pazaryeri Komisyon Hizmeti',
                type: '2',
                vat: '20',
                unit: 'Adet',
              },
            ],
          }),
    fetchLogoIsbasiInvoicePdf: (_uuid: string): Promise<LogoIsbasiInvoicePdfProbeResult> =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.fetchLogoIsbasiInvoicePdf(_uuid)
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'invoice_pdf_probe' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            contentType: 'application/pdf',
            contentLength: 1024,
            bodyKind: 'pdf' as const,
            pdfDetected: true,
            firstBytesPreview: '%PDF-1.4',
            endpoint: 'https://logo.example.test/api/v1.0/einvoices/DocumentDatawithuuid?uuid=mock&fileFormat=PDF',
          }),
    inspectLogoIsbasiInvoice: (invoiceId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.inspectLogoIsbasiInvoice(invoiceId)
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'invoice_detail_discovery' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            httpStatus: 200,
            invoice: {
              invoiceId,
              currency: 'TL',
              invoiceType: 'SATIS',
              scenario: 'TEMELFATURA',
              customer: {
                id: 'mock-logo-firm-1',
                code: 'LOGO-MOCK-1',
                name: 'Mock Vendor Legal Name',
                taxNumberMasked: '11******11',
                emailMasked: 'b***@example.test',
                phoneMasked: '***33',
              },
              lineItems: [
                {
                  productCode: 'SPORGYM-COMMISSION',
                  name: 'Pazaryeri Komisyon Hizmeti',
                  quantity: '1',
                  unitPrice: '100',
                  amount: '100',
                  vatRate: '20',
                  rawShape: ['amount', 'name', 'productCode', 'quantity', 'unitPrice', 'vatRate'],
                },
              ],
              eGovernmentInvoice: {
                scenario: 'TEMELFATURA',
                sendType: 'ELEKTRONIK',
              },
              eArchivePortalInvoice: null,
            },
            shape: {
              hasEGovernmentInvoice: true,
              eGovernmentInvoiceKeys: ['scenario', 'sendType'],
              hasEArchivePortalInvoice: false,
              eArchivePortalInvoiceKeys: [],
              currency: 'TL',
              invoiceType: 'SATIS',
              scenario: 'TEMELFATURA',
              lineItemShape: ['amount', 'name', 'productCode', 'quantity', 'unitPrice', 'vatRate'],
            },
          }),
    matchVendorLogoIsbasiFirm: (vendorId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.matchVendorLogoIsbasiFirm(vendorId)
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'firm_match_probe' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false,
            vendorId,
            billingProfilePresent: true,
            searchedBy: {
              logoIsbasiCustomerCodePresent: false,
              taxNumberOrTcknPresent: true,
              legalCompanyNamePresent: true,
            },
            count: 1,
            matchStatus: 'exact_match' as const,
            matchMethod: 'taxNumberOrTckn' as const,
            exactMatch: {
              id: 'mock-logo-firm-1',
              code: 'LOGO-MOCK-1',
              name: 'Mock Vendor Legal Name',
              firmType: 'customer',
              taxNumberMasked: '11******11',
              eInvoiceResponsible: true,
              eArchiveResponsible: false,
            },
            possibleMatches: [],
            warnings: [],
          }),
    bindVendorLogoIsbasiFirm: (vendorId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.bindVendorLogoIsbasiFirm(vendorId)
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'firm_bind_probe' as const,
            writesPerformed: true,
            externalApiCallAttempted: false,
            vendorId,
            matchStatus: 'exact_match' as const,
            matchMethod: 'logoIsbasiCustomerCode' as const,
            logoIsbasiCustomerCode: 'LOGO-MOCK-1',
            logoIsbasiCustomerId: 'mock-logo-firm-1',
            logoIsbasiEinvoiceEligible: true,
            logoIsbasiLastCheckedAt: new Date().toISOString(),
            previousBinding: {
              logoIsbasiCustomerCode: null,
              logoIsbasiCustomerId: null,
            },
            newBinding: {
              logoIsbasiCustomerCode: 'LOGO-MOCK-1',
              logoIsbasiCustomerId: 'mock-logo-firm-1',
            },
            matchedFirm: {
              name: 'Mock Vendor Legal Name',
              code: 'LOGO-MOCK-1',
              taxNumberMasked: '11******11',
            },
          }),
    previewLogoIsbasiCommissionInvoice: (vendorId: string, input: LogoIsbasiCommissionInvoicePreviewInput) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.previewLogoIsbasiCommissionInvoice(vendorId, input)
        : Promise.resolve({
            ok: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'commission_invoice_preview' as const,
            writesPerformed: false as const,
            externalApiCallAttempted: false as const,
            payload: {
              invoiceId: 0,
              customer: {
                name: 'Mock Vendor Legal Name',
                tcknVkn: '11*******11',
              },
              shippingAddress: {
                title: 'Mock Vendor Legal Name',
                name: 'Mock Vendor Legal Name',
                address: 'Mock billing address',
                city: 'Istanbul',
                district: 'Kadikoy',
                emailAddress: 'billing@mock.test',
                phone: '+905551112233',
              },
              currency: input.currency,
              description: input.description,
              eGovernmentInvoice: {
                eGovernmentType: 0,
                invoiceTypeForEinvoice: 2,
                eInvoiceProfile: 1,
              },
              eArchivePortalInvoice: {
                eGovernmentType: 0,
                dispatchIncluded: false,
              },
              salesInvoiceDetails: [
                {
                  quantity: 1,
                  taxRate: input.vatRate,
                  price: input.commissionAmount,
                  productDetail: {
                    itemType: 2,
                    name: 'Sporgym Pazaryeri Komisyon Hizmeti',
                  },
                },
              ],
            },
            warnings: [],
          }),
    createLogoIsbasiTestInvoice: (vendorId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realVendors.createLogoIsbasiTestInvoice(vendorId)
        : Promise.resolve({
            ok: true,
            success: true,
            provider: 'LOGO_ISBASI' as const,
            mode: 'test_invoice_create' as const,
            writesPerformed: true,
            externalApiCallAttempted: false,
            vendorId,
            httpStatus: 200,
            upstreamStatus: 200,
            responseKeys: ['data'],
            invoiceId: 'mock-test-invoice-1',
            uuid: 'mock-test-invoice-uuid',
            ettn: 'mock-test-invoice-ettn',
            requestPayload: {
              invoiceId: 0,
              customer: {
                code: 'LOGO-MOCK-1',
                name: 'Mock Vendor Legal Name',
                tcknVkn: '11******11',
                isPerson: false,
              },
              shippingAddress: {
                title: 'Mock Vendor Legal Name',
                name: 'Mock Vendor Legal Name',
                address: 'Mock billing address',
                city: 'Istanbul',
                district: 'Kadikoy',
                emailAddress: 'billing@mock.test',
                phone: '+905551112233',
              },
              currency: 'TL',
              description: 'SPORGYM TEST KOMİSYON FATURASI',
              eGovernmentInvoice: {
                eGovernmentType: 0,
                invoiceTypeForEinvoice: 2,
                eInvoiceProfile: 1,
              },
              eArchivePortalInvoice: {
                eGovernmentType: 0,
                dispatchIncluded: false,
              },
              salesInvoiceDetails: [
                {
                  quantity: 1,
                  taxRate: 20,
                  price: 1,
                },
              ],
            },
            responseBody: {
              data: {
                id: 'mock-test-invoice-1',
                uuid: 'mock-test-invoice-uuid',
                ettn: 'mock-test-invoice-ettn',
              },
            },
          }),
  },
  auth: {
    async login(
      email: string,
      password: string,
      options: {
        authAttemptId?: string;
        authFlowId?: string;
        authRequestId?: string;
        authStartedAtMs?: number;
        signal?: AbortSignal;
      } = {},
    ): Promise<{ token: string | null; user: CurrentUser }> {
      if (runtimeConfig.apiMode === 'real') {
        const authFlowId = options.authFlowId ?? options.authAttemptId ?? null;
        recordAuthDiagnostic('AUTH_RUNTIME_LOGIN_ENTER', {
          flowId: authFlowId,
          stage: 'runtime_services_auth_login_enter',
          outcome: 'started',
          requestId: options.authRequestId ?? null,
          source: 'runtimeServices.auth.login',
          resultCategory: 'started',
          durationMs: typeof options.authStartedAtMs === 'number' ? Date.now() - options.authStartedAtMs : null,
          requestPath: '/auth/login',
          requestMethod: 'POST',
          credentialsMode: 'include',
          signalExists: Boolean(options.signal),
          signalAborted: Boolean(options.signal?.aborted),
        });
        const loginResponse = await backendAuth.login(email, password, {
          authAttemptId: options.authAttemptId,
          authFlowId: options.authFlowId,
          authRequestId: options.authRequestId,
          authStartedAtMs: options.authStartedAtMs,
          signal: options.signal,
        });
        return {
          token: null,
          user: createCurrentUserFromVendorAccess({
            email: loginResponse.user.email,
            name: loginResponse.user.name,
            role: loginResponse.user.role,
            status: loginResponse.user.status,
            vendorAccess: loginResponse.user.vendorAccess,
          }),
        };
      }

      const demoUser = getDemoUserByCredentials(email, password);
      if (!demoUser) {
        throw new Error('Invalid credentials. Use one of the demo accounts listed below.');
      }

      return {
        token: createMockSession(),
        user: {
          email: demoUser.email,
          name: demoUser.name,
          role: demoUser.role,
          vendorAccess: demoUser.vendorAccess,
          vendorDetails: demoUser.vendorDetails,
          canSwitchVendors: demoUser.canSwitchVendors,
          defaultVendorId: demoUser.defaultVendorId,
        },
      };
    },
    async me(options: { authAttemptId?: string; authFlowId?: string; authRequestId?: string; signal?: AbortSignal } = {}) {
      if (runtimeConfig.apiMode === 'real') {
        const user = await backendAuth.me({
          authAttemptId: options.authAttemptId,
          authFlowId: options.authFlowId,
          authRequestId: options.authRequestId,
          signal: options.signal,
        });
        return createCurrentUserFromVendorAccess({
          email: user.email,
          name: user.name,
          role: user.role,
          status: user.status,
          vendorAccess: user.vendorAccess,
        });
      }

      return null;
    },
    async logout() {
      if (runtimeConfig.apiMode === 'real') {
        await backendAuth.logout();
      }
    },
  },
  dashboard: {
    summary: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDashboard.getDashboardOperationalSummary({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve(buildMockDashboardOperationalSummary(vendorId)),
  },
  orders: {
    list: (vendorId = getCurrentVendorId(), options: OrdersReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realOrders.listOrders({
            vendorId,
            signal: options.signal,
            headers: options.headers,
            limit: options.limit,
            offset: options.offset,
            workflow: options.workflow,
            search: options.search,
            allocationStatus: options.allocationStatus,
            fulfillmentStatus: options.fulfillmentStatus,
            shippingStatus: options.shippingStatus,
            blocked: options.blocked,
            trackingMissing: options.trackingMissing,
          })
        : Promise.resolve(
            filterMockVendorOrdersByListFilters(filterMockVendorOrdersByWorkflow(listMockOrders(vendorId), options.workflow), options).filter((order) =>
              !options.search || [order.id, order.sourceShopifyOrderId, order.sourceShopifyOrderNumber,
                order.customer, order.trackingNumber, order.carrier, order.allocationStatus,
                order.fulfillmentStatus, order.shippingStatus].some((field) =>
                String(field ?? '').toLowerCase().includes(options.search!.toLowerCase())),
            ).slice(
              options.offset ?? 0,
              (options.offset ?? 0) + (options.limit ?? 100),
            ).map((order) => ({
              ...order,
              // Known mock executions prove presence; fixtures cannot prove allocation-wide absence.
              shipmentActionEvidence: buildMockOrderListShipmentEvidence(order),
            })),
          ),
    workflowSummary: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realOrders.getVendorOrdersWorkflowSummary({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve(buildMockVendorOrdersWorkflowSummary(vendorId)),
    async detail(orderId: string, vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.getOrder(orderId, { vendorId, signal: options.signal });
      }

      const order = getMockOrder(orderId, vendorId);
      if (!order) {
        throw new ApiError('Order not found.', 'server', { status: 404 });
      }
      // Mock fixtures do not prove allocation-wide absence across all Vendors.
      // Keep that evidence unevaluated instead of granting a synthetic create decision.
      return {
        ...order,
        shipmentExecution: [...mockShipmentAllocations.values()].find((known) =>
          known.allocationId === order.id && known.vendorId === vendorId)?.execution ?? order.shipmentExecution ?? null,
        newOutboundEligibility: buildMockOrderListShipmentEvidence(order).newOutboundEligibility,
      };
    },
    async adminBreakdown(shopifyOrderId: string, options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.getAdminShopifyOrderBreakdown(shopifyOrderId, { signal: options.signal });
      }

      const breakdown = getShopifyOrderBreakdown(shopifyOrderId);
      if (!breakdown) {
        throw new ApiError('Shopify order not found.', 'server', { status: 404 });
      }
      return breakdown;
    },
    async returnAdminBlockedAllocationToVendor(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminReturnToVendorPayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.returnAdminBlockedAllocationToVendor(shopifyOrderId, allocationId, payload);
      }

      const breakdown = getShopifyOrderBreakdown(shopifyOrderId);
      if (!breakdown) {
        throw new ApiError('Shopify order not found.', 'server', { status: 404 });
      }
      void allocationId;
      void payload;
      return breakdown;
    },
    async addAdminAllocationResolutionNote(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminResolutionNotePayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.addAdminAllocationResolutionNote(shopifyOrderId, allocationId, payload);
      }

      const breakdown = getShopifyOrderBreakdown(shopifyOrderId);
      if (!breakdown) {
        throw new ApiError('Shopify order not found.', 'server', { status: 404 });
      }
      void allocationId;
      void payload;
      return breakdown;
    },
    async requestAdminCancelRefundReview(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminCancelRefundReviewPayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.requestAdminCancelRefundReview(shopifyOrderId, allocationId, payload);
      }

      const breakdown = getShopifyOrderBreakdown(shopifyOrderId);
      if (!breakdown) {
        throw new ApiError('Shopify order not found.', 'server', { status: 404 });
      }
      void allocationId;
      void payload;
      return breakdown;
    },
    async previewAdminShopifyRefund(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminShopifyRefundPreviewPayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.previewAdminShopifyRefund(shopifyOrderId, allocationId, payload);
      }

      void shopifyOrderId;
      void allocationId;
      void payload;
      throw new ApiError('Shopify refund preview is available in real API mode only.', 'server', { status: 400 });
    },
    async executeAdminShopifyRefund(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminShopifyRefundExecutionPayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.executeAdminShopifyRefund(shopifyOrderId, allocationId, payload);
      }

      void shopifyOrderId;
      void allocationId;
      void payload;
      throw new ApiError('Shopify refund execution is available in real API mode only.', 'server', { status: 400 });
    },
    async transferAdminAllocationEconomics(
      shopifyOrderId: string,
      allocationId: string,
      payload: AdminEconomicTransferPayload,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.transferAdminAllocationEconomics(shopifyOrderId, allocationId, payload);
      }

      throw new ApiError('Economic transfer is available in real API mode only.', 'server', { status: 400 });
    },
    async sendAdminProductPanelVariantDisableDryRun(shopifyOrderId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.sendAdminProductPanelVariantDisableDryRun(shopifyOrderId);
      }

      throw new ApiError('Product Panel dry-run send is available in real API mode only.', 'server', { status: 400 });
    },
    async submitFulfillmentTracking(allocationId: string, payload: SubmitFulfillmentTrackingPayload) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.submitFulfillmentTracking(allocationId, payload);
      }

      await new Promise((resolve) => {
        globalThis.setTimeout(resolve, 300);
      });

      const submittedAt = new Date().toISOString();

      return {
        ok: true as const,
        allocationId,
        trackingNumber: payload.trackingNumber,
        carrier: payload.carrier,
        trackingUrl: payload.trackingUrl ?? null,
        notifyCustomer: payload.notifyCustomer ?? false,
        fulfillmentStatus: 'fulfillment_submitted',
        shippingStatus: 'shipped',
        shopifySyncSource: 'mock',
        shopifyFulfillmentId: `mock-fulfillment-${allocationId}`,
        shopifyFulfillmentCreated: true,
        shopifyFulfillmentSkippedReason: null,
        shopifyFulfillmentOrderIdPresent: true,
        shopifyFulfillmentIdPresent: true,
        shopifyFulfillmentOrderLookupAttempted: true,
        shopifyFulfillmentOrderLookupSuccess: true,
        shopifyFulfillmentOrderCount: 1,
        shopifySelectedFulfillmentOrderIdPresent: true,
        fulfilledAt: submittedAt,
        shipmentCreatedAt: submittedAt,
        shipmentUpdatedAt: submittedAt,
      };
    },
    async reject(orderId: string, payload: RejectOrderPayload, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.rejectOrder(orderId, payload, { vendorId });
      }

      return rejectMockOrder(orderId, vendorId, payload);
    },
    async planAllocationSplit(
      allocationId: string,
      payload: AllocationSplitPlanPayload,
      vendorId = getCurrentVendorId(),
    ): Promise<AllocationSplitPlannerResponse> {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.planAllocationSplit(allocationId, payload, { vendorId });
      }

      const order = getMockOrder(allocationId, vendorId);
      return {
        ok: true,
        writesPerformed: false,
        canSplit: false,
        decision: 'blocked',
        blockers: order
          ? [{ code: 'mock_split_not_supported', message: 'Allocation split planning is only available in real API mode.' }]
          : [{ code: 'allocation_missing', message: 'Vendor allocation could not be found.' }],
        warnings: [],
        sourceAllocation: order
          ? {
              id: order.id,
              allocationStatus: order.allocationStatus,
              originalVendorId: order.originalVendorId,
              assignedVendorId: order.assignedVendorId,
              sourceShopifyOrderId: order.sourceShopifyOrderId,
              sourceShopifyOrderNumber: String(order.sourceShopifyOrderNumber),
            }
          : null,
        selectedLines: [],
        remainingLines: [],
        amountPlan: {
          originalAmount: 0,
          selectedAmount: 0,
          remainingAmount: 0,
        },
        proposedChildAllocation: {
          id: null,
          deterministic: true,
        },
      };
    },
    async splitAllocation(
      allocationId: string,
      payload: AllocationSplitExecutePayload,
      vendorId = getCurrentVendorId(),
    ): Promise<AllocationSplitExecutionResponse> {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.splitAllocation(allocationId, payload, { vendorId });
      }

      throw new ApiError('Allocation split execution is only available in real API mode.', 'server', { status: 409 });
    },
    async createShipmentExecution(allocationId: string, vendorId = getCurrentVendorId(), customerOverrides?: ShipmentCustomerOverrides) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.createShipmentExecution(allocationId, { vendorId, customerOverrides });
      }

      const submittedAt = new Date().toISOString();
      const id = `mock-shipment-kargonomi-${allocationId}`;
      const previous = mockShipmentAllocations.get(id);
      if (previous && previous.vendorId !== vendorId) {
        throw new ApiError('Previous Vendor shipment execution requires external shipment absence verification.', 'server', { status: 409 });
      }
      const execution: ShipmentExecution = {
        id,
        allocationId,
        vendorId,
        sourceShopifyOrderId: null,
        sourceShopifyOrderNumber: null,
        sourceShopifyFulfillmentId: null,
        provider: 'kargonomi' as const,
        providerShipmentId: `mock-kargonomi-${allocationId}`,
        trackingNumber: `KG-${allocationId.slice(-6).toUpperCase()}`,
        trackingUrl: null,
        labelUrl: null,
        shipmentStatus: 'created' as const,
        desi: '3.00',
        cargoIntegrationId: null,
        warehouseId: '112668',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        shippingCostLinked: false,
        createdAt: submittedAt,
        updatedAt: submittedAt,
      };
      mockShipmentAllocations.set(id, { allocationId, vendorId, provider: 'kargonomi', shipmentStatus: 'created', hasLabel: false, execution });
      return execution;
    },
    async retryShipmentExecution(shipmentExecutionId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.retryShipmentExecution(shipmentExecutionId);
      }

      const submittedAt = new Date().toISOString();
      const execution: ShipmentExecution = {
        id: shipmentExecutionId,
        allocationId: getMockShipmentAllocation(shipmentExecutionId, getCurrentVendorId()),
        vendorId: getCurrentVendorId(),
        sourceShopifyOrderId: null,
        sourceShopifyOrderNumber: null,
        sourceShopifyFulfillmentId: null,
        provider: 'kargonomi' as const,
        providerShipmentId: `mock-kargonomi-retry-${shipmentExecutionId.slice(-6).toUpperCase()}`,
        trackingNumber: `KG-${shipmentExecutionId.slice(-6).toUpperCase()}`,
        trackingUrl: null,
        labelUrl: null,
        shipmentStatus: 'created' as const,
        desi: '3.00',
        cargoIntegrationId: null,
        warehouseId: '112668',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        shippingCostLinked: false,
        createdAt: submittedAt,
        updatedAt: submittedAt,
      };
      const known = mockShipmentAllocations.get(shipmentExecutionId);
      if (known) mockShipmentAllocations.set(shipmentExecutionId, { ...known, hasLabel: false, execution });
      return execution;
    },
    async retryFailedShipmentExecution(
      shipmentExecutionId: string,
      vendorId = getCurrentVendorId(),
      customerOverrides?: ShipmentCustomerOverrides,
      useFullSenderDetailsForThisRetry?: boolean,
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.retryFailedShipmentExecution(shipmentExecutionId, {
          vendorId,
          customerOverrides,
          useFullSenderDetailsForThisRetry,
        });
      }

      const submittedAt = new Date().toISOString();
      const execution: ShipmentExecution = {
        id: shipmentExecutionId,
        allocationId: getMockShipmentAllocation(shipmentExecutionId, vendorId),
        vendorId,
        sourceShopifyOrderId: null,
        sourceShopifyOrderNumber: null,
        sourceShopifyFulfillmentId: null,
        provider: 'kargonomi' as const,
        providerShipmentId: `mock-kargonomi-recovery-${shipmentExecutionId.slice(-6).toUpperCase()}`,
        trackingNumber: null,
        trackingUrl: null,
        labelUrl: null,
        shipmentStatus: 'created' as const,
        desi: '3.00',
        cargoIntegrationId: null,
        warehouseId: '112668',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        shippingCostLinked: false,
        createdAt: submittedAt,
        updatedAt: submittedAt,
      };
      const known = mockShipmentAllocations.get(shipmentExecutionId);
      if (known && known.vendorId === vendorId) mockShipmentAllocations.set(shipmentExecutionId, { ...known, hasLabel: false, execution });
      return execution;
    },
    async refreshShipmentProviderData(shipmentExecutionId: string, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.refreshShipmentProviderData(shipmentExecutionId, { vendorId });
      }

      const submittedAt = new Date().toISOString();
      const known = mockShipmentAllocations.get(shipmentExecutionId);
      const execution: ShipmentExecution = {
        id: shipmentExecutionId,
        allocationId: getMockShipmentAllocation(shipmentExecutionId, vendorId),
        vendorId,
        sourceShopifyOrderId: null,
        sourceShopifyOrderNumber: null,
        sourceShopifyFulfillmentId: null,
        provider: 'kargonomi' as const,
        providerShipmentId: `mock-kargonomi-${shipmentExecutionId.slice(-6).toUpperCase()}`,
        trackingNumber: `KAR-${shipmentExecutionId.slice(-6).toUpperCase()}`,
        trackingUrl: null,
        labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
        shipmentStatus: 'created' as const,
        desi: '1.00',
        cargoIntegrationId: null,
        warehouseId: '112668',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        shippingCostLinked: false,
        providerCarrierName: 'Sürat Kargo',
        barcode: 'data:application/pdf;base64,JVBERi0xLjQ=',
        createdAt: submittedAt,
        updatedAt: submittedAt,
      };
      if (known && known.vendorId === vendorId) mockShipmentAllocations.set(shipmentExecutionId, { ...known, hasLabel: true, execution });
      return execution;
    },
    async shippingProviderDiagnostics(
      vendorId = getCurrentVendorId(),
      provider: ShippingProvider | 'navlungo' = 'kargonomi',
      options: ReadRequestOptions = {},
    ) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.getShippingProviderDiagnostics(provider, { vendorId, signal: options.signal });
      }

      if (provider === 'navlungo') {
        return {
          provider: 'navlungo' as const,
          supportedProviders: ['kargonomi' as const],
          executionReady: false,
          sandboxModeEnabled: false,
          shippingExecutionEnabled: false,
          providerSelected: false,
          providerEnabled: false,
          webhookIngestEnabled: false,
          baseUrlConfigured: false,
          apiKeyConfigured: false,
          cargoIntegrationIdConfigured: false,
          warehouseIdConfigured: false,
          defaultDesiConfigured: false,
          packageTypeUsed: '',
          notificationUrlConfigured: false,
          webhookRouteImplemented: false,
          receiverAddressAvailability: 'unknown_required' as const,
          dummyKargoSupport: 'not_implemented' as const,
          statusSyncSupport: 'not_implemented' as const,
          missing: ['inactive_shipping_provider'],
          deprecatedEnvFallbacks: [],
          warnings: ['Navlungo is passive. Kargonomi is the only active shipping provider.'],
          navlungo: {
            usernameConfigured: false,
            passwordConfigured: false,
            defaultSenderAddressIdConfigured: false,
            defaultBarcodeFormat: 'pdf-A6',
            defaultCarrierId: '9',
            authDiagnosticsAvailable: true,
            runtimeShipmentExecutionEnabled: true,
            returnReverseImplementation: 'not_implemented' as const,
          },
        };
      }

      return {
        provider,
        supportedProviders: ['kargonomi' as const],
        executionReady: false,
        sandboxModeEnabled: false,
        shippingExecutionEnabled: false,
        providerSelected: false,
        providerEnabled: false,
        webhookIngestEnabled: false,
        baseUrlConfigured: false,
        apiKeyConfigured: false,
        cargoIntegrationIdConfigured: false,
        warehouseIdConfigured: false,
        defaultDesiConfigured: false,
        packageTypeUsed: '',
        notificationUrlConfigured: false,
        webhookRouteImplemented: true,
        receiverAddressAvailability: 'confirmed_required' as const,
        dummyKargoSupport: 'not_implemented' as const,
        statusSyncSupport: 'not_implemented' as const,
        missing: ['SHIPPING_EXECUTION_ENABLED', 'KARGONOMI_BASE_URL', 'KARGONOMI_API_TOKEN'],
        deprecatedEnvFallbacks: [],
        warnings: ['Kargonomi return/reverse shipment is not implemented.'],
      };
    },
    async vendorShippingConfig(vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.getVendorShippingConfig({ vendorId, signal: options.signal });
      }

      return mockShippingConfigs.get(vendorId) ?? {
        vendorId, providerSelectionContract: 'explicit-v1', preferredProvider: null,
        shopifyLocationGid: null, outboundMethod: null, selectedIntegrationProvider: null,
        shippingEnabled: true, defaultDesi: '3.00', cargoIntegrationId: null,
        defaultWarehouseId: null, shippingVatPercent: '18.00', warehouses: [],
        providerMetadata: null, source: 'default', updatedAt: null,
      } satisfies VendorShippingConfig;
    },
    async adminVendorShippingConfig(vendorId: string, options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.getAdminVendorShippingConfig(vendorId, { signal: options.signal });
      }

      return runtimeServices.orders.vendorShippingConfig(vendorId, options);
    },
    async updateVendorShippingConfig(vendorId: string, input: VendorShippingConfigUpdate) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.updateVendorShippingConfig(vendorId, input);
      }

      const current = await runtimeServices.orders.vendorShippingConfig(vendorId);
      const fail = (message: string, code?: string): never => {
        throw new ApiError(message, 'server', { status: code ? 409 : 400, details: { message, ...(code ? { code } : {}) } });
      };
      if (input.preferredProviderSelection !== undefined && input.preferredProviderSelection !== 'explicit') {
        fail('preferredProviderSelection must be explicit.');
      }
      if (input.preferredProvider === null) fail('preferredProvider cannot be null; provider clearing is not supported.');
      if (input.preferredProvider !== undefined && input.preferredProvider !== 'kargonomi') {
        fail('Only the active Kargonomi provider may be selected.');
      }
      if (input.preferredProvider !== undefined && input.preferredProvider !== current.preferredProvider &&
          input.preferredProviderSelection !== 'explicit') {
        fail('Reload shipping configuration and explicitly select the provider before saving.',
          'shipping_provider_selection_confirmation_required');
      }
      if (input.defaultDesi !== undefined && (!Number.isFinite(input.defaultDesi) || input.defaultDesi <= 0)) fail('defaultDesi must be greater than zero.');
      if (input.shippingVatPercent !== undefined && (!Number.isFinite(input.shippingVatPercent) || input.shippingVatPercent < 0)) fail('shippingVatPercent must be zero or greater.');
      const outboundMethod = input.outboundMethod === undefined ? current.outboundMethod : input.outboundMethod;
      const selectedIntegrationProvider = outboundMethod === 'KARGONOMI' ? null :
        input.selectedIntegrationProvider === undefined ? current.selectedIntegrationProvider : input.selectedIntegrationProvider;
      const location = input.shopifyLocationGid === undefined ? current.shopifyLocationGid : input.shopifyLocationGid?.trim() || null;
      if (location && !/^gid:\/\/shopify\/Location\/[^\s/?#]+$/.test(location)) fail('shopifyLocationGid must be a Shopify Location GID.');
      if (outboundMethod === 'VENDOR_INTEGRATION' && selectedIntegrationProvider !== 'SOPYO') fail('Select an integration provider for outbound shipping.');
      if (outboundMethod === 'VENDOR_INTEGRATION' && selectedIntegrationProvider === 'SOPYO' && !location) fail('Shopify Location GID is required for Sopyo outbound shipping.');
      const preferredProvider = input.preferredProvider === undefined ? current.preferredProvider : input.preferredProvider;
      const warehouses = [...current.warehouses];
      for (const warehouse of input.warehouses ?? (input.defaultWarehouseId
        ? [{ warehouseId: input.defaultWarehouseId, isDefault: true }] : [])) {
        if (!/^\d+$/.test(warehouse.warehouseId)) fail('warehouseId must be numeric.');
        const provider = warehouse.provider ?? preferredProvider;
        if (!provider) fail('Warehouse provider is required when no provider is configured.');
        const index = warehouses.findIndex(item => item.vendorId === vendorId && item.provider === provider && item.warehouseId === warehouse.warehouseId);
        if (provider !== 'kargonomi' && index < 0) fail('Retired warehouse assignments are not supported.');
        const previous = warehouses[index];
        const saved = { ...previous, id: previous?.id ?? `mock-warehouse-${vendorId}-${provider}-${warehouse.warehouseId}`,
          vendorId, provider: provider!, warehouseId: warehouse.warehouseId,
          name: warehouse.name ?? previous?.name ?? null, address: warehouse.address ?? previous?.address ?? null,
          isDefault: warehouse.isDefault ?? previous?.isDefault ?? false };
        if (index < 0) warehouses.push(saved); else warehouses[index] = saved;
      }
      const saved: VendorShippingConfig = {
        ...current, preferredProvider, providerSelectionContract: 'explicit-v1',
        shopifyLocationGid: location, outboundMethod, selectedIntegrationProvider,
        shippingEnabled: input.shippingEnabled ?? current.shippingEnabled,
        defaultDesi: input.defaultDesi === undefined ? current.defaultDesi : input.defaultDesi.toFixed(2),
        cargoIntegrationId: input.cargoIntegrationId === undefined ? current.cargoIntegrationId : input.cargoIntegrationId,
        defaultWarehouseId: input.defaultWarehouseId === undefined ? current.defaultWarehouseId : input.defaultWarehouseId,
        shippingVatPercent: input.shippingVatPercent === undefined ? current.shippingVatPercent : input.shippingVatPercent.toFixed(2),
        providerMetadata: input.providerMetadata === undefined ? current.providerMetadata :
          current.preferredProvider === 'navlungo' && current.providerMetadata && input.providerMetadata &&
          typeof current.providerMetadata === 'object' && typeof input.providerMetadata === 'object' &&
          !Array.isArray(current.providerMetadata) && !Array.isArray(input.providerMetadata)
            ? { ...current.providerMetadata, ...input.providerMetadata } : input.providerMetadata,
        warehouses, source: 'configured', updatedAt: new Date().toISOString(),
      };
      // Mock runtime represents the expanded state; physical-schema gating is tested against PostgreSQL.
      mockShippingConfigs.set(vendorId, saved);
      return saved;
    },
    async syncKargonomiWarehouseDetails(vendorId: string, warehouseId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realOrders.syncKargonomiWarehouseDetails(vendorId, warehouseId);
      }

      const current = await runtimeServices.orders.vendorShippingConfig(vendorId);
      const existing = current.warehouses.find(item => item.provider === 'kargonomi' && item.warehouseId === warehouseId);
      if (!existing) throw new Error('Kargonomi warehouse is not configured for this vendor.');
      const syncedConfig: VendorShippingConfig = { ...current,
        warehouses: current.warehouses.map(item => item.id === existing.id ? { ...item,
          address: 'Synced warehouse address', syncStatus: {
            contactNamePresent: true, phonePresent: true, addressPresent: true, stateIdPresent: true, cityIdPresent: true,
            stateName: 'Istanbul', cityName: 'Kartal', syncedAt: new Date().toISOString(), lookupStatus: 'resolved', lookupError: null,
          } } : item), updatedAt: new Date().toISOString(),
      };
      mockShippingConfigs.set(vendorId, syncedConfig);

      return {
        ok: true,
        provider: 'KARGONOMI' as const,
        mode: 'warehouse_detail_sync' as const,
        vendorId,
        warehouseId,
        writesPerformed: true,
        warehouse: {
          contactNamePresent: true,
          phonePresent: true,
          addressPresent: true,
          stateName: 'Istanbul',
          cityName: 'Kadikoy',
          stateId: '34',
          cityId: '828',
        },
        syncedConfig,
        warnings: [],
      };
    },
  },
  returns: {
    list: (vendorId = getCurrentVendorId(), options: ReturnsReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realReturns.listReturns({ vendorId, signal: options.signal, headers: options.headers, limit: options.limit,
            offset: options.offset, search: options.search, workflow: options.workflow, status: options.status, source: options.source })
        : Promise.resolve(listMockReturns(vendorId).filter((item) =>
            !options.search || [item.id, item.sourceShopifyOrderId, item.sourceShopifyOrderNumber,
              item.sourceShopifyRefundId, item.sourceShopifyReturnId, item.customer, item.reason,
              item.itemTitle, item.displayTitle, item.variantTitle, item.refundedSkus?.join(' '),
              ...((item.refundedItems ?? []).flatMap((line) => [line.name, line.variantTitle, line.sku]))]
              .some((field) => String(field ?? '').toLowerCase().includes(options.search!.toLowerCase())),
          ).filter((item) => matchesReturnListFilters(item, options))
            .slice(options.offset ?? 0, (options.offset ?? 0) + (options.limit ?? 100))),
    statusOptions: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realReturns.listReturnStatusOptions({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve(Array.from(new Set(listMockReturns(vendorId).map((item) => item.status))).sort()),
    dashboard: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}): Promise<DashboardReturnSummary[]> =>
      runtimeConfig.apiMode === 'real'
        ? realReturns.listDashboardReturns({ vendorId, signal: options.signal, headers: options.headers, limit: options.limit, offset: options.offset })
        : Promise.resolve(listMockReturns(vendorId).map((returnRecord) => ({
            id: returnRecord.id,
            status: returnRecord.status,
            sourceShopifyRefundId: returnRecord.sourceShopifyRefundId,
            createdAt: returnRecord.date,
          }))),
    async detail(returnId: string, vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.getReturn(returnId, { vendorId, signal: options.signal });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      return returnRecord;
    },
    async kargonomiPreview(returnId: string, vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.getKargonomiReturnPreview(returnId, { vendorId, signal: options.signal });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }

      return {
        ok: true,
        provider: 'KARGONOMI',
        mode: 'return_preview',
        returnId,
        ready: false,
        missingFields: ['sender.cityId', 'sender.stateId', 'receiver.phone'],
        direction: 'CUSTOMER_TO_VENDOR',
        senderSource: 'CUSTOMER_ORDER_ADDRESS',
        receiverSource: 'VENDOR_KARGONOMI_WAREHOUSE',
        previewPayload: {
          shipment: {
            sender: {
              source: 'CUSTOMER_ORDER_ADDRESS',
              namePresent: true,
              phonePresent: false,
              addressPresent: true,
              districtPresent: true,
              cityId: null,
              stateId: null,
            },
            receiver: {
              source: 'VENDOR_KARGONOMI_WAREHOUSE',
              warehouseId: null,
              namePresent: true,
              phonePresent: false,
              addressPresent: true,
            },
          },
        },
        notes: ['Mock preview only. No Kargonomi API call was made.'],
      } satisfies KargonomiReturnPreview;
    },
    async createKargonomiReturnShipment(returnId: string, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.createKargonomiReturnShipment(returnId, { vendorId });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      return {
        ...returnRecord,
        returnProvider: 'kargonomi',
        returnProviderShipmentId: 'MOCK-KARGO-RETURN-1',
        returnReferenceId: 'RET-MOCK-KARGO-1',
        returnCarrierName: 'Kargonomi',
        returnTrackingNumber: 'MOCK-KARGO-TRACK-1',
        returnTrackingUrl: null,
        returnLabel: 'mock-kargonomi-label',
        returnProviderSnapshot: {
          provider: 'kargonomi',
          flow: 'return_shipment',
          kargonomiReturnShipmentSucceeded: true,
          shopifyReturnSyncSkippedReason: 'not_implemented',
        },
      };
    },
    async refreshKargonomiReturnProviderData(returnId: string, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.refreshKargonomiReturnProviderData(returnId, { vendorId });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      if (returnRecord.returnProvider?.toLowerCase() !== 'kargonomi' || !returnRecord.returnProviderShipmentId) {
        throw new ApiError('Kargonomi return provider data refresh requires a stored provider shipment id.', 'server', { status: 400 });
      }
      return {
        ...returnRecord,
        returnCarrierName: returnRecord.returnCarrierName ?? 'Kargonomi',
        returnTrackingNumber: returnRecord.returnTrackingNumber ?? 'MOCK-KARGO-RETURN-TRACK-1',
        returnLabel: returnRecord.returnLabel ?? 'mock-kargonomi-return-label',
        returnProviderSnapshot: {
          ...(returnRecord.returnProviderSnapshot ?? {}),
          provider: 'kargonomi',
          flow: 'return_provider_data_refresh',
          kargonomiReturnProviderDataRefreshSucceeded: true,
          createShipmentCalled: false,
          priceComparisonCalled: false,
          confirmShippingPriceCalled: false,
          getShipmentCalled: true,
          barcodeFetchCalled: true,
        },
      };
    },
    async syncKargonomiReturnToShopify(returnId: string, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.syncKargonomiReturnToShopify(returnId, { vendorId });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      if (returnRecord.returnProvider?.toLowerCase() !== 'kargonomi' || !returnRecord.returnProviderShipmentId) {
        throw new ApiError('Shopify return sync currently supports Kargonomi return shipments only.', 'server', { status: 400 });
      }
      if (!returnRecord.returnTrackingNumber) {
        throw new ApiError('Shopify return sync requires a return tracking number.', 'server', { status: 400 });
      }
      return {
        ...returnRecord,
        returnProviderSnapshot: {
          ...(returnRecord.returnProviderSnapshot ?? {}),
          shopifyReturnSyncAttempted: true,
          shopifyReturnSyncSucceeded: true,
          shopifyReturnTrackingSynced: true,
          shopifyReturnLabelSynced: Boolean(returnRecord.returnLabel),
          shopifyReturnSyncSkippedReason: null,
          shopifyReverseDeliveryId: 'gid://shopify/ReverseDelivery/mock',
          shopifyReverseFulfillmentOrderId: 'gid://shopify/ReverseFulfillmentOrder/mock',
          shopifyReturnSyncUserErrors: [],
          labelUploadAttempted: Boolean(returnRecord.returnLabel),
          labelUploadSucceeded: Boolean(returnRecord.returnLabel),
          labelUploadSkippedReason: returnRecord.returnLabel ? null : 'label_missing',
        },
      };
    },
    async markReceived(returnId: string, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.markReturnReceived(returnId, { vendorId });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      return {
        ...returnRecord,
        vendorReceivedAt: new Date().toISOString(),
      };
    },
    async review(returnId: string, input: { decision: 'approved' | 'rejected'; reason?: string }, vendorId = getCurrentVendorId()) {
      if (runtimeConfig.apiMode === 'real') {
        return realReturns.reviewReturn(returnId, input, { vendorId });
      }

      const returnRecord = getMockReturn(returnId, vendorId);
      if (!returnRecord) {
        throw new ApiError('Return not found.', 'server', { status: 404 });
      }
      return {
        ...returnRecord,
        vendorReceivedAt: returnRecord.vendorReceivedAt ?? new Date().toISOString(),
        vendorReviewedAt: new Date().toISOString(),
        vendorDecision: input.decision,
        vendorDecisionReason: input.decision === 'rejected' ? input.reason ?? null : null,
      };
    },
  },
  finance: {
    payments: (vendorId:string,audience:'ADMIN'|'VENDOR',query:import('../lib/api/contracts').HistoryReadQuery,signal?:AbortSignal) => runtimeConfig.apiMode==='real'
      ? realFinance.getPaymentRegistry(vendorId,audience,query,signal)
      : Promise.resolve({version:1 as const,scope:{vendorId,audience},asOf:new Date().toISOString(),readOnly:true as const,page:{requestCursor:query.cursor??null,nextCursor:null,totalRecords:0,matchingCount:0,query:{q:query.q??'',status:query.status??'all',...(query.paidFrom?{paidFrom:query.paidFrom}:{}),...(query.paidBefore?{paidBefore:query.paidBefore}:{})}},items:[]}),
    payment: (vendorId:string,audience:'ADMIN'|'VENDOR',id:string,signal?:AbortSignal) => runtimeConfig.apiMode==='real'
      ? realFinance.getPaymentEvidence(vendorId,audience,id,signal)
      : Promise.reject(new Error('No synthetic payment evidence exists.')),
    sources: (vendorId:string,audience:'ADMIN'|'VENDOR',options:ReadRequestOptions&{query?:import('../lib/api/contracts').RegistryQuery&{cursor?:string}}={}) => runtimeConfig.apiMode==='real'
      ? realFinance.getFinancialSources(vendorId,audience,options)
      : Promise.resolve({version:1 as const,asOf:new Date().toISOString(),timezone:'Europe/Istanbul' as const,scope:{vendorId,audience},readOnly:true as const,page:{requestCursor:options.query?.cursor??null,nextCursor:null,totalRecords:0,matchingCount:0,query:registryRequest('sources',options.query).query},coverage:{limit:50 as const,returned:0,totalSourceRecords:0,hasMore:false,complete:!options.query?.cursor},sources:[]} as import('../lib/api/contracts').FinancialSourceRegistry),
    source: (vendorId:string,audience:'ADMIN'|'VENDOR',type:import('../lib/api/contracts').FinancialSourceType,id:string,options:ReadRequestOptions={}) => runtimeConfig.apiMode==='real'
      ? realFinance.getFinancialSource(vendorId,audience,type,id,options)
      : Promise.reject(new Error('No synthetic financial source detail exists.')),
    settlements: (vendorId:string, options:ReadRequestOptions&{query?:import('../lib/api/contracts').RegistryQuery&{cursor?:string}}={}) => runtimeConfig.apiMode==='real'
      ? realFinance.getSettlementRegistry(vendorId,options)
      : Promise.resolve({version:1 as const,asOf:new Date().toISOString(),vendorId,readOnly:true as const,page:{requestCursor:options.query?.cursor??null,nextCursor:null,totalRecords:0,matchingCount:0,query:registryRequest('settlements',options.query).query},coverage:{limit:50 as const,returned:0,hasMore:false,complete:!options.query?.cursor},settlements:[]}),
    settlement: (vendorId:string,id:string,options:ReadRequestOptions={}) => runtimeConfig.apiMode==='real'
      ? realFinance.getSettlementDetail(vendorId,id,options)
      : Promise.reject(new Error('No synthetic Settlement detail exists.')),

    position: (scope: import('../lib/api/contracts').FinancePositionScope, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getFinancePosition(scope, {signal:options.signal})
        : Promise.resolve(getMockFinancePosition(scope)),
    recordById: (vendorId: string, ledgerId: string, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getFinanceRecordById({ vendorId, ledgerId, signal: options.signal })
        : Promise.resolve({
            vendorId,
            record: getMockFinanceDashboard(vendorId).transactions.find((record) => record.id === ledgerId) ?? null,
          }),
    transactions: (vendorId = getCurrentVendorId(), options: {
      search?: string; status?: string; category?: string; workflow?: string; createdFrom?:string; createdBefore?:string;
      cursor?: string | null; reference?: FinanceTransactionReference; legacyReferences?: FinanceLegacyReference[];
      signal?: AbortSignal; audience?: 'admin' | 'vendor';
    } = {}) => {
      if (runtimeConfig.apiMode === 'real') return realFinance.getFinanceTransactions({ vendorId, ...options });
      const audience = options.audience ?? 'vendor';
      const vendorName = getCurrentVendorContext().vendorName;
      const search = (options.search ?? '').trim().toLowerCase();
      const filtered = getMockFinanceDashboard(vendorId).transactions.filter((record) => {
        if(options.createdFrom&&record.date<options.createdFrom||options.createdBefore&&record.date>=options.createdBefore)return false;
        if (options.legacyReferences && !matchesFinanceLegacyReferences(record, options.legacyReferences)) return false;
        if (options.reference) {
          const { type, id } = options.reference;
          // The demo fixtures have external Shopify IDs, but no persisted local Order or RefundRecord keys.
          if (type === 'localOrderId' || type === 'refundRecordId') return false;
          if (type === 'sourceShopifyOrderId' && record.shopifyOrderId !== id) return false;
          if (type === 'sourceShopifyRefundId' && (record.category !== 'Refund' || record.shopifyRefundId !== id)) return false;
        }
        const displayStatus = getPayoutActivityStatusLabel(record, audience);
        return (options.status === undefined || options.status === 'all' || options.status === displayStatus) &&
          (options.category === undefined || options.category === 'all' || options.category === record.category) &&
          (options.workflow !== 'settlement-review' || record.category === 'Payout' || Boolean(record.payoutBatch) || displayStatus === 'Pending review') &&
          (!search || getFinanceSearchableText(record, audience, { vendorId, vendorName }).includes(search) ||
            (audience === 'vendor' && getVendorFinanceScenario(record).status.toLowerCase().includes(search)));
      });
      const start = Math.max(0, Number(options.cursor ?? 0) || 0);
      const records = filtered.slice(start, start + 100);
      const hasNextPage = filtered.length > start + 100;
      return Promise.resolve({ vendorId, records, hasNextPage, nextCursor: hasNextPage ? String(start + 100) : null });
    },
    summary: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) => {
      const finance = getMockFinanceDashboard(vendorId);
      return runtimeConfig.apiMode === 'real'
        ? realFinance.getFinanceSummary({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve({
            summary: {
              grossSales: finance.summary.grossSales,
              refunds: finance.summary.refunds,
              netRevenue: finance.summary.netRevenue,
              payoutEstimate: finance.summary.payoutEstimate,
            },
            latestCompletedPayment: null,
          });
    },
    dashboard: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getFinanceDashboard({ vendorId, signal: options.signal, headers: options.headers, limit: options.limit, offset: options.offset })
        : Promise.resolve(getMockFinanceDashboard(vendorId)),
    profile: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getFinanceProfile({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve(getMockFinanceDashboard(vendorId).profile!),
    adminProfile: (vendorId: string, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getAdminVendorFinancialProfile(vendorId, { signal: options.signal })
        : Promise.resolve(getMockFinanceDashboard(vendorId).profile!),
    debtHistoryPage:(vendorId:string,audience:'ADMIN'|'VENDOR',view:'events'|'offsets',query:import('../lib/api/contracts').HistoryReadQuery,options:ReadRequestOptions={})=>{
      if(runtimeConfig.apiMode==='real')return realFinance.getDebtHistoryPage(vendorId,audience,view,query,options.signal);
      const history=getMockVendorDebtHistory(vendorId),all=view==='events'?history.events.map(({offsetHistory,...e})=>e):history.events[0]?.offsetHistory??[],matching=all.filter(e=>!query.q||Object.entries(e).some(([k,v])=>['id','sourceReference','orderNumber','shopifyOrderId','refundReference','refundRecordId','payoutBatchId','financeLedgerEntryId'].includes(k)&&typeof v==='string'&&v.toLowerCase().includes(query.q))),offset=Number(query.cursor??0),rows=matching.slice(offset,offset+50);
      return Promise.resolve({scope:{vendorId,audience},asOf:new Date().toISOString(),page:{requestCursor:query.cursor??null,nextCursor:offset+50<matching.length?String(offset+50):null,totalRecords:all.length,matchingCount:matching.length,query:{q:query.q??''}},summary:history.summary,...(view==='events'?{events:rows}:{offsets:rows})}as import('../lib/api/contracts').DebtEventHistoryPage|import('../lib/api/contracts').DebtOffsetHistoryPage);
    },
    debtHistoryEvent:(vendorId:string,id:string,options:ReadRequestOptions={})=>{if(runtimeConfig.apiMode==='real')return realFinance.getDebtHistoryEvent(vendorId,id,options.signal);const event=getMockVendorDebtHistory(vendorId).events.find(e=>e.id===id);if(!event)return Promise.reject(new Error('Synthetic exact Debt event not found.'));const {offsetHistory,...detail}=event;return Promise.resolve({scope:{vendorId},event:detail});},
    vendorDebtHistory: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getVendorDebtHistory({ vendorId, signal: options.signal, headers: options.headers })
        : Promise.resolve(getMockVendorDebtHistory(vendorId)),
    returnRecords: (
      input: { shopifyRefundId?: string | null; shopifyOrderNumber?: string | number | null; vendorId?: string | null },
      options: ReadRequestOptions = {},
    ) => {
      const finance = getMockFinanceDashboard(input.vendorId ?? getCurrentVendorId());
      return runtimeConfig.apiMode === 'real'
        ? realFinance.getReturnFinanceRecords({
            ...input,
            signal: options.signal,
            headers: options.headers,
          })
        : Promise.resolve({
            records: finance.transactions.filter(
              (record) =>
                (input.shopifyRefundId && sameShopifyIdentifier(record.shopifyRefundId, input.shopifyRefundId)) ||
                (input.shopifyOrderNumber && sameOrderNumber(record.shopifyOrderNumber, input.shopifyOrderNumber)),
            ).map((record) => ({
              id: record.id,
              category: record.category,
              amount: record.amount,
              status: record.status,
              date: record.date,
            })),
          });
    },
    updateProfile: (
      vendorId: string,
      input: Parameters<typeof realFinance.updateVendorFinancialProfile>[1],
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.updateVendorFinancialProfile(vendorId, input)
        : Promise.resolve({
            vendorId,
            commissionPercent: input.commissionPercent.toFixed(2),
            commissionVatPercent: input.commissionVatPercent.toFixed(2),
            deductShippingEnabled: input.deductShippingEnabled,
            shippingMode: input.shippingMode,
            fixedShippingFee: input.fixedShippingFee === null ? null : input.fixedShippingFee.toFixed(2),
            settlementDelayDays: input.settlementDelayDays,
            settlementFrequencyType: input.settlementFrequencyType,
            weeklySettlementDay: input.weeklySettlementDay,
            autoSettlementDraftEnabled: input.autoSettlementDraftEnabled,
            autoSettlementApproveEnabled: input.autoSettlementApproveEnabled,
            autoSettlementInvoiceEnabled: input.autoSettlementInvoiceEnabled,
            active: true,
            source: 'configured' as const,
          }),
    settlementScheduleDryRun: (
      input: { runDate?: string | null; vendorId?: string | null; limit?: number | null } = {},
      options: ReadRequestOptions = {},
    ) => {
      const vendorId = input.vendorId ?? getCurrentVendorId();
      const finance = getMockFinanceDashboard(vendorId);
      const runDate = input.runDate ?? new Date().toISOString().slice(0, 10);
      return runtimeConfig.apiMode === 'real'
        ? realFinance.getSettlementScheduleDryRun({
            ...input,
            signal: options.signal,
            headers: options.headers,
          })
        : Promise.resolve({
            ok: true as const,
            writesPerformed: false as const,
            runDate,
            periodEnd: `${runDate}T23:59:59.999Z`,
            scheduledDraftCreationAllowed: Date.now() >= Date.parse(`${runDate}T00:00:00.000Z`) + 86_400_000,
            scheduledDraftAvailableAt: new Date(Date.parse(`${runDate}T00:00:00.000Z`) + 86_400_000).toISOString(),
            summary: {
              vendorsChecked: 1,
              dueVendors: 1,
              autoDraftEligibleVendors: 1,
              totalEligibleLineCount: finance.payoutBatchSummary?.eligibleRowCount ?? 0,
              totalNetPayableMinor: 305910,
            },
            vendors: [
              {
                vendorId,
                vendorName: finance.profile?.vendorId ?? vendorId,
                due: true,
                dueReason: `Weekly ${finance.profile?.weeklySettlementDay ?? 'WEDNESDAY'} run is due.`,
                state: 'READY' as const,
                scheduledCycleKey: `scheduled-settlement:${vendorId}:${runDate}`,
                existingSettlementApprovalId: null,
                existingSettlementApprovalStatus: null,
                schedule: {
                  settlementDelayDays: finance.profile?.settlementDelayDays ?? 21,
                  settlementFrequencyType: finance.profile?.settlementFrequencyType ?? 'WEEKLY',
                  weeklySettlementDay: finance.profile?.weeklySettlementDay ?? 'WEDNESDAY',
                  autoSettlementDraftEnabled: true,
                  autoSettlementApproveEnabled: false,
                  autoSettlementInvoiceEnabled: false,
                },
                eligibleLineCount: finance.payoutBatchSummary?.eligibleRowCount ?? 1,
                excludedActiveApprovalRowCount: 0,
                netPayableMinor: 305910,
                pendingRefundAdjustmentCount: 0,
                pendingRefundAdjustmentTotalMinor: 0,
                netAfterPendingRefundAdjustmentsMinor: 305910,
                canCreateDraft: true,
                blockedReason: null,
                warnings: [],
              },
            ],
            notes: [
              'Dry run is read-only and reuses settlement approval preview eligibility.',
              'Phase 4A creates drafts only; approval, Logo invoicing, and payout execution are not automated.',
            ],
          });
    },
    createSettlementScheduleDrafts: (input: Parameters<typeof realFinance.createSettlementScheduleDrafts>[0]) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.createSettlementScheduleDrafts(input)
        : Promise.resolve({
            ok: true as const,
            writesPerformed: true,
            runDate: input.runDate ?? new Date().toISOString().slice(0, 10),
            periodEnd: `${input.runDate ?? new Date().toISOString().slice(0, 10)}T23:59:59.999Z`,
            summary: {
              vendorsChecked: 1,
              dueVendors: 1,
              created: 1,
              skipped: 0,
              failed: 0,
            },
            createdDrafts: [
              {
                vendorId: input.vendorId ?? getCurrentVendorId(),
                settlementApprovalId: `mock-scheduled-settlement-${input.vendorId ?? getCurrentVendorId()}`,
                status: 'draft',
                lineCount: 1,
                netPayableMinor: 305910,
              },
            ],
            skipped: [],
            failed: [],
            dryRun: {
              ok: true as const,
              writesPerformed: false as const,
              runDate: input.runDate ?? new Date().toISOString().slice(0, 10),
              periodEnd: `${input.runDate ?? new Date().toISOString().slice(0, 10)}T23:59:59.999Z`,
              scheduledDraftCreationAllowed: Date.now() >= Date.parse(`${input.runDate ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) + 86_400_000,
              scheduledDraftAvailableAt: new Date(Date.parse(`${input.runDate ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) + 86_400_000).toISOString(),
              summary: {
                vendorsChecked: 1,
                dueVendors: 1,
                autoDraftEligibleVendors: 1,
                totalEligibleLineCount: 1,
                totalNetPayableMinor: 305910,
              },
              vendors: [],
              notes: ['Draft creation used the existing scheduled settlement endpoint.'],
            },
          }),
    settlementReplacementAssessment: (originalId: string, vendorId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getSettlementReplacementAssessment(originalId, vendorId)
        : Promise.reject(new Error('Controlled settlement replacement requires the real Admin API.')),
    createSettlementReplacementDraft: (originalId: string, input: Parameters<typeof realFinance.createSettlementReplacementDraft>[1]) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.createSettlementReplacementDraft(originalId, input)
        : Promise.reject(new Error('Controlled settlement replacement requires the real Admin API.')),
    scheduledJobHistory:(options:{cursor?:string;signal?:AbortSignal}={})=>runtimeConfig.apiMode==='real'
      ?realFinance.getScheduledJobHistory(options):Promise.resolve({readOnly:true as const,asOf:new Date().toISOString(),records:[],coverage:{available:true,totalRecords:0,knownRecords:0,returnedRecords:0,pageSize:50 as const,hasNextPage:false,nextCursor:null}}),
    scheduledJobHistoryDetail:(id:string,options:ReadRequestOptions={})=>runtimeConfig.apiMode==='real'
      ?realFinance.getScheduledJobHistoryDetail(id,options):Promise.reject(new Error('No recorded JobRun in demo history.')),
    scheduledJobEvidence:(id:string,kind:import('../lib/api/contracts').ScheduledJobEvidenceKind,options:{cursor?:string;signal?:AbortSignal}={})=>runtimeConfig.apiMode==='real'
      ?realFinance.getScheduledJobEvidence(id,kind,options):Promise.reject(new Error('No recorded JobRun evidence in demo history.')),
    settlementScheduleAutoDraftJobStatus: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getSettlementScheduleAutoDraftJobStatus({
            signal: options.signal,
            headers: options.headers,
          })
        : Promise.resolve({
            ok: true as const,
            writesPerformed: false as const,
            enabled: false,
            dryRun: true,
            mode: 'DRY_RUN' as const,
            lastRun: null,
            notes: [
              'Scheduled settlement auto-draft job creates draft settlement approvals only.',
              'Mock mode keeps the job disabled.',
            ],
          }),
    runSettlementScheduleAutoDraftJob: (input: Parameters<typeof realFinance.runSettlementScheduleAutoDraftJob>[0]) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.runSettlementScheduleAutoDraftJob(input)
        : Promise.resolve({
            ok: false,
            writesPerformed: false,
            runDate: input.runDate ?? new Date().toISOString().slice(0, 10),
            mode: 'DRY_RUN' as const,
            enabled: false,
            dryRun: true,
            summary: {
              vendorsChecked: 0,
              dueVendors: 0,
              readyVendors: 0,
              createdDrafts: 0,
              skipped: 0,
              blocked: 0,
              existingDrafts: 0,
            },
            vendors: [],
            notes: ['SETTLEMENT_AUTO_DRAFT_JOB_ENABLED is false; no drafts were created.'],
            jobRun: null,
          }),
    acknowledgeFinanceIntegrityAlert: (
      alertId: string,
      input: Parameters<typeof realFinance.acknowledgeFinanceIntegrityAlert>[1],
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.acknowledgeFinanceIntegrityAlert(alertId, input)
        : Promise.resolve({
            ok: true as const,
            alert: {
              id: alertId,
              dedupeKey: `mock-finance-integrity-alert:${alertId}`,
              severity: 'warning',
              category: 'mock_finance_integrity_alert',
              reason: 'Mock finance integrity alert acknowledgment.',
              status: 'acknowledged',
              detectedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              vendorAllocationId: null,
              allocationEconomicTransferId: null,
              acknowledgedAt: new Date().toISOString(),
              acknowledgedByUserId: null,
              acknowledgmentNote: input.note,
              resolvedAt: null,
              resolvedByUserId: null,
              resolutionNote: null,
            },
          }),
    rescanFinanceIntegrityAlert: (
      alertId: string,
      input: Parameters<typeof realFinance.rescanFinanceIntegrityAlert>[1] = {},
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.rescanFinanceIntegrityAlert(alertId, input)
        : Promise.resolve({
            ok: true as const,
            alertId,
            dryRun: true,
            writesPerformed: false,
            matchingAlertStillDetected: true,
            scope: {
              vendorAllocationId: null,
              allocationEconomicTransferId: null,
            },
            findings: [
              {
                category: 'mock_finance_integrity_alert',
                severity: 'warning',
                reason: 'Mock finance integrity alert still detected.',
                dedupeKey: `mock-finance-integrity-alert:${alertId}`,
                vendorAllocationId: 'mock-allocation',
                allocationEconomicTransferId: null,
                affectedLedgerIds: [],
                createdAlertId: null,
              },
            ],
          }),
    resolveFinanceIntegrityAlert: (
      alertId: string,
      input: Parameters<typeof realFinance.resolveFinanceIntegrityAlert>[1],
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.resolveFinanceIntegrityAlert(alertId, input)
        : Promise.resolve({
            ok: true as const,
            alert: {
              id: alertId,
              dedupeKey: `mock-finance-integrity-alert:${alertId}`,
              severity: 'warning',
              category: 'mock_finance_integrity_alert',
              reason: 'Mock finance integrity alert resolution.',
              status: 'resolved',
              detectedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              vendorAllocationId: null,
              allocationEconomicTransferId: null,
              acknowledgedAt: null,
              acknowledgedByUserId: null,
              acknowledgmentNote: null,
              resolvedAt: new Date().toISOString(),
              resolvedByUserId: null,
              resolutionNote: input.note,
              resolutionValidationJson: {
                scannerValidated: true,
                findingsReturned: [],
              },
              resolutionType: 'scanner_validated',
            },
          }),
    getTransferRecoveryDiagnostics: (
      transferId: string,
      options: ReadRequestOptions = {},
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.getTransferRecoveryDiagnostics(transferId, {
            signal: options.signal,
            headers: options.headers,
          })
        : Promise.resolve({
            transferId,
            transferStatus: 'COMPLETED',
            sourceVendorId: 'vendor-a',
            targetVendorId: 'vendor-b',
            sourceLedger: {
              id: 'mock-source-ledger',
              exists: true,
              active: false,
              voided: true,
              supersededByLedgerId: 'mock-target-ledger',
            },
            targetLedger: {
              id: 'mock-target-ledger',
              exists: true,
              active: true,
              voided: false,
            },
            assignment: {
              assignedVendorId: 'vendor-b',
              expectedVendorId: 'vendor-b',
              consistent: true,
            },
            economicOwner: {
              ownerVendorId: 'vendor-b',
              activeSaleLedgerId: 'mock-target-ledger',
              resolutionStatus: 'resolved',
            },
            financeIntegrityAlerts: [],
            recoveryClassification: 'healthy' as const,
            recommendedAction: 'No recovery action is required.',
          }),
    retryEconomicTransfer: (
      transferId: string,
      input: Parameters<typeof realFinance.retryEconomicTransfer>[1],
    ) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.retryEconomicTransfer(transferId, input)
        : Promise.resolve({
            ok: true,
            transfer: {
              transferId,
              status: 'COMPLETED',
            },
            alertResolution: {
              scannerValidated: true,
              resolvedAlertIds: [],
              remainingFindingCategories: [],
            },
            message: 'Mock economic transfer retry completed.',
          }),
    preparePayoutBatch: (vendorId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.preparePayoutBatch(vendorId)
        : Promise.resolve({
            id: `mock-payout-batch-${vendorId}`,
            vendorId,
            status: 'draft' as const,
            grossAmount: '$0.00',
            commissionAmount: '$0.00',
            commissionVatAmount: '$0.00',
            shippingDeductionAmount: '$0.00',
            refundAmount: '$0.00',
            netAmount: '$0.00',
            currency: 'TRY',
            createdByUserId: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lineCount: 0,
            warning: null,
          }),
    attachShippingCost: (input: Parameters<typeof realFinance.attachShippingCost>[0]) =>
      runtimeConfig.apiMode === 'real'
        ? realFinance.attachShippingCost(input)
        : Promise.resolve({
            id: `mock-shipping-cost-${input.financeLedgerEntryId}`,
            ...input,
            allocationId: 'mock-allocation',
            sourceShopifyOrderId: 'mock-order',
            sourceShopifyFulfillmentId: null,
            currency: 'TRY',
            shippingCost: input.shippingCost.toFixed(2),
            shippingVatAmount: input.shippingVatAmount === null ? null : input.shippingVatAmount.toFixed(2),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }),
  },
  automation: {
    dashboard: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realAutomation.getAutomationDashboard(vendorId, { signal: options.signal, headers: options.headers })
        : Promise.resolve(getMockAutomationDashboard(vendorId)),
  },
  operations: {
    list: (options: OperationsReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realOperations.listAdminOperationsQueue({ signal: options.signal, headers: options.headers, limit: options.limit, offset: options.offset, type: options.type, scope: options.scope })
        : Promise.resolve(filterMockOperationsQueue(options)),
    dashboard: (options: OperationsReadRequestOptions = {}) => {
      if (runtimeConfig.apiMode === 'real') {
        return realOperations.getAdminOperationsQueueDashboard({
          signal: options.signal,
          headers: options.headers,
          limit: options.limit,
          offset: options.offset,
          type: options.type,
          scope: options.scope,
        });
      }

      const items = filterMockOperationsQueue(options);
      return Promise.resolve({
        summary: buildOperationsQueueSummary(items),
        items,
      });
    },
    summary: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realOperations.getAdminOperationsQueueSummary({ signal: options.signal, headers: options.headers })
        : Promise.resolve(buildOperationsQueueSummary(listMockAdminOperationsQueue())),
    attention: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realOperations.getAdminOperationsAttention({ signal: options.signal })
        : Promise.resolve(getMockAdminOperationsAttention()),
  },
  vendorIntegration: {
    sopyoCredentialState: (vendorId: string, options: ReadRequestOptions = {}): Promise<SopyoCredentialState> =>
      runtimeConfig.apiMode === 'real'
        ? realVendorIntegration.getSopyoCredentialState(vendorId, { signal: options.signal })
        : Promise.resolve({ configured: mockSopyoConfiguredVendors.has(vendorId) }),
    saveSopyoCredential: (vendorId: string, token: string): Promise<SopyoCredentialState> => {
      if (runtimeConfig.apiMode === 'real') return realVendorIntegration.saveSopyoCredential(vendorId, token);
      if (!token.trim()) return Promise.reject(new Error('Sopyo API token is required.'));
      mockSopyoConfiguredVendors.add(vendorId);
      return Promise.resolve({ configured: true });
    },
    providers: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realVendorIntegration.getVendorIntegrationProviderManagement({ signal: options.signal })
        : Promise.resolve(getMockVendorIntegrationProviderManagement()),
    createToken: (input: VendorIntegrationTokenCreateInput) =>
      runtimeConfig.apiMode === 'real'
        ? realVendorIntegration.createVendorIntegrationToken(input)
        : Promise.resolve(getMockVendorIntegrationTokenCreateResult(input)),
    revokeProviderToken: (clientId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realVendorIntegration.revokeVendorIntegrationProviderToken(clientId)
        : Promise.resolve(getMockVendorIntegrationProviderRevokeResult(clientId)),
  },
  signals: {
    list: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realSignals.listOperationalSignals(vendorId, { signal: options.signal, headers: options.headers })
        : Promise.resolve({
            summary: {
              total: 0,
              critical: 0,
              high: 0,
              warning: 0,
              info: 0,
            },
            signals: [],
          }),
    dashboard: (vendorId = getCurrentVendorId(), options: ReadRequestOptions = {}): Promise<DashboardOperationalSignalsResponse> =>
      runtimeConfig.apiMode === 'real'
        ? realSignals.listDashboardSignals(vendorId, {
            signal: options.signal,
            headers: options.headers,
            limit: options.limit,
            offset: options.offset,
          })
        : Promise.resolve({
            signals: [],
          }),
  },
  notifications: {
    list: (vendorId: string | null = getCurrentVendorId(), options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realNotifications.listNotifications(vendorId, { signal: options.signal, headers: options.headers })
        : Promise.resolve({
            summary: {
              total: 0,
              unread: 0,
              critical: 0,
              high: 0,
              warning: 0,
            },
            notifications: [],
          }),
    listDashboard: (vendorId: string | null = getCurrentVendorId(), options: ReadRequestOptions = {}): Promise<DashboardNotificationsResponse> =>
      runtimeConfig.apiMode === 'real'
        ? realNotifications.listDashboardNotifications(vendorId, { signal: options.signal, headers: options.headers })
        : Promise.resolve({
            notifications: [],
          }),
    markRead: (notificationId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realNotifications.markNotificationRead(notificationId)
        : Promise.resolve({
            id: notificationId,
            signalId: null,
            vendorId: null,
            recipientRole: 'vendor' as const,
            channel: 'in_app' as const,
            status: 'read' as const,
            title: 'Notification',
            message: 'Mock notification read.',
            severity: 'info' as const,
            deliveredAt: new Date().toISOString(),
            readAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }),
    dismiss: (notificationId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realNotifications.dismissNotification(notificationId)
        : Promise.resolve({
            id: notificationId,
            signalId: null,
            vendorId: null,
            recipientRole: 'vendor' as const,
            channel: 'in_app' as const,
            status: 'dismissed' as const,
            title: 'Notification',
            message: 'Mock notification dismissed.',
            severity: 'info' as const,
            deliveredAt: new Date().toISOString(),
            readAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }),
  },
  support: {
    async create(input: CreateSupportTicketInput, options: { vendorId?: string | null } = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.createSupportTicket(input, options);
      }

      const now = new Date().toISOString();
      const vendorId = options.vendorId || getCurrentVendorId();
      const currentVendor = getCurrentVendorContext();
      const ticket: SupportTicket = {
        id: `mock-support-${Date.now()}`,
        createdAt: now,
        updatedAt: now,
        createdByUserId: 'mock-user',
        createdByRole: 'vendor',
        vendorId,
        vendorName: currentVendor.vendorId === vendorId ? currentVendor.vendorName : vendorId,
        subject: input.subject,
        message: input.message,
        priority: input.priority,
        status: 'OPEN',
        category: input.category ?? (input.contextType === 'return' ? 'RETURN' : input.contextType === 'order' ? 'ORDER' : input.contextType === 'shipment' ? 'SHIPMENT' : 'OTHER'),
        contextType: input.contextType,
        contextId: input.contextId ?? null,
        contextSnapshot: input.contextSnapshot ?? null,
        contextSummary: buildMockSupportContextSummary(input.contextSnapshot),
        resolvedAt: null,
        closedAt: null,
        assigneeUserId: null,
        assigneeName: null,
        vendorUnreadCount: 0,
        adminUnreadCount: 0,
        lastReplyAt: null,
        lastReplyByRole: null,
        firstResponseDueAt: calculateMockSupportDueAt(input.priority),
        nextResponseDueAt: null,
        escalatedAt: null,
        escalationReason: null,
        sla: null,
        notes: [],
        replies: [],
      };
      mockSupportTickets.unshift(ticket);
      return toMockVendorSupportTicket(ticket);
    },
    async createForAdminVendor(vendorId: string, input: CreateSupportTicketInput) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.createAdminVendorSupportTicket(vendorId, input);
      }

      const now = new Date().toISOString();
      const ticket: SupportTicket = {
        id: `mock-support-${Date.now()}`,
        createdAt: now,
        updatedAt: now,
        createdByUserId: 'mock-admin',
        createdByRole: 'admin',
        vendorId,
        vendorName: vendorId,
        subject: input.subject,
        message: input.message,
        priority: input.priority,
        status: 'OPEN',
        category: input.category ?? (input.contextType === 'return' ? 'RETURN' : input.contextType === 'order' ? 'ORDER' : input.contextType === 'shipment' ? 'SHIPMENT' : 'OTHER'),
        contextType: input.contextType,
        contextId: input.contextId ?? null,
        contextSnapshot: input.contextSnapshot ?? null,
        contextSummary: buildMockSupportContextSummary(input.contextSnapshot),
        resolvedAt: null,
        closedAt: null,
        assigneeUserId: null,
        assigneeName: null,
        vendorUnreadCount: 0,
        adminUnreadCount: 0,
        lastReplyAt: null,
        lastReplyByRole: null,
        firstResponseDueAt: calculateMockSupportDueAt(input.priority),
        nextResponseDueAt: null,
        escalatedAt: null,
        escalationReason: null,
        sla: null,
        notes: [],
        replies: [],
      };
      mockSupportTickets.unshift(ticket);
      return toMockVendorSupportTicket(ticket);
    },
    listAdmin: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realSupport.listAdminSupportTickets({ signal: options.signal, headers: options.headers })
        : Promise.resolve(mockSupportTickets),
    listAdminPage: (filters: SupportPageFilters, options: ReadRequestOptions = {}): Promise<SupportTicketsPage> =>
      runtimeConfig.apiMode === 'real'
        ? realSupport.listAdminSupportTicketsPage(filters, { signal: options.signal })
        : Promise.resolve(mockSupportPage(mockSupportTickets, filters, 'admin')),
    listAdminAttention: (options: ReadRequestOptions = {}): Promise<SupportAttentionTicketsPage> => {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.listAdminSupportAttentionTickets({
          signal: options.signal,
          headers: options.headers,
          limit: options.limit,
          offset: options.offset,
        });
      }

      const now = new Date();
      const limit = options.limit ?? 20;
      const offset = options.offset ?? 0;
      const unresolvedStatuses = new Set<SupportTicketStatus>(['OPEN', 'IN_REVIEW', 'WAITING_FOR_VENDOR']);
      const tickets = mockSupportTickets
        .filter((ticket) => unresolvedStatuses.has(ticket.status))
        .sort((left, right) => {
          const updatedDelta = new Date(left.updatedAt).getTime() - new Date(right.updatedAt).getTime();
          return updatedDelta || left.id.localeCompare(right.id);
        });
      const page = tickets.slice(offset, offset + limit);

      return Promise.resolve({
        generatedAt: now.toISOString(),
        total: tickets.length,
        limit,
        offset,
        sort: 'updatedAt_asc_id_asc',
        items: page.map((ticket) => {
          const ageHours = Math.max(0, Math.round(((now.getTime() - new Date(ticket.updatedAt).getTime()) / 36e5) * 10) / 10);
          const sla = ticket.sla ?? {
            isOverdue: false,
            dueLabel: 'No active SLA',
            escalationLevel: 'none' as const,
            dueAt: null,
            overdueByHours: null,
          };
          const severity = sla.isOverdue || ticket.priority === 'high'
            ? 'critical'
            : ageHours >= 24 || ticket.status === 'OPEN'
              ? 'warning'
              : 'info';

          return {
            id: ticket.id,
            ticketReference: ticket.id,
            subject: ticket.subject,
            status: ticket.status,
            priority: ticket.priority,
            category: ticket.category,
            vendorId: ticket.vendorId,
            vendorName: ticket.vendorName,
            relatedOrderReference: ticket.contextSummary?.orderNumber ?? (ticket.contextType === 'order' ? ticket.contextId : null),
            contextType: ticket.contextType,
            contextId: ticket.contextId,
            sla,
            severity,
            createdAt: ticket.createdAt,
            updatedAt: ticket.updatedAt,
            waitingSince: ticket.updatedAt,
            ageHours,
            destinationPath: `/admin/support/${ticket.id}`,
          };
        }),
      });
    },
    analytics: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realSupport.getAdminSupportAnalytics({ signal: options.signal })
        : Promise.resolve(buildMockSupportAnalytics()),
    listVendor: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realSupport.listVendorSupportTickets({ signal: options.signal, headers: options.headers })
        : Promise.resolve(mockSupportTickets.filter((ticket) => ticket.vendorId === getCurrentVendorId()).map(toMockVendorSupportTicket)),
    listVendorPage: (filters: SupportPageFilters, options: ReadRequestOptions = {}): Promise<SupportTicketsPage> =>
      runtimeConfig.apiMode === 'real'
        ? realSupport.listVendorSupportTicketsPage(filters, { signal: options.signal })
        : Promise.resolve(mockSupportPage(mockSupportTickets.filter((ticket) => ticket.vendorId === getCurrentVendorId()).map(toMockVendorSupportTicket), filters, 'vendor')),
    async detailAdmin(ticketId: string, options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.getAdminSupportTicket(ticketId, { signal: options.signal });
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      ticket.adminUnreadCount = 0;
      return ticket;
    },
    async detailVendor(ticketId: string, options: ReadRequestOptions = {}) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.getVendorSupportTicket(ticketId, { signal: options.signal });
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId && item.vendorId === getCurrentVendorId());
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      ticket.vendorUnreadCount = 0;
      return toMockVendorSupportTicket(ticket);
    },
    async updateStatus(ticketId: string, status: SupportTicketStatus) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.updateAdminSupportTicketStatus(ticketId, status);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      ticket.status = status;
      ticket.updatedAt = new Date().toISOString();
      ticket.resolvedAt = status === 'RESOLVED' ? ticket.updatedAt : ticket.resolvedAt;
      ticket.closedAt = status === 'CLOSED' ? ticket.updatedAt : ticket.closedAt;
      if (status === 'RESOLVED' || status === 'CLOSED') {
        ticket.firstResponseDueAt = null;
        ticket.nextResponseDueAt = null;
        ticket.escalatedAt = null;
        ticket.escalationReason = null;
      }
      return ticket;
    },
    async addNote(ticketId: string, content: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.addAdminSupportTicketNote(ticketId, content);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      const note = {
        id: `mock-note-${Date.now()}`,
        supportTicketId: ticketId,
        authorUserId: 'mock-admin',
        authorName: 'Mock Admin',
        authorRole: 'admin',
        content,
        createdAt: new Date().toISOString(),
      };
      ticket.notes = [...(ticket.notes ?? []), note];
      ticket.updatedAt = note.createdAt;
      return note;
    },
    async addAdminReply(ticketId: string, message: string, status?: SupportTicketStatus) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.addAdminSupportTicketReply(ticketId, message, status);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      const currentUser = getCurrentUser();
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      if (ticket.status === 'CLOSED') {
        throw new ApiError('Closed support tickets cannot receive replies.', 'server', { status: 400 });
      }
      const now = new Date().toISOString();
      ticket.replies = [
        ...(ticket.replies ?? []),
        {
          id: `mock-reply-${Date.now()}`,
          supportTicketId: ticketId,
          authorUserId: currentUser?.email ?? 'mock-admin',
          authorName: currentUser?.name ?? 'Mock Admin',
          authorRole: 'ADMIN',
          message,
          createdAt: now,
        },
      ];
      ticket.status = status ?? ticket.status;
      ticket.firstResponseDueAt = null;
      ticket.nextResponseDueAt = null;
      ticket.vendorUnreadCount += 1;
      ticket.adminUnreadCount = 0;
      ticket.lastReplyAt = now;
      ticket.lastReplyByRole = 'ADMIN';
      ticket.updatedAt = now;
      return ticket;
    },
    async addVendorReply(ticketId: string, message: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.addVendorSupportTicketReply(ticketId, message);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId && item.vendorId === getCurrentVendorId());
      const currentUser = getCurrentUser();
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      if (ticket.status === 'CLOSED') {
        throw new ApiError('Closed support tickets cannot receive replies.', 'server', { status: 400 });
      }
      const now = new Date().toISOString();
      ticket.replies = [
        ...(ticket.replies ?? []),
        {
          id: `mock-reply-${Date.now()}`,
          supportTicketId: ticketId,
          authorUserId: currentUser?.email ?? 'mock-vendor',
          authorName: currentUser?.name ?? 'Vendor User',
          authorRole: 'VENDOR',
          message,
          createdAt: now,
        },
      ];
      ticket.status = ticket.status === 'WAITING_FOR_VENDOR' ? 'IN_REVIEW' : ticket.status;
      ticket.nextResponseDueAt = calculateMockSupportDueAt(ticket.priority);
      ticket.escalatedAt = null;
      ticket.escalationReason = null;
      ticket.adminUnreadCount += 1;
      ticket.vendorUnreadCount = 0;
      ticket.lastReplyAt = now;
      ticket.lastReplyByRole = 'VENDOR';
      ticket.updatedAt = now;
      return { ...ticket, notes: undefined };
    },
    async escalateVendor(ticketId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.escalateVendorSupportTicket(ticketId);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId && item.vendorId === getCurrentVendorId());
      const currentUser = getCurrentUser();
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') {
        throw new ApiError('Resolved or closed support tickets cannot be escalated.', 'server', { status: 400 });
      }
      const now = new Date().toISOString();
      ticket.priority = 'high';
      ticket.status = ticket.status === 'OPEN' ? 'IN_REVIEW' : ticket.status;
      ticket.escalatedAt = now;
      ticket.escalationReason = `Vendor escalation requested by ${currentUser?.name ?? 'Vendor User'}.`;
      ticket.adminUnreadCount += 1;
      ticket.updatedAt = now;
      return { ...ticket, notes: undefined };
    },
    async assignToSelf(ticketId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.assignAdminSupportTicketToSelf(ticketId);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      const currentUser = getCurrentUser();
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      ticket.assigneeUserId = currentUser?.email ?? 'mock-admin';
      ticket.assigneeName = currentUser?.name ?? 'Mock Admin';
      ticket.updatedAt = new Date().toISOString();
      return ticket;
    },
    async unassign(ticketId: string) {
      if (runtimeConfig.apiMode === 'real') {
        return realSupport.unassignAdminSupportTicket(ticketId);
      }
      const ticket = mockSupportTickets.find((item) => item.id === ticketId);
      if (!ticket) {
        throw new ApiError('Support ticket not found.', 'server', { status: 404 });
      }
      ticket.assigneeUserId = null;
      ticket.assigneeName = null;
      ticket.updatedAt = new Date().toISOString();
      return ticket;
    },
  },
  diagnostics: {
    processingReviewHistory: (offset: number, status: realDiagnostics.ProcessingReviewHistoryStatus, signalId: string, options: ReadRequestOptions = {}) => runtimeConfig.apiMode === 'real' ? realDiagnostics.getProcessingReviewSignalHistory(offset, status, signalId, options) : Promise.reject(new Error('No recorded processing-review history in demo mode.')),
    reconciliationHistory: (offset: number, options: ReadRequestOptions = {}) => runtimeConfig.apiMode === 'real' ? realDiagnostics.getReconciliationHistory(offset, options) : Promise.resolve({ items: [], matchingCount: 0, offset, pageSize: 50, hasMore: false }),
    orderHistory: (orderId: string, kind: realDiagnostics.DiagnosticHistoryKind, offset: number, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real' ? realDiagnostics.getOrderDiagnosticHistory(orderId, kind, offset, options) : Promise.resolve({ orderId, kind, records: [], matchingCount: 0, offset, pageSize: 50, hasMore: false } as realDiagnostics.DiagnosticHistoryPage),
    webhooks: (options: ReadRequestOptions & { limit?: number; offset?: number; search?: string; topic?: string; status?: string; payload?: string; eligibility?: string } = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.listWebhookDiagnostics(options)
        : Promise.resolve({
            summary: {
              total: 0,
              received: 0,
              processed: 0,
              failed: 0,
              duplicates: 0,
              needsAttention: 0,
            },
            events: [],
          }),
    webhookDetail: (webhookEventId: string, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.getWebhookDiagnostic(webhookEventId, { signal: options.signal })
        : Promise.resolve({
            id: webhookEventId,
            topic: 'mock',
            shopDomain: 'mock.local',
            shopifyWebhookId: null,
            eventId: null,
            idempotencyKey: null,
            payloadHash: null,
            payloadPreview: null,
            payloadPreviewTruncated: false,
            payloadAvailable: false,
            status: 'MOCK',
            processingStatus: 'MOCK',
            errorMessage: null,
            lastErrorSummary: null,
            replayEligible: false,
            replayBlockedReason: 'Diagnostics replay is available in real mode only.',
            recoverEligible: false,
            recoverBlockedReason: 'Diagnostics recovery is available in real mode only.',
            recommendedAction: 'Switch to real API mode to inspect webhook recovery state.',
            affectedEntities: {
              shopifyOrderId: null,
              shopifyOrderNumber: null,
              shopifyReturnId: null,
              shopifyRefundId: null,
              shopifyFulfillmentId: null,
              vendorId: null,
            },
            relatedJobs: [],
            receivedAt: new Date().toISOString(),
            processedAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            relatedShopifyOrderId: null,
          }),
    inspectOrderState: (orderNumber: string, options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.inspectOrderState(orderNumber, { signal: options.signal })
        : Promise.reject(new ApiError('Order state inspection is available in real mode only.', 'server', { status: 503 })),
    repairMissingShopifyOrder: (orderIdentifier: string, execute = false) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.repairMissingShopifyOrder(orderIdentifier, execute)
        : Promise.reject(new ApiError('Current-state order repair is available in real mode only.', 'server', { status: 503 })),
    syncEvents: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.listSyncEvents({ signal: options.signal })
        : Promise.resolve({
            items: [],
          }),
    reconciliation: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.getReconciliationDiagnostics({ signal: options.signal, headers: options.headers })
        : Promise.resolve({
            summary: {
              stuckReceived: 0,
              processingReviewRequiredCount: 0,
              failedWebhooks: 0,
              fulfillmentSyncFailures: 0,
              missingPayload: 0,
              staleAllocations: 0,
              scheduledReconciliationJobs: 0,
              missingShopifyOrders: 0,
              total: 0,
            },
            items: [],
          }),
    kargonomiLocationLookup: () =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.runKargonomiLocationLookupDiagnostics()
        : Promise.resolve({
            temporary: true as const,
            baseUrlHost: 'app.kargonomi.com.tr',
            baseUrlPath: '/api/v1',
            baseUrlParseError: null,
            tokenPresent: false,
            statesRequestUrl: '/states/1',
            statesHttpStatus: null,
            statesFetchError: {
              name: 'MockMode',
              message: 'Kargonomi lookup diagnostics are available in real API mode only.',
              cause: null,
            },
            statesContentType: null,
            statesShapeSummary: null,
            firstStateNames: [],
            istanbulStateId: null,
            citiesRequestUrl: null,
            citiesHttpStatus: null,
            citiesFetchError: null,
            citiesContentType: null,
            citiesShapeSummary: null,
            firstCityNames: [],
          }),
    replay: (webhookEventId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.replayWebhook(webhookEventId)
        : Promise.resolve({
            ok: true as const,
            topic: 'mock',
            action: 'mock_only',
            processingStatus: 'mock_only',
            message: `Replay is not available in mock mode for ${webhookEventId}.`,
          }),
    recover: (webhookEventId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.recoverWebhook(webhookEventId)
        : Promise.resolve({
            ok: true as const,
            topic: 'mock',
            action: 'mock_only',
            processingStatus: 'mock_only',
            recoveryStatus: 'not_recoverable' as const,
            message: `Recover is not available in mock mode for ${webhookEventId}.`,
          }),
    retryOperationalJob: (operationalJobId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.retryOperationalJob(operationalJobId)
        : Promise.resolve({
            ok: true as const,
            operationalJobId,
            jobStatus: 'mock_only',
            retryStatus: 'not_retryable' as const,
            processingStatus: 'mock_only',
            message: `Operational job retry is not available in mock mode for ${operationalJobId}.`,
          }),
    reconcileAllocation: (allocationId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.reconcileAllocation(allocationId)
        : Promise.resolve({
            reconciliationStatus: 'in_sync' as const,
            staleFields: [],
            repairedFields: [],
            skippedFields: [],
            canonicalShopifySummary: {
              source: 'mock' as const,
              shopifyOrderId: allocationId,
              orderName: null,
              displayFulfillmentStatus: null,
              fulfillmentCount: 0,
              fulfillmentOrderCount: 0,
              fulfilledLineItemIds: [],
              cancelledLineItemIds: [],
            },
            localStateSummary: {
              shopifyOrderId: allocationId,
              shopifyOrderNumber: allocationId,
              allocationCount: 0,
              refundRecordCount: 0,
              returnRecordCount: 0,
            },
            affectedAllocations: [],
            affectedVendorIds: [],
            warnings: [],
            requiresManualReview: false,
          }),
    reconcileShopifyOrder: (shopifyOrderId: string) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.reconcileShopifyOrder(shopifyOrderId)
        : Promise.resolve({
            reconciliationStatus: 'in_sync' as const,
            staleFields: [],
            repairedFields: [],
            skippedFields: [],
            canonicalShopifySummary: {
              source: 'mock' as const,
              shopifyOrderId,
              orderName: null,
              displayFulfillmentStatus: null,
              fulfillmentCount: 0,
              fulfillmentOrderCount: 0,
              fulfilledLineItemIds: [],
              cancelledLineItemIds: [],
            },
            localStateSummary: {
              shopifyOrderId,
              shopifyOrderNumber: shopifyOrderId,
              allocationCount: 0,
              refundRecordCount: 0,
              returnRecordCount: 0,
            },
            affectedAllocations: [],
            affectedVendorIds: [],
            warnings: [],
            requiresManualReview: false,
          }),
    canonicalReconciliationSummary: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realDiagnostics.canonicalReconciliationSummary({ signal: options.signal })
        : Promise.resolve({
            lastRun: null,
          }),
  },
  observability: {
    summary: (options: ReadRequestOptions = {}) =>
      runtimeConfig.apiMode === 'real'
        ? realObservability.getObservabilitySummary({ signal: options.signal, headers: options.headers })
        : Promise.resolve({
            health: 'healthy' as const,
            generatedAt: new Date().toISOString(),
            windows: [
              {
                window: 'last24h' as const,
                since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
                webhookThroughput: 0,
                processedWebhooks: 0,
                failedWebhooks: 0,
                successRate: 1,
                failureRate: 0,
                retryCount: 0,
                deadLetterReady: 0,
                permanentlyFailed: 0,
                reconciliationJobs: 0,
                replayJobs: 0,
                recoveryJobs: 0,
                staleStateCount: 0,
              },
            ],
            retryPressure: {
              retryScheduled: 0,
              retrying: 0,
              deadLetterReady: 0,
              permanentlyFailed: 0,
              pressureScore: 0,
            },
            reconciliation: {
              pending: 0,
              processing: 0,
              completed24h: 0,
              failed24h: 0,
              scheduled: 0,
              staleStateCount: 0,
            },
            webhookHealth: {
              received: 0,
              processing: 0,
              processed24h: 0,
              failed24h: 0,
              successRate24h: 1,
            },
            staleStates: {
              stuckReceived: 0,
              fulfillmentSyncFailures: 0,
              missingPayload: 0,
              staleAllocations: 0,
              scheduledReconciliationJobs: 0,
              missingShopifyOrders: 0,
              total: 0,
            },
            notes: ['No active retry, dead-letter, or stale-state pressure detected.'],
          }),
    metrics: () =>
      runtimeConfig.apiMode === 'real'
        ? realObservability.getObservabilityMetrics()
        : Promise.resolve({
            generatedAt: new Date().toISOString(),
            windows: [],
          }),
  },
} as const;
