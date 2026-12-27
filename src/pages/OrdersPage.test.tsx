import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient as mutationQueryClient } from '../lib/api/queryClient';
import { queryKeys } from '../lib/api/queryKeys';
import { useMutationAction } from '../hooks/useMutationAction';
import { OrdersPage } from './OrdersPage';
import type {
  AllocationSplitExecutionResponse,
  AllocationSplitPlannerResponse,
  OrderDetail,
  OrderSummary,
  ShipmentExecution,
  VendorOrdersWorkflow,
  VendorOrdersWorkflowSummary,
} from '../features/orders/api';
import { setCurrentUser, setCurrentVendorId, setSession, setToken } from '../lib/auth';
import { formatBusinessDateTime as formatDateTime } from '../services/real/formatting';
import { getRejectUnavailableReason } from '../lib/rejectEligibility';

const listOrdersMock = vi.fn<(options?: {
  vendorId?: string | null;
  workflow?: VendorOrdersWorkflow;
  limit?: number;
  offset?: number;
  search?: string;
  allocationStatus?: string;
  fulfillmentStatus?: string;
  shippingStatus?: string;
  blocked?: boolean;
  trackingMissing?: boolean;
}) => Promise<OrderSummary[]>>();
const getVendorOrdersWorkflowSummaryMock = vi.fn<
  (options?: { vendorId?: string | null }) => Promise<VendorOrdersWorkflowSummary>
>();
const getOrderMock = vi.fn<(orderId: string, options?: { vendorId?: string | null }) => Promise<OrderDetail>>();
const rejectOrderMock = vi.fn<(orderId: string, payload: { reason: string; note: string }, options?: { vendorId?: string | null }) => Promise<OrderDetail>>();
const planAllocationSplitMock = vi.fn<(
  allocationId: string,
  payload: { selectedVendorAllocationLineItemIds: string[]; reason: string; note?: string },
  options?: { vendorId?: string | null },
) => Promise<AllocationSplitPlannerResponse>>();
const splitAllocationMock = vi.fn<(
  allocationId: string,
  payload: { selectedVendorAllocationLineItemIds: string[]; reason: string; note?: string; confirmSplit: true },
  options?: { vendorId?: string | null },
) => Promise<AllocationSplitExecutionResponse>>();
const createShipmentExecutionMock = vi.fn<(allocationId: string, options?: { vendorId?: string | null }) => Promise<ShipmentExecution>>();
const retryFailedShipmentExecutionMock = vi.fn<(shipmentExecutionId: string, options?: { vendorId?: string | null }) => Promise<ShipmentExecution>>();
const refreshShipmentProviderDataMock = vi.fn();
const refreshShipmentExecutionStatusMock = vi.fn();

vi.mock('../features/orders/api', async () => {
  const actual = await vi.importActual<typeof import('../features/orders/api')>('../features/orders/api');
  return {
    ...actual,
    listOrders: (options?: {
      vendorId?: string | null;
      workflow?: VendorOrdersWorkflow;
      limit?: number;
      offset?: number;
      search?: string;
      allocationStatus?: string;
      fulfillmentStatus?: string;
      shippingStatus?: string;
      blocked?: boolean;
      trackingMissing?: boolean;
    }) => listOrdersMock(options),
    getVendorOrdersWorkflowSummary: (options?: { vendorId?: string | null }) =>
      getVendorOrdersWorkflowSummaryMock(options),
    getOrder: (orderId: string, options?: { vendorId?: string | null }) => getOrderMock(orderId, options),
    rejectOrder: (orderId: string, payload: { reason: string; note: string }, options?: { vendorId?: string | null }) =>
      rejectOrderMock(orderId, payload, options),
    planAllocationSplit: (
      allocationId: string,
      payload: { selectedVendorAllocationLineItemIds: string[]; reason: string; note?: string },
      options?: { vendorId?: string | null },
    ) => planAllocationSplitMock(allocationId, payload, options),
    splitAllocation: (
      allocationId: string,
      payload: { selectedVendorAllocationLineItemIds: string[]; reason: string; note?: string; confirmSplit: true },
      options?: { vendorId?: string | null },
    ) => splitAllocationMock(allocationId, payload, options),
    createShipmentExecution: (allocationId: string, options?: { vendorId?: string | null }) =>
      createShipmentExecutionMock(allocationId, options),
    retryFailedShipmentExecution: (shipmentExecutionId: string, options?: { vendorId?: string | null }) =>
      retryFailedShipmentExecutionMock(shipmentExecutionId, options),
    refreshShipmentProviderData: (...args: unknown[]) => refreshShipmentProviderDataMock(...args),
    refreshShipmentExecutionStatus: (...args: unknown[]) => refreshShipmentExecutionStatusMock(...args),
  };
});

const orderDetail: OrderDetail = {
  originalVendorId: 'demo-vendor-a',
  assignedVendorId: 'demo-vendor-a',
  vendorId: 'demo-vendor-a',
  id: 'ORD-A-1002',
  sourceShopifyOrderId: 'gid://shopify/Order/1002',
  sourceShopifyOrderNumber: '#1002',
  status: 'Delivered',
  allocationStatus: 'fulfilled',
  operationalActionability: { actionable: true, reason: null },
  reassignmentRequired: false,
  assignmentHistory: [],
  fulfillmentActionState: 'delivered',
  fulfillmentActionAvailable: true,
  fulfilledAt: '2026-05-08T16:10:00Z',
  fulfilledByVendorId: 'demo-vendor-a',
  shipmentCreatedAt: '2026-05-08T15:55:00Z',
  shipmentUpdatedAt: '2026-05-09T12:25:00Z',
  fulfillmentStatus: 'Fulfilled',
  shippingStatus: 'Delivered',
  trackingNumber: 'TRK-A-1002',
  carrier: 'DHL',
  trackingUrl: 'https://tracking.example/TRK-A-1002',
  estimatedDelivery: '2026-05-09T12:00:00Z',
  lineItemCount: 1,
  date: '2026-05-08T09:20:00Z',
  customer: 'Acme Supply Co.',
  amount: '$1,950.00',
  channel: 'Shopify',
  shippingAddress: '22 Harbor Ave, Dublin',
  notes: 'Delivered without exceptions.',
  orderSnapshot: {
    shopifyCreatedAt: '2026-05-08T09:15:00Z',
    currency: 'TRY',
    financialStatus: 'paid',
    paymentGatewayName: 'PayTR Marketplace',
    taxesIncluded: true,
    orderTaxAmount: '177.27',
    shippingAmount: '39.90',
    discountAmount: '25.00',
    orderNote: 'Rail integration note',
    orderTags: ['entegrasyon'],
    vendorIntegrationStatus: 'processing',
    vendorIntegrationStatusMessage: 'Provider processing',
    vendorIntegrationStatusUpdatedAt: '2026-05-08T09:25:00Z',
    vendorIntegrationProvider: 'Provider A',
    vendorIntegrationTrackingUrl: 'https://tracking.example/provider/TRK-A-1002',
    vendorIntegrationShippedAt: '2026-05-08T15:55:00Z',
    vendorInvoiceNumber: 'ABC202600001',
    vendorInvoiceDate: '2026-06-02',
    vendorInvoiceUrl: 'https://example.com/invoices/ABC202600001.pdf',
    vendorInvoiceAmount: '1950.00',
    vendorInvoiceReceivedAt: '2026-06-02T12:30:00Z',
    shippingAddress: {
      address: '22 Harbor Ave',
      city: 'Dublin',
      district: null,
      postcode: null,
      country: 'IE',
      customerPhonePresent: true,
    },
    billingAddress: {
      fullName: 'Acme Billing',
      company: 'Acme Supply Co.',
      phone: '+900000000002',
      city: 'Istanbul',
      district: 'Kadikoy',
      address1: 'Rail billing street',
      address2: 'Suite 4',
      postcode: '34000',
    },
  },
  lineItems: [
    {
      originalVendorId: 'demo-vendor-a',
      assignedVendorId: 'demo-vendor-a',
      vendorId: 'demo-vendor-a',
      id: 'line-1002-a1',
      sku: 'SKU456',
      variantTitle: 'Standard',
      name: 'Barcode gateway license',
      imageUrl: 'https://cdn.example.com/barcode-license.png',
      quantity: 3,
      price: '$650.00',
      shopifyProductId: 'gid://shopify/Product/1002',
      unitPriceVatIncluded: '650.00',
      lineTotalVatIncluded: '1950.00',
      lineTaxAmount: '177.27',
      vatRate: '10.00',
      fulfillmentStatus: 'Fulfilled',
      allocationStatus: 'fulfilled',
      reassignmentRequired: false,
      fulfillmentActionState: 'delivered',
      fulfillmentActionAvailable: true,
      shippingStatus: 'Delivered',
      trackingNumber: 'TRK-A-1002',
      carrier: 'DHL',
      trackingUrl: 'https://tracking.example/TRK-A-1002',
    },
  ],
  items: [],
  timeline: [{ label: 'Order received', at: '2026-05-08T09:20:00Z' }],
};

