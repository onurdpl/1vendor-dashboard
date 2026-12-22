import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFinanceRoutes } from '../backend/src/modules/finance/finance.routes.js';

const upsertVendorFinancialProfileMock = vi.hoisted(() => vi.fn());
const getVendorFinanceSummaryMock = vi.hoisted(() => vi.fn());
const getVendorFinancialProfileMock = vi.hoisted(() => vi.fn());
const getAdminVendorFinancialProfileMock = vi.hoisted(() => vi.fn());
const adminVendorFinancialProfileTargetExistsMock = vi.hoisted(() => vi.fn());
const getVendorReturnFinanceRecordsMock = vi.hoisted(() => vi.fn());
const getVendorDebtHistoryMock = vi.hoisted(() => vi.fn());
const getSettlementScheduleDryRunMock = vi.hoisted(() => vi.fn());
const createSettlementScheduleDraftsMock = vi.hoisted(() => vi.fn());
const getSettlementScheduleAutoDraftJobStatusMock = vi.hoisted(() => vi.fn());
const runSettlementScheduleAutoDraftJobMock = vi.hoisted(() => vi.fn());
const runFinanceIntegrityScannerDiagnosticsMock = vi.hoisted(() => vi.fn());
const rescanFinanceIntegrityAlertMock = vi.hoisted(() => vi.fn());
const resolveFinanceIntegrityAlertWithScannerValidationMock = vi.hoisted(() => vi.fn());
const acknowledgeFinanceIntegrityAlertMock = vi.hoisted(() => vi.fn());
const getTransferRecoveryDiagnosticsMock = vi.hoisted(() => vi.fn());
const retryFailedEconomicTransferMock = vi.hoisted(() => vi.fn());
const acknowledgeZeroNetMock = vi.hoisted(() => vi.fn());
const getZeroNetMock = vi.hoisted(() => vi.fn());
const getPaidCorrectionStateMock = vi.hoisted(() => vi.fn());
const applyPaidCorrectionMock = vi.hoisted(() => vi.fn());
const getPaidCreditStateMock = vi.hoisted(() => vi.fn());
const applyPaidCreditMock = vi.hoisted(() => vi.fn());
const getBeforeSettlementCreditStateMock = vi.hoisted(() => vi.fn());
const applyBeforeSettlementCreditMock = vi.hoisted(() => vi.fn());
const getBeforeSettlementDeductionStateMock = vi.hoisted(() => vi.fn());
const applyBeforeSettlementDeductionMock = vi.hoisted(() => vi.fn());
const getApprovedSettlementCreditStateMock = vi.hoisted(() => vi.fn());
const applyApprovedSettlementCreditMock = vi.hoisted(() => vi.fn());
const getApprovedSettlementDeductionStateMock = vi.hoisted(() => vi.fn());
const applyApprovedSettlementDeductionMock = vi.hoisted(() => vi.fn());
const getDraftPayoutCorrectionStateMock = vi.hoisted(() => vi.fn());
const applyDraftPayoutCorrectionMock = vi.hoisted(() => vi.fn());
const getReviewPayoutCorrectionStateMock = vi.hoisted(() => vi.fn());
const applyReviewPayoutCorrectionMock = vi.hoisted(() => vi.fn());
const cancelPayoutBatchMock = vi.hoisted(() => vi.fn());
const markPayoutBatchReviewMock = vi.hoisted(() => vi.fn());
const markPayoutBatchPaidMock = vi.hoisted(() => vi.fn());
const getPayoutBatchMock = vi.hoisted(() => vi.fn());
const getPayoutOffsetObligationSummaryMock = vi.hoisted(() => vi.fn());
const prepareAdminPayoutBatchWithR1Mock = vi.hoisted(() => vi.fn());
const markR1PayoutBatchReviewMock = vi.hoisted(() => vi.fn());
const markR1PayoutBatchPaidMock = vi.hoisted(() => vi.fn());
const cancelR1ReviewPayoutBeforeEftMock = vi.hoisted(() => vi.fn());
const completeR1CashlessPayoutMock = vi.hoisted(() => vi.fn());
const listAutoApprovalAttemptsForAdminMock = vi.hoisted(() => vi.fn());
const listAutoApprovalAttemptEventsForAdminMock = vi.hoisted(() => vi.fn());
const listAutoApprovalOperationalErrorsForAdminMock = vi.hoisted(() => vi.fn());
const ZeroNetAcknowledgementErrorMock = vi.hoisted(() => class ZeroNetAcknowledgementError extends Error {
  constructor(readonly code: string, readonly statusCode = 409) { super(code); }
});

vi.mock('../backend/src/modules/finance/financial-correction-zero-net-acknowledgement.service.js', () => ({
  acknowledgeZeroNetReconciliation: acknowledgeZeroNetMock,
  getZeroNetAcknowledgement: getZeroNetMock,
  ZeroNetAcknowledgementError: ZeroNetAcknowledgementErrorMock,
}));
vi.mock('../backend/src/modules/finance/financial-correction-paid-debt.service.js', () => ({
  getPaidFinancialCorrectionState: getPaidCorrectionStateMock,
  applyPaidFinancialCorrectionDebt: applyPaidCorrectionMock,
  PaidFinancialCorrectionError: class PaidFinancialCorrectionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-paid-credit.service.js', () => ({
  getPaidFinancialCorrectionCreditState: getPaidCreditStateMock,
  applyPaidFinancialCorrectionCredit: applyPaidCreditMock,
}));
vi.mock('../backend/src/modules/finance/financial-correction-before-settlement-credit.service.js', () => ({
  getBeforeSettlementFinancialCorrectionCreditState: getBeforeSettlementCreditStateMock,
  applyBeforeSettlementFinancialCorrectionCredit: applyBeforeSettlementCreditMock,
  BeforeSettlementFinancialCorrectionError: class BeforeSettlementFinancialCorrectionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-before-settlement-deduction.service.js', () => ({
  getBeforeSettlementFinancialCorrectionDeductionState: getBeforeSettlementDeductionStateMock,
  applyBeforeSettlementFinancialCorrectionDeduction: applyBeforeSettlementDeductionMock,
  BeforeSettlementFinancialCorrectionError: class BeforeSettlementFinancialCorrectionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-approved-settlement-credit.service.js', () => ({
  getApprovedSettlementFinancialCorrectionCreditState: getApprovedSettlementCreditStateMock,
  applyApprovedSettlementFinancialCorrectionCredit: applyApprovedSettlementCreditMock,
  ApprovedSettlementFinancialCorrectionCreditError: class ApprovedSettlementFinancialCorrectionCreditError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-approved-settlement-deduction.service.js', () => ({
  getApprovedSettlementFinancialCorrectionDeductionState: getApprovedSettlementDeductionStateMock,
  applyApprovedSettlementFinancialCorrectionDeduction: applyApprovedSettlementDeductionMock,
  ApprovedSettlementFinancialCorrectionDeductionError: class ApprovedSettlementFinancialCorrectionDeductionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-draft-payout.service.js', () => ({
  getDraftPayoutFinancialCorrectionState: getDraftPayoutCorrectionStateMock,
  applyDraftPayoutFinancialCorrection: applyDraftPayoutCorrectionMock,
  DraftPayoutFinancialCorrectionError: class DraftPayoutFinancialCorrectionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
vi.mock('../backend/src/modules/finance/financial-correction-review-payout.service.js', () => ({
  getReviewPayoutFinancialCorrectionState: getReviewPayoutCorrectionStateMock,
  applyReviewPayoutFinancialCorrection: applyReviewPayoutCorrectionMock,
  ReviewPayoutFinancialCorrectionError: class ReviewPayoutFinancialCorrectionError extends Error {
    constructor(readonly code: string, readonly statusCode = 409) { super(code); }
  },
}));
const FinanceIntegrityScannerValidationErrorMock = vi.hoisted(() =>
  class FinanceIntegrityScannerValidationError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
      super(message);
      this.statusCode = statusCode;
    }
  },
);
const FinanceIntegrityAlertLifecycleErrorMock = vi.hoisted(() =>
  class FinanceIntegrityAlertLifecycleError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
      super(message);
      this.statusCode = statusCode;
    }
  },
);

vi.mock('../backend/src/modules/finance/finance.service.js', () => ({
  cancelPayoutBatch: cancelPayoutBatchMock,
  getPayoutBatch: getPayoutBatchMock,
  getPayoutOffsetObligationSummary: getPayoutOffsetObligationSummaryMock,
  getVendorFinanceDashboard: vi.fn(),
  getVendorFinanceSummary: getVendorFinanceSummaryMock,
  getVendorFinancialProfile: getVendorFinancialProfileMock,
  getAdminVendorFinancialProfile: getAdminVendorFinancialProfileMock,
  adminVendorFinancialProfileTargetExists: adminVendorFinancialProfileTargetExistsMock,
  getVendorReturnFinanceRecords: getVendorReturnFinanceRecordsMock,
  listPayoutBatches: vi.fn(),
  markPayoutBatchPaid: markPayoutBatchPaidMock,
  markPayoutBatchReview: markPayoutBatchReviewMock,
  markR1PayoutBatchPaid: markR1PayoutBatchPaidMock,
  markR1PayoutBatchReview: markR1PayoutBatchReviewMock,
  cancelR1ReviewPayoutBeforeEft: cancelR1ReviewPayoutBeforeEftMock,
  completeR1CashlessPayout: completeR1CashlessPayoutMock,
  prepareAdminPayoutBatchWithR1: prepareAdminPayoutBatchWithR1Mock,
  PayoutBatchTransitionRevalidationError: class PayoutBatchTransitionRevalidationError extends Error {
    blockers: unknown[];

    constructor(blockers: unknown[]) {
      super('Payout batch requires revision because financial facts changed after batch creation.');
      this.blockers = blockers;
    }
  },
  preparePayoutBatch: vi.fn(),
  upsertShipmentShippingCost: vi.fn(),
  upsertVendorFinancialProfile: upsertVendorFinancialProfileMock,
}));

vi.mock('../backend/src/modules/finance/vendor-balance.service.js', () => ({
  getVendorDebtHistory: getVendorDebtHistoryMock,
}));

vi.mock('../backend/src/modules/finance/settlement-schedule.service.js', () => ({
  getSettlementScheduleDryRun: getSettlementScheduleDryRunMock,
  createSettlementScheduleDrafts: createSettlementScheduleDraftsMock,
  createAdminSettlementScheduleDrafts: createSettlementScheduleDraftsMock,
}));

