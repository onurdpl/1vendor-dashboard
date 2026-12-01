import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ActionFeedback } from '../components/ActionFeedback';
import {
  EmptyStatePanel,
  FilterBar,
  OperationalActionGroup,
  SectionErrorRetry,
  SectionSkeleton,
  TableSkeletonRows,
  OperationalTable,
  OperationalTableRow,
  OperationalToolbar,
  SearchInput,
  SideDetailPanel,
  StatusBadge,
  TimelineBlock,
  WorkflowActionGuidance,
} from '../components/OperationalPrimitives';
import { ProductImagePreview } from '../components/ProductImagePreview';
import { queryKeys } from '../lib/api/queryKeys';
import type { ShipmentCustomerField, VendorOrdersListFilters } from '../lib/api/contracts';
import { useQueryResource } from '../hooks/useQueryResource';
import {
  createShipmentExecution,
  getOrder,
  getVendorOrdersWorkflowSummary,
  listOrders,
  retryFailedShipmentExecution,
  type OrderDetail,
  type OrderSummary,
  type ShipmentExecution,
  type VendorOrdersWorkflow,
} from '../features/orders/api';
import { useAppReadiness } from '../lib/appReadiness';
import { formatShopifyOrderNumber } from '../lib/formatOrderDisplay';
import { sameNormalizedIdentifier } from '../lib/shopifyIdentifiers';
import { formatShippingProviderName, formatTrackingCarrierLabel } from '../lib/shippingDisplay';
import { useMutationAction } from '../hooks/useMutationAction';
import { queryClient } from '../lib/api/queryClient';
import { formatCurrency, formatDateTime, getSafeTimestamp, safeArray, safeStatusLabel } from '../services/real/formatting';
import { getOrderWorkflowAction } from '../lib/workflowActionGuidance';
import { isIntegrationOutboundCreationBlocked, integrationOutboundCreationMessage, getOperationalStory, getVendorBlockedOperationalStory } from '../lib/orderOperationalStory';
import { getMatchingOrderListShipmentLabel, openShipmentLabel } from '../lib/shipmentLabelOpening';
import { getDirectShipmentAction, getMissingShipmentCustomerFields } from '../lib/shipmentActionPresentation';
import { captureSessionOwner, isCurrentSessionOwner } from '../lib/api-client';
import { getCurrentVendorContext } from '../lib/auth';
import { readSessionTransition } from '../lib/auth/sessionTransition';
import { useActionFeedback } from '../lib/ui';
import { isVendorContextRestricted } from '../lib/auth';
import { getLatestVendorBlockedAt } from '../lib/orderAssignmentMetadata';

type OrderQuickFilter = 'all' | 'tracking_missing';
type OrderWorkflowTabKey = 'all' | 'awaiting-shipment' | 'blocked-allocation' | 'stale-fulfillment' | 'tracking-missing';
type LabelActionFeedback = {
  tone: 'success' | 'warning' | 'error';
  message: string;
  allocationId: string;
  vendorId: string;
  contextKey: string;
};
type RowShipmentState = {
  pending: boolean;
  tone?: 'success' | 'warning' | 'error';
  message?: string;
  missingFields?: ShipmentCustomerField[];
};

const RESTRICTED_SMART_LABEL_MESSAGE = 'Vendor account is restricted. Operational actions are disabled.';
const ORDERS_PAGE_LIMIT = 100;
const TRACKING_HELPERS_TO_HIDE = new Set([
  'Shopify order cancelled.',
  'Review existing fulfillment evidence',
  'Refund completed for this allocation.',
  'Vendor rejected allocation.',
]);
const VENDOR_ACTIONLESS_GUIDANCE_LABELS = new Set([
  'No action required',
  'Review order',
  'Review cancellation',
  'Sync tracking',
  'Monitor delivery evidence',
  'Review shipment state',
]);

function getBackendOrdersWorkflow(workflow: string | null): VendorOrdersWorkflow {
  if (workflow === 'awaiting-shipment') return 'awaitingShipment';
  if (workflow === 'stale-fulfillment') return 'shipmentReview';
  if (workflow === 'tracking-missing') return 'trackingMissing';
  return 'all';
}

function formatDate(value?: string | null) {
  return formatDateTime(value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }, 'Not synced');
}

function formatTableUpdatedDate(value?: string | null) {
  const date = formatDateTime(value, {
    month: 'short',
    day: 'numeric',
  }, '');
  const time = formatDateTime(value, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }, '');

  return date && time ? `${date} · ${time}` : 'Not synced';
}

function getSnapshotCurrency(order: OrderSummary | OrderDetail) {
  return (order as OrderDetail).orderSnapshot?.currency || 'TRY';
}

function formatSnapshotValue(value: string | null | undefined) {
  return value?.trim() || '—';
}

function formatSnapshotAmount(value: string | null | undefined, currency: string) {
  return value === null || value === undefined || value === '' ? '—' : formatCurrency(value, currency);
}

function formatAllocationFinanceAmount(value: string | null | undefined) {
  return value === null || value === undefined || value === '' ? 'Not available' : formatCurrency(value, 'TRY');
}

function formatVatRate(value: string | null | undefined) {
  if (value === null || value === undefined || value === '') {
    return '—';
  }

  const numeric = Number(value);
  return Number.isFinite(numeric) ? `${numeric.toLocaleString('en-US')}%` : value;
}

function getAllocationPrimaryPayableLabel(type: NonNullable<NonNullable<OrderDetail['allocationFinanceSummary']>['primaryPayable']>['type']) {
  if (type === 'approved') return 'Approved payable';
  if (type === 'paid_payout_contribution') return 'Paid payout contribution';
  if (type === 'cashless_offset_contribution') return 'Completed by offsets (no EFT)';
  return 'Estimated payable';
}

function getAllocationPayoutStatusLabel(status: NonNullable<OrderDetail['allocationFinanceSummary']>['payoutStatus']) {
  if (status === 'pending') return 'Not prepared';
  if (status === 'draft') return 'Estimated';
  if (status === 'review') return 'Pending review';
  if (status === 'execution_pending') return 'Scheduled';
  if (status === 'paid_placeholder') return 'Payment evidence pending';
  if (status === 'cashless_completed') return 'Completed by offsets (no EFT)';
  return status ? safeStatusLabel(status) : 'Not available';
}

function getStatusTone(status: string | null | undefined) {
  const normalized = status?.toLowerCase() ?? '';
  if (normalized.includes('fulfilled') || normalized.includes('delivered') || normalized === 'active') {
    return 'success' as const;
  }
  if (normalized.includes('blocked') || normalized.includes('reassignment') || normalized.includes('hold')) {
    return 'warning' as const;
  }
  if (normalized.includes('pending') || normalized.includes('awaiting') || normalized.includes('processing')) {
    return 'attention' as const;
  }
  return 'neutral' as const;
}

function getPaymentStatusTone(status: string | null | undefined) {
  const normalized = status?.toLowerCase() ?? '';
  if (normalized.includes('refund completed') || normalized.includes('refunded') || normalized === 'paid') {
    return 'success' as const;
  }
  if (normalized.includes('pending') || normalized.includes('authorized')) {
    return 'attention' as const;
  }
  if (normalized.includes('void') || normalized.includes('failed') || normalized.includes('expired')) {
    return 'warning' as const;
  }
  return 'neutral' as const;
}

function getLineItemCount(order: OrderSummary | OrderDetail) {
  return (
    (order as OrderDetail).lineItems?.length ??
    (order as OrderDetail).items?.length ??
    (order as OrderSummary & { lineItemCount?: number }).lineItemCount ??
    0
  );
}

function getTrackingLabel(order: OrderSummary | OrderDetail) {
  if (order.isCancelled) {
    if (order.isCancellationConflict && (order.trackingNumber || order.carrier)) {
      return [formatTrackingCarrierLabel(order.carrier), order.trackingNumber].filter(Boolean).join(' / ');
    }
    return 'Tracking not required';
  }
  const carrier = formatTrackingCarrierLabel(order.carrier);
  if (order.trackingNumber || carrier) {
    return [carrier, order.trackingNumber].filter(Boolean).join(' / ');
  }

  return 'Tracking pending';
}

function getVendorSafeOrderPanelCopy(value: string | null | undefined) {
  if (!value) {
    return value;
  }
  return value
    .replace(/Open the order detail to inspect the blocked assignment and resolve vendor scope before shipment work\./gi, 'Review the blocked order before shipment work continues.')
    .replace(/Shopify refund webhook recorded refund finance\./gi, 'Refund details were recorded.')
    .replace(/Shopify refund is complete/gi, 'Refund is complete')
    .replace(/Shopify refund processed\./gi, 'Refund processed.')
    .replace(/Shopify not fulfilled/gi, 'Fulfillment is not ready')
    .replace(/refunded allocation/gi, 'refunded order')
    .replace(/This allocation/g, 'This order')
    .replace(/this allocation/g, 'this order')
    .replace(/The allocation/g, 'The order')
    .replace(/the allocation/g, 'the order')
    .replace(/blocked allocation state/gi, 'blocked order state')
    .replace(/blocked allocation/gi, 'blocked order')
    .replace(/allocation/gi, 'order')
    .replace(/vendor scope/gi, 'admin review');
}

