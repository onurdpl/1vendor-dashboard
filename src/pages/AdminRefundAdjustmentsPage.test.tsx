import {adjustmentHistoryFixture} from '../../tests/support/finance-position-ui-fixtures';
import {getCurrentVendorContext} from '../lib/auth/vendorContext';
const historyFixtureAdjustments=vi.hoisted(()=>new Map<string,RefundAdjustmentRecord>());
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminRefundAdjustmentsPage } from './AdminRefundAdjustmentsPage';
import {
  acknowledgeAdminRefundReview,
  acknowledgeAdminLegacyRefundReview,
  getAdminLegacyRefundReview,
  getAdminRefundReview,
  getAdminFinancialCorrectionPreview,
  getZeroNetReconciliationAcknowledgement,
  acknowledgeZeroNetReconciliation,
  getPaidFinancialCorrectionState,
  applyPaidFinancialCorrectionDebt,
  getPaidFinancialCorrectionCreditState,
  applyPaidFinancialCorrectionCredit,
  getBeforeSettlementFinancialCorrectionCreditState,
  applyBeforeSettlementFinancialCorrectionCredit,
  getBeforeSettlementFinancialCorrectionDeductionState,
  applyBeforeSettlementFinancialCorrectionDeduction,
  getApprovedSettlementFinancialCorrectionCreditState,
  applyApprovedSettlementFinancialCorrectionCredit,
  getApprovedSettlementFinancialCorrectionDeductionState,
  applyApprovedSettlementFinancialCorrectionDeduction,
  getDraftPayoutFinancialCorrectionState,
  applyDraftPayoutFinancialCorrection,
  getReviewPayoutFinancialCorrectionState,
  applyReviewPayoutFinancialCorrection,
  listAdminRefundReviews,
  listRefundAdjustments,
  reopenAdminRefundReview,
  reopenAdminLegacyRefundReview,
  resolveAdminRefundReview,
  resolveAdminLegacyRefundReview,
  syncLegacyRefundReviews,
  type AdminRefundReviewsResponse,
  type RefundAdjustmentRecord,
  type RefundAdjustmentsListResponse,
  type LegacyRefundFinanceCandidate,
  type LegacyRefundReviewDetail,
  type TerminalRefundReview,
  type TerminalRefundReviewDetail,
  type AdminFinancialCorrectionPreview,
  type ZeroNetReconciliationAcknowledgement,
  type PaidFinancialCorrectionApplication,
  type PaidFinancialCorrectionCreditApplication,
  type BeforeSettlementFinancialCorrectionCreditApplication,
  type BeforeSettlementFinancialCorrectionDeductionApplication,
  type ApprovedSettlementFinancialCorrectionCreditApplication,
  type ApprovedSettlementFinancialCorrectionDeductionApplication,
  type DraftPayoutFinancialCorrectionApplication,
  type ReviewPayoutFinancialCorrectionApplication,
} from '../features/finance/refundAdjustmentsApi';
import { clearToken, markAuthConfirmed, setCurrentVendorId, setSession, type CurrentUser } from '../lib/auth';

import { runtimeConfig } from '../config/runtime';
import { verifyAdminVendorSelection } from '../lib/auth/vendorContext';

vi.mock('../features/finance/refundAdjustmentsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/finance/refundAdjustmentsApi')>();
  return {
    ...actual,
    listAdminRefundReviews: vi.fn(),
    listRefundAdjustments: vi.fn(),
    listRefundAdjustmentHistory:vi.fn(async input=>{const data=await listRefundAdjustments({vendorId:input.vendorId,signal:input.signal});if(data.records.some(r=>r.vendorId!==input.vendorId))throw Error('Adjustment response does not match the selected Vendor.');for(const r of data.records)historyFixtureAdjustments.set(input.vendorId+':'+r.id,r);return adjustmentHistoryFixture(input.vendorId,data.records,input.query,getCurrentVendorContext().vendorName);}),
    getRefundAdjustmentHistoryDetail:vi.fn(async(v,id)=>historyFixtureAdjustments.get(v+':'+id)),
    getAdminRefundReview: vi.fn(),
    getAdminFinancialCorrectionPreview: vi.fn(),
    getZeroNetReconciliationAcknowledgement: vi.fn(),
    acknowledgeZeroNetReconciliation: vi.fn(),
    getPaidFinancialCorrectionState: vi.fn(),
    applyPaidFinancialCorrectionDebt: vi.fn(),
    getPaidFinancialCorrectionCreditState: vi.fn(),
    applyPaidFinancialCorrectionCredit: vi.fn(),
    getBeforeSettlementFinancialCorrectionCreditState: vi.fn(),
    applyBeforeSettlementFinancialCorrectionCredit: vi.fn(),
    getBeforeSettlementFinancialCorrectionDeductionState: vi.fn(),
    applyBeforeSettlementFinancialCorrectionDeduction: vi.fn(),
    getApprovedSettlementFinancialCorrectionCreditState: vi.fn(),
    applyApprovedSettlementFinancialCorrectionCredit: vi.fn(),
    getApprovedSettlementFinancialCorrectionDeductionState: vi.fn(),
    applyApprovedSettlementFinancialCorrectionDeduction: vi.fn(),
    getDraftPayoutFinancialCorrectionState: vi.fn(),
    applyDraftPayoutFinancialCorrection: vi.fn(),
    getReviewPayoutFinancialCorrectionState: vi.fn(),
    applyReviewPayoutFinancialCorrection: vi.fn(),
    acknowledgeAdminRefundReview: vi.fn(),
    resolveAdminRefundReview: vi.fn(),
    reopenAdminRefundReview: vi.fn(),
    syncLegacyRefundReviews: vi.fn(),
    getAdminLegacyRefundReview: vi.fn(),
    acknowledgeAdminLegacyRefundReview: vi.fn(),
    resolveAdminLegacyRefundReview: vi.fn(),
    reopenAdminLegacyRefundReview: vi.fn(),
  };
});

const listRefundAdjustmentsMock = vi.mocked(listRefundAdjustments);
const listAdminRefundReviewsMock = vi.mocked(listAdminRefundReviews);
const getAdminRefundReviewMock = vi.mocked(getAdminRefundReview);
const getAdminFinancialCorrectionPreviewMock = vi.mocked(getAdminFinancialCorrectionPreview);
const getZeroNetAcknowledgementMock = vi.mocked(getZeroNetReconciliationAcknowledgement);
const acknowledgeZeroNetMock = vi.mocked(acknowledgeZeroNetReconciliation);
const getPaidCorrectionStateMock = vi.mocked(getPaidFinancialCorrectionState);
const applyPaidCorrectionMock = vi.mocked(applyPaidFinancialCorrectionDebt);
const getPaidCreditStateMock = vi.mocked(getPaidFinancialCorrectionCreditState);
const applyPaidCreditMock = vi.mocked(applyPaidFinancialCorrectionCredit);
const getBeforeSettlementCreditStateMock = vi.mocked(getBeforeSettlementFinancialCorrectionCreditState);
const applyBeforeSettlementCreditMock = vi.mocked(applyBeforeSettlementFinancialCorrectionCredit);
const getBeforeSettlementDeductionStateMock = vi.mocked(getBeforeSettlementFinancialCorrectionDeductionState);
const applyBeforeSettlementDeductionMock = vi.mocked(applyBeforeSettlementFinancialCorrectionDeduction);
const getApprovedSettlementCreditStateMock = vi.mocked(getApprovedSettlementFinancialCorrectionCreditState);
const applyApprovedSettlementCreditMock = vi.mocked(applyApprovedSettlementFinancialCorrectionCredit);
const getApprovedSettlementDeductionStateMock = vi.mocked(getApprovedSettlementFinancialCorrectionDeductionState);
const applyApprovedSettlementDeductionMock = vi.mocked(applyApprovedSettlementFinancialCorrectionDeduction);
const getDraftPayoutCorrectionStateMock = vi.mocked(getDraftPayoutFinancialCorrectionState);
const applyDraftPayoutCorrectionMock = vi.mocked(applyDraftPayoutFinancialCorrection);
const getReviewPayoutCorrectionStateMock = vi.mocked(getReviewPayoutFinancialCorrectionState);
const applyReviewPayoutCorrectionMock = vi.mocked(applyReviewPayoutFinancialCorrection);
const acknowledgeAdminRefundReviewMock = vi.mocked(acknowledgeAdminRefundReview);
const resolveAdminRefundReviewMock = vi.mocked(resolveAdminRefundReview);
const reopenAdminRefundReviewMock = vi.mocked(reopenAdminRefundReview);
const syncLegacyRefundReviewsMock = vi.mocked(syncLegacyRefundReviews);
const getAdminLegacyRefundReviewMock = vi.mocked(getAdminLegacyRefundReview);
const acknowledgeAdminLegacyRefundReviewMock = vi.mocked(acknowledgeAdminLegacyRefundReview);
const resolveAdminLegacyRefundReviewMock = vi.mocked(resolveAdminLegacyRefundReview);
const reopenAdminLegacyRefundReviewMock = vi.mocked(reopenAdminLegacyRefundReview);

