import {paymentSelectionFixture} from '../../tests/support/finance-position-ui-fixtures';
import * as settlementApi from '../lib/api/finance';
async function chooseExactSettlement(vendorId:string) {
  const dialog=screen.getByRole('dialog');
  fireEvent.click(await within(dialog).findByRole('button',{name:'settlement-'+vendorId}));
  await waitFor(()=>expect(within(dialog).getByRole('button',{name:'Request preparation'})).toBeEnabled());
}
function mockSelection() {
  vi.spyOn(settlementApi,'getSettlementRegistry').mockImplementation(async vendor=>paymentSelectionFixture(vendor).registry);
  vi.spyOn(settlementApi,'getSettlementDetail').mockImplementation(async vendor=>paymentSelectionFixture(vendor).detail);
}
import {getPaymentPeriodLabel} from './AdminPaymentPreparationPage';
import {paymentHistoryFixture,paymentEvidenceFixture} from '../../tests/support/finance-position-ui-fixtures';
import {getCurrentVendorContext} from '../lib/auth/vendorContext';
const historyFixtureRecords=vi.hoisted(()=>new Map<string,PayoutBatch>());
import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminPaymentPreparationPage } from './AdminPaymentPreparationPage';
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
} from '../features/finance/paymentPreparationApi';
import { clearToken, markAuthConfirmed, setCurrentVendorId, setSession, type CurrentUser } from '../lib/auth';

import { runtimeConfig } from '../config/runtime';
import { verifyAdminVendorSelection } from '../lib/auth/vendorContext';
const initialApiMode = runtimeConfig.apiMode;

vi.mock('../features/finance/paymentPreparationApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/finance/paymentPreparationApi')>();
  return {
    ...actual,
    getPaymentEvidence:vi.fn(async(v,_a,id)=>{const b=historyFixtureRecords.get(v+':'+id);const d=paymentEvidenceFixture(v,'ADMIN',b?.status.toUpperCase()??'PAID',id);d.paymentReference=b?.paymentReference??null;d.paidAt=b?.paidAt??null;d.lifecycle.paidAt=d.paidAt;return d;}),
    listPayoutPreparationFailures: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    cancelPayoutBatch: vi.fn(),
    cancelR1ReviewPayout: vi.fn(),
    completeR1CashlessPayout: vi.fn(),
    getAdminPayoutOffsetObligations: vi.fn(),
    getPaymentPreparationReadiness: vi.fn(),
    getR1PayoutStatus: vi.fn(),
    listPayoutBatches: vi.fn(),
    listPayoutHistory:vi.fn(async input=>{const [rows,ready]=await Promise.all([listPayoutBatches({vendorId:input.vendorId,signal:input.signal}),getPaymentPreparationReadiness({vendorId:input.vendorId,signal:input.signal})]);if(ready?.payoutBatchSummary?.latestBatch&&ready.payoutBatchSummary.latestBatch.vendorId!==input.vendorId)throw Error('Readiness payment does not match the selected Vendor.');for(const r of rows)historyFixtureRecords.set(input.vendorId+':'+r.id,r);return paymentHistoryFixture(input.vendorId,rows,ready,input.query,getCurrentVendorContext().vendorName);}),
    getPaymentHistoryDetail:vi.fn(async(v,id)=>{const data=historyFixtureRecords.get(v+':'+id);if(!data)throw Error('Missing exact fixture Payout');return data;}),
    markPayoutBatchPaid: vi.fn(),
    markPayoutBatchReview: vi.fn(),
    preparePayoutBatch: vi.fn(),
  };
});

const listPayoutBatchesMock = vi.mocked(listPayoutBatches);
const getPaymentPreparationReadinessMock = vi.mocked(getPaymentPreparationReadiness);
const preparePayoutBatchMock = vi.mocked(preparePayoutBatch);
const markPayoutBatchReviewMock = vi.mocked(markPayoutBatchReview);
const markPayoutBatchPaidMock = vi.mocked(markPayoutBatchPaid);
const cancelPayoutBatchMock = vi.mocked(cancelPayoutBatch);
const getR1PayoutStatusMock = vi.mocked(getR1PayoutStatus);
const getAdminPayoutOffsetObligationsMock = vi.mocked(getAdminPayoutOffsetObligations);
const cancelR1ReviewPayoutMock = vi.mocked(cancelR1ReviewPayout);
const completeR1CashlessPayoutMock = vi.mocked(completeR1CashlessPayout);

function enterBankEftTime() {
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Bank EFT execution date'), { target: { value: '2026-07-04' } });
  fireEvent.change(within(dialog).getByLabelText('Bank EFT execution time'), { target: { value: '11:30:00' } });
  fireEvent.change(within(dialog).getByLabelText('Bank record UTC offset (for example +03:00)'),
    { target: { value: '+03:00' } });
}

const adminUser: CurrentUser = {
  email: 'admin@example.com',
  name: 'Admin User',
  role: 'admin',
  status: 'active',
  vendorAccess: ['yalispor', 'vendor-b', 'vendor-c'],
  vendorDetails: [{ vendorId: 'yalispor', vendorName: 'Yalı Spor' }, {vendorId:'vendor-b',vendorName:'Vendor B'}, {vendorId:'vendor-c',vendorName:'Vendor C'}],
  canSwitchVendors: true,
  defaultVendorId: 'yalispor',
};

const financeDashboard: FinanceDashboard = {
  summary: {
    grossSales: 'TRY 120,000.00',
    refunds: 'TRY 2,000.00',
    netRevenue: 'TRY 118,000.00',
    platformFee: 'TRY 12,000.00',
    payoutEstimate: 'TRY 105,000.00',
    totalRevenue: 'TRY 120,000.00',
    availableBalance: 'TRY 90,000.00',
    pendingPayouts: 'TRY 15,000.00',
    refundsThisMonth: 'TRY 2,000.00',
    payableBalance: 'TRY 105,000.00',
  },
  payoutBatchSummary: {
    eligibleRowCount: 3,
    eligibleNetAmount: 'TRY 100,000.00',
    blockedRowCount: 1,
    outstandingDebtAmount: 'TRY 1,000.00',
    debtOffsetPreviewAmount: 'TRY 500.00',
    netEligibleAfterDebtOffset: 'TRY 99,500.00',
    remainingDebtAfterPreview: 'TRY 500.00',
    latestBatch: null,
  },
  transactions: [],
};