function getCustomerLabel(customer?: string | null) {
  const value = customer?.trim();
  const normalized = value?.toLowerCase() ?? '';
  if (!value || normalized.includes('customer details') || normalized.includes('customer unavailable')) {
    return 'Customer hidden for vendor scope';
  }
  return value;
}

function getAttentionLabel(order: OrderSummary) {
  if (order.isCancelled) {
    return 'Cancelled';
  }
  if (order.allocationStatus === 'vendor_blocked') {
    return 'Vendor blocked';
  }
  if (order.allocationStatus === 'pending_reassignment') {
    return 'Reassignment needed';
  }
  if (order.shippingStatus === 'Awaiting Shipment') {
    return 'Awaiting shipment';
  }
  return 'In flow';
}

function getLifecyclePrimaryLabel(order: OrderSummary) {
  const story = getOperationalStory(order);
  if (story.state !== 'active_or_unknown') {
    return story.primaryLabel;
  }
  if (order.shippingStatus === 'Awaiting Shipment') {
    return 'Awaiting shipment';
  }
  if (order.shippingStatus === 'Delivered') {
    return 'Delivered';
  }
  if (order.fulfillmentStatus === 'Fulfilled') {
    return 'Fulfilled';
  }
  return getAttentionLabel(order);
}

function getShippingOperationalLabel(order: OrderSummary | OrderDetail) {
  const story = getOperationalStory(order);
  if (story.state === 'shopify_order_cancelled') {
    return { label: story.shippingLabel, tone: 'fulfilled' as const, helper: 'Shopify order cancelled.' };
  }
  if (story.state === 'shopify_order_cancelled_conflict') {
    return { label: 'Review required', tone: 'blocked' as const, helper: null };
  }
  if (story.state !== 'active_or_unknown') {
    return {
      label: story.state === 'vendor_blocked_awaiting_admin_resolution' ? story.secondaryLabel : story.fulfillmentLabel,
      tone: 'blocked' as const,
      helper: story.state === 'vendor_blocked_awaiting_admin_resolution'
        ? 'Vendor rejected allocation.'
        : 'Refund completed for this allocation.',
    };
  }
  if (order.allocationStatus === 'pending_reassignment') {
    return { label: 'Needs review', tone: 'blocked' as const, helper: null };
  }
  if (order.shippingStatus === 'Delivered') {
    return { label: 'Delivered', tone: 'fulfilled' as const, helper: getTrackingLabel(order) };
  }
  if (order.trackingNumber && order.trackingUrl) {
    return { label: 'Tracking synced', tone: 'tracking' as const, helper: getTrackingLabel(order) };
  }
  if (order.trackingNumber || order.carrier) {
    return { label: order.shippingStatus, tone: 'tracking' as const, helper: getTrackingLabel(order) };
  }
  if (order.shippingStatus === 'Label Created' || order.shippingStatus === 'In Transit') {
    return { label: 'Provider pending', tone: 'pending' as const, helper: null };
  }
  if (order.shippingStatus === 'Awaiting Shipment') {
    return { label: 'No tracking yet', tone: 'pending' as const, helper: null };
  }
  if (order.fulfillmentStatus === 'Fulfilled') {
    return { label: 'Fulfilled', tone: 'fulfilled' as const, helper: null };
  }
  return { label: 'Provider pending', tone: 'pending' as const, helper: null };
}

function getShopifyFulfillmentRailLabel(order: OrderSummary | OrderDetail) {
  const story = getOperationalStory(order);
  if (story.state === 'shopify_order_cancelled') {
    return story.fulfillmentLabel;
  }
  if (story.state !== 'active_or_unknown') {
    return story.state === 'vendor_blocked_awaiting_admin_resolution' ? 'Not fulfilled' : story.fulfillmentLabel;
  }
  const detail = order as OrderDetail;
  if (detail.shopifyFulfillmentSync?.fulfillmentIdPresent || detail.shopifyFulfillmentSync?.status === 'synced') {
    return 'Synced';
  }
  if (order.fulfillmentStatus === 'Fulfilled') {
    return 'Fulfilled';
  }
  if (order.trackingNumber || order.carrier) {
    return 'Pending';
  }
  return 'Not fulfilled';
}

function getRailProviderLabel(order: OrderSummary | OrderDetail) {
  const story = getOperationalStory(order);
  if (story.state !== 'active_or_unknown') {
    return 'Blocked';
  }
  const detail = order as OrderDetail;
  return (
    formatShippingProviderName(detail.shipmentExecution?.providerCarrierName) ||
    formatShippingProviderName(detail.shipmentExecution?.provider) ||
    formatShippingProviderName(order.carrier) ||
    'Provider pending'
  );
}

function getItemInitials(name: string) {
  const [first = '', second = ''] = name.trim().split(/\s+/);
  return `${first[0] ?? 'I'}${second[0] ?? ''}`.toUpperCase();
}

function getLineItemImageAlt(item: OrderDetail['lineItems'][number]) {
  return item.name ? `${item.name} product image` : item.sku ? `${item.sku} product image` : 'Product image';
}

function orderMatchesTarget(order: OrderSummary, target: string | null) {
  if (!target) {
    return false;
  }

  return (
    sameNormalizedIdentifier(order.id, target) ||
    sameNormalizedIdentifier(order.sourceShopifyOrderId, target) ||
    sameNormalizedIdentifier(order.sourceShopifyOrderNumber, target)
  );
}

const ORDER_TARGET_PARAMS = [
    'orderId',
    'shopifyOrderId',
    'sourceShopifyOrderId',
    'shopifyOrderNumber',
    'sourceShopifyOrderNumber',
    'orderNumber',
    'id',
    'order',
  ] as const;

function getRequestedOrderTargets(searchParams: URLSearchParams) {
  return ORDER_TARGET_PARAMS
    .map((name) => searchParams.get(name)?.trim())
    .filter((value): value is string => Boolean(value));
}

function getOrdersWorkflowFilter(workflow: string | null) {
  if (workflow === 'blocked-allocation') {
    return {
      label: 'Blocked allocation',
      description: 'Showing blocked or reassignment-needed allocations in the selected Vendor history.',
      emptyTitle: 'No blocked allocations',
      emptyDescription: 'No blocked allocations match this workflow for the selected Vendor.',
    };
  }
  if (workflow === 'awaiting-shipment') {
    return {
      label: 'Awaiting shipment',
      description: 'Showing orders that need shipment creation or provider progress.',
      emptyTitle: 'No shipments currently awaiting action',
      emptyDescription: 'This workflow queue is clear for the current vendor scope. Switch to All orders to review the full list.',
    };
  }
  if (workflow === 'stale-fulfillment') {
    return {
      label: 'Stale fulfillment',
      description: 'Showing fulfillment work that still needs shipment progress.',
      emptyTitle: 'No stale fulfillment work in this queue',
      emptyDescription: 'No stale fulfillment items match this workflow right now. Switch to All orders to inspect the full list.',
    };
  }
  if (workflow === 'tracking-missing') {
    return {
      label: 'Tracking missing',
      description: 'Showing orders without carrier or tracking evidence.',
      emptyTitle: 'No orders missing tracking',
      emptyDescription: 'Tracking evidence is present for the current workflow queue. Switch to All orders to review the full list.',
    };
  }
  return null;
}

