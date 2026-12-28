import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  EmptyStatePanel,
  FilterBar,
  OperationalActionGroup,
  SectionErrorRetry,
  TableSkeletonRows,
  OperationalTable,
  OperationalTableRow,
  OperationalToolbar,
  SearchInput,
  StatusBadge,
} from '../components/OperationalPrimitives';
import { queryKeys } from '../lib/api/queryKeys';
import type { ShipmentCustomerField, VendorOrdersListFilters } from '../lib/api/contracts';
import { useQueryResource } from '../hooks/useQueryResource';
import {
  createShipmentExecution,
  getOrder,
  getVendorOrdersWorkflowSummary,
  listOrders,
  type OrderDetail,
  type OrderSummary,
  type VendorOrdersWorkflow,
} from '../features/orders/api';
import { useAppReadiness } from '../lib/appReadiness';
import { formatShopifyOrderNumber } from '../lib/formatOrderDisplay';
import { sameNormalizedIdentifier } from '../lib/shopifyIdentifiers';
import { formatTrackingCarrierLabel } from '../lib/shippingDisplay';
import { queryClient } from '../lib/api/queryClient';
import { formatBusinessDateTime as formatDateTime, getSafeTimestamp, safeArray } from '../services/real/formatting';
import { getOperationalStory } from '../lib/orderOperationalStory';
import { getMatchingOrderListShipmentLabel, openShipmentLabel } from '../lib/shipmentLabelOpening';
import { getDirectShipmentAction, getMissingShipmentCustomerFields } from '../lib/shipmentActionPresentation';
import { captureSessionOwner, isCurrentSessionOwner } from '../lib/api-client';
import { getCurrentVendorContext } from '../lib/auth';
import { readSessionTransition } from '../lib/auth/sessionTransition';
import { isVendorContextRestricted } from '../lib/auth';
import { getOrdersListOwnerId, readOrdersListContext, type OrdersListContext } from '../lib/ordersListContext';

type OrderQuickFilter = 'all' | 'tracking_missing';
type OrderWorkflowTabKey = 'all' | 'awaiting-shipment' | 'blocked-allocation' | 'stale-fulfillment' | 'tracking-missing';
type RowShipmentState = {
  pending: boolean;
  tone?: 'success' | 'warning' | 'error';
  message?: string;
  missingFields?: ShipmentCustomerField[];
};

const ORDERS_PAGE_LIMIT = 100;
const TRACKING_HELPERS_TO_HIDE = new Set([
  'Shopify order cancelled.',
  'Review existing fulfillment evidence',
  'Refund completed for this allocation.',
  'Vendor rejected allocation.',
]);

