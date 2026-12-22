import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminScheduledSettlementsPage } from './AdminScheduledSettlementsPage';
import type {
  SettlementScheduleAutoDraftJobStatusResponse,
  SettlementScheduleCreateDraftsResponse,
  SettlementScheduleDryRunResponse,
  SettlementReplacementAssessmentResponse,
  SettlementReplacementDraftResponse,
} from '../lib/api/contracts';

const context = vi.hoisted(() => ({ id: 'yalispor', live: 'yalispor', sessionReady: true,
  email: 'synthetic-admin@example.test', vendor: new Set<() => void>(), session: new Set<() => void>() }));
vi.mock('../lib/auth', () => ({ getCurrentVendorContext: () => ({ vendorId: context.live }),
  onVendorChange: (f: () => void) => { context.vendor.add(f); return () => context.vendor.delete(f); },
  onSessionReset: (f: () => void) => { context.session.add(f); return () => context.session.delete(f); } }));
vi.mock('../lib/appReadiness', () => ({ useAppReadiness: () => ({
  status: context.id ? 'ready' : 'missing_vendor_context', sessionReady: context.sessionReady,
  ready: context.sessionReady && Boolean(context.id), vendorReady: Boolean(context.id), unauthorized: false,
  currentUser: { role: 'admin', email: context.email },
  currentVendor: { vendorId: context.id, vendorName: context.id },
}) }));
function changeVendor(id: string, kind: 'vendor' | 'session' | 'storage' = 'vendor') {
  act(() => { context.id = id; context.live = id;
    for (const f of kind === 'session' ? context.session : context.vendor) f();
    if (kind === 'storage') window.dispatchEvent(new StorageEvent('storage', { key: 'vendor-dashboard.current-vendor-id' }));
  });
}
function selectedFixture(response: SettlementScheduleDryRunResponse, vendorId = context.id): SettlementScheduleDryRunResponse {
  const vendors = response.vendors.filter(row => row.vendorId === vendorId);
  return { ...response, vendors, summary: { vendorsChecked: vendors.length,
    dueVendors: vendors.filter(row => row.due).length,
    autoDraftEligibleVendors: vendors.filter(row => row.canCreateDraft).length,
    totalEligibleLineCount: vendors.reduce((sum, row) => sum + row.eligibleLineCount, 0),
    totalNetPayableMinor: vendors.reduce((sum, row) => sum + row.netPayableMinor, 0),
  } };
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }

const getSettlementScheduleDryRunMock = vi.fn<(input?: unknown) => Promise<SettlementScheduleDryRunResponse>>();
const createSettlementScheduleDraftsMock = vi.fn<(input?: unknown) => Promise<SettlementScheduleCreateDraftsResponse>>();
const getSettlementScheduleAutoDraftJobStatusMock = vi.fn<() => Promise<SettlementScheduleAutoDraftJobStatusResponse>>();
const getHistoryMock=vi.fn();const getHistoryDetailMock=vi.fn();const getHistoryEvidenceMock=vi.fn();
const getReplacementAssessmentMock = vi.fn<(originalId: string, vendorId: string) => Promise<SettlementReplacementAssessmentResponse>>();
const createReplacementDraftMock = vi.fn<(originalId: string, input: unknown) => Promise<SettlementReplacementDraftResponse>>();

vi.mock('../features/finance/api', async () => {
  const actual = await vi.importActual<typeof import('../features/finance/api')>('../features/finance/api');
  return {
    ...actual,
    getScheduledJobHistory:(...args:unknown[])=>getHistoryMock(...args),
    getScheduledJobHistoryDetail:(...args:unknown[])=>getHistoryDetailMock(...args),
    getScheduledJobEvidence:(...args:unknown[])=>getHistoryEvidenceMock(...args),
    getSettlementScheduleDryRun: (input: unknown) => getSettlementScheduleDryRunMock(input),
    createSettlementScheduleDrafts: (input: unknown) => createSettlementScheduleDraftsMock(input as never),
    getSettlementScheduleAutoDraftJobStatus: () => getSettlementScheduleAutoDraftJobStatusMock(),
    getSettlementReplacementAssessment: (originalId: string, vendorId: string) => getReplacementAssessmentMock(originalId, vendorId),
    createSettlementReplacementDraft: (originalId: string, input: unknown) => createReplacementDraftMock(originalId, input),
  };
});