function reviewResponse(overrides: Partial<AdminRefundReviewsResponse> = {}): AdminRefundReviewsResponse {
  return {
    ok: true,
    writesPerformed: false,
    terminalReviews: { error: null, count: 0, limit: 25, offset: 0, items: [] },
    legacyCandidates: { error: null, count: 0, limit: 25, offset: 0, items: [] },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const adminUser: CurrentUser = {
  email: 'admin@example.com',
  name: 'Admin User',
  role: 'admin',
  status: 'active',
  vendorAccess: ['yalispor', 'sporjinal'],
  vendorDetails: [{ vendorId: 'yalispor', vendorName: 'Yalı Spor' }, { vendorId: 'sporjinal', vendorName: 'Sporjinal' }],
  canSwitchVendors: true,
  defaultVendorId: 'yalispor',
};

function makeAdjustment(overrides: Partial<RefundAdjustmentRecord>): RefundAdjustmentRecord {
  return {
    id: 'raw-adjustment-id-00000000',
    refundRecordId: 'raw-refund-record-id-00000000',
    refundFinanceLedgerEntryId: 'raw-ledger-id-00000000',
    vendorId: 'yalispor',
    originalOrderId: 'raw-order-id-00000000',
    originalSettlementApprovalId: 'raw-settlement-id-00000000',
    originalSettlementApprovalLineId: 'raw-settlement-line-id-00000000',
    originalSettlementCommissionInvoiceId: 'raw-commission-invoice-id-00000000',
    status: 'pending',
    amountMinor: 42500,
    originalAmountMinor: 42500,
    appliedAmountMinor: 0,
    remainingAmountMinor: 42500,
    currencyCode: 'TRY',
    reason: 'Refund review required before vendor payment.',
    createdAt: '2026-07-01T09:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
    appliedSettlementApprovalId: null,
    appliedSettlementApprovalLineId: null,
    blockedReason: null,
    createdBy: 'admin@example.com',
    applications: [],
    events: [
      {
        id: 'raw-event-id-00000000',
        eventType: 'created',
        createdAt: '2026-07-01T09:05:00.000Z',
      },
    ],
    references: {
      orderLabel: 'Order #1097',
      refundLabel: 'Refund #RF-1097',
      originalSettlementLabel: 'SET-20260701-YALISPOR',
      originalCommissionInvoiceLabel: 'Invoice INV-1097',
    },
    ...overrides,
  };
}

const adjustments: RefundAdjustmentRecord[] = [
  makeAdjustment({ id: 'adjustment-pending', status: 'pending' }),
  makeAdjustment({
    id: 'adjustment-partial',
    status: 'partially_applied',
    amountMinor: 98000,
    originalAmountMinor: 98000,
    appliedAmountMinor: 36000,
    remainingAmountMinor: 62000,
    reason: 'Vendor debt balance offset pending.',
    updatedAt: '2026-07-02T10:00:00.000Z',
    references: {
      orderLabel: 'Order #1098',
      refundLabel: 'Refund #RF-1098',
      originalSettlementLabel: 'SET-20260702-YALISPOR',
      originalCommissionInvoiceLabel: null,
    },
  }),
  makeAdjustment({ id: 'adjustment-applied', status: 'applied', updatedAt: '2026-07-03T10:00:00.000Z' }),
  makeAdjustment({
    id: 'adjustment-blocked',
    status: 'blocked',
    blockedReason: 'Vendor debt exists',
    updatedAt: '2026-07-04T10:00:00.000Z',
  }),
  makeAdjustment({ id: 'adjustment-cancelled', status: 'cancelled', updatedAt: '2026-07-05T10:00:00.000Z' }),
];

function response(records = adjustments): RefundAdjustmentsListResponse {
  return {
    ok: true,
    writesPerformed: false,
    count: records.length,
    statuses: {
      pending: records.filter((record) => record.status === 'pending').length,
      partially_applied: records.filter((record) => record.status === 'partially_applied').length,
      applied: records.filter((record) => record.status === 'applied').length,
      blocked: records.filter((record) => record.status === 'blocked').length,
      cancelled: records.filter((record) => record.status === 'cancelled').length,
    },
    records,
  };
}

function makeTerminalReview(overrides: Partial<TerminalRefundReview> = {}): TerminalRefundReview {
  return {
    type: 'terminal_conflict', id: 'review-1', status: 'ACTIVE', resolutionOutcome: null,
    sourceShopifyRefundId: 'refund-1', sourceShopifyOrderId: 'order-1',
    vendorAllocationId: 'allocation-1', economicVendorId: 'yalispor', vendorName: 'Yalı Spor',
    terminalRefundFinanceLedgerEntryId: 'ledger-1', storedEvidenceSnapshotId: 'snapshot-1',
    conflictCategory: 'refund_evidence_hash_mismatch', storedEvidenceHash: 'stored-hash', incomingEvidenceHash: 'incoming-hash',
    occurrenceCount: 2, firstObservedAt: '2026-07-01T00:00:00Z', lastObservedAt: '2026-07-02T00:00:00Z',
    createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-02T00:00:00Z',
    acceptedRecordedAmount: '42.00', acceptedRecordedCurrency: 'TRY',
    ...overrides,
  };
}

function makeTerminalDetail(overrides: Partial<TerminalRefundReviewDetail> = {}): TerminalRefundReviewDetail {
  return {
    ...makeTerminalReview(),
    evidenceVersion: 'v1', normalizationVersion: 'n1',
    conflictSummary: { changed: ['amount'] },
    events: [{
      id: 'event-detected', eventType: 'DETECTED', actorUserId: null, actorName: null,
      note: null, resolutionOutcome: null, createdAt: '2026-07-01T00:00:00Z',
    }],
    ...overrides,
  };
}

function makeCorrectionPreview(overrides: Partial<AdminFinancialCorrectionPreview> = {}): AdminFinancialCorrectionPreview {
  return {
    previewFingerprint: 'financial-correction-preview-v1:verified',
    reviewId: 'review-1', sourceShopifyRefundId: 'refund-1', sourceShopifyOrderId: 'order-1',
    vendorAllocationId: 'allocation-1', vendorId: 'yalispor',
    historicalSaleFinanceLedgerEntryId: 'sale-1', acceptedRefundFinanceLedgerEntryId: 'ledger-1',
    currency: 'TRY',
    acceptedEvidence: { id: 'snapshot-1', hash: 'accepted-hash', version: 1, normalizationVersion: 1 },
    incomingEvidence: { id: 'incoming-1', hash: 'incoming-hash', version: 1, normalizationVersion: 1 },
    commissionPercent: '10', commissionVatPercent: '20',
    accepted: { refundAmountMinor: 10000, commissionReversalMinor: 1000, commissionVatReversalMinor: 200, vendorPayableReversalMinor: 8800 },
    corrected: { refundAmountMinor: 12000, commissionReversalMinor: 1200, commissionVatReversalMinor: 240, vendorPayableReversalMinor: 10560 },
    difference: { refundAmountMinor: 2000, commissionReversalMinor: 200, commissionVatReversalMinor: 40, vendorPayableReversalMinor: 1760 },
    economicDirection: 'VENDOR_DEDUCTION',
    ...overrides,
  };
}

const zeroNetAcknowledgement: ZeroNetReconciliationAcknowledgement = {
  id: 'zero-net-1', reviewId: 'review-1', resolvedReviewEventId: 'event-resolved',
  acceptedEvidenceSnapshotId: 'snapshot-1', incomingConflictEvidenceId: 'incoming-1',
  previewFingerprint: 'financial-correction-preview-v1:verified', economicDirection: 'NONE',
  vendorPayableDifferenceMinor: 0, acknowledgedByUserId: 'admin-1',
  acknowledgedAt: '2026-09-25T12:00:00.000Z', note: null,
};

const appliedPaidCorrection: PaidFinancialCorrectionApplication = {
  id: 'correction-1', reviewId: 'review-1', status: 'APPLIED', economicDirection: 'VENDOR_DEDUCTION',
  authorizedDebtMinor: 1760, currency: 'TRY', authorizedByUserId: 'admin-1', reason: 'Verified evidence',
  authorizedAt: '2026-09-25T12:00:00Z', appliedAt: '2026-09-25T12:00:00Z',
  previewFingerprint: 'financial-correction-preview-v1:verified', historicalPayoutBatchId: 'paid-batch-1',
  historicalPayoutPaidAt: '2026-09-20T12:00:00Z', vendorBalanceEventId: 'debt-1',
};

const appliedPaidCredit: PaidFinancialCorrectionCreditApplication = {
  id: 'correction-credit-1', reviewId: 'review-1', creditId: 'credit-1', grossCreditMinor: 1760,
  currency: 'TRY', status: 'APPLIED', direction: 'VENDOR_CREDIT', authorizedByUserId: 'admin-1',
  authorizedAt: '2026-09-25T12:00:00Z', appliedAt: '2026-09-25T12:00:00Z',
  reason: 'Verified credit evidence', previewFingerprint: 'financial-correction-preview-v1:verified',
  historicalPayoutBatchId: 'paid-batch-1', historicalPayoutPaidAt: '2026-09-20T12:00:00Z',
  settlementApprovalId: null, settlementStatus: null, payoutBatchId: null, payoutStatus: null,
};

const appliedBeforeSettlementCredit: BeforeSettlementFinancialCorrectionCreditApplication = {
  id: 'correction-before-1', reviewId: 'review-1', creditId: 'credit-before-1', grossCreditMinor: 1760,
  currency: 'TRY', status: 'APPLIED', direction: 'VENDOR_CREDIT', route: 'BEFORE_SETTLEMENT_VENDOR_CREDIT',
  authorizedByUserId: 'admin-1', authorizedAt: '2026-09-25T12:00:00Z', appliedAt: '2026-09-25T12:00:00Z',
  reason: 'Verified before-settlement evidence', previewFingerprint: 'financial-correction-preview-v1:verified',
  settlementApprovalId: null, settlementStatus: null, payoutBatchId: null, payoutStatus: null,
};

const appliedBeforeSettlementDeduction: BeforeSettlementFinancialCorrectionDeductionApplication = {
  id: 'correction-deduction-1', reviewId: 'review-1', deductionId: 'deduction-1', grossDeductionMinor: 1760,
  currency: 'TRY', status: 'APPLIED', direction: 'VENDOR_DEDUCTION', route: 'BEFORE_SETTLEMENT_VENDOR_DEDUCTION',
  authorizedByUserId: 'admin-1', authorizedAt: '2026-09-25T12:00:00Z', appliedAt: '2026-09-25T12:00:00Z',
  reason: 'Verified before-settlement deduction', previewFingerprint: 'financial-correction-preview-v1:verified',
  settlementApprovalId: null, settlementStatus: null, payoutBatchId: null, payoutStatus: null,
};

const appliedApprovedSettlementCredit: ApprovedSettlementFinancialCorrectionCreditApplication = {
  ...appliedBeforeSettlementCredit,
  id: 'correction-approved-1', creditId: 'credit-approved-1',
  route: 'APPROVED_SETTLEMENT_VENDOR_CREDIT',
  historicalApprovedSettlementId: 'historical-approval-1',
  historicalApprovedSettlementAt: '2026-09-20T12:00:00Z',
  historicalApprovedSettlementNetMinor: 100000,
};

const appliedApprovedSettlementDeduction: ApprovedSettlementFinancialCorrectionDeductionApplication = {
  ...appliedBeforeSettlementDeduction,
  id: 'correction-approved-deduction-1', deductionId: 'deduction-approved-1',
  route: 'APPROVED_SETTLEMENT_VENDOR_DEDUCTION',
  historicalApprovedSettlementId: 'historical-approval-1',
  historicalApprovedSettlementAt: '2026-09-20T12:00:00Z',
  historicalApprovedSettlementNetMinor: 100000,
  coverageId: 'coverage-1', coverageAmountMinor: 1760, coverageStatus: 'ACTIVE',
};

const appliedDraftPayoutCorrection: DraftPayoutFinancialCorrectionApplication = {
  id: 'draft-correction-1', reviewId: 'review-1', route: 'DRAFT_PAYOUT_VENDOR_DEDUCTION',
  status: 'APPLIED', direction: 'VENDOR_DEDUCTION', amountMinor: 1760, currency: 'TRY',
  creditId: null, deductionId: 'draft-deduction-1', coverageId: 'draft-coverage-1',
  historicalApprovedSettlementId: 'historical-approval-1', historicalPayoutBatchId: 'draft-payout-1',
  historicalPayoutNetMinor: 100000, historicalPayoutGrossMinor: 120000,
  historicalPayoutDebtOffsetMinor: 0, historicalPayoutCancelledAt: '2026-09-25T12:00:00Z',
  authorizedByUserId: 'admin-1', reason: 'Verified draft correction',
  authorizedAt: '2026-09-25T12:00:00Z', appliedAt: '2026-09-25T12:00:00Z',
  previewFingerprint: 'financial-correction-preview-v1:verified',
};
const appliedReviewPayoutCorrection: ReviewPayoutFinancialCorrectionApplication = {
  ...appliedDraftPayoutCorrection,
  id: 'review-correction-1', route: 'REVIEW_PAYOUT_VENDOR_DEDUCTION',
  historicalPayoutBatchId: 'review-payout-1',
  eftNotSentConfirmedAt: '2026-09-26T12:00:00Z',
  eftNotSentConfirmationVersion: 'review-eft-not-sent-v1',
  observedPayoutStatus: 'REVIEW',
};

function makeLegacyReview(overrides: Partial<LegacyRefundFinanceCandidate> = {}): LegacyRefundFinanceCandidate {
  return {
    type: 'legacy_refund_finance', id: 'legacy-review-1', status: 'ACTIVE', resolutionOutcome: null,
    attribution: 'exact', sourceShopifyOrderId: 'order-2', sourceShopifyRefundId: 'refund-2',
    vendorAllocationId: 'allocation-2', observedVendorId: 'yalispor', vendorName: 'Yalı Spor',
    sourceCount: 2, firstObservedAt: '2026-07-03T00:00:00Z', lastObservedAt: '2026-07-04T00:00:00Z',
    occurrenceCount: 1, createdAt: '2026-07-03T00:00:00Z', updatedAt: '2026-07-04T00:00:00Z',
    ...overrides,
  };
}

function makeLegacyDetail(overrides: Partial<LegacyRefundReviewDetail> = {}): LegacyRefundReviewDetail {
  return {
    ...makeLegacyReview(),
    sources: [
      { id: 'source-1', artifactType: 'refund_ledger', artifactId: 'ledger-legacy', observedAt: '2026-07-03T00:00:00Z', sourceState: 'PENDING', recordedAmount: '30.00', recordedAmountMinor: null, currency: 'TRY', voidedAt: null, supersededByLedgerId: null },
      { id: 'source-2', artifactType: 'finance_event', artifactId: 'event-legacy', observedAt: '2026-07-03T01:00:00Z', sourceState: 'REFUND_CREATED', recordedAmount: null, recordedAmountMinor: 3000, currency: 'TRY', voidedAt: null, supersededByLedgerId: null },
    ],
    events: [{ id: 'legacy-detected', eventType: 'DETECTED', actorUserId: null, actorName: null, note: null, resolutionOutcome: null, createdAt: '2026-07-03T00:00:00Z' }],
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/finance/refund-adjustments']}>
        <Routes>
          <Route path="/admin/finance/refund-adjustments" element={<AdminRefundAdjustmentsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setSession('test-session', adminUser);
  setCurrentVendorId('yalispor');
  listRefundAdjustmentsMock.mockResolvedValue(response());
  listAdminRefundReviewsMock.mockResolvedValue(reviewResponse());
  getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail() });
  getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview() });
  getZeroNetAcknowledgementMock.mockResolvedValue({ ok: true, writesPerformed: false, acknowledgement: null });
  acknowledgeZeroNetMock.mockResolvedValue({ ok: true, acknowledgement: zeroNetAcknowledgement });
  getPaidCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'NONZERO_ROUTE_UNSUPPORTED' });
  getPaidCreditStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'CREDIT_ROUTE_UNSUPPORTED' });
  getBeforeSettlementCreditStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'WRONG_CORRECTION_DIRECTION' });
  getBeforeSettlementDeductionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'BEFORE_SETTLEMENT_ROUTE_UNAVAILABLE' });
  getApprovedSettlementCreditStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'APPROVED_SETTLEMENT_REQUIRED', approvedSettlement: null });
  getApprovedSettlementDeductionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: false, reasonCode: 'APPROVED_SETTLEMENT_REQUIRED', approvedSettlement: null });
  getDraftPayoutCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null,
    eligible: false, reasonCode: 'DRAFT_PAYOUT_REQUIRED', draftPayout: null });
  getReviewPayoutCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null,
    eligible: false, reasonCode: 'REVIEW_PAYOUT_REQUIRED', reviewPayout: null });
  acknowledgeAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'ACKNOWLEDGED' }) });
  resolveAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'NO_CORRECTION_NEEDED' }) });
  reopenAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail() });
  syncLegacyRefundReviewsMock.mockResolvedValue({ ok: true, candidates: 2, createdReviews: 1, updatedReviews: 0, createdSources: 2, updatedSources: 0 });
  getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail() });
  acknowledgeAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ status: 'ACKNOWLEDGED' }) });
  resolveAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ status: 'RESOLVED', resolutionOutcome: 'NO_CORRECTION_NEEDED' }) });
  reopenAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail() });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe('AdminRefundAdjustmentsPage', () => {
  it('renders the refund adjustments route and workflow tabs', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Refund Adjustments' })).toBeInTheDocument();
    expect(screen.getByText('ADMIN FINANCE')).toBeInTheDocument();
    expect(screen.getByText('Updated day from (UTC)')).toBeVisible();
    expect(screen.getByText('Updated day through (UTC)')).toBeVisible();
    expect(screen.getByText('Review selected-Vendor adjustments and refund conflicts before vendor payment.')).toBeInTheDocument();

    const tabs = screen.getByLabelText('Refund adjustment workflow tabs');
    for (const label of ['All', 'Needs Review', 'In Review', 'Approved', 'Blocked', 'Cancelled']) {
      expect(within(tabs).getByText(label)).toBeInTheDocument();
    }
  });

  it('renders the exact operational table columns', async () => {
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Order #1097').length).toBeGreaterThan(0));

    const headers = within(screen.getByLabelText('Refund adjustments queue')).getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['Vendor', 'Refund', 'Adjustment', 'Amount', 'Status', 'Next Action', 'Updated']);
    expect(screen.getAllByText('Yalı Spor').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Order #1097').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refund reference RF-1097').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
  });

  it('selects refund adjustment rows and updates the right panel', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Order #1097').length).toBeGreaterThan(0));
    const rows = screen.getAllByRole('button').filter((element) => element.classList.contains('op-table-row'));
    const partialRow = rows.find((row) => row.textContent?.includes('Order #1098'));
    expect(partialRow).toBeTruthy();

    await user.click(partialRow!);

    expect(partialRow).toHaveClass('op-row-selected');
    const panel = screen.getByLabelText('Refund adjustment detail panel');
    expect(within(panel).getAllByText(/Order #1098/).length).toBeGreaterThan(0);
    expect(within(panel).getByText('Balance offset pending')).toBeInTheDocument();
  });

  it('renders the right panel hierarchy from queue-safe fields', async () => {
    renderPage();

    await waitFor(() => expect(screen.getAllByText('Order #1097').length).toBeGreaterThan(0));

    const panel = screen.getByLabelText('Refund adjustment detail panel');
    for (const section of ['Summary', 'Current Blocker', 'Next Action', 'Payment Impact', 'Related Records', 'Timeline']) {
      expect(within(panel).getByText(section)).toBeInTheDocument();
    }
    expect(within(panel).getByText('Refund review required')).toBeInTheDocument();
    expect(within(panel).getByText('Apply')).toBeInTheDocument();
    expect(within(panel).getByText('No debt adjustment')).toBeInTheDocument();
    expect(within(panel).getByText('No linked support')).toBeInTheDocument();
    expect(within(panel).queryByText('UNKNOWN')).not.toBeInTheDocument();
    expect(within(panel).queryByText('None loaded')).not.toBeInTheDocument();
    expect(within(panel).queryByText('Not loaded')).not.toBeInTheDocument();
  });

  it('does not expose raw ledger or reference IDs in the queue layer', async () => {
    renderPage();

    await screen.findByRole('heading', { name: 'Refund Adjustments' });

    for (const rawValue of [
      'raw-adjustment-id-00000000',
      'raw-refund-record-id-00000000',
      'raw-ledger-id-00000000',
      'raw-order-id-00000000',
      'raw-settlement-id-00000000',
      'raw-commission-invoice-id-00000000',
      'raw-event-id-00000000',
    ]) {
      expect(screen.queryByText(rawValue)).not.toBeInTheDocument();
    }
  });

  it('filters queue records by workflow tab', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('heading', { name: 'Refund Adjustments' });

    await user.click(screen.getByRole('button', { name: /Blocked/i }));

    expect(screen.getByText('Vendor debt exists')).toBeInTheDocument();
    expect(screen.queryByText('Balance offset')).not.toBeInTheDocument();
  });

  it('shows selectable persisted exact and ambiguous legacy review cases', async () => {
    const terminal = makeTerminalReview();
    const legacy = makeLegacyReview();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 2, limit: 25, offset: 0, items: [terminal, { ...terminal, id: 'review-2' }] },
      legacyCandidates: { error: null, count: 2, limit: 25, offset: 0, items: [legacy, makeLegacyReview({ id: 'legacy-unknown', attribution: 'ambiguous', sourceShopifyOrderId: null, sourceShopifyRefundId: null, vendorAllocationId: null, sourceCount: 1 })] },
    }));
    renderPage();
    const conflicts = await screen.findByLabelText('Refund evidence conflicts');
    const legacySection = screen.getByLabelText('Legacy refund finance');
    await waitFor(() => expect(within(conflicts).getAllByText('refund_evidence_hash_mismatch')).toHaveLength(2));
    expect(within(legacySection).getByText('Refund refund-2')).toBeInTheDocument();
    expect(within(legacySection).getAllByText('UNKNOWN').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Refund adjustments queue')).toBeInTheDocument();
    expect(await within(conflicts).findByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
    expect(await within(legacySection).findByText('refund ledger')).toBeInTheDocument();
    expect(within(legacySection).getByText(/Reviews persisted historical finance without recalculating or changing it/)).toBeInTheDocument();
    expect(within(legacySection).getByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
    expect(screen.queryByText(/customer@example|shipping address/i)).not.toBeInTheDocument();
  });

  it('runs explicit legacy discovery, refreshes the list, and forwards persisted filters', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Refund Adjustments' });
    await user.click(screen.getByRole('button', { name: 'Sync legacy reviews' }));
    await waitFor(() => expect(syncLegacyRefundReviewsMock).toHaveBeenCalledWith('yalispor'));
    await waitFor(() => expect(listAdminRefundReviewsMock.mock.calls.length).toBeGreaterThan(1));

    const filters = screen.getByLabelText('Legacy refund finance filters');
    await user.selectOptions(within(filters).getByRole('combobox', { name: 'Status' }), 'ACKNOWLEDGED');
    await user.selectOptions(within(filters).getByRole('combobox', { name: 'Resolution outcome' }), 'CORRECTION_REQUIRED');
    await user.selectOptions(within(filters).getByRole('combobox', { name: 'Attribution' }), 'AMBIGUOUS');
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenLastCalledWith(expect.objectContaining({
      legacyStatus: 'ACKNOWLEDGED', legacyResolutionOutcome: 'CORRECTION_REQUIRED', legacyAttribution: 'AMBIGUOUS',
    })));
  });

  it('uses the persisted legacy lifecycle and requires a resolution outcome', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview({ status: 'ACKNOWLEDGED' })] },
    }));
    getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ status: 'ACKNOWLEDGED' }) });
    const user = userEvent.setup();
    renderPage();
    const actions = await screen.findByLabelText('Legacy refund finance review actions');
    const resolve = within(actions).getByRole('button', { name: 'Resolve' });
    expect(resolve).toBeDisabled();
    await user.selectOptions(within(actions).getByRole('combobox', { name: 'Resolution outcome' }), 'CORRECTION_REQUIRED');
    await user.type(within(actions).getByRole('textbox', { name: 'Optional note' }), 'Needs correction workflow');
    await user.click(resolve);
    await waitFor(() => expect(resolveAdminLegacyRefundReviewMock).toHaveBeenCalledWith('legacy-review-1', {
      expectedStatus: 'ACKNOWLEDGED', expectedUpdatedAt: '2026-07-04T00:00:00Z', expectedOccurrenceCount: 1,
      note: 'Needs correction workflow', resolutionOutcome: 'CORRECTION_REQUIRED',
    }));
    expect(screen.queryByRole('button', { name: /apply correction|correct finance/i })).not.toBeInTheDocument();
  });

  it('selects a conflict and loads safe detail history with the Admin order link', async () => {
    const first = makeTerminalReview();
    const second = makeTerminalReview({ id: 'review-2', sourceShopifyRefundId: 'refund-2', sourceShopifyOrderId: 'order-2' });
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 2, limit: 25, offset: 0, items: [first, second] },
    }));
    getAdminRefundReviewMock.mockImplementation(async (id) => ({
      ok: true,
      review: makeTerminalDetail({
        id,
        sourceShopifyRefundId: id === 'review-2' ? 'refund-2' : 'refund-1',
        sourceShopifyOrderId: id === 'review-2' ? 'order-2' : 'order-1',
      }),
    }));
    const user = userEvent.setup();
    renderPage();
    const conflicts = await screen.findByLabelText('Refund evidence conflicts');
    const secondRow = (await within(conflicts).findAllByRole('button')).find((row) => row.textContent?.includes('refund-2'));
    expect(secondRow).toBeTruthy();
    await user.click(secondRow!);
    const panel = await within(conflicts).findByLabelText('Refund evidence review detail panel');
    expect(within(panel).getByText('DETECTED')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'order-2' })).toHaveAttribute('href', '/admin/orders/order-2');
    expect(within(panel).getByText('Review actions do not change accepted finance.')).toBeInTheDocument();
  });

  it('acknowledges ACTIVE with current freshness and no finance correction control', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview()] },
    }));
    const user = userEvent.setup();
    renderPage();
    const action = await screen.findByRole('button', { name: 'Acknowledge' });
    await user.type(screen.getByRole('textbox', { name: 'Optional note' }), 'Investigating');
    await user.click(action);
    await waitFor(() => expect(acknowledgeAdminRefundReviewMock).toHaveBeenCalledWith('review-1', {
      expectedStatus: 'ACTIVE', expectedUpdatedAt: '2026-07-02T00:00:00Z', expectedOccurrenceCount: 2,
      note: 'Investigating',
    }));
    expect(screen.queryByRole('button', { name: /financial correction/i })).not.toBeInTheDocument();
  });

  it('requires a controlled outcome to resolve ACKNOWLEDGED', async () => {
    const acknowledged = makeTerminalReview({ status: 'ACKNOWLEDGED' });
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [acknowledged] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'ACKNOWLEDGED' }) });
    const user = userEvent.setup();
    renderPage();
    const resolve = await screen.findByRole('button', { name: 'Resolve' });
    expect(resolve).toBeDisabled();
    const actions = screen.getByLabelText('Refund evidence review actions');
    await user.selectOptions(within(actions).getByRole('combobox', { name: 'Resolution outcome' }), 'CORRECTION_REQUIRED');
    await user.click(resolve);
    await waitFor(() => expect(resolveAdminRefundReviewMock).toHaveBeenCalledWith('review-1', expect.objectContaining({
      expectedStatus: 'ACKNOWLEDGED', resolutionOutcome: 'CORRECTION_REQUIRED',
    })));
  });

  it('shows correction-required as information and allows explicit reopen only', async () => {
    const resolved = makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' });
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [resolved] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({
      ok: true,
      review: makeTerminalDetail({
        status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED',
        events: [
          ...makeTerminalDetail().events,
          { id: 'event-resolved', eventType: 'RESOLVED', actorUserId: 'admin-1', actorName: 'Admin User', note: 'Needs separate correction', resolutionOutcome: 'CORRECTION_REQUIRED', createdAt: '2026-07-02T00:00:00Z' },
        ],
      }),
    });
    renderPage();
    expect(await screen.findByText('Financial correction required. No financial correction has been applied.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /apply correction|correct finance/i })).not.toBeInTheDocument();
  });

  it('shows an allocation-scoped, read-only correction preview with every calculated component', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    renderPage();
    const preview = await screen.findByLabelText('Financial correction preview');
    await waitFor(() => expect(within(preview).getByText('Vendor owes Sporgym more')).toBeInTheDocument());
    for (const [label, amount] of [
      ['Accepted refund amount', 'TRY 100.00'], ['Corrected refund amount', 'TRY 120.00'], ['Refund difference', '+TRY 20.00'],
      ['Accepted commission reversal', 'TRY 10.00'], ['Corrected commission reversal', 'TRY 12.00'], ['Commission difference', '+TRY 2.00'],
      ['Accepted commission VAT reversal', 'TRY 2.00'], ['Corrected commission VAT reversal', 'TRY 2.40'], ['Commission VAT difference', '+TRY 0.40'],
      ['Accepted vendor-payable effect', 'TRY 88.00'], ['Corrected vendor-payable effect', 'TRY 105.60'], ['Final vendor-payable difference', '+TRY 17.60'],
    ]) {
      expect(within(preview).getByText(label).closest('.op-meta-row')).toHaveTextContent(amount);
    }
    expect(within(preview).getByText('allocation-1')).toBeInTheDocument();
    expect(within(preview).getByText('sale-1')).toBeInTheDocument();
    expect(within(preview).getByText('Accepted and incoming evidence verified')).toBeInTheDocument();
    expect(getAdminFinancialCorrectionPreviewMock).toHaveBeenCalledWith('review-1', expect.any(AbortSignal));
    expect(within(preview).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve & apply correction|create vendor debt|create vendor credit|add to settlement|add to payout|mark paid|cancel payout/i })).not.toBeInTheDocument();
  });

  it('requires an Admin reason and sends only the shown fingerprint for backend-proven PAID deduction', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getPaidCorrectionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, application: null, eligible: true, reasonCode: null })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedPaidCorrection, eligible: false, reasonCode: 'ALREADY_APPLIED' });
    applyPaidCorrectionMock.mockResolvedValue({ ok: true, application: appliedPaidCorrection });
    renderPage();
    const apply = await screen.findByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(screen.getByText(/creates a new future vendor debt/)).toHaveTextContent('TRY 17.60');
    await user.type(screen.getByRole('textbox', { name: 'Required Admin reason' }), 'Verified evidence');
    await user.click(apply);
    await waitFor(() => expect(applyPaidCorrectionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified evidence',
    }));
    expect(await screen.findByText('Applied')).toBeInTheDocument();
    expect(screen.getByText('paid-batch-1')).toBeInTheDocument();
    expect(screen.getByText('The historical PAID payout was not modified. This debt affects future payout balance.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Apply Correction' })).not.toBeInTheDocument();
  });

  it('never offers Apply when the backend has not confirmed the paid route', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    renderPage();
    expect(await screen.findByText('Vendor owes Sporgym more')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Apply Correction' })).not.toBeInTheDocument();
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('shows a zero-net acknowledgement without hiding component differences or adding a money action', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      corrected: { refundAmountMinor: 12000, commissionReversalMinor: 3000, commissionVatReversalMinor: 200, vendorPayableReversalMinor: 8800 },
      difference: { refundAmountMinor: 2000, commissionReversalMinor: 2000, commissionVatReversalMinor: 0, vendorPayableReversalMinor: 0 },
      economicDirection: 'NONE',
    }) });
    renderPage();
    const preview = await screen.findByLabelText('Financial correction preview');
    expect(await within(preview).findByText('No vendor monetary effect')).toBeInTheDocument();
    expect(within(preview).getByText('Refund difference').closest('.op-meta-row')).toHaveTextContent('20.00');
    expect(await within(preview).findByRole('button', { name: 'Acknowledge zero-net reconciliation' })).toBeInTheDocument();
    expect(within(preview).getByText('It does not move money.', { exact: false })).toBeInTheDocument();
    expect(within(preview).queryByRole('button', { name: /approve|apply|debt|credit|payout/i })).not.toBeInTheDocument();
  });

  it('submits only the current zero-net fingerprint and displays the persisted acknowledgement', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      difference: { refundAmountMinor: 2000, commissionReversalMinor: 2000, commissionVatReversalMinor: 0, vendorPayableReversalMinor: 0 },
      economicDirection: 'NONE',
    }) });
    getZeroNetAcknowledgementMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, acknowledgement: null })
      .mockResolvedValue({ ok: true, writesPerformed: false, acknowledgement: zeroNetAcknowledgement });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Acknowledge zero-net reconciliation' }));
    await waitFor(() => expect(acknowledgeZeroNetMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified',
    }));
    expect(await screen.findByText('Acknowledged — no vendor monetary effect')).toBeInTheDocument();
    expect(screen.getByText('admin-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge zero-net reconciliation' })).not.toBeInTheDocument();
  });

  it('refreshes the preview and history after a stale zero-net acknowledgement response', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      difference: { refundAmountMinor: 2000, commissionReversalMinor: 2000, commissionVatReversalMinor: 0, vendorPayableReversalMinor: 0 },
      economicDirection: 'NONE',
    }) });
    acknowledgeZeroNetMock.mockRejectedValueOnce(new Error('PREVIEW_STALE'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Acknowledge zero-net reconciliation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PREVIEW_STALE');
    await waitFor(() => expect(getAdminFinancialCorrectionPreviewMock.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(getZeroNetAcknowledgementMock.mock.calls.length).toBeGreaterThan(1));
  });

  it('shows a prior zero-net acknowledgement after review Reopen without another action', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'ACTIVE', resolutionOutcome: null })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'ACTIVE', resolutionOutcome: null }) });
    getZeroNetAcknowledgementMock.mockResolvedValue({ ok: true, writesPerformed: false, acknowledgement: zeroNetAcknowledgement });
    renderPage();
    expect(await screen.findByText('Acknowledged — no vendor monetary effect')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge zero-net reconciliation' })).not.toBeInTheDocument();
    expect(getAdminFinancialCorrectionPreviewMock).not.toHaveBeenCalled();
  });

  it('renders vendor credit as a gross correction direction without netting existing debt', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      corrected: { refundAmountMinor: 8000, commissionReversalMinor: 800, commissionVatReversalMinor: 160, vendorPayableReversalMinor: 7040 },
      difference: { refundAmountMinor: -2000, commissionReversalMinor: -200, commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
      economicDirection: 'VENDOR_CREDIT',
    }) });
    renderPage();
    const preview = await screen.findByLabelText('Financial correction preview');
    expect(await within(preview).findByText('Sporgym owes vendor more')).toBeInTheDocument();
    expect(within(preview).getByText('Final vendor-payable difference').closest('.op-meta-row')).toHaveTextContent('-TRY 17.60');
    expect(within(preview).queryByText(/existing debt|net payable/i)).not.toBeInTheDocument();
    expect(within(preview).queryByRole('button')).not.toBeInTheDocument();
  });

  it('requires a reason and submits only the shown fingerprint for backend-eligible paid vendor credit', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      corrected: { refundAmountMinor: 8000, commissionReversalMinor: 800, commissionVatReversalMinor: 160, vendorPayableReversalMinor: 7040 },
      difference: { refundAmountMinor: -2000, commissionReversalMinor: -200, commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
      economicDirection: 'VENDOR_CREDIT',
    }) });
    getPaidCreditStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, application: null, eligible: true, reasonCode: null })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedPaidCredit, eligible: false, reasonCode: 'CREDIT_EFFECT_ALREADY_EXISTS' });
    applyPaidCreditMock.mockResolvedValue({ ok: true, application: appliedPaidCredit });
    renderPage();
    const apply = await screen.findByRole('button', { name: 'Approve & Apply Credit' });
    expect(apply).toBeDisabled();
    expect(screen.queryByText('Vendor credit application is unavailable for this review.')).not.toBeInTheDocument();
    expect(screen.getByText(/creates a standalone future vendor payable credit/)).toHaveTextContent('TRY 17.60');
    await user.type(screen.getByRole('textbox', { name: 'Required Admin reason' }), 'Verified credit evidence');
    await user.click(apply);
    await waitFor(() => expect(applyPaidCreditMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified credit evidence',
    }));
    expect(await screen.findByText('credit-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Apply Credit' })).not.toBeInTheDocument();
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('offers before-settlement credit only on server eligibility and shows gross applied source', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      corrected: { refundAmountMinor: 8000, commissionReversalMinor: 800, commissionVatReversalMinor: 160, vendorPayableReversalMinor: 7040 },
      difference: { refundAmountMinor: -2000, commissionReversalMinor: -200, commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
      economicDirection: 'VENDOR_CREDIT',
    }) });
    getBeforeSettlementCreditStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, application: null, eligible: true, reasonCode: null })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedBeforeSettlementCredit, eligible: false, reasonCode: 'CREDIT_EFFECT_ALREADY_EXISTS' });
    applyBeforeSettlementCreditMock.mockResolvedValue({ ok: true, application: appliedBeforeSettlementCredit });
    renderPage();
    const apply = await screen.findByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(screen.getByText(/This creates a separate gross future payable source/)).toHaveTextContent('TRY 17.60');
    await user.type(screen.getByRole('textbox', { name: 'Required Admin reason' }), 'Verified before-settlement evidence');
    await user.click(apply);
    await waitFor(() => expect(applyBeforeSettlementCreditMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified before-settlement evidence',
    }));
    expect(await screen.findByText('credit-before-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Apply Correction' })).not.toBeInTheDocument();
    expect(applyPaidCreditMock).not.toHaveBeenCalled();
  });

  it('offers approved-settlement credit only on server eligibility and retains the historical settlement reference', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({
      corrected: { refundAmountMinor: 8000, commissionReversalMinor: 800, commissionVatReversalMinor: 160, vendorPayableReversalMinor: 7040 },
      difference: { refundAmountMinor: -2000, commissionReversalMinor: -200, commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
      economicDirection: 'VENDOR_CREDIT',
    }) });
    getApprovedSettlementCreditStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, application: null, eligible: true,
      reasonCode: null, approvedSettlement: { id: 'historical-approval-1', approvedAt: '2026-09-20T12:00:00Z', netPayableMinor: 100000 } })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedApprovedSettlementCredit, eligible: false,
        reasonCode: 'CREDIT_EFFECT_ALREADY_EXISTS', approvedSettlement: null });
    applyApprovedSettlementCreditMock.mockResolvedValue({ ok: true, application: appliedApprovedSettlementCredit });
    renderPage();
    const section = await screen.findByLabelText('Approved-settlement correction credit application');
    const apply = within(section).getByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(within(section).getByText(/Historical approved settlement:/)).toHaveTextContent('TRY 1,000.00');
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Verified approved settlement evidence');
    await user.click(apply);
    await waitFor(() => expect(applyApprovedSettlementCreditMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified approved settlement evidence',
    }));
    expect(await screen.findByText('credit-approved-1')).toBeInTheDocument();
    expect(screen.getByText('historical-approval-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Approved-settlement correction credit application')).not.toBeInTheDocument();
    expect(applyBeforeSettlementCreditMock).not.toHaveBeenCalled();
    expect(applyPaidCreditMock).not.toHaveBeenCalled();
  });

  it('applies an eligible before-settlement deduction as reduced entitlement, never vendor debt', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getBeforeSettlementDeductionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false, application: null, eligible: true, reasonCode: null })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedBeforeSettlementDeduction, eligible: false, reasonCode: 'DEDUCTION_EFFECT_ALREADY_EXISTS' });
    applyBeforeSettlementDeductionMock.mockResolvedValue({ ok: true, application: appliedBeforeSettlementDeduction });
    renderPage();
    const apply = await screen.findByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(screen.getByText('Unpaid vendor entitlement decreases')).toBeInTheDocument();
    expect(screen.getByText(/This reduces unpaid entitlement; it does not create vendor debt/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Required Admin reason' }), 'Verified before-settlement deduction');
    await user.click(apply);
    await waitFor(() => expect(applyBeforeSettlementDeductionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified before-settlement deduction',
    }));
    expect(await screen.findByText('deduction-1')).toBeInTheDocument();
    expect(screen.getByText('Unpaid vendor entitlement decreases')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Apply Correction' })).not.toBeInTheDocument();
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('offers approved-settlement deduction only with server eligibility and shows reserved coverage after Apply', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getApprovedSettlementDeductionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      application: null, eligible: true, reasonCode: null,
      approvedSettlement: { id: 'historical-approval-1', approvedAt: '2026-09-20T12:00:00Z',
        netPayableMinor: 100000, availableCoverageMinor: 100000, monetaryTarget: false } })
      .mockResolvedValue({ ok: true, writesPerformed: false,
        application: appliedApprovedSettlementDeduction, eligible: false,
        reasonCode: 'DEDUCTION_EFFECT_ALREADY_EXISTS', approvedSettlement: null });
    applyApprovedSettlementDeductionMock.mockResolvedValue({ ok: true,
      application: appliedApprovedSettlementDeduction });
    renderPage();
    const section = await screen.findByLabelText('Approved-settlement correction deduction application');
    const apply = within(section).getByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(section).toHaveTextContent('TRY 1,000.00');
    expect(section).toHaveTextContent('This does not create vendor debt.');
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Approved deduction evidence');
    await user.click(apply);
    await waitFor(() => expect(applyApprovedSettlementDeductionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Approved deduction evidence',
    }));
    expect(await screen.findByText('coverage-1')).toBeInTheDocument();
    expect(screen.getByText('deduction-approved-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Approved-settlement correction deduction application')).not.toBeInTheDocument();
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('01C OP-03 preserves the original 1000 and carries forward 17.60 without first-payment coverage', async () => {
    const user = userEvent.setup();
    const carried:ApprovedSettlementFinancialCorrectionDeductionApplication={...appliedApprovedSettlementDeduction,
      route:'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1',coverageId:null,coverageAmountMinor:null,coverageStatus:null};
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getApprovedSettlementDeductionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      application: null, eligible: true, reasonCode: null,
      approvedSettlement: { id: 'historical-approval-1', approvedAt: '2026-09-20T12:00:00Z',
        netPayableMinor: 100000, availableCoverageMinor: 100000, monetaryTarget: true } })
      .mockResolvedValue({ ok: true, writesPerformed: false,
        application: carried, eligible: false,
        reasonCode: 'DEDUCTION_EFFECT_ALREADY_EXISTS', approvedSettlement: null });
    applyApprovedSettlementDeductionMock.mockResolvedValue({ ok: true,
      application: carried });
    renderPage();
    const section = await screen.findByLabelText('Approved-settlement correction deduction application');
    const apply = within(section).getByRole('button', { name: 'Approve & Apply Correction' });
    expect(apply).toBeDisabled();
    expect(section).toHaveTextContent('TRY 1,000.00');
    expect(section).toHaveTextContent('TRY 17.60');
    expect(section).toHaveTextContent('carries forward');
    expect(section).not.toHaveTextContent('982.40');
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Approved deduction evidence');
    await user.click(apply);
    await waitFor(() => expect(applyApprovedSettlementDeductionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Approved deduction evidence',
    }));
    expect(await screen.findByText(/original approved amount remains unchanged/)).toBeInTheDocument();
    expect(screen.queryByText('Reserved coverage')).not.toBeInTheDocument();
    expect(screen.queryByText(/reduces the first payout entitlement/)).not.toBeInTheDocument();
    expect(screen.getByText('deduction-approved-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Approved-settlement correction deduction application')).not.toBeInTheDocument();
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });

  it('shows a single server-gated cancel DRAFT and apply action with required reason', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getDraftPayoutCorrectionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      application: null, eligible: true, reasonCode: null,
      draftPayout: { id: 'draft-payout-1', status: 'DRAFT', netAmountMinor: 100000,
        grossAmountMinor: 120000, debtOffsetMinor: 0 } })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedDraftPayoutCorrection,
        eligible: false, reasonCode: 'CORRECTION_ALREADY_APPLIED', draftPayout: null });
    applyDraftPayoutCorrectionMock.mockResolvedValue({ ok: true, application: appliedDraftPayoutCorrection });
    renderPage();
    const section = await screen.findByLabelText('Draft payout correction application');
    expect(section).toHaveTextContent('draft-payout-1');
    expect(section).toHaveTextContent('No replacement payout is created automatically');
    const action = within(section).getByRole('button', { name: 'Cancel Draft Payout & Apply Correction' });
    expect(action).toBeDisabled();
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Verified draft correction');
    await user.click(action);
    await waitFor(() => expect(applyDraftPayoutCorrectionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified draft correction',
    }));
    expect(await screen.findByText('draft-correction-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Draft payout correction application')).not.toBeInTheDocument();
  });

  it('requires explicit EFT-not-sent confirmation before REVIEW cancel-and-apply', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getDraftPayoutCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false,
      application: null, eligible: false, reasonCode: 'PAYOUT_ALREADY_REVIEW', draftPayout: null });
    getReviewPayoutCorrectionStateMock.mockResolvedValueOnce({ ok: true, writesPerformed: false,
      application: null, eligible: true, reasonCode: null,
      reviewPayout: { id: 'review-payout-1', status: 'REVIEW', netAmountMinor: 100000,
        grossAmountMinor: 100000, debtOffsetMinor: 0 } })
      .mockResolvedValue({ ok: true, writesPerformed: false, application: appliedReviewPayoutCorrection,
        eligible: false, reasonCode: 'CORRECTION_ALREADY_APPLIED', reviewPayout: null });
    applyReviewPayoutCorrectionMock.mockResolvedValue({ ok: true, application: appliedReviewPayoutCorrection });
    renderPage();
    const section = await screen.findByLabelText('Review payout correction application');
    expect(section).toHaveTextContent('review-payout-1');
    expect(screen.queryByText('Vendor credit application is unavailable for this review.')).not.toBeInTheDocument();
    expect(section).toHaveTextContent('No replacement payout is created automatically');
    const action = within(section).getByRole('button', { name: 'Cancel Review Payout & Apply Correction' });
    const confirmation = within(section).getByRole('checkbox', { name: /no external bank\/EFT instruction/i });
    expect(confirmation).not.toBeChecked();
    expect(action).toBeDisabled();
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Verified no EFT instruction');
    expect(action).toBeDisabled();
    await user.click(confirmation);
    await user.click(action);
    await waitFor(() => expect(applyReviewPayoutCorrectionMock).toHaveBeenCalledWith('review-1', {
      previewFingerprint: 'financial-correction-preview-v1:verified', reason: 'Verified no EFT instruction',
      confirmEftNotSent: true,
    }));
    expect(await screen.findByText('review-correction-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Review payout correction application')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel Draft Payout & Apply Correction' })).not.toBeInTheDocument();
    expect(applyDraftPayoutCorrectionMock).not.toHaveBeenCalled();
  });

  it('shows eligible REVIEW vendor credit without the unavailable-credit fallback', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false,
      preview: makeCorrectionPreview({
        difference: { refundAmountMinor: -2000, commissionReversalMinor: -200,
          commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
        economicDirection: 'VENDOR_CREDIT',
      }) });
    getReviewPayoutCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false,
      application: null, eligible: true, reasonCode: null,
      reviewPayout: { id: 'review-payout-credit-1', status: 'REVIEW', netAmountMinor: 100000,
        grossAmountMinor: 100000, debtOffsetMinor: 0 } });
    renderPage();
    const section = await screen.findByLabelText('Review payout correction application');
    const action = within(section).getByRole('button', { name: 'Cancel Review Payout & Apply Correction' });
    expect(screen.queryByText('Vendor credit application is unavailable for this review.')).not.toBeInTheDocument();
    expect(action).toBeDisabled();
    await user.type(within(section).getByRole('textbox', { name: 'Required Admin reason' }), 'Verified review credit');
    expect(action).toBeDisabled();
    await user.click(within(section).getByRole('checkbox', { name: /no external bank\/EFT instruction/i }));
    expect(action).toBeEnabled();
    expect(screen.queryByText('Vendor credit application is unavailable for this review.')).not.toBeInTheDocument();
  });

  it('retains unavailable vendor-credit guidance when REVIEW credit is not eligible', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0,
        items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true,
      review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false,
      preview: makeCorrectionPreview({
        difference: { refundAmountMinor: -2000, commissionReversalMinor: -200,
          commissionVatReversalMinor: -40, vendorPayableReversalMinor: -1760 },
        economicDirection: 'VENDOR_CREDIT',
      }) });
    getReviewPayoutCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false,
      application: null, eligible: false, reasonCode: 'REVIEW_PAYOUT_REQUIRED', reviewPayout: null });
    renderPage();
    expect(await screen.findByText('Vendor credit application is unavailable for this review.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Review payout correction application')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel Review Payout & Apply Correction' })).not.toBeInTheDocument();
  });

  it('reports an unavailable preview without inventing a corrected amount or action', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })] },
    }));
    getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' }) });
    getAdminFinancialCorrectionPreviewMock.mockRejectedValue(new Error('Financial correction preview unavailable: incoming_evidence_missing.'));
    renderPage();
    const preview = await screen.findByLabelText('Financial correction preview');
    expect(await within(preview).findByRole('status')).toHaveTextContent('incoming_evidence_missing');
    expect(within(preview).queryByText('Accepted refund amount')).not.toBeInTheDocument();
    expect(within(preview).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a stale action error and refetches list and detail', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview()] },
    }));
    acknowledgeAdminRefundReviewMock.mockRejectedValue(new Error('Refund evidence review changed after it was loaded. Reload and try again.'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Acknowledge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Refund evidence review changed after it was loaded. Reload and try again.');
    await waitFor(() => {
      expect(listAdminRefundReviewsMock.mock.calls.length).toBeGreaterThan(1);
      expect(getAdminRefundReviewMock.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('keeps review-list errors independent from the adjustment queue and the other review list', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({
      terminalReviews: { error: 'Unable to load refund evidence conflicts.', count: 0, limit: 25, offset: 0, items: [] },
    }));
    renderPage();
    const conflicts = await screen.findByLabelText('Refund evidence conflicts');
    const legacySection = screen.getByLabelText('Legacy refund finance');
    await waitFor(() => expect(within(conflicts).getByText('Unable to load refund evidence conflicts.')).toBeInTheDocument());
    expect(within(conflicts).queryByText('No refund evidence conflicts')).not.toBeInTheDocument();
    expect(within(legacySection).getByText('No legacy refund finance')).toBeInTheDocument();
    expect(screen.getByLabelText('Refund adjustment detail panel')).toBeInTheDocument();
  });

  it('pages the two read-only lists independently and uses the canonical selected Vendor', async () => {
    const user = userEvent.setup();
    listAdminRefundReviewsMock.mockImplementation(async (input) => reviewResponse({
      terminalReviews: { error: null, count: 60, limit: 25, offset: input.terminalOffset ?? 0, items: [] },
      legacyCandidates: { error: null, count: 60, limit: 25, offset: input.legacyOffset ?? 0, items: [] },
    }));
    renderPage();
    await screen.findByRole('button', { name: 'Next conflicts' });
    await user.click(screen.getByRole('button', { name: 'Next conflicts' }));
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ terminalOffset: 25, legacyOffset: 0 })));
    await user.click(screen.getByRole('button', { name: 'Next legacy' }));
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ terminalOffset: 0, legacyOffset: 25 })));
    act(() => setCurrentVendorId('sporjinal'));
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'sporjinal', terminalOffset: 0, legacyOffset: 0 })));
  });

  it('shows review loading without claiming either list is empty', async () => {
    listAdminRefundReviewsMock.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(await screen.findByText('Loading refund evidence conflicts...')).toBeInTheDocument();
    expect(screen.getByText('Loading legacy refund finance...')).toBeInTheDocument();
    expect(screen.queryByText('No refund evidence conflicts')).not.toBeInTheDocument();
    expect(screen.queryByText('No legacy refund finance')).not.toBeInTheDocument();
  });

  it('hides all three previous-Vendor finance areas and action drafts while the canonical Vendor changes', async () => {
    const user = userEvent.setup();
    const vendorAAdjustment = makeAdjustment({ id: 'adjustment-a' });
    const vendorBAdjustment = makeAdjustment({
      id: 'adjustment-b', vendorId: 'sporjinal', amountMinor: 89000,
      references: { orderLabel: 'Order #2200', refundLabel: 'Refund #B-2200', originalSettlementLabel: null, originalCommissionInvoiceLabel: null },
    });
    const vendorATerminal = makeTerminalReview({ id: 'review-a', sourceShopifyRefundId: 'refund-a' });
    const vendorBTerminal = makeTerminalReview({
      id: 'review-b', sourceShopifyRefundId: 'refund-b', sourceShopifyOrderId: 'order-b',
      economicVendorId: 'sporjinal', vendorName: 'Sporjinal',
    });
    const vendorALegacy = makeLegacyReview({ id: 'legacy-a', sourceShopifyRefundId: 'legacy-refund-a' });
    const vendorBLegacy = makeLegacyReview({
      id: 'legacy-b', sourceShopifyRefundId: 'legacy-refund-b', observedVendorId: 'sporjinal', vendorName: 'Sporjinal',
    });
    const vendorBAdjustments = deferred<RefundAdjustmentsListResponse>();
    const vendorBReviews = deferred<AdminRefundReviewsResponse>();
    listRefundAdjustmentsMock.mockImplementation((input) => input.vendorId === 'sporjinal'
      ? vendorBAdjustments.promise
      : Promise.resolve(response(input.vendorId ? [vendorAAdjustment] : [vendorAAdjustment, vendorBAdjustment])));
    listAdminRefundReviewsMock.mockImplementation((input) => input.vendorId === 'sporjinal'
      ? vendorBReviews.promise
      : Promise.resolve(reviewResponse({
        terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [vendorATerminal] },
        legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [vendorALegacy] },
      })));
    getAdminRefundReviewMock.mockImplementation(async (id) => ({
      ok: true,
      review: makeTerminalDetail({
        id, economicVendorId: id === 'review-b' ? 'sporjinal' : 'yalispor',
        sourceShopifyRefundId: id === 'review-b' ? 'refund-b' : 'refund-a',
      }),
    }));
    getAdminLegacyRefundReviewMock.mockImplementation(async (id) => ({
      ok: true,
      review: makeLegacyDetail({
        id, sourceShopifyRefundId: id === 'legacy-b' ? 'legacy-refund-b' : 'legacy-refund-a',
        observedVendorId: id === 'legacy-b' ? 'sporjinal' : 'yalispor',
      }),
    }));
    renderPage();

    const queue = () => screen.getByLabelText('Refund adjustments queue');
    const conflicts = () => screen.getByLabelText('Refund evidence conflicts');
    const legacy = () => screen.getByLabelText('Legacy refund finance');
    await waitFor(() => {
      expect(queue()).toHaveTextContent('Order #1097');
      expect(conflicts()).toHaveTextContent('refund-a');
      expect(legacy()).toHaveTextContent('legacy-refund-a');
      expect(within(conflicts()).getByRole('textbox', { name: 'Optional note' })).toBeInTheDocument();
      expect(within(legacy()).getByRole('textbox', { name: 'Optional note' })).toBeInTheDocument();
    });
    fireEvent.change(within(conflicts()).getByRole('textbox', { name: 'Optional note' }), { target: { value: 'Vendor A note' } });
    fireEvent.change(within(legacy()).getByRole('textbox', { name: 'Optional note' }), { target: { value: 'Vendor A legacy note' } });


    act(() => setCurrentVendorId('sporjinal'));
    expect(screen.queryByPlaceholderText('Vendor id')).not.toBeInTheDocument();
    expect(queue()).not.toHaveTextContent('Order #1097');
    expect(conflicts()).not.toHaveTextContent('refund-a');
    expect(legacy()).not.toHaveTextContent('legacy-refund-a');
    expect(within(conflicts()).queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(within(legacy()).queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(acknowledgeAdminRefundReviewMock).not.toHaveBeenCalled();
    expect(acknowledgeAdminLegacyRefundReviewMock).not.toHaveBeenCalled();
    expect(listRefundAdjustmentsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'sporjinal' }));
    expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'sporjinal' }));

    await act(async () => {
      vendorBAdjustments.resolve(response([vendorBAdjustment]));
      vendorBReviews.resolve(reviewResponse({
        terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [vendorBTerminal] },
        legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [vendorBLegacy] },
      }));
    });
    await waitFor(() => {
      expect(queue()).toHaveTextContent('Order #2200');
      expect(conflicts()).toHaveTextContent('refund-b');
      expect(legacy()).toHaveTextContent('legacy-refund-b');
      expect(within(conflicts()).getByRole('textbox', { name: 'Optional note' })).toHaveValue('');
      expect(within(legacy()).getByRole('textbox', { name: 'Optional note' })).toHaveValue('');
    });
    await user.click(within(conflicts()).getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(acknowledgeAdminRefundReviewMock).toHaveBeenCalledWith('review-b', expect.anything()));
    expect(acknowledgeAdminRefundReviewMock).not.toHaveBeenCalledWith('review-a', expect.anything());

    const calls = listRefundAdjustmentsMock.mock.calls.length;
    act(() => { setSession('test-session', { ...adminUser, vendorAccess: [], vendorDetails: [], defaultVendorId: '' }); setCurrentVendorId(''); });
    expect(await screen.findByText('Verified Vendor selection required')).toBeInTheDocument();
    expect(screen.queryByLabelText('Selected Vendor refund working area')).not.toBeInTheDocument();
    expect(listRefundAdjustmentsMock).toHaveBeenCalledTimes(calls);
  });

  it('does not accept a delayed B response after the canonical selection returns to A', async () => {
    const delayedAdjustments = deferred<RefundAdjustmentsListResponse>();
    const delayedReviews = deferred<AdminRefundReviewsResponse>();
    listRefundAdjustmentsMock.mockImplementation((input) => input.vendorId === 'sporjinal'
      ? delayedAdjustments.promise
      : Promise.resolve(response([makeAdjustment({ id: 'adjustment-a' })])));
    listAdminRefundReviewsMock.mockImplementation((input) => input.vendorId === 'sporjinal'
      ? delayedReviews.promise
      : Promise.resolve(reviewResponse({
        terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ id: 'review-a', sourceShopifyRefundId: 'refund-a' })] },
        legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview({ id: 'legacy-a', sourceShopifyRefundId: 'legacy-a' })] },
      })));
    renderPage();
    const queue = () => screen.getByLabelText('Refund adjustments queue');
    const conflicts = () => screen.getByLabelText('Refund evidence conflicts');
    const legacy = () => screen.getByLabelText('Legacy refund finance');
    await waitFor(() => expect(queue()).toHaveTextContent('Order #1097'));

    act(() => setCurrentVendorId('sporjinal'));
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'sporjinal' })));
    act(() => setCurrentVendorId('yalispor'));
    await waitFor(() => expect(queue()).toHaveTextContent('Order #1097'));
    await act(async () => {
      delayedAdjustments.resolve(response([makeAdjustment({
        id: 'adjustment-b', vendorId: 'sporjinal',
        references: { orderLabel: 'Order #2200', refundLabel: 'Refund #B-2200', originalSettlementLabel: null, originalCommissionInvoiceLabel: null },
      })]));
      delayedReviews.resolve(reviewResponse({
        terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ id: 'review-b', economicVendorId: 'sporjinal', sourceShopifyRefundId: 'refund-b' })] },
        legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview({ id: 'legacy-b', observedVendorId: 'sporjinal', sourceShopifyRefundId: 'legacy-b' })] },
      }));
    });
    expect(screen.queryByPlaceholderText('Vendor id')).not.toBeInTheDocument();
    expect(queue()).not.toHaveTextContent('Order #2200');
    expect(conflicts()).not.toHaveTextContent('refund-b');
    expect(legacy()).not.toHaveTextContent('legacy-b');
  });

  it('uses the canonical Workspace Vendor instead of an independent local filter', async () => {
    listRefundAdjustmentsMock.mockImplementation(async input => response([makeAdjustment({
      vendorId: input.vendorId!, references: { orderLabel: input.vendorId === 'sporjinal' ? 'Order #2200' : 'Order #1097', refundLabel: 'Refund #scope', originalSettlementLabel: null, originalCommissionInvoiceLabel: null },
    })]));
    renderPage(); await screen.findAllByText('Order #1097');
    expect(screen.queryByPlaceholderText('Vendor id')).not.toBeInTheDocument();
    act(() => setCurrentVendorId('sporjinal'));
    await waitFor(() => expect(screen.getByLabelText('Refund adjustments queue')).toHaveTextContent('Order #2200'));
    act(() => setCurrentVendorId('yalispor'));
    await waitFor(() => expect(screen.getByLabelText('Refund adjustments queue')).toHaveTextContent('Order #1097'));
    expect(screen.getByLabelText('Refund adjustments queue')).not.toHaveTextContent('Order #2200');
  });
});