const shipmentExecution: ShipmentExecution = {
  id: 'shipment-1002',
  allocationId: 'ORD-A-1002',
  vendorId: 'demo-vendor-a',
  sourceShopifyOrderId: 'gid://shopify/Order/1002',
  sourceShopifyOrderNumber: '#1002',
  sourceShopifyFulfillmentId: null,
  provider: 'navlungo',
  providerShipmentId: 'NVL-1002',
  providerCarrierName: 'Sürat Kargo',
  trackingNumber: 'TRK-A-1002',
  trackingUrl: 'https://tracking.example/TRK-A-1002',
  labelUrl: 'https://labels.example/TRK-A-1002.pdf',
  shipmentStatus: 'created',
  desi: '3.00',
  cargoIntegrationId: null,
  warehouseId: '55574',
  shippingCost: null,
  shippingVat: null,
  currency: 'TRY',
  shippingCostLinked: false,
  providerStatus: 'To Be Picked Up',
  barcode: null,
  lastProviderResponseAt: '2026-05-09T12:25:00Z',
};

function toSummary(detail: OrderDetail): OrderSummary {
  const { shippingAddress: _shippingAddress, notes: _notes, lineItems: _lineItems, items: _items, timeline: _timeline, ...summary } = detail;
  return summary;
}

function buildSummary(overrides: Partial<OrderSummary> = {}): OrderSummary {
  return {
    ...toSummary(orderDetail),
    ...overrides,
  };
}

function setVendorUser() {
  setCurrentUser({
    email: 'vendor@demo.com',
    name: 'Demo Vendor',
    role: 'vendor',
    vendorAccess: ['demo-vendor-a'],
    vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' }],
    canSwitchVendors: false,
    defaultVendorId: 'demo-vendor-a',
  });
}

function buildAwaitingRejectableOrder(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    ...orderDetail,
    status: 'Pending',
    allocationStatus: 'active',
    reassignmentRequired: false,
    fulfillmentStatus: 'Pending',
    shippingStatus: 'Awaiting Shipment',
    fulfillmentActionState: 'awaiting_shipment',
    fulfillmentActionAvailable: true,
    fulfilledAt: undefined,
    shipmentCreatedAt: undefined,
    shipmentUpdatedAt: undefined,
    trackingNumber: undefined,
    trackingUrl: undefined,
    carrier: undefined,
    shipmentExecution: undefined,
    lineItems: orderDetail.lineItems.map((item) => ({
      ...item,
      allocationStatus: 'active',
      reassignmentRequired: false,
      fulfillmentStatus: 'Pending',
      shippingStatus: 'Awaiting Shipment',
      trackingNumber: undefined,
      trackingUrl: undefined,
      carrier: undefined,
    })),
    ...overrides,
  };
}

function renderOrdersPage(initialEntries = ['/orders'], providedClient?: QueryClient) {
  const queryClient = providedClient ?? new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:orderId" element={<DetailRouteProbe />} />
          <Route path="/finance" element={<div>Finance source</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function DetailRouteProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return <div>
    <output data-testid="detail-route">{location.pathname}</output>
    <output data-testid="detail-state">{JSON.stringify(location.state)}</output>
    <button type="button" onClick={() => navigate(-1)}>Browser Back</button>
    <button type="button" onClick={() => navigate(1)}>Browser Forward</button>
    <Link to="/orders" state={location.state}>Back to orders</Link>
  </div>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolver, rejecter) => {
    resolve = resolver;
    reject = rejecter;
  });

  return { promise, resolve, reject };
}

function buildPdfBase64(content = '%PDF-1.4 shipment label') {
  return globalThis.btoa(content);
}

function stubObjectUrl(blobUrl = 'blob:shipment-label') {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const createObjectURL = vi.fn(() => blobUrl);
  const revokeObjectURL = vi.fn();

  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL,
  });

  return {
    createObjectURL,
    revokeObjectURL,
    restore() {
      if (originalCreateObjectURL) {
        Object.defineProperty(URL, 'createObjectURL', {
          configurable: true,
          value: originalCreateObjectURL,
        });
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL');
      }
      if (originalRevokeObjectURL) {
        Object.defineProperty(URL, 'revokeObjectURL', {
          configurable: true,
          value: originalRevokeObjectURL,
        });
      } else {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      }
    },
  };
}

describe("OrdersPage control center", () => {
beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    setToken('test-token');
    setCurrentUser({
      email: 'admin@demo.com',
      name: 'Demo Admin',
      role: 'admin',
      vendorAccess: ['demo-vendor-a'],
      vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' }],
      canSwitchVendors: false,
      defaultVendorId: 'demo-vendor-a',
    });
    listOrdersMock.mockReset();
    getVendorOrdersWorkflowSummaryMock.mockReset();
    getVendorOrdersWorkflowSummaryMock.mockResolvedValue({
      all: 1,
      awaitingShipment: 0,
      shipmentReview: 0,
      trackingMissing: 0,
    });
    getOrderMock.mockReset();
    rejectOrderMock.mockReset();
    planAllocationSplitMock.mockReset();
    splitAllocationMock.mockReset();
    createShipmentExecutionMock.mockReset();
    retryFailedShipmentExecutionMock.mockReset();
  });

  describe("I01 real cache invalidation", () => {
const disposers: Array<() => void> = [];

beforeEach(() => {
      mutationQueryClient.clear();
      setCurrentUser({ email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
        vendorAccess: ['demo-vendor-a', 'demo-vendor-b'],
        vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
          { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' }],
        canSwitchVendors: true, defaultVendorId: 'demo-vendor-a' });
      setCurrentVendorId('demo-vendor-a');
      vi.spyOn(globalThis, 'open').mockImplementation(() => null);
    });

afterEach(() => {
      cleanup();
      disposers.splice(0).forEach((dispose) => dispose());
      mutationQueryClient.clear();
      vi.restoreAllMocks();
    });

function seed() {
      const a = buildAwaitingRejectableOrder();
      const other = buildAwaitingRejectableOrder({ id: 'i01-other', customer: 'Other allocation' });
      const b = buildAwaitingRejectableOrder({ id: 'i01-b', vendorId: 'demo-vendor-b',
        assignedVendorId: 'demo-vendor-b', customer: 'Vendor B customer' });
      const inactive = [
        queryKeys.orders.list('demo-vendor-a'),
        queryKeys.orders.list('demo-vendor-a', { limit: 101, search: '#1002' }),
        queryKeys.orders.list('demo-vendor-a', { limit: 101, allocationStatus: 'active' }),
        queryKeys.orders.list('demo-vendor-a', { limit: 101, workflow: 'awaitingShipment' }),
      ];
      const activePage = queryKeys.orders.list('demo-vendor-a', { limit: 101, offset: 100 });
      const untouched = [queryKeys.orders.list('demo-vendor-b'),
        queryKeys.orders.list('demo-vendor-b', { limit: 101 }),
        queryKeys.orders.detail(other.id, 'demo-vendor-a'),
        queryKeys.orders.detail(b.id, 'demo-vendor-b'), queryKeys.finance.summary('demo-vendor-a')];
      inactive.forEach((key) => mutationQueryClient.setQueryData(key, [toSummary(a)]));
      mutationQueryClient.setQueryData(queryKeys.orders.list('demo-vendor-a', { limit: 101 }), [toSummary(a), toSummary(other)]);
      mutationQueryClient.setQueryData(queryKeys.orders.list('demo-vendor-b', { limit: 101 }), [toSummary(b)]);
      mutationQueryClient.setQueryData(queryKeys.orders.list('demo-vendor-b'), [toSummary(b)]);
      [a, other, b].forEach((order) => mutationQueryClient.setQueryData(
        queryKeys.orders.detail(order.id, order.assignedVendorId), order));
      mutationQueryClient.setQueryData(queryKeys.finance.summary('demo-vendor-a'), { unchanged: true });
      mutationQueryClient.setQueryData(activePage, [toSummary(a)]);
      const refresh = deferred<OrderSummary[]>();
      const queryFn = vi.fn(() => refresh.promise);
      const observer = new QueryObserver(mutationQueryClient, { queryKey: activePage, queryFn, staleTime: Infinity });
      disposers.push(observer.subscribe(() => {}));
      listOrdersMock.mockImplementation(async ({ vendorId } = {}) => vendorId === 'demo-vendor-b'
        ? [toSummary(b)] : [toSummary(a), toSummary(other)]);
      getOrderMock.mockImplementation(async (id) => id === b.id ? b : id === other.id ? other : a);
      return { a, b, other, inactive, activePage, untouched, refresh, queryFn };
    }

it('leaves unrelated mutation invalidation semantics unchanged', async () => {
      const cache = seed();
      const mutation = vi.fn(async () => 'completed');
      const { result } = renderHook(() => useMutationAction(mutation, {
        invalidateQueryKeys: [queryKeys.finance.summary('demo-vendor-a')],
      }), { wrapper: ({ children }) => <QueryClientProvider client={mutationQueryClient}>{children}</QueryClientProvider> });
      await act(async () => { expect(await result.current.mutateAsync(undefined)).toBe('completed'); });
      expect(mutation).toHaveBeenCalledTimes(1);
      expect(mutationQueryClient.getQueryState(queryKeys.finance.summary('demo-vendor-a'))?.isInvalidated).toBe(true);
      cache.inactive.forEach((key) => expect(mutationQueryClient.getQueryState(key)?.isInvalidated).toBe(false));
      expect(cache.queryFn).not.toHaveBeenCalled();
    });
  });

it('pages through 150 server rows and resets to page one for a complete-data search', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => buildSummary({
      id: `allocation-${index + 1001}`,
      sourceShopifyOrderId: `gid://shopify/Order/${index + 1001}`,
      sourceShopifyOrderNumber: `#${index + 1001}`,
    }));
    listOrdersMock.mockImplementation(async (options) => rows
      .filter((row) => !options?.search || row.sourceShopifyOrderNumber.includes(options.search))
      .slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100)));
    getOrderMock.mockImplementation(async (id) => ({
      ...orderDetail,
      ...rows.find((row) => row.id === id),
      id,
    }));

    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1001');
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 100 orders on this page')).toBeInTheDocument();
    await userEvent.click(within(screen.getByLabelText('Orders pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1150');
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 · 50 orders on this page')).toBeInTheDocument();
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a', limit: 101, offset: 100 }));

    await userEvent.type(screen.getByPlaceholderText('Search order, customer, tracking, carrier...'), '#1025');
    await table.findByText('#1025');
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 1 order on this page')).toBeInTheDocument();
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a', search: '#1025', offset: 0 }));
  });

