import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReturnsPage } from './ReturnsPage';
import type { ReturnDetail, ReturnSummary } from '../features/returns/api';
import type { ReturnsListFilters } from '../features/returns/api';
import { matchesReturnListFilters } from '../lib/returnsListFilters';
import { clearToken, setCurrentUser, setCurrentVendorId, setToken } from '../lib/auth';

const listReturnsMock = vi.fn<(options?: { vendorId?: string | null; limit?: number; offset?: number; search?: string } & ReturnsListFilters) => Promise<ReturnSummary[]>>();
const listReturnStatusOptionsMock = vi.fn<(options?: { vendorId?: string | null }) => Promise<string[]>>();
const getReturnMock = vi.fn<(returnId: string, options?: { vendorId?: string | null }) => Promise<ReturnDetail>>();

vi.mock('../features/returns/api', async () => {
  const actual = await vi.importActual<typeof import('../features/returns/api')>('../features/returns/api');
  return {
    ...actual,
    listReturns: async (options?: { vendorId?: string | null; limit?: number; offset?: number; search?: string } & ReturnsListFilters) =>
      (await listReturnsMock(options)).filter((row) => matchesReturnListFilters(row, options ?? {})),
    listReturnStatusOptions: (options?: { vendorId?: string | null }) => listReturnStatusOptionsMock(options),
    getReturn: (returnId: string, options?: { vendorId?: string | null }) => getReturnMock(returnId, options),
  };
});

const pendingReturn: ReturnDetail = {
  id: 'RET-A-REQUEST-1001',
  originalVendorId: 'demo-vendor-a',
  assignedVendorId: 'demo-vendor-a',
  vendorId: 'demo-vendor-a',
  sourceShopifyOrderId: 'gid://shopify/Order/1001',
  sourceShopifyOrderNumber: 1001,
  sourceShopifyRefundId: '',
  sourceShopifyReturnId: 'gid://shopify/Return/9001',
  sourceType: 'shopify_return_request',
  status: 'Requested',
  relatedOrderId: 'ORD-A-1001',
  date: '2026-05-10T08:20:00Z',
  updatedAt: '2026-05-10T08:32:00Z',
  customer: 'Acme Supply Co.',
  reason: 'Customer requested a return.',
  returnCarrierName: null,
  returnTrackingNumber: null,
  returnTrackingUrl: null,
  vendorReceivedAt: null,
  vendorReviewedAt: null,
  vendorDecision: null,
  amount: '$0.00',
  refundedSkus: ['SKU-A-1'],
  resolution: 'Pending merchant review.',
  refundMethod: 'Pending return request',
  processedBy: 'Shopify return lifecycle webhook ingestion via backend',
  refundedItems: [
    {
      id: 'line-a-1',
      originalVendorId: 'demo-vendor-a',
      assignedVendorId: 'demo-vendor-a',
      vendorId: 'demo-vendor-a',
      sku: 'SKU-A-1',
      variantTitle: 'Medium',
      name: 'Wireless label printer',
      imageUrl: 'https://cdn.example.com/wireless-label-printer.png',
      quantity: 1,
      condition: 'Opened',
      refundAmount: '$0.00',
    },
  ],
  items: [],
  timeline: [
    { label: 'Return requested', at: '2026-05-10T08:20:00Z' },
    { label: 'Awaiting review', at: '2026-05-10T08:32:00Z' },
  ],
};

const processedRefund: ReturnDetail = {
  id: 'RET-A-REFUND-1002',
  originalVendorId: 'demo-vendor-a',
  assignedVendorId: 'demo-vendor-a',
  vendorId: 'demo-vendor-a',
  sourceShopifyOrderId: 'gid://shopify/Order/1002',
  sourceShopifyOrderNumber: 1002,
  sourceShopifyRefundId: 'gid://shopify/Refund/5002',
  sourceShopifyReturnId: null,
  sourceType: 'shopify_refund',
  status: 'Processed',
  relatedOrderId: 'ORD-A-1002',
  date: '2026-05-09T15:10:00Z',
  updatedAt: '2026-05-09T16:18:00Z',
  customer: 'Northwind Retail',
  reason: 'Refund processed from Shopify.',
  returnCarrierName: null,
  returnTrackingNumber: null,
  returnTrackingUrl: null,
  amount: '$650.00',
  refundedSkus: ['SKU-A-2', 'SKU-A-3'],
  resolution: 'Refund processed.',
  refundMethod: 'Original payment method',
  processedBy: 'Shopify webhook ingestion via backend',
  refundedItems: [
    {
      id: 'line-a-2',
      originalVendorId: 'demo-vendor-a',
      assignedVendorId: 'demo-vendor-a',
      vendorId: 'demo-vendor-a',
      sku: 'SKU-A-2',
      variantTitle: 'Standard',
      name: 'Barcode gateway license',
      quantity: 1,
      condition: 'Damaged',
      refundAmount: '$650.00',
    },
  ],
  items: [],
  timeline: [
    { label: 'Refund received', at: '2026-05-09T15:10:00Z' },
    { label: 'Refund completed', at: '2026-05-09T16:18:00Z' },
  ],
};

const awaitingReviewReturn: ReturnDetail = {
  ...pendingReturn,
  id: 'RET-A-AWAITING-1071',
  sourceShopifyOrderNumber: 1071,
  status: 'Awaiting Review',
  vendorReceivedAt: '2026-05-11T10:00:00Z',
  vendorReviewedAt: null,
  vendorDecision: null,
  timeline: [
    { label: 'Return requested', at: '2026-05-10T08:20:00Z' },
    { label: 'Received by vendor', at: '2026-05-11T10:00:00Z' },
    { label: 'Awaiting review', at: '2026-05-10T08:32:00Z' },
  ],
};

const receivedNeedsActionReturn: ReturnDetail = {
  ...pendingReturn,
  id: 'RET-A-RECEIVED-1072',
  sourceShopifyOrderNumber: 1072,
  vendorReceivedAt: '2026-05-11T10:00:00Z',
  vendorReviewedAt: null,
  vendorDecision: null,
  timeline: [
    { label: 'Return requested', at: '2026-05-10T08:20:00Z' },
    { label: 'Received by vendor', at: '2026-05-11T10:00:00Z' },
  ],
};

const approvedRefundPendingReturn: ReturnDetail = {
  ...pendingReturn,
  id: 'RET-A-APPROVED-1099',
  sourceShopifyOrderNumber: 1099,
  status: 'Approved',
  sourceShopifyRefundId: '',
  vendorReceivedAt: '2026-06-21T10:00:00Z',
  vendorReviewedAt: '2026-06-21T10:05:00Z',
  vendorDecision: 'approved',
  timeline: [
    { label: 'Return requested', at: '2026-06-20T10:00:00Z' },
    { label: 'Received by vendor', at: '2026-06-21T10:00:00Z' },
    { label: 'Approved by vendor', at: '2026-06-21T10:05:00Z' },
  ],
};

const closedRefundedReturnRequest: ReturnDetail = {
  ...pendingReturn,
  id: 'RET-A-CLOSED-1098',
  sourceShopifyOrderNumber: 1098,
  sourceShopifyRefundId: 'gid://shopify/Refund/1098',
  status: 'Closed',
  amount: '$4099.00',
  reason: 'Return closed after refund.',
  resolution: 'Refund processed.',
  vendorReceivedAt: '2026-06-20T10:00:00Z',
  vendorReviewedAt: '2026-06-20T10:05:00Z',
  vendorDecision: 'approved',
  timeline: [
    { label: 'Return requested', at: '2026-06-19T10:00:00Z' },
    { label: 'Refund processed', at: '2026-06-20T10:10:00Z' },
  ],
};