function makeBatch(overrides: Partial<PayoutBatch>): PayoutBatch {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    vendorId: 'yalispor',
    status: 'draft',
    grossAmount: 'TRY 48,000.00',
    commissionAmount: 'TRY 4,800.00',
    commissionVatAmount: 'TRY 960.00',
    shippingDeductionAmount: 'TRY 700.00',
    refundAmount: 'TRY 1,200.00',
    payableBeforeDebtOffset: 'TRY 41,300.00',
    outstandingDebtAmount: 'TRY 900.00',
    debtOffsetAmount: 'TRY 500.00',
    netAmount: 'TRY 40,800.00',
    remainingDebtAmount: 'TRY 400.00',
    currency: 'TRY',
    createdByUserId: '22222222-2222-2222-2222-222222222222',
    paidAt: null,
    paidByUserId: null,
    paymentReference: null,
    internalNote: null,
    createdAt: '2026-07-01T09:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
    lineCount: 4,
    warning: 'Vendor debt remains after this payout draft.',
    ...overrides,
  };
}

const payoutBatches: PayoutBatch[] = [
  makeBatch({ id: 'batch-draft-raw-11111111', status: 'draft' }),
  makeBatch({
    id: 'batch-review-raw-22222222',
    status: 'review',
    refundAmount: 'TRY 0.00',
    outstandingDebtAmount: 'TRY 0.00',
    debtOffsetAmount: 'TRY 0.00',
    remainingDebtAmount: 'TRY 0.00',
    warning: null,
    updatedAt: '2026-07-02T10:00:00.000Z',
  }),
  makeBatch({
    id: 'batch-approved-raw-33333333',
    status: 'approved',
    refundAmount: 'TRY 0.00',
    outstandingDebtAmount: 'TRY 0.00',
    debtOffsetAmount: 'TRY 0.00',
    remainingDebtAmount: 'TRY 0.00',
    warning: null,
    updatedAt: '2026-07-03T10:00:00.000Z',
  }),
  makeBatch({
    id: 'batch-execution-raw-33333334',
    status: 'execution_pending',
    refundAmount: 'TRY 0.00',
    outstandingDebtAmount: 'TRY 0.00',
    debtOffsetAmount: 'TRY 0.00',
    remainingDebtAmount: 'TRY 0.00',
    warning: null,
    updatedAt: '2026-07-03T12:00:00.000Z',
  }),
  makeBatch({
    id: 'batch-paid-raw-44444444',
    status: 'paid',
    refundAmount: 'TRY 0.00',
    outstandingDebtAmount: 'TRY 0.00',
    debtOffsetAmount: 'TRY 0.00',
    remainingDebtAmount: 'TRY 0.00',
    warning: null,
    paidAt: '2026-07-04T11:30:00.000Z',
    paidByUserId: 'admin-user',
    paymentReference: 'EFT-2026-07-04',
    updatedAt: '2026-07-04T10:00:00.000Z',
  }),
  makeBatch({
    id: 'batch-cancelled-raw-55555555',
    status: 'cancelled',
    refundAmount: 'TRY 0.00',
    warning: null,
    updatedAt: '2026-07-05T10:00:00.000Z',
  }),
];

function renderPage(strict = false) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/finance/payment-preparation']}>
        <Routes>
          <Route path="/admin/finance/payment-preparation" element={strict ? <StrictMode><AdminPaymentPreparationPage /></StrictMode> : <AdminPaymentPreparationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return queryClient;
}

function getQueueRows() {
  return screen.getAllByRole('button').filter((element) => element.classList.contains('op-table-row'));
}

function queryQueueRows() {
  return screen.queryAllByRole('button').filter((element) => element.classList.contains('op-table-row'));
}