it('discards a delayed search response after a newer search renders', async () => {
    const firstSearch = deferred<OrderSummary[]>();
    const secondSearch = deferred<OrderSummary[]>();
    const oldMatch = buildSummary({ id: 'allocation-1150', sourceShopifyOrderNumber: '#1150' });
    const newMatch = buildSummary({ id: 'allocation-1200', sourceShopifyOrderNumber: '#1200' });
    listOrdersMock.mockImplementation((options) => {
      if (options?.search === '#1150') return firstSearch.promise;
      if (options?.search === '#1200') return secondSearch.promise;
      return Promise.resolve([buildSummary()]);
    });
    getOrderMock.mockResolvedValue(orderDetail);
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1002');

    const input = screen.getByPlaceholderText('Search order, customer, tracking, carrier...');
    fireEvent.change(input, { target: { value: '#1150' } });
    await waitFor(() => expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ search: '#1150' })));
    fireEvent.change(input, { target: { value: '#1200' } });
    await waitFor(() => expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ search: '#1200' })));
    await act(async () => secondSearch.resolve([newMatch]));
    await table.findByText('#1200');
    await act(async () => firstSearch.resolve([oldMatch]));
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    expect(table.getByText('#1200')).toBeInTheDocument();
  });

it('resets page and keeps A → B → A results isolated', async () => {
    setCurrentUser({ email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
      vendorAccess: ['demo-vendor-a', 'demo-vendor-b'],
      vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
        { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' }],
      canSwitchVendors: true, defaultVendorId: 'demo-vendor-a' });
    setCurrentVendorId('demo-vendor-a');
    const aRows = Array.from({ length: 101 }, (_, index) => buildSummary({
      id: `allocation-a-${index + 1000}`, sourceShopifyOrderNumber: `#${index + 1000}` }));
    const bRow = buildSummary({ id: 'allocation-b-2001', sourceShopifyOrderNumber: '#2001',
      assignedVendorId: 'demo-vendor-b', vendorId: 'demo-vendor-b' });
    listOrdersMock.mockImplementation(async (options) => {
      const rows = options?.vendorId === 'demo-vendor-b' ? [bRow] : aRows;
      return rows.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100));
    });
    getOrderMock.mockImplementation(async (id) => ({ ...orderDetail,
      ...(id === bRow.id ? bRow : aRows.find((row) => row.id === id)), id }));
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Orders pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1100');

    await act(async () => setCurrentVendorId('demo-vendor-b'));
    await table.findByText('#2001');
    expect(table.queryByText('#1100')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 1 order on this page')).toBeInTheDocument();

    await act(async () => setCurrentVendorId('demo-vendor-a'));
    await table.findByText('#1000');
    expect(table.queryByText('#2001')).not.toBeInTheDocument();
    expect(table.queryByText('#1100')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 100 orders on this page')).toBeInTheDocument();
  });

it('shows a page request error and retries without restoring the previous page', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => buildSummary({
      id: `allocation-${index + 1000}`, sourceShopifyOrderNumber: `#${index + 1000}` }));
    let pageTwoAttempts = 0;
    listOrdersMock.mockImplementation(async (options) => {
      if (options?.offset === 100 && pageTwoAttempts++ === 0) throw new Error('Page request failed.');
      return rows.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100));
    });
    getOrderMock.mockResolvedValue(orderDetail);
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Orders pages')).getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page request failed.')).toBeInTheDocument();
    expect(table.queryByText('#1000')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await table.findByText('#1100');
    expect(screen.getByText('Page 2 · 1 order on this page')).toBeInTheDocument();
  });

it('renders a dense operational orders table in mock-compatible mode', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage();

    expect(await screen.findByRole('heading', { name: /^orders$/i })).toBeInTheDocument();
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a' }));
    expect((await screen.findAllByText('#1002')).length).toBeGreaterThan(0);
    expect(screen.queryByText('##1002')).not.toBeInTheDocument();
    expect(screen.getAllByRole('searchbox')).toHaveLength(1);
    const workflowTabs = screen.getByLabelText('Orders workflow tabs');
    expect(workflowTabs).toBeInTheDocument();
    const allOrdersTab = within(workflowTabs).getByRole('button', { name: /All orders/i });
    expect(allOrdersTab).toHaveClass('is-active');
    expect(allOrdersTab).toHaveTextContent('1');
    expect(within(workflowTabs).queryByText('Full order list')).not.toBeInTheDocument();
    const trackingMissingTab = within(workflowTabs).getByRole('button', { name: /Tracking missing/i });
    expect(trackingMissingTab).toHaveTextContent('0');
    expect(within(workflowTabs).queryByText('Needs tracking evidence')).not.toBeInTheDocument();
    expect(within(workflowTabs).getByText('Awaiting shipment')).toBeInTheDocument();
    expect(within(workflowTabs).getByText('Needs admin resolution')).toBeInTheDocument();
    expect(within(workflowTabs).getByText('Stale fulfillment')).toBeInTheDocument();
    expect(screen.queryByLabelText('Orders operational metrics')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search order, customer, tracking, carrier...')).toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Filters' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Tracking').length).toBeGreaterThan(0);
    expect(screen.getAllByText('DHL / TRK-A-1002').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1 line items').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Open detail' })).toHaveAttribute('href', '/orders/ORD-A-1002');
    expect(getOrderMock).not.toHaveBeenCalled();
    expect(screen.queryByText('Next action')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Workflow action guidance')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.queryByText('0 attention')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View' })).not.toBeInTheDocument();
    const orderRow = screen.getByRole('row', { name: /#1002/ });
    expect(within(orderRow).getByText('Acme Supply Co.')).toBeInTheDocument();
    expect(within(orderRow).getByText('Shopify')).toBeInTheDocument();
    expect(within(orderRow).queryByText('Demo Vendor A · Shopify')).not.toBeInTheDocument();
    expect(within(orderRow).queryByText('Demo Vendor A')).not.toBeInTheDocument();
    expect(within(orderRow).queryByText('Tracking visible')).not.toBeInTheDocument();
    expect(within(orderRow).getByText('DHL / TRK-A-1002')).toBeInTheDocument();
  });