function getBackendOrdersWorkflow(workflow: string | null): VendorOrdersWorkflow {
  if (workflow === 'awaiting-shipment') return 'awaitingShipment';
  if (workflow === 'stale-fulfillment') return 'shipmentReview';
  if (workflow === 'tracking-missing') return 'trackingMissing';
  return 'all';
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

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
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
  const initialContext = useRef(readOrdersListContext(location.state, currentVendor.vendorId));
  const [searchTerm, setSearchTerm] = useState(initialContext.current?.search ?? '');
  const [statusFilter, setStatusFilter] = useState(initialContext.current?.status ?? 'all');
  const [fulfillmentFilter, setFulfillmentFilter] = useState(initialContext.current?.fulfillment ?? 'all');
  const [shippingFilter, setShippingFilter] = useState(initialContext.current?.shipping ?? 'all');
  const [quickFilter, setQuickFilter] = useState<OrderQuickFilter>(initialContext.current?.quick ?? 'all');
  const previousVendorRef = useRef(currentVendor.vendorId);
  useEffect(() => {
    if (previousVendorRef.current && currentVendor.vendorId && previousVendorRef.current !== currentVendor.vendorId) {
      setSearchTerm('');
      setStatusFilter('all');
      setFulfillmentFilter('all');
      setShippingFilter('all');
      setQuickFilter('all');
    }
    previousVendorRef.current = currentVendor.vendorId;
  }, [currentVendor.vendorId]);
  const requestedOrderTargets = useMemo(() => getRequestedOrderTargets(searchParams), [searchParams]);
  const hasRequestedOrderTarget = requestedOrderTargets.length > 0;
  const requestedOrderTargetKey = requestedOrderTargets.join('|');
  const serverSearch = searchTerm.trim();
  const serverFilters: VendorOrdersListFilters = {
    allocationStatus: statusFilter === 'all' ? undefined : statusFilter as VendorOrdersListFilters['allocationStatus'],
    fulfillmentStatus: fulfillmentFilter === 'all' ? undefined : fulfillmentFilter as VendorOrdersListFilters['fulfillmentStatus'],
    shippingStatus: shippingFilter === 'all' ? undefined : shippingFilter as VendorOrdersListFilters['shippingStatus'],
    blocked: workflowParam === 'blocked-allocation',
    trackingMissing: quickFilter === 'tracking_missing',
  };
  const pageScope = JSON.stringify([currentVendor.vendorId, workflowParam, backendWorkflow, serverSearch, serverFilters]);
  const [pageState, setPageState] = useState({ scope: pageScope, page: initialContext.current?.page ?? 0 });
  const page = pageState.scope === pageScope ? pageState.page : 0;
  useEffect(() => {
    if (pageState.scope !== pageScope) setPageState({ scope: pageScope, page: 0 });
  }, [pageScope, pageState.scope]);
  const { data: orders, isLoading, isError, error, refetch } = useQueryResource(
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
    { enabled: authContextReady && Boolean(currentVendor.vendorId) && !hasRequestedOrderTarget, placeholderData: () => undefined },
  );
  const workflowSummaryQuery = useQueryResource(
    queryKeys.orders.workflowSummary(currentVendor.vendorId),
    ({ signal }) => getVendorOrdersWorkflowSummary({ vendorId: currentVendor.vendorId, signal }),
    { enabled: authContextReady && Boolean(currentVendor.vendorId), placeholderData: () => undefined },
  );
  const ordersMissingVendorContext = appReadiness.status === 'missing_vendor_context';
  const ordersWaitingForVendorContext = !ordersMissingVendorContext && (!authContextReady || !currentVendor.vendorId);
  const [linkedTargetState, setLinkedTargetState] = useState<'loading' | 'unavailable' | 'error'>('loading');
  const [linkedTargetRetry, setLinkedTargetRetry] = useState(0);
  const [rowShipmentState, setRowShipmentState] = useState<Record<string, RowShipmentState>>({});
  const activeRowActionsRef = useRef(new Map<string, symbol>());
  const rowActionMountedRef = useRef(false);
  const rowActionContextRef = useRef('');
  const activeWorkflowFilter = useMemo(() => getOrdersWorkflowFilter(workflowParam), [workflowParam]);
  const visibleOrders = useMemo(() => authContextReady && currentVendor.vendorId
    ? safeArray(orders).slice(0, ORDERS_PAGE_LIMIT)
    : [], [authContextReady, currentVendor.vendorId, orders]);
  const hasNextPage = authContextReady && safeArray(orders).length > ORDERS_PAGE_LIMIT;

  const listContext: OrdersListContext = {
    vendorId: currentVendor.vendorId, ownerId: getOrdersListOwnerId(), workflow: workflowParam,
    search: searchTerm, status: statusFilter, fulfillment: fulfillmentFilter,
    shipping: shippingFilter, quick: quickFilter, page,
  };
  const listContextState = { ordersListContext: listContext };
  useEffect(() => {
    if (!authContextReady || !currentVendor.vendorId || hasRequestedOrderTarget) return;
    if (JSON.stringify(readOrdersListContext(location.state, currentVendor.vendorId)) === JSON.stringify(listContext)) return;
    navigate(`${location.pathname}${location.search}`, { replace: true, state: listContextState });
  }, [authContextReady, currentVendor.vendorId, hasRequestedOrderTarget, location.pathname, location.search,
    location.state, navigate, listContext.vendorId, listContext.ownerId, listContext.workflow,
    listContext.search, listContext.status, listContext.fulfillment, listContext.shipping,
    listContext.quick, listContext.page]);

  useEffect(() => {
    if (!hasRequestedOrderTarget || !authContextReady || !currentVendor.vendorId) return;
    const vendorId = currentVendor.vendorId;
    const owner = captureSessionOwner();
    const ownerId = getOrdersListOwnerId();
    const controller = new AbortController();
    setLinkedTargetState('loading');
    void (async () => {
      try {
        // Search is server-side and Vendor-scoped. Walk matching pages sequentially so a
        // target outside the current list page is found without per-row Detail requests.
        let matches: Set<string> | null = null;
        for (const target of requestedOrderTargets) {
          const targetMatches = new Set<string>();
          const seenPages = new Set<string>();
          for (let offset = 0; ; offset += ORDERS_PAGE_LIMIT) {
            const candidates = await listOrders({ vendorId, workflow: 'all', search: target,
              limit: ORDERS_PAGE_LIMIT, offset, signal: controller.signal });
            if (controller.signal.aborted || !isCurrentSessionOwner(owner) ||
              getCurrentVendorContext().vendorId !== vendorId || getOrdersListOwnerId() !== ownerId) return;
            const pageIdentity = candidates.map((candidate) => candidate.id).join('|');
            if (candidates.length && seenPages.has(pageIdentity)) throw new Error('Linked order search did not advance.');
            seenPages.add(pageIdentity);
            for (const candidate of candidates) {
              if (candidate.assignedVendorId === vendorId && orderMatchesTarget(candidate, target)) targetMatches.add(candidate.id);
            }
            if (candidates.length < ORDERS_PAGE_LIMIT) break;
          }
          if (targetMatches.size) matches = matches === null
            ? targetMatches : new Set(Array.from(matches as Set<string>).filter((id) => targetMatches.has(id)));
        }
        if (getOrdersListOwnerId() !== ownerId) return;
        if (matches?.size === 1) {
          const allocationId = [...matches][0];
          navigate(`/orders/${encodeURIComponent(allocationId)}`, { replace: true });
        } else {
          setLinkedTargetState('unavailable');
        }
      } catch {
        if (!controller.signal.aborted && isCurrentSessionOwner(owner) &&
          getCurrentVendorContext().vendorId === vendorId && getOrdersListOwnerId() === ownerId) setLinkedTargetState('error');
      }
    })();
    return () => controller.abort();
  }, [authContextReady, currentVendor.vendorId, hasRequestedOrderTarget, requestedOrderTargetKey, linkedTargetRetry, navigate]);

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

  async function handleDirectShipmentAction(order: OrderSummary, action: 'create' | 'open') {
    const vendorId = currentVendor.vendorId;
    if (!authContextReady || !vendorId || order.assignedVendorId !== vendorId ||
      activeRowActionsRef.current.has(order.id) ||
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
                {hasRequestedOrderTarget && ordersMissingVendorContext ? (
                  <OperationalTableRow><EmptyStatePanel title="Select vendor" description="Choose a vendor context before opening the linked order." /></OperationalTableRow>
                ) : hasRequestedOrderTarget && ordersWaitingForVendorContext ? (
                  <TableSkeletonRows columns={6} rows={3} />
                ) : hasRequestedOrderTarget && linkedTargetState === 'error' ? (
                  <OperationalTableRow><SectionErrorRetry title="Linked order unavailable" description="The linked order could not be loaded." onRetry={() => setLinkedTargetRetry((value) => value + 1)} /></OperationalTableRow>
                ) : hasRequestedOrderTarget && linkedTargetState === 'unavailable' ? (
                  <OperationalTableRow><EmptyStatePanel title="Linked order unavailable" description="The linked order is not available in the current vendor scope." /></OperationalTableRow>
                ) : hasRequestedOrderTarget ? (
                  <TableSkeletonRows columns={6} rows={3} />
                ) : isError && !orders ? (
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
                        <span className="orders-row-actions">
                          {rowState?.missingFields?.length && directShipmentAction !== 'open' ? (
                            <Link className="button orders-row-shipment-action orders-row-shipment-secondary"
                              to={`/orders/${order.id}`}
                              state={{ ...listContextState, shipmentContinuation: {
                                allocationId: order.id, vendorId: currentVendor.vendorId,
                                transitionId: readSessionTransition()?.id ?? null,
                                fields: rowState.missingFields,
                              } }}>
                              Complete Details
                            </Link>
                          ) : directShipmentAction !== 'none' ? (
                            <button type="button"
                              className={`button orders-row-shipment-action ${directShipmentAction === 'create' ? 'orders-row-shipment-primary' : 'orders-row-shipment-secondary'}`}
                              disabled={Boolean(rowState?.pending)}
                              aria-label={`${directShipmentAction === 'create' ? 'Create Label' : 'Open Label'} for ${formatShopifyOrderNumber(order.sourceShopifyOrderNumber)}`}
                              onClick={() => void handleDirectShipmentAction(order, directShipmentAction)}>
                              {rowState?.pending ? 'Working...' : directShipmentAction === 'create' ? 'Create Label' : 'Open Label'}
                            </button>
                          ) : null}
                        <Link className="button orders-row-detail-action" to={`/orders/${order.id}`} state={listContextState}>
                          Open detail
                        </Link>
                        {rowState?.message ? <small className={`orders-row-shipment-feedback orders-row-shipment-${rowState.tone ?? 'warning'}`} role="status">{rowState.message}</small> : null}
                        </span>
                      </OperationalActionGroup>
                    </OperationalTableRow>
                  );
                })}
              </OperationalTable>
              {!hasRequestedOrderTarget && !ordersWaitingForVendorContext && !ordersMissingVendorContext && !isError && !isLoading ? (
                <nav aria-label="Orders pages">
                  <button type="button" disabled={page === 0} onClick={() => setPageState({ scope: pageScope, page: page - 1 })}>Previous</button>
                  <span>Page {page + 1} · {visibleOrders.length} {visibleOrders.length === 1 ? 'order' : 'orders'} on this page</span>
                  <button type="button" disabled={!hasNextPage} onClick={() => setPageState({ scope: pageScope, page: page + 1 })}>Next</button>
                </nav>
              ) : null}
            </div>
          </div>

        </div>

      </div>
    </section>

    </>
  );
}