function changeVendorFilter(vendorId: string) {
  act(() => setCurrentVendorId(vendorId));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function selectQueueRow(user: ReturnType<typeof userEvent.setup>, matcher: (row: HTMLElement) => boolean) {
  await waitFor(() => expect(getQueueRows().length).toBeGreaterThan(0));
  const row = getQueueRows().find(matcher);
  expect(row).toBeTruthy();
  await user.click(row!);
  return row!;
}

beforeEach(() => {
  mockSelection();
  setSession('test-session', adminUser);
  setCurrentVendorId('yalispor');
  listPayoutBatchesMock.mockResolvedValue(payoutBatches);
  getPaymentPreparationReadinessMock.mockResolvedValue(financeDashboard);
  getR1PayoutStatusMock.mockResolvedValue({ enabled: false });
  getAdminPayoutOffsetObligationsMock.mockResolvedValue({ vendorId: 'yalispor', currency: 'TRY',
    status: 'VERIFIED', outstandingRefundAmount: '0.00', outstandingDebtAmount: '0.00',
    reservedRefundAmount: '0.00', reservedDebtAmount: '0.00', reasons: [], writesPerformed: false });
  cancelR1ReviewPayoutMock.mockResolvedValue(makeBatch({ status: 'cancelled' }));
  completeR1CashlessPayoutMock.mockResolvedValue(makeBatch({ status: 'cashless_completed' }));
  preparePayoutBatchMock.mockImplementation(async (vendorId,settlementId)=>({kind:'PAYOUT',batch:{...makeBatch({vendorId,id:'batch-prepared-raw-66666666',status:'draft'}),compatiblePayment:{settlementId}} as PayoutBatch}));
  markPayoutBatchReviewMock.mockResolvedValue(makeBatch({ id: 'batch-draft-raw-11111111', status: 'review' }));
  markPayoutBatchPaidMock.mockResolvedValue(makeBatch({
    id: 'batch-review-raw-22222222',
    status: 'paid',
    paidAt: '2026-07-04T11:30:00.000Z',
    paidByUserId: 'admin-user',
    paymentReference: 'EFT-2026-07-04',
  }));
  cancelPayoutBatchMock.mockResolvedValue(makeBatch({ id: 'batch-draft-raw-11111111', status: 'cancelled' }));
});

afterEach(() => {
  cleanup();
  runtimeConfig.apiMode = initialApiMode;
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe('AdminPaymentPreparationPage', () => {
  it('renders the payment preparation route and workflow tabs', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Payment Preparation' })).toBeInTheDocument();
    expect(screen.getByText('ADMIN FINANCE')).toBeInTheDocument();
    expect(screen.getByText('Prepare approved vendor payments before payout execution.')).toBeInTheDocument();

    const tabs = screen.getByLabelText('Payment preparation workflow tabs');
    for (const label of ['All', 'To prepare', 'Needs Review', 'In Review', 'Approved', 'Paid', 'Cancelled']) {
      expect(within(tabs).getByText(label)).toBeInTheDocument();
    }
    expect(within(tabs).queryByText('Ready to Prepare')).not.toBeInTheDocument();
  });

  it('keeps negative refund history visible and offers only verified zero closure',async()=>{
    const {registry,detail}=paymentSelectionFixture('yalispor');
    const negative={...detail,settlementId:'historical-refund',contract:'HISTORICAL' as const,
      totals:{...detail.totals,netMinor:'-880'},preparation:{kind:'UNAVAILABLE' as const,reason:'SETTLEMENT_PAYMENT_NEGATIVE_AUTHORITY'}};
    const zero={...detail,settlementId:'closure',totals:{...detail.totals,netMinor:'0'},
      preparation:{kind:'FINANCIAL_CLOSURE_NO_EFT' as const,reason:null}};
    vi.mocked(settlementApi.getSettlementRegistry).mockResolvedValue({...registry,settlements:[negative,zero],
      page:{...registry.page,totalRecords:2,matchingCount:2},coverage:{...registry.coverage,returned:2}});
    vi.mocked(settlementApi.getSettlementDetail).mockResolvedValue(zero);
    getPaymentPreparationReadinessMock.mockResolvedValue({...financeDashboard,payoutBatchSummary:{
      ...financeDashboard.payoutBatchSummary,eligibleSettlementCount:1,eligibleClosureCount:1,
      eligibleRowCount:1,eligibleNetAmount:'0.00',netEligibleAfterDebtOffset:'0.00'}});
    renderPage();
    expect(await screen.findByText('Financial closure without EFT',{selector:'.payment-preparation-table strong'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Request preparation',exact:true}));
    const dialog=within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('button',{name:'historical-refund'})).toBeDisabled();
    expect(dialog.getByText(/Outstanding refund, unavailable for payment/)).toHaveTextContent('-8,80 TRY');
    fireEvent.click(dialog.getByRole('button',{name:'closure'}));
    await waitFor(()=>expect(dialog.getByRole('button',{name:'Confirm financial closure'})).toBeEnabled());
    expect(dialog.getByText(/Zero-net closure without a Payout or EFT/)).toBeVisible();
    expect(preparePayoutBatchMock).not.toHaveBeenCalled();
  });

  it('renders the exact operational table columns', async () => {
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Payment draft').length).toBeGreaterThan(0));

    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['Vendor', 'Payment', 'Amount', 'Status', 'Issues', 'Next Action', 'Updated']);
    expect(screen.getAllByText('Yalı Spor').length).toBeGreaterThan(0);
    expect(screen.getByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).toBeInTheDocument();
    expect(screen.getAllByText('3 eligible ledger records').length).toBeGreaterThan(0);
    expect(screen.getAllByText('TRY 99,500.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('99500.00')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
  });

  it('selects payment preparation rows and updates the right panel', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Payment draft').length).toBeGreaterThan(0));
    const rows = screen.getAllByRole('button').filter((element) => element.classList.contains('op-table-row'));
    const draftRow = rows.find((row) => row.textContent?.includes('Payment draft'));
    expect(draftRow).toBeTruthy();

    await user.click(draftRow!);

    expect(draftRow).toHaveClass('op-row-selected');
    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getAllByText('TRY 48,000.00').length).toBeGreaterThan(0);
    expect(within(panel).getAllByText('Needs Review').length).toBeGreaterThan(0);
  });

  it('renders the right panel hierarchy from queue-safe fields', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).toBeInTheDocument());

    const panel = screen.getByLabelText('Payment preparation detail panel');
    for (const section of [
      'Summary',
      'Preparation guidance',
      'Next Action',
      'Estimate scope',
    ]) {
      expect(within(panel).getByText(section)).toBeInTheDocument();
    }
    expect(within(panel).queryByText('Missing payment evidence')).not.toBeInTheDocument();
    expect(within(panel).getByText(/Estimate only, not a complete payment quote/)).toBeInTheDocument();
    expect(within(panel).getAllByText('Request preparation').length).toBeGreaterThan(0);
    expect(within(panel).getAllByText('TRY 99,500.00').length).toBeGreaterThan(0);
    expect(within(panel).queryByText('No refund adjustment')).not.toBeInTheDocument();
    expect(within(panel).queryByText('No linked support')).not.toBeInTheDocument();
    expect(within(panel).queryByText('No finance activity recorded yet.')).not.toBeInTheDocument();
    expect(within(panel).queryByText('UNKNOWN')).not.toBeInTheDocument();
    expect(within(panel).queryByText('None loaded')).not.toBeInTheDocument();
    expect(within(panel).queryByText('Not loaded')).not.toBeInTheDocument();
  });

  it('does not expose raw IDs in the queue layer', async () => {
    renderPage();

    await screen.findByRole('heading', { name: 'Payment Preparation' });

    for (const rawValue of [
      '11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
      '33333333-3333-3333-3333-333333333333',
      'batch-draft-raw-11111111',
      'batch-review-raw-22222222',
      'batch-approved-raw-33333333',
      'batch-execution-raw-33333334',
      'batch-paid-raw-44444444',
      'batch-cancelled-raw-55555555',
    ]) {
      expect(screen.queryByText(rawValue)).not.toBeInTheDocument();
    }
  });

  it('filters queue records by workflow tab', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('heading', { name: 'Payment Preparation' });

    await user.click(within(screen.getByLabelText('Payment preparation workflow tabs')).getByRole('button', { name: /Paid/i }));

    expect(screen.getAllByText('Paid').length).toBeGreaterThan(0);
    expect(screen.queryByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).not.toBeInTheDocument();
  });

  it('does not show Waiting as the next action when issues are ready', async () => {
    renderPage();

    await screen.findByRole('heading', { name: 'Payment Preparation' });
    await waitFor(() => expect(screen.getAllByText('Payment draft').length).toBeGreaterThan(0));

    const tableRows = screen.getAllByRole('button').filter((element) => element.classList.contains('op-table-row'));
    const readyIssueRow = tableRows.find((row) => within(row).queryByText('Approved'));
    expect(readyIssueRow).toBeTruthy();
    expect(within(readyIssueRow!).getByText('No action available')).toBeInTheDocument();
    expect(within(readyIssueRow!).queryByText('Waiting')).not.toBeInTheDocument();
    expect(screen.queryByText('None / Ready')).not.toBeInTheDocument();
  });

  it('renders only supported payment actions and hides future payment actions', async () => {
    renderPage();

    await screen.findByText('Preparation estimate', {selector:'.payment-preparation-table strong'});

    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Request preparation' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();

    for (const unsupportedAction of ['Approve Payment', 'Execute Payment', 'Reopen Payment']) {
      expect(screen.queryByRole('button', { name: unsupportedAction })).not.toBeInTheDocument();
      expect(screen.queryByText(unsupportedAction)).not.toBeInTheDocument();
    }
  });

  it('shows Mark Paid only for review batches', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Preparation estimate', {selector:'.payment-preparation-table strong'});
    let panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();

    await selectQueueRow(user, (row) => row.textContent?.includes('Needs Review') ?? false);
    panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);
    panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Mark Paid' })).toBeInTheDocument();

    await selectQueueRow(user, (row) => row.textContent?.includes('Cancelled') ?? false);
    panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();

    await selectQueueRow(user, (row) => {
      const text = row.textContent ?? '';
      return text.includes('Paid') && !text.includes('Mark Paid');
    });
    panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();
  });

  it('prepares a payout batch with confirmation and refetches the queue', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Preparation estimate', {selector:'.payment-preparation-table strong'});
    const initialBatchCalls = listPayoutBatchesMock.mock.calls.length;
    const initialReadinessCalls = getPaymentPreparationReadinessMock.mock.calls.length;

    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Request preparation' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Confirm the exact approved Settlement for preparation.');
    await chooseExactSettlement('yalispor');
    await user.click(within(dialog).getByRole('button', { name: 'Request preparation' }));

    await waitFor(() => expect(preparePayoutBatchMock).toHaveBeenCalledWith('yalispor','settlement-yalispor', expect.any(String)));
    expect(await screen.findByText('Payment batch prepared.')).toBeInTheDocument();
    await waitFor(() => expect(listPayoutBatchesMock.mock.calls.length).toBeGreaterThan(initialBatchCalls));
    await waitFor(() => expect(getPaymentPreparationReadinessMock.mock.calls.length).toBeGreaterThan(initialReadinessCalls));
  });

  it('shows exact R1 refund and debt lineage and requires the declared bank EFT amount', async () => {
    listPayoutBatchesMock.mockResolvedValue([makeBatch({ id: 'r1-review', status: 'review',
      r1OffsetAmount: '200.00', r1RefundOffsetAmount: '200.00', r1DebtOffsetAmount: '0.00',
      r1ApprovedPayable: '1000.00', refundAmount: '0.00', netAmount: '800.00' })]);
    const user = userEvent.setup();
    renderPage();
    await selectQueueRow(user, (row) => row.textContent?.includes('Payment draft') ?? false);
    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(await within(panel).findByText('Verified R1 payment authority')).toBeInTheDocument();
    expect(within(panel).getByText('Additional exact refund offset')).toBeInTheDocument();
    expect(within(panel).getByText('Net bank payment')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));
    enterBankEftTime();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the exact bank EFT amount');
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Actual bank EFT amount (TRY)'),
      { target: { value: '800.00' } });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));
    await waitFor(() => expect(markPayoutBatchPaidMock).toHaveBeenCalledWith('r1-review',
      expect.objectContaining({ eftAmountMinor: 80000 })));
  });

  it('keeps zero-net R1 completion distinct from bank Mark Paid and requires both confirmations', async () => {
    listPayoutBatchesMock.mockResolvedValue([makeBatch({ id: 'r1-zero', status: 'review',
      r1OffsetAmount: '440.00', r1RefundOffsetAmount: '440.00', r1DebtOffsetAmount: '0.00',
      r1ApprovedPayable: '440.00', netAmount: '0.00' })]);
    const user = userEvent.setup();
    renderPage();
    await selectQueueRow(user, (row) => row.textContent?.includes('Payment draft') ?? false);
    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(await within(panel).findByRole('button', { name: 'Complete Cashless Offset' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Complete Cashless Offset' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Complete Cashless' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Written reason');
    await user.type(within(dialog).getByLabelText('Written reason'), 'Verified full offset');
    await user.click(within(dialog).getByLabelText('I confirm no external EFT was sent.'));
    await user.click(within(dialog).getByLabelText('I confirm zero-cash offset completion; this is not a bank payment.'));
    await user.click(within(dialog).getByRole('button', { name: 'Complete Cashless' }));
    await waitFor(() => expect(completeR1CashlessPayoutMock).toHaveBeenCalledWith(
      'r1-zero', 'Verified full offset'));
    expect(markPayoutBatchPaidMock).not.toHaveBeenCalled();
  });

  it('offers existing R1 DRAFT and REVIEW recovery actions while new R1 preparation is disabled', async () => {
    listPayoutBatchesMock.mockResolvedValue([
      makeBatch({ id: 'r1-draft-off', status: 'draft', r1OffsetAmount: '200.00',
        r1ApprovedPayable: '1000.00', netAmount: '800.00' }),
      makeBatch({ id: 'r1-review-off', status: 'review', r1OffsetAmount: '200.00',
        r1ApprovedPayable: '1000.00', netAmount: '800.00' }),
    ]);
    const user = userEvent.setup();
    renderPage();
    const draft = await selectQueueRow(user, (row) => row.textContent?.includes('Mark for Review') ?? false);
    expect(within(draft).getByText('Mark for Review')).toBeInTheDocument();
    let panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Mark for Review' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Cancel Batch' })).toBeInTheDocument();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);
    panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Mark Paid' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Cancel Review (No EFT)' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Written reason'), 'No bank EFT sent');
    await user.click(within(dialog).getByLabelText('I confirm no external EFT was sent.'));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel Review' }));
    await waitFor(() => expect(cancelR1ReviewPayoutMock).toHaveBeenCalledWith('r1-review-off', 'No bank EFT sent'));
    expect(getR1PayoutStatusMock).toHaveBeenCalled();
    expect(preparePayoutBatchMock).not.toHaveBeenCalled();
  });

  it('keeps a standalone correction credit ready after a historical paid payout', async () => {
    const paidBatch = makeBatch({ id: 'historical-paid-batch', status: 'paid', paidAt: '2026-09-01T12:00:00.000Z' });
    listPayoutBatchesMock.mockResolvedValue([paidBatch]);
    getPaymentPreparationReadinessMock.mockResolvedValue({
      ...financeDashboard,
      payoutBatchSummary: {
        ...financeDashboard.payoutBatchSummary,
        eligibleRowCount: 0,
        eligibleCreditCount: 1,
        eligibleCreditAmount: '100.00',
        eligibleNetAmount: '100.00',
        latestBatch: paidBatch,
      },
    });
    renderPage();
    expect(await screen.findByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).toBeInTheDocument();
    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByText('Included Correction Credit').closest('.op-meta-row')).toHaveTextContent('100.00');
    expect(within(panel).getByRole('button', { name: 'Request preparation' })).toBeEnabled();
  });

  it('marks a draft payment batch for review with confirmation', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Payment draft').length).toBeGreaterThan(0));
    const draftRow = screen.getAllByRole('button')
      .filter((element) => element.classList.contains('op-table-row'))
      .find((row) => row.textContent?.includes('Needs Review'));
    expect(draftRow).toBeTruthy();
    await user.click(draftRow!);

    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Mark for Review' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Mark for Review' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('This payment batch will move into Finance review.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark for Review' }));

    await waitFor(() => expect(markPayoutBatchReviewMock).toHaveBeenCalledWith('batch-draft-raw-11111111'));
    expect(await screen.findByText('Payment batch moved to review.')).toBeInTheDocument();
  });

  it('marks a review payment batch paid with optional confirmation evidence', async () => {
    const user = userEvent.setup();
    renderPage();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);

    const initialBatchCalls = listPayoutBatchesMock.mock.calls.length;
    const initialReadinessCalls = getPaymentPreparationReadinessMock.mock.calls.length;
    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Confirm that accounting has completed the EFT outside the application.');
    expect(within(dialog).getByLabelText('Payment reference optional')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Internal note optional')).toBeInTheDocument();

    enterBankEftTime();
    await user.type(within(dialog).getByLabelText('Payment reference optional'), 'EFT-UI-123');
    await user.type(within(dialog).getByLabelText('Internal note optional'), 'Confirmed in bank portal');
    await user.click(within(dialog).getByRole('button', { name: 'Mark Paid' }));

    await waitFor(() => expect(markPayoutBatchPaidMock).toHaveBeenCalledWith('batch-review-raw-22222222', {
      eftDeclaredAt: '2026-07-04T11:30:00+03:00',
      paymentReference: 'EFT-UI-123',
      internalNote: 'Confirmed in bank portal',
    }));
    expect(await screen.findByText('Payment marked paid.')).toBeInTheDocument();
    await waitFor(() => expect(listPayoutBatchesMock.mock.calls.length).toBeGreaterThan(initialBatchCalls));
    await waitFor(() => expect(getPaymentPreparationReadinessMock.mock.calls.length).toBeGreaterThan(initialReadinessCalls));
  });

  it('allows mark paid without payment reference or internal note', async () => {
    const user = userEvent.setup();
    renderPage();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);

    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));
    enterBankEftTime();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));

    await waitFor(() => expect(markPayoutBatchPaidMock).toHaveBeenCalledWith('batch-review-raw-22222222', {
      eftDeclaredAt: '2026-07-04T11:30:00+03:00',
      paymentReference: undefined,
      internalNote: undefined,
    }));
  });

  it('does not send Mark Paid without an explicit bank EFT time and UTC offset', async () => {
    const user = userEvent.setup();
    renderPage();
    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);
    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the bank EFT date, time and explicit UTC offset.');
    expect(markPayoutBatchPaidMock).not.toHaveBeenCalled();
  });

  it('disables mark paid confirmation while pending', async () => {
    const user = userEvent.setup();
    let resolveMarkPaid: (batch: PayoutBatch) => void = () => undefined;
    markPayoutBatchPaidMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMarkPaid = resolve;
    }));
    renderPage();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);

    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));
    enterBankEftTime();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));

    expect(screen.getByRole('button', { name: 'Marking paid...' })).toBeDisabled();
    resolveMarkPaid(makeBatch({
      id: 'batch-review-raw-22222222',
      status: 'paid',
      paidAt: '2026-07-04T11:30:00.000Z',
    }));
    expect(await screen.findByText('Payment marked paid.')).toBeInTheDocument();
  });

  it('shows a safe backend error when mark paid fails', async () => {
    const user = userEvent.setup();
    markPayoutBatchPaidMock.mockRejectedValueOnce(new Error('Only review payout batches can be marked paid.'));
    renderPage();

    await selectQueueRow(user, (row) => row.textContent?.includes('Mark Paid') ?? false);

    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Mark Paid' }));
    enterBankEftTime();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark Paid' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Only review payout batches can be marked paid.');
    expect(screen.queryByText('Payment marked paid.')).not.toBeInTheDocument();
  });

  it('renders paid timeline only from real paid evidence', async () => {
    const user = userEvent.setup();
    renderPage();

    await selectQueueRow(user, (row) => {
      const text = row.textContent ?? '';
      return text.includes('Paid') && !text.includes('Mark Paid');
    });

    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getAllByText('Paid').length).toBeGreaterThan(0);
    expect(await within(panel).findByText('Payment reference: EFT-2026-07-04')).toBeInTheDocument();
    expect(within(panel).queryByText('Marked paid')).not.toBeInTheDocument();
  });

  it('cancels a draft payment batch with confirmation', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Payment draft').length).toBeGreaterThan(0));
    const draftRow = screen.getAllByRole('button')
      .filter((element) => element.classList.contains('op-table-row'))
      .find((row) => row.textContent?.includes('Needs Review'));
    expect(draftRow).toBeTruthy();
    await user.click(draftRow!);

    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByRole('button', { name: 'Cancel Batch' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Cancel Batch' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('This will cancel the selected payment batch.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel Batch' }));

    await waitFor(() => expect(cancelPayoutBatchMock).toHaveBeenCalledWith('batch-draft-raw-11111111'));
    expect(await screen.findByText('Payment batch cancelled.')).toBeInTheDocument();
  });

  it('does not render batch actions when the selected batch state is unsupported', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('heading', { name: 'Payment Preparation' });
    await user.click(within(screen.getByLabelText('Payment preparation workflow tabs')).getByRole('button', { name: /Approved/i }));

    const panel = screen.getByLabelText('Payment preparation detail panel');
    expect(within(panel).getByText('No action available')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Mark for Review' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Cancel Batch' })).not.toBeInTheDocument();
  });

  it('disables payment action confirmation while pending', async () => {
    const user = userEvent.setup();
    let resolvePrepare: (batch: PayoutBatch) => void = () => undefined;
    preparePayoutBatchMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolvePrepare = batch=>resolve({kind:'PAYOUT',batch:{...batch,compatiblePayment:{settlementId:'settlement-yalispor'}} as PayoutBatch});
    }));
    renderPage();

    await screen.findByText('Preparation estimate', {selector:'.payment-preparation-table strong'});
    const panel = screen.getByLabelText('Payment preparation detail panel');
    await user.click(within(panel).getByRole('button', { name: 'Request preparation' }));
    await chooseExactSettlement('yalispor');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Request preparation' }));

    expect(screen.getByRole('button', { name: 'Preparing...' })).toBeDisabled();
    resolvePrepare(makeBatch({ id: 'batch-prepared-raw-77777777', status: 'draft' }));
    expect(await screen.findByText('Payment batch prepared.')).toBeInTheDocument();
  });

  it('requires canonical selection and never loads global ordinary batches', async () => {
    runtimeConfig.apiMode = 'real'; markAuthConfirmed(); act(() => setCurrentVendorId(''));
    renderPage();
    expect(await screen.findByText('Verified Vendor selection required')).toBeInTheDocument();
    expect(listPayoutBatchesMock).not.toHaveBeenCalled();
    expect(getPaymentPreparationReadinessMock).not.toHaveBeenCalled();
    expect(preparePayoutBatchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox',{name:'Vendor',exact:true})).not.toBeInTheDocument();
  });

  it('shows only selected Vendor records and rejects mismatched server batches', async () => {
    const own = makeBatch({ id: 'vendor-a-batch', vendorId: 'yalispor' });
    const other = makeBatch({ id: 'vendor-b-batch', vendorId: 'vendor-b' });
    listPayoutBatchesMock.mockResolvedValueOnce([own, other]);
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
    renderPage();

    expect(await screen.findByText('Payment records do not match the selected Vendor.')).toBeInTheDocument();
    expect(queryQueueRows()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Mark for Review' })).not.toBeInTheDocument();
  });

  it('shows only B batches after switching from A to the B filter', async () => {
    listPayoutBatchesMock.mockImplementation(({ vendorId }) => Promise.resolve(vendorId === 'vendor-b'
      ? [makeBatch({ id: 'vendor-b-batch', vendorId: 'vendor-b', grossAmount: '222.00' })]
      : [makeBatch({ id: 'vendor-a-batch', grossAmount: '111.00' })]));
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    expect(queryQueueRows()[0]).toHaveTextContent('111.00');

    changeVendorFilter('vendor-b');
    expect(queryQueueRows()).toHaveLength(0);
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor B');
    expect(queryQueueRows()[0]).toHaveTextContent('222.00');
    expect(queryQueueRows()[0]).not.toHaveTextContent('111.00');
  });

  it('hides A during B loading and failure without restoring A actions', async () => {
    const pendingB = deferred<PayoutBatch[]>();
    listPayoutBatchesMock.mockImplementation(({ vendorId }) => vendorId === 'vendor-b'
      ? pendingB.promise : Promise.resolve([makeBatch({ id: 'vendor-a-batch' })]));
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));

    changeVendorFilter('vendor-b');
    expect(queryQueueRows()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Mark for Review' })).not.toBeInTheDocument();
    await act(async () => pendingB.reject(new Error('Vendor B unavailable')));
    expect(await screen.findByText('Vendor B unavailable')).toBeInTheDocument();
    expect(queryQueueRows()).toHaveLength(0);
    expect(markPayoutBatchReviewMock).not.toHaveBeenCalled();
  });

  it('ignores late A and B results after a rapid A to B to C switch', async () => {
    const pendingA = deferred<PayoutBatch[]>();
    const pendingB = deferred<PayoutBatch[]>();
    const pendingAReadiness = deferred<FinanceDashboard | null>();
    const pendingBReadiness = deferred<FinanceDashboard | null>();
    listPayoutBatchesMock.mockImplementation(({ vendorId }) => {
      if (vendorId === 'yalispor') return pendingA.promise;
      if (vendorId === 'vendor-b') return pendingB.promise;
      return Promise.resolve([makeBatch({ id: 'vendor-c-batch', vendorId: 'vendor-c', grossAmount: '333.00' })]);
    });
    getPaymentPreparationReadinessMock.mockImplementation(({ vendorId }) => {
      if (vendorId === 'yalispor') return pendingAReadiness.promise;
      if (vendorId === 'vendor-b') return pendingBReadiness.promise;
      return Promise.resolve(null);
    });
    renderPage();
    changeVendorFilter('vendor-b');
    changeVendorFilter('vendor-c');
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor C');

    await act(async () => {
      pendingA.resolve([makeBatch({ id: 'late-a-batch' })]);
      pendingB.resolve([makeBatch({ id: 'late-b-batch', vendorId: 'vendor-b' })]);
      pendingAReadiness.resolve(financeDashboard);
      pendingBReadiness.resolve(financeDashboard);
    });
    expect(queryQueueRows()).toHaveLength(1);
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor C');
    expect(screen.getByLabelText('Payment preparation detail panel')).toHaveTextContent('333.00');
    expect(screen.queryByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).not.toBeInTheDocument();
  });

  it('closes a frozen confirmation when the Vendor or selected batch changes', async () => {
    const user = userEvent.setup();
    listPayoutBatchesMock.mockImplementation(({ vendorId }) => Promise.resolve(vendorId === 'vendor-b'
      ? [makeBatch({ id: 'vendor-b-batch', vendorId: 'vendor-b' })]
      : [makeBatch({ id: 'first-a-batch' }), makeBatch({ id: 'second-a-batch', grossAmount: '222.00' })]));
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(queryQueueRows()).toHaveLength(2));
    await user.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button', { name: 'Mark for Review' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Batch: first-a-batch');
    await user.click(queryQueueRows()[1]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markPayoutBatchReviewMock).not.toHaveBeenCalled();

    await user.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button', { name: 'Mark for Review' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Batch: second-a-batch');
    changeVendorFilter('vendor-b');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor B');
    expect(markPayoutBatchReviewMock).not.toHaveBeenCalled();
  });

  it('keeps a started POST on its original target and ignores its late result after switching Vendors', async () => {
    const user = userEvent.setup();
    const pendingPost = deferred<PayoutBatch>();
    markPayoutBatchReviewMock.mockImplementation(() => pendingPost.promise);
    listPayoutBatchesMock.mockImplementation(({ vendorId }) => Promise.resolve(vendorId === 'vendor-b'
      ? [makeBatch({ id: 'vendor-b-batch', vendorId: 'vendor-b' })]
      : [makeBatch({ id: 'vendor-a-batch' })]));
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    await user.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button', { name: 'Mark for Review' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark for Review' }));
    expect(markPayoutBatchReviewMock).toHaveBeenCalledExactlyOnceWith('vendor-a-batch');

    changeVendorFilter('vendor-b');
    await waitFor(() => expect(queryQueueRows()).toHaveLength(1));
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor B');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button', { name: 'Mark for Review' })).toBeEnabled();
    await act(async () => pendingPost.resolve(makeBatch({ id: 'vendor-a-batch', status: 'review' })));
    expect(markPayoutBatchReviewMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Payment batch moved to review.')).not.toBeInTheDocument();
    expect(queryQueueRows()).toHaveLength(1);
    expect(queryQueueRows()[0]).toHaveTextContent('Vendor B');
  });
});