it('shows approved customer name but hides source and sensitive customer metadata from vendor rows', async () => {
    setVendorUser();
    const secondOrder = {
      ...orderDetail,
      id: 'ORD-A-1003',
      sourceShopifyOrderId: 'gid://shopify/Order/1003',
      sourceShopifyOrderNumber: '#1003',
      customer: 'Second Customer',
      date: '2026-05-07T09:20:00Z',
    };
    listOrdersMock.mockResolvedValue([toSummary(orderDetail), toSummary(secondOrder)]);
    getOrderMock.mockImplementation(async (orderId) => (orderId === secondOrder.id ? secondOrder : orderDetail));

    renderOrdersPage();

    const orderRow = await screen.findByRole('row', { name: /#1002/ });
    expect(within(orderRow).getByText('#1002')).toBeInTheDocument();
    expect(within(orderRow).getByText('Acme Supply Co.')).toBeInTheDocument();
    expect(within(orderRow).queryByText('Customer hidden for vendor scope')).not.toBeInTheDocument();
    expect(within(orderRow).queryByText('Demo Vendor A · Shopify')).not.toBeInTheDocument();
    expect(within(orderRow).queryByText('Shopify')).not.toBeInTheDocument();
    expect(screen.queryByText('+900000000002')).not.toBeInTheDocument();
    expect(screen.queryByText('22 Harbor Ave')).not.toBeInTheDocument();
    expect(screen.queryByText('Rail billing street')).not.toBeInTheDocument();
    expect(within(orderRow).getAllByText('Delivered').length).toBeGreaterThan(0);
    expect(within(orderRow).queryByText('Tracking visible')).not.toBeInTheDocument();
    expect(within(orderRow).queryByText('Shopify sync pending')).not.toBeInTheDocument();
    expect(within(orderRow).getByText('DHL / TRK-A-1002')).toBeInTheDocument();
    expect(within(orderRow).getByText('$1,950.00')).toBeInTheDocument();
    expect(within(orderRow).getByText('1 line items')).toBeInTheDocument();
    const updatedValue = orderRow.querySelector('.orders-table-updated-value');
    const expectedUpdatedDate = formatDateTime(orderDetail.shipmentUpdatedAt, { month: 'short', day: 'numeric' }, 'Not synced');
    const expectedUpdatedTime = formatDateTime(orderDetail.shipmentUpdatedAt, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'Not synced');
    expect(updatedValue).toHaveTextContent(`${expectedUpdatedDate} · ${expectedUpdatedTime}`);
    expect(updatedValue).not.toHaveTextContent('2026');
    expect(updatedValue).not.toHaveTextContent(/\b(?:AM|PM)\b/);
    const openDetail = within(orderRow).getByRole('link', { name: 'Open detail' });
    expect(openDetail).toHaveAttribute('href', '/orders/ORD-A-1002');
    expect(openDetail).toHaveClass('button', 'orders-row-detail-action');
    expect(openDetail).not.toHaveClass('button-primary');
    const secondRow = screen.getByRole('row', { name: /#1003/ });
    await userEvent.click(secondRow);
    expect(secondRow).not.toHaveClass('op-row-selected');
    expect(getOrderMock).not.toHaveBeenCalled();
  });

it('formats only the Orders table Updated value compactly while preserving timestamp precedence and fallback', async () => {
    const shipmentUpdatedOrder = buildSummary({
      id: 'ORD-A-1101',
      sourceShopifyOrderNumber: '#1101',
      shipmentUpdatedAt: '2026-08-13T13:55:00',
      fulfilledAt: '2026-08-12T10:10:00',
      date: '2026-08-11T09:09:00',
    });
    const fulfilledOrder = buildSummary({
      id: 'ORD-A-1102',
      sourceShopifyOrderNumber: '#1102',
      shipmentUpdatedAt: undefined,
      fulfilledAt: '2026-09-03T12:04:00',
      date: '2026-09-02T09:09:00',
    });
    const createdOrder = buildSummary({
      id: 'ORD-A-1103',
      sourceShopifyOrderNumber: '#1103',
      shipmentUpdatedAt: undefined,
      fulfilledAt: undefined,
      date: '2026-12-01T08:07:00',
    });
    const invalidOrder = buildSummary({
      id: 'ORD-A-1104',
      sourceShopifyOrderNumber: '#1104',
      shipmentUpdatedAt: undefined,
      fulfilledAt: undefined,
      date: 'invalid-date',
    });
    const missingOrder = buildSummary({
      id: 'ORD-A-1105',
      sourceShopifyOrderNumber: '#1105',
      shipmentUpdatedAt: undefined,
      fulfilledAt: undefined,
      date: undefined as unknown as OrderSummary['date'],
    });
    listOrdersMock.mockResolvedValue([shipmentUpdatedOrder, fulfilledOrder, createdOrder, invalidOrder, missingOrder]);
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage();

    const shipmentUpdatedRow = await screen.findByRole('row', { name: /#1101/ });
    const fulfilledRow = screen.getByRole('row', { name: /#1102/ });
    const createdRow = screen.getByRole('row', { name: /#1103/ });
    const invalidRow = screen.getByRole('row', { name: /#1104/ });
    const missingRow = screen.getByRole('row', { name: /#1105/ });

    const expectedUpdated=(value:string)=>new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Istanbul',month:'short',day:'numeric'}).format(new Date(value))+' · '+new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Istanbul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
    expect(shipmentUpdatedRow.querySelector('.orders-table-updated-value')).toHaveTextContent(expectedUpdated(shipmentUpdatedOrder.shipmentUpdatedAt!));
    expect(fulfilledRow.querySelector('.orders-table-updated-value')).toHaveTextContent(expectedUpdated(fulfilledOrder.fulfilledAt!));
    expect(createdRow.querySelector('.orders-table-updated-value')).toHaveTextContent(expectedUpdated(createdOrder.date));
    expect(invalidRow.querySelector('.orders-table-updated-value')).toHaveTextContent('Not synced');
    expect(missingRow.querySelector('.orders-table-updated-value')).toHaveTextContent('Not synced');
    expect(shipmentUpdatedRow.querySelector('.orders-table-updated-value')).not.toHaveTextContent(/2026|\b(?:AM|PM)\b/);
    expect(shipmentUpdatedRow.querySelector('.orders-table-updated-value')?.parentElement?.querySelector('small')).toBeNull();
    expect(within(shipmentUpdatedRow).getByText('Acme Supply Co.')).toBeInTheDocument();
    expect(within(shipmentUpdatedRow).getByText('Shopify')).toBeInTheDocument();
    expect(within(shipmentUpdatedRow).queryByText('Demo Vendor A · Shopify')).not.toBeInTheDocument();
    expect(within(shipmentUpdatedRow).getAllByText('Delivered').length).toBeGreaterThan(0);
    expect(within(shipmentUpdatedRow).getByText('DHL / TRK-A-1002')).toBeInTheDocument();
    expect(within(shipmentUpdatedRow).getByText('$1,950.00')).toBeInTheDocument();
    expect(within(shipmentUpdatedRow).getByRole('link', { name: 'Open detail' })).toHaveAttribute('href', '/orders/ORD-A-1101');
  });

it('keeps pending reassignment in Status across shipment evidence without changing Tracking', async () => {
    const pendingOrders = [
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-tracking-url',
        sourceShopifyOrderNumber: '#1140',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        trackingNumber: 'TRK-1140',
        trackingUrl: 'https://tracking.example/TRK-1140',
        carrier: 'DHL',
      }),
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-tracking-number',
        sourceShopifyOrderNumber: '#1141',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        trackingNumber: 'TRK-1141',
      }),
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-carrier',
        sourceShopifyOrderNumber: '#1142',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        carrier: 'DHL',
      }),
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-fulfilled',
        sourceShopifyOrderNumber: '#1143',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        fulfillmentStatus: 'Fulfilled',
        shippingStatus: 'In Transit',
      }),
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-fulfilled-tracked',
        sourceShopifyOrderNumber: '#1144',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        fulfillmentStatus: 'Fulfilled',
        shippingStatus: 'Delivered',
        trackingNumber: 'TRK-1144',
        trackingUrl: 'https://tracking.example/TRK-1144',
        carrier: 'DHL',
      }),
      buildAwaitingRejectableOrder({
        id: 'allocation-pending-generic',
        sourceShopifyOrderNumber: '#1145',
        allocationStatus: 'pending_reassignment',
        reassignmentRequired: true,
        shippingStatus: 'Label Created',
      }),
    ];
    listOrdersMock.mockResolvedValue(pendingOrders.map(toSummary));
    getOrderMock.mockImplementation(async (orderId) => pendingOrders.find((order) => order.id === orderId) ?? pendingOrders[0]);

    renderOrdersPage();

    for (const orderNumber of ['#1140', '#1141', '#1142']) {
      const row = await screen.findByRole('row', { name: new RegExp(orderNumber) });
      const statusCell = row.querySelector('.orders-table-status-cell');
      const trackingCell = row.querySelector('.orders-table-shipping-cell');
      expect(statusCell).not.toBeNull();
      expect(trackingCell).not.toBeNull();
      expect(within(statusCell as HTMLElement).getByText('Awaiting shipment')).toBeInTheDocument();
      expect(within(statusCell as HTMLElement).queryByText('Pending Reassignment')).not.toBeInTheDocument();
      expect(statusCell?.querySelector('small')).toBeNull();
      expect(within(statusCell as HTMLElement).queryByText('Tracking visible')).not.toBeInTheDocument();
      expect(within(trackingCell as HTMLElement).getByText('Needs review')).toBeInTheDocument();
    }

    for (const orderNumber of ['#1143', '#1144']) {
      const row = screen.getByRole('row', { name: new RegExp(orderNumber) });
      const statusCell = row.querySelector('.orders-table-status-cell');
      const trackingCell = row.querySelector('.orders-table-shipping-cell');
      expect(statusCell).not.toBeNull();
      expect(trackingCell).not.toBeNull();
      expect(within(statusCell as HTMLElement).getByText(orderNumber === '#1144' ? 'Delivered' : 'Fulfilled')).toBeInTheDocument();
      expect(within(statusCell as HTMLElement).queryByText('Pending Reassignment')).not.toBeInTheDocument();
      expect(statusCell?.querySelector('small')).toBeNull();
      expect(within(trackingCell as HTMLElement).getByText('Needs review')).toBeInTheDocument();
    }

    const genericRow = screen.getByRole('row', { name: /#1145/ });
    const genericStatusCell = genericRow.querySelector('.orders-table-status-cell');
    const genericTrackingCell = genericRow.querySelector('.orders-table-shipping-cell');
    expect(genericStatusCell).not.toBeNull();
    expect(genericTrackingCell).not.toBeNull();
    expect(within(genericStatusCell as HTMLElement).getByText('Reassignment needed')).toBeInTheDocument();
    expect(within(genericStatusCell as HTMLElement).queryByText('Pending Reassignment')).not.toBeInTheDocument();
    expect(within(genericTrackingCell as HTMLElement).getByText('Needs review')).toBeInTheDocument();
  });

it('uses workflow query params to open the matching orders queue and allows reset', async () => {
    const awaitingShipmentOrder: OrderDetail = {
      ...orderDetail,
      id: 'ORD-A-1001',
      sourceShopifyOrderNumber: '#1001',
      customer: 'Awaiting Customer',
      status: 'Pending',
      allocationStatus: 'active',
      fulfillmentStatus: 'Pending',
      shippingStatus: 'Awaiting Shipment',
      trackingNumber: null,
      trackingUrl: null,
      carrier: null,
      date: '2026-05-10T09:20:00Z',
    };
    const deliveredOrder: OrderDetail = {
      ...orderDetail,
      id: 'ORD-A-1002',
      sourceShopifyOrderNumber: '#1002',
      customer: 'Delivered Customer',
      date: '2026-05-08T09:20:00Z',
    };
    listOrdersMock.mockImplementation(async (options) =>
      options?.workflow === 'awaitingShipment'
        ? [toSummary(awaitingShipmentOrder)]
        : [toSummary(awaitingShipmentOrder), toSummary(deliveredOrder)],
    );
    getOrderMock.mockImplementation(async (orderId) => (orderId === awaitingShipmentOrder.id ? awaitingShipmentOrder : deliveredOrder));

    renderOrdersPage(['/orders?workflow=awaiting-shipment']);

    const workflowTabs = await screen.findByLabelText('Orders workflow tabs');
    expect(workflowTabs).toHaveTextContent('Ready to ship');
    expect(within(workflowTabs).getByRole('button', { name: /Ready to ship/i })).toHaveClass('is-active');
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'demo-vendor-a',
      workflow: 'awaitingShipment',
      limit: 101,
      offset: 0,
    }));
    expect((await screen.findAllByText('#1001')).length).toBeGreaterThan(0);
    expect(screen.queryByText('#1002')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }));

    expect(within(workflowTabs).getByRole('button', { name: /All orders/i })).toHaveClass('is-active');
    expect((await screen.findAllByText('#1002')).length).toBeGreaterThan(0);
  });

it('preserves the local filter reset behavior under the Reset filters label', async () => {
    setVendorUser();
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage();

    const searchInput = await screen.findByPlaceholderText(
      'Search order, customer, tracking, carrier...'
    );
    const [allocationFilter, fulfillmentFilter, shippingFilter] =
      screen.getAllByRole('combobox');
    const workflowTabs = screen.getByLabelText('Orders workflow tabs');
    const quickFilters = screen.getByLabelText('Order quick filters');
    const trackingMissingQuickFilter = within(quickFilters).getByRole('button', {
      name: /Tracking missing/i,
    });
    expect(within(quickFilters).queryByRole('button', { name: /High value/i })).not.toBeInTheDocument();

    await userEvent.type(searchInput, 'DHL');
    await userEvent.selectOptions(allocationFilter, 'fulfilled');
    await userEvent.selectOptions(fulfillmentFilter, 'Fulfilled');
    await userEvent.selectOptions(shippingFilter, 'Delivered');
    await userEvent.click(trackingMissingQuickFilter);

    expect(searchInput).toHaveValue('DHL');
    expect(allocationFilter).toHaveValue('fulfilled');
    expect(fulfillmentFilter).toHaveValue('Fulfilled');
    expect(shippingFilter).toHaveValue('Delivered');
    expect(trackingMissingQuickFilter).toHaveClass('is-active');

    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }));

    await waitFor(() => {
      expect(within(workflowTabs).getByRole('button', { name: /All orders/i })).toHaveClass(
        'is-active'
      );
    });
    expect(searchInput).toHaveValue('');
    expect(allocationFilter).toHaveValue('all');
    expect(fulfillmentFilter).toHaveValue('all');
    expect(shippingFilter).toHaveValue('all');
    expect(within(quickFilters).getByRole('button', { name: /All orders/i })).toHaveClass(
      'is-active'
    );
    expect(trackingMissingQuickFilter).not.toHaveClass('is-active');
    expect(screen.queryByRole('button', { name: 'Filters' })).not.toBeInTheDocument();
  });