const refundedUnreviewedReturnRequest: ReturnDetail = {
  ...closedRefundedReturnRequest,
  id: 'RET-A-REFUNDED-1096',
  sourceShopifyOrderNumber: 1096,
  status: 'Refunded',
  returnLifecycleStatus: 'Refunded',
  vendorReceivedAt: null,
  vendorReviewedAt: null,
  vendorDecision: null,
};

const otherVendorReturn: ReturnDetail = {
  ...processedRefund,
  id: 'RET-B-REFUND-1002',
  assignedVendorId: 'demo-vendor-b',
  vendorId: 'demo-vendor-b',
  customer: 'Cobalt Logistics',
  refundedSkus: ['SKU-B-1'],
};

const nestedProductReturn = {
  ...pendingReturn,
  id: 'RET-A-REQUEST-1018',
  sourceShopifyOrderNumber: 1018,
  refundedItems: [
    {
      id: 'line-a-nested',
      originalVendorId: 'demo-vendor-a',
      assignedVendorId: 'demo-vendor-a',
      vendorId: 'demo-vendor-a',
      sku: 'SKU-NESTED',
      variantTitle: 'Return item',
      name: 'Return item',
      quantity: 1,
      condition: 'Opened',
      refundAmount: '$0.00',
      merchandise: {
        product: {
          title: 'Nested product trainer',
        },
        title: 'Nested variant name',
      },
    },
  ],
} as ReturnDetail;