describe('Correction03 verified scope and preserved legacy inspection', () => {
  const initialMode = runtimeConfig.apiMode;
  beforeEach(() => {
    runtimeConfig.apiMode = 'real'; setCurrentVendorId(''); markAuthConfirmed();
    listRefundAdjustmentsMock.mockImplementation(async input => response([makeAdjustment({
      vendorId: input.vendorId!, id: 'adjustment-' + input.vendorId,
      references: { orderLabel: 'Order ' + input.vendorId, refundLabel: 'Refund ' + input.vendorId, originalSettlementLabel: null, originalCommissionInvoiceLabel: null },
    })]));
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse());
  });
  afterEach(() => { runtimeConfig.apiMode = initialMode; });
  const status = (vendorId: string) => ({ vendorId, vendorName: vendorId, status: 'active', restricted: false,
    restrictionReason: null, changedByUserId: null, changedByEmail: null, changedAt: null });
  async function select(vendorId: string) {
    await act(async () => { setCurrentVendorId(vendorId); await verifyAdminVendorSelection(async id => status(id), async () => undefined); });
  }
  async function financial(vendorId = 'yalispor') {
    await select(vendorId);
    listAdminRefundReviewsMock.mockImplementation(async input => reviewResponse({ terminalReviews: {
      error: null, count: 1, limit: 25, offset: 0,
      items: [makeTerminalReview({ id: 'review-' + input.vendorId, economicVendorId: input.vendorId!, status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED' })],
    } }));
    getAdminRefundReviewMock.mockImplementation(async id => ({ ok: true, review: makeTerminalDetail({
      id, economicVendorId: id.replace('review-', ''), status: 'RESOLVED', resolutionOutcome: 'CORRECTION_REQUIRED',
    }) }));
    getAdminFinancialCorrectionPreviewMock.mockImplementation(async id => ({ ok: true, writesPerformed: false,
      preview: makeCorrectionPreview({ reviewId: id, vendorId: id.replace('review-', ''), previewFingerprint: 'fp-' + id }) }));
    getPaidCorrectionStateMock.mockResolvedValue({ ok: true, writesPerformed: false, application: null, eligible: true, reasonCode: null });
  }
  async function reason(value = 'Current exact evidence') {
    const area = screen.getByLabelText('Selected Vendor refund working area');
    const input = await within(area).findByRole('textbox', { name: 'Required Admin reason' });
    await userEvent.type(input, value);
    return within(area).getByRole('button', { name: 'Approve & Apply Correction', exact: true });
  }
  const nullRow = () => makeLegacyReview({ id: 'unassigned-review', observedVendorId: null, vendorName: null, attribution: 'ambiguous', sourceShopifyRefundId: null, vendorAllocationId: null });
  const nullDetail = () => makeLegacyDetail({ ...nullRow() });
  async function inspection() {
    fireEvent.click(screen.getByText('Existing legacy inspection (all Vendors)'));
    return screen.findByLabelText('Existing global legacy inspection');
  }
  function globalNull() {
    listAdminRefundReviewsMock.mockImplementation(async input => input.vendorId === null ? reviewResponse({ legacyCandidates: {
      error: null, count: 1, limit: 25, offset: input.legacyOffset ?? 0, items: [nullRow()],
    } }) : reviewResponse());
    getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: nullDetail() });
  }
  it('requires verified selection without inventing a first Vendor or issuing a working read', () => {
    renderPage(); expect(screen.getByText('Verified Vendor selection required')).toBeInTheDocument();
    expect(listRefundAdjustmentsMock).not.toHaveBeenCalled(); expect(listAdminRefundReviewsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Sync legacy reviews' })).not.toBeInTheDocument();
  });
  it('does not trust stored ID until actual existing verification completes', async () => {
    setCurrentVendorId('yalispor'); renderPage(); expect(listRefundAdjustmentsMock).not.toHaveBeenCalled();
    expect(screen.getByText('Verified Vendor selection required')).toBeInTheDocument();
    await select('yalispor'); await screen.findAllByText('Order yalispor');
    expect(listRefundAdjustmentsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'yalispor' }));
  });
  it('uses explicit Vendor for all ordinary lists and Sync; no ordinary global filter', async () => {
    await select('yalispor'); renderPage(); await screen.findAllByText('Order yalispor');
    await userEvent.click(screen.getByRole('button', { name: 'Sync legacy reviews' }));
    await waitFor(() => expect(syncLegacyRefundReviewsMock).toHaveBeenCalledExactlyOnceWith('yalispor'));
    expect(listAdminRefundReviewsMock.mock.calls.every(([input]) => input.vendorId === 'yalispor')).toBe(true);
    expect(screen.queryByPlaceholderText('Vendor id')).not.toBeInTheDocument();
  });
  it.each(['adjustment', 'terminal', 'legacy'] as const)('rejects mismatched %s list ownership instead of filtering foreign rows', async kind => {
    await select('yalispor');
    if (kind === 'adjustment') listRefundAdjustmentsMock.mockResolvedValue(response([makeAdjustment({ vendorId: 'foreign' })]));
    else listAdminRefundReviewsMock.mockResolvedValue(reviewResponse(kind === 'terminal'
      ? { terminalReviews: { error: null, count: 1, limit: 25, offset: 0, items: [makeTerminalReview({ economicVendorId: 'foreign' })] } }
      : { legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview({ observedVendorId: 'foreign' })] } }));
    renderPage(); await screen.findAllByText(kind === 'adjustment' ? 'Adjustment response does not match the selected Vendor.' : 'Review response does not match the selected Vendor.');
    expect(getAdminRefundReviewMock).not.toHaveBeenCalled(); expect(getAdminLegacyRefundReviewMock).not.toHaveBeenCalled();
  });
  it('rejects foreign exact terminal detail before requesting a financial preview', async () => {
    await financial(); getAdminRefundReviewMock.mockResolvedValue({ ok: true, review: makeTerminalDetail({ id: 'review-yalispor', economicVendorId: 'foreign' }) });
    renderPage(); await screen.findByText('Refund review detail ownership mismatch.'); expect(getAdminFinancialCorrectionPreviewMock).not.toHaveBeenCalled();
  });
  it('rejects a foreign Correction preview without using observed Vendor as economic authority', async () => {
    await financial(); getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ ok: true, writesPerformed: false, preview: makeCorrectionPreview({ reviewId: 'review-yalispor', vendorId: 'foreign' }) });
    renderPage(); await screen.findByText(/Correction preview ownership mismatch/);
    expect(screen.queryByRole('button', { name: 'Approve & Apply Correction' })).not.toBeInTheDocument(); expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });
  it('preserves ambiguous selected legacy attribution without treating observed Vendor as missing', async () => {
    await select('yalispor');
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({ legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview({ attribution: 'ambiguous' })] } }));
    getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ attribution: 'ambiguous' }) });
    renderPage(); const area = await screen.findByLabelText('Legacy refund finance review detail panel');
    await within(area).findByText('ambiguous'); expect(area).toHaveTextContent('Yalı Spor');
    expect(within(area).getByRole('button', { name: 'Acknowledge' })).toBeEnabled();
  });
  it('rejects legacy detail whose observed identity contradicts its selected list row', async () => {
    await select('yalispor'); listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({ legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview()] } }));
    getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ observedVendorId: null }) });
    renderPage(); await screen.findByText('Legacy review detail ownership mismatch.'); expect(acknowledgeAdminLegacyRefundReviewMock).not.toHaveBeenCalled();
  });
  it('retains global synthetic null-review inspection without a Vendor, with only approved lifecycle actions', async () => {
    globalNull(); renderPage(); const area = await inspection();
    const button = await within(area).findByRole('button', { name: 'Acknowledge' }); await userEvent.click(button);
    await waitFor(() => expect(acknowledgeAdminLegacyRefundReviewMock).toHaveBeenCalledWith('unassigned-review', {
      expectedStatus: 'ACTIVE', expectedUpdatedAt: '2026-07-04T00:00:00Z', expectedOccurrenceCount: 1, note: null,
    }));
    expect(within(area).queryByRole('button', { name: 'Sync legacy reviews' })).not.toBeInTheDocument();
    expect(within(area).queryByRole('button', { name: /Apply Correction|backfill/i })).not.toBeInTheDocument();
    expect(listRefundAdjustmentsMock).not.toHaveBeenCalled();
    expect(area).toHaveTextContent('does not apply financial Correction');
  });
  it.each(['ACKNOWLEDGED', 'RESOLVED'] as const)('preserves null-review %s transition and existing outcome requirements', async state => {
    globalNull(); getAdminLegacyRefundReviewMock.mockResolvedValue({ ok: true, review: makeLegacyDetail({ ...nullRow(), status: state, resolutionOutcome: state === 'RESOLVED' ? 'CORRECTION_REQUIRED' : null }) });
    renderPage(); const area = await inspection();
    if (state === 'ACKNOWLEDGED') {
      const button = await within(area).findByRole('button', { name: 'Resolve' }); expect(button).toBeDisabled();
      await userEvent.selectOptions(within(within(area).getByLabelText('Legacy refund finance review actions')).getByRole('combobox', { name: 'Resolution outcome' }), 'INSUFFICIENT_EVIDENCE');
      await userEvent.click(button); await waitFor(() => expect(resolveAdminLegacyRefundReviewMock).toHaveBeenCalledWith('unassigned-review', expect.objectContaining({ expectedStatus: state, resolutionOutcome: 'INSUFFICIENT_EVIDENCE' })));
    } else { await userEvent.click(await within(area).findByRole('button', { name: 'Reopen' })); await waitFor(() => expect(reopenAdminLegacyRefundReviewMock).toHaveBeenCalledWith('unassigned-review', expect.objectContaining({ expectedStatus: state }))); }
  });
  it('keeps global known-Vendor records read-only and requires manual selection for ordinary review controls', async () => {
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({ legacyCandidates: { error: null, count: 1, limit: 25, offset: 0, items: [makeLegacyReview()] } }));
    renderPage(); const area = await inspection(); await within(area).findByText(/select that Vendor manually/);
    expect(within(area).queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(acknowledgeAdminLegacyRefundReviewMock).not.toHaveBeenCalled();
  });
  it('global inspection pagination uses the existing global list, never a new null-only API', async () => {
    listAdminRefundReviewsMock.mockImplementation(async input => reviewResponse({ legacyCandidates: { error: null, count: 60, limit: 25, offset: input.legacyOffset ?? 0, items: [] } }));
    renderPage(); const area = await inspection(); await userEvent.click(await within(area).findByRole('button', { name: 'Next legacy' }));
    await waitFor(() => expect(listAdminRefundReviewsMock).toHaveBeenCalledWith(expect.objectContaining({ vendorId: null, legacyOffset: 25 })));
    expect(syncLegacyRefundReviewsMock).not.toHaveBeenCalled();
  });
  it('does not tie an unassigned-review submitted result to incidental Vendor selection', async () => {
    globalNull(); const result = deferred<{ok: true; review: LegacyRefundReviewDetail}>(); acknowledgeAdminLegacyRefundReviewMock.mockReturnValue(result.promise);
    renderPage(); const area = await inspection(); await userEvent.click(await within(area).findByRole('button', { name: 'Acknowledge' }));
    await select('sporjinal'); await screen.findAllByText('Order sporjinal');
    await act(async () => result.resolve({ ok: true, review: nullDetail() }));
    expect(screen.getByLabelText('Existing global legacy inspection')).toBe(area);
    expect(acknowledgeAdminLegacyRefundReviewMock).toHaveBeenCalledTimes(1); expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });
  it('invalidates an unassigned-review stale click on session reset before React commits', async () => {
    globalNull(); renderPage(); const area = await inspection(); const button = await within(area).findByRole('button', { name: 'Acknowledge' });
    act(() => { clearToken(); fireEvent.click(button); });
    expect(acknowledgeAdminLegacyRefundReviewMock).not.toHaveBeenCalled();
  });
  it('prevents duplicate unassigned lifecycle submissions', async () => {
    globalNull(); const pending = deferred<{ok: true; review: LegacyRefundReviewDetail}>(); acknowledgeAdminLegacyRefundReviewMock.mockReturnValue(pending.promise);
    renderPage(); const area = await inspection(); const button = await within(area).findByRole('button', { name: 'Acknowledge' });
    act(() => { fireEvent.click(button); fireEvent.click(button); }); expect(acknowledgeAdminLegacyRefundReviewMock).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ok: true, review: nullDetail() }));
  });
  it.each(['vendor', 'session', 'storage'] as const)('invalidates a prepared financial action on %s change with no stale POST', async kind => {
    await financial(); renderPage(); const old = await reason();
    act(() => {
      if (kind === 'session') setSession('next-session', adminUser);
      else if (kind === 'storage') window.dispatchEvent(new StorageEvent('storage', { key: 'vendor-dashboard.current-vendor-id' }));
      else setCurrentVendorId('sporjinal');
      fireEvent.click(old);
    });
    expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
    await select('sporjinal'); const fresh = await reason('Vendor B exact evidence'); await userEvent.click(fresh);
    await waitFor(() => expect(applyPaidCorrectionMock).toHaveBeenCalledExactlyOnceWith('review-sporjinal', { previewFingerprint: 'fp-review-sporjinal', reason: 'Vendor B exact evidence' }));
  });
  it('clears prepared reason/confirmation through A-B-A rather than reviving an old target', async () => {
    await financial(); renderPage(); const old = await reason(); await select('sporjinal'); await select('yalispor');
    fireEvent.click(old); expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
    const area = screen.getByLabelText('Selected Vendor refund working area');
    await waitFor(() => expect(within(area).getByRole('textbox', { name: 'Required Admin reason' })).toHaveValue(''));
  });
  it('rejects delayed A adjustment/review reads after B verification', async () => {
    await select('yalispor'); const old = deferred<RefundAdjustmentsListResponse>();
    listRefundAdjustmentsMock.mockImplementation(input => input.vendorId === 'yalispor' ? old.promise : Promise.resolve(response([makeAdjustment({ vendorId: 'sporjinal', references: { orderLabel: 'Only B', refundLabel: 'B', originalSettlementLabel: null, originalCommissionInvoiceLabel: null } })])));
    renderPage(); await select('sporjinal'); await screen.findAllByText('Only B');
    await act(async () => old.resolve(response([makeAdjustment({ references: { orderLabel: 'OLD A', refundLabel: 'A', originalSettlementLabel: null, originalCommissionInvoiceLabel: null } })])));
    expect(screen.queryByText('OLD A')).not.toBeInTheDocument();
  });
  it.each(['detail', 'preview'] as const)('rejects delayed A %s after B becomes current', async kind => {
    await financial(); const oldDetail = deferred<{ok: true; review: TerminalRefundReviewDetail}>(), oldPreview = deferred<{ok:true; writesPerformed:false; preview:AdminFinancialCorrectionPreview}>();
    if (kind === 'detail') getAdminRefundReviewMock.mockImplementation(id => id === 'review-yalispor' ? oldDetail.promise : Promise.resolve({ok:true,review:makeTerminalDetail({id,economicVendorId:'sporjinal',status:'RESOLVED',resolutionOutcome:'CORRECTION_REQUIRED'})}));
    else getAdminFinancialCorrectionPreviewMock.mockImplementation(id => id === 'review-yalispor' ? oldPreview.promise : Promise.resolve({ok:true,writesPerformed:false,preview:makeCorrectionPreview({reviewId:id,vendorId:'sporjinal',previewFingerprint:'fp-review-sporjinal'})}));
    renderPage(); await select('sporjinal'); await reason();
    await act(async () => { oldDetail.resolve({ok:true,review:makeTerminalDetail({id:'review-yalispor'})}); oldPreview.resolve({ok:true,writesPerformed:false,preview:makeCorrectionPreview({reviewId:'review-yalispor',previewFingerprint:'OLD'})}); });
    await userEvent.click(screen.getByRole('button', {name:'Approve & Apply Correction',exact:true}));
    await waitFor(() => expect(applyPaidCorrectionMock).toHaveBeenCalledWith('review-sporjinal', expect.objectContaining({previewFingerprint:'fp-review-sporjinal'})));
  });
  it('does not present a submitted A failure under B or repeat the operation', async () => {
    await financial(); let reject!: (error: Error) => void; applyPaidCorrectionMock.mockReturnValue(new Promise((_resolve,no) => {reject=no;}));
    renderPage(); await userEvent.click(await reason()); await select('sporjinal'); await reason('B ready');
    await act(async () => reject(new Error('OLD A mutation failure')));
    expect(screen.queryByText('OLD A mutation failure')).not.toBeInTheDocument(); expect(applyPaidCorrectionMock).toHaveBeenCalledTimes(1);
  });
  it('rejects a Correction preview that contradicts the exact stored accepted snapshot', async () => {
    await financial(); getAdminFinancialCorrectionPreviewMock.mockResolvedValue({ok:true,writesPerformed:false,preview:makeCorrectionPreview({reviewId:'review-yalispor',acceptedEvidence:{id:'foreign-snapshot',hash:'foreign',version:1,normalizationVersion:1}})});
    renderPage(); await screen.findByText(/Correction preview ownership mismatch/); expect(applyPaidCorrectionMock).not.toHaveBeenCalled();
  });
  it('prevents duplicate ordinary Correction submission while the exact request is pending', async () => {
    await financial(); const pending = deferred<{ok:true;application:PaidFinancialCorrectionApplication}>(); applyPaidCorrectionMock.mockReturnValue(pending.promise);
    renderPage(); const button = await reason(); act(() => {fireEvent.click(button);fireEvent.click(button);});
    expect(applyPaidCorrectionMock).toHaveBeenCalledTimes(1); await act(async () => pending.resolve({ok:true,application:{...appliedPaidCorrection,reviewId:'review-yalispor'}}));
  });
  it('does not present a submitted A success or refresh its history under B', async () => {
    await financial(); const pending = deferred<{ok:true;application:PaidFinancialCorrectionApplication}>(); applyPaidCorrectionMock.mockReturnValue(pending.promise);
    renderPage(); await userEvent.click(await reason()); await select('sporjinal'); await reason(); const calls = getPaidCorrectionStateMock.mock.calls.length;
    await act(async () => pending.resolve({ok:true,application:{...appliedPaidCorrection,reviewId:'review-yalispor'}}));
    expect(getPaidCorrectionStateMock).toHaveBeenCalledTimes(calls); expect(applyPaidCorrectionMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('correction-1')).not.toBeInTheDocument();
  });
  it('rejects a delayed selected legacy detail after another Vendor is verified', async () => {
    await select('yalispor'); const old = deferred<{ok:true;review:LegacyRefundReviewDetail}>();
    listAdminRefundReviewsMock.mockImplementation(async input => reviewResponse({legacyCandidates:{error:null,count:1,limit:25,offset:0,items:[makeLegacyReview({id:'legacy-'+input.vendorId,observedVendorId:input.vendorId!,sourceShopifyRefundId:'refund-'+input.vendorId})]}}));
    getAdminLegacyRefundReviewMock.mockImplementation(id=>id==='legacy-yalispor'?old.promise:Promise.resolve({ok:true,review:makeLegacyDetail({id,observedVendorId:'sporjinal',sourceShopifyRefundId:'refund-sporjinal'})}));
    renderPage(); await select('sporjinal'); await screen.findAllByText('refund-sporjinal');
    await act(async()=>old.resolve({ok:true,review:makeLegacyDetail({id:'legacy-yalispor',sourceShopifyRefundId:'OLD LEGACY DETAIL'})}));
    expect(screen.queryByText('OLD LEGACY DETAIL')).not.toBeInTheDocument();
  });
  it('keeps global lifecycle action results separate after selecting another exact inspection record', async () => {
    globalNull(); const foreign = makeLegacyReview({id:'known-legacy',observedVendorId:'known-vendor',vendorName:'Known Vendor'});
    listAdminRefundReviewsMock.mockResolvedValue(reviewResponse({legacyCandidates:{error:null,count:2,limit:25,offset:0,items:[nullRow(),foreign]}}));
    getAdminLegacyRefundReviewMock.mockImplementation(async id=>({ok:true,review:id==='unassigned-review'?nullDetail():makeLegacyDetail({...foreign})}));
    let reject!: (error:Error)=>void; acknowledgeAdminLegacyRefundReviewMock.mockReturnValue(new Promise((_yes,no)=>{reject=no;}));
    renderPage(); const area=await inspection(); await userEvent.click(await within(area).findByRole('button',{name:'Acknowledge'}));
    const row=within(area).getAllByRole('button').find(button=>button.classList.contains('op-table-row')&&button.textContent?.includes('Known Vendor'))!;
    await userEvent.click(row); await within(area).findByText(/select that Vendor manually/); await act(async()=>reject(new Error('OLD NULL ACTION ERROR')));
    expect(within(area).queryByText('OLD NULL ACTION ERROR')).not.toBeInTheDocument(); expect(acknowledgeAdminLegacyRefundReviewMock).toHaveBeenCalledTimes(1);
  });
  it('actual frontend wrappers keep explicit list/Sync scope and omit incidental Vendor on exact legacy Admin contracts', async () => {
    await select('yalispor');
    const api = await vi.importActual<typeof import('../features/finance/refundAdjustmentsApi')>('../features/finance/refundAdjustmentsApi');
    const {setCsrfToken,clearCsrfToken}=await import('../lib/api-client'); setCsrfToken('synthetic-csrf');
    const calls:Array<{url:string;init:RequestInit}> = [];
    vi.stubGlobal('fetch',vi.fn(async (input:RequestInfo|URL,init:RequestInit={})=>{
      calls.push({url:String(input),init});
      const url=String(input); const payload=url.includes('/legacy-refund-reviews/')?{ok:true,review:nullDetail()}:url.includes('/refund-reviews')?reviewResponse():response();
      return new Response(JSON.stringify(payload),{status:200,headers:{'Content-Type':'application/json'}});
    }));
    try {
      await api.listRefundAdjustments({vendorId:'yalispor'});
      await api.listAdminRefundReviews({vendorId:'yalispor'});
      await api.listAdminRefundReviews({vendorId:null,legacyOffset:25});
      await api.getAdminLegacyRefundReview('unassigned-review');
      const freshness={expectedStatus:'ACTIVE' as const,expectedUpdatedAt:'2026-07-04T00:00:00Z',expectedOccurrenceCount:1,note:null};
      await api.acknowledgeAdminLegacyRefundReview('unassigned-review',freshness);
      await api.resolveAdminLegacyRefundReview('unassigned-review',{...freshness,expectedStatus:'ACKNOWLEDGED',resolutionOutcome:'INSUFFICIENT_EVIDENCE'});
      await api.reopenAdminLegacyRefundReview('unassigned-review',{...freshness,expectedStatus:'RESOLVED'});
      await api.syncLegacyRefundReviews('yalispor');
      expect(calls).toHaveLength(8);
      expect(calls[0].url).toContain('vendorId=yalispor');expect(calls[1].url).toContain('vendorId=yalispor');expect(calls[2].url).not.toContain('vendorId=');
      for(const call of calls.slice(1,7))expect(new Headers(call.init.headers).has('X-Vendor-Id')).toBe(false);
      expect(JSON.parse(String(calls[4].init.body))).toEqual(freshness);
      expect(JSON.parse(String(calls[7].init.body))).toEqual({vendorId:'yalispor'});
    } finally {vi.unstubAllGlobals();clearCsrfToken();}
  });

  it('invalidates an old reason when the backend refresh changes the exact preview fingerprint', async () => {
    await financial(); let calls = 0;
    getAdminFinancialCorrectionPreviewMock.mockImplementation(async id => ({ok:true,writesPerformed:false,preview:makeCorrectionPreview({reviewId:id,previewFingerprint:++calls===1?'fp-old':'fp-new'})}));
    applyPaidCorrectionMock.mockRejectedValueOnce(new Error('STALE_PREVIEW'));
    renderPage(); await userEvent.click(await reason('Old approved reason'));
    await waitFor(()=>expect(getAdminFinancialCorrectionPreviewMock.mock.calls.length).toBeGreaterThan(1));
    const area=screen.getByLabelText('Selected Vendor refund working area');
    await waitFor(()=>expect(within(area).getByRole('textbox',{name:'Required Admin reason'})).toHaveValue(''));
    expect(within(area).getByRole('button',{name:'Approve & Apply Correction',exact:true})).toBeDisabled(); expect(applyPaidCorrectionMock).toHaveBeenCalledTimes(1);
  });

});
it('R03B working Adjustment navigation finds older sources without changing review or Sync authority',async()=>{
 listRefundAdjustmentsMock.mockResolvedValue(response(Array.from({length:251},(_,i)=>makeAdjustment({id:'r03-adjustment-'+i,vendorId:'yalispor',references:{orderLabel:'Order #'+(9000+i),refundLabel:'Refund #'+i,originalSettlementLabel:null,originalCommissionInvoiceLabel:null}}))));renderPage();const area=screen.getByRole('region',{name:'Selected Vendor refund working area'});await waitFor(()=>expect(within(area).getByText(/251 matching \/ 251 authorized/)).toBeVisible());fireEvent.change(within(area).getByPlaceholderText('Vendor, order, refund'),{target:{value:'9250'}});await within(area).findAllByText('Order #9250');await waitFor(()=>expect(within(area).getByText(/1 matching \/ 251 authorized/)).toBeVisible());expect(syncLegacyRefundReviewsMock).not.toHaveBeenCalled();
});