it('keeps the tracking-missing quick filter working without a High value control', async () => {
    const rows = [
      buildSummary(),
      buildSummary({ id: 'ORD-A-1003', sourceShopifyOrderNumber: '#1003', trackingNumber: undefined, carrier: undefined }),
    ];
    listOrdersMock.mockImplementation(async (options) => options?.trackingMissing ? rows.slice(1) : rows);
    getOrderMock.mockResolvedValue(orderDetail);

    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1003');
    const quickFilters = within(screen.getByLabelText('Order quick filters'));
    expect(quickFilters.queryByRole('button', { name: /High value/i })).not.toBeInTheDocument();

    await userEvent.click(quickFilters.getByRole('button', { name: /Tracking missing/i }));
    expect(table.getByText('#1003')).toBeInTheDocument();
    expect(table.queryByText('#1002')).not.toBeInTheDocument();

    await userEvent.click(quickFilters.getByRole('button', { name: /All orders/i }));
    expect(table.getByText('#1002')).toBeInTheDocument();
  });

it('ignores a delayed unfiltered response after a full-history filter changes', async () => {
    const delayed = deferred<OrderSummary[]>();
    const oldRow = buildSummary({ id: 'allocation-old', sourceShopifyOrderNumber: '#1000' });
    const filteredRow = buildSummary({ id: 'allocation-filtered', sourceShopifyOrderNumber: '#1340' });
    listOrdersMock.mockImplementation(async (options) => options?.shippingStatus === 'In Transit'
      ? [filteredRow] : delayed.promise);
    getOrderMock.mockResolvedValue(orderDetail);
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await waitFor(() => expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ shippingStatus: undefined })));
    await userEvent.selectOptions(screen.getAllByRole('combobox')[2], 'In Transit');
    expect(await table.findByText('#1340')).toBeInTheDocument();
    await act(async () => delayed.resolve([oldRow]));
    expect(table.queryByText('#1000')).not.toBeInTheDocument();
    expect(table.getByText('#1340')).toBeInTheDocument();
  });

it('uses backend workflow summary values for authoritative badges', async () => {
    listOrdersMock.mockResolvedValue([]);
    getVendorOrdersWorkflowSummaryMock.mockResolvedValueOnce({
      all: 11,
      awaitingShipment: 7,
      shipmentReview: 5,
      trackingMissing: 3,
    });

    renderOrdersPage();

    const workflowTabs = await screen.findByLabelText('Orders workflow tabs');
    await waitFor(() => {
      expect(within(workflowTabs).getByRole('button', { name: /All orders/i })).toHaveTextContent('11');
      expect(within(workflowTabs).getByRole('button', { name: /Ready to ship/i })).toHaveTextContent('7');
      expect(within(workflowTabs).getByRole('button', { name: /Shipment review/i })).toHaveTextContent('5');
      expect(within(workflowTabs).getByRole('button', { name: /Tracking missing/i })).toHaveTextContent('3');
    });
    expect(getVendorOrdersWorkflowSummaryMock).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'demo-vendor-a',
    }));
  });

it('keeps conflict-cancelled raw awaiting-shipment rows out of open workflow filters', async () => {
    const cancelledConflict = buildAwaitingRejectableOrder({
      id: 'ORD-A-1108',
      sourceShopifyOrderNumber: '#1108',
      status: 'Cancelled',
      isCancelled: true,
      isCancellationConflict: true,
      cancelledAt: '2026-07-11T20:23:00.000Z',
      allocationStatus: 'active',
      fulfillmentStatus: 'Pending',
      shippingStatus: 'Awaiting Shipment',
      trackingNumber: undefined,
      carrier: undefined,
    });
    listOrdersMock.mockImplementation(async (options) =>
      options?.workflow === 'all' ? [toSummary(cancelledConflict)] : [],
    );
    getOrderMock.mockResolvedValue(cancelledConflict);

    renderOrdersPage(['/orders?workflow=awaiting-shipment']);

    expect(await screen.findByText('No shipments currently awaiting action')).toBeInTheDocument();
    expect(screen.queryByText('#1108')).not.toBeInTheDocument();

    await userEvent.click(within(screen.getByLabelText('Orders workflow tabs')).getByRole('button', { name: /All orders/i }));

    expect((await screen.findAllByText('#1108')).length).toBeGreaterThan(0);

    await userEvent.click(within(screen.getByLabelText('Orders workflow tabs')).getByRole('button', { name: /Tracking missing/i }));

    expect(await screen.findByText('No orders missing tracking')).toBeInTheDocument();
    expect(screen.queryByText('#1108')).not.toBeInTheDocument();
  });

it('renders an honest empty state for empty workflow order queues', async () => {
    listOrdersMock.mockImplementation(async (options) =>
      options?.workflow === 'awaitingShipment' ? [] : [toSummary(orderDetail)],
    );
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage(['/orders?workflow=awaiting-shipment']);

    expect(await screen.findByText('No shipments currently awaiting action')).toBeInTheDocument();
    expect(screen.getByText('This workflow queue is clear for the current vendor scope. Switch to All orders to review the full list.')).toBeInTheDocument();
    expect(screen.getByLabelText('Orders workflow tabs')).toHaveTextContent('Ready to ship');
  });