describe('Correction04 verified canonical payment context', () => {
  beforeEach(() => {
    runtimeConfig.apiMode = 'real'; setCurrentVendorId(''); markAuthConfirmed();
    listPayoutBatchesMock.mockImplementation(async ({vendorId}) => [makeBatch({id:'batch-'+vendorId,vendorId:vendorId!,status:'draft'})]);
    getPaymentPreparationReadinessMock.mockResolvedValue(null);
  });
  async function select(id:string) { await act(async()=>{setCurrentVendorId(id);await verifyAdminVendorSelection(async vendorId=>({vendorId,vendorName:vendorId,status:'active',restricted:false,restrictionReason:null,changedByUserId:null,changedByEmail:null,changedAt:null}),async()=>undefined);}); }
  async function open(action:'prepare'|'mark_paid'|'cancel',id='yalispor') {
    getPaymentPreparationReadinessMock.mockResolvedValue(action==='prepare'?financeDashboard:null);
    listPayoutBatchesMock.mockImplementation(async ({vendorId}) => action==='prepare'?[]:[makeBatch({id:'batch-'+vendorId,vendorId:vendorId!,status:action==='mark_paid'?'review':'draft'})]);
    await select(id); renderPage();
    await waitFor(()=>expect(screen.getByLabelText('Payment preparation detail panel')).toBeInTheDocument());
    fireEvent.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button',{name:action==='prepare'?'Request preparation':action==='mark_paid'?'Mark Paid':'Cancel Batch',exact:true}));
    if(action==='prepare')await chooseExactSettlement(id);
    if(action==='mark_paid')enterBankEftTime();
    return screen.getByRole('dialog');
  }
  it('does not trust stored ID until the existing verifier completes',async()=>{
    setCurrentVendorId('yalispor');renderPage();expect(screen.getByText('Verified Vendor selection required')).toBeInTheDocument();expect(listPayoutBatchesMock).not.toHaveBeenCalled();expect(getR1PayoutStatusMock).not.toHaveBeenCalled();
    await select('yalispor');await screen.findByLabelText('Payment preparation detail panel');expect(listPayoutBatchesMock).toHaveBeenCalledWith(expect.objectContaining({vendorId:'yalispor'}));
  });
  it('keeps global inspection accessible without selection but never resolves globally',async()=>{
    renderPage();fireEvent.click(screen.getByText('Existing preparation failure inspection (all Vendors)'));await screen.findByText('Historical failures across all Vendors.');expect(listPayoutBatchesMock).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Mark Resolved'})).not.toBeInTheDocument();
  });
  it.each(['prepare','mark_paid','cancel'] as const)('rejects stale %s confirmation across A-B-A and permits only exact new B action',async action=>{
    const dialog=await open(action);const label=action==='prepare'?'Request preparation':action==='mark_paid'?'Mark Paid':'Cancel Batch';const old=within(dialog).getByRole('button',{name:label,exact:true});
    act(()=>{setCurrentVendorId('vendor-b');fireEvent.click(old);});
    expect(preparePayoutBatchMock).not.toHaveBeenCalled();expect(markPayoutBatchPaidMock).not.toHaveBeenCalled();expect(cancelPayoutBatchMock).not.toHaveBeenCalled();
    await select('yalispor');await screen.findByLabelText('Payment preparation detail panel');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await select('vendor-b');await screen.findByLabelText('Payment preparation detail panel');fireEvent.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button',{name:label,exact:true}));
    if(action==='prepare')await chooseExactSettlement('vendor-b');
    if(action==='mark_paid')enterBankEftTime();
    const result=makeBatch({id:'batch-vendor-b',vendorId:'vendor-b',status:action==='mark_paid'?'paid':action==='cancel'?'cancelled':'draft'});
    preparePayoutBatchMock.mockResolvedValue({kind:'PAYOUT',batch:{...result,compatiblePayment:{settlementId:'settlement-vendor-b'}} as PayoutBatch});markPayoutBatchPaidMock.mockResolvedValue(result);cancelPayoutBatchMock.mockResolvedValue(result);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:label,exact:true}));
    await waitFor(()=>expect(action==='prepare'?preparePayoutBatchMock:action==='mark_paid'?markPayoutBatchPaidMock:cancelPayoutBatchMock).toHaveBeenCalledTimes(1));
    if(action==='prepare')expect(preparePayoutBatchMock).toHaveBeenCalledWith('vendor-b','settlement-vendor-b',expect.any(String));else expect((action==='mark_paid'?markPayoutBatchPaidMock:cancelPayoutBatchMock).mock.calls[0][0]).toBe('batch-vendor-b');
  });
  it.each(['session','storage'] as const)('invalidates financial confirmations on %s change',async kind=>{
    const dialog=await open('cancel'),button=within(dialog).getByRole('button',{name:'Cancel Batch',exact:true});
    act(()=>{if(kind==='session')clearToken();else {localStorage.removeItem('vendor-dashboard.current-vendor-id');window.dispatchEvent(new StorageEvent('storage',{key:'vendor-dashboard.current-vendor-id',newValue:null}));}fireEvent.click(button);});
    expect(cancelPayoutBatchMock).not.toHaveBeenCalled();expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('rejects foreign readiness latest payment and obligations identities',async()=>{
    await select('yalispor');getPaymentPreparationReadinessMock.mockResolvedValue({...financeDashboard,payoutBatchSummary:{...financeDashboard.payoutBatchSummary!,latestBatch:makeBatch({vendorId:'foreign'})}});getR1PayoutStatusMock.mockResolvedValue({enabled:true});getAdminPayoutOffsetObligationsMock.mockResolvedValue({vendorId:'foreign',currency:'TRY',status:'UNKNOWN',outstandingRefundAmount:null,outstandingDebtAmount:null,reservedRefundAmount:null,reservedDebtAmount:null,availableAfterReservationsRefundAmount:null,availableAfterReservationsDebtAmount:null,reasons:[],writesPerformed:false});renderPage();
    await screen.findByText('Readiness payment does not match the selected Vendor.');expect(queryQueueRows()).toHaveLength(0);expect(screen.queryByRole('button',{name:'Request preparation',exact:true})).not.toBeInTheDocument();
  });
  it('rejects mismatched mutation identity without claiming payment success',async()=>{
    const dialog=await open('cancel');cancelPayoutBatchMock.mockResolvedValue(makeBatch({id:'foreign',vendorId:'foreign',status:'cancelled'}));fireEvent.click(within(dialog).getByRole('button',{name:'Cancel Batch',exact:true}));
    await screen.findByText(/Payment result does not match the confirmed identity/);expect(screen.queryByText('Payment batch cancelled.')).not.toBeInTheDocument();
  });
  it('suppresses an old error after a submitted operation changes context and never replays',async()=>{
    const pending=deferred<PayoutBatch>();cancelPayoutBatchMock.mockReturnValue(pending.promise);const dialog=await open('cancel');fireEvent.click(within(dialog).getByRole('button',{name:'Cancel Batch',exact:true}));await select('vendor-b');await screen.findByLabelText('Payment preparation detail panel');await act(async()=>pending.reject(new Error('old A failure')));expect(screen.queryByText('old A failure')).not.toBeInTheDocument();expect(cancelPayoutBatchMock).toHaveBeenCalledExactlyOnceWith('batch-yalispor');
  });
  it('does not restore delayed readiness through A-B-A or retain old confirmation',async()=>{
    const old=deferred<FinanceDashboard|null>();await select('yalispor');getPaymentPreparationReadinessMock.mockReturnValueOnce(old.promise);renderPage();await waitFor(()=>expect(getPaymentPreparationReadinessMock).toHaveBeenCalled());await select('vendor-b');await screen.findByLabelText('Payment preparation detail panel');await select('yalispor');await screen.findByLabelText('Payment preparation detail panel');await act(async()=>old.resolve(financeDashboard));expect(screen.queryByText('Preparation estimate', {selector:'.payment-preparation-table strong'})).not.toBeInTheDocument();expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('invalidates confirmation when the exact payment snapshot changes during refresh',async()=>{
    await select('yalispor');const client=renderPage();await screen.findByLabelText('Payment preparation detail panel');fireEvent.click(within(screen.getByLabelText('Payment preparation detail panel')).getByRole('button',{name:'Cancel Batch',exact:true}));expect(screen.getByRole('dialog')).toHaveTextContent('batch-yalispor');
    listPayoutBatchesMock.mockResolvedValue([makeBatch({id:'batch-yalispor',netAmount:'99.00',updatedAt:'2026-07-02T10:00:00Z'})]);await act(async()=>{await client.invalidateQueries();});await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(cancelPayoutBatchMock).not.toHaveBeenCalled();
  });
  it('uses actual payment wrappers with explicit Vendor and exact action IDs without new parameters',async()=>{
    await select('yalispor');const api=await vi.importActual<typeof import('../features/finance/paymentPreparationApi')>('../features/finance/paymentPreparationApi');const {setCsrfToken,clearCsrfToken}=await import('../lib/api-client');setCsrfToken('synthetic-only');const calls:Array<{url:string;init:RequestInit}>=[];
    vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init:RequestInit={})=>{calls.push({url:String(input),init});return new Response(JSON.stringify(makeBatch({})),{status:200,headers:{'Content-Type':'application/json'}});}));
    try{await api.listPayoutBatches({vendorId:'yalispor'});await api.getAdminPayoutOffsetObligations('yalispor');await api.preparePayoutBatch('yalispor','settlement-yalispor','stable-request');await api.markPayoutBatchReview('exact-payout');await api.markPayoutBatchPaid('exact-payout',{eftDeclaredAt:'2026-07-04T11:30:00+03:00',paymentReference:'exact-reference'});await api.cancelPayoutBatch('exact-payout');await api.cancelR1ReviewPayout('r1-payout','Existing reason');await api.completeR1CashlessPayout('cashless-payout','Existing reason');await api.listPayoutPreparationFailures({vendorId:'yalispor',cursor:'opaque'});await api.getPayoutPreparationFailure('exact-failure','yalispor');await api.resolvePayoutPreparationFailure('exact-failure','Investigated');
      expect(calls).toHaveLength(11);expect(calls[0].url).toContain('vendorId=yalispor');expect(calls[1].url).toContain('/r1-payout-obligations/yalispor');expect(JSON.parse(String(calls[2].init.body))).toEqual({vendorId:'yalispor',settlementId:'settlement-yalispor',requestId:'stable-request'});expect(calls[4].url).toContain('/exact-payout/mark-paid');expect(JSON.parse(String(calls[4].init.body))).toMatchObject({eftDeclaredAt:'2026-07-04T11:30:00+03:00',paymentReference:'exact-reference'});expect(JSON.parse(String(calls[6].init.body))).toEqual({reason:'Existing reason',confirmEftNotSent:true});expect(JSON.parse(String(calls[7].init.body))).toEqual({reason:'Existing reason',confirmEftNotSent:true,confirmCashlessCompletion:true});expect(calls[8].url).toContain('vendorId=yalispor');expect(calls[8].url).toContain('cursor=opaque');expect(calls[9].url).toContain('/exact-failure?vendorId=yalispor');expect(JSON.parse(String(calls[10].init.body))).toEqual({reason:'Investigated'});
    }finally{vi.unstubAllGlobals();clearCsrfToken();}
  });

  it('finishes selected failure loading through Strict Mode effect replay and A-B-A',async()=>{
    await select('yalispor');renderPage(true);const area=()=>screen.getByLabelText('Selected Vendor payment working area');await within(area()).findByText('No recorded preparation failures in this scope.');await select('vendor-b');await within(area()).findByText('No recorded preparation failures in this scope.');await select('yalispor');await within(area()).findByText('No recorded preparation failures in this scope.');expect(within(area()).queryByText('Loading preparation failures…')).not.toBeInTheDocument();
  });

});
it('R03B Ready counts within50, failed Next retains page and retries to every older Payout',async()=>{
 const rows=Array.from({length:101},(_,i)=>makeBatch({id:'r03-'+String(i).padStart(3,'0'),status:'draft',vendorId:'yalispor'}));listPayoutBatchesMock.mockResolvedValue(rows);renderPage();await waitFor(()=>expect(getQueueRows()).toHaveLength(50));expect(screen.getByText(/102 matching \/ 102 authorized/)).toBeVisible();const api=await import('../features/finance/paymentPreparationApi');vi.mocked(api.listPayoutHistory).mockRejectedValueOnce(new Error('Synthetic Next failed'));fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));await screen.findByText(/confirmed page remains visible/);expect(getQueueRows()).toHaveLength(50);expect(screen.getByRole('button',{name:'Previous',exact:true})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Retry page'}));await waitFor(()=>expect(getQueueRows()).toHaveLength(50));await waitFor(()=>expect(screen.getByRole('button',{name:'Next',exact:true})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));await waitFor(()=>expect(getQueueRows()).toHaveLength(2));expect(screen.getByRole('button',{name:'Next',exact:true})).toBeDisabled();fireEvent.click(getQueueRows()[1]);await screen.findByRole('button',{name:'Mark for Review',exact:true});expect(preparePayoutBatchMock).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Previous',exact:true}));await waitFor(()=>expect(getQueueRows()).toHaveLength(50));
});