const dryRunResponse: SettlementScheduleDryRunResponse = {
  ok: true,
  writesPerformed: false,
  runDate: '2026-06-24',
  periodEnd: '2026-06-24T23:59:59.999Z',
  scheduledDraftCreationAllowed: true,
  scheduledDraftAvailableAt: '2026-06-25T00:00:00.000Z',
  summary: {
    vendorsChecked: 5,
    dueVendors: 4,
    autoDraftEligibleVendors: 1,
    totalEligibleLineCount: 3,
    totalNetPayableMinor: 8334348,
  },
  vendors: [
    {
      vendorId: 'yalispor',
      vendorName: 'Yalı Spor',
      due: true,
      dueReason: 'Weekly WEDNESDAY run is due.',
      state: 'READY',
      scheduledCycleKey: 'scheduled-settlement:yalispor:2026-06-24',
      existingSettlementApprovalId: null,
      existingSettlementApprovalStatus: null,
      schedule: {
        settlementDelayDays: 21,
        settlementFrequencyType: 'WEEKLY',
        weeklySettlementDay: 'WEDNESDAY',
        autoSettlementDraftEnabled: true,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
      },
      eligibleLineCount: 2,
      excludedActiveApprovalRowCount: 0,
      netPayableMinor: 623036,
      pendingRefundAdjustmentCount: 2,
      pendingRefundAdjustmentTotalMinor: 972654,
      netAfterPendingRefundAdjustmentsMinor: -349618,
      canCreateDraft: true,
      blockedReason: null,
      warnings: [],
    },
    {
      vendorId: 'sporjinal',
      vendorName: 'Sporjinal',
      due: false,
      dueReason: 'Configured settlement weekday is FRIDAY; run date is WEDNESDAY.',
      state: 'NOT_DUE',
      scheduledCycleKey: 'scheduled-settlement:sporjinal:2026-06-24',
      existingSettlementApprovalId: null,
      existingSettlementApprovalStatus: null,
      schedule: {
        settlementDelayDays: 14,
        settlementFrequencyType: 'BIWEEKLY',
        weeklySettlementDay: 'FRIDAY',
        autoSettlementDraftEnabled: true,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
      },
      eligibleLineCount: 4,
      excludedActiveApprovalRowCount: 0,
      netPayableMinor: 120000,
      pendingRefundAdjustmentCount: 0,
      pendingRefundAdjustmentTotalMinor: 0,
      netAfterPendingRefundAdjustmentsMinor: 120000,
      canCreateDraft: false,
      blockedReason: 'Configured settlement weekday is FRIDAY; run date is WEDNESDAY.',
      warnings: [],
    },
    {
      vendorId: 'disabled-vendor',
      vendorName: 'Disabled Vendor',
      due: true,
      dueReason: 'Weekly WEDNESDAY run is due.',
      state: 'AUTO_DRAFT_DISABLED',
      scheduledCycleKey: 'scheduled-settlement:disabled-vendor:2026-06-24',
      existingSettlementApprovalId: null,
      existingSettlementApprovalStatus: null,
      schedule: {
        settlementDelayDays: 21,
        settlementFrequencyType: 'WEEKLY',
        weeklySettlementDay: 'WEDNESDAY',
        autoSettlementDraftEnabled: false,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
      },
      eligibleLineCount: 1,
      excludedActiveApprovalRowCount: 0,
      netPayableMinor: 75000,
      pendingRefundAdjustmentCount: 0,
      pendingRefundAdjustmentTotalMinor: 0,
      netAfterPendingRefundAdjustmentsMinor: 75000,
      canCreateDraft: false,
      blockedReason: 'Auto settlement draft is disabled for this vendor.',
      warnings: [],
    },
    {
      vendorId: 'empty-vendor',
      vendorName: 'Empty Vendor',
      due: true,
      dueReason: 'Weekly WEDNESDAY run is due.',
      state: 'NO_ELIGIBLE_ROWS',
      scheduledCycleKey: 'scheduled-settlement:empty-vendor:2026-06-24',
      existingSettlementApprovalId: null,
      existingSettlementApprovalStatus: null,
      schedule: {
        settlementDelayDays: 21,
        settlementFrequencyType: 'WEEKLY',
        weeklySettlementDay: 'WEDNESDAY',
        autoSettlementDraftEnabled: true,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
      },
      eligibleLineCount: 0,
      excludedActiveApprovalRowCount: 0,
      netPayableMinor: 0,
      pendingRefundAdjustmentCount: 0,
      pendingRefundAdjustmentTotalMinor: 0,
      netAfterPendingRefundAdjustmentsMinor: 0,
      canCreateDraft: false,
      blockedReason: 'No eligible settlement rows are available for auto draft.',
      warnings: [],
    },
    {
      vendorId: 'draft-vendor',
      vendorName: 'Draft Vendor',
      due: true,
      dueReason: 'Weekly WEDNESDAY run is due.',
      state: 'DRAFT_EXISTS',
      scheduledCycleKey: 'scheduled-settlement:draft-vendor:2026-06-24',
      existingSettlementApprovalId: 'approval-existing-draft',
      existingSettlementApprovalStatus: 'draft',
      schedule: {
        settlementDelayDays: 21,
        settlementFrequencyType: 'WEEKLY',
        weeklySettlementDay: 'WEDNESDAY',
        autoSettlementDraftEnabled: true,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
      },
      eligibleLineCount: 1,
      excludedActiveApprovalRowCount: 2,
      netPayableMinor: 50000,
      pendingRefundAdjustmentCount: 0,
      pendingRefundAdjustmentTotalMinor: 0,
      netAfterPendingRefundAdjustmentsMinor: 50000,
      canCreateDraft: false,
      blockedReason: 'Settlement rows are already locked in an active approval.',
      warnings: [],
    },
  ],
  notes: [
    'Dry run is read-only and reuses settlement approval preview eligibility.',
    'Phase 4A creates drafts only; approval, Logo invoicing, and payout execution are not automated.',
  ],
};

const autoDraftJobStatus: SettlementScheduleAutoDraftJobStatusResponse = {
  ok: true,
  writesPerformed: false,
  enabled: true,
  dryRun: true,
  mode: 'DRY_RUN',
  lastRun: {
    id: 'job-run-1',
    runDate: '2026-06-17',
    status: 'COMPLETED',
    writesPerformed: false,
    createdDraftCount: 0,
    skippedCount: 1,
    blockedCount: 0,
    startedAt: '2026-06-17T01:00:00.000Z',
    finishedAt: '2026-06-17T01:00:02.000Z',
  },
  notes: [
    'Scheduled settlement auto-draft job creates draft settlement approvals only.',
    'Dry-run mode is enabled; job trigger will not create drafts.',
  ],
};

function renderPage() {
  return render(
    <MemoryRouter>
      <AdminScheduledSettlementsPage />
    </MemoryRouter>,
  );
}

const cancelledVendor = {
  ...dryRunResponse.vendors[0], state: 'BLOCKED' as const, canCreateDraft: false,
  existingSettlementApprovalId: 'original-cancelled', existingSettlementApprovalStatus: 'cancelled' as const,
  blockedReason: 'Cancelled scheduled settlement cycle requires controlled replacement.',
};
const eligibleReplacement: SettlementReplacementAssessmentResponse = {
  outcome: 'ELIGIBLE', writesPerformed: false, safeForAdminConsideration: true,
  originalSettlementApprovalId: 'original-cancelled', vendorId: 'yalispor',
  originalCutoff: '2026-06-24T23:59:59.999Z', cancellationProvenance: 'VERIFIED_DRAFT',
  replacementLineage: 'CLEAR', refundEvidence: [], blockers: [], unknowns: [], existingReplacement: null,
};