it('renders an explicit waiting state while auth and vendor readiness are unavailable', () => {
    window.localStorage.clear();
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    getOrderMock.mockResolvedValue(orderDetail);

    const { container } = renderOrdersPage();

    expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search order, customer, tracking, carrier...')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Order' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(1);
    expect(screen.getAllByRole('heading', { name: 'Waiting for vendor context' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Order detail will hydrate after the list finishes loading.')).not.toBeInTheDocument();
    expect(container.querySelector('.op-skeleton-row')).toBeNull();
    expect(screen.queryByText(/Unauthorized/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Orders unavailable')).not.toBeInTheDocument();
    expect(listOrdersMock).not.toHaveBeenCalled();
    expect(getOrderMock).not.toHaveBeenCalled();
  });

it('asks for vendor selection when the authenticated user has no vendor context', () => {
    window.localStorage.clear();
    setToken('test-token');
    setCurrentUser({
      email: 'admin@demo.com',
      name: 'Demo Admin',
      role: 'admin',
      vendorAccess: [],
      vendorDetails: [],
      canSwitchVendors: false,
      defaultVendorId: '',
    });
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    getOrderMock.mockResolvedValue(orderDetail);

    const { container } = renderOrdersPage();

    expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Select vendor' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Waiting for vendor context' })).not.toBeInTheDocument();
    expect(container.querySelector('.op-skeleton-row')).toBeNull();
    expect(listOrdersMock).not.toHaveBeenCalled();
    expect(getOrderMock).not.toHaveBeenCalled();
  });

it('renders the orders retry state when the enabled orders query fails', async () => {
    listOrdersMock.mockRejectedValue(new Error('Orders request timed out.'));
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage();

    expect(await screen.findByText('Orders unavailable')).toBeInTheDocument();
    expect(screen.getByText('Orders request timed out.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Waiting for vendor context' })).not.toBeInTheDocument();
    expect(getOrderMock).not.toHaveBeenCalled();
  });

it('does not select the first order when a linked query target is unavailable', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    getOrderMock.mockResolvedValue(orderDetail);

    renderOrdersPage(['/orders?order=9999']);

    expect(await screen.findByText('Linked order unavailable')).toBeInTheDocument();
    expect(getOrderMock).not.toHaveBeenCalled();
  });