vi.mock('../backend/src/modules/finance/settlement-schedule-job.service.js', () => ({
  getSettlementScheduleAutoDraftJobStatus: getSettlementScheduleAutoDraftJobStatusMock,
  runSettlementScheduleAutoDraftJob: runSettlementScheduleAutoDraftJobMock,
  runAdminSettlementScheduleAutoDraftJob: runSettlementScheduleAutoDraftJobMock,
  SettlementJobReportingPersistenceError: class SettlementJobReportingPersistenceError extends Error {
    readonly confirmedWritesPerformed = true;
    readonly confirmedCreatedDraftCount = 1;
  },
}));

vi.mock('../backend/src/modules/finance/finance-integrity-scanner.service.js', () => ({
  FinanceIntegrityScannerValidationError: FinanceIntegrityScannerValidationErrorMock,
  rescanFinanceIntegrityAlert: rescanFinanceIntegrityAlertMock,
  resolveFinanceIntegrityAlertWithScannerValidation: resolveFinanceIntegrityAlertWithScannerValidationMock,
  runFinanceIntegrityScannerDiagnostics: runFinanceIntegrityScannerDiagnosticsMock,
}));

vi.mock('../backend/src/modules/finance/finance-integrity-alert.service.js', () => ({
  acknowledgeFinanceIntegrityAlert: acknowledgeFinanceIntegrityAlertMock,
  FinanceIntegrityAlertLifecycleError: FinanceIntegrityAlertLifecycleErrorMock,
}));

vi.mock('../backend/src/modules/finance/transfer-recovery-diagnostics.service.js', () => ({
  getTransferRecoveryDiagnostics: getTransferRecoveryDiagnosticsMock,
  TransferRecoveryDiagnosticsError: class TransferRecoveryDiagnosticsError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
      super(message);
      this.statusCode = statusCode;
    }
  },
}));

vi.mock('../backend/src/modules/finance/economic-transfer.service.js', () => ({
  retryFailedEconomicTransfer: retryFailedEconomicTransferMock,
  EconomicTransferValidationError: class EconomicTransferValidationError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
      super(message);
      this.statusCode = statusCode;
    }
  },
}));

vi.mock('../backend/src/modules/auth/auth.service.js', () => ({
  createAuthService: vi.fn(() => ({})),
}));
vi.mock('../backend/src/modules/finance/settlement-auto-approval-review.service.js', () => ({
  listAutoApprovalAttemptsForAdmin: listAutoApprovalAttemptsForAdminMock,
  listAutoApprovalAttemptEventsForAdmin: listAutoApprovalAttemptEventsForAdminMock,
  listAutoApprovalOperationalErrorsForAdmin: listAutoApprovalOperationalErrorsForAdminMock,
  AutoApprovalReviewQueryError: class AutoApprovalReviewQueryError extends Error {},
}));

vi.mock('../backend/src/modules/auth/auth.middleware.js', () => ({
  createAuthMiddleware: vi.fn(() => ({
    authenticateRequest: vi.fn(),
  })),
}));

vi.mock('../backend/src/modules/vendor-access/vendor-access.middleware.js', () => ({
  requireVendorAccess: vi.fn(),
}));

const scopeReview = vi.hoisted(() => ({list:vi.fn(), detail:vi.fn(), acknowledge:vi.fn(), resolve:vi.fn(), reopen:vi.fn(), sync:vi.fn()}));
vi.mock('../backend/src/modules/finance/admin-refund-review-projection.service.js',()=>({listAdminRefundReviews:scopeReview.list}));
vi.mock('../backend/src/modules/finance/admin-legacy-refund-review.service.js',()=>({getAdminLegacyRefundReviewDetail:scopeReview.detail,acknowledgeAdminLegacyRefundReview:scopeReview.acknowledge,resolveAdminLegacyRefundReview:scopeReview.resolve,reopenAdminLegacyRefundReview:scopeReview.reopen,syncLegacyRefundFinanceReviews:scopeReview.sync,AdminLegacyRefundReviewError:class extends Error{statusCode=400;}}));

type PutHandler = (
  request: {
    authUser?: { role?: string };
    params?: Record<string, string>;
    body?: unknown;
  },
  reply: ReturnType<typeof createReply>,
) => unknown;

type GetHandler = (
  request: {
    authUser?: { role?: string };
    vendorContext?: { vendorId?: string };
    params?: Record<string, string>;
    query?: unknown;
  },
  reply: ReturnType<typeof createReply>,
) => unknown;

type PostHandler = (
  request: {
    authUser?: { id?: string; role?: string };
    body?: unknown;
    params?: Record<string, string>;
    query?: unknown;
  },
  reply: ReturnType<typeof createReply>,
) => unknown;

function createReply() {
  const reply = {
    statusCode: 200,
    payload: undefined as unknown,
    sent: false,
    code: vi.fn((status: number) => {
      reply.statusCode = status;
      return {
        send: vi.fn((body: unknown) => {
          reply.payload = body;
          reply.sent = true;
          return { status, body };
        }),
      };
    }),
  };

  return reply;
}

function createRegisteredPutRoutes() {
  const puts = new Map<string, PutHandler>();
  const app = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn((path: string, _options: unknown, handler: PutHandler) => {
      puts.set(path, handler);
    }),
  };

  registerFinanceRoutes(app as never, {} as never);
  return puts;
}

function createRegisteredGetRoutes(env: Record<string, unknown> = {}) {
  const gets = new Map<string, GetHandler>();
  const app = {
    get: vi.fn((path: string, _options: unknown, handler: GetHandler) => {
      gets.set(path, handler);
    }),
    post: vi.fn(),
    put: vi.fn(),
  };

  registerFinanceRoutes(app as never, env as never);
  return gets;
}

function createRegisteredPostRoutes(env: Record<string, unknown> = {}) {
  const posts = new Map<string, PostHandler>();
  const app = {
    get: vi.fn(),
    post: vi.fn((path: string, _options: unknown, handler: PostHandler) => {
      posts.set(path, handler);
    }),
    put: vi.fn(),
  };

  registerFinanceRoutes(app as never, env as never);
  return posts;
}

async function updateFinancialProfile(body: unknown) {
  const puts = createRegisteredPutRoutes();
  const reply = createReply();
  const result = await puts.get('/admin/vendors/:vendorId/financial-profile')?.(
    {
      authUser: { role: 'admin' },
      params: { vendorId: 'sporjinal' },
      body,
    },
    reply,
  );

  return {
    statusCode: reply.statusCode,
    payload: reply.sent ? reply.payload : result,
  };
}