function buildOrderActionContextKey(input: {
  vendorId: string;
  allocationId?: string | null;
  sourceShopifyOrderId?: string | null;
  sourceShopifyOrderNumber?: string | number | null;
}) {
  const orderNumber = input.sourceShopifyOrderNumber === null || input.sourceShopifyOrderNumber === undefined
    ? ''
    : String(input.sourceShopifyOrderNumber);
  return [
    input.vendorId,
    input.allocationId ?? '',
    input.sourceShopifyOrderId ?? '',
    orderNumber,
  ].join('|');
}

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const workflowParam = searchParams.get('workflow');
  const backendWorkflow = getBackendOrdersWorkflow(workflowParam);
  const serverFilteredForwardWorkflow = backendWorkflow !== 'all';
  const appReadiness = useAppReadiness();
  const currentVendor = appReadiness.currentVendor;
  const currentUser = appReadiness.currentUser;
  const authContextReady = appReadiness.ready;
  const isAdmin = currentUser?.role === 'admin';
  const canMutateShipments = isAdmin || currentUser?.role === 'vendor';
  const vendorRestricted = currentUser?.role === 'vendor' && isVendorContextRestricted(currentVendor);
  const { message, tone, showFeedback } = useActionFeedback();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('all');
  const [shippingFilter, setShippingFilter] = useState('all');
  const [quickFilter, setQuickFilter] = useState<OrderQuickFilter>('all');
  const requestedOrderTargets = useMemo(() => getRequestedOrderTargets(searchParams), [searchParams]);
  const hasRequestedOrderTarget = requestedOrderTargets.length > 0;
  const requestedOrderTargetKey = requestedOrderTargets.join('|');
  const serverSearch = hasRequestedOrderTarget ? requestedOrderTargets[0] : searchTerm.trim();
  const serverFilters: VendorOrdersListFilters = {
    allocationStatus: statusFilter === 'all' ? undefined : statusFilter as VendorOrdersListFilters['allocationStatus'],
    fulfillmentStatus: fulfillmentFilter === 'all' ? undefined : fulfillmentFilter as VendorOrdersListFilters['fulfillmentStatus'],
    shippingStatus: shippingFilter === 'all' ? undefined : shippingFilter as VendorOrdersListFilters['shippingStatus'],
    blocked: workflowParam === 'blocked-allocation',
    trackingMissing: quickFilter === 'tracking_missing',
  };
  const pageScope = JSON.stringify([currentVendor.vendorId, workflowParam, backendWorkflow, serverSearch, serverFilters]);
  const [pageState, setPageState] = useState({ scope: pageScope, page: 0 });
  const page = pageState.scope === pageScope ? pageState.page : 0;
  useEffect(() => {
    if (pageState.scope !== pageScope) setPageState({ scope: pageScope, page: 0 });
  }, [pageScope, pageState.scope]);
  const { data: orders, isLoading, isError, error, diagnostics, refetch } = useQueryResource(
    queryKeys.orders.list(currentVendor.vendorId, {
      workflow: backendWorkflow,
      limit: ORDERS_PAGE_LIMIT + 1,
      offset: page * ORDERS_PAGE_LIMIT,
      search: serverSearch,
      ...serverFilters,
    }),
    ({ signal }) => listOrders({
      vendorId: currentVendor.vendorId,
      workflow: backendWorkflow,
      limit: ORDERS_PAGE_LIMIT + 1,
      offset: page * ORDERS_PAGE_LIMIT,
      search: serverSearch,
      ...serverFilters,
      signal,
    }),
    { enabled: authContextReady && Boolean(currentVendor.vendorId), placeholderData: () => undefined },
  );
  const workflowSummaryQuery = useQueryResource(
    queryKeys.orders.workflowSummary(currentVendor.vendorId),
    ({ signal }) => getVendorOrdersWorkflowSummary({ vendorId: currentVendor.vendorId, signal }),
    { enabled: authContextReady && Boolean(currentVendor.vendorId), placeholderData: () => undefined },
  );
  const ordersMissingVendorContext = appReadiness.status === 'missing_vendor_context';
  const ordersWaitingForVendorContext = !ordersMissingVendorContext && (!authContextReady || !currentVendor.vendorId);
  const [selectedOrderTarget, setSelectedOrderTarget] = useState<{ vendorId: string; id: string } | null>(null);
  const [labelActionFeedback, setLabelActionFeedback] = useState<LabelActionFeedback | null>(null);
  const [rowShipmentState, setRowShipmentState] = useState<Record<string, RowShipmentState>>({});
  const activeRowActionsRef = useRef(new Map<string, symbol>());
  const rowActionMountedRef = useRef(false);
  const rowActionContextRef = useRef('');
  const activeWorkflowFilter = useMemo(() => getOrdersWorkflowFilter(workflowParam), [workflowParam]);
  const visibleOrders = useMemo(() => authContextReady && currentVendor.vendorId
    ? safeArray(orders).slice(0, ORDERS_PAGE_LIMIT)
    : [], [authContextReady, currentVendor.vendorId, orders]);
  const hasNextPage = authContextReady && safeArray(orders).length > ORDERS_PAGE_LIMIT;

  useEffect(() => {
    setSelectedOrderTarget(null);
  }, [requestedOrderTargetKey]);

  useEffect(() => {
    setSelectedOrderTarget(null);
  }, [currentVendor.vendorId]);

  function clearWorkflowFilter() {
    if (!searchParams.has('workflow')) {
      return;
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('workflow');
    setSearchParams(nextParams, { replace: true });
  }

  function setWorkflowTab(workflow: OrderWorkflowTabKey) {
    const nextParams = new URLSearchParams(searchParams);
    if (workflow === 'all') {
      nextParams.delete('workflow');
    } else {
      nextParams.set('workflow', workflow);
    }
    setSearchParams(nextParams, { replace: true });
  }

  function handleResetFilters() {
    clearWorkflowFilter();
    setSearchTerm('');
    setStatusFilter('all');
    setFulfillmentFilter('all');
    setShippingFilter('all');
    setQuickFilter('all');
  }

  const rankedOrders = useMemo(() => {
    const rank = (order: OrderSummary) => {
      if (order.allocationStatus === 'vendor_blocked') {
        return 0;
      }
      if (order.allocationStatus === 'pending_reassignment') {
        return 1;
      }
      if (order.shippingStatus === 'Awaiting Shipment') {
        return 2;
      }
      if (order.fulfillmentStatus === 'Fulfilled') {
        return 4;
      }
      return 3;
    };

    return [...visibleOrders].sort((a, b) => {
      const rankDiff = rank(a) - rank(b);
      if (rankDiff !== 0) {
        return rankDiff;
      }

      return getSafeTimestamp(b.date, 0) - getSafeTimestamp(a.date, 0);
    });
  }, [visibleOrders]);

  const filteredOrders = useMemo(() => {
    return rankedOrders.filter((order) => !serverFilteredForwardWorkflow || order.operationalActionability.actionable);
  }, [rankedOrders, serverFilteredForwardWorkflow]);

  const rowActionContext = JSON.stringify([currentVendor.vendorId, currentUser, vendorRestricted, location.pathname]);
  useLayoutEffect(() => {
    rowActionMountedRef.current = true;
    if (rowActionContextRef.current !== rowActionContext) {
      activeRowActionsRef.current.clear();
      setRowShipmentState({});
      rowActionContextRef.current = rowActionContext;
    }
    const visibleIds = new Set(filteredOrders.map((order) => order.id));
    for (const id of activeRowActionsRef.current.keys()) {
      if (!visibleIds.has(id)) activeRowActionsRef.current.delete(id);
    }
    setRowShipmentState((state) => Object.keys(state).some((id) => !visibleIds.has(id))
      ? Object.fromEntries(Object.entries(state).filter(([id]) => visibleIds.has(id))) : state);
  }, [filteredOrders, rowActionContext]);
  useLayoutEffect(() => () => {
    rowActionMountedRef.current = false;
    activeRowActionsRef.current.clear();
  }, []);

  const selectedOrderSummary = useMemo(() => {
    const selectedByClick = selectedOrderTarget?.vendorId === currentVendor.vendorId
      ? filteredOrders.find((order) => order.id === selectedOrderTarget.id) : null;
    if (selectedByClick) {
      return selectedByClick;
    }
    if (hasRequestedOrderTarget) {
      return (
        rankedOrders.find((order) => requestedOrderTargets.some((target) => orderMatchesTarget(order, target))) ??
        null
      );
    }
    if (!filteredOrders.length) {
      return null;
    }
    return filteredOrders[0];
  }, [currentVendor.vendorId, filteredOrders, hasRequestedOrderTarget, rankedOrders, requestedOrderTargets, selectedOrderTarget]);

  const orderDetailQuery = useQueryResource(
    selectedOrderSummary
      ? queryKeys.orders.detail(selectedOrderSummary.id, currentVendor.vendorId)
      : ['orders', 'detail', currentVendor.vendorId, 'empty'],
    ({ signal }) => {
      if (!selectedOrderSummary) {
        throw new Error('Order not found.');
      }
      return getOrder(selectedOrderSummary.id, { vendorId: currentVendor.vendorId, signal });
    },
    { enabled: authContextReady && Boolean(selectedOrderSummary), placeholderData: () => undefined },
  );

  const verifiedOrderDetail = selectedOrderSummary && orderDetailQuery.data?.id === selectedOrderSummary.id
    && orderDetailQuery.data.assignedVendorId === currentVendor.vendorId ? orderDetailQuery.data : null;
  const selectedOrder = selectedOrderSummary ? verifiedOrderDetail ?? selectedOrderSummary : null;
  const selectedOrderContextId = selectedOrderSummary?.id ?? null;
  const selectedOrderActionContextKey = selectedOrderSummary
    ? buildOrderActionContextKey({
        vendorId: currentVendor.vendorId,
        allocationId: selectedOrderSummary.id,
        sourceShopifyOrderId: selectedOrderSummary.sourceShopifyOrderId,
        sourceShopifyOrderNumber: selectedOrderSummary.sourceShopifyOrderNumber,
      })
    : null;
  const labelActionMountedRef = useRef(false);
  const selectedOrderActionContextRef = useRef({ key: selectedOrderActionContextKey, generation: 0 });
  useLayoutEffect(() => {
    labelActionMountedRef.current = true;
    return () => { labelActionMountedRef.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (selectedOrderActionContextRef.current.key !== selectedOrderActionContextKey) {
      selectedOrderActionContextRef.current = {
        key: selectedOrderActionContextKey,
        generation: selectedOrderActionContextRef.current.generation + 1,
      };
    }
  }, [selectedOrderActionContextKey]);
  const visibleLabelActionFeedback =
    labelActionFeedback?.vendorId === currentVendor.vendorId &&
    labelActionFeedback.allocationId === selectedOrderContextId &&
    labelActionFeedback.contextKey === selectedOrderActionContextKey
      ? labelActionFeedback
      : null;

  useEffect(() => {
    setLabelActionFeedback(null);
  }, [selectedOrderActionContextKey]);

  // Capture cache scope before awaiting; later renders must not retarget this mutation.
  function withOrderCacheInvalidation<TVariables, TData>(mutation: (variables: TVariables) => Promise<TData>) {
    const vendorId = currentVendor.vendorId;
    const allocationId = selectedOrderSummary?.id;
    return async (variables: TVariables) => {
      const result = await mutation(variables);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.orders.listPrefix(vendorId) }),
        ...(allocationId ? [queryClient.invalidateQueries({ queryKey: queryKeys.orders.detail(allocationId, vendorId) })] : []),
      ]);
      return result;
    };
  }

  const { mutateAsync: createShipmentMutation, isPending: isCreatingShipmentLabel } = useMutationAction(
    withOrderCacheInvalidation(async (allocationId: string) =>
      createShipmentExecution(allocationId, {
        vendorId: currentVendor.vendorId,
      })),
  );
  const { mutateAsync: retryShipmentLabelMutation, isPending: isRetryingShipmentLabel } = useMutationAction(
    withOrderCacheInvalidation(async (shipmentExecutionId: string) =>
      retryFailedShipmentExecution(shipmentExecutionId, {
        vendorId: currentVendor.vendorId,
      })),
  );
  const isLabelActionPending = isCreatingShipmentLabel || isRetryingShipmentLabel;

  async function handleDirectShipmentAction(order: OrderSummary, action: 'create' | 'open') {
    const vendorId = currentVendor.vendorId;
    if (!authContextReady || !vendorId || order.assignedVendorId !== vendorId ||
      activeRowActionsRef.current.has(order.id) ||
      (selectedOrderSummary?.id === order.id && isLabelActionPending) ||
      getDirectShipmentAction(order, { canMutate: canMutateShipments, restricted: vendorRestricted, vendorId }) !== action) return;

    const token = Symbol(order.id);
    const owner = captureSessionOwner();
    const initiatingContext = rowActionContext;
    const executionId = action === 'open' ? order.shipmentActionEvidence?.currentVendorExecution?.id : null;
    const stillCurrent = () => rowActionMountedRef.current &&
      activeRowActionsRef.current.get(order.id) === token &&
      rowActionContextRef.current === initiatingContext &&
      getCurrentVendorContext().vendorId === vendorId && isCurrentSessionOwner(owner);
    activeRowActionsRef.current.set(order.id, token);
    setRowShipmentState((state) => ({ ...state, [order.id]: { pending: true } }));
    try {
      if (action === 'open') {
        if (!executionId) return;
        // The list intentionally contains no label body. This service call always requests Detail anew.
        const detail = await getOrder(order.id, { vendorId });
        if (!stillCurrent()) return;
        const label = getMatchingOrderListShipmentLabel(
          { allocationId: order.id, vendorId, executionId },
          { allocationId: order.id, vendorId, sameSession: isCurrentSessionOwner(owner) }, detail,
        );
        if (!label) {
          setRowShipmentState((state) => ({ ...state, [order.id]: {
            pending: false, tone: 'warning', message: 'Label evidence changed or is no longer available. Review order details.',
          } }));
          await queryClient.invalidateQueries({ queryKey: queryKeys.orders.listPrefix(vendorId) });
          return;
        }
        const result = openShipmentLabel(label);
        if (stillCurrent()) setRowShipmentState((state) => ({ ...state, [order.id]: {
          pending: false, tone: result.opened ? 'success' : 'error',
          message: result.opened ? 'Existing label opened. No duplicate shipment was created.' : result.error,
        } }));
        return;
      }

      const shipment = await createShipmentExecution(order.id, { vendorId });
      if (!stillCurrent()) return;
      const result = shipment.labelUrl ? openShipmentLabel(shipment.labelUrl) : null;
      setRowShipmentState((state) => ({ ...state, [order.id]: {
        pending: false,
        tone: result?.opened === false ? 'warning' : 'success',
        message: !result ? 'Shipment was created. Label is still processing.' : result.opened
          ? 'Shipment label created and opened.' : `Shipment request completed. ${result.error}`,
      } }));
    } catch (actionError) {
      if (!stillCurrent()) return;
      const message = actionError instanceof Error ? actionError.message : 'Shipment action could not be completed.';
      const missingFields = action === 'create' ? getMissingShipmentCustomerFields(message) : [];
      setRowShipmentState((state) => ({ ...state, [order.id]: {
        pending: false, tone: 'error', message: missingFields.length
          ? 'Complete the missing shipment fields in Order Detail to continue.' : message,
        ...(missingFields.length ? { missingFields } : {}),
      } }));
    } finally {
      if (action === 'create') await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.orders.listPrefix(vendorId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.orders.detail(order.id, vendorId) }),
      ]);
      if (activeRowActionsRef.current.get(order.id) === token) activeRowActionsRef.current.delete(order.id);
    }
  }

  const summary = useMemo(() => {
    const source = visibleOrders;
    return {
      blocked: source.filter((order) => order.allocationStatus === 'pending_reassignment' || order.allocationStatus === 'vendor_blocked').length,
    };
  }, [visibleOrders]);

  const workflowSummary = authContextReady && currentVendor.vendorId ? workflowSummaryQuery.data : null;
  const quickFilters: Array<{ key: OrderQuickFilter; label: string; count: number | string }> = [
    { key: 'all', label: 'All orders', count: workflowSummary?.all ?? '—' },
    { key: 'tracking_missing', label: 'Tracking missing', count: workflowSummary?.trackingMissing ?? '—' },
  ];
  const workflowTabs: Array<{
    key: OrderWorkflowTabKey;
    workflow: OrderWorkflowTabKey | null;
    label: string;
    description?: string;
    count: number | string;
  }> = [
    {
      key: 'all',
      workflow: null,
      label: 'All orders',
      count: workflowSummary?.all ?? '—',
    },
    {
      key: 'awaiting-shipment',
      workflow: 'awaiting-shipment',
      label: 'Ready to ship',
      description: 'Awaiting shipment',
      count: workflowSummary?.awaitingShipment ?? '—',
    },
    {
      key: 'blocked-allocation',
      workflow: 'blocked-allocation',
      label: 'Blocked',
      description: 'Needs admin resolution',
      count: `${summary.blocked} on page`,
    },
    {
      key: 'stale-fulfillment',
      workflow: 'stale-fulfillment',
      label: 'Shipment review',
      description: 'Stale fulfillment',
      count: workflowSummary?.shipmentReview ?? '—',
    },
    {
      key: 'tracking-missing',
      workflow: 'tracking-missing',
      label: 'Tracking missing',
      count: workflowSummary?.trackingMissing ?? '—',
    },
  ];
  const activeWorkflowKey: OrderWorkflowTabKey = workflowTabs.some((tab) => tab.key === workflowParam)
    ? (workflowParam as OrderWorkflowTabKey)
    : 'all';
  const effectiveQuickFilter = quickFilter;

  async function handleSmartLabelAction(order: OrderSummary | OrderDetail) {
    if (activeRowActionsRef.current.has(order.id)) return;
    const shipmentExecution = (order as OrderDetail).shipmentExecution;
    const labelUrl = shipmentExecution?.labelUrl ?? null;
    const actionContextKey = buildOrderActionContextKey({
      vendorId: currentVendor.vendorId,
      allocationId: order.id,
      sourceShopifyOrderId: order.sourceShopifyOrderId,
      sourceShopifyOrderNumber: order.sourceShopifyOrderNumber,
    });
    const actionGeneration = selectedOrderActionContextRef.current.generation;
    const actionStillBelongsToCurrentSelection = () =>
      labelActionMountedRef.current &&
      selectedOrderActionContextRef.current.key === actionContextKey &&
      selectedOrderActionContextRef.current.generation === actionGeneration;
    const actionFeedback = (tone: LabelActionFeedback['tone'], message: string): LabelActionFeedback => ({
      tone,
      message,
      allocationId: order.id,
      vendorId: currentVendor.vendorId,
      contextKey: actionContextKey,
    });
    const setCurrentLabelActionFeedback = (tone: LabelActionFeedback['tone'], message: string) => {
      if (!actionStillBelongsToCurrentSelection()) {
        return;
      }
      setLabelActionFeedback(actionFeedback(tone, message));
    };

    if (labelUrl) {
      const labelOpenResult = openShipmentLabel(labelUrl);
      if (labelOpenResult.opened) {
        setCurrentLabelActionFeedback('success', 'Existing label opened. No duplicate shipment was created.');
      } else {
        setCurrentLabelActionFeedback('error', labelOpenResult.error);
      }
      return;
    }

    if (order.allocationStatus !== 'active') {
      return;
    }

    if (!canMutateShipments) {
      return;
    }

    if (shipmentExecution) {
      if (shipmentExecution.shipmentStatus === 'failed') {
        try {
          setLabelActionFeedback(null);
          const shipment = await retryShipmentLabelMutation(shipmentExecution.id);
          if (!actionStillBelongsToCurrentSelection()) return;
          if (shipment.labelUrl) {
            const labelOpenResult = openShipmentLabel(shipment.labelUrl);
            if (labelOpenResult.opened) {
              setCurrentLabelActionFeedback('success', 'Shipment label created and opened.');
            } else {
              setCurrentLabelActionFeedback('warning', `Shipment request completed. ${labelOpenResult.error}`);
            }
          } else {
            setCurrentLabelActionFeedback('warning', 'Shipment retry completed. Label is still processing.');
          }
          if (actionStillBelongsToCurrentSelection()) await orderDetailQuery.refetch();
        } catch (mutationError) {
          const message = mutationError instanceof Error ? mutationError.message : 'Shipment label could not be created.';
          setCurrentLabelActionFeedback('error', message);
        }
        return;
      }

      setCurrentLabelActionFeedback('warning', 'Shipment exists, but the label is not available yet.');
      return;
    }

    if (isIntegrationOutboundCreationBlocked(order)) return;
    if (order.outboundMethodSnapshot === 'KARGONOMI' &&
        (!verifiedOrderDetail || verifiedOrderDetail.id !== order.id ||
          !verifiedOrderDetail.newOutboundEligibility ||
          verifiedOrderDetail.newOutboundEligibility.evidence !== 'complete' ||
          verifiedOrderDetail.newOutboundEligibility.assessment === 'unavailable')) return;

    try {
      setLabelActionFeedback(null);
      const shipment = await createShipmentMutation(order.id);
      if (!actionStillBelongsToCurrentSelection()) return;
      if (shipment.labelUrl) {
        const labelOpenResult = openShipmentLabel(shipment.labelUrl);
        if (labelOpenResult.opened) {
          setCurrentLabelActionFeedback('success', 'Shipment label created and opened.');
        } else {
          setCurrentLabelActionFeedback('warning', `Shipment request completed. ${labelOpenResult.error}`);
        }
      } else {
        setCurrentLabelActionFeedback('warning', 'Shipment was created. Label is still processing.');
      }
      if (actionStillBelongsToCurrentSelection()) await orderDetailQuery.refetch();
    } catch (mutationError) {
      const message = mutationError instanceof Error ? mutationError.message : 'Shipment label could not be created.';
      setCurrentLabelActionFeedback('error', message);
    }
  }

  function getSmartLabelButtonText(shipmentExecution?: ShipmentExecution | null) {
    if (isLabelActionPending) {
      return 'Etiket oluşturuluyor...';
    }
    if (shipmentExecution?.labelUrl) {
      return 'Etiketi yazdır';
    }
    if (shipmentExecution?.shipmentStatus === 'failed' || visibleLabelActionFeedback?.tone === 'error') {
      return 'Tekrar dene';
    }
    return 'Kargo etiketi yazdır';
  }

  return (
    <>
    <section className="op-page orders-control-center orders-enterprise-workspace">
      <div className="orders-workspace-shell">
        <div className="orders-compact-header">
          <div>
            <div className="orders-title-row">
              <h2>Orders</h2>
              <StatusBadge tone="info">{currentVendor.vendorName}</StatusBadge>
            </div>
            <p>Manage shipments and tracking</p>
          </div>
        </div>

        <div className="op-control-layout orders-control-layout orders-workspace-grid">
          <div className="orders-left-column">
            <div className="orders-workflow-tabs" aria-label="Orders workflow tabs">
              {workflowTabs.map((tab) => {
                const isActive = activeWorkflowKey === tab.key || (activeWorkflowKey === 'all' && tab.key === 'all');
                return (
                  <button
                    key={tab.key}
                    type="button"
                    className={isActive ? 'is-active' : ''}
                    aria-pressed={isActive}
                    onClick={() => setWorkflowTab(tab.workflow ?? 'all')}
                  >
                    <span>{tab.label}</span>
                    <strong>{tab.count}</strong>
                    {tab.description ? <small>{tab.description}</small> : null}
                  </button>
                );
              })}
            </div>

            <div className="orders-filter-card">
              <OperationalToolbar>
                <SearchInput
                  placeholder="Search order, customer, tracking, carrier..."
                  maxLength={100}
                  value={searchTerm}
                  onChange={(event) => {
                    const nextParams = new URLSearchParams(searchParams);
                    for (const key of ORDER_TARGET_PARAMS) nextParams.delete(key);
                    if (nextParams.toString() !== searchParams.toString()) setSearchParams(nextParams, { replace: true });
                    setSearchTerm(event.target.value);
                  }}
                />
                <FilterBar>
                  <select
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value);
                    }}
                  >
                    <option value="all">All allocation states</option>
                    <option value="active">Active</option>
                    <option value="pending_reassignment">Pending reassignment</option>
                    <option value="vendor_blocked">Vendor blocked</option>
                    <option value="fulfilled">Fulfilled allocation</option>
                  </select>
                  <select
                    value={fulfillmentFilter}
                    onChange={(event) => {
                      setFulfillmentFilter(event.target.value);
                    }}
                  >
                    <option value="all">All fulfillment</option>
                    <option value="Pending">Pending</option>
                    <option value="Processing">Processing</option>
                    <option value="Partially Fulfilled">Partially fulfilled</option>
                    <option value="Fulfilled">Fulfilled</option>
                  </select>
                  <select
                    value={shippingFilter}
                    onChange={(event) => {
                      setShippingFilter(event.target.value);
                    }}
                  >
                    <option value="all">All shipping</option>
                    <option value="Awaiting Shipment">Awaiting shipment</option>
                    <option value="Label Created">Label created</option>
                    <option value="In Transit">In transit</option>
                    <option value="Delivered">Delivered</option>
                  </select>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={handleResetFilters}
                  >
                    Reset filters
                  </button>
                </FilterBar>
              </OperationalToolbar>

              <div className="orders-filter-summary" aria-label="Order quick filters">
                {quickFilters.map((filter) => (
                  <button
                    key={filter.key}
                    type="button"
                    className={effectiveQuickFilter === filter.key ? 'is-active' : ''}
                    onClick={() => {
                      setQuickFilter(filter.key);
                    }}
                  >
                    {filter.label}
                    <strong>{filter.count}</strong>
                  </button>
                ))}
              </div>
              <p>Search, workflow and filters cover the selected Vendor's full order list. Counts marked “on page” describe the current page.</p>
            </div>

            <div className="op-main-column orders-table-shell">
              <OperationalTable
                columns={['Order', 'Status', 'Tracking', 'Value', 'Updated', 'Actions']}
                className="orders-op-table orders-op-table-v3"
              >
                {isError && !orders ? (
                  <OperationalTableRow>
                    <SectionErrorRetry
                      title="Orders unavailable"
                      description={error ?? 'Unable to load orders.'}
                      onRetry={() => void refetch()}
                    />
                  </OperationalTableRow>
                ) : ordersMissingVendorContext ? (
                  <OperationalTableRow>
                    <EmptyStatePanel
                      title="Select vendor"
                      description="Choose a vendor context before loading vendor-scoped orders."
                    />
                  </OperationalTableRow>
                ) : ordersWaitingForVendorContext ? (
                  <OperationalTableRow>
                    <EmptyStatePanel
                      title="Waiting for vendor context"
                      description="Orders will load after the authenticated vendor scope is ready."
                    />
                  </OperationalTableRow>
                ) : isLoading ? (
                  <TableSkeletonRows columns={6} rows={5} />
                ) : filteredOrders.length === 0 ? (
                  <OperationalTableRow>
                    <EmptyStatePanel
                      title={activeWorkflowFilter?.emptyTitle ?? 'No orders in this view'}
                      description={visibleOrders.length === 0
                        ? activeWorkflowFilter?.emptyDescription ?? 'No orders match this search or workflow for the selected Vendor.'
                        : 'Adjust the page filters or move to another page.'}
                    />
                  </OperationalTableRow>
                ) : filteredOrders.map((order) => {
                  const directShipmentAction = getDirectShipmentAction(order, {
                    canMutate: canMutateShipments, restricted: vendorRestricted, vendorId: currentVendor.vendorId,
                  });
                  const rowState = rowShipmentState[order.id];
                  const panelBusyForRow = selectedOrderSummary?.id === order.id && isLabelActionPending;
                  const lifecyclePrimary = getLifecyclePrimaryLabel(order);
                  const shippingOperational = getShippingOperationalLabel(order);
                  const visibleShippingHelper = shippingOperational.helper
                    && TRACKING_HELPERS_TO_HIDE.has(shippingOperational.helper)
                    ? null
                    : shippingOperational.helper;
                  const customerLabel = getCustomerLabel(order.customer);
                  const visibleTableCustomerLabel = customerLabel === 'Customer hidden for vendor scope'
                    ? null
                    : customerLabel;
                  return (
                    <OperationalTableRow
                      key={order.id}
                      selected={selectedOrderSummary?.id === order.id}
                      onSelect={() => setSelectedOrderTarget({ vendorId: currentVendor.vendorId, id: order.id })}
                    >
                      <span className="orders-table-order-cell">
                        <strong>{formatShopifyOrderNumber(order.sourceShopifyOrderNumber)}</strong>
                        {visibleTableCustomerLabel ? <small>{visibleTableCustomerLabel}</small> : null}
                        {currentUser?.role !== 'vendor' ? <small>{order.channel}</small> : null}
                      </span>
                      <div className="orders-table-status-cell">
                        <StatusBadge tone={getStatusTone(lifecyclePrimary)}>{lifecyclePrimary}</StatusBadge>
                      </div>
                      <span className={`orders-table-shipping-cell orders-table-shipping-${shippingOperational.tone}`}>
                        <strong>{shippingOperational.label}</strong>
                        {visibleShippingHelper ? <small>{visibleShippingHelper}</small> : null}
                      </span>
                      <span>
                        <strong className="finance-amount-emphasis">{order.amount}</strong>
                        <small>{getLineItemCount(order)} line items</small>
                      </span>
                      <span>
                        <strong className="orders-table-updated-value">
                          {formatTableUpdatedDate(order.shipmentUpdatedAt ?? order.fulfilledAt ?? order.date)}
                        </strong>
                      </span>
                      <OperationalActionGroup>
                        <span className="orders-row-actions" onClick={(event) => event.stopPropagation()}>
                          {rowState?.missingFields?.length && directShipmentAction !== 'open' ? (
                            <Link className="button orders-row-shipment-action orders-row-shipment-secondary"
                              to={`/orders/${order.id}`}
                              state={{ shipmentContinuation: {
                                allocationId: order.id, vendorId: currentVendor.vendorId,
                                transitionId: readSessionTransition()?.id ?? null,
                                fields: rowState.missingFields,
                              } }}>
                              Complete Details
                            </Link>
                          ) : directShipmentAction !== 'none' ? (
                            <button type="button"
                              className={`button orders-row-shipment-action ${directShipmentAction === 'create' ? 'orders-row-shipment-primary' : 'orders-row-shipment-secondary'}`}
                              disabled={Boolean(rowState?.pending) || panelBusyForRow}
                              aria-label={`${directShipmentAction === 'create' ? 'Create Label' : 'Open Label'} for ${formatShopifyOrderNumber(order.sourceShopifyOrderNumber)}`}
                              onClick={() => void handleDirectShipmentAction(order, directShipmentAction)}>
                              {rowState?.pending ? 'Working...' : directShipmentAction === 'create' ? 'Create Label' : 'Open Label'}
                            </button>
                          ) : null}
                        <Link className="button orders-row-detail-action" to={`/orders/${order.id}`} onClick={(event) => event.stopPropagation()}>
                          Open detail
                        </Link>
                        {rowState?.message ? <small className={`orders-row-shipment-feedback orders-row-shipment-${rowState.tone ?? 'warning'}`} role="status">{rowState.message}</small> : null}
                        </span>
                      </OperationalActionGroup>
                    </OperationalTableRow>
                  );
                })}
              </OperationalTable>
              {!ordersWaitingForVendorContext && !ordersMissingVendorContext && !isError && !isLoading ? (
                <nav aria-label="Orders pages">
                  <button type="button" disabled={page === 0} onClick={() => setPageState({ scope: pageScope, page: page - 1 })}>Previous</button>
                  <span>Page {page + 1} · {visibleOrders.length} {visibleOrders.length === 1 ? 'order' : 'orders'} on this page</span>
                  <button type="button" disabled={!hasNextPage} onClick={() => setPageState({ scope: pageScope, page: page + 1 })}>Next</button>
                </nav>
              ) : null}
            </div>
          </div>

          <SideDetailPanel
            eyebrow={
              selectedOrder
                ? currentUser?.role === 'vendor'
                  ? undefined
                  : currentVendor.vendorName
                : 'Order detail'
            }
            title={selectedOrder ? formatShopifyOrderNumber(selectedOrder.sourceShopifyOrderNumber) : 'No order selected'}
            action={selectedOrder ? <Link className="button button-secondary" to={`/orders/${selectedOrder.id}`}>View details</Link> : null}
          >
          {selectedOrder ? (
            (() => {
              const operationalStory = getOperationalStory(selectedOrder);
              const vendorBlockedStory = getVendorBlockedOperationalStory(selectedOrder);
              const hideVendorBlockedSidebarGuidance = currentUser?.role === 'vendor' && vendorBlockedStory !== null;
              const hasCanonicalTerminalStory = operationalStory.state !== 'active_or_unknown';
              const shippingOperational = getShippingOperationalLabel(selectedOrder);
              const shopifyFulfillmentState = getShopifyFulfillmentRailLabel(selectedOrder);
              const shopifyDeliverySyncStatus = selectedOrder.shippingStatus === 'Delivered'
                ? (selectedOrder as OrderDetail).shopifyDeliverySync?.status
                : null;
              const shopifyDeliverySyncLabel = shopifyDeliverySyncStatus === 'confirmed'
                ? 'Shopify delivery synced'
                : shopifyDeliverySyncStatus === 'pending'
                  ? 'Shopify delivery sync pending'
                  : isAdmin && shopifyDeliverySyncStatus === 'rejected'
                    ? 'Shopify delivery sync failed'
                    : isAdmin && shopifyDeliverySyncStatus === 'outcome_unknown'
                      ? 'Shopify delivery sync needs verification'
                  : null;
              const shopifyDeliverySyncWarningTone = isAdmin && !hasCanonicalTerminalStory && shopifyDeliverySyncStatus === 'rejected'
                ? 'danger'
                : isAdmin && !hasCanonicalTerminalStory && shopifyDeliverySyncStatus === 'outcome_unknown'
                  ? 'warning'
                  : null;
              const statusStripTone = shopifyDeliverySyncWarningTone === 'danger'
                ? 'blocked'
                : shopifyDeliverySyncWarningTone === 'warning'
                  ? 'pending'
                  : shippingOperational.tone;
              const shipmentExecution = (selectedOrder as OrderDetail).shipmentExecution;
              const trackingLabel = hasCanonicalTerminalStory
                ? operationalStory.shippingLabel === 'Unavailable' ? '—' : operationalStory.shippingLabel
                : selectedOrder.trackingNumber
                  ? selectedOrder.trackingNumber
                  : shipmentExecution?.trackingNumber ?? '—';
              const trackingUrl = selectedOrder.trackingUrl ?? shipmentExecution?.trackingUrl ?? null;
              const labelUrl = shipmentExecution?.labelUrl ?? null;
              const workflowGuidance = getOrderWorkflowAction({
                allocationStatus: selectedOrder.allocationStatus,
                shippingStatus: selectedOrder.shippingStatus,
                fulfillmentStatus: selectedOrder.fulfillmentStatus,
                trackingNumber: selectedOrder.trackingNumber ?? shipmentExecution?.trackingNumber,
                carrier: selectedOrder.carrier ?? shipmentExecution?.provider,
                hasShipment: Boolean(shipmentExecution),
                hasLabel: Boolean(labelUrl),
              });
              const railGuidance = hasCanonicalTerminalStory
                ? {
                    actionLabel: operationalStory.nextActionLabel,
                    description: vendorBlockedStory?.nextActionDescription ?? 'This allocation has no shipment action available.',
                    tone: operationalStory.resolvedByRefund ? 'success' as const : 'warning' as const,
                  }
                : !shipmentExecution && isIntegrationOutboundCreationBlocked(selectedOrder)
                  ? getOrderWorkflowAction({})
                  : workflowGuidance;
              const outboundCreationBlocked = !shipmentExecution && isIntegrationOutboundCreationBlocked(selectedOrder);
              const awaitingCreationEvidence = !shipmentExecution && selectedOrder.outboundMethodSnapshot === 'KARGONOMI' &&
                (!verifiedOrderDetail?.newOutboundEligibility ||
                  verifiedOrderDetail.newOutboundEligibility.evidence !== 'complete');
              const trackingCreationBlocked = !shipmentExecution &&
                verifiedOrderDetail?.newOutboundEligibility?.reasonCode === 'TRACKING_PAIR_PRESENT';
              const smartLabelDisabled =
                activeRowActionsRef.current.has(selectedOrder.id) ||
                outboundCreationBlocked ||
                awaitingCreationEvidence ||
                trackingCreationBlocked ||
                vendorRestricted ||
                isLabelActionPending ||
                (!labelUrl && selectedOrder.allocationStatus !== 'active') ||
                Boolean(shipmentExecution && !shipmentExecution.labelUrl && shipmentExecution.shipmentStatus !== 'failed');
              const warehouseId = shipmentExecution?.warehouseId ?? '—';
              const lastUpdate = selectedOrder.shipmentUpdatedAt ?? shipmentExecution?.lastProviderResponseAt ?? selectedOrder.fulfilledAt ?? selectedOrder.date;
              const orderSnapshot = (selectedOrder as OrderDetail).orderSnapshot ?? null;
              const allocationFinanceSummary = (selectedOrder as OrderDetail).allocationFinanceSummary;
              const shouldHideNegativeRefundEstimate =
                allocationFinanceSummary?.primaryPayable?.type === 'estimated' &&
                allocationFinanceSummary.settlementStatus === 'partially_refunded' &&
                Number(allocationFinanceSummary.primaryPayable.amount) < 0;
              const snapshotCurrency = getSnapshotCurrency(selectedOrder);
              const operationalStatusLabel = hasCanonicalTerminalStory ? operationalStory.primaryLabel : safeStatusLabel(selectedOrder.allocationStatus);
              const operationalStatusTone = hasCanonicalTerminalStory
                ? (operationalStory.state === 'shopify_order_cancelled' ? 'neutral' : operationalStory.resolvedByRefund ? 'success' : 'warning')
                : getStatusTone(selectedOrder.allocationStatus);
              const paymentStatusLabel = hasCanonicalTerminalStory
                ? operationalStory.financeLabel
                : formatSnapshotValue(orderSnapshot?.financialStatus);
              const statusStripCopy = vendorBlockedStory?.adminActionCopy ?? (hasCanonicalTerminalStory ? operationalStory.secondaryLabel : shippingOperational.label);
              const vendorStatusStripCopy = getVendorSafeOrderPanelCopy(statusStripCopy);
              const railGuidanceDescription = isAdmin
                ? railGuidance.description
                : getVendorSafeOrderPanelCopy(railGuidance.description) ?? railGuidance.description;
              const railGuidanceActionLabel = !isAdmin && railGuidance.actionLabel === 'Review allocation'
                ? 'Review order'
                : railGuidance.actionLabel;
              const showRailGuidance =
                !hideVendorBlockedSidebarGuidance &&
                (currentUser?.role !== 'vendor' || !VENDOR_ACTIONLESS_GUIDANCE_LABELS.has(railGuidanceActionLabel));
              const fulfillmentRailValue = hasCanonicalTerminalStory
                ? operationalStory.fulfillmentLabel
                : selectedOrder.fulfillmentStatus;
              const timelineItems: Array<{ label: string; at?: string | null; detail?: string }> = [
                { label: 'Order received', at: formatDate(selectedOrder.date) },
              ];
              if (hasCanonicalTerminalStory) {
                const vendorBlockedAt = getLatestVendorBlockedAt(
                  selectedOrder.allocationStatus,
                  safeArray((selectedOrder as OrderDetail).assignmentHistory),
                );
                operationalStory.timelineEvents.forEach((event) => {
                  timelineItems.push({
                    label: isAdmin ? event.label : getVendorSafeOrderPanelCopy(event.label) ?? event.label,
                    detail: isAdmin ? event.detail : getVendorSafeOrderPanelCopy(event.detail) ?? undefined,
                    at: vendorBlockedAt ? formatDate(vendorBlockedAt) : undefined,
                  });
                });
              }
              if (!hasCanonicalTerminalStory && selectedOrder.shipmentCreatedAt) {
                timelineItems.push({ label: 'Shipment created', at: formatDate(selectedOrder.shipmentCreatedAt) });
              }
              if (!hasCanonicalTerminalStory && selectedOrder.trackingNumber) {
                timelineItems.push({ label: 'Tracking assigned', detail: getTrackingLabel(selectedOrder) });
              }
              if (!hasCanonicalTerminalStory && (shopifyFulfillmentState === 'Synced' || selectedOrder.fulfilledAt)) {
                timelineItems.push({
                  label: 'Fulfillment synced',
                  at: selectedOrder.fulfilledAt ? formatDate(selectedOrder.fulfilledAt) : undefined,
                  detail: shopifyFulfillmentState,
                });
              }

              return (
            <>
              <div className="orders-detail-rail-header">
                <div
                  className={`orders-status-axis-grid${isAdmin && !hasCanonicalTerminalStory ? ' orders-status-axis-grid-single' : ''}`}
                  aria-label="Order status axes"
                >
                  <div className="orders-status-axis">
                    <span>Operational Status</span>
                    <StatusBadge tone={operationalStatusTone}>{operationalStatusLabel}</StatusBadge>
                  </div>
                  {isAdmin ? (
                    hasCanonicalTerminalStory ? (
                      <div className="orders-status-axis">
                        <span>Finance projection</span>
                        <StatusBadge tone={getPaymentStatusTone(operationalStory.financeLabel)}>{operationalStory.financeLabel}</StatusBadge>
                      </div>
                    ) : null
                  ) : (
                    <div className="orders-status-axis">
                      <span>Payment Status</span>
                      <StatusBadge tone={getPaymentStatusTone(paymentStatusLabel)}>{paymentStatusLabel}</StatusBadge>
                    </div>
                  )}
                </div>
              </div>

              {!hideVendorBlockedSidebarGuidance ? (
                <div className={`orders-detail-status-strip orders-detail-status-${statusStripTone}`}>
                  <strong>{vendorBlockedStory?.adminActionTitle ?? (hasCanonicalTerminalStory ? operationalStory.primaryLabel : selectedOrder.shippingStatus)}</strong>
                  {isAdmin && vendorBlockedStory ? null : selectedOrder.shippingStatus === 'Delivered' && !hasCanonicalTerminalStory ? null : <span>{isAdmin ? statusStripCopy : vendorStatusStripCopy}</span>}
                  {!hasCanonicalTerminalStory && shopifyDeliverySyncLabel ? (
                    shopifyDeliverySyncWarningTone
                      ? <StatusBadge tone={shopifyDeliverySyncWarningTone}>{shopifyDeliverySyncLabel}</StatusBadge>
                      : <span>{shopifyDeliverySyncLabel}</span>
                  ) : null}
                  {isAdmin && !hasCanonicalTerminalStory && selectedOrder.shippingStatus !== 'Delivered' ? <span>Fulfillment sync {shopifyFulfillmentState?.toLowerCase() ?? 'unknown'}</span> : null}
                </div>
              ) : null}

              {!isAdmin && showRailGuidance ? (
                <WorkflowActionGuidance
                  actionLabel={railGuidanceActionLabel}
                  description={railGuidanceDescription}
                  tone={railGuidance.tone}
                />
              ) : null}

              {operationalStory.actionVisibility.canCreateShipment && (canMutateShipments || Boolean(labelUrl)) ? (
                <section className="orders-smart-label-card" aria-label="Smart label action">
                  <button
                    type="button"
                    className="orders-smart-label-button"
                    disabled={smartLabelDisabled}
                    title={outboundCreationBlocked ? integrationOutboundCreationMessage : vendorRestricted ? RESTRICTED_SMART_LABEL_MESSAGE : trackingCreationBlocked ? 'Existing carrier and tracking number prevent a new shipment.' : undefined}
                    onClick={() => void handleSmartLabelAction(selectedOrder)}
                  >
                    <span className="orders-smart-label-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24">
                        <path d="M7 8V4h10v4" />
                        <path d="M7 17H5a2 2 0 0 1-2-2v-4a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v4a2 2 0 0 1-2 2h-2" />
                        <path d="M7 14h10v6H7z" />
                        <path d="M17 11h.01" />
                      </svg>
                    </span>
                    <span>
                      <strong>{getSmartLabelButtonText(shipmentExecution)}</strong>
                      <small>
                        {outboundCreationBlocked ? integrationOutboundCreationMessage : trackingCreationBlocked
                          ? 'Existing carrier and tracking number prevent a new shipment.'
                          : awaitingCreationEvidence ? 'Checking existing shipment evidence...'
                          : labelUrl
                          ? vendorRestricted
                            ? RESTRICTED_SMART_LABEL_MESSAGE
                            : 'Open existing label without creating a duplicate.'
                          : shipmentExecution
                            ? vendorRestricted
                              ? RESTRICTED_SMART_LABEL_MESSAGE
                              : 'Shipment exists. Label availability is controlled by the provider.'
                            : vendorRestricted
                              ? RESTRICTED_SMART_LABEL_MESSAGE
                              : 'Create shipment and open label when available.'}
                      </small>
                    </span>
                    <span className="orders-smart-label-arrow" aria-hidden="true">›</span>
                  </button>
                  {visibleLabelActionFeedback ? (
                    <p className={`orders-smart-label-feedback orders-smart-label-${visibleLabelActionFeedback.tone}`}>
                      {visibleLabelActionFeedback.message}
                    </p>
                  ) : null}
                </section>
              ) : null}

              <section className="orders-detail-card">
                <h4>{isAdmin ? 'Fulfillment and shipping' : 'Shipment'}</h4>
                <div className="orders-rail-summary-list">
                  <div>
                    <span>{isAdmin ? 'Provider' : 'Carrier'}</span>
                    <strong>{getRailProviderLabel(selectedOrder)}</strong>
                  </div>
                  <div>
                    <span>Tracking</span>
                    <strong>{!hasCanonicalTerminalStory && trackingUrl ? <a className="inline-link" href={trackingUrl}>Open tracking</a> : trackingLabel}</strong>
                  </div>
                  <div>
                    <span>{isAdmin ? 'Fulfillment sync' : 'Shipment status'}</span>
                    <strong>{isAdmin ? shopifyFulfillmentState : fulfillmentRailValue}</strong>
                  </div>
                  <div>
                    <span>{isAdmin ? 'Label' : 'Shipping label'}</span>
                    <strong>
                      {operationalStory.actionVisibility.canCreateShipment && labelUrl ? (
                        <button
                          type="button"
                          className="inline-link inline-button-link"
                          onClick={() => void handleSmartLabelAction(selectedOrder)}
                        >
                          Open label
                        </button>
                      ) : (
                        operationalStory.shippingLabel
                      )}
                    </strong>
                  </div>
                  <div>
                    <span>Last update</span>
                    <strong>{formatDate(lastUpdate)}</strong>
                  </div>
                </div>
              </section>

              {isAdmin && allocationFinanceSummary ? (
                <section className="orders-detail-card" aria-label="Financial summary">
                  <h4>Financial summary</h4>
                  {allocationFinanceSummary.available ? (
                    <div className="orders-rail-summary-list">
                      <div>
                        <span>Product value</span>
                        <strong>{formatAllocationFinanceAmount(allocationFinanceSummary.productValue)}</strong>
                      </div>
                      <div>
                        <span>Commission</span>
                        <strong>{formatAllocationFinanceAmount(allocationFinanceSummary.commission)}</strong>
                      </div>
                      <div>
                        <span>Commission VAT</span>
                        <strong>{formatAllocationFinanceAmount(allocationFinanceSummary.commissionVat)}</strong>
                      </div>
                      <div>
                        <span>Shipping deduction</span>
                        <strong>{formatAllocationFinanceAmount(allocationFinanceSummary.shippingDeduction)}</strong>
                      </div>
                      {allocationFinanceSummary.primaryPayable && !shouldHideNegativeRefundEstimate ? (
                        <div className="orders-financial-primary">
                          <span>{getAllocationPrimaryPayableLabel(allocationFinanceSummary.primaryPayable.type)}</span>
                          <strong>{formatAllocationFinanceAmount(allocationFinanceSummary.primaryPayable.amount)}</strong>
                        </div>
                      ) : null}
                      <div>
                        <span>Settlement</span>
                        <strong>
                          {allocationFinanceSummary.settlementStatus === 'partially_refunded'
                            ? 'Refund recorded'
                            : safeStatusLabel(allocationFinanceSummary.settlementStatus, 'Not available')}
                        </strong>
                      </div>
                      <div>
                        <span>Payout</span>
                        <strong>{getAllocationPayoutStatusLabel(allocationFinanceSummary.payoutStatus)}</strong>
                      </div>
                      {allocationFinanceSummary.paidAt ? (
                        <div>
                          <span>Paid at</span>
                          <strong>{formatDate(allocationFinanceSummary.paidAt)}</strong>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <p className="page-description">Finance data unavailable. Requires review.</p>
                  )}
                </section>
              ) : null}

              {isAdmin ? (
                <section className="orders-detail-card" aria-label="Shopify order snapshot">
                  <h4>Shopify order snapshot</h4>
                  <div className="orders-rail-summary-list">
                    <div>
                      <span>Shopify financial status</span>
                      <strong>{safeStatusLabel(orderSnapshot?.financialStatus, '—')}</strong>
                    </div>
                    <div>
                      <span>Vendor integration</span>
                      <strong>{hasCanonicalTerminalStory ? '—' : formatSnapshotValue(orderSnapshot?.vendorIntegrationStatus)}</strong>
                    </div>
                    {orderSnapshot?.vendorIntegrationTrackingUrl ? (
                      <div>
                        <span>External shipment</span>
                        <strong>
                          <a className="inline-link" href={orderSnapshot.vendorIntegrationTrackingUrl} target="_blank" rel="noreferrer">
                            Open external tracking
                          </a>
                        </strong>
                      </div>
                    ) : null}
                    {orderSnapshot?.vendorIntegrationShippedAt ? (
                      <div>
                        <span>External shipped at</span>
                        <strong>{formatDate(orderSnapshot.vendorIntegrationShippedAt)}</strong>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {isAdmin && orderSnapshot?.vendorInvoiceNumber ? (
                <section className="orders-detail-card" aria-label="Vendor invoice">
                  <h4>Vendor Invoice</h4>
                  <div className="orders-rail-summary-list">
                    <div>
                      <span>Invoice Number</span>
                      <strong>{orderSnapshot.vendorInvoiceNumber}</strong>
                    </div>
                    <div>
                      <span>Invoice Date</span>
                      <strong>{orderSnapshot.vendorInvoiceDate ?? '—'}</strong>
                    </div>
                    <div>
                      <span>Invoice Amount</span>
                      <strong>{formatSnapshotAmount(orderSnapshot.vendorInvoiceAmount, snapshotCurrency)}</strong>
                    </div>
                    <div>
                      <span>Received At</span>
                      <strong>{orderSnapshot.vendorInvoiceReceivedAt ? formatDate(orderSnapshot.vendorInvoiceReceivedAt) : '—'}</strong>
                    </div>
                    {orderSnapshot.vendorInvoiceUrl ? (
                      <div>
                        <span>Invoice URL</span>
                        <strong>
                          <a className="inline-link" href={orderSnapshot.vendorInvoiceUrl} target="_blank" rel="noreferrer">
                            Open invoice
                          </a>
                        </strong>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section className="orders-detail-card">
                <h4>{isAdmin ? 'Line items' : 'Items'}</h4>
                {(selectedOrder as OrderDetail).lineItems?.length ? (
                  <div className="order-detail-items">
                    {safeArray((selectedOrder as OrderDetail).lineItems).map((item) => (
                      <article key={item.id} className="order-detail-item">
                        <ProductImagePreview
                          imageUrl={item.imageUrl}
                          fallbackLabel={getItemInitials(item.name || item.sku || 'Item')}
                          alt={getLineItemImageAlt(item)}
                          title={item.name || item.sku || 'Product image'}
                          subtitle={[item.sku, item.variantTitle].filter(Boolean).join(' · ')}
                          size="compact"
                        />
                        <div className="order-detail-item-copy">
                          <strong>{item.name}</strong>
                          <small>{item.sku} · {item.variantTitle}</small>
                          {isAdmin ? (
                            <small>
                              {[
                                `VAT ${formatVatRate(item.vatRate)}`,
                                item.lineTaxAmount ? `VAT amount ${formatSnapshotAmount(item.lineTaxAmount, snapshotCurrency)}` : null,
                                `Unit price incl. VAT ${formatSnapshotAmount(item.unitPriceVatIncluded, snapshotCurrency)}`,
                                `Line total incl. VAT ${formatSnapshotAmount(item.lineTotalVatIncluded, snapshotCurrency)}`,
                              ].filter(Boolean).join(' · ')}
                            </small>
                          ) : null}
                        </div>
                        <div className="return-detail-item-meta">
                          <span>Qty {item.quantity}</span>
                          <span>{item.price}</span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="page-description">No line items synced.</p>
                )}
              </section>

              <section className="orders-detail-card">
                <h4>{isAdmin ? 'Operational timeline' : 'Order activity'}</h4>
                <TimelineBlock items={timelineItems} />
              </section>

              {isAdmin ? (
                <details className="orders-detail-card orders-rail-diagnostics">
                  <summary>Internal metadata</summary>
                  <div className="orders-rail-summary-list">
                    <div>
                      <span>Allocation</span>
                      <strong>{selectedOrder.id}</strong>
                    </div>
                    <div>
                      <span>Shopify ID</span>
                      <strong>{selectedOrder.sourceShopifyOrderId}</strong>
                    </div>
                    <div>
                      <span>Customer scope</span>
                      <strong>{getCustomerLabel(selectedOrder.customer)}</strong>
                    </div>
                    <div>
                      <span>Warehouse</span>
                      <strong>{warehouseId}</strong>
                    </div>
                    <div>
                      <span>Source</span>
                      <strong>{selectedOrder.channel}</strong>
                    </div>
                    <div>
                      <span>Tracking source</span>
                      <strong>{getTrackingLabel(selectedOrder)}</strong>
                    </div>
                  </div>
                </details>
              ) : null}
            </>
              );
            })()
          ) : ordersMissingVendorContext ? (
            <EmptyStatePanel
              title="Select vendor"
              description="Order detail requires a selected vendor context."
            />
          ) : ordersWaitingForVendorContext ? (
            <EmptyStatePanel
              title="Waiting for vendor context"
              description="Order detail will be available after the authenticated vendor scope is ready."
            />
          ) : isLoading ? (
            <SectionSkeleton title="Loading order detail" description="Order detail will hydrate after the orders list loads." />
          ) : (
            <EmptyStatePanel
              title={hasRequestedOrderTarget ? 'Linked order unavailable' : 'Select an order'}
              description={
                hasRequestedOrderTarget
                  ? 'The linked order is not available in the current vendor scope.'
                  : 'Choose an order to inspect allocation, fulfillment, and tracking context.'
              }
            />
          )}
          </SideDetailPanel>
        </div>

      </div>
    </section>

    {message ? <ActionFeedback tone={tone} message={message} /> : null}
    </>
  );
}