it('does not restore prior vendor orders after the next vendor fails and retries empty', async () => {
    setCurrentUser({
      email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
      vendorAccess: ['demo-vendor-a', 'demo-vendor-b'],
      vendorDetails: [
        { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
        { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
      ], canSwitchVendors: true, defaultVendorId: 'demo-vendor-a',
    });
    setCurrentVendorId('demo-vendor-a');
    let bCalls = 0;
    listOrdersMock.mockImplementation((options) => options?.vendorId === 'demo-vendor-b'
      ? ++bCalls === 1 ? Promise.reject(new Error('B orders unavailable.')) : Promise.resolve([])
      : Promise.resolve([toSummary(orderDetail)]));
    getOrderMock.mockResolvedValue(orderDetail);
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1002');
    await act(async () => setCurrentVendorId('demo-vendor-b'));
    expect(await screen.findByText('Orders unavailable')).toBeInTheDocument();
    expect(table.queryByText('#1002')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View details' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No orders in this view')).toBeInTheDocument();
    expect(table.queryByText('#1002')).not.toBeInTheDocument();
  });

  describe('I09 direct row shipment actions', () => {
    const availableEvidence = {
      allocationExecutionEvidence: 'absent' as const,
      currentVendorExecution: null,
      newOutboundEligibility: { assessment: 'available' as const, reasonCode: 'NO_TRACKING_EVIDENCE' as const,
        coverage: 'approved_frozen_kargonomi_no_execution' as const, evidence: 'complete' as const },
    };

    it('creates from an eligible row once with no panel', async () => {
      const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: availableEvidence });
      const pending = deferred<ShipmentExecution>();
      listOrdersMock.mockResolvedValue([toSummary(order)]);
      getOrderMock.mockResolvedValue(order);
      createShipmentExecutionMock.mockReturnValue(pending.promise);
      renderOrdersPage();
      const create = await screen.findByRole('button', { name: 'Create Label for #1002' });
      expect(screen.getByRole('link', { name: 'Open detail' })).toBeInTheDocument();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      await userEvent.dblClick(create);
      expect(createShipmentExecutionMock).toHaveBeenCalledExactlyOnceWith(order.id, { vendorId: 'demo-vendor-a' });
      await act(async () => pending.resolve({ ...shipmentExecution, labelUrl: null }));
      expect(await screen.findByText('Shipment was created. Label is still processing.')).toBeInTheDocument();
      expect(retryFailedShipmentExecutionMock).not.toHaveBeenCalled();
    });

    it('fetches Detail again and opens only the advertised execution', async () => {
      const order = buildAwaitingRejectableOrder({ shipmentExecution,
        shipmentActionEvidence: { allocationExecutionEvidence: 'present',
          currentVendorExecution: { id: shipmentExecution.id, provider: shipmentExecution.provider,
            shipmentStatus: shipmentExecution.shipmentStatus, hasLabel: true },
          newOutboundEligibility: { assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY',
            coverage: 'outside_approved_policy', evidence: 'complete' } } });
      const openMock = vi.spyOn(globalThis, 'open').mockImplementation(() => null);
      listOrdersMock.mockResolvedValue([toSummary(order)]);
      getOrderMock.mockResolvedValue(order);
      renderOrdersPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Open Label for #1002' }));
      await waitFor(() => expect(getOrderMock).toHaveBeenCalledTimes(1));
      expect(openMock).toHaveBeenCalledWith(shipmentExecution.labelUrl, '_blank', 'noopener,noreferrer');
      expect(createShipmentExecutionMock).not.toHaveBeenCalled();
      openMock.mockRestore();
    });

    it('does not open a changed execution', async () => {
      const order = buildAwaitingRejectableOrder({ shipmentExecution,
        shipmentActionEvidence: { allocationExecutionEvidence: 'present',
          currentVendorExecution: { id: shipmentExecution.id, provider: shipmentExecution.provider,
            shipmentStatus: shipmentExecution.shipmentStatus, hasLabel: true },
          newOutboundEligibility: { assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY',
            coverage: 'outside_approved_policy', evidence: 'complete' } } });
      const openMock = vi.spyOn(globalThis, 'open').mockImplementation(() => null);
      listOrdersMock.mockResolvedValue([toSummary(order)]);
      getOrderMock.mockResolvedValueOnce({ ...order,
        shipmentExecution: { ...shipmentExecution, id: 'changed-execution' } });
      renderOrdersPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Open Label for #1002' }));
      expect(await screen.findByText('Label evidence changed or is no longer available. Review order details.')).toBeInTheDocument();
      expect(openMock).not.toHaveBeenCalled();
      expect(createShipmentExecutionMock).not.toHaveBeenCalled();
      openMock.mockRestore();
    });

    it('keeps older-backend evidence at Open detail only', async () => {
      const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI' });
      listOrdersMock.mockResolvedValue([toSummary(order)]);
      getOrderMock.mockResolvedValue(order);
      renderOrdersPage();
      expect(await screen.findByRole('link', { name: 'Open detail' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Create Label for/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Open Label for/ })).not.toBeInTheDocument();
    });

    it('offers Complete Details only after a recognized error and never navigates automatically', async () => {
      const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: availableEvidence });
      listOrdersMock.mockResolvedValue([toSummary(order)]);
      getOrderMock.mockResolvedValue(order);
      createShipmentExecutionMock.mockRejectedValueOnce(new Error('Missing required shipment customer fields: customer.phone'));
      renderOrdersPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Create Label for #1002' }));
      const complete = await screen.findByRole('link', { name: 'Complete Details' });
      expect(complete).toHaveAttribute('href', `/orders/${order.id}`);
      expect(screen.getByRole('link', { name: 'Open detail' })).toBeInTheDocument();
      expect(createShipmentExecutionMock).toHaveBeenCalledTimes(1);
    });

    it('does not open a completed label after a filter removes and restores its row', async () => {
      const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: availableEvidence });
      const pending = deferred<ShipmentExecution>();
      const openMock = vi.spyOn(globalThis, 'open').mockImplementation(() => null);
      listOrdersMock.mockImplementation((options) => Promise.resolve(options?.search ? [] : [toSummary(order)]));
      getOrderMock.mockResolvedValue(order);
      createShipmentExecutionMock.mockReturnValue(pending.promise);
      renderOrdersPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Create Label for #1002' }));
      await userEvent.type(screen.getByPlaceholderText('Search order, customer, tracking, carrier...'), 'no-match');
      await screen.findByText('No orders in this view');
      await userEvent.clear(screen.getByPlaceholderText('Search order, customer, tracking, carrier...'));
      await screen.findByRole('button', { name: 'Create Label for #1002' });
      await act(async () => pending.resolve({ ...shipmentExecution, labelUrl: 'https://labels.example/old.pdf' }));
      expect(openMock).not.toHaveBeenCalled();
      expect(screen.queryByText('Shipment label created and opened.')).not.toBeInTheDocument();
      openMock.mockRestore();
    });

    it('does not reopen an interrupted label after Vendor A → B → A', async () => {
      setCurrentUser({ email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
        vendorAccess: ['demo-vendor-a', 'demo-vendor-b'], vendorDetails: [
          { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
          { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
        ], canSwitchVendors: true, defaultVendorId: 'demo-vendor-a' });
      setCurrentVendorId('demo-vendor-a');
      const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: availableEvidence });
      const pending = deferred<ShipmentExecution>();
      const openMock = vi.spyOn(globalThis, 'open').mockImplementation(() => null);
      listOrdersMock.mockImplementation(async (options) => options?.vendorId === 'demo-vendor-a' ? [toSummary(order)] : []);
      createShipmentExecutionMock.mockReturnValue(pending.promise);
      renderOrdersPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Create Label for #1002' }));
      await act(async () => setCurrentVendorId('demo-vendor-b'));
      await act(async () => setCurrentVendorId('demo-vendor-a'));
      await screen.findByRole('button', { name: 'Create Label for #1002' });
      await act(async () => pending.resolve({ ...shipmentExecution, labelUrl: 'https://labels.example/stale.pdf' }));
      expect(openMock).not.toHaveBeenCalled();
      expect(screen.queryByText('Shipment label created and opened.')).not.toBeInTheDocument();
      expect(createShipmentExecutionMock).toHaveBeenCalledTimes(1);
      openMock.mockRestore();
    });
  });

  it.each([
    ['orderId', 'ORD-A-1002'],
    ['shopifyOrderId', 'gid://shopify/Order/1002'],
    ['sourceShopifyOrderId', 'gid://shopify/Order/1002'],
    ['shopifyOrderNumber', '#1002'],
    ['sourceShopifyOrderNumber', '#1002'],
    ['orderNumber', '#1002'],
    ['id', 'ORD-A-1002'],
    ['order', '#1002'],
  ])('opens a linked %s target at the authorized allocation Detail route', async (alias, target) => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage([`/orders?${alias}=${encodeURIComponent(target)}`]);
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/ORD-A-1002');
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a', search: target, workflow: 'all' }));
    expect(getOrderMock).not.toHaveBeenCalled();
  });

  it('resolves a legacy target outside the first search page without fetching Detail per row', async () => {
    const filler = Array.from({ length: 100 }, (_, index) => buildSummary({ id: `other-${index}`, sourceShopifyOrderId: `gid://shopify/Order/210${index}`, sourceShopifyOrderNumber: `#210${index}` }));
    const target = buildSummary({ id: 'target-allocation', sourceShopifyOrderNumber: '#1002' });
    listOrdersMock.mockImplementation(async (options) => options?.offset ? [target] : filler);
    renderOrdersPage(['/orders?orderNumber=1002']);
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/target-allocation');
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ offset: 100, search: '1002' }));
    expect(getOrderMock).not.toHaveBeenCalled();
  });

  it('does not navigate to one arbitrary allocation when a legacy identifier is ambiguous', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail), buildSummary({ id: 'other-allocation' })]);
    renderOrdersPage(['/orders?shopifyOrderId=gid%3A%2F%2Fshopify%2FOrder%2F1002']);
    expect(await screen.findByText('Linked order unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-route')).not.toBeInTheDocument();
  });

  it('resolves two consistent legacy identifiers and repeated aliases to one allocation', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage(['/orders?order=1002&shopifyOrderId=gid%3A%2F%2Fshopify%2FOrder%2F1002&orderNumber=1002']);
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/ORD-A-1002');
  });

  it('does not choose between legacy identifiers that match different allocations', async () => {
    const other = buildSummary({ id: 'ORD-A-OTHER', sourceShopifyOrderId: 'gid://shopify/Order/9999',
      sourceShopifyOrderNumber: '#9999' });
    listOrdersMock.mockImplementation(async (options) => options?.search === '1002'
      ? [toSummary(orderDetail)] : [other]);
    renderOrdersPage(['/orders?order=1002&shopifyOrderId=gid%3A%2F%2Fshopify%2FOrder%2F9999']);
    expect(await screen.findByText('Linked order unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-route')).not.toBeInTheDocument();
  });

  it('retains the existing Finance order-number fallback when its Shopify identifier is unavailable', async () => {
    listOrdersMock.mockImplementation(async (options) => options?.search === '1030'
      ? [buildSummary({ id: 'finance-target', sourceShopifyOrderNumber: '#1030' })] : []);
    renderOrdersPage(['/orders?order=1030&shopifyOrderId=gid%3A%2F%2Fshopify%2FOrder%2F999999999']);
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/finance-target');
  });

  it('detects an ambiguous Shopify identifier on a later search page', async () => {
    const earlier = toSummary(orderDetail);
    const later = buildSummary({ id: 'second-allocation', sourceShopifyOrderId: earlier.sourceShopifyOrderId,
      sourceShopifyOrderNumber: earlier.sourceShopifyOrderNumber });
    const firstPage = [earlier, ...Array.from({ length: 99 }, (_, index) => buildSummary({
      id: `other-${index}`, sourceShopifyOrderId: `gid://shopify/Order/other-${index}`,
      sourceShopifyOrderNumber: `#other-${index}`,
    }))];
    listOrdersMock.mockImplementation(async (options) => options?.offset ? [later] : firstPage);
    renderOrdersPage(['/orders?shopifyOrderId=gid%3A%2F%2Fshopify%2FOrder%2F1002']);
    expect(await screen.findByText('Linked order unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-route')).not.toBeInTheDocument();
  });

  it('shows a retryable linked-target request failure without showing an empty list', async () => {
    listOrdersMock.mockRejectedValueOnce(new Error('List unavailable')).mockResolvedValueOnce([toSummary(orderDetail)]);
    renderOrdersPage(['/orders?orderId=ORD-A-1002']);
    expect(await screen.findByText('The linked order could not be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/ORD-A-1002');
  });

  it('uses replace navigation for a legacy link so Browser Back returns to its source', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage(['/finance', '/orders?order=1002']);
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/ORD-A-1002');
    await userEvent.click(screen.getByRole('button', { name: 'Browser Back' }));
    expect(await screen.findByText('Finance source')).toBeInTheDocument();
    expect(screen.queryByText('Linked order unavailable')).not.toBeInTheDocument();
  });

  it('keeps ordinary rows inert and fetches no automatic selected Detail', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage();
    const row = await screen.findByRole('row', { name: /#1002/ });
    expect(row).not.toHaveAttribute('tabindex');
    await userEvent.click(within(row).getByText('#1002'));
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    expect(screen.queryByTestId('detail-route')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(getOrderMock).not.toHaveBeenCalled();
    await userEvent.click(within(row).getByRole('link', { name: 'Open detail' }));
    expect(await screen.findByTestId('detail-route')).toHaveTextContent('/orders/ORD-A-1002');
  });

  it.each(['support', 'finance'] as const)('keeps %s Orders read-only without direct shipment mutation', async (role) => {
    setCurrentUser({ email: `${role}@demo.com`, name: role, role,
      vendorAccess: ['demo-vendor-a'], vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' }],
      canSwitchVendors: false, defaultVendorId: 'demo-vendor-a' });
    const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: {
      allocationExecutionEvidence: 'absent', currentVendorExecution: null,
      newOutboundEligibility: { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE',
        coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' },
    } });
    listOrdersMock.mockResolvedValue([toSummary(order)]);
    renderOrdersPage();
    expect(await screen.findByRole('link', { name: 'Open detail' })).toHaveAttribute('href', `/orders/${order.id}`);
    expect(screen.queryByRole('button', { name: /Create Label|Open Label/ })).not.toBeInTheDocument();
    expect(createShipmentExecutionMock).not.toHaveBeenCalled();
  });

  it('keeps a restricted Vendor list readable while suppressing direct creation', async () => {
    setCurrentUser({ email: 'vendor@demo.com', name: 'Vendor', role: 'vendor',
      vendorAccess: ['demo-vendor-a'], vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A', status: 'inactive' }],
      canSwitchVendors: false, defaultVendorId: 'demo-vendor-a' });
    const order = buildAwaitingRejectableOrder({ outboundMethodSnapshot: 'KARGONOMI', shipmentActionEvidence: {
      allocationExecutionEvidence: 'absent', currentVendorExecution: null,
      newOutboundEligibility: { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE',
        coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' },
    } });
    listOrdersMock.mockResolvedValue([toSummary(order)]);
    renderOrdersPage();
    expect(await screen.findByRole('link', { name: 'Open detail' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create Label/ })).not.toBeInTheDocument();
    expect(createShipmentExecutionMock).not.toHaveBeenCalled();
  });

  it('restores the current page after explicit return', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => buildSummary({ id: `allocation-${index}`, sourceShopifyOrderNumber: `#${1000 + index}` }));
    listOrdersMock.mockImplementation(async (options) => rows.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100)));
    renderOrdersPage(['/orders']);
    await screen.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Orders pages')).getByRole('button', { name: 'Next' }));
    await screen.findByText('#1100');
    await userEvent.click(screen.getByRole('link', { name: 'Open detail' }));
    expect(await screen.findByTestId('detail-state')).toHaveTextContent('"page":1');
    await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
    expect(await screen.findByText('Page 2 · 1 order on this page')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Orders workflow tabs')).getByRole('button', { name: /All orders/i })).toHaveClass('is-active');
  });

  it('does not restore list context from another Vendor', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage([{ pathname: '/orders', state: { ordersListContext: {
      vendorId: 'demo-vendor-b', ownerId: 'other-session', workflow: 'blocked-allocation',
      search: 'secret', status: 'active', fulfillment: 'Pending', shipping: 'Delivered', quick: 'tracking_missing', page: 4,
    } } } as never]);
    expect(await screen.findByRole('link', { name: 'Open detail' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByText('Page 1 · 1 order on this page')).toBeInTheDocument();
  });

  it('does not restore an interrupted Vendor A list after A → B → A while Detail is mounted', async () => {
    setCurrentUser({ email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
      vendorAccess: ['demo-vendor-a', 'demo-vendor-b'], vendorDetails: [
        { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
        { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
      ], canSwitchVendors: true, defaultVendorId: 'demo-vendor-a' });
    setCurrentVendorId('demo-vendor-a');
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage();
    await screen.findByRole('link', { name: 'Open detail' });
    await userEvent.type(screen.getByRole('searchbox'), '1002');
    await userEvent.click(screen.getByRole('link', { name: 'Open detail' }));
    expect(await screen.findByTestId('detail-state')).toHaveTextContent('"search":"1002"');
    await act(async () => setCurrentVendorId('demo-vendor-b'));
    await act(async () => setCurrentVendorId('demo-vendor-a'));
    await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
    expect(await screen.findByRole('searchbox')).toHaveValue('');
  });

  it('does not restore a saved list context after a session change', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage();
    await screen.findByRole('link', { name: 'Open detail' });
    await userEvent.type(screen.getByRole('searchbox'), '1002');
    await userEvent.click(screen.getByRole('link', { name: 'Open detail' }));
    await act(async () => setToken('replacement-session-token'));
    await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
    expect(await screen.findByRole('searchbox')).toHaveValue('');
  });

  it('restores search and all supported filters after returning from Detail', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage();
    await screen.findByRole('link', { name: 'Open detail' });
    await userEvent.type(screen.getByRole('searchbox'), '1002');
    const [status, fulfillment, shipping] = screen.getAllByRole('combobox');
    fireEvent.change(status, { target: { value: 'active' } });
    fireEvent.change(fulfillment, { target: { value: 'Fulfilled' } });
    fireEvent.change(shipping, { target: { value: 'Delivered' } });
    await userEvent.click(within(screen.getByLabelText('Order quick filters')).getByRole('button', { name: /Tracking missing/ }));
    await userEvent.click(screen.getByRole('link', { name: 'Open detail' }));
    const state = screen.getByTestId('detail-state');
    expect(state).toHaveTextContent('"search":"1002"');
    expect(state).toHaveTextContent('"status":"active"');
    expect(state).toHaveTextContent('"fulfillment":"Fulfilled"');
    expect(state).toHaveTextContent('"shipping":"Delivered"');
    expect(state).toHaveTextContent('"quick":"tracking_missing"');
    await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
    expect(screen.getByRole('searchbox')).toHaveValue('1002');
    const restored = screen.getAllByRole('combobox');
    expect(restored[0]).toHaveValue('active');
    expect(restored[1]).toHaveValue('Fulfilled');
    expect(restored[2]).toHaveValue('Delivered');
    expect(within(screen.getByLabelText('Order quick filters')).getByRole('button', { name: /Tracking missing/ })).toHaveClass('is-active');
  });

  it('restores list state with Browser Back and preserves forward navigation', async () => {
    listOrdersMock.mockResolvedValue([toSummary(orderDetail)]);
    renderOrdersPage();
    await screen.findByRole('link', { name: 'Open detail' });
    await userEvent.type(screen.getByRole('searchbox'), '1002');
    await userEvent.click(screen.getByRole('link', { name: 'Open detail' }));
    await userEvent.click(screen.getByRole('button', { name: 'Browser Back' }));
    expect(screen.getByRole('searchbox')).toHaveValue('1002');
    expect(await screen.findByRole('link', { name: 'Open detail' })).toBeInTheDocument();
  });

  it('ignores a delayed linked-target response after Vendor A → B → A switching', async () => {
    setCurrentUser({ email: 'admin@demo.com', name: 'Demo Admin', role: 'admin',
      vendorAccess: ['demo-vendor-a', 'demo-vendor-b'], vendorDetails: [
        { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
        { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
      ], canSwitchVendors: true, defaultVendorId: 'demo-vendor-a' });
    setCurrentVendorId('demo-vendor-a');
    const stale = deferred<OrderSummary[]>();
    let aCalls = 0;
    listOrdersMock.mockImplementation((options) => options?.vendorId === 'demo-vendor-a'
      ? ++aCalls === 1 ? stale.promise : Promise.resolve([])
      : Promise.resolve([]));
    renderOrdersPage(['/orders?orderId=ORD-A-1002']);
    await waitFor(() => expect(aCalls).toBe(1));
    await act(async () => setCurrentVendorId('demo-vendor-b'));
    await act(async () => setCurrentVendorId('demo-vendor-a'));
    await act(async () => stale.resolve([toSummary(orderDetail)]));
    expect(await screen.findByText('Linked order unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-route')).not.toBeInTheDocument();
  });


it.each([
    { name: 'blocked workflow', expected: { blocked: true }, activate: async () =>
      userEvent.click(within(screen.getByLabelText('Orders workflow tabs')).getByRole('button', { name: /Blocked/i })) },
    { name: 'allocation status', expected: { allocationStatus: 'vendor_blocked' }, activate: async () =>
      userEvent.selectOptions(screen.getAllByRole('combobox')[0], 'vendor_blocked') },
    { name: 'fulfillment status', expected: { fulfillmentStatus: 'Pending' }, activate: async () =>
      userEvent.selectOptions(screen.getAllByRole('combobox')[1], 'Pending') },
    { name: 'shipping status', expected: { shippingStatus: 'In Transit' }, activate: async () =>
      userEvent.selectOptions(screen.getAllByRole('combobox')[2], 'In Transit') },
    { name: 'tracking missing quick filter', expected: { trackingMissing: true }, activate: async () =>
      userEvent.click(within(screen.getByLabelText('Order quick filters')).getByRole('button', { name: /Tracking missing/i })) },
  ])('requests $name before pagination and renders a match after row 300', async ({ expected, activate }) => {
    const rows = Array.from({ length: 350 }, (_, index) => buildSummary({
      id: `allocation-${index + 1000}`, sourceShopifyOrderNumber: `#${index + 1000}`,
    }));
    const late = rows[340];
    listOrdersMock.mockImplementation(async (options) => {
      const hasFilter = Object.entries(expected).every(([key, value]) =>
        (options as Record<string, unknown> | undefined)?.[key] === value);
      const result = hasFilter ? [late] : rows;
      return result.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100));
    });
    getOrderMock.mockResolvedValue(orderDetail);
    const { container } = renderOrdersPage();
    const table = within(container.querySelector('.orders-op-table') as HTMLElement);
    await table.findByText('#1000');
    await activate();
    expect(await table.findByText('#1340')).toBeInTheDocument();
    expect(table.queryByText('#1000')).not.toBeInTheDocument();
    expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'demo-vendor-a', limit: 101, offset: 0, ...expected,
    }));
  });