for(const zone of ['Europe/Istanbul','UTC','America/Los_Angeles'])it(`WP6 preserves literal UTC preparation month labels in ${zone}`,()=>{const old=process.env.TZ;process.env.TZ=zone;try{expect(getPaymentPeriodLabel('2026-03')).toBe('Mar 2026');expect(getPaymentPeriodLabel('2027-01')).toBe('Jan 2027');expect(getPaymentPeriodLabel('current')).toBe('Current estimate');}finally{process.env.TZ=old;}});

it('WP7 discovers an independent ledger estimate after a PAID Payout without warning or historical gross leakage',async()=>{
 const prior=makeBatch({id:'older-paid',status:'paid',netAmount:'500.00'});
 getPaymentPreparationReadinessMock.mockResolvedValue({...financeDashboard,summary:{...financeDashboard.summary,grossSales:'1000.00'},payoutBatchSummary:{...financeDashboard.payoutBatchSummary!,eligibleRowCount:1,eligibleCreditCount:0,eligibleNetAmount:'500.00',netEligibleAfterDebtOffset:'500.00',blockedRowCount:350,latestBatch:prior}});
 renderPage();await screen.findByText('Preparation estimate',{selector:'.payment-preparation-table strong'});
 const panel=screen.getByLabelText('Payment preparation detail panel');expect(panel).toHaveTextContent('Ledger / Credit net estimate');expect(panel).toHaveTextContent('TRY 500.00');expect(panel).not.toHaveTextContent('TRY 1,000.00');expect(panel).not.toHaveTextContent('Missing payment evidence');expect(panel).not.toHaveTextContent('No blockers');expect(within(panel).getByRole('button',{name:'Request preparation'})).toBeEnabled();
 const row=screen.getByText('Preparation estimate',{selector:'.payment-preparation-table strong'}).closest('.op-table-row');expect(row).toHaveTextContent('Current estimate — no persisted Payout date');
});