function toSummary(detail: ReturnDetail): ReturnSummary {
  const { resolution: _resolution, refundMethod: _refundMethod, processedBy: _processedBy, items: _items, timeline: _timeline, ...summary } = detail;
  return summary;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderReturnsPage(initialEntries = ['/returns']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ReturnsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function ReturnsNavigationHarness({ target }: { target: string }) {
  const navigate = useNavigate();

  return (
    <>
      <button type="button" onClick={() => navigate(target)}>
        Navigate to linked return
      </button>
      <ReturnsPage />
    </>
  );
}

function renderReturnsNavigationHarness(target: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/returns']}>
        <ReturnsNavigationHarness target={target} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ReturnsPage control center', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    setToken('test-token');
    setCurrentUser({
      email: 'admin@demo.com',
      name: 'Demo Admin',
      role: 'admin',
      vendorAccess: ['demo-vendor-a', 'demo-vendor-b'],
      vendorDetails: [
        { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
        { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
      ],
      canSwitchVendors: true,
      defaultVendorId: 'demo-vendor-a',
    });
    listReturnsMock.mockReset();
    listReturnStatusOptionsMock.mockReset();
    listReturnStatusOptionsMock.mockResolvedValue(['Approved', 'Cancelled', 'Closed', 'Declined', 'In Review', 'Pending', 'Processed', 'Requested']);
    getReturnMock.mockReset();
  });

  it('navigates 150 Returns in bounded pages and searches beyond page one', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => toSummary({
      ...pendingReturn, id: `return-${index + 1001}`,
      sourceShopifyOrderNumber: index + 1001,
      sourceShopifyReturnId: `return-source-${index + 1001}`,
    }));
    listReturnsMock.mockImplementation(async (options) => rows
      .filter((row) => !options?.search || [row.id, String(row.sourceShopifyOrderNumber), row.sourceShopifyReturnId]
        .some((value) => value?.includes(options.search!)))
      .slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100)));
    getReturnMock.mockImplementation(async (id) => ({ ...pendingReturn, ...rows.find((row) => row.id === id), id }));

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1001');
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 100 returns on this page')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /^All/ }))
      .toHaveTextContent('100 on page');
    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1150');
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 · 50 returns on this page')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /^All/ }))
      .toHaveTextContent('50 on page');
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a', limit: 101, offset: 100 }));

    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Previous' }));
    await table.findByText('#1001');
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1150');
    fireEvent.change(screen.getByPlaceholderText('Search returns by order, return #, customer or SKU...'), { target: { value: '1025' } });
    await table.findByText('#1025');
    expect(screen.getByText('Page 1 · 1 return on this page')).toBeInTheDocument();
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ search: '1025', offset: 0 }));
  });

  it('requests full-history status, source and workflow filters before paging and resets the page', async () => {
    const rows = Array.from({ length: 360 }, (_, index) => toSummary({
      ...pendingReturn, id: `return-${index + 1000}`, sourceShopifyOrderNumber: index + 1000,
      status: index === 330 ? 'Late Status' : index === 350 ? 'Approved' : 'Requested',
    }));
    listReturnStatusOptionsMock.mockResolvedValue(['Approved', 'Late Status', 'Requested']);
    listReturnsMock.mockImplementation(async (options) => rows
      .filter((row) => !options?.search || row.id.includes(options.search))
      .filter((row) => matchesReturnListFilters(row, options ?? {}))
      .slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100)));
    getReturnMock.mockImplementation(async (id) => ({ ...pendingReturn, ...rows.find((row) => row.id === id), id }));

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1100');
    await userEvent.selectOptions(screen.getByRole('option', { name: 'Late Status' }).closest('select')!, 'Late Status');
    await table.findByText('#1330');
    expect(screen.getByText('Page 1 · 1 return on this page')).toBeInTheDocument();
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'Late Status', offset: 0 }));

    await userEvent.selectOptions(screen.getByRole('option', { name: 'All statuses' }).closest('select')!, 'all');
    await userEvent.click(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /^Approved/ }));
    await table.findByText('#1350');
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ workflow: 'approved', offset: 0 }));
    await userEvent.selectOptions(screen.getByRole('option', { name: 'Pending returns' }).closest('select')!, 'pending');
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ source: 'pending', workflow: undefined, offset: 0 }));
  });

  it('shows a retry when Vendor-scoped status choices fail to load', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    listReturnStatusOptionsMock.mockRejectedValueOnce(new Error('Statuses unavailable.'))
      .mockResolvedValue(['Requested', 'Late Status']);
    getReturnMock.mockResolvedValue(pendingReturn);
    renderReturnsPage();
    expect(await screen.findByText('Return statuses unavailable')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'All statuses' }).closest('select')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('option', { name: 'Late Status' })).toBeInTheDocument();
  });

  it('finds an authorized linked Return beyond the first page and fails closed for an unknown link', async () => {
    const target = toSummary({ ...pendingReturn, id: 'return-1150', sourceShopifyOrderNumber: 1150,
      sourceShopifyReturnId: 'source-return-1150' });
    listReturnsMock.mockImplementation(async (options) => options?.search === 'source-return-1150' ? [target] : []);
    getReturnMock.mockResolvedValue({ ...pendingReturn, ...target });
    renderReturnsPage(['/returns?shopifyReturnId=source-return-1150']);
    expect(await screen.findByRole('link', { name: 'Review return' })).toHaveAttribute('href', '/returns/return-1150');
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ search: 'source-return-1150', offset: 0 }));
  });

  it('does not display an older search response after a newer search resolves', async () => {
    const older = deferred<ReturnSummary[]>();
    const newer = deferred<ReturnSummary[]>();
    listReturnsMock.mockImplementation((options) => {
      if (options?.search === 'older') return older.promise;
      if (options?.search === 'newer') return newer.promise;
      return Promise.resolve([toSummary(pendingReturn)]);
    });
    getReturnMock.mockResolvedValue(pendingReturn);
    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1001');
    const input = screen.getByPlaceholderText('Search returns by order, return #, customer or SKU...');
    fireEvent.change(input, { target: { value: 'older' } });
    await waitFor(() => expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ search: 'older' })));
    fireEvent.change(input, { target: { value: 'newer' } });
    await waitFor(() => expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ search: 'newer' })));
    await act(async () => newer.resolve([toSummary({ ...pendingReturn, id: 'newer', sourceShopifyOrderNumber: 1200 })]));
    await table.findByText('#1200');
    await act(async () => older.resolve([toSummary({ ...pendingReturn, id: 'older', sourceShopifyOrderNumber: 1150 })]));
    expect(table.queryByText('#1150')).not.toBeInTheDocument();
    expect(table.getByText('#1200')).toBeInTheDocument();
  });

  it('resets Returns pagination and keeps A → B → A rows isolated', async () => {
    const aRows = Array.from({ length: 101 }, (_, index) => toSummary({
      ...pendingReturn, id: `return-a-${index + 1000}`, sourceShopifyOrderNumber: index + 1000,
    }));
    const bReturn = toSummary({ ...pendingReturn, id: 'return-b-2001', sourceShopifyOrderNumber: 2001,
      vendorId: 'demo-vendor-b', assignedVendorId: 'demo-vendor-b' });
    listReturnsMock.mockImplementation(async (options) => {
      const rows = options?.vendorId === 'demo-vendor-b' ? [bReturn] : aRows;
      return rows.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100));
    });
    getReturnMock.mockImplementation(async (id) => ({ ...pendingReturn,
      ...(id === bReturn.id ? bReturn : aRows.find((row) => row.id === id)), id }));
    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Next' }));
    await table.findByText('#1100');
    await userEvent.selectOptions(screen.getByRole('option', { name: 'Demo Vendor A' }).closest('select')!, 'demo-vendor-a');
    await act(async () => setCurrentVendorId('demo-vendor-b'));
    await table.findByText('#2001');
    expect(screen.getByRole('option', { name: 'All vendors on this page' }).closest('select')).toHaveValue('all');
    expect(table.queryByText('#1100')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 · 1 return on this page')).toBeInTheDocument();
    await act(async () => setCurrentVendorId('demo-vendor-a'));
    await table.findByText('#1000');
    expect(table.queryByText('#2001')).not.toBeInTheDocument();
    expect(table.queryByText('#1100')).not.toBeInTheDocument();
  });

  it('retries a failed second page without showing first-page Returns', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => toSummary({
      ...pendingReturn, id: `return-${index + 1000}`, sourceShopifyOrderNumber: index + 1000,
    }));
    let pageTwoAttempts = 0;
    listReturnsMock.mockImplementation(async (options) => {
      if (options?.offset === 100 && pageTwoAttempts++ === 0) throw new Error('Return page failed.');
      return rows.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100));
    });
    getReturnMock.mockResolvedValue(pendingReturn);
    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1000');
    await userEvent.click(within(screen.getByLabelText('Returns pages')).getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Return page failed.')).toBeInTheDocument();
    expect(table.queryByText('#1000')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await table.findByText('#1100');
    expect(screen.getByText('Page 2 · 1 return on this page')).toBeInTheDocument();
  });

  it('distinguishes an empty Vendor-wide search from a page-only workflow filter', async () => {
    listReturnsMock.mockImplementation(async (options) => options?.search ? [] : [toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);
    renderReturnsPage();
    expect(await screen.findByText('#1001')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search returns by order, return #, customer or SKU...'),
      { target: { value: 'no-match' } });
    expect(await screen.findByText('No returns match this search for the selected Vendor.')).toBeInTheDocument();
    expect(screen.getByText('Page 1 · 0 returns on this page')).toBeInTheDocument();
  });

  it('renders filters and table frame before return data hydrates', async () => {
    const returnsResult = deferred<ReturnSummary[]>();
    listReturnsMock.mockReturnValue(returnsResult.promise);

    const { container } = renderReturnsPage();

    expect(screen.getByRole('heading', { name: /return requests/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search returns by order, return #, customer or SKU...')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Order' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Returned items' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Return status' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'SKU' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(1);
    expect(container.querySelector('.op-skeleton-row')).not.toBeNull();
    expect(screen.queryByText('Returns unavailable')).not.toBeInTheDocument();

    await act(async () => {
      returnsResult.resolve([]);
      await returnsResult.promise;
    });
  });

  it('removes vendor header clutter while preserving workflow counts and vendor-scoped loading', async () => {
    setCurrentUser({
      email: 'vendor-a@demo.com',
      name: 'Vendor A User',
      role: 'vendor',
      vendorAccess: ['demo-vendor-a'],
      vendorDetails: [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' }],
      canSwitchVendors: false,
      defaultVendorId: 'demo-vendor-a',
    });
    listReturnsMock.mockResolvedValue([toSummary(receivedNeedsActionReturn)]);
    getReturnMock.mockResolvedValue(receivedNeedsActionReturn);

    renderReturnsPage();

    expect(await screen.findByRole('heading', { name: 'Return requests' })).toBeInTheDocument();
    expect(screen.getByText('Returns')).toBeInTheDocument();
    expect(screen.queryByText('Phase 16A foundation')).not.toBeInTheDocument();
    expect(screen.queryByText('Real API')).not.toBeInTheDocument();
    expect(screen.queryByText('Mock mode')).not.toBeInTheDocument();
    expect(screen.queryByText('1 attention')).not.toBeInTheDocument();
    expect(screen.queryByText('Vendor Demo Vendor A')).not.toBeInTheDocument();

    expect((await screen.findAllByText('#1072')).length).toBeGreaterThan(0);
    const vendorTable = within(document.querySelector('.returns-op-table') as HTMLElement);
    const vendorRow = vendorTable.getByText('#1072').closest('.op-table-row');
    expect(vendorRow).not.toBeNull();
    expect(within(vendorRow as HTMLElement).queryByText('Demo Vendor A')).not.toBeInTheDocument();
    expect(within(vendorRow as HTMLElement).getByText('1 item returned')).toBeInTheDocument();
    expect(within(vendorRow as HTMLElement).queryByText('↩')).not.toBeInTheDocument();
    const workflowTabs = screen.getByLabelText('Returns workflow tabs');
    expect(within(workflowTabs).getByRole('button', { name: /^All/i })).toHaveTextContent('1');
    expect(within(workflowTabs).getByRole('button', { name: /Requested/i })).toHaveTextContent('0');
    expect(within(workflowTabs).getByRole('button', { name: /Needs Action/i })).toHaveTextContent('1');
    expect(within(workflowTabs).getByRole('button', { name: /Approved/i })).toHaveTextContent('0');
    expect(within(workflowTabs).getByRole('button', { name: /Refunded/i })).toHaveTextContent('0');
    expect(within(workflowTabs).getByRole('button', { name: /Closed/i })).toHaveTextContent('0');
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a' }));
    expect(getReturnMock).toHaveBeenCalledWith(receivedNeedsActionReturn.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('keeps selected vendor context for the admin returns workspace', async () => {
    listReturnsMock.mockResolvedValue([]);

    renderReturnsPage();

    expect(await screen.findByText('Vendor Demo Vendor A')).toBeInTheDocument();
    expect(screen.queryByText('Phase 16A foundation')).not.toBeInTheDocument();
    expect(screen.queryByText('Real API')).not.toBeInTheDocument();
    expect(screen.queryByText('Mock mode')).not.toBeInTheDocument();
    expect(screen.queryByText('0 attention')).not.toBeInTheDocument();
  });

  it('renders missing vendor context as a terminal state instead of skeleton rows', async () => {
    setCurrentUser({
      email: 'admin@demo.com',
      name: 'Demo Admin',
      role: 'admin',
      vendorAccess: [],
      vendorDetails: [],
      canSwitchVendors: true,
      defaultVendorId: '',
    });

    const { container } = renderReturnsPage();

    expect(await screen.findByText('Select vendor')).toBeInTheDocument();
    expect(screen.getByText('No vendor context available. Choose a vendor context before loading vendor-scoped returns.')).toBeInTheDocument();
    expect(container.querySelector('.op-skeleton-row')).toBeNull();
    expect(listReturnsMock).not.toHaveBeenCalled();
  });

  it('renders waiting vendor context as diagnostic UI instead of stale skeleton rows', async () => {
    clearToken();

    const { container } = renderReturnsPage();

    expect(await screen.findByText('Waiting for vendor context')).toBeInTheDocument();
    expect(screen.getByText('Returns will load after the authenticated vendor scope is ready.')).toBeInTheDocument();
    expect(container.querySelector('.op-skeleton-row')).toBeNull();
    expect(listReturnsMock).not.toHaveBeenCalled();
  });

  it('renders an error state for failed enabled return queries', async () => {
    listReturnsMock.mockRejectedValue(new Error('Returns API unavailable.'));

    renderReturnsPage();

    expect(await screen.findByText('Returns unavailable')).toBeInTheDocument();
    expect(screen.getByText('Returns API unavailable.')).toBeInTheDocument();
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('renders pending return requests separately from processed refunds', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsPage();

    expect(await screen.findByRole('heading', { name: /return requests/i })).toBeInTheDocument();
    expect(listReturnsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'demo-vendor-a' }));
    expect((await screen.findAllByText('Return requested')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Wireless label printer').length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: 'Wireless label printer product image' })).toHaveAttribute(
      'src',
      'https://cdn.example.com/wireless-label-printer.png',
    );
    expect(screen.getAllByText(/SKU-A-1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('1 item returned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refunded').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refund pending').length).toBeGreaterThan(0);
    expect(screen.queryByText('Included in payout calculations')).not.toBeInTheDocument();
    expect(screen.queryByText('Refund amount')).not.toBeInTheDocument();
    expect(screen.queryByText(/Return item1 item/)).not.toBeInTheDocument();
    expect(screen.queryByText('1 item')).not.toBeInTheDocument();

    const table = within(document.querySelector('.returns-op-table') as HTMLElement);
    const pendingRow = table.getByText('#1001').closest('.op-table-row');
    const refundedRow = table.getByText('#1002').closest('.op-table-row');
    expect(pendingRow).not.toBeNull();
    expect(refundedRow).not.toBeNull();
    expect(within(pendingRow as HTMLElement).getByText('Demo Vendor A')).toBeInTheDocument();
    expect(within(pendingRow as HTMLElement).getByText('Awaiting review')).toBeInTheDocument();
    expect(within(pendingRow as HTMLElement).queryByText('Refund pending')).not.toBeInTheDocument();
    expect(within(refundedRow as HTMLElement).getAllByText('Refunded')).toHaveLength(1);
  });

  it('renders compact requested timestamps from the existing return date with preserved fallbacks', async () => {
    const timestampedReturn: ReturnDetail = {
      ...pendingReturn,
      id: 'RET-A-TIMESTAMP-1120',
      sourceShopifyOrderNumber: 1120,
      date: '2026-09-03T21:55:00',
      updatedAt: '2027-01-04T01:02:00',
    };
    const invalidDateReturn: ReturnDetail = {
      ...pendingReturn,
      id: 'RET-A-INVALID-DATE-1121',
      sourceShopifyOrderNumber: 1121,
      date: 'invalid-date',
    };
    const missingDateReturn = {
      ...pendingReturn,
      id: 'RET-A-MISSING-DATE-1122',
      sourceShopifyOrderNumber: 1122,
      date: undefined,
    } as unknown as ReturnDetail;
    listReturnsMock.mockResolvedValue([
      toSummary(timestampedReturn),
      toSummary(invalidDateReturn),
      toSummary(missingDateReturn),
    ]);
    getReturnMock.mockResolvedValue(timestampedReturn);

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);

    expect(await table.findByText('#1120')).toBeInTheDocument();
    const timestampRow = table.getByText('#1120').closest('.op-table-row') as HTMLElement;
    const requestedValue = timestampRow.querySelector('.returns-requested-cell');
    expect(requestedValue).toHaveTextContent(new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Istanbul',month:'short',day:'numeric',year:'numeric'}).format(new Date(timestampedReturn.date))+' · '+new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Istanbul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(timestampedReturn.date)));
    expect(requestedValue?.children).toHaveLength(0);
    expect(requestedValue).not.toHaveTextContent(/AM|PM/);
    expect(within(table.getByText('#1121').closest('.op-table-row') as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(table.getByText('#1122').closest('.op-table-row') as HTMLElement).getByText('—')).toBeInTheDocument();
  });

  it('keeps return detail navigation isolated from row selection with the English action label', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);

    expect(await table.findByText('#1001')).toBeInTheDocument();
    const firstRow = table.getByText('#1001').closest('.op-table-row') as HTMLElement;
    const secondRow = table.getByText('#1002').closest('.op-table-row') as HTMLElement;
    const detailLink = within(secondRow).getByRole('link', { name: 'Open detail for return order #1002' });
    expect(detailLink).toHaveTextContent('Open detail');
    expect(detailLink).toHaveAttribute('href', `/returns/${processedRefund.id}`);
    expect(detailLink).toHaveClass('returns-row-action');
    expect(firstRow).toHaveClass('op-row-selected');
    expect(secondRow).not.toHaveClass('op-row-selected');

    await userEvent.click(detailLink);

    expect(firstRow).toHaveClass('op-row-selected');
    expect(secondRow).not.toHaveClass('op-row-selected');
    expect(table.queryByText('İncele')).not.toBeInTheDocument();
  });

  it('renders only primary return lifecycle badges in table status cells', async () => {
    const underReviewReturn: ReturnDetail = {
      ...pendingReturn,
      id: 'RET-A-UNDER-REVIEW-1100',
      sourceShopifyOrderNumber: 1100,
      status: 'Pending',
    };
    listReturnsMock.mockResolvedValue([
      toSummary(approvedRefundPendingReturn),
      toSummary(underReviewReturn),
      toSummary(closedRefundedReturnRequest),
    ]);
    getReturnMock.mockResolvedValue(approvedRefundPendingReturn);

    renderReturnsPage();

    const table = within(document.querySelector('.returns-op-table') as HTMLElement);
    expect(await table.findByText('#1099')).toBeInTheDocument();
    const approvedRow = table.getByText('#1099').closest('.op-table-row');
    const underReviewRow = table.getByText('#1100').closest('.op-table-row');
    const closedRow = table.getByText('#1098').closest('.op-table-row');
    expect(approvedRow).not.toBeNull();
    expect(underReviewRow).not.toBeNull();
    expect(closedRow).not.toBeNull();
    expect(within(approvedRow as HTMLElement).getByText('Approved')).toBeInTheDocument();
    expect(within(approvedRow as HTMLElement).queryByText('Refund pending')).not.toBeInTheDocument();
    expect(within(underReviewRow as HTMLElement).getByText('Under review')).toBeInTheDocument();
    expect(within(underReviewRow as HTMLElement).queryByText('Refund pending')).not.toBeInTheDocument();
    expect(within(closedRow as HTMLElement).getByText('Closed')).toBeInTheDocument();
    expect(within(closedRow as HTMLElement).queryByText('Refunded')).not.toBeInTheDocument();
  });

  it.each(['admin', 'vendor', 'support', 'finance'] as const)(
    'removes table refund secondary for %s while preserving sidebar refund status',
    async (role) => {
      const isAdminRole = role === 'admin';
      setCurrentUser({
        email: `${role}@demo.com`,
        name: `${role} user`,
        role,
        vendorAccess: isAdminRole ? ['demo-vendor-a', 'demo-vendor-b'] : ['demo-vendor-a'],
        vendorDetails: isAdminRole
          ? [
              { vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' },
              { vendorId: 'demo-vendor-b', vendorName: 'Demo Vendor B' },
            ]
          : [{ vendorId: 'demo-vendor-a', vendorName: 'Demo Vendor A' }],
        canSwitchVendors: isAdminRole,
        defaultVendorId: 'demo-vendor-a',
      });
      listReturnsMock.mockResolvedValue([toSummary(approvedRefundPendingReturn)]);
      getReturnMock.mockResolvedValue(approvedRefundPendingReturn);

      renderReturnsPage();

      const table = within(document.querySelector('.returns-op-table') as HTMLElement);
      const orderNumber = await table.findByText('#1099');
      const row = orderNumber.closest('.op-table-row');
      expect(row).not.toBeNull();
      expect(within(row as HTMLElement).getByText('Approved')).toBeInTheDocument();
      expect(within(row as HTMLElement).queryByText('Refund pending')).not.toBeInTheDocument();

      const sidebarRefundStatus = screen.getByText('Refund status').closest('div');
      expect(sidebarRefundStatus).not.toBeNull();
      expect(within(sidebarRefundStatus as HTMLElement).getByText('Refund pending')).toBeInTheDocument();
    },
  );

  it('renders multiple returned items in the table row and keeps the full sidebar list', async () => {
    const multiItemReturn: ReturnDetail = {
      ...pendingReturn,
      id: 'RET-A-MULTI-1097',
      sourceShopifyOrderNumber: 1097,
      refundedSkus: ['JX1275-L', 'SKU-MULTI-2'],
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          id: 'line-multi-1',
          sku: 'JX1275-L',
          name: 'Running shoe',
          variantTitle: 'Black / 42',
        },
        {
          ...pendingReturn.refundedItems[0],
          id: 'line-multi-2',
          sku: 'SKU-MULTI-2',
          name: 'Training sock',
          variantTitle: 'White / M',
        },
      ],
    };
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(multiItemReturn),
        refundedItemCount: 2,
      } as ReturnSummary,
    ]);
    getReturnMock.mockResolvedValue(multiItemReturn);

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);

    expect(await table.findByText('#1097')).toBeInTheDocument();
    expect(table.getByText('2 items returned')).toBeInTheDocument();
    const firstTitleLine = table.getByText('Running shoe / Black / 42');
    expect(firstTitleLine).toBeInTheDocument();
    expect(firstTitleLine).not.toHaveTextContent('JX1275-L');
    expect(table.getByText('SKU: JX1275-L')).toBeInTheDocument();
    expect(table.getByText('Training sock / White / M')).toBeInTheDocument();
    expect(table.getByText('SKU: SKU-MULTI-2')).toBeInTheDocument();
    expect(table.queryByText('↩')).not.toBeInTheDocument();

    const returnedItemsSection = (await screen.findByRole('heading', { name: 'Returned items' })).closest('.op-panel-section');
    expect(returnedItemsSection).not.toBeNull();
    const sidebar = within(returnedItemsSection as HTMLElement);
    expect(sidebar.getByText('Running shoe')).toBeInTheDocument();
    expect(sidebar.getByText('Training sock')).toBeInTheDocument();
  });

  it('summarizes additional returned items after the first two table previews', async () => {
    const threeItemReturn: ReturnDetail = {
      ...pendingReturn,
      id: 'RET-A-MULTI-1098',
      sourceShopifyOrderNumber: 1098,
      refundedSkus: ['SKU-MORE-1', 'SKU-MORE-2', 'SKU-MORE-3'],
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          id: 'line-more-1',
          sku: 'SKU-MORE-1',
          name: 'First returned item',
          variantTitle: 'Black',
        },
        {
          ...pendingReturn.refundedItems[0],
          id: 'line-more-2',
          sku: 'SKU-MORE-2',
          name: 'Second returned item',
          variantTitle: 'White',
        },
        {
          ...pendingReturn.refundedItems[0],
          id: 'line-more-3',
          sku: 'SKU-MORE-3',
          name: 'Third returned item',
          variantTitle: 'Blue',
        },
      ],
    };
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(threeItemReturn),
        refundedItemCount: 3,
      } as ReturnSummary,
    ]);
    getReturnMock.mockResolvedValue(threeItemReturn);

    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);

    expect(await table.findByText('#1098')).toBeInTheDocument();
    expect(table.getByText('3 items returned')).toBeInTheDocument();
    expect(table.getByText('First returned item / Black')).toBeInTheDocument();
    expect(table.getByText('Second returned item / White')).toBeInTheDocument();
    expect(table.getByText('+1 more items')).toBeInTheDocument();
    expect(table.queryByText('Third returned item')).not.toBeInTheDocument();
    expect(table.queryByText('↩')).not.toBeInTheDocument();
  });

  it('uses workflow query params to open pending return review and allows reset', async () => {
    listReturnsMock.mockResolvedValue([
      toSummary(pendingReturn),
      toSummary(receivedNeedsActionReturn),
      toSummary(processedRefund),
      toSummary(closedRefundedReturnRequest),
    ]);
    getReturnMock.mockImplementation(async (returnId) => {
      if (returnId === processedRefund.id) return processedRefund;
      if (returnId === closedRefundedReturnRequest.id) return closedRefundedReturnRequest;
      if (returnId === receivedNeedsActionReturn.id) return receivedNeedsActionReturn;
      return pendingReturn;
    });

    renderReturnsPage(['/returns?workflow=pending-review']);

    const workflowTabs = await screen.findByLabelText('Returns workflow tabs');
    expect(within(workflowTabs).getByRole('button', { name: /Needs Action/i })).toHaveClass('is-active');
    expect((await screen.findAllByText('Wireless label printer')).length).toBeGreaterThan(0);
    expect(await screen.findByText('#1072')).toBeInTheDocument();
    expect(screen.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.queryByText('Barcode gateway license')).not.toBeInTheDocument();
    expect(screen.queryByText('#1098')).not.toBeInTheDocument();

    await userEvent.click(within(workflowTabs).getByRole('button', { name: /^All/i }));

    expect(await screen.findByText(/Barcode gateway license/)).toBeInTheDocument();
    expect(await screen.findByText('#1098')).toBeInTheDocument();
  });

  it('renders an honest empty state for empty return workflow queues', async () => {
    listReturnsMock.mockResolvedValue([toSummary(processedRefund), toSummary(closedRefundedReturnRequest)]);
    getReturnMock.mockResolvedValue(processedRefund);

    renderReturnsPage(['/returns?workflow=pending-review']);

    expect(await screen.findByText('No received returns need action')).toBeInTheDocument();
    expect(screen.getByText('No returns match these filters for the selected Vendor.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /Needs Action/i })).toHaveClass('is-active');
    expect(screen.getByText('No return selected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Workflow action guidance')).not.toBeInTheDocument();
  });

  it('separates pre-arrival requested returns from received returns needing action', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(receivedNeedsActionReturn)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === receivedNeedsActionReturn.id ? receivedNeedsActionReturn : pendingReturn));

    renderReturnsPage();

    const workflowTabs = await screen.findByLabelText('Returns workflow tabs');
    expect(await screen.findByText('#1001')).toBeInTheDocument();
    expect(await screen.findByText('#1072')).toBeInTheDocument();
    await waitFor(() => expect(within(workflowTabs).getByRole('button', { name: /Requested/i })).toHaveTextContent('1'));
    expect(within(workflowTabs).getByRole('button', { name: /Needs Action/i })).toHaveTextContent('1');

    await userEvent.click(within(workflowTabs).getByRole('button', { name: /Requested/i }));
    expect(await screen.findByText('#1001')).toBeInTheDocument();
    expect(screen.queryByText('#1072')).not.toBeInTheDocument();

    await userEvent.click(within(workflowTabs).getByRole('button', { name: /Needs Action/i }));
    expect(await screen.findByText('#1072')).toBeInTheDocument();
    expect(screen.queryByText('#1001')).not.toBeInTheDocument();
  });

  it('shows closed refunded Shopify return requests in the refunded filter, not pending review', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(receivedNeedsActionReturn), toSummary(closedRefundedReturnRequest)]);
    getReturnMock.mockImplementation(async (returnId) =>
      returnId === closedRefundedReturnRequest.id
        ? closedRefundedReturnRequest
        : returnId === receivedNeedsActionReturn.id
          ? receivedNeedsActionReturn
          : pendingReturn,
    );

    renderReturnsPage();

    expect(await screen.findByText('#1098')).toBeInTheDocument();

    const workflowTabs = screen.getByLabelText('Returns workflow tabs');
    await userEvent.click(within(workflowTabs).getByRole('button', { name: /Needs Action/i }));
    expect((await screen.findAllByText('Wireless label printer')).length).toBeGreaterThan(0);
    expect(await screen.findByText('#1072')).toBeInTheDocument();
    expect(screen.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.queryByText('#1098')).not.toBeInTheDocument();

    await userEvent.click(within(workflowTabs).getByRole('button', { name: /Refunded/i }));
    expect(await screen.findByText('#1098')).toBeInTheDocument();
    expect(screen.queryByText('#1001')).not.toBeInTheDocument();
  });

  it('projects closed refunded returns as completed in the right rail with no review action', async () => {
    listReturnsMock.mockResolvedValue([toSummary(closedRefundedReturnRequest)]);
    getReturnMock.mockResolvedValue(closedRefundedReturnRequest);

    renderReturnsPage();

    expect(await screen.findByText('#1098')).toBeInTheDocument();
    expect(screen.getAllByText('Closed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refunded').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Return completed');
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Refund is complete. No vendor action is required.');
    expect(screen.queryByRole('link', { name: 'Review return' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeInTheDocument();

    const timeline = screen.getByRole('heading', { name: 'Timeline' }).closest('.op-panel-section');
    expect(timeline).toBeTruthy();
    expect(within(timeline as HTMLElement).getByText('Return requested')).toBeInTheDocument();
    expect(within(timeline as HTMLElement).getByText('Received by vendor')).toBeInTheDocument();
    expect(within(timeline as HTMLElement).getByText('Approved by vendor')).toBeInTheDocument();
    expect(within(timeline as HTMLElement).getByText('Refund processed')).toBeInTheDocument();
    expect(within(timeline as HTMLElement).getByText('Closed')).toBeInTheDocument();

    const workflowTabs = screen.getByLabelText('Returns workflow tabs');
    expect(within(workflowTabs).getByRole('button', { name: /Needs Action/i })).toHaveTextContent('0');
    expect(within(workflowTabs).getByRole('button', { name: /Refunded/i })).toHaveTextContent('1');
    expect(within(workflowTabs).getByRole('button', { name: /^All/i })).toHaveTextContent('1');
  });

  it('projects refunded returns without vendor review as completed in the right rail with no review action', async () => {
    listReturnsMock.mockResolvedValue([toSummary(refundedUnreviewedReturnRequest)]);
    getReturnMock.mockResolvedValue(refundedUnreviewedReturnRequest);

    renderReturnsPage();

    expect(await screen.findByText('#1096')).toBeInTheDocument();
    expect(screen.getAllByText('Refunded').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Return completed');
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Refund is complete. No vendor action is required.');
    expect(screen.queryByRole('link', { name: 'Review return' })).not.toBeInTheDocument();

    const timeline = screen.getByRole('heading', { name: 'Timeline' }).closest('.op-panel-section');
    expect(timeline).toBeTruthy();
    expect(within(timeline as HTMLElement).getByText('Refund processed')).toBeInTheDocument();
  });

  it('renders the returned item thumbnail fallback when no image URL is available', async () => {
    const returnWithoutImage: ReturnDetail = {
      ...pendingReturn,
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          imageUrl: null,
        },
      ],
    };
    listReturnsMock.mockResolvedValue([toSummary(returnWithoutImage)]);
    getReturnMock.mockResolvedValue(returnWithoutImage);

    const { container } = renderReturnsPage();

    expect((await screen.findAllByText('Wireless label printer')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('img', { name: 'Wireless label printer product image' })).not.toBeInTheDocument();
    expect(container.querySelector('.order-item-thumb-fallback')).toHaveTextContent('WL');
  });

  it('renders returned item card content in the sidebar layout', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    const returnedItemsSection = (await screen.findByRole('heading', { name: 'Returned items' })).closest('.op-panel-section');
    expect(returnedItemsSection).not.toBeNull();
    const sidebar = within(returnedItemsSection as HTMLElement);
    const title = sidebar.getByText('Wireless label printer');
    const itemCard = title.closest('.return-detail-item');

    expect(itemCard).not.toBeNull();
    expect(within(itemCard as HTMLElement).getByRole('img', { name: 'Wireless label printer product image' })).toHaveAttribute(
      'src',
      'https://cdn.example.com/wireless-label-printer.png',
    );
    expect(within(itemCard as HTMLElement).getByText(/SKU SKU-A-1/)).toBeInTheDocument();
    expect(within(itemCard as HTMLElement).getByText('Qty 1')).toBeInTheDocument();
    expect(within(itemCard as HTMLElement).getByText('$0.00')).toBeInTheDocument();
  });

  it('renders selected drawer item details from the scoped return detail endpoint', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsPage();

    expect((await screen.findAllByText('Wireless label printer')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByText('#1002')[0]);

    expect((await screen.findAllByText('Barcode gateway license')).length).toBeGreaterThan(0);
    expect(getReturnMock).toHaveBeenCalledWith(processedRefund.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
    expect(screen.getAllByText(/Standard/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refunded').length).toBeGreaterThan(0);
    expect(screen.queryByText('Included in payout calculations')).not.toBeInTheDocument();
    expect(screen.queryByText(/webhook/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/backend/i)).not.toBeInTheDocument();
  });

  it('selects the return requested by query parameter instead of the first row', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsPage([`/returns?refundId=${encodeURIComponent(processedRefund.sourceShopifyRefundId ?? '')}`]);

    await waitFor(() =>
      expect(getReturnMock).toHaveBeenCalledWith(processedRefund.id, expect.objectContaining({ vendorId: 'demo-vendor-a' })),
    );
    expect(getReturnMock).not.toHaveBeenCalledWith(pendingReturn.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('selects a return by Shopify refund numeric tail', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsPage(['/returns?refundId=5002']);

    await waitFor(() =>
      expect(getReturnMock).toHaveBeenCalledWith(processedRefund.id, expect.objectContaining({ vendorId: 'demo-vendor-a' })),
    );
    expect(getReturnMock).not.toHaveBeenCalledWith(pendingReturn.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('selects a return by Shopify return numeric tail', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsPage(['/returns?shopifyReturnId=9001']);

    await waitFor(() =>
      expect(getReturnMock).toHaveBeenCalledWith(pendingReturn.id, expect.objectContaining({ vendorId: 'demo-vendor-a' })),
    );
    expect(getReturnMock).not.toHaveBeenCalledWith(processedRefund.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('clears stale selected return state when a linked query target changes', async () => {
    const user = userEvent.setup();
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === processedRefund.id ? processedRefund : pendingReturn));

    renderReturnsNavigationHarness('/returns?refundId=5002');

    expect((await screen.findAllByText('Wireless label printer')).length).toBeGreaterThan(0);
    await user.click(screen.getAllByText('#1001')[0]);
    getReturnMock.mockClear();

    await user.click(screen.getByRole('button', { name: 'Navigate to linked return' }));

    await waitFor(() =>
      expect(getReturnMock).toHaveBeenCalledWith(processedRefund.id, expect.objectContaining({ vendorId: 'demo-vendor-a' })),
    );
    expect(getReturnMock).not.toHaveBeenCalledWith(pendingReturn.id, expect.objectContaining({ vendorId: 'demo-vendor-a' }));
  });

  it('does not select the first return when a linked query target is unavailable', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage(['/returns?refundId=missing-refund']);

    expect(await screen.findByText('Linked return unavailable')).toBeInTheDocument();
    expect(getReturnMock).not.toHaveBeenCalled();
  });

  it('preserves vendor-scoped visibility in mock mode data', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect((await screen.findAllByText('#1001')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByText(otherVendorReturn.customer)).not.toBeInTheDocument());
  });

  it('surfaces vendor-friendly review context for attention states', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect((await screen.findAllByText('Awaiting review')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Review return');
    expect(screen.getAllByText('Review return').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Contact support').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Open detail for return order #1001').length).toBeGreaterThan(0);
  });

  it('keeps approved returns without refunds in the active refund-monitoring flow', async () => {
    listReturnsMock.mockResolvedValue([toSummary(approvedRefundPendingReturn)]);
    getReturnMock.mockResolvedValue(approvedRefundPendingReturn);

    renderReturnsPage();

    expect(await screen.findByText('#1099')).toBeInTheDocument();
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Monitor refund progress');
    expect(screen.getByLabelText('Workflow action guidance')).toHaveTextContent('Keep return evidence current while admin refund handling continues.');
    expect(screen.getByRole('link', { name: 'Review return' })).toBeInTheDocument();
  });

  it('counts awaiting review returns as actionable review work', async () => {
    listReturnsMock.mockResolvedValue([toSummary(awaitingReviewReturn), toSummary(processedRefund)]);
    getReturnMock.mockImplementation(async (returnId) => (returnId === awaitingReviewReturn.id ? awaitingReviewReturn : processedRefund));

    renderReturnsPage();

    expect((await screen.findAllByText('Awaiting Review')).length).toBeGreaterThan(0);
    const workflowTabs = screen.getByLabelText('Returns workflow tabs');
    expect(within(workflowTabs).getByRole('button', { name: /Needs Action/i })).toHaveTextContent('1');
  });

  it('resolves table item names from nested row product data without selecting the row', async () => {
    listReturnsMock.mockResolvedValue([toSummary(nestedProductReturn)]);
    getReturnMock.mockResolvedValue({ ...pendingReturn, id: nestedProductReturn.id });

    renderReturnsPage();

    expect(await screen.findByText(/Nested product trainer/)).toBeInTheDocument();
    expect(screen.getByText('SKU: SKU-NESTED')).toBeInTheDocument();
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('uses variant title before SKU when the item name is only the SKU', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        refundedSkus: ['DJ1196-002-40,5'],
        refundedItems: [
          {
            ...pendingReturn.refundedItems[0],
            sku: 'DJ1196-002-40,5',
            name: 'DJ1196-002-40,5',
            variantTitle: 'Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı / Siyah / 40,5',
          },
        ],
      },
    ]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect(await screen.findByText(/Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı/)).toBeInTheDocument();
    expect(screen.getByText('SKU: DJ1196-002-40,5')).toBeInTheDocument();
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('uses list row order line title for unselected rows instead of selected detail', async () => {
    const summaryOnlyReturn: ReturnSummary = {
      ...toSummary(pendingReturn),
      refundedSkus: ['DJ1196-002-40,5'],
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'DJ1196-002-40,5',
          name: 'DJ1196-002-40,5',
          variantTitle: 'Return item',
          orderLineItemTitle: 'Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı / Siyah / 40,5',
        },
      ],
    } as ReturnSummary;
    const detailedReturn: ReturnDetail = {
      ...pendingReturn,
      refundedSkus: ['DJ1196-002-40,5'],
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'DJ1196-002-40,5',
          name: 'Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı / Siyah / 40,5',
          variantTitle: 'Siyah / 40,5',
        },
      ],
      items: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'DJ1196-002-40,5',
          name: 'Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı / Siyah / 40,5',
          variantTitle: 'Siyah / 40,5',
        },
      ],
    };
    listReturnsMock.mockResolvedValue([summaryOnlyReturn]);
    getReturnMock.mockResolvedValue({
      ...detailedReturn,
      refundedItems: [
        {
          ...detailedReturn.refundedItems[0],
          name: 'Detail title should not be required',
        },
      ],
    });

    renderReturnsPage();

    expect(await screen.findByText(/Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı/)).toBeInTheDocument();
    expect(screen.getByText('SKU: DJ1196-002-40,5')).toBeInTheDocument();
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('renders summary item title without depending on selected detail data', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        itemTitle: 'Nike Court Vision Kadın Krem Günlük Ayakkabı',
        displayTitle: 'Nike Court Vision Kadın Krem Günlük Ayakkabı',
        variantTitle: 'Krem / 36.5',
        refundedSkus: ['DJ1196-002-40,5'],
        refundedItems: undefined,
      },
    ]);
    getReturnMock.mockResolvedValue({
      ...pendingReturn,
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'DJ1196-002-40,5',
          name: 'Detail title should not be required',
          variantTitle: 'Krem / 36.5',
        },
      ],
    });

    renderReturnsPage();

    expect(await screen.findByText('Nike Court Vision Kadın Krem Günlük Ayakkabı / Krem / 36.5')).toBeInTheDocument();
    expect(screen.getAllByText(/DJ1196-002-40,5/).length).toBeGreaterThan(0);
    expect(screen.getByText('1 item returned')).toBeInTheDocument();
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('renders the same list item title as the returned item detail source for order 1026', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        sourceShopifyOrderNumber: '#1026',
        itemTitle: 'Nike Swoosh Medium Support Kadın Beyaz Sütyen / Beyaz / S',
        displayTitle: 'Nike Swoosh Medium Support Kadın Beyaz Sütyen / Beyaz / S',
        variantTitle: null,
        refundedSkus: ['SWOOSH-WHITE-S'],
        refundedItems: [
          {
            ...pendingReturn.refundedItems[0],
            sku: 'SWOOSH-WHITE-S',
            name: 'Nike Swoosh Medium Support Kadın Beyaz Sütyen / Beyaz / S',
            variantTitle: 'Details pending',
          },
        ],
      },
    ]);
    getReturnMock.mockResolvedValue({
      ...pendingReturn,
      sourceShopifyOrderNumber: '#1026',
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'SWOOSH-WHITE-S',
          name: 'Nike Swoosh Medium Support Kadın Beyaz Sütyen / Beyaz / S',
          variantTitle: 'Details pending',
        },
      ],
    });

    renderReturnsPage();

    expect((await screen.findAllByText('Nike Swoosh Medium Support Kadın Beyaz Sütyen / Beyaz / S')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Details pending')).not.toBeInTheDocument();
    expect(screen.queryByText('Default')).not.toBeInTheDocument();
  });

  it('does not render Shopify Default placeholders as the item title', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        displayTitle: 'Default',
        itemTitle: 'Default Title',
        variantTitle: 'Default',
        refundedSkus: ['DJ1196-002-40,5'],
        refundedItems: [
          {
            ...pendingReturn.refundedItems[0],
            sku: 'DJ1196-002-40,5',
            name: 'Default',
            variantTitle: 'Default Title',
          },
        ],
      },
    ]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect((await screen.findAllByText('DJ1196-002-40,5')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Default')).not.toBeInTheDocument();
    expect(screen.queryByText('Default Title')).not.toBeInTheDocument();
  });

  it('does not concatenate numeric product ids under the item title', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        refundedItems: [
          {
            ...pendingReturn.refundedItems[0],
            sku: 'DJ1196-002-40,5',
            name: 'Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı',
            variantTitle: '1234567890123',
          },
        ],
      },
    ]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect(await screen.findByText('Nike Defy All Day Erkek Siyah Antrenman Ayakkabısı')).toBeInTheDocument();
    expect(screen.queryByText('1234567890123')).not.toBeInTheDocument();
  });

  it('falls back to SKU in the table only when a returned item title is missing', async () => {
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(pendingReturn),
        refundedSkus: ['SKU-ONLY'],
        refundedItems: [
          {
            ...pendingReturn.refundedItems[0],
            sku: 'SKU-ONLY',
            name: 'Return item',
            variantTitle: 'Return item',
          },
        ],
      },
    ]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    expect((await screen.findAllByText('SKU-ONLY')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('uses Unknown item only when no title or SKU exists', async () => {
    const unknownReturn: ReturnDetail = {
      ...pendingReturn,
      refundedSkus: [],
      refundedItems: [
        {
          ...pendingReturn.refundedItems[0],
          sku: 'UNKNOWN-SKU',
          name: 'Return item',
          variantTitle: 'Return item',
        },
      ],
      items: [],
    };
    listReturnsMock.mockResolvedValue([
      {
        ...toSummary(unknownReturn),
      },
    ]);
    getReturnMock.mockResolvedValue(unknownReturn);

    renderReturnsPage();

    expect((await screen.findAllByText('Unknown item')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Return item')).not.toBeInTheDocument();
  });

  it('renders customer return shipment tracking when Shopify provides it', async () => {
    const returnWithTracking: ReturnDetail = {
      ...pendingReturn,
      returnCarrierName: 'Yurtiçi Kargo',
      returnTrackingNumber: 'returnkargo-123',
      returnTrackingUrl: 'https://tracking.example/returnkargo-123',
    };
    listReturnsMock.mockResolvedValue([toSummary(returnWithTracking)]);
    getReturnMock.mockResolvedValue(returnWithTracking);

    renderReturnsPage();

    expect(await screen.findByText('Return shipment')).toBeInTheDocument();
    expect(screen.getByText('Yurtiçi Kargo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'returnkargo-123' })).toHaveAttribute(
      'href',
      'https://tracking.example/returnkargo-123',
    );
  });

  it('hides the return shipment card when tracking is unavailable', async () => {
    listReturnsMock.mockResolvedValue([toSummary(pendingReturn)]);
    getReturnMock.mockResolvedValue(pendingReturn);

    renderReturnsPage();

    await screen.findAllByRole('heading', { name: /return requests/i });
    expect(screen.queryByText('Return shipment')).not.toBeInTheDocument();
  });

  it('hides prior vendor returns, summary and counts while the next vendor is loading', async () => {
    setCurrentVendorId('demo-vendor-a');
    const bReturn: ReturnDetail = { ...pendingReturn, id: 'RET-B-REQUEST-2002',
      originalVendorId: 'demo-vendor-b', assignedVendorId: 'demo-vendor-b', vendorId: 'demo-vendor-b',
      sourceShopifyOrderId: 'gid://shopify/Order/2002', sourceShopifyOrderNumber: 2002,
      relatedOrderId: 'ORD-B-2002', customer: 'Vendor B Customer' };
    const bList = deferred<ReturnSummary[]>();
    listReturnsMock.mockImplementation((options) => options?.vendorId === 'demo-vendor-b'
      ? bList.promise : Promise.resolve([toSummary(pendingReturn)]));
    getReturnMock.mockImplementation((id) => Promise.resolve(id === bReturn.id ? bReturn : pendingReturn));
    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1001');
    expect(screen.getByRole('link', { name: 'Review return' })).toHaveAttribute('href', '/returns/RET-A-REQUEST-1001');
    expect(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /All/ })).toHaveTextContent('1');

    await act(async () => setCurrentVendorId('demo-vendor-b'));
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review return' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Returns workflow tabs')).getByRole('button', { name: /All/ })).not.toHaveTextContent('1');
    await act(async () => bList.resolve([toSummary(bReturn)]));
    await table.findByText('#2002');
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review return' })).toHaveAttribute('href', '/returns/RET-B-REQUEST-2002');
  });

  it('does not restore prior vendor returns after the next vendor fails and retries empty', async () => {
    setCurrentVendorId('demo-vendor-a');
    let bCalls = 0;
    listReturnsMock.mockImplementation((options) => options?.vendorId === 'demo-vendor-b'
      ? ++bCalls === 1 ? Promise.reject(new Error('B returns unavailable.')) : Promise.resolve([])
      : Promise.resolve([toSummary(pendingReturn)]));
    getReturnMock.mockResolvedValue(pendingReturn);
    const { container } = renderReturnsPage();
    const table = within(container.querySelector('.returns-op-table') as HTMLElement);
    await table.findByText('#1001');
    await act(async () => setCurrentVendorId('demo-vendor-b'));
    expect(await screen.findByText('Returns unavailable')).toBeInTheDocument();
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review return' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No returns match this view')).toBeInTheDocument();
    expect(table.queryByText('#1001')).not.toBeInTheDocument();
  });
  describe('authoritative closure in the existing panel', () => {
    it.each([null, '2001-01-02T03:04:00Z'])('shows only the accepted date or unknown (%s)', async (date) => {
      const detail = { ...closedRefundedReturnRequest, shopifyClosureStatus: 'CLOSED', shopifyClosedAt: date, updatedAt: '2040-06-01T00:00:00Z' };
      listReturnsMock.mockResolvedValue([toSummary(detail)]); getReturnMock.mockResolvedValue(detail);
      const { container } = renderReturnsPage();
      await waitFor(() => expect(getReturnMock).toHaveBeenCalled());
      await waitFor(() => expect(container.querySelector('.returns-timeline')).not.toBeNull());
      const timeline = container.querySelector('.returns-timeline') as HTMLElement;
      const event = within(timeline).getByText('Closed').closest('li')!;
      expect(event).not.toHaveTextContent('2040');
      if (date) expect(event).toHaveTextContent('2001');
      else expect(event).toHaveTextContent('Kapanış tarihi bilinmiyor');
    });
    it('suppresses a historical closure when accepted canonical status is OPEN', async () => {
      const detail = { ...closedRefundedReturnRequest, shopifyClosureStatus: 'OPEN', shopifyClosedAt: '2001-01-02T03:04:00Z' };
      listReturnsMock.mockResolvedValue([toSummary(detail)]); getReturnMock.mockResolvedValue(detail);
      const { container } = renderReturnsPage();
      await waitFor(() => expect(getReturnMock).toHaveBeenCalled());
      await waitFor(() => expect(container.querySelector('.returns-timeline')).not.toBeNull());
      expect(within(container.querySelector('.returns-timeline') as HTMLElement).queryByText('Closed')).not.toBeInTheDocument();
    });
  });

});