describe('finance route validation', () => {
  it('keeps automatic approval evidence Admin-only and delegates only read-only filters', async () => {
    const routes = createRegisteredGetRoutes();
    const list = routes.get('/admin/finance/settlement-auto-approval-attempts');
    const events = routes.get('/admin/finance/settlement-auto-approval-attempts/:id/events');
    const operational = routes.get('/admin/finance/settlement-auto-approval-operational-errors');
    expect(list).toBeDefined();
    expect(events).toBeDefined();
    expect(operational).toBeDefined();
    const operationalDenied = createReply();
    await operational?.({ authUser: { role: 'vendor' }, query: {} }, operationalDenied);
    expect(operationalDenied.statusCode).toBe(403);
    expect(listAutoApprovalOperationalErrorsForAdminMock).not.toHaveBeenCalled();
    listAutoApprovalOperationalErrorsForAdminMock.mockResolvedValueOnce({ ok: true,
      writesPerformed: false, operationalErrors: [], nextCursor: null });
    expect(await operational?.({ authUser: { role: 'admin' }, query: {
      vendorId: 'vendor-1', limit: '20',
    } }, createReply())).toMatchObject({ writesPerformed: false, operationalErrors: [] });
    expect(listAutoApprovalOperationalErrorsForAdminMock).toHaveBeenCalledWith({
      vendorId: 'vendor-1', limit: 20, cursor: undefined,
    });
    const denied = createReply();
    await list?.({ query: { vendorId: 'vendor-1' } }, denied);
    expect(denied.statusCode).toBe(403);
    await list?.({ authUser: { role: 'vendor' }, query: { vendorId: 'vendor-1' } }, denied);
    expect(denied.statusCode).toBe(403);
    expect(listAutoApprovalAttemptsForAdminMock).not.toHaveBeenCalled();
    listAutoApprovalAttemptsForAdminMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      attempts: [], nextCursor: null });
    const allowed = createReply();
    expect(await list?.({ authUser: { role: 'admin' }, query: {
      vendorId: 'vendor-1', outcome: 'UNKNOWN', cursor: 'attempt-1', limit: '20',
    } }, allowed)).toMatchObject({ writesPerformed: false, attempts: [] });
    expect(listAutoApprovalAttemptsForAdminMock).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'vendor-1', outcome: 'UNKNOWN', cursor: 'attempt-1', limit: 20,
    }));
    listAutoApprovalAttemptEventsForAdminMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      events: [], nextCursor: null });
    expect(await events?.({ authUser: { role: 'admin' }, params: { id: 'attempt-1' } }, createReply()))
      .toMatchObject({ writesPerformed: false, events: [] });
    expect(listAutoApprovalAttemptEventsForAdminMock).toHaveBeenCalledWith('attempt-1', undefined, undefined);
    const eventDenied = createReply();
    await events?.({ authUser: { role: 'vendor' }, params: { id: 'attempt-1' } }, eventDenied);
    expect(eventDenied.statusCode).toBe(403);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    adminVendorFinancialProfileTargetExistsMock.mockResolvedValue(true);
    markPayoutBatchReviewMock.mockReset();
    markPayoutBatchPaidMock.mockReset();
    acknowledgeZeroNetMock.mockReset();
    getZeroNetMock.mockReset();
    runFinanceIntegrityScannerDiagnosticsMock.mockReset();
    rescanFinanceIntegrityAlertMock.mockReset();
    resolveFinanceIntegrityAlertWithScannerValidationMock.mockReset();
    acknowledgeFinanceIntegrityAlertMock.mockReset();
    getTransferRecoveryDiagnosticsMock.mockReset();
    retryFailedEconomicTransferMock.mockReset();
    upsertVendorFinancialProfileMock.mockResolvedValue({
      vendorId: 'sporjinal',
      commissionPercent: '10.00',
      commissionVatPercent: '0.00',
      deductShippingEnabled: true,
      shippingMode: 'fixed',
      fixedShippingFee: '30.00',
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY',
      autoSettlementDraftEnabled: false,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
      active: true,
      source: 'configured',
    });
    getVendorFinanceSummaryMock.mockResolvedValue({
      summary: {
        grossSales: '100.00',
        refunds: '25.00',
        netRevenue: '75.00',
        payoutEstimate: '67.50',
      },
    });
    getVendorFinancialProfileMock.mockResolvedValue({
      vendorId: 'sporjinal',
      commissionPercent: '10.00',
      commissionVatPercent: '0.00',
      deductShippingEnabled: true,
      shippingMode: 'fixed',
      fixedShippingFee: '30.00',
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY',
      autoSettlementDraftEnabled: false,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
      active: true,
      source: 'configured',
    });
    getAdminVendorFinancialProfileMock.mockResolvedValue({
      vendorId: 'sporjinal', active: false, source: 'configured', commissionPercent: '17.00',
    });
    getVendorReturnFinanceRecordsMock.mockResolvedValue({
      records: [
        {
          id: 'ledger-refund-1',
          category: 'refund',
          amount: 125.5,
          status: 'recorded',
          date: '2026-05-13T05:00:00.000Z',
        },
      ],
    });
    getVendorDebtHistoryMock.mockResolvedValue({
      ok: true,
      writesPerformed: false,
      vendorId: 'sporjinal',
      currency: 'TRY',
      summary: {
        outstandingDebtMinor: 264000,
        totalDebtCreatedMinor: 300000,
        totalDebtOffsetMinor: 36000,
        remainingDebtMinor: 264000,
        lastDebtActivityAt: '2026-06-19T10:00:00.000Z',
      },
      events: [],
    });
    getSettlementScheduleDryRunMock.mockResolvedValue({
      ok: true,
      writesPerformed: false,
      runDate: '2026-01-21',
      periodEnd: '2026-01-21T23:59:59.999Z',
      summary: {
        vendorsChecked: 1,
        dueVendors: 1,
        autoDraftEligibleVendors: 1,
        totalEligibleLineCount: 2,
        totalNetPayableMinor: 88000,
      },
      vendors: [],
      notes: [],
    });
    createSettlementScheduleDraftsMock.mockResolvedValue({
      ok: true,
      writesPerformed: true,
      runDate: '2026-01-21',
      periodEnd: '2026-01-21T23:59:59.999Z',
      summary: {
        vendorsChecked: 1,
        dueVendors: 1,
        created: 1,
        skipped: 0,
        failed: 0,
      },
      createdDrafts: [{ vendorId: 'yalispor', settlementApprovalId: 'approval-1', status: 'draft', lineCount: 2 }],
      skipped: [],
      failed: [],
      dryRun: {
        ok: true,
        writesPerformed: false,
        runDate: '2026-01-21',
        periodEnd: '2026-01-21T23:59:59.999Z',
        summary: {
          vendorsChecked: 1,
          dueVendors: 1,
          autoDraftEligibleVendors: 1,
          totalEligibleLineCount: 2,
          totalNetPayableMinor: 88000,
        },
        vendors: [],
        notes: [],
      },
    });
    getSettlementScheduleAutoDraftJobStatusMock.mockResolvedValue({
      ok: true,
      writesPerformed: false,
      enabled: true,
      dryRun: true,
      mode: 'DRY_RUN',
      lastRun: null,
      notes: ['Dry-run mode is enabled.'],
    });
    runSettlementScheduleAutoDraftJobMock.mockResolvedValue({
      ok: true,
      writesPerformed: false,
      runDate: '2026-01-21',
      mode: 'DRY_RUN',
      enabled: true,
      dryRun: true,
      summary: {
        vendorsChecked: 1,
        dueVendors: 1,
        readyVendors: 1,
        createdDrafts: 0,
        skipped: 0,
        blocked: 0,
        existingDrafts: 0,
      },
      vendors: [],
      notes: ['No settlement drafts were created.'],
      jobRun: null,
    });
  });

  it('keeps zero-net acknowledgement Admin-only and derives the actor from authentication', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-zero-net-acknowledgement';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' }, body: { previewFingerprint: 'fingerprint' } }, denied);
      expect(denied.statusCode).toBe(403);
    }
    expect(acknowledgeZeroNetMock).not.toHaveBeenCalled();

    acknowledgeZeroNetMock.mockResolvedValue({ id: 'ack-1' });
    const allowed = createReply();
    const result = await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' }, body: { previewFingerprint: 'fingerprint', note: 'Reviewed', actorUserId: 'forged' } }, allowed);
    expect(result).toEqual({ ok: true, acknowledgement: { id: 'ack-1' } });
    expect(acknowledgeZeroNetMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint', actorUserId: 'admin-1', note: 'Reviewed' });
    const deniedRead = createReply();
    await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'vendor' }, params: { reviewId: 'review-1' } }, deniedRead);
    expect(deniedRead.statusCode).toBe(403);
    expect(getZeroNetMock).not.toHaveBeenCalled();
  });

  it('returns structured zero-net failures without converting them into success', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-zero-net-acknowledgement';
    acknowledgeZeroNetMock.mockRejectedValue(new ZeroNetAcknowledgementErrorMock('NONZERO_CORRECTION_NOT_SUPPORTED'));
    const reply = createReply();
    await createRegisteredPostRoutes().get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' }, body: { previewFingerprint: 'fingerprint' } }, reply);
    expect(reply.statusCode).toBe(409);
    expect(reply.payload).toMatchObject({ ok: false, code: 'NONZERO_CORRECTION_NOT_SUPPORTED' });
  });

  it('keeps paid correction Admin-only and accepts only fingerprint plus reason, deriving actor from auth', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-debt';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' }, body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
    }
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();

    const extra = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', authorizedDebtMinor: 999 } }, extra);
    expect(extra.statusCode).toBe(400);
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();

    applyPaidCorrectionMock.mockResolvedValue({ id: 'correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed)).toEqual({ ok: true, application: { id: 'correction-1' } });
    expect(applyPaidCorrectionMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint', reason: 'Verified', actorUserId: 'admin-1' });
    const deniedRead = createReply();
    await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'vendor' }, params: { reviewId: 'review-1' } }, deniedRead);
    expect(deniedRead.statusCode).toBe(403);
    expect(getPaidCorrectionStateMock).not.toHaveBeenCalled();
  });

  it.each([
    'BEFORE_SETTLEMENT_VENDOR_DEDUCTION',
    'APPROVED_SETTLEMENT_VENDOR_DEDUCTION',
    'DRAFT_PAYOUT_VENDOR_DEDUCTION',
    'REVIEW_PAYOUT_VENDOR_DEDUCTION',
  ])('returns readable Admin paid-debt history for an applied %s', async (applicationRoute) => {
    const actual = await vi.importActual<typeof import('../backend/src/modules/finance/financial-correction-paid-debt.service.js')>(
      '../backend/src/modules/finance/financial-correction-paid-debt.service.js',
    );
    const db = { financialCorrectionAuthority: { findUnique: vi.fn().mockResolvedValue({
      id: 'other-authority', applicationRoute, economicDirection: 'VENDOR_DEDUCTION',
      currency: 'TRY', debtEvent: null,
    }) } } as unknown as Parameters<typeof actual.getPaidFinancialCorrectionState>[1];
    getPaidCorrectionStateMock.mockImplementation((reviewId: string) => actual.getPaidFinancialCorrectionState(reviewId, db));
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-debt';
    const handler = createRegisteredGetRoutes().get(path);
    expect(handler).toBeDefined();
    const reply = createReply();
    await expect(handler!({ authUser: { role: 'admin' }, params: { reviewId: 'review-1' } }, reply))
      .resolves.toEqual({ ok: true, writesPerformed: false,
        application: null, eligible: false, reasonCode: 'BASELINE_ALREADY_CONSUMED' });
    expect(reply.statusCode).toBe(200);
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('keeps paid vendor credit Admin-only and rejects client-supplied monetary authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-credit';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
    }
    const extra = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', grossCreditMinor: 10000 } }, extra);
    expect(extra.statusCode).toBe(400);
    expect(applyPaidCreditMock).not.toHaveBeenCalled();
    applyPaidCreditMock.mockResolvedValue({ id: 'credit-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed)).toEqual({ ok: true, application: { id: 'credit-correction-1' } });
    expect(applyPaidCreditMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint',
      reason: 'Verified', actorUserId: 'admin-1' });
    const deniedRead = createReply();
    await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'vendor' }, params: { reviewId: 'review-1' } }, deniedRead);
    expect(deniedRead.statusCode).toBe(403);
    expect(getPaidCreditStateMock).not.toHaveBeenCalled();
  });

  it('keeps before-settlement credit Admin-only and accepts no client monetary authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-credit';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
    }
    const extra = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', grossCreditMinor: 10000 } }, extra);
    expect(extra.statusCode).toBe(400);
    expect(applyBeforeSettlementCreditMock).not.toHaveBeenCalled();
    applyBeforeSettlementCreditMock.mockResolvedValue({ id: 'before-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed)).toEqual({ ok: true, application: { id: 'before-correction-1' } });
    expect(applyBeforeSettlementCreditMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint',
      reason: 'Verified', actorUserId: 'admin-1' });
    const deniedRead = createReply();
    await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'vendor' }, params: { reviewId: 'review-1' } }, deniedRead);
    expect(deniedRead.statusCode).toBe(403);
    expect(getBeforeSettlementCreditStateMock).not.toHaveBeenCalled();
  });

  it('keeps approved-settlement credit Admin-only and accepts no client monetary authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-credit';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
      const deniedRead = createReply();
      await createRegisteredGetRoutes().get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' } }, deniedRead);
      expect(deniedRead.statusCode).toBe(403);
    }
    const extra = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', grossCreditMinor: 10000 } }, extra);
    expect(extra.statusCode).toBe(400);
    expect(applyApprovedSettlementCreditMock).not.toHaveBeenCalled();
    applyApprovedSettlementCreditMock.mockResolvedValue({ id: 'approved-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed)).toEqual({ ok: true, application: { id: 'approved-correction-1' } });
    expect(applyApprovedSettlementCreditMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint',
      reason: 'Verified', actorUserId: 'admin-1' });
    getApprovedSettlementCreditStateMock.mockResolvedValue({ eligible: false });
    const read = createReply();
    expect(await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' } }, read))
      .toEqual({ ok: true, writesPerformed: false, eligible: false });
  });

  it('keeps before-settlement deduction Admin-only and accepts no client monetary authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-deduction';
    const posts = createRegisteredPostRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
    }
    const extra = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', debtAmountMinor: 10000 } }, extra);
    expect(extra.statusCode).toBe(400);
    expect(applyBeforeSettlementDeductionMock).not.toHaveBeenCalled();
    applyBeforeSettlementDeductionMock.mockResolvedValue({ id: 'deduction-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed)).toEqual({ ok: true, application: { id: 'deduction-correction-1' } });
    expect(applyBeforeSettlementDeductionMock).toHaveBeenCalledWith({ reviewId: 'review-1', previewFingerprint: 'fingerprint',
      reason: 'Verified', actorUserId: 'admin-1' });
    const deniedRead = createReply();
    await createRegisteredGetRoutes().get(path)?.({ authUser: { role: 'vendor' }, params: { reviewId: 'review-1' } }, deniedRead);
    expect(deniedRead.statusCode).toBe(403);
    expect(getBeforeSettlementDeductionStateMock).not.toHaveBeenCalled();
  });

  it('keeps approved-settlement deduction Admin-only and rejects client monetary or origin authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-deduction';
    const posts = createRegisteredPostRoutes();
    const gets = createRegisteredGetRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
      const deniedRead = createReply();
      await gets.get(path)?.({ authUser: { role }, params: { reviewId: 'review-1' } }, deniedRead);
      expect(deniedRead.statusCode).toBe(403);
    }
    for (const extraField of [{ amountMinor: 10000 }, { settlementApprovalId: 'client-origin' }]) {
      const extra = createReply();
      await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified', ...extraField } }, extra);
      expect(extra.statusCode).toBe(400);
    }
    expect(applyApprovedSettlementDeductionMock).not.toHaveBeenCalled();
    applyApprovedSettlementDeductionMock.mockResolvedValue({ id: 'approved-deduction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed))
      .toEqual({ ok: true, application: { id: 'approved-deduction-1' } });
    expect(applyApprovedSettlementDeductionMock).toHaveBeenCalledWith({ reviewId: 'review-1',
      previewFingerprint: 'fingerprint', reason: 'Verified', actorUserId: 'admin-1' });
    getApprovedSettlementDeductionStateMock.mockResolvedValue({ eligible: false });
    const read = createReply();
    expect(await gets.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' } }, read))
      .toEqual({ ok: true, writesPerformed: false, eligible: false });
  });

  it('keeps atomic draft payout correction Admin-only and rejects client financial authority', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-draft-payout';
    const posts = createRegisteredPostRoutes();
    const gets = createRegisteredGetRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, denied);
      expect(denied.statusCode).toBe(403);
      const deniedRead = createReply();
      await gets.get(path)?.({ authUser: { role }, params: { reviewId: 'review-1' } }, deniedRead);
      expect(deniedRead.statusCode).toBe(403);
    }
    for (const extraField of [{ amountMinor: 10000 }, { payoutBatchId: 'client-payout' }, { direction: 'VENDOR_CREDIT' }]) {
      const extra = createReply();
      await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified', ...extraField } }, extra);
      expect(extra.statusCode).toBe(400);
    }
    expect(applyDraftPayoutCorrectionMock).not.toHaveBeenCalled();
    applyDraftPayoutCorrectionMock.mockResolvedValue({ id: 'draft-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified' } }, allowed))
      .toEqual({ ok: true, application: { id: 'draft-correction-1' } });
    expect(applyDraftPayoutCorrectionMock).toHaveBeenCalledWith({ reviewId: 'review-1',
      previewFingerprint: 'fingerprint', reason: 'Verified', actorUserId: 'admin-1' });
    getDraftPayoutCorrectionStateMock.mockResolvedValue({ eligible: false });
    const read = createReply();
    expect(await gets.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' } }, read))
      .toEqual({ ok: true, writesPerformed: false, eligible: false });
  });

  it('keeps REVIEW correction Admin-only and requires explicit no-EFT confirmation without client money', async () => {
    const path = '/admin/finance/refund-reviews/:reviewId/financial-correction-review-payout';
    const posts = createRegisteredPostRoutes();
    const gets = createRegisteredGetRoutes();
    for (const role of ['finance', 'vendor', 'support']) {
      const denied = createReply();
      await posts.get(path)?.({ authUser: { role, id: `${role}-1` }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified', confirmEftNotSent: true } }, denied);
      expect(denied.statusCode).toBe(403);
      const deniedRead = createReply();
      await gets.get(path)?.({ authUser: { role }, params: { reviewId: 'review-1' } }, deniedRead);
      expect(deniedRead.statusCode).toBe(403);
    }
    for (const extraField of [{ amountMinor: 10000 }, { payoutBatchId: 'client-payout' }, { direction: 'VENDOR_CREDIT' }]) {
      const extra = createReply();
      await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
        body: { previewFingerprint: 'fingerprint', reason: 'Verified', confirmEftNotSent: true, ...extraField } }, extra);
      expect(extra.statusCode).toBe(400);
    }
    applyReviewPayoutCorrectionMock.mockResolvedValue({ id: 'review-correction-1' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' },
      body: { previewFingerprint: 'fingerprint', reason: 'Verified', confirmEftNotSent: true } }, allowed))
      .toEqual({ ok: true, application: { id: 'review-correction-1' } });
    expect(applyReviewPayoutCorrectionMock).toHaveBeenCalledWith({ reviewId: 'review-1',
      previewFingerprint: 'fingerprint', reason: 'Verified', confirmEftNotSent: true, actorUserId: 'admin-1' });
    getReviewPayoutCorrectionStateMock.mockResolvedValue({ eligible: false });
    const read = createReply();
    expect(await gets.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { reviewId: 'review-1' } }, read))
      .toEqual({ ok: true, writesPerformed: false, eligible: false });
  });

  it('returns a structured conflict for generic REVIEW cancellation', async () => {
    cancelPayoutBatchMock.mockRejectedValueOnce(new Error('REVIEW_GENERAL_CANCELLATION_FORBIDDEN'));
    const posts = createRegisteredPostRoutes();
    const reply = createReply();
    expect(await posts.get('/admin/payout-batches/:id/cancel')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'review-payout-1' },
    }, reply)).toEqual({ status: 409, body: { code: 'REVIEW_GENERAL_CANCELLATION_FORBIDDEN',
      message: 'REVIEW_GENERAL_CANCELLATION_FORBIDDEN' } });
    expect(reply.statusCode).toBe(409);
    expect(cancelPayoutBatchMock).toHaveBeenCalledWith('review-payout-1', 'admin-1');
  });

  it('returns a conflict when an R1 claim cannot be released on cancellation', async () => {
    cancelPayoutBatchMock.mockRejectedValueOnce(new Error('R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED'));
    const posts = createRegisteredPostRoutes();
    const reply = createReply();
    expect(await posts.get('/admin/payout-batches/:id/cancel')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'draft-with-claim' },
    }, reply)).toEqual({ status: 409, body: { code: 'R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED',
      message: 'R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED' } });
  });

  it('reports active R1 reservation as a conflict at both unsupported payout transitions', async () => {
    markPayoutBatchReviewMock.mockRejectedValueOnce(new Error('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION'));
    markPayoutBatchPaidMock.mockRejectedValueOnce(new Error('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION'));
    const posts = createRegisteredPostRoutes();
    const review = createReply();
    expect(await posts.get('/admin/payout-batches/:id/mark-review')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'draft-with-claim' },
    }, review)).toEqual({ status: 409, body: { code: 'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION',
      message: 'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION' } });
    const paid = createReply();
    expect(await posts.get('/admin/payout-batches/:id/mark-paid')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'review-with-claim' },
      body: { paidAt: '2026-10-12T12:00:00.000Z' },
    }, paid)).toEqual({ status: 409, body: { code: 'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION',
      message: 'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION' } });
  });

  it('passes bank EFT attestation only from an authenticated Admin to Mark Paid', async () => {
    const posts = createRegisteredPostRoutes();
    const path = '/admin/payout-batches/:id/mark-paid';
    const body = { paidAt: '2026-10-12T12:10:00.000Z',
      eftDeclaredAt: '2026-10-12T15:00:00+03:00', paymentReference: 'BANK-123' };
    const denied = createReply();
    await posts.get(path)?.({ authUser: { role: 'vendor', id: 'vendor-1' },
      params: { id: 'batch-1' }, body }, denied);
    expect(denied.statusCode).toBe(403);
    expect(markPayoutBatchPaidMock).not.toHaveBeenCalled();

    markPayoutBatchPaidMock.mockResolvedValueOnce({ id: 'batch-1', status: 'paid' });
    const allowed = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' },
      params: { id: 'batch-1' }, body }, allowed);
    expect(markPayoutBatchPaidMock).toHaveBeenCalledWith('batch-1', {
      paidAt: body.paidAt, eftDeclaredAt: body.eftDeclaredAt,
      paymentReference: body.paymentReference, internalNote: null,
    }, 'admin-1');
  });

  it('keeps new R1 preparation disabled by default and fails closed on invalid recovery authority', async () => {
    const path = '/admin/payout-batches/prepare';
    const disabled = createRegisteredPostRoutes();
    const denied = createReply();
    completeR1CashlessPayoutMock.mockRejectedValueOnce(new Error('R1_PAYOUT_MONETARY_BATCH_INVALID'));
    await disabled.get('/admin/payout-batches/:id/r1-complete-cashless')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'batch-1' }, body: {
        reason: 'Reconciled', confirmCashlessCompletion: true, confirmEftNotSent: true,
      },
    }, denied);
    expect(denied.statusCode).toBe(409);
    expect(completeR1CashlessPayoutMock).toHaveBeenCalledWith({ payoutBatchId: 'batch-1',
      actorUserId: 'admin-1', reason: 'Reconciled', confirmCashlessCompletion: true,
      confirmEftNotSent: true });

    const enabled = createRegisteredPostRoutes({ R1_PAYOUT_ADMIN_ENABLED: true });
    const vendor = createReply();
    await enabled.get(path)?.({ authUser: { role: 'vendor', id: 'vendor-1' }, body: {
      vendorId: 'vendor-1', requestId: 'stable-1',
    } }, vendor);
    expect(vendor.statusCode).toBe(403);
    const missing = createReply();
    await enabled.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, body: {
      vendorId: 'vendor-1',
    } }, missing);
    expect(missing.statusCode).toBe(400);
    prepareAdminPayoutBatchWithR1Mock.mockResolvedValue({ id: 'r1-batch' });
    const allowed = createReply();
    expect(await enabled.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, body: {
      vendorId: 'vendor-1', requestId: 'stable-1',
    } }, allowed)).toEqual({ id: 'r1-batch' });
    expect(prepareAdminPayoutBatchWithR1Mock).toHaveBeenCalledWith({ vendorId: 'vendor-1',
      requestId: 'stable-1' }, 'admin-1', 'stable-1');
  });

  it('routes verified R1 REVIEW and payment transitions without changing claimsless handlers', async () => {
    const posts = createRegisteredPostRoutes();
    getPayoutBatchMock.mockResolvedValue({ id: 'r1-batch', r1OffsetAmount: '200.00' });
    markR1PayoutBatchReviewMock.mockResolvedValue({ id: 'r1-batch', status: 'review' });
    const review = createReply();
    await posts.get('/admin/payout-batches/:id/mark-review')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'r1-batch' },
    }, review);
    expect(markR1PayoutBatchReviewMock).toHaveBeenCalledWith('r1-batch');
    expect(markPayoutBatchReviewMock).not.toHaveBeenCalled();

    markR1PayoutBatchPaidMock.mockResolvedValue({ id: 'r1-batch', status: 'paid' });
    const paid = createReply();
    await posts.get('/admin/payout-batches/:id/mark-paid')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'r1-batch' }, body: {
        paidAt: '2026-10-12T12:10:00.000Z', eftDeclaredAt: '2026-10-12T15:00:00+03:00',
        eftAmountMinor: 80000,
      },
    }, paid);
    expect(markR1PayoutBatchPaidMock).toHaveBeenCalledWith('r1-batch', {
      paidAt: '2026-10-12T12:10:00.000Z', eftDeclaredAt: '2026-10-12T15:00:00+03:00',
      paymentReference: null, internalNote: null,
    }, 'admin-1', 80000);
    expect(markPayoutBatchPaidMock).not.toHaveBeenCalled();

    getPayoutBatchMock.mockResolvedValueOnce({ id: 'legacy-batch', r1OffsetAmount: '0.00' });
    markPayoutBatchReviewMock.mockResolvedValue({ id: 'legacy-batch', status: 'review' });
    await posts.get('/admin/payout-batches/:id/mark-review')?.({
      authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'legacy-batch' },
    }, createReply());
    expect(markPayoutBatchReviewMock).toHaveBeenCalledWith('legacy-batch');
  });

  it('requires explicit no-EFT and cashless confirmations from Admin only', async () => {
    const path = '/admin/payout-batches/:id/r1-complete-cashless';
    const posts = createRegisteredPostRoutes({ R1_PAYOUT_ADMIN_ENABLED: true });
    const vendor = createReply();
    await posts.get(path)?.({ authUser: { role: 'vendor', id: 'vendor-1' }, params: { id: 'batch-1' },
      body: { reason: 'Reconciled', confirmCashlessCompletion: true, confirmEftNotSent: true } }, vendor);
    expect(vendor.statusCode).toBe(403);
    const incomplete = createReply();
    await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'batch-1' },
      body: { reason: 'Reconciled', confirmCashlessCompletion: true } }, incomplete);
    expect(incomplete.statusCode).toBe(400);
    completeR1CashlessPayoutMock.mockResolvedValue({ id: 'batch-1', status: 'cashless_completed' });
    const allowed = createReply();
    expect(await posts.get(path)?.({ authUser: { role: 'admin', id: 'admin-1' }, params: { id: 'batch-1' },
      body: { reason: 'Reconciled', confirmCashlessCompletion: true, confirmEftNotSent: true,
        actorUserId: 'forged' } }, allowed)).toEqual({ id: 'batch-1', status: 'cashless_completed' });
    expect(completeR1CashlessPayoutMock).toHaveBeenCalledWith({ payoutBatchId: 'batch-1',
      actorUserId: 'admin-1', reason: 'Reconciled', confirmCashlessCompletion: true,
      confirmEftNotSent: true });
  });

  it('returns only dashboard finance summary fields', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/summary')?.(
      {
        vendorContext: { vendorId: 'sporjinal' },
      },
      reply,
    );

    expect(result).toEqual({
      summary: {
        grossSales: '100.00',
        refunds: '25.00',
        netRevenue: '75.00',
        payoutEstimate: '67.50',
      },
    });
    expect(getVendorFinanceSummaryMock).toHaveBeenCalledWith('sporjinal');
    expect(result).not.toHaveProperty('records');
    expect(result).not.toHaveProperty('profile');
    expect(result).not.toHaveProperty('payoutBatchSummary');
    expect(result).not.toHaveProperty('settlements');
    expect(result).not.toHaveProperty('invoiceExecutions');
    expect(result).not.toHaveProperty('vendorBalance');
  });

  it('rejects finance summary requests without resolved vendor context', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/summary')?.({}, reply);

    expect(result).toEqual({
      status: 400,
      body: { message: 'Vendor context could not be resolved.' },
    });
    expect(getVendorFinanceSummaryMock).not.toHaveBeenCalled();
  });

  it('returns only the vendor-scoped finance profile fields', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/profile')?.(
      {
        vendorContext: { vendorId: 'sporjinal' },
      },
      reply,
    );

    expect(result).toEqual({
      vendorId: 'sporjinal',
      commissionPercent: '10.00',
      commissionVatPercent: '0.00',
      deductShippingEnabled: true,
      shippingMode: 'fixed',
      fixedShippingFee: '30.00',
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY',
      autoSettlementDraftEnabled: false,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
      active: true,
      source: 'configured',
    });
    expect(getVendorFinancialProfileMock).toHaveBeenCalledWith('sporjinal');
    expect(result).not.toHaveProperty('summary');
    expect(result).not.toHaveProperty('records');
    expect(result).not.toHaveProperty('payoutBatchSummary');
    expect(result).not.toHaveProperty('transactions');
  });

  it('uses the persisted-profile service for the existing Admin GET without changing vendor GET', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();
    const result = await gets.get('/admin/vendors/:vendorId/financial-profile')?.(
      { authUser: { role: 'admin' }, params: { vendorId: 'sporjinal' } }, reply,
    );
    expect(result).toMatchObject({ active: false, source: 'configured', commissionPercent: '17.00' });
    expect(getAdminVendorFinancialProfileMock).toHaveBeenCalledWith('sporjinal');
    expect(adminVendorFinancialProfileTargetExistsMock).toHaveBeenCalledWith('sporjinal');
    expect(getVendorFinancialProfileMock).not.toHaveBeenCalled();

    getAdminVendorFinancialProfileMock.mockClear();
    adminVendorFinancialProfileTargetExistsMock.mockClear();
    const denied = await gets.get('/admin/vendors/:vendorId/financial-profile')?.(
      { authUser: { role: 'vendor' }, params: { vendorId: 'sporjinal' } }, createReply(),
    );
    expect(denied).toMatchObject({ status: 403 });
    expect(getAdminVendorFinancialProfileMock).not.toHaveBeenCalled();
    expect(adminVendorFinancialProfileTargetExistsMock).not.toHaveBeenCalled();

    adminVendorFinancialProfileTargetExistsMock.mockResolvedValueOnce(false);
    const missing = await gets.get('/admin/vendors/:vendorId/financial-profile')?.(
      { authUser: { role: 'admin' }, params: { vendorId: 'missing-vendor' } }, createReply(),
    );
    expect(missing).toEqual({ status: 404, body: { message: 'Vendor could not be found.' } });
    expect(adminVendorFinancialProfileTargetExistsMock).toHaveBeenCalledWith('missing-vendor');
    expect(getAdminVendorFinancialProfileMock).not.toHaveBeenCalled();
  });

  it('rejects finance profile requests without resolved vendor context', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/profile')?.({}, reply);

    expect(result).toEqual({
      status: 400,
      body: { message: 'Vendor context could not be resolved.' },
    });
    expect(getVendorFinancialProfileMock).not.toHaveBeenCalled();
  });

  it('returns only return-scoped finance record fields', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/return-records')?.(
      {
        vendorContext: { vendorId: 'sporjinal' },
        query: {
          shopifyRefundId: 'gid://shopify/Refund/1',
          shopifyOrderNumber: '1023',
        },
      },
      reply,
    );

    expect(result).toEqual({
      records: [
        {
          id: 'ledger-refund-1',
          category: 'refund',
          amount: 125.5,
          status: 'recorded',
          date: '2026-05-13T05:00:00.000Z',
        },
      ],
    });
    expect(getVendorReturnFinanceRecordsMock).toHaveBeenCalledWith('sporjinal', {
      shopifyRefundId: 'gid://shopify/Refund/1',
      shopifyOrderNumber: '1023',
    });
    expect(result?.records[0]).not.toHaveProperty('settlement');
    expect(result?.records[0]).not.toHaveProperty('payoutCalculation');
    expect(result?.records[0]).not.toHaveProperty('invoiceExecution');
    expect(result).not.toHaveProperty('summary');
    expect(result).not.toHaveProperty('profile');
    expect(result).not.toHaveProperty('payoutBatchSummary');
  });

  it('rejects return finance record requests without resolved vendor context', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/return-records')?.(
      {
        query: {
          shopifyOrderNumber: '1023',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: { message: 'Vendor context could not be resolved.' },
    });
    expect(getVendorReturnFinanceRecordsMock).not.toHaveBeenCalled();
  });

  it('returns vendor debt history for the resolved vendor context', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/vendor-debt-history')?.(
      {
        vendorContext: { vendorId: 'sporjinal' },
      },
      reply,
    );

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      writesPerformed: false,
      vendorId: 'sporjinal',
      summary: expect.objectContaining({
        outstandingDebtMinor: 264000,
      }),
    }));
    expect(getVendorDebtHistoryMock).toHaveBeenCalledWith('sporjinal', 'TRY');
  });

  it('rejects vendor debt history requests without resolved vendor context', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/finance/vendor-debt-history')?.({}, reply);

    expect(result).toEqual({
      status: 400,
      body: { message: 'Vendor context could not be resolved.' },
    });
    expect(getVendorDebtHistoryMock).not.toHaveBeenCalled();
  });

  it('requires admin access for finance integrity scanner diagnostics', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/scan')?.(
      {
        authUser: { role: 'vendor' },
        body: {
          vendorAllocationId: 'alloc-1',
          dryRun: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(runFinanceIntegrityScannerDiagnosticsMock).not.toHaveBeenCalled();
  });

  it('rejects unscoped finance integrity scanner diagnostics', async () => {
    runFinanceIntegrityScannerDiagnosticsMock.mockRejectedValueOnce(
      new Error('vendorAllocationId or allocationEconomicTransferId is required for scoped finance integrity scans.'),
    );
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/scan')?.(
      {
        authUser: { role: 'admin' },
        body: {
          dryRun: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        ok: false,
        dryRun: true,
        writesPerformed: false,
        message: 'vendorAllocationId or allocationEconomicTransferId is required for scoped finance integrity scans.',
      },
    });
    expect(runFinanceIntegrityScannerDiagnosticsMock).toHaveBeenCalledWith({
      vendorAllocationId: null,
      allocationEconomicTransferId: null,
      dryRun: true,
    });
  });

  it('runs scoped finance integrity scanner diagnostics in dry-run mode by default', async () => {
    const response = {
      ok: true,
      dryRun: true,
      writesPerformed: false,
      scope: {
        vendorAllocationId: 'alloc-1',
        allocationEconomicTransferId: null,
      },
      findings: [
        {
          category: 'multiple_active_sale_ledgers',
          severity: 'critical',
          reason: 'Multiple active sale ledgers exist for allocation.',
          dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-1',
          vendorAllocationId: 'alloc-1',
          allocationEconomicTransferId: null,
          affectedLedgerIds: ['ledger-a', 'ledger-b'],
          createdAlertId: null,
        },
      ],
    };
    runFinanceIntegrityScannerDiagnosticsMock.mockResolvedValueOnce(response);
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/scan')?.(
      {
        authUser: { role: 'admin' },
        body: {
          vendorAllocationId: ' alloc-1 ',
        },
      },
      createReply(),
    );

    expect(result).toBe(response);
    expect(runFinanceIntegrityScannerDiagnosticsMock).toHaveBeenCalledWith({
      vendorAllocationId: 'alloc-1',
      allocationEconomicTransferId: null,
      dryRun: true,
    });
  });

  it('passes non-dry-run scoped finance integrity scanner diagnostics', async () => {
    const response = {
      ok: true,
      dryRun: false,
      writesPerformed: true,
      scope: {
        vendorAllocationId: 'alloc-1',
        allocationEconomicTransferId: 'transfer-1',
      },
      findings: [
        {
          category: 'transfer_failed',
          severity: 'critical',
          reason: 'Economic transfer failed for allocation.',
          dedupeKey: 'finance-integrity:transfer_failed:transfer:transfer-1',
          vendorAllocationId: 'alloc-1',
          allocationEconomicTransferId: 'transfer-1',
          affectedLedgerIds: ['ledger-a'],
          createdAlertId: 'alert-1',
        },
      ],
    };
    runFinanceIntegrityScannerDiagnosticsMock.mockResolvedValueOnce(response);
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/scan')?.(
      {
        authUser: { role: 'admin' },
        body: {
          allocationEconomicTransferId: 'transfer-1',
          dryRun: false,
        },
      },
      createReply(),
    );

    expect(result).toBe(response);
    expect(runFinanceIntegrityScannerDiagnosticsMock).toHaveBeenCalledWith({
      vendorAllocationId: null,
      allocationEconomicTransferId: 'transfer-1',
      dryRun: false,
    });
  });

  it('requires admin access for transfer recovery diagnostics', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/admin/finance-integrity/transfers/:transferId/diagnostics')?.(
      {
        authUser: { role: 'vendor' },
        params: { transferId: 'transfer-1' },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(getTransferRecoveryDiagnosticsMock).not.toHaveBeenCalled();
  });

  it('returns transfer recovery diagnostics for admins', async () => {
    const response = {
      transferId: 'transfer-1',
      transferStatus: 'COMPLETED',
      sourceVendorId: 'vendor-a',
      targetVendorId: 'vendor-b',
      sourceLedger: {
        id: 'fin-a-sale',
        exists: true,
        active: false,
        voided: true,
        supersededByLedgerId: 'fin-b-sale',
      },
      targetLedger: {
        id: 'fin-b-sale',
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
        activeSaleLedgerId: 'fin-b-sale',
        resolutionStatus: 'resolved',
      },
      financeIntegrityAlerts: [],
      recoveryClassification: 'healthy',
      recommendedAction: 'No recovery action is required.',
    };
    getTransferRecoveryDiagnosticsMock.mockResolvedValueOnce(response);
    const gets = createRegisteredGetRoutes();

    const result = await gets.get('/admin/finance-integrity/transfers/:transferId/diagnostics')?.(
      {
        authUser: { role: 'admin' },
        params: { transferId: ' transfer-1 ' },
      },
      createReply(),
    );

    expect(result).toBe(response);
    expect(getTransferRecoveryDiagnosticsMock).toHaveBeenCalledWith({
      allocationEconomicTransferId: 'transfer-1',
    });
  });

  it('requires admin access for economic transfer retry', async () => {
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/transfers/:transferId/retry')?.(
      {
        authUser: { role: 'vendor' },
        params: { transferId: 'transfer-1' },
        body: {
          note: 'Retry after fix.',
          confirmRetry: true,
        },
      },
      createReply(),
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(retryFailedEconomicTransferMock).not.toHaveBeenCalled();
  });

  it('requires confirmation and note for economic transfer retry', async () => {
    const posts = createRegisteredPostRoutes();

    const missingConfirm = await posts.get('/admin/finance-integrity/transfers/:transferId/retry')?.(
      {
        authUser: { role: 'admin' },
        params: { transferId: 'transfer-1' },
        body: {
          note: 'Retry after fix.',
        },
      },
      createReply(),
    );
    const missingNote = await posts.get('/admin/finance-integrity/transfers/:transferId/retry')?.(
      {
        authUser: { role: 'admin' },
        params: { transferId: 'transfer-1' },
        body: {
          confirmRetry: true,
        },
      },
      createReply(),
    );

    expect(missingConfirm).toEqual({
      status: 400,
      body: {
        ok: false,
        message: 'confirmRetry must be true to retry economic transfers.',
      },
    });
    expect(missingNote).toEqual({
      status: 400,
      body: {
        ok: false,
        message: 'Retry note is required.',
      },
    });
    expect(retryFailedEconomicTransferMock).not.toHaveBeenCalled();
  });

  it('retries failed economic transfers for admins', async () => {
    const response = {
      transfer: {
        transferId: 'transfer-1',
        fromVendorId: 'vendor-a',
        toVendorId: 'vendor-b',
        sourceLedgerId: 'fin-a-sale',
        targetLedgerId: 'fin-b-sale-alloc-1',
        allocationId: 'alloc-1',
        status: 'COMPLETED',
      },
      alertResolution: {
        scannerValidated: true,
        resolvedAlertIds: ['alert-1'],
        remainingFindingCategories: [],
      },
    };
    retryFailedEconomicTransferMock.mockResolvedValueOnce(response);
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/transfers/:transferId/retry')?.(
      {
        authUser: { role: 'admin', id: 'admin-1' },
        params: { transferId: ' transfer-1 ' },
        body: {
          note: ' Retry after target ledger fix. ',
          confirmRetry: true,
        },
      },
      createReply(),
    );

    expect(result).toEqual({
      ok: true,
      ...response,
    });
    expect(retryFailedEconomicTransferMock).toHaveBeenCalledWith({
      transferId: 'transfer-1',
      note: 'Retry after target ledger fix.',
      confirmRetry: true,
      adminUserId: 'admin-1',
    });
  });

  it('requires admin access for finance integrity alert acknowledgment', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/acknowledge')?.(
      {
        authUser: { id: 'vendor-user', role: 'vendor' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Reviewed by finance ops.',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(acknowledgeFinanceIntegrityAlertMock).not.toHaveBeenCalled();
  });

  it('requires a note for finance integrity alert acknowledgment', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/acknowledge')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: ' ',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        ok: false,
        message: 'Acknowledgment note is required.',
      },
    });
    expect(acknowledgeFinanceIntegrityAlertMock).not.toHaveBeenCalled();
  });

  it('acknowledges an open finance integrity alert for admins', async () => {
    acknowledgeFinanceIntegrityAlertMock.mockResolvedValueOnce({
      id: 'alert-1',
      dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-1',
      severity: 'critical',
      category: 'multiple_active_sale_ledgers',
      reason: 'Multiple active sale ledgers exist.',
      status: 'acknowledged',
      vendorAllocationId: 'alloc-1',
      allocationEconomicTransferId: null,
      acknowledgedAt: new Date('2026-06-21T13:00:00.000Z'),
      acknowledgedByUserId: 'admin-1',
      acknowledgmentNote: 'Reviewed by finance ops.',
      resolvedAt: null,
      resolvedByUserId: null,
      resolutionNote: null,
      detectedAt: new Date('2026-06-21T12:00:00.000Z'),
      updatedAt: new Date('2026-06-21T13:00:00.000Z'),
    });
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/acknowledge')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: ' Reviewed by finance ops. ',
        },
      },
      createReply(),
    );

    expect(result).toEqual({
      ok: true,
      alert: expect.objectContaining({
        id: 'alert-1',
        status: 'acknowledged',
        acknowledgedAt: '2026-06-21T13:00:00.000Z',
        acknowledgedByUserId: 'admin-1',
        acknowledgmentNote: 'Reviewed by finance ops.',
        resolvedAt: null,
      }),
    });
    expect(acknowledgeFinanceIntegrityAlertMock).toHaveBeenCalledWith({
      alertId: 'alert-1',
      note: 'Reviewed by finance ops.',
      acknowledgedByUserId: 'admin-1',
    });
  });

  it('returns lifecycle validation errors for finance integrity alert acknowledgment', async () => {
    acknowledgeFinanceIntegrityAlertMock.mockRejectedValueOnce(
      new FinanceIntegrityAlertLifecycleErrorMock('Resolved finance integrity alerts cannot be acknowledged.', 409),
    );
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/acknowledge')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Reviewed by finance ops.',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 409,
      body: {
        ok: false,
        message: 'Resolved finance integrity alerts cannot be acknowledged.',
      },
    });
  });

  it('requires admin access for finance integrity alert rescan', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/rescan')?.(
      {
        authUser: { id: 'vendor-user', role: 'vendor' },
        params: { alertId: 'alert-1' },
        body: {
          dryRun: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(rescanFinanceIntegrityAlertMock).not.toHaveBeenCalled();
  });

  it('rescans finance integrity alerts in forced dry-run mode', async () => {
    const response = {
      ok: true,
      alertId: 'alert-1',
      dryRun: true,
      writesPerformed: false,
      matchingAlertStillDetected: true,
      scope: {
        vendorAllocationId: 'alloc-1',
        allocationEconomicTransferId: null,
      },
      findings: [
        {
          category: 'multiple_active_sale_ledgers',
          severity: 'critical',
          reason: 'Multiple active sale ledgers exist for allocation.',
          dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-1',
          vendorAllocationId: 'alloc-1',
          allocationEconomicTransferId: null,
          affectedLedgerIds: ['ledger-a', 'ledger-b'],
          createdAlertId: null,
        },
      ],
    };
    rescanFinanceIntegrityAlertMock.mockResolvedValueOnce(response);
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/rescan')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          dryRun: false,
        },
      },
      createReply(),
    );

    expect(result).toBe(response);
    expect(rescanFinanceIntegrityAlertMock).toHaveBeenCalledWith({
      alertId: 'alert-1',
      dryRun: true,
    });
  });

  it('returns scanner validation errors for finance integrity alert rescans', async () => {
    rescanFinanceIntegrityAlertMock.mockRejectedValueOnce(
      new FinanceIntegrityScannerValidationErrorMock('Finance integrity alert has no allocation or transfer scope to rescan.', 400),
    );
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/rescan')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {},
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        ok: false,
        alertId: 'alert-1',
        dryRun: true,
        writesPerformed: false,
        message: 'Finance integrity alert has no allocation or transfer scope to rescan.',
      },
    });
  });

  it('requires admin access for finance integrity alert resolve', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/resolve')?.(
      {
        authUser: { id: 'vendor-user', role: 'vendor' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Validated and resolved.',
          confirmResolve: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(resolveFinanceIntegrityAlertWithScannerValidationMock).not.toHaveBeenCalled();
  });

  it('requires confirmation for finance integrity alert resolve', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/resolve')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Validated and resolved.',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        ok: false,
        message: 'confirmResolve must be true to resolve finance integrity alerts.',
      },
    });
    expect(resolveFinanceIntegrityAlertWithScannerValidationMock).not.toHaveBeenCalled();
  });

  it('requires a note for finance integrity alert resolve', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/resolve')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: ' ',
          confirmResolve: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        ok: false,
        message: 'Resolution note is required.',
      },
    });
    expect(resolveFinanceIntegrityAlertWithScannerValidationMock).not.toHaveBeenCalled();
  });

  it('resolves finance integrity alerts through scanner validation', async () => {
    resolveFinanceIntegrityAlertWithScannerValidationMock.mockResolvedValueOnce({
      id: 'alert-1',
      dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-1',
      severity: 'critical',
      category: 'multiple_active_sale_ledgers',
      reason: 'Multiple active sale ledgers exist for allocation.',
      status: 'resolved',
      vendorAllocationId: 'alloc-1',
      allocationEconomicTransferId: null,
      acknowledgedAt: null,
      acknowledgedByUserId: null,
      acknowledgmentNote: null,
      resolvedAt: new Date('2026-06-21T14:00:00.000Z'),
      resolvedByUserId: 'admin-1',
      resolutionNote: 'Validated and resolved.',
      resolutionValidationJson: {
        scannerValidated: true,
        findingsReturned: [],
      },
      resolutionType: 'scanner_validated',
      detectedAt: new Date('2026-06-21T10:00:00.000Z'),
      updatedAt: new Date('2026-06-21T14:00:00.000Z'),
    });
    const posts = createRegisteredPostRoutes();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/resolve')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Validated and resolved.',
          confirmResolve: true,
        },
      },
      createReply(),
    );

    expect(result).toEqual({
      ok: true,
      alert: expect.objectContaining({
        id: 'alert-1',
        status: 'resolved',
        resolvedAt: '2026-06-21T14:00:00.000Z',
        resolvedByUserId: 'admin-1',
        resolutionNote: 'Validated and resolved.',
        resolutionType: 'scanner_validated',
      }),
    });
    expect(resolveFinanceIntegrityAlertWithScannerValidationMock).toHaveBeenCalledWith({
      alertId: 'alert-1',
      note: 'Validated and resolved.',
      resolvedByUserId: 'admin-1',
    });
  });

  it('returns lifecycle validation errors for finance integrity alert resolve', async () => {
    resolveFinanceIntegrityAlertWithScannerValidationMock.mockRejectedValueOnce(
      new FinanceIntegrityAlertLifecycleErrorMock('Cannot resolve alert because the issue is still detected.', 409),
    );
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance-integrity/alerts/:alertId/resolve')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        params: { alertId: 'alert-1' },
        body: {
          note: 'Validated and resolved.',
          confirmResolve: true,
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 409,
      body: {
        ok: false,
        message: 'Cannot resolve alert because the issue is still detected.',
      },
    });
  });

  it('runs settlement schedule dry-run through the admin route', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/admin/finance/settlement-schedules/dry-run')?.(
      {
        authUser: { role: 'admin' },
        query: {
          runDate: '2026-01-21',
          vendorId: 'yalispor',
          limit: '10',
        },
      },
      reply,
    );

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      writesPerformed: false,
      runDate: '2026-01-21',
    }));
    expect(getSettlementScheduleDryRunMock).toHaveBeenCalledWith({
      runDate: '2026-01-21',
      vendorId: 'yalispor',
      limit: 10,
    });
  });

  it('requires admin access for settlement schedule dry-run', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/admin/finance/settlement-schedules/dry-run')?.(
      {
        authUser: { role: 'vendor' },
        query: {},
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(getSettlementScheduleDryRunMock).not.toHaveBeenCalled();
  });

  it('requires confirmation for scheduled settlement draft creation', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance/settlement-schedules/create-drafts')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        body: {
          runDate: '2026-01-21',
        },
      },
      reply,
    );

    expect(result).toEqual({
      status: 400,
      body: {
        message: 'confirmAutoSettlementDrafts must be true to create scheduled settlement drafts.',
        writesPerformed: false,
      },
    });
    expect(createSettlementScheduleDraftsMock).not.toHaveBeenCalled();
  });

  it('reports the UTC day-end guard as a non-writing Admin rejection on both write routes', async () => {
    const reason = 'Scheduled settlement drafts for 2026-01-21 cannot be created before 2026-01-22T00:00:00.000Z (UTC day end).';
    createSettlementScheduleDraftsMock.mockRejectedValueOnce(new Error(reason));
    runSettlementScheduleAutoDraftJobMock.mockRejectedValueOnce(new Error(reason));
    const posts = createRegisteredPostRoutes();
    const drafts = await posts.get('/admin/finance/settlement-schedules/create-drafts')?.(
      { authUser: { id: 'admin-1', role: 'admin' }, body: { runDate: '2026-01-21', confirmAutoSettlementDrafts: true } },
      createReply(),
    );
    const job = await posts.get('/admin/finance/settlement-schedules/run-auto-draft-job')?.(
      { authUser: { id: 'admin-1', role: 'admin' }, body: { runDate: '2026-01-21', confirmScheduledSettlementAutoDraftJob: true } },
      createReply(),
    );
    expect(drafts).toEqual({ status: 400, body: { message: reason, writesPerformed: false } });
    expect(job).toEqual({ status: 400, body: { message: reason, writesPerformed: false } });
  });

  it('creates scheduled settlement drafts through the admin route', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance/settlement-schedules/create-drafts')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        body: {
          runDate: '2026-01-21',
          vendorId: 'yalispor',
          limit: 5,
          confirmAutoSettlementDrafts: true,
        },
      },
      reply,
    );

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      writesPerformed: true,
    }));
    expect(createSettlementScheduleDraftsMock).toHaveBeenCalledWith({
      runDate: '2026-01-21',
      vendorId: 'yalispor',
      limit: 5,
      confirmAutoSettlementDrafts: true,
      createdBy: 'admin-1',
    });
  });

  it('returns scheduled auto draft job status through the admin route', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/admin/finance/settlement-schedules/auto-draft-job-status')?.(
      {
        authUser: { role: 'admin' },
      },
      reply,
    );

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      writesPerformed: false,
      mode: 'DRY_RUN',
    }));
    expect(getSettlementScheduleAutoDraftJobStatusMock).toHaveBeenCalled();
  });

  it('requires admin access for scheduled auto draft job status', async () => {
    const gets = createRegisteredGetRoutes();
    const reply = createReply();

    const result = await gets.get('/admin/finance/settlement-schedules/auto-draft-job-status')?.(
      {
        authUser: { role: 'vendor' },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(getSettlementScheduleAutoDraftJobStatusMock).not.toHaveBeenCalled();
  });

  it('runs scheduled auto draft job through the admin route', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance/settlement-schedules/run-auto-draft-job')?.(
      {
        authUser: { id: 'admin-1', role: 'admin' },
        body: {
          runDate: '2026-01-21',
          confirmScheduledSettlementAutoDraftJob: true,
        },
      },
      reply,
    );

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      writesPerformed: false,
    }));
    expect(runSettlementScheduleAutoDraftJobMock).toHaveBeenCalledWith(expect.objectContaining({
      runDate: '2026-01-21',
      confirmScheduledSettlementAutoDraftJob: true,
      triggeredBy: 'admin-1',
    }));
  });

  it('passes a persisted FAILED job result through the admin route without claiming success', async () => {
    runSettlementScheduleAutoDraftJobMock.mockResolvedValueOnce({
      ok: false,
      writesPerformed: false,
      runDate: '2026-01-21',
      mode: 'WRITE',
      enabled: true,
      dryRun: false,
      summary: {
        vendorsChecked: null, dueVendors: null, readyVendors: null,
        createdDrafts: null, skipped: null, blocked: null, existingDrafts: null,
      },
      vendors: [],
      notes: ['Historical failure.'],
      jobRun: {
        id: 'existing-run', status: 'FAILED', startedAt: '2026-01-21T01:00:00.000Z',
        finishedAt: '2026-01-21T01:01:00.000Z', recordedWritesPerformed: false,
      },
    });
    const result = await createRegisteredPostRoutes().get('/admin/finance/settlement-schedules/run-auto-draft-job')?.(
      { authUser: { id: 'admin-1', role: 'admin' }, body: { runDate: '2026-01-21', confirmScheduledSettlementAutoDraftJob: true } },
      createReply(),
    );
    expect(result).toEqual(expect.objectContaining({
      ok: false,
      summary: expect.objectContaining({ createdDrafts: null }),
      jobRun: expect.objectContaining({ status: 'FAILED' }),
    }));
  });

  it('does not claim zero writes when scheduled job reporting itself throws', async () => {
    const { SettlementJobReportingPersistenceError } = await import('../backend/src/modules/finance/settlement-schedule-job.service.js');
    runSettlementScheduleAutoDraftJobMock.mockRejectedValueOnce(new SettlementJobReportingPersistenceError('JobRun reporting unavailable.'));
    const result = await createRegisteredPostRoutes().get('/admin/finance/settlement-schedules/run-auto-draft-job')?.(
      { authUser: { id: 'admin-1', role: 'admin' }, body: { runDate: '2026-01-21', confirmScheduledSettlementAutoDraftJob: true } },
      createReply(),
    );
    expect(result).toEqual({ status: 503, body: {
      message: 'JobRun reporting unavailable.', writesPerformed: true,
      confirmedCreatedDraftCount: 1, jobRunFinalized: false,
    } });
  });

  it('requires admin access for scheduled auto draft job trigger', async () => {
    const posts = createRegisteredPostRoutes();
    const reply = createReply();

    const result = await posts.get('/admin/finance/settlement-schedules/run-auto-draft-job')?.(
      {
        authUser: { role: 'vendor' },
        body: { confirmScheduledSettlementAutoDraftJob: true },
      },
      reply,
    );

    expect(result).toEqual({
      status: 403,
      body: { message: 'Admin access required.' },
    });
    expect(runSettlementScheduleAutoDraftJobMock).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'fixed', 'external_provider'])('accepts supported shippingMode value %s', async (shippingMode) => {
    const response = await updateFinancialProfile({
      commissionPercent: 10,
      shippingMode,
    });

    expect(response.statusCode).toBe(200);
    expect(response.payload).toEqual(
      expect.objectContaining({
        vendorId: 'sporjinal',
        shippingMode: 'fixed',
      }),
    );
    expect(upsertVendorFinancialProfileMock).toHaveBeenCalledWith(
      'sporjinal',
      {
        commissionPercent: 10,
        shippingMode,
      },
      expect.objectContaining({
        actor: expect.objectContaining({
          userId: null,
          email: null,
        }),
      }),
    );
  });

  it('preserves existing behavior when shippingMode is omitted', async () => {
    const response = await updateFinancialProfile({
      commissionPercent: 12,
    });

    expect(response.statusCode).toBe(200);
    expect(response.payload).toEqual(
      expect.objectContaining({
        vendorId: 'sporjinal',
        source: 'configured',
      }),
    );
    expect(upsertVendorFinancialProfileMock).toHaveBeenCalledWith(
      'sporjinal',
      {
        commissionPercent: 12,
      },
      expect.objectContaining({
        actor: expect.objectContaining({
          userId: null,
          email: null,
        }),
      }),
    );
  });

  it.each([
    ['unknown', 'manual'],
    ['empty', ''],
    ['non-string number', 123],
    ['non-string boolean', true],
    ['null', null],
    ['object', { value: 'fixed' }],
    ['array', ['fixed']],
  ])('rejects %s shippingMode values', async (_label, shippingMode) => {
    const response = await updateFinancialProfile({
      commissionPercent: 10,
      shippingMode,
    });

    expect(response.statusCode).toBe(400);
    expect(response.payload).toEqual({ message: 'shippingMode must be disabled, fixed, or external_provider.' });
    expect(upsertVendorFinancialProfileMock).not.toHaveBeenCalled();
  });

  it('keeps the successful response shape unchanged for valid profile updates', async () => {
    upsertVendorFinancialProfileMock.mockResolvedValueOnce({
      vendorId: 'sporjinal',
      commissionPercent: '12.00',
      commissionVatPercent: '18.00',
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: null,
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY',
      autoSettlementDraftEnabled: false,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
      active: true,
      source: 'configured',
    });

    const response = await updateFinancialProfile({
      commissionPercent: 12,
      commissionVatPercent: 18,
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: null,
      active: true,
    });

    expect(response.statusCode).toBe(200);
    expect(response.payload).toEqual({
      vendorId: 'sporjinal',
      commissionPercent: '12.00',
      commissionVatPercent: '18.00',
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: null,
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY',
      weeklySettlementDay: 'WEDNESDAY',
      autoSettlementDraftEnabled: false,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
      active: true,
      source: 'configured',
    });
  });
});