it.each([
    ['awaiting-shipment', 'awaitingShipment', 'No shipments currently awaiting action'],
    ['stale-fulfillment', 'shipmentReview', 'No stale fulfillment work in this queue'],
    ['tracking-missing', 'trackingMissing', 'No orders missing tracking'],
  ] as const)(
    'requests the authoritative %s workflow instead of loading All',
    async (routeWorkflow, apiWorkflow, emptyTitle) => {
      listOrdersMock.mockResolvedValue([]);

      renderOrdersPage([`/orders?workflow=${routeWorkflow}`]);

      expect(await screen.findByText(emptyTitle)).toBeInTheDocument();
      expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({
        vendorId: 'demo-vendor-a',
        workflow: apiWorkflow,
        limit: 101,
        offset: 0,
      }));
      expect(listOrdersMock).not.toHaveBeenCalledWith(expect.objectContaining({ workflow: 'all' }));
    },
  );

  it.each([
    ['awaiting-shipment', 'awaitingShipment', 'No shipments currently awaiting action'],
    ['stale-fulfillment', 'shipmentReview', 'No stale fulfillment work in this queue'],
    ['tracking-missing', 'trackingMissing', 'No orders missing tracking'],
  ] as const)(
    'defensively excludes terminal allocations returned for the %s workflow',
    async (routeWorkflow, apiWorkflow, emptyTitle) => {
      const terminalOrder = buildAwaitingRejectableOrder({
        id: 'allocation-1128',
        sourceShopifyOrderId: 'gid://shopify/Order/8151983227217',
        sourceShopifyOrderNumber: '#1128',
        operationalActionability: {
          actionable: false,
          reason: 'ALLOCATION_REFUND_TERMINAL',
        },
        fulfillmentActionAvailable: false,
      });
      listOrdersMock.mockResolvedValue([toSummary(terminalOrder)]);

      renderOrdersPage([`/orders?workflow=${routeWorkflow}`]);

      expect(await screen.findByText(emptyTitle)).toBeInTheDocument();
      expect(screen.queryByText('#1128')).not.toBeInTheDocument();
      expect(listOrdersMock).toHaveBeenCalledWith(expect.objectContaining({ workflow: apiWorkflow }));
    },
  );

  });