describe('AdminScheduledSettlementsPage', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-24T12:00:00Z'));
    context.id = 'yalispor'; context.live = 'yalispor'; context.sessionReady = true;
    context.email = 'synthetic-admin@example.test';
    getSettlementScheduleDryRunMock.mockReset();
    createSettlementScheduleDraftsMock.mockReset();
    getHistoryMock.mockReset().mockResolvedValue({readOnly:true,asOf:'2024-01-01',records:[],coverage:{available:true,totalRecords:0,returnedRecords:0,pageSize:50,hasNextPage:false,nextCursor:null}});
    getHistoryDetailMock.mockReset();getHistoryEvidenceMock.mockReset();
    getSettlementScheduleAutoDraftJobStatusMock.mockReset();
    getReplacementAssessmentMock.mockReset();
    createReplacementDraftMock.mockReset();
    getSettlementScheduleDryRunMock.mockImplementation(async (input) => selectedFixture(dryRunResponse, (input as {vendorId: string}).vendorId));
    getSettlementScheduleAutoDraftJobStatusMock.mockResolvedValue(autoDraftJobStatus);
    createSettlementScheduleDraftsMock.mockResolvedValue({
      ok: true,
      writesPerformed: true,
      runDate: '2026-06-24',
      periodEnd: '2026-06-24T23:59:59.999Z',
      summary: {
        vendorsChecked: 1,
        dueVendors: 1,
        created: 1,
        skipped: 0,
        failed: 0,
      },
      createdDrafts: [
        {
          vendorId: 'yalispor',
          settlementApprovalId: 'approval-yalispor-draft',
          status: 'draft',
          lineCount: 2,
          netPayableMinor: 623036,
        },
      ],
      skipped: [],
      failed: [],
      dryRun: selectedFixture(dryRunResponse),
    });
  });

  it('renders scheduled settlements as an operational queue with workflow tabs, filters, table, and right panel', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Scheduled Settlements' })).toBeInTheDocument();
    expect(screen.getByText('Review scheduled settlement preparation for the selected Vendor.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Scheduled settlement summary')).not.toBeInTheDocument();
    expect(screen.queryByText('Candidate Builder')).not.toBeInTheDocument();
    expect(screen.queryByText('Current Candidate Preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run Dry Run' })).not.toBeInTheDocument();
    expect(screen.getByText('ADMIN FINANCE')).toBeInTheDocument();
    const filterActions = within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Scheduled settlement actions');
    expect(within(filterActions).getByRole('button', { name: 'Preview Schedule' })).toBeInTheDocument();
    expect(within(filterActions).getByRole('button', { name: 'Create Scheduled Drafts' })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Search')).toBeInTheDocument();

    const tabs = screen.getByLabelText('Scheduled settlement workflow tabs');
    expect(within(tabs).getByRole('button', { name: /All1/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /Due Today1/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /Ready1/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /Blocked0/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /In Review0/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /Not Due0/i })).toBeInTheDocument();

    expect(screen.getByRole('columnheader', { name: 'Vendor' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Schedule' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Amount' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Issues' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Next Action' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Updated' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Action' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();

    expect(screen.getAllByText('Yalı Spor').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ready').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Create Draft').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refund').length).toBeGreaterThan(0);
    expect(screen.queryByText('Sporjinal')).not.toBeInTheDocument();

    const panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByText('Summary')).toBeInTheDocument();
    expect(within(panel).getByText('Next Action')).toBeInTheDocument();
    expect(within(panel).getByText('Payment Impact')).toBeInTheDocument();
    expect(within(panel).getByText('Related Records')).toBeInTheDocument();
    expect(within(panel).getByText('Timeline')).toBeInTheDocument();
  });

  it('separates JobRun status, current settlement status, and unknown provenance', async () => {
    getSettlementScheduleAutoDraftJobStatusMock.mockResolvedValue({
      ...autoDraftJobStatus,
      lastRun: { ...autoDraftJobStatus.lastRun!, status: 'FAILED' },
      evidence: {
        runDate: '2026-06-17', recordsTruncated: false, createdClaimsAvailable: false,
        jobOutcomeMetadataComplete: true, jobOutcomesTruncated: false, jobError: 'Previous job failed.',
        jobVendorOutcomes: [{ vendorId: 'vendor-c', state: 'FAILED', reason: 'Write failed.' }],
        settlements: [{
          id: 'manual-draft', vendorId: 'vendor-a', scheduledCycleKey: 'scheduled-settlement:vendor-a:2026-06-17',
          status: 'CANCELLED', cycleAligned: true, jobProvenance: 'UNKNOWN', lineCount: 1,
          sourceLines: [{ id: 'line-a', financeLedgerEntryId: 'ledger-a', lineType: 'SALE' }],
          sourceLinesTruncated: false,
        }],
        jobCreatedClaims: [{ vendorId: 'vendor-b', settlementApprovalId: 'missing-draft', evidence: 'MISSING_OR_UNLISTED' }],
        notes: ['Cycle-matched settlement records alone do not establish which execution path created them.'],
      },
    });
    renderPage();
    const evidence = await screen.findByLabelText('Last scheduled job evidence');
    expect(within(evidence).getByText(/Job execution: Failed/)).toBeInTheDocument();
    expect(within(evidence).getByText(/Cancelled · 1 source line/)).toBeInTheDocument();
    expect(within(evidence).getByText('Job origin UNKNOWN')).toBeInTheDocument();
    expect(within(evidence).getByText(/Recorded job error: Previous job failed/)).toBeInTheDocument();
    expect(within(evidence).getByText(/Job record · vendor-c · FAILED: Write failed/)).toBeInTheDocument();
    expect(within(evidence).getByText(/settlement evidence UNKNOWN; manual investigation required/)).toBeInTheDocument();
    expect(within(evidence).getByText(/ledger ledger-a/)).toBeInTheDocument();
    expect(within(evidence).queryByText(/Automatically recovered/)).not.toBeInTheDocument();
  });

  it('filters only selected Vendor schedule state without revealing other Vendors', async () => {
    const user = userEvent.setup(); renderPage(); await screen.findAllByText('Yalı Spor');
    await user.click(screen.getByRole('button', { name: /Blocked0/i }));
    expect(screen.queryByRole('button', { name: 'Create Draft' })).not.toBeInTheDocument();
    for (const row of dryRunResponse.vendors.slice(1)) {
      changeVendor(row.vendorId);
      if (row.state === 'NOT_DUE' || row.state === 'DRAFT_EXISTS') await user.click(await screen.findByRole('button', { name: 'Show all schedules' }));
      await screen.findAllByText(row.vendorName!);
      const area = screen.getByLabelText('Selected Vendor scheduled working area');
      expect(within(area).queryByText('Yalı Spor')).not.toBeInTheDocument();
      expect(within(area).queryByRole('button', { name: 'Create Scheduled Drafts' }) ?? screen.getByRole('button', { name: 'Create Scheduled Drafts' })).toBeDisabled();
    }
  });

  it('shows the exact deduction-scope blocker in the Admin detail panel', async () => {
    const reason = 'A pending Financial Correction deduction requires a vendor-wide settlement draft.';
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({
      ...dryRunResponse,
      summary: { ...dryRunResponse.summary, autoDraftEligibleVendors: 0 },
      vendors: dryRunResponse.vendors.map((vendor, index) => index === 0
        ? { ...vendor, state: 'BLOCKED', preview: null, canCreateDraft: false, blockedReason: reason,
            eligibleLineCount: 0, netPayableMinor: 0 }
        : vendor),
    }));
    renderPage();
    await screen.findAllByText('Yalı Spor');
    const panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByText(reason)).toBeInTheDocument();
    expect(within(panel).getByText('Not evaluated')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Create Scheduled Drafts' })).not.toBeInTheDocument();
  });

  it('keeps selected not-due rows informational without a foreign queue', async () => {
    context.id = context.live = dryRunResponse.vendors[1].vendorId;
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: 'Show all schedules' }));
    expect(screen.getAllByText('Sporjinal').length).toBeGreaterThan(0);
    expect(screen.queryByText('Yalı Spor')).not.toBeInTheDocument();
    const panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByText('This vendor is not scheduled for the selected settlement run.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
  });

  it('selects the scoped row and preserves disabled schedule detail', async () => {
    context.id = context.live = dryRunResponse.vendors[2].vendorId;
    const user = userEvent.setup(); renderPage();
    await screen.findAllByText('Disabled Vendor');
    const row = screen.getAllByRole('button').find(element => element.classList.contains('op-table-row'))!;
    await user.click(row); expect(row).toHaveClass('op-row-selected');
    const panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByText('Auto settlement draft is disabled for this vendor.')).toBeInTheDocument();
  });

  it('shows only one highest-priority issue badge per vendor row', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await screen.findAllByText('Yalı Spor');
    await user.click(screen.getByRole('button', { name: /All1/i }));

    const issueLists = container.querySelectorAll('.scheduled-settlements-table .settlement-review-issue-list');
    expect(issueLists.length).toBeGreaterThan(0);
    issueLists.forEach((list) => {
      expect(list.querySelectorAll('.op-badge')).toHaveLength(1);
    });
  });

  it('shows selected operational empty state without defaulting to another Vendor', async () => {
    context.id = context.live = dryRunResponse.vendors[1].vendorId;
    const user = userEvent.setup(); renderPage();
    expect(await screen.findByText('Nothing requires settlement preparation today.')).toBeInTheDocument();
    expect(screen.getByText('The selected Vendor is not due or already prepared.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all schedules' }));
    expect(screen.getAllByText('Sporjinal').length).toBeGreaterThan(0);
    expect(screen.queryByText('Draft Vendor')).not.toBeInTheDocument();
  });

  it('moves run notes and scheduler diagnostics into a collapsed advanced details area', async () => {
    renderPage();

    await screen.findAllByText('Yalı Spor');
    expect(screen.getByLabelText('System-wide scheduled job inspection')).toBeInTheDocument();
    const advancedDetails = screen.getByLabelText('Advanced run details');
    expect(advancedDetails).not.toHaveAttribute('open');
    expect(screen.getByText('Advanced run details')).toBeInTheDocument();
    expect(within(advancedDetails).getByText('Run Notes')).not.toBeVisible();
    expect(within(advancedDetails).getByText('Cycle key')).not.toBeVisible();
    expect(screen.getByText('Phase 4A creates drafts only; approval, Logo invoicing, and payout execution are not automated.')).not.toBeVisible();
  });

  it('previews the schedule with the dry-run service and shows success feedback', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText('Yalı Spor');
    getSettlementScheduleDryRunMock.mockClear();

    const runDateInput = screen.getByLabelText('Run date') as HTMLInputElement;
    const filterActions = within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Scheduled settlement actions');
    await user.click(within(filterActions).getByRole('button', { name: 'Preview Schedule' }));

    await waitFor(() => expect(getSettlementScheduleDryRunMock).toHaveBeenCalledWith(
      expect.objectContaining({ runDate: runDateInput.value, vendorId: 'yalispor' }),
    ));
    expect(await screen.findByText('Schedule preview updated.')).toBeInTheDocument();
  });

  it('disables Preview Schedule while dry-run preview is pending', async () => {
    const user = userEvent.setup();
    let resolvePreview: (response: SettlementScheduleDryRunResponse) => void = () => undefined;
    getSettlementScheduleDryRunMock
      .mockReset()
      .mockResolvedValueOnce(selectedFixture(dryRunResponse))
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolvePreview = resolve;
      }));

    renderPage();

    await screen.findAllByText('Yalı Spor');
    const filterActions = within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Scheduled settlement actions');
    await user.click(within(filterActions).getByRole('button', { name: 'Preview Schedule' }));

    expect(within(filterActions).getByRole('button', { name: 'Previewing...' })).toBeDisabled();

    resolvePreview(selectedFixture(dryRunResponse));
    expect(await screen.findByText('Schedule preview updated.')).toBeInTheDocument();
  });

  it('does not expose the scheduled auto draft job action in this phase', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText('Yalı Spor');
    await user.click(screen.getByText('Advanced run details'));

    const advancedDetails = screen.getByLabelText('Advanced run details');
    expect(within(advancedDetails).queryByLabelText('Scheduled auto draft job')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run Auto Draft Job' })).not.toBeInTheDocument();
    expect(screen.queryByText('Scheduled Auto Draft Job')).not.toBeInTheDocument();
  });

  it('disables draft creation when no vendors are ready for draft', async () => {
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({
      ...dryRunResponse,
      summary: {
        ...dryRunResponse.summary,
        autoDraftEligibleVendors: 0,
      },
      vendors: dryRunResponse.vendors.map((vendor) => ({
        ...vendor,
        state: vendor.existingSettlementApprovalId ? vendor.state : 'NO_ELIGIBLE_ROWS',
        canCreateDraft: false,
        blockedReason: vendor.blockedReason ?? 'No eligible settlement rows are available for auto draft.',
      })),
    }));

    renderPage();

    await screen.findAllByText('Yalı Spor');
    expect(screen.getByRole('button', { name: 'Create Scheduled Drafts' })).toBeDisabled();
  });

  it('shows READY candidates without offering creation before the server UTC boundary', async () => {
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({
      ...dryRunResponse,
      scheduledDraftCreationAllowed: false,
    }));
    renderPage();

    await screen.findAllByText('Yalı Spor');
    expect(screen.getByText(/Preview readiness is not creation permission/)).toHaveTextContent(
      '2026-06-25T00:00:00.000Z',
    );
    expect(screen.getAllByRole('button', { name: 'Create Scheduled Drafts' })).toHaveLength(2);
    for (const button of screen.getAllByRole('button', { name: 'Create Scheduled Drafts' })) {
      expect(button).toBeDisabled();
    }
    expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
  });

  it('shows state-based actions for the selected schedule', async () => {
    const user = userEvent.setup(); renderPage(); await screen.findAllByText('Yalı Spor');
    expect(within(screen.getByLabelText('Scheduled settlement detail panel')).getByRole('button', { name: 'Create Scheduled Drafts' })).toBeInTheDocument();
    changeVendor(dryRunResponse.vendors[1].vendorId);
    await user.click(await screen.findByRole('button', { name: 'Show all schedules' }));
    let panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByRole('button', { name: 'Preview Schedule' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Create Scheduled Drafts' })).not.toBeInTheDocument();
    changeVendor(dryRunResponse.vendors[4].vendorId);
    await user.click(await screen.findByRole('button', { name: 'Show all schedules' }));
    await screen.findAllByText('Draft Vendor'); panel = screen.getByLabelText('Scheduled settlement detail panel');
    expect(within(panel).getByText('No action available')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Create Scheduled Drafts' })).not.toBeInTheDocument();
  });

  it('requires confirmation before creating drafts and posts to the existing scheduled drafts endpoint client', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText('Ready');
    getSettlementScheduleAutoDraftJobStatusMock.mockClear();
    const filterActions = within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Scheduled settlement actions');
    await user.click(within(filterActions).getByRole('button', { name: 'Create Scheduled Drafts' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Create scheduled drafts for yalispor?');
    expect(screen.getByRole('dialog')).toHaveTextContent('This will create settlement drafts only for yalispor in the selected run date.');

    await user.click(screen.getByLabelText('I understand this creates drafts only for yalispor in the selected run date.'));
    await user.click(screen.getByRole('button', { name: 'Create drafts' }));

    await waitFor(() => expect(createSettlementScheduleDraftsMock).toHaveBeenCalledWith(
      expect.objectContaining({ confirmAutoSettlementDrafts: true, vendorId: 'yalispor', runDate: '2026-06-24' }),
    ));
    expect(await screen.findByText('Scheduled settlement drafts created.')).toBeInTheDocument();
    expect(getSettlementScheduleAutoDraftJobStatusMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText('Advanced run details'));
    expect(await screen.findByLabelText('Scheduled draft creation result')).toHaveTextContent('Created');
  });

  it('shows backend errors when scheduled draft creation fails', async () => {
    const user = userEvent.setup();
    createSettlementScheduleDraftsMock.mockRejectedValueOnce(new Error('Backend refused scheduled draft creation.'));
    renderPage();

    await screen.findAllByText('Ready');
    const filterActions = within(screen.getByLabelText('Scheduled settlement filters')).getByLabelText('Scheduled settlement actions');
    await user.click(within(filterActions).getByRole('button', { name: 'Create Scheduled Drafts' }));
    await user.click(screen.getByLabelText('I understand this creates drafts only for yalispor in the selected run date.'));
    await user.click(screen.getByRole('button', { name: 'Create drafts' }));

    expect(await screen.findByText('Backend refused scheduled draft creation.')).toBeInTheDocument();
  });

  it('does not expose old queue-builder or accounting evidence controls in the primary queue', async () => {
    renderPage();

    expect((await screen.findAllByText('Yalı Spor')).length).toBeGreaterThan(0);
    expect(screen.getByText('Run Notes')).not.toBeVisible();
    expect(screen.queryByText('Logo Readiness')).not.toBeInTheDocument();
    expect(screen.queryByText('Commission Invoice Records')).not.toBeInTheDocument();
    expect(screen.queryByText('Candidate Selected')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /logo/i })).not.toBeInTheDocument();
  });

  it('reviews only a cancelled cycle and requires reason and confirmation before creating a separate DRAFT', async () => {
    const user = userEvent.setup();
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({ ...dryRunResponse, vendors: [cancelledVendor] }));
    getReplacementAssessmentMock.mockResolvedValueOnce(eligibleReplacement).mockResolvedValueOnce({
      ...eligibleReplacement, outcome: 'BLOCKED', safeForAdminConsideration: false,
      replacementLineage: 'CLAIMED', blockers: [{ code: 'REPLACEMENT_EXISTS', detail: 'Already claimed.' }],
      existingReplacement: { id: 'replacement-draft', status: 'DRAFT', replacementRequestId: 'request-1' },
    });
    createReplacementDraftMock.mockImplementation(async (_original, input) => ({ outcome: 'CREATED', replacementSettlementApprovalId: 'replacement-draft',
      originalSettlementApprovalId: 'original-cancelled', vendorId: 'yalispor', requestId: (input as {requestId: string}).requestId, status: 'DRAFT', writesPerformed: true }));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Review Replacement' }));
    expect(getReplacementAssessmentMock).toHaveBeenCalledWith('original-cancelled', 'yalispor');
    expect(await screen.findByText('ELIGIBLE')).toBeInTheDocument();
    expect(screen.getByText('2026-06-24T23:59:59.999Z')).toBeInTheDocument();
    const create = screen.getByRole('button', { name: 'Create Replacement Draft' });
    expect(create).toBeDisabled();
    await user.type(screen.getByLabelText('Admin reason'), 'Verified frozen sources');
    expect(create).toBeDisabled();
    await user.click(screen.getByLabelText('I confirm creation of a replacement DRAFT only.'));
    await user.click(create);
    await waitFor(() => expect(createReplacementDraftMock).toHaveBeenCalledWith('original-cancelled', expect.objectContaining({
      vendorId: 'yalispor', reason: 'Verified frozen sources', confirmCreateReplacementDraft: true,
      requestId: expect.any(String),
    })));
    expect(await screen.findByRole('link', { name: 'Open Replacement' })).toHaveAttribute('href', '/admin/finance/settlement-approvals?approvalId=replacement-draft');
    expect(screen.getByText(/This action creates a separate DRAFT only/)).toBeInTheDocument();
  });

  it.each(['BLOCKED', 'UNKNOWN'] as const)('shows %s assessment reasons without a create action', async (outcome) => {
    const user = userEvent.setup();
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({ ...dryRunResponse, vendors: [cancelledVendor] }));
    getReplacementAssessmentMock.mockResolvedValue({ ...eligibleReplacement, outcome, safeForAdminConsideration: false,
      blockers: outcome === 'BLOCKED' ? [{ code: 'REFUND_HOLD', detail: 'Verified blocker.' }] : [],
      unknowns: outcome === 'UNKNOWN' ? [{ code: 'EVIDENCE_MISSING', detail: 'Evidence is missing.' }] : [],
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Review Replacement' }));
    expect(await screen.findByText(outcome)).toBeInTheDocument();
    expect(screen.getByText(outcome === 'BLOCKED' ? /Verified blocker/ : /Evidence is missing/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create Replacement Draft' })).not.toBeInTheDocument();
    expect(createReplacementDraftMock).not.toHaveBeenCalled();
  });

  it('retains the same request ID after an uncertain response and checks server state before retry', async () => {
    const user = userEvent.setup();
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({ ...dryRunResponse, vendors: [cancelledVendor] }));
    getReplacementAssessmentMock.mockResolvedValue(eligibleReplacement);
    createReplacementDraftMock.mockRejectedValueOnce(new Error('Network response lost')).mockResolvedValueOnce({
      outcome: 'REPLAYED', replacementSettlementApprovalId: 'replacement-draft', originalSettlementApprovalId: 'original-cancelled',
      vendorId: 'yalispor', requestId: 'request-1', status: 'DRAFT', writesPerformed: false,
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Review Replacement' }));
    await screen.findByText('ELIGIBLE');
    await user.type(screen.getByLabelText('Admin reason'), 'Stable request');
    await user.click(screen.getByLabelText('I confirm creation of a replacement DRAFT only.'));
    await user.click(screen.getByRole('button', { name: 'Create Replacement Draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network response lost');
    expect(getReplacementAssessmentMock).toHaveBeenCalledTimes(2);
    const firstRequest = createReplacementDraftMock.mock.calls[0][1] as { requestId: string };
    await user.click(screen.getByRole('button', { name: 'Create Replacement Draft' }));
    await waitFor(() => expect(createReplacementDraftMock).toHaveBeenCalledTimes(2));
    expect((createReplacementDraftMock.mock.calls[1][1] as { requestId: string }).requestId).toBe(firstRequest.requestId);
  });

  it('does not offer replacement for a different BLOCKED cause or report rejected creation as success', async () => {
    const user = userEvent.setup();
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({ ...dryRunResponse, vendors: [
      { ...cancelledVendor, existingSettlementApprovalId: null, existingSettlementApprovalStatus: null,
        blockedReason: 'A pending correction requires vendor-wide scope.' },
    ] }));
    renderPage();
    await screen.findAllByText('Yalı Spor');
    expect(screen.queryByRole('button', { name: 'Review Replacement' })).not.toBeInTheDocument();

    cleanup();
    getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture({ ...dryRunResponse, vendors: [cancelledVendor] }));
    getReplacementAssessmentMock.mockResolvedValueOnce(eligibleReplacement).mockResolvedValueOnce({
      ...eligibleReplacement, outcome: 'BLOCKED', safeForAdminConsideration: false,
      blockers: [{ code: 'SOURCE_CHANGED', detail: 'Source authority changed.' }],
    });
    createReplacementDraftMock.mockRejectedValue(new Error('Writer rejected changed sources'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Review Replacement' }));
    await screen.findByText('ELIGIBLE');
    await user.type(screen.getByLabelText('Admin reason'), 'Attempt with current authority');
    await user.click(screen.getByLabelText('I confirm creation of a replacement DRAFT only.'));
    await user.click(screen.getByRole('button', { name: 'Create Replacement Draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Writer rejected changed sources');
    expect(await screen.findByText('BLOCKED')).toBeInTheDocument();
    expect(screen.getByText(/Source authority changed/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Replacement' })).not.toBeInTheDocument();
  });
});


describe('Scheduled Settlements canonical context safety', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-24T12:00:00Z'));
    context.id = context.live = 'yalispor'; context.sessionReady = true;
    getSettlementScheduleDryRunMock.mockReset().mockImplementation(async input => responseFor((input as {vendorId: string}).vendorId));
    getHistoryMock.mockReset().mockResolvedValue({readOnly:true,asOf:'2024-01-01',records:[],coverage:{available:true,totalRecords:0,returnedRecords:0,pageSize:50,hasNextPage:false,nextCursor:null}});
    getHistoryDetailMock.mockReset();getHistoryEvidenceMock.mockReset();
    getSettlementScheduleAutoDraftJobStatusMock.mockReset().mockResolvedValue(autoDraftJobStatus);
    createSettlementScheduleDraftsMock.mockReset().mockImplementation(async input => resultFor((input as {vendorId: string}).vendorId));
    getReplacementAssessmentMock.mockReset(); createReplacementDraftMock.mockReset();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  function responseFor(vendorId: string) {
    return selectedFixture({ ...dryRunResponse, vendors: [{ ...dryRunResponse.vendors[0], vendorId, vendorName: vendorId, scheduledCycleKey: `scheduled-settlement:${vendorId}:2026-06-24` }] }, vendorId);
  }
  function resultFor(vendorId: string): SettlementScheduleCreateDraftsResponse {
    return { ok: true, writesPerformed: true, runDate: dryRunResponse.runDate, periodEnd: dryRunResponse.periodEnd,
      summary: { vendorsChecked: 1, dueVendors: 1, created: 1, skipped: 0, failed: 0 },
      createdDrafts: [{ vendorId, settlementApprovalId: 'draft-' + vendorId, status: 'draft', lineCount: 2, netPayableMinor: 623036 }],
      skipped: [], failed: [], dryRun: responseFor(vendorId) };
  }
  async function ready() { await waitFor(() => expect(screen.getByLabelText('Scheduled settlement detail panel')).toHaveTextContent('Payment Impact')); }
  async function open() {
    const button = within(screen.getByLabelText('Scheduled settlement actions')).getByRole('button', { name: 'Create Scheduled Drafts' });
    await userEvent.click(button); await userEvent.click(screen.getByRole('checkbox', { name: /I understand/ }));
    return screen.getByRole('button', { name: 'Create drafts', exact: true });
  }
  it.each(['missing', 'unverified', 'session'] as const)('blocks %s selection without any working request or action, retaining system inspection', async kind => {
    if (kind === 'missing') context.id = context.live = '';
    if (kind === 'unverified') context.live = '';
    if (kind === 'session') context.sessionReady = false;
    renderPage(); expect(screen.getByText('Verified Vendor selection required')).toBeInTheDocument();
    expect(getSettlementScheduleDryRunMock).not.toHaveBeenCalled(); expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Create Scheduled Drafts' })).not.toBeInTheDocument();
    if (kind !== 'session') await screen.findByLabelText('Last scheduled job evidence');
  });
  it('always sends the verified Vendor and preserves exact monetary/cutoff/status evidence', async () => {
    renderPage(); await ready();
    expect(getSettlementScheduleDryRunMock).toHaveBeenCalledWith({ vendorId: 'yalispor', runDate: '2026-06-24' });
    const area = screen.getByLabelText('Selected Vendor scheduled working area');
    expect(area).toHaveTextContent('TRY 6,230.36'); expect(area).toHaveTextContent('Ready');
    expect(screen.queryByPlaceholderText('Optional vendor id')).not.toBeInTheDocument();
    const submit = await open(); await userEvent.click(submit);
    await screen.findByText('Scheduled settlement drafts created.');
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledExactlyOnceWith({ vendorId: 'yalispor', runDate: '2026-06-24', confirmAutoSettlementDrafts: true });
  });
  it.each(['foreign Vendor', 'different date'] as const)('rejects a response with %s instead of displaying foreign financial data', async kind => {
    const response = responseFor(kind === 'foreign Vendor' ? 'foreign' : 'yalispor');
    if (kind === 'different date') response.runDate = '2026-06-23';
    getSettlementScheduleDryRunMock.mockResolvedValue(response); renderPage();
    await screen.findByText('Schedule response does not match the selected Vendor and run date.');
    expect(screen.queryByLabelText('Scheduled settlement detail panel')).not.toBeInTheDocument();
  });
  it('rejects foreign creation response ownership without reporting success or repeating the request', async () => {
    createSettlementScheduleDraftsMock.mockResolvedValue(resultFor('foreign')); renderPage(); await ready();
    await userEvent.click(await open()); await screen.findByText('Schedule response does not match the selected Vendor and run date.');
    expect(screen.queryByText('Scheduled settlement drafts created.')).not.toBeInTheDocument();
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledTimes(1);
  });
  it.each(['resolve', 'reject'] as const)('ignores a delayed A %s after B becomes current', async outcome => {
    const old = deferred<SettlementScheduleDryRunResponse>();
    getSettlementScheduleDryRunMock.mockImplementation(async input => (input as {vendorId: string}).vendorId === 'yalispor' ? old.promise : responseFor('vendor-b'));
    renderPage(); changeVendor('vendor-b'); await ready();
    await act(async () => outcome === 'resolve' ? old.resolve(responseFor('yalispor')) : old.reject(new Error('Old Vendor failure')));
    const area = screen.getByLabelText('Selected Vendor scheduled working area');
    expect(area).toHaveTextContent('vendor-b'); expect(area).not.toHaveTextContent('yalispor');
    expect(screen.queryByText('Old Vendor failure')).not.toBeInTheDocument();
    expect(screen.queryByText('Previewing...')).not.toBeInTheDocument();
  });
  it('invalidates A to B to A old-generation responses and never restores cached A', async () => {
    const old = deferred<SettlementScheduleDryRunResponse>(), latest = deferred<SettlementScheduleDryRunResponse>(); let a = 0;
    getSettlementScheduleDryRunMock.mockImplementation(async input => (input as {vendorId: string}).vendorId === 'yalispor' ? (++a === 1 ? old.promise : latest.promise) : responseFor('vendor-b'));
    renderPage(); changeVendor('vendor-b'); await ready(); changeVendor('yalispor');
    expect(screen.queryByLabelText('Scheduled settlement detail panel')).not.toBeInTheDocument();
    await act(async () => old.resolve(responseFor('yalispor'))); expect(screen.queryByLabelText('Scheduled settlement detail panel')).not.toBeInTheDocument();
    await act(async () => latest.resolve(responseFor('yalispor'))); await ready();
  });
  it.each(['vendor', 'session', 'storage'] as const)('invalidates old confirmation on %s context change and submits only a newly opened B action', async kind => {
    renderPage(); await ready(); const stale = await open();
    changeVendor('vendor-b', kind); await ready();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); fireEvent.click(stale);
    expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
    await userEvent.click(await open()); await screen.findByText('Scheduled settlement drafts created.');
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledExactlyOnceWith({ vendorId: 'vendor-b', runDate: '2026-06-24', confirmAutoSettlementDrafts: true });
  });
  it.each(['vendor', 'session'] as const)('rejects a stale click synchronously before React commits the %s context change', async kind => {
    renderPage(); await ready(); const submit = await open();
    act(() => {
      context.id = context.live = 'vendor-b';
      for (const f of kind === 'session' ? context.session : context.vendor) f();
      fireEvent.click(submit);
    });
    expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled(); await ready();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('allows only one submission while the exact confirmed request is pending', async () => {
    const pending = deferred<SettlementScheduleCreateDraftsResponse>(); createSettlementScheduleDraftsMock.mockReturnValue(pending.promise);
    renderPage(); await ready(); const submit = await open();
    act(() => { fireEvent.click(submit); fireEvent.click(submit); });
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Run date')).toBeDisabled();
    await act(async () => pending.resolve(resultFor('yalispor')));
    await screen.findByText('Scheduled settlement drafts created.'); expect(createSettlementScheduleDraftsMock).toHaveBeenCalledTimes(1);
  });
  it('requires a new confirmation after A to B to A', async () => {
    renderPage(); await ready(); const old = await open(); changeVendor('vendor-b'); await ready(); changeVendor('yalispor'); await ready();
    fireEvent.click(old); expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it.each(['resolve', 'reject'] as const)('does not present a submitted A %s as B result or submit again', async outcome => {
    const old = deferred<SettlementScheduleCreateDraftsResponse>(); createSettlementScheduleDraftsMock.mockReturnValue(old.promise);
    renderPage(); await ready(); await userEvent.click(await open());
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledTimes(1);
    changeVendor('vendor-b'); await ready(); const calls = getSettlementScheduleDryRunMock.mock.calls.length;
    await act(async () => outcome === 'resolve' ? old.resolve(resultFor('yalispor')) : old.reject(new Error('Old mutation failed')));
    expect(screen.queryByText('Scheduled settlement drafts created.')).not.toBeInTheDocument();
    expect(screen.queryByText('Old mutation failed')).not.toBeInTheDocument();
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledTimes(1); expect(getSettlementScheduleDryRunMock).toHaveBeenCalledTimes(calls);
  });
  it('invalidates confirmation and preview when run date changes', async () => {
    renderPage(); await ready(); const old = await open();
    fireEvent.change(screen.getByLabelText('Run date'), { target: { value: '2026-06-25' } });
    fireEvent.click(old); expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(screen.queryByLabelText('Scheduled settlement detail panel')).not.toBeInTheDocument();
  });
  it('preserves independent global job evidence without relabelling or hiding foreign exact links', async () => {
    context.id = context.live = ''; renderPage();
    const system = await screen.findByLabelText('Last scheduled job evidence');
    expect(system).toHaveTextContent('System-wide inspection, independent of the selected Vendor.');
    const text = system.textContent; changeVendor('vendor-b'); await ready();
    expect(screen.getByLabelText('Last scheduled job evidence').textContent).toBe(text);
    expect(getSettlementScheduleAutoDraftJobStatusMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Run Auto Draft Job' })).not.toBeInTheDocument();
  });
  it('rejects delayed Replacement assessment and target after Vendor switch', async () => {
    const old = deferred<SettlementReplacementAssessmentResponse>(); getReplacementAssessmentMock.mockReturnValue(old.promise);
    getSettlementScheduleDryRunMock.mockImplementation(async input => (input as {vendorId: string}).vendorId === 'yalispor' ? selectedFixture({ ...dryRunResponse, vendors: [cancelledVendor] }) : responseFor('vendor-b'));
    renderPage(); await userEvent.click(await screen.findByRole('button', { name: 'Review Replacement' }));
    changeVendor('vendor-b'); await ready(); await act(async () => old.resolve(eligibleReplacement));
    expect(screen.queryByRole('button', { name: 'Create Replacement Draft' })).not.toBeInTheDocument();
    expect(createReplacementDraftMock).not.toHaveBeenCalled();
  });
});


describe('R04G2 recorded inspection isolation',()=>{
 const page=(records:unknown[],nextCursor:string|null=null)=>({readOnly:true,asOf:'2024-01-01T00:00:00Z',records,coverage:{available:true,totalRecords:nextCursor?51:records.length,returnedRecords:records.length,pageSize:50,hasNextPage:Boolean(nextCursor),nextCursor}});
 const run=(id:string)=>({id,runDate:'2024-01-01',status:'FAILED',writesPerformed:false,startedAt:'2024-01-02',finishedAt:null,recordedCounters:{createdDrafts:1,skipped:100,blocked:1}});
 beforeEach(()=>{context.id=context.live='yalispor';context.sessionReady=true;getSettlementScheduleDryRunMock.mockResolvedValue(selectedFixture(dryRunResponse));getSettlementScheduleAutoDraftJobStatusMock.mockResolvedValue(autoDraftJobStatus);getHistoryMock.mockReset().mockResolvedValue(page([run('old'),run('new')]));getHistoryDetailMock.mockReset().mockImplementation(id=>Promise.resolve({readOnly:true,asOf:'2024-01-01',run:run(id),jobError:'Recorded old failure',counts:{outcomes:51,references:51,settlements:51},notes:['FAILED does not prove that no Settlement committed.']}));getHistoryEvidenceMock.mockReset().mockImplementation((id,kind)=>Promise.resolve({...page([]),jobRunId:id,kind}));});
 afterEach(()=>cleanup());
 it('opens older exact evidence and keeps each child pagination independent',async()=>{
  getHistoryEvidenceMock.mockImplementation((id,kind,options)=>Promise.resolve({...page([{position:options.cursor?50:0,vendorId:'foreign-recorded-vendor',state:'FAILED',reason:kind+' reason'}],options.cursor?null:kind+'-next'),jobRunId:id,kind}));
  renderPage();await userEvent.click(await screen.findByRole('button',{name:'Inspect old'}));expect(await screen.findByText(/Recorded old failure/)).toBeInTheDocument();
  const outcomes=screen.getByRole('region',{name:'Vendor outcomes'});await userEvent.click(await within(outcomes).findByRole('button',{name:'Next'}));await waitFor(()=>expect(getHistoryEvidenceMock).toHaveBeenCalledWith('old','outcomes',expect.objectContaining({cursor:'outcomes-next'})));expect(getHistoryEvidenceMock).not.toHaveBeenCalledWith('old','references',expect.objectContaining({cursor:'outcomes-next'}));expect(context.live).toBe('yalispor');
 });
 it('ignores a delayed previously selected JobRun response',async()=>{
  const old=deferred<any>();getHistoryDetailMock.mockImplementation(id=>id==='old'?old.promise:Promise.resolve({readOnly:true,run:run(id),jobError:'Current new failure',counts:{},notes:[]}));
  renderPage();await userEvent.click(await screen.findByRole('button',{name:'Inspect old'}));await userEvent.click(screen.getByRole('button',{name:'Inspect new'}));expect(await screen.findByText(/Current new failure/)).toBeInTheDocument();await act(async()=>old.resolve({readOnly:true,run:run('old'),jobError:'Obsolete old failure',counts:{},notes:[]}));expect(screen.queryByText(/Obsolete old failure/)).not.toBeInTheDocument();
 });
 it('shows failed retrieval separately from empty history and permits read-only retry',async()=>{
  getHistoryMock.mockRejectedValueOnce(Error('History unavailable')).mockResolvedValue(page([]));renderPage();const history=screen.getByRole('region',{name:'Recorded job history'});expect(await within(history).findByText('Recorded job history unavailable')).toBeInTheDocument();expect(within(history).queryByText('No recorded JobRuns on this page.')).not.toBeInTheDocument();await userEvent.click(within(history).getByRole('button',{name:'Retry'}));expect(await within(history).findByText('No recorded JobRuns on this page.')).toBeInTheDocument();
 });
 it('allows exact JobRun inspection outside loaded pages without Vendor switching',async()=>{
  getHistoryMock.mockResolvedValue(page([]));renderPage();await userEvent.type(screen.getByRole('textbox',{name:'Exact JobRun ID'}),'outside-page');await userEvent.click(screen.getByRole('button',{name:'Inspect recorded JobRun'}));await waitFor(()=>expect(getHistoryDetailMock).toHaveBeenCalledWith('outside-page',expect.anything()));expect(await screen.findByRole('region',{name:'Selected recorded execution'})).toHaveTextContent('outside-page');expect(context.live).toBe('yalispor');
 });
 it('clears selected history on authenticated session invalidation',async()=>{
  renderPage();await userEvent.click(await screen.findByRole('button',{name:'Inspect old'}));expect(await screen.findByText(/Recorded old failure/)).toBeInTheDocument();act(()=>{for(const listener of context.session)listener();});await waitFor(()=>expect(screen.queryByRole('region',{name:'Selected recorded execution'})).not.toBeInTheDocument());
 });
 it('R04G2 displays known outcomes when complete historical coverage is UNKNOWN',async()=>{
  getHistoryEvidenceMock.mockImplementation((id,kind)=>Promise.resolve({...page(kind==='outcomes'?[{position:0,vendorId:'known',state:'FAILED',reason:'Preserved known failure'}]:[]),jobRunId:id,kind,...(kind==='outcomes'?{coverage:{available:false,totalRecords:null,knownRecords:1,returnedRecords:1,pageSize:50,hasNextPage:false,nextCursor:null}}:{})}));
  renderPage();await userEvent.click(await screen.findByRole('button',{name:'Inspect old'}));const outcomes=await screen.findByRole('region',{name:'Vendor outcomes'});expect(await within(outcomes).findByText(/Preserved known failure/)).toBeInTheDocument();expect(outcomes).toHaveTextContent('Complete historical coverage UNKNOWN');expect(within(outcomes).queryByText('End of results.')).not.toBeInTheDocument();
 });

 it('R04G2 ignores delayed child evidence after a different JobRun is selected',async()=>{
  const old=deferred<any>();
  getHistoryEvidenceMock.mockImplementation((id,kind)=>id==='old'&&kind==='outcomes'?old.promise:Promise.resolve({...page(kind==='outcomes'?[{position:0,vendorId:'known',state:'FAILED',reason:'new-only evidence'}]:[]),jobRunId:id,kind}));
  renderPage();await userEvent.click(await screen.findByRole('button',{name:'Inspect old'}));await waitFor(()=>expect(getHistoryEvidenceMock).toHaveBeenCalledWith('old','outcomes',expect.anything()));
  await userEvent.click(screen.getByRole('button',{name:'Inspect new'}));expect(await screen.findByText(/new-only evidence/)).toBeInTheDocument();
  await act(async()=>old.resolve({...page([{position:0,vendorId:'old',state:'FAILED',reason:'old-only evidence'}]),jobRunId:'old',kind:'outcomes'}));
  expect(screen.queryByText(/old-only evidence/)).not.toBeInTheDocument();
 });

});