describe('Correction05 explicit review scope and exact legacy Admin contracts',()=>{
  async function appWithRealAuthentication(){
    const {default:Fastify}=await import('../backend/node_modules/fastify/fastify.js');
    const actual=await vi.importActual<typeof import('../backend/src/modules/auth/auth.middleware.js')>('../backend/src/modules/auth/auth.middleware.js');
    const {createAuthMiddleware}=await import('../backend/src/modules/auth/auth.middleware.js');
    const {createAuthService}=await import('../backend/src/modules/auth/auth.service.js');
    const service={inspectToken:vi.fn(async(token:string)=>({jwtVerifySuccess:token!=='invalid',userLookupSuccess:token!=='invalid',authFailureStage:token==='invalid'?'jwt_verify_failed':null,authFailureReason:token==='invalid'?'invalid_token':undefined,user:token==='invalid'?null:{id:token==='vendor'?'verified-vendor-actor':'verified-admin-actor',email:'synthetic@example.test',name:'Synthetic',role:token==='vendor'?'vendor':'admin',status:'active'}})),verifyCsrfToken:vi.fn((_token:string,csrf:string)=>csrf==='synthetic-csrf')};
    vi.mocked(createAuthService).mockReturnValueOnce(service as unknown as ReturnType<typeof createAuthService>);
    vi.mocked(createAuthMiddleware).mockImplementationOnce(auth=>actual.createAuthMiddleware(auth,{exposeAuthDiagnostics:false}));
    const app=Fastify();registerFinanceRoutes(app,{} as never);return app;
  }
  beforeEach(()=>{scopeReview.list.mockReset();scopeReview.detail.mockReset();scopeReview.acknowledge.mockReset();scopeReview.resolve.mockReset();scopeReview.reopen.mockReset();scopeReview.list.mockResolvedValue({ok:true,writesPerformed:false,terminalReviews:{items:[],count:0,limit:25,offset:0,error:null},legacyCandidates:{items:[],count:0,limit:1,offset:0,error:null}});scopeReview.detail.mockResolvedValue({id:'exact-review',observedVendorId:null});scopeReview.acknowledge.mockResolvedValue({id:'exact-review',observedVendorId:null,status:'ACKNOWLEDGED'});scopeReview.resolve.mockResolvedValue({id:'exact-review',observedVendorId:null,status:'RESOLVED'});scopeReview.reopen.mockResolvedValue({id:'exact-review',observedVendorId:null,status:'ACTIVE'});});
  it('accepts supported limit1 and independent branch offsets/count contracts without incidental Vendor header',async()=>{
    const app=await appWithRealAuthentication();try{
      const res=await app.inject({url:'/admin/finance/refund-reviews?vendorId=vendor-a&terminalLimit=25&terminalOffset=50&legacyLimit=1&legacyOffset=7',headers:{authorization:'Bearer admin'}});expect(res.statusCode).toBe(200);expect(scopeReview.list).toHaveBeenLastCalledWith(expect.objectContaining({vendorId:'vendor-a',terminal:{limit:25,offset:50},legacy:{limit:1,offset:7}}));
      await app.inject({url:'/admin/finance/refund-reviews?terminalLimit=1&legacyLimit=25&legacyOffset=50',headers:{authorization:'Bearer admin','x-vendor-id':'incidental-b'}});expect(scopeReview.list).toHaveBeenLastCalledWith(expect.objectContaining({vendorId:null,terminal:{limit:1,offset:0},legacy:{limit:25,offset:50}}));
      await app.inject({url:'/admin/finance/refund-reviews?vendorId=vendor-a&terminalLimit=0&terminalOffset=-2&legacyLimit=999',headers:{authorization:'Bearer admin','x-vendor-id':'incidental-b'}});expect(scopeReview.list).toHaveBeenLastCalledWith(expect.objectContaining({vendorId:'vendor-a',terminal:{limit:1,offset:0},legacy:{limit:250,offset:0}}));
    }finally{await app.close();}
  });
  it.each(['','invalid','vendor'])('does not bypass authentication/Admin authorization without Vendor header (%s)',async token=>{
    const app=await appWithRealAuthentication();try{const headers=token?{authorization:'Bearer '+token}:{};
      for(const path of ['/admin/finance/refund-reviews','/admin/finance/legacy-refund-reviews/exact-review']){const res=await app.inject({url:path,headers});expect(res.statusCode).toBe(token==='vendor'?403:401);}
      const res=await app.inject({url:'/admin/finance/legacy-refund-reviews/exact-review/acknowledge',method:'POST',headers,payload:{expectedStatus:'ACTIVE',expectedUpdatedAt:'2026-07-04T00:00:00Z',expectedOccurrenceCount:1}});expect(res.statusCode).toBe(token==='vendor'?403:401);expect(scopeReview.list).not.toHaveBeenCalled();expect(scopeReview.detail).not.toHaveBeenCalled();expect(scopeReview.acknowledge).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('preserves exact legacy identity, server actor, freshness and cookie CSRF without selected Vendor header',async()=>{
    const app=await appWithRealAuthentication();try{
      const get=await app.inject({url:'/admin/finance/legacy-refund-reviews/exact-review',headers:{cookie:'sporgym_session=admin'}});expect(get.statusCode).toBe(200);expect(scopeReview.detail).toHaveBeenCalledExactlyOnceWith('exact-review');
      const freshness={expectedStatus:'ACTIVE',expectedUpdatedAt:'2026-07-04T00:00:00Z',expectedOccurrenceCount:1,note:'Existing note'};
      const rejected=await app.inject({url:'/admin/finance/legacy-refund-reviews/exact-review/acknowledge',method:'POST',headers:{cookie:'sporgym_session=admin'},payload:freshness});expect(rejected.statusCode).toBe(403);expect(scopeReview.acknowledge).not.toHaveBeenCalled();
      for(const action of ['acknowledge','resolve','reopen']){const res=await app.inject({url:'/admin/finance/legacy-refund-reviews/exact-review/'+action,method:'POST',headers:{cookie:'sporgym_session=admin','x-csrf-token':'synthetic-csrf'},payload:{...freshness,expectedStatus:action==='resolve'?'ACKNOWLEDGED':action==='reopen'?'RESOLVED':'ACTIVE',...(action==='resolve'?{resolutionOutcome:'INSUFFICIENT_EVIDENCE'}:{}),actorUserId:'untrusted-body-actor'}});expect(res.statusCode).toBe(200);}
      expect(scopeReview.acknowledge).toHaveBeenCalledWith(expect.objectContaining({reviewId:'exact-review',actorUserId:'verified-admin-actor',note:'Existing note',freshness:expect.objectContaining({expectedStatus:'ACTIVE',expectedOccurrenceCount:1})}));expect(scopeReview.resolve).toHaveBeenCalledWith(expect.objectContaining({reviewId:'exact-review',actorUserId:'verified-admin-actor',resolutionOutcome:'INSUFFICIENT_EVIDENCE'}));expect(scopeReview.reopen).toHaveBeenCalledWith(expect.objectContaining({reviewId:'exact-review',actorUserId:'verified-admin-actor'}));
    }finally{await app.close();}
  });
});
