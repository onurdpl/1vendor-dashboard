import { verifyNormalizedRefundEvidenceHash } from './refund-evidence-normalizer.service.js';
import {readAvailableMonetarySources, planMonetaryApplications} from './settlement-monetary-application.service.js';
import {copyDraftSaleQuantities} from './sale-quantity-evidence.service.js';
import { assertHistoricalMonetaryPreparation, reserveSettlementMonetaryApplications, validateSettlementMonetaryApplications, finalizeSettlementMonetaryApplications, releaseSettlementMonetaryApplications, readMonetaryCalculation } from './settlement-monetary-application.service.js';
import { coordinateFinancialVendor } from './financial-vendor-coordination.service.js';
import {assertPresentServerOwner,rejectStaleExecutionOwner,assertCanonicalManagedOwner} from './settlement-execution-ownership.js';
import { observePostgresOperation, observeReplacementBridge } from '../../db/postgres-operation.js';
import { matchesSettlementSearch, settlementSummaryPeriodLabel } from './settlement-search-presentation.js';
import {
  Prisma,
  SettlementApprovalLineType,
  SettlementApprovalStatus,
  SettlementDraftCreationOrigin,
  SettlementCommissionInvoiceStatus,
  SettlementRefundAdjustmentApplicationStatus,
  SettlementRefundAdjustmentEventType,
  SettlementRefundAdjustmentStatus,
  type SettlementApproval,
  type SettlementApprovalLine,
} from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { assertScheduledDraftMetadata } from './settlement-schedule-utc-boundary.js';
import {
  calculateVendorPayout,
  DEFAULT_VENDOR_FINANCIAL_PROFILE,
  type ShippingMode,
  type VendorFinanceProfileConfig,
} from './payout-calculator.js';
import { buildSettlementBillingSnapshot } from './settlement-billing-snapshot.service.js';
import { APPROVED_OPEN_RETURN_HOLD_REASON, hasApprovedOpenReturnHold } from './settlement-return-hold.service.js';
import {
  evaluateSaleSettlementDelay,
  MISSING_DELIVERY_DATE_REASON,
  SETTLEMENT_DELAY_PENDING_REASON,
} from './settlement-delay-eligibility.service.js';
import {
  calculateRefundOffsetAmounts,
  getUnsettledRefundOffsetEligibility,
  type RefundOffsetSaleLedgerSnapshot,
} from './refund-offset.service.js';
import { calculateVendorDebtOffset, getVendorBalanceSummary } from './vendor-balance.service.js';
import { assertActiveFinancialCorrectionCreditSettlement, getAvailableFinancialCorrectionCredits } from './financial-correction-credit-consumption.service.js';
import { assertActiveFinancialCorrectionDeductionSettlement, getAvailableFinancialCorrectionDeductions } from './financial-correction-deduction-consumption.service.js';
import {
  previewPendingRefundAdjustmentApplication,
  type PendingRefundAdjustmentApplicationPreview,
} from './settlement-refund-adjustment-eligibility-diagnostics.service.js';
import { activeFinanceLedgerWhere, isLedgerVoided } from './active-ledger-policy.service.js';
import { findBlockingFinanceIntegrityAlerts } from './finance-integrity-alert.service.js';
import { createSettlementRefundAdjustmentForRefundLedger } from './settlement-refund-adjustment.service.js';
import { reconcilePayoutOffsetAuthorityInTransaction } from './payout-offset-authority-diagnostics.service.js';
import { lockAvailableRefundAdjustmentAuthority, assertRefundAdjustmentAuthorityConserved } from './refund-adjustment-authority.service.js';
import { verifyReplacementLateRefundBridges } from './settlement-replacement-late-refund.service.js';
import {
  CANCEL_REFUND_REVIEW_HOLD_REASON,
  VENDOR_BLOCKED_FINANCE_HOLD_REASON,
  hasActiveVendorBlockedFinanceHold,
  hasBlockingCancelRefundReviewStatus,
} from './cancel-refund-review-hold.service.js';
import {
  FULL_ORDER_CANCELLATION_BLOCKED_MESSAGE,
  isFullOrderCancelled,
} from '../orders/full-order-cancellation-policy.js';
import {
  CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON,
  customerCancellationFinanceHoldSelect,
  hasActiveCustomerCancellationFinanceHold,
  type CustomerCancellationFinanceHoldSnapshot,
} from './customer-cancellation-finance-hold.service.js';

type SettlementApprovalTransaction = Prisma.TransactionClient;

const ACTIVE_PAYOUT_BATCH_STATUSES = ['DRAFT', 'REVIEW', 'APPROVED', 'EXECUTION_PENDING', 'PAID', 'PAID_PLACEHOLDER', 'CASHLESS_COMPLETED'] as const;

async function createSettlementRefundAdjustmentEvent(
  tx: Prisma.TransactionClient,
  input: {
    settlementRefundAdjustmentId: string;
    eventType: SettlementRefundAdjustmentEventType;
    metadataJson?: Prisma.InputJsonValue;
  },
) {
  await tx.settlementRefundAdjustmentEvent.create({
    data: {
      settlementRefundAdjustmentId: input.settlementRefundAdjustmentId,
      eventType: input.eventType,
      metadataJson: input.metadataJson ?? Prisma.JsonNull,
    },
  });
}

type SettlementApprovalInput = {
  vendorId: string;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  asOfDate?: Date | null;
  notes?: string | null;
  scheduledRunDate?: Date | null;
  scheduledPeriodEnd?: Date | null;
  scheduledCycleKey?: string | null;
  candidateScope?: CandidateScope | null;
  selectedOrderIds?: string[];
  selectedShopifyOrderIds?: string[];
  selectedAllocationIds?: string[];
};

type SettlementReplacementAudit = {
  originalSettlementApprovalId: string;
  requestId: string;
  requestedBy: string;
  reason: string;
  requestedAt: Date;
  lateRefundLedgerIds: string[];
};

type CandidateScope = 'vendor_wide' | 'date_range' | 'selected_orders' | 'selected_allocations';

type CandidateSelectionSummaryDto = {
  requestedOrders: string[];
  matchedOrders: string[];
  unmatchedOrders: string[];
  requestedAllocations: string[];
  matchedAllocations: string[];
  unmatchedAllocations: string[];
  candidateRowCount: number;
};

type SelectedOrderDiagnosticDto = {
  requestedIdentifier: string;
  matched: boolean;
  matchedOrderNumber: string | null;
  matchedShopifyOrderId: string | null;
  financeLedgerEntryId: string | null;
  candidateIncluded: boolean;
  excludedReason: string | null;
  lockedApprovalId: string | null;
  lockedApprovalStatus: string | null;
  currentSettlementStatus: string | null;
  derivedSettlementStatus: string | null;
};

type SettlementApprovalLedgerRow = {
  id: string;
  vendorId: string;
  entryType: string;
  amount: unknown;
  payoutStatus: string | null;
  description: string | null;
  commissionPercentSnapshot: unknown;
  commissionVatPercentSnapshot: unknown;
  deductShippingEnabledSnapshot: boolean | null;
  shippingModeSnapshot: string | null;
  fixedShippingFeeSnapshot: unknown;
  shippingCostSnapshot: unknown;
  shippingVatAmountSnapshot: unknown;
  shippingCostSourceSnapshot: string | null;
  shippingCostProviderSnapshot: string | null;
  financialProfileIdSnapshot: string | null;
  settlementDelayDaysSnapshot: number | null;
  settlementStatus: string | null;
  settlementEligibleAt: Date | null;
  accruedAt: Date | null;
  payableAt: Date | null;
  settledAt: Date | null;
  settlementHoldReason: string | null;
  voidedAt?: Date | null;
  voidReason?: string | null;
  supersededByLedgerId?: string | null;
  createdAt: Date;
  refundEvidenceSnapshot?: {
    refundFinanceLedgerEntryId: string;
    refundRecordId: string;
    sourceShopifyRefundId: string;
    vendorAllocationId: string;
    historicalEconomicVendorId: string;
    historicalSaleFinanceLedgerEntryId: string;
  } | null;
  vendorAllocation: ({
    id: string;
    allocationStatus: string;
    cancelRefundReviewStatus?: string | null;
    fulfillmentStatus: string | null;
    shippingStatus: string | null;
    outboundMethodSnapshot: string | null;
    outboundIntegrationProviderSnapshot: string | null;
    deliveredObservation: {
      vendorAllocationId: string;
      outboundMethod: string;
      outboundIntegrationProvider: string | null;
      firstObservedDeliveredAt: Date;
    } | null;
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber: string;
    order?: {
      cancelledAt: Date | null;
    } | null;
    fulfillment: {
      fulfilledAt: Date | null;
      shipmentUpdatedAt: Date | null;
    } | null;
    refundRecords: Array<{
      id: string;
      sourceShopifyRefundId: string;
      amount: unknown;
    }>;
    returnRecords: Array<{
      id: string;
      status: string;
      returnLifecycleStatus: string | null;
      sourceShopifyRefundId: string | null;
    }>;
    financeEntries?: (RefundOffsetSaleLedgerSnapshot & { vendorId?: string })[];
  } & CustomerCancellationFinanceHoldSnapshot) | null;
  settlementApprovalLines: Array<{
    id: string;
    settlementApproval: {
      id: string;
      status: SettlementApprovalStatus;
    };
  }>;
};

type SettlementApprovalRevalidationLedgerRow = SettlementApprovalLedgerRow & {
  payoutBatchLines: Array<{
    id: string;
    payoutBatch: {
      id: string;
      status: string;
    };
  }>;
};

type SettlementApprovalLineDraft = {
  financeLedgerEntryId: string;
  settlementRefundAdjustmentId?: string | null;
  settlementRefundAdjustmentApplicationId?: string | null;
  lineType: SettlementApprovalLineType;
  amountMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  payableImpactMinor: number;
  sourceSnapshotJson: Prisma.InputJsonValue;
  storedSettlementStatus: string | null;
  derivedSettlementStatus: string;
  payoutStatus: string | null;
  eligibilityDecision: 'included' | 'excluded';
  eligibilityReason: string;
  refundDetected: boolean;
  refundCount: number;
  fulfillmentEvidencePresent: boolean;
  shippingEvidencePresent: boolean;
};

export type SettlementApprovalRevalidationReason = {
  settlementApprovalLineId: string;
  financeLedgerEntryId: string;
  code: string;
  reason: string;
  details?: Record<string, unknown>;
};

export class SettlementApprovalRevalidationError extends Error {
  reasons: SettlementApprovalRevalidationReason[];

  constructor(reasons: SettlementApprovalRevalidationReason[]) {
    super('Settlement approval cannot be approved because one or more lines are no longer valid.');
    this.name = 'SettlementApprovalRevalidationError';
    this.reasons = reasons;
    Object.setPrototypeOf(this, SettlementApprovalRevalidationError.prototype);
  }
}

export type SettlementApprovalLineDto = SettlementApprovalLineDraft & {
  id?: string;
};

export type SettlementApprovalTotalsDto = {
  grossSalesMinor: number;
  refundTotalMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  netPayableMinor: number;
  correctionCreditMinor: number;
  correctionDeductionMinor: number;
  currency: 'TRY';
};

export type SettlementApprovalPreviewDto = {
  monetaryEstimate?: {outstandingDirectRefundMinor?:number;cutoff:string;baseNetMinor:number;netPayableMinor:number;applications:Array<{type:string;id:string;amountMinor:number}>};
  ok: true;
  writesPerformed: false;
  vendorId: string;
  periodStart: string | null;
  periodEnd: string | null;
  candidateScope: CandidateScope;
  candidateSelectionSummary: CandidateSelectionSummaryDto;
  selectedOrderDiagnostics: SelectedOrderDiagnosticDto[];
  summary: SettlementApprovalTotalsDto & {
    eligibleRowCount: number;
    excludedActiveApprovalRowCount: number;
    detectedCommissionRates: number[];
    detectedCommissionVatRates: number[];
    detectedShippingModes: string[];
    detectedFinancialProfileSnapshotIds: string[];
    mixedCommissionRate: boolean;
    mixedCommissionVatRate: boolean;
    mixedShippingMode: boolean;
    candidateQualityWarnings: string[];
    outstandingVendorDebtMinor: number;
    debtOffsetPreviewMinor: number;
    netPayableAfterDebtOffsetMinor: number;
    remainingVendorDebtMinor: number;
    pendingRefundAdjustmentCount: number;
    pendingRefundAdjustmentTotalMinor: number;
    netAfterPendingRefundAdjustmentsMinor: number;
  };
  pendingRefundAdjustments: PendingRefundAdjustmentApplicationPreview;
  lines: SettlementApprovalLineDto[];
  correctionCredits: Array<{ id: string; authorityId: string; amountMinor: number; currency: 'TRY' }>;
  correctionDeductions: Array<{ id: string; authorityId: string; amountMinor: number; currency: 'TRY' }>;
};

export type SettlementApprovalDto = {
  ok: true;
  writesPerformed: boolean;
  orderSummary?: import('./finance.types.js').SettlementOrderDetail | null;
  id: string;
  createdAt: string;
  vendorId: string;
  status: 'draft' | 'approved' | 'cancelled';
  periodStart: string | null;
  periodEnd: string | null;
  scheduledRunDate: string | null;
  scheduledPeriodEnd: string | null;
  scheduledCycleKey: string | null;
  currency: string;
  grossSalesMinor: number;
  refundTotalMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  netPayableMinor: number;
  correctionCreditMinor: number;
  correctionDeductionMinor: number;
  approvedBy: string | null;
  approvedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  notes: string | null;
  sourceSnapshotJson: unknown;
  lines: SettlementApprovalLineDto[];
  correctionCreditLines: Array<{ id: string; creditId: string; amountMinor: number; status: string }>;
  correctionDeductionLines: Array<{ id: string; deductionId: string; amountMinor: number; status: string }>;
};

export type SettlementCancellationEligibilityDto = {
  ok: true;
  writesPerformed: false;
  settlementApprovalId: string;
  vendorId: string;
  settlementStatus: SettlementApprovalDto['status'];
  state: 'eligible' | 'blocked' | 'unknown';
  reason: SettlementCancellationReason | null;
  assessedAt: string;
};

export type SettlementCancellationReason =
  | 'FINALIZED_REVERSAL_NOT_AUTHORIZED'
  | 'ALREADY_CANCELLED'
  | 'ACTIVE_DEDUCTION_COVERAGE'
  | 'ACTIVE_COMMISSION_INVOICE'
  | 'PAID_PAYOUT'
  | 'CASHLESS_COMPLETED'
  | 'LEGACY_LINEAGE_AMBIGUOUS'
  | 'LEGACY_LINEAGE_INCONSISTENT'
  | 'ACTIVE_CORRECTION_CREDIT_PAYOUT'
  | 'ACTIVE_CORRECTION_DEDUCTION_PAYOUT';

export type SettlementApprovalSummaryDto = {
  id: string;
  createdAt: string;
  vendorId: string;
  status: SettlementApprovalDto['status'];
  currency: string;
  grossSalesMinor: number;
  netPayableMinor: number;
  approvedAt: string | null;
  scheduledRunDate: string | null;
  scheduledPeriodEnd: string | null;
  scheduledCycleKey: string | null;
  lineCount: number;
};

export type SettlementApprovalListDto = {
  ok: true;
  writesPerformed: false;
  vendorId: string;
  approvals: SettlementApprovalSummaryDto[];
};

export type SettlementApprovalCursorListDto = SettlementApprovalListDto & {
  hasMore: boolean;
  nextCursor: string | null;
};

export type SettlementApprovalSearchListDto = Omit<SettlementApprovalCursorListDto, 'hasMore'> & {
  hasMore: boolean | null;
  searchState: 'EXHAUSTED' | 'MORE_CANDIDATES' | 'MORE_MATCHES';
  candidatesScanned: number;
  candidateBatchCount: number;
};

export type SettlementApprovalListQueryDto = Record<string, unknown>;

type SettlementHistoryFilters = {
  status: SettlementApprovalStatus | null;
  periodKey: string | null;
  highValueOnly: boolean;
};
const settlementHistoryWorkflows = [
  'ready_for_approval', 'needs_review', 'vendor_hold', 'approved', 'refund_review', 'paid',
] as const;
type SettlementHistoryWorkflow = typeof settlementHistoryWorkflows[number];
type SettlementHistoryCursor = {
  v: 1 | 2 | 3 | 4;
  vendorId: string;
  createdAt: string;
  id: string;
  limit: number;
  filters?: SettlementHistoryFilters;
  workflow?: SettlementHistoryWorkflow | null;
  searchId?: string;
};

// Opt-in history filters affect loading only, never financial action eligibility.
function parseSettlementHistoryQuery(vendorId: string, query: SettlementApprovalListQueryDto) {
  if (query.pagination !== 'cursor') throw new Error('pagination must be cursor.');
  if (Object.keys(query).some((key) => !['vendorId', 'pagination', 'limit', 'cursor', 'status', 'periodKey', 'highValueOnly', 'workflow', 'searchId'].includes(key))) {
    throw new Error('Unsupported settlement history query parameter; Search is not supported.');
  }
  if (query.searchId !== undefined && (typeof query.searchId !== 'string' || query.searchId.length > 512)) {
    throw new Error('searchId must be a string of at most 512 characters.');
  }
  const searchId = typeof query.searchId === 'string' ? query.searchId.trim().toLowerCase() : '';
  if (query.workflow !== undefined && query.workflow !== 'all' &&
    !(typeof query.workflow === 'string' && settlementHistoryWorkflows.includes(query.workflow as SettlementHistoryWorkflow))) {
    throw new Error('workflow must be all, ready_for_approval, needs_review, vendor_hold, approved, refund_review or paid.');
  }
  const workflow = query.workflow === undefined || query.workflow === 'all' ? null : query.workflow as SettlementHistoryWorkflow;
  const status = typeof query.status === 'string' ? query.status.toUpperCase() : query.status;
  if (status !== undefined && status !== 'ALL' &&
    !Object.values(SettlementApprovalStatus).includes(status as SettlementApprovalStatus)) {
    throw new Error('status must be draft, approved, cancelled or all (case-insensitive).');
  }
  // Raw cycle keys are literal: do not trim, format, or reinterpret "all" as a sentinel.
  if (query.periodKey !== undefined && (typeof query.periodKey !== 'string' ||
    !query.periodKey.length || query.periodKey.length > 512)) {
    throw new Error('periodKey must be a nonempty literal string of at most 512 characters.');
  }
  if (query.highValueOnly !== undefined &&
    ![true, false, 'true', 'false'].includes(query.highValueOnly as boolean | string)) {
    throw new Error('highValueOnly must be true or false.');
  }
  const filters: SettlementHistoryFilters = {
    status: status === undefined || status === 'ALL' ? null : status as SettlementApprovalStatus,
    periodKey: query.periodKey === undefined ? null : query.periodKey as string,
    highValueOnly: query.highValueOnly === true || query.highValueOnly === 'true',
  };
  const filtered = filters.status !== null || filters.periodKey !== null || filters.highValueOnly;
  const limit = query.limit === undefined ? 20 :
    typeof query.limit === 'number' ? query.limit :
      typeof query.limit === 'string' && /^[1-9]\d*$/.test(query.limit) ? Number(query.limit) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer between 1 and 100.');
  }
  if (query.cursor === undefined) return { limit, filters, filtered, workflow, searchId, cursor: null };
  const invalid = () => new Error('Invalid settlement history cursor or Vendor/limit/filter mismatch.');
  if (typeof query.cursor !== 'string' || !query.cursor || query.cursor.length > 16_384 ||
    !/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw invalid();
  try {
    const decoded = Buffer.from(query.cursor, 'base64url').toString('utf8');
    if (Buffer.from(decoded).toString('base64url') !== query.cursor) throw invalid();
    const value: unknown = JSON.parse(decoded);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
    const cursor = value as Record<string, unknown>;
    const keys = searchId ? 'createdAt,filters,id,limit,searchId,v,vendorId,workflow' : workflow ? 'createdAt,filters,id,limit,v,vendorId,workflow' :
      filtered ? 'createdAt,filters,id,limit,v,vendorId' : 'createdAt,id,limit,v,vendorId';
    if (Object.keys(cursor).sort().join(',') !== keys || cursor.v !== (searchId ? 4 : workflow ? 3 : filtered ? 2 : 1) ||
      cursor.vendorId !== vendorId || cursor.limit !== limit ||
      typeof cursor.id !== 'string' || !cursor.id.trim() || cursor.id !== cursor.id.trim() || cursor.id.length > 512 ||
      typeof cursor.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cursor.createdAt) ||
      new Date(cursor.createdAt).toISOString() !== cursor.createdAt) throw invalid();
    if ((workflow || searchId) && cursor.workflow !== workflow) throw invalid();
    if (searchId && cursor.searchId !== searchId) throw invalid();
    if (filtered || workflow || searchId) {
      const bound = cursor.filters as Record<string, unknown> | null;
      if (!bound || typeof bound !== 'object' || Array.isArray(bound) ||
        Object.keys(bound).sort().join(',') !== 'highValueOnly,periodKey,status' ||
        bound.status !== filters.status || bound.periodKey !== filters.periodKey ||
        bound.highValueOnly !== filters.highValueOnly) throw invalid();
    }
    return { limit, filters, filtered, workflow, searchId, cursor: cursor as SettlementHistoryCursor };
  } catch {
    throw invalid();
  }
}

function settlementHistoryFilterWhere(
  filters: SettlementHistoryFilters, workflow: SettlementHistoryWorkflow | null,
): Prisma.SettlementApprovalWhereInput[] {
  const conditions: Prisma.SettlementApprovalWhereInput[] = [];
  if (filters.status) conditions.push({ status: filters.status });
  if (filters.highValueOnly) conditions.push({ OR: [
    { netPayableMinor: { gte: 100_000 } }, { netPayableMinor: { lte: -100_000 } },
  ] });
  if (filters.periodKey !== null) {
    const key = filters.periodKey;
    // Match the frontend's truthy cycle -> period-end day -> run day -> created month
    // precedence. UTC ranges match the existing ISO DTO slices, without session timezone casts.
    const alternatives: Prisma.SettlementApprovalWhereInput[] = [{ scheduledCycleKey: key }];
    const noCycle = { OR: [{ scheduledCycleKey: null }, { scheduledCycleKey: '' }] };
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      const start = new Date(`${key}T00:00:00.000Z`);
      if (Number.isFinite(start.getTime()) && start.toISOString().slice(0, 10) === key) {
        const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
        const day = { gte: start, lt: end };
        alternatives.push({ AND: [noCycle, { scheduledPeriodEnd: day }] },
          { AND: [noCycle, { scheduledPeriodEnd: null }, { scheduledRunDate: day }] });
      }
    }
    if (/^\d{4}-\d{2}$/.test(key)) {
      const start = new Date(`${key}-01T00:00:00.000Z`);
      if (Number.isFinite(start.getTime()) && start.toISOString().slice(0, 7) === key) {
        const end = new Date(start); end.setUTCMonth(end.getUTCMonth() + 1);
        alternatives.push({ AND: [noCycle, { scheduledPeriodEnd: null }, { scheduledRunDate: null },
          { createdAt: { gte: start, lt: end } }] });
      }
    }
    conditions.push({ OR: alternatives });
  }
  // Summary.lineCount counts all three relations, including cancelled correction lines.
  // This mirrors the existing UI classification; it is not approval/readiness authority.
  const anyLine: Prisma.SettlementApprovalWhereInput = { OR: [
    { lines: { some: {} } }, { correctionCreditLines: { some: {} } }, { correctionDeductionLines: { some: {} } },
  ] };
  if (workflow === 'ready_for_approval') conditions.push({ status: SettlementApprovalStatus.DRAFT,
    OR: [{ netPayableMinor: { gt: 0 } }, {
      lines: { none: {} }, correctionCreditLines: { none: {} }, correctionDeductionLines: { none: {} },
    }],
  });
  if (workflow === 'needs_review') conditions.push({ status: SettlementApprovalStatus.DRAFT,
    netPayableMinor: { lte: 0 }, ...anyLine,
  });
  if (workflow === 'vendor_hold') conditions.push({ OR: [
    { status: SettlementApprovalStatus.CANCELLED }, { netPayableMinor: { lte: 0 }, ...anyLine },
  ] });
  if (workflow === 'approved') conditions.push({ status: SettlementApprovalStatus.APPROVED });
  // The current summary matcher generates no Refund issue and has no PAID status.
  if (workflow === 'refund_review' || workflow === 'paid') conditions.push({ id: { in: [] } });
  return conditions;
}

export type SettlementApprovalAuditDto = {
  approvalId: string;
  status: SettlementApprovalDto['status'];
  totals: SettlementApprovalTotalsDto;
  lines: Array<{
    financeLedgerEntryId: string;
    storedSettlementStatus: string | null;
    derivedSettlementStatus: string;
    payoutStatus: string | null;
    eligibilityDecision: 'included' | 'excluded';
    eligibilityReason: string;
  }>;
};

function toNumber(value: unknown) {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function toMinorUnits(value: number) {
  return Math.round(value * 100);
}

function normalizeType(value: string) {
  return value.trim().toLowerCase();
}

function normalizeStatus(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? '';
}

function toIso(value: Date | null | undefined) {
  return value ? value.toISOString() : null;
}

function mapShippingMode(mode: string | null | undefined): ShippingMode {
  const normalized = mode?.trim().toLowerCase();
  if (normalized === 'fixed') {
    return 'fixed';
  }
  if (normalized === 'external_provider') {
    return 'external_provider';
  }
  return 'disabled';
}

function isFulfilledForSettlement(allocation: SettlementApprovalLedgerRow['vendorAllocation']) {
  const lifecycle = [
    allocation?.allocationStatus,
    allocation?.fulfillmentStatus,
    allocation?.shippingStatus,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return Boolean(
    allocation?.fulfillment?.fulfilledAt ||
      lifecycle.includes('fulfilled') ||
      lifecycle.includes('shipped') ||
      lifecycle.includes('in transit') ||
      lifecycle.includes('delivered'),
  );
}

function hasFulfillmentEvidence(allocation: SettlementApprovalLedgerRow['vendorAllocation']) {
  const lifecycle = [
    allocation?.allocationStatus,
    allocation?.fulfillmentStatus,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return Boolean(
    allocation?.fulfillment?.fulfilledAt || lifecycle.includes('fulfilled')
  );
}

function hasShippingEvidence(allocation: SettlementApprovalLedgerRow['vendorAllocation']) {
  const shippingStatus = allocation?.shippingStatus?.trim().toLowerCase() ?? '';
  return (
    shippingStatus.includes('shipped') ||
    shippingStatus.includes('in transit') ||
    shippingStatus.includes('delivered')
  );
}

function sumRefundImpact(refundRecords: Array<{ amount: unknown }> | undefined) {
  return (refundRecords ?? []).reduce((sum, refundRecord) => sum + toNumber(refundRecord.amount), 0);
}

function getExactRefundEvidence(row: SettlementApprovalLedgerRow) {
  if (normalizeType(row.entryType) !== 'refund') return null;
  const allocation = row.vendorAllocation;
  const evidence = row.refundEvidenceSnapshot;
  if (!allocation || !evidence || evidence.refundFinanceLedgerEntryId !== row.id ||
      evidence.vendorAllocationId !== allocation.id || evidence.historicalEconomicVendorId !== row.vendorId) {
    return null;
  }
  const record = allocation.refundRecords.find((refund) => refund.id === evidence.refundRecordId);
  const sale = allocation.financeEntries?.find((entry) =>
    entry.id === evidence.historicalSaleFinanceLedgerEntryId && normalizeType(entry.entryType ?? '') === 'sale');
  if (!record || record.sourceShopifyRefundId !== evidence.sourceShopifyRefundId ||
      !sale || sale.vendorId !== row.vendorId) return null;
  return { record, sale };
}

function getValidRefundRecord(row: SettlementApprovalLedgerRow) {
  return getExactRefundEvidence(row)?.record ?? null;
}

function getRelatedSaleLedgerEntry(row: SettlementApprovalLedgerRow) {
  return getExactRefundEvidence(row)?.sale ?? null;
}

function getRefundOffsetEligibility(
  row: SettlementApprovalLedgerRow,
  currentSettlementApprovalId?: string | null,
) {
  return getUnsettledRefundOffsetEligibility({
    refundRecord: getValidRefundRecord(row),
    relatedSaleLedgerEntry: getRelatedSaleLedgerEntry(row),
    currentSettlementApprovalId,
  });
}

function resolveRefundCommissionSnapshot(row: SettlementApprovalLedgerRow) {
  const relatedSale = getRelatedSaleLedgerEntry(row);
  return {
    commissionPercentSnapshot: row.commissionPercentSnapshot ?? relatedSale?.commissionPercentSnapshot ?? null,
    commissionVatPercentSnapshot: row.commissionVatPercentSnapshot ?? relatedSale?.commissionVatPercentSnapshot ?? null,
  };
}

function resolveSettlementStatus(
  row: SettlementApprovalLedgerRow,
  currentSettlementApprovalId?: string | null,
  asOfDate?: Date | null,
) {
  const type = normalizeType(row.entryType);
  const payoutStatus = normalizeStatus(row.payoutStatus);
  if (payoutStatus === 'paid') {
    return 'settled';
  }
  if (isFullOrderCancelled(row.vendorAllocation?.order)) {
    return 'held';
  }
  if (type === 'refund' && getRefundOffsetEligibility(row, currentSettlementApprovalId).eligible) {
    return 'partially_refunded';
  }
  if (payoutStatus === 'hold') {
    return 'held';
  }
  if (hasActiveVendorBlockedFinanceHold(row.vendorAllocation)) {
    return 'held';
  }

  if (hasActiveCustomerCancellationFinanceHold(row.vendorAllocation)) {
    return 'held';
  }
  if (hasBlockingCancelRefundReviewStatus(row.vendorAllocation)) {
    return 'held';
  }

  const storedStatus = normalizeStatus(row.settlementStatus);
  if (storedStatus === 'held' || storedStatus === 'settled' || storedStatus === 'disputed') {
    return storedStatus;
  }

  if (type === 'sale' && !evaluateSaleSettlementDelay(row, asOfDate ?? undefined).eligible) {
    return 'accruing';
  }
  if (type === 'refund' || sumRefundImpact(row.vendorAllocation?.refundRecords) > 0) {
    return 'partially_refunded';
  }
  if (hasApprovedOpenReturnHold(row)) {
    return 'held';
  }
  if (type === 'sale') {
    return 'payable';
  }
  return storedStatus || 'pending';
}

function rowIsEligible(
  row: SettlementApprovalLedgerRow,
  currentSettlementApprovalId?: string | null,
  asOfDate?: Date | null,
) {
  const type = normalizeType(row.entryType);
  if (isFullOrderCancelled(row.vendorAllocation?.order)) {
    return false;
  }
  if (type !== 'sale' && type !== 'refund') {
    return false;
  }
  if (normalizeStatus(row.payoutStatus) === 'paid') {
    return false;
  }
  if (hasActiveVendorBlockedFinanceHold(row.vendorAllocation)) {
    return false;
  }
  if (hasActiveCustomerCancellationFinanceHold(row.vendorAllocation)) {
    return false;
  }
  if (hasBlockingCancelRefundReviewStatus(row.vendorAllocation)) {
    return false;
  }
  if (type === 'refund' && !getRefundOffsetEligibility(row, currentSettlementApprovalId).eligible) {
    return false;
  }
  const settlementStatus = resolveSettlementStatus(row, currentSettlementApprovalId, asOfDate);
  return (settlementStatus === 'payable' || settlementStatus === 'partially_refunded') && !hasApprovedOpenReturnHold(row);
}

function rowHasActiveApproval(row: SettlementApprovalLedgerRow) {
  return row.settlementApprovalLines.some(
    (line) => line.settlementApproval.status !== SettlementApprovalStatus.CANCELLED,
  );
}

export function buildSettlementEligibilityExplanation(row: SettlementApprovalLedgerRow, asOfDate?: Date | null): {
  storedSettlementStatus: string | null;
  derivedSettlementStatus: string;
  eligibilityDecision: 'included' | 'excluded';
  eligibilityReason: string;
  refundDetected: boolean;
  refundCount: number;
  fulfillmentEvidencePresent: boolean;
  shippingEvidencePresent: boolean;
  payoutStatus: string | null;
} {
  const type = normalizeType(row.entryType);
  const payoutStatus = normalizeStatus(row.payoutStatus);
  const refundCount = row.vendorAllocation?.refundRecords.length ?? 0;
  const refundDetected = type === 'refund' || refundCount > 0;
  const fulfillmentEvidencePresent = hasFulfillmentEvidence(row.vendorAllocation);
  const shippingEvidencePresent = hasShippingEvidence(row.vendorAllocation);
  const settlementDelay = evaluateSaleSettlementDelay(row, asOfDate ?? undefined);
  const refundOffsetEligibility = type === 'refund' ? getRefundOffsetEligibility(row) : null;
  const derivedSettlementStatus = resolveSettlementStatus(row, undefined, asOfDate);
  let eligibilityDecision: 'included' | 'excluded' = rowIsEligible(row, undefined, asOfDate) ? 'included' : 'excluded';
  let eligibilityReason = 'Excluded because row is not payable or partially refunded.';

  if (isFullOrderCancelled(row.vendorAllocation?.order)) {
    eligibilityReason = `Excluded because ${FULL_ORDER_CANCELLATION_BLOCKED_MESSAGE}`;
  } else if (type !== 'sale' && type !== 'refund') {
    eligibilityReason = 'Excluded because row type is not sale or refund.';
  } else if (hasActiveCustomerCancellationFinanceHold(row.vendorAllocation)) {
    eligibilityReason = CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON;
  } else if (rowHasActiveApproval(row)) {
    eligibilityDecision = 'excluded';
    eligibilityReason = 'Excluded because row already belongs to active settlement approval.';
  } else if (type === 'refund' && refundOffsetEligibility?.eligible) {
    eligibilityReason = refundOffsetEligibility.reason;
  } else if (type === 'refund' && refundOffsetEligibility && !refundOffsetEligibility.eligible) {
    eligibilityReason = refundOffsetEligibility.reason;
  } else if (payoutStatus === 'hold') {
    eligibilityReason = 'Excluded because payout status is HOLD.';
  } else if (hasActiveVendorBlockedFinanceHold(row.vendorAllocation)) {
    eligibilityReason = VENDOR_BLOCKED_FINANCE_HOLD_REASON;
  } else if (hasBlockingCancelRefundReviewStatus(row.vendorAllocation)) {
    eligibilityReason = CANCEL_REFUND_REVIEW_HOLD_REASON;
  } else if (hasApprovedOpenReturnHold(row)) {
    eligibilityReason = APPROVED_OPEN_RETURN_HOLD_REASON;
  } else if (derivedSettlementStatus === 'partially_refunded') {
    eligibilityReason = 'Derived partially refunded because refund records exist.';
  } else if (settlementDelay.applies && settlementDelay.blockerReason === MISSING_DELIVERY_DATE_REASON) {
    eligibilityReason = MISSING_DELIVERY_DATE_REASON;
  } else if (settlementDelay.applies && settlementDelay.blockerReason === SETTLEMENT_DELAY_PENDING_REASON) {
    eligibilityReason = SETTLEMENT_DELAY_PENDING_REASON;
  } else if (derivedSettlementStatus === 'payable' && settlementDelay.applies && settlementDelay.eligible) {
    eligibilityReason = 'Derived payable because delivery evidence satisfies settlement delay.';
  }

  return {
    storedSettlementStatus: row.settlementStatus,
    derivedSettlementStatus,
    eligibilityDecision,
    eligibilityReason,
    refundDetected,
    refundCount,
    fulfillmentEvidencePresent,
    shippingEvidencePresent,
    payoutStatus: row.payoutStatus,
  };
}

function resolveCalculationProfile(row: SettlementApprovalLedgerRow): VendorFinanceProfileConfig {
  if (row.commissionPercentSnapshot !== null && row.commissionPercentSnapshot !== undefined) {
    return {
      commissionPercent: toNumber(row.commissionPercentSnapshot),
      commissionVatPercent: toNumber(row.commissionVatPercentSnapshot),
      deductShippingEnabled: row.deductShippingEnabledSnapshot ?? false,
      shippingMode: mapShippingMode(row.shippingModeSnapshot),
      fixedShippingFee:
        row.fixedShippingFeeSnapshot === null || row.fixedShippingFeeSnapshot === undefined
          ? null
          : toNumber(row.fixedShippingFeeSnapshot),
      externalProviderShippingCost:
        row.shippingCostSnapshot === null || row.shippingCostSnapshot === undefined
          ? null
          : toNumber(row.shippingCostSnapshot),
      externalProviderShippingVatAmount:
        row.shippingVatAmountSnapshot === null || row.shippingVatAmountSnapshot === undefined
          ? null
          : toNumber(row.shippingVatAmountSnapshot),
      shippingCostSource: row.shippingCostSourceSnapshot,
      shippingCostProvider: row.shippingCostProviderSnapshot,
      settlementDelayDays: row.settlementDelayDaysSnapshot ?? DEFAULT_VENDOR_FINANCIAL_PROFILE.settlementDelayDays,
    };
  }

  return DEFAULT_VENDOR_FINANCIAL_PROFILE;
}

function buildLine(row: SettlementApprovalLedgerRow, asOfDate?: Date | null): SettlementApprovalLineDraft {
  const type = normalizeType(row.entryType);
  const eligibilityExplanation = buildSettlementEligibilityExplanation(row, asOfDate);
  if (type === 'refund') {
    const snapshots = resolveRefundCommissionSnapshot(row);
    const refundOffset = calculateRefundOffsetAmounts({
      refundAmount: row.amount,
      ...snapshots,
    });
    return {
      financeLedgerEntryId: row.id,
      lineType: SettlementApprovalLineType.REFUND,
      amountMinor: refundOffset.refundMinor,
      commissionMinor: -refundOffset.commissionReversalMinor,
      commissionVatMinor: -refundOffset.commissionVatReversalMinor,
      payableImpactMinor: -refundOffset.vendorPayableReversalMinor,
      ...eligibilityExplanation,
      sourceSnapshotJson: {
        financeLedgerEntryId: row.id,
        entryType: row.entryType,
        amount: String(row.amount),
        settlementStatus: row.settlementStatus,
        resolvedSettlementStatus: resolveSettlementStatus(row, undefined, asOfDate),
        ...eligibilityExplanation,
        refundOffsetReason: getRefundOffsetEligibility(row).reason,
        refundOffsetAppliedBeforeSettlement: true,
        vendorAllocationId: row.vendorAllocation?.id ?? null,
        sourceShopifyOrderId: row.vendorAllocation?.sourceShopifyOrderId ?? null,
        sourceShopifyOrderNumber: row.vendorAllocation?.sourceShopifyOrderNumber ?? null,
        commissionPercentSnapshot:
          snapshots.commissionPercentSnapshot === null ? null : String(snapshots.commissionPercentSnapshot),
        commissionVatPercentSnapshot:
          snapshots.commissionVatPercentSnapshot === null ? null : String(snapshots.commissionVatPercentSnapshot),
        commissionReversalMinor: refundOffset.commissionReversalMinor,
        commissionVatReversalMinor: refundOffset.commissionVatReversalMinor,
        vendorPayableReversalMinor: refundOffset.vendorPayableReversalMinor,
      },
    };
  }

  const grossAmount = toNumber(row.amount);
  const calculation = calculateVendorPayout({
    grossAmount,
    refundAmount: 0,
    fulfilled: isFulfilledForSettlement(row.vendorAllocation),
    profile: resolveCalculationProfile(row),
  });

  return {
    financeLedgerEntryId: row.id,
    lineType: SettlementApprovalLineType.SALE,
    amountMinor: toMinorUnits(grossAmount),
    commissionMinor: toMinorUnits(calculation.commission),
    commissionVatMinor: toMinorUnits(calculation.commissionVat),
    payableImpactMinor: toMinorUnits(calculation.estimatedPayout),
    ...eligibilityExplanation,
    sourceSnapshotJson: {
      financeLedgerEntryId: row.id,
      entryType: row.entryType,
      amount: String(row.amount),
      settlementStatus: row.settlementStatus,
      resolvedSettlementStatus: resolveSettlementStatus(row, undefined, asOfDate),
      ...eligibilityExplanation,
      vendorAllocationId: row.vendorAllocation?.id ?? null,
      sourceShopifyOrderId: row.vendorAllocation?.sourceShopifyOrderId ?? null,
      sourceShopifyOrderNumber: row.vendorAllocation?.sourceShopifyOrderNumber ?? null,
      commissionPercentSnapshot: row.commissionPercentSnapshot === null ? null : String(row.commissionPercentSnapshot),
      commissionVatPercentSnapshot:
        row.commissionVatPercentSnapshot === null ? null : String(row.commissionVatPercentSnapshot),
      deductShippingEnabledSnapshot: row.deductShippingEnabledSnapshot,
      shippingModeSnapshot: row.shippingModeSnapshot,
      fixedShippingFeeSnapshot: row.fixedShippingFeeSnapshot === null ? null : String(row.fixedShippingFeeSnapshot),
      shippingCostSnapshot: row.shippingCostSnapshot === null ? null : String(row.shippingCostSnapshot),
      shippingVatAmountSnapshot: row.shippingVatAmountSnapshot === null ? null : String(row.shippingVatAmountSnapshot),
      shippingCostSourceSnapshot: row.shippingCostSourceSnapshot,
      shippingCostProviderSnapshot: row.shippingCostProviderSnapshot,
      settlementDelayDaysSnapshot: row.settlementDelayDaysSnapshot,
    },
  };
}

function buildRefundAdjustmentLine(
  record: PendingRefundAdjustmentApplicationPreview['records'][number],
  applyAmountMinor: number,
): SettlementApprovalLineDraft {
  const remainingAfterApply = Math.max(record.remainingAmountMinor - applyAmountMinor, 0);
  return {
    financeLedgerEntryId: record.refundFinanceLedgerEntryId,
    lineType: SettlementApprovalLineType.REFUND_ADJUSTMENT,
    amountMinor: applyAmountMinor,
    commissionMinor: 0,
    commissionVatMinor: 0,
    payableImpactMinor: -applyAmountMinor,
    storedSettlementStatus: 'pending_adjustment',
    derivedSettlementStatus: 'refund_adjustment_applied',
    payoutStatus: null,
    eligibilityDecision: 'included',
    eligibilityReason: 'Pending refund adjustment applied to settlement draft.',
    refundDetected: true,
    refundCount: 1,
    fulfillmentEvidencePresent: false,
    shippingEvidencePresent: false,
    sourceSnapshotJson: {
      settlementRefundAdjustmentId: record.adjustmentId,
      financeLedgerEntryId: record.refundFinanceLedgerEntryId,
      refundRecordId: record.refundRecordId,
      originalOrderId: record.originalOrderId,
      originalSettlementApprovalId: record.originalSettlementApprovalId,
      originalSettlementCommissionInvoiceId: record.originalSettlementCommissionInvoiceId,
      entryType: 'refund_adjustment',
      amountMinor: record.amountMinor,
      originalAmountMinor: record.originalAmountMinor,
      appliedAmountMinorBefore: record.appliedAmountMinor,
      remainingAmountMinorBefore: record.remainingAmountMinor,
      appliedAmountMinor: applyAmountMinor,
      remainingAmountMinorAfter: remainingAfterApply,
      commissionMinor: 0,
      commissionVatMinor: 0,
      payableImpactMinor: -applyAmountMinor,
      adjustmentStatus: remainingAfterApply === 0 ? 'APPLIED' : 'PARTIALLY_APPLIED',
      settlementStatus: 'pending_adjustment',
      resolvedSettlementStatus: 'refund_adjustment_applied',
      eligibilityDecision: 'included',
      eligibilityReason: 'Pending refund adjustment applied to settlement draft.',
      reason: record.reason,
    },
  };
}

type SettlementMonetaryLine = Pick<SettlementApprovalLineDraft,
  'lineType' | 'amountMinor' | 'commissionMinor' | 'commissionVatMinor' | 'payableImpactMinor'>;

function summarizeLines(lines: readonly SettlementMonetaryLine[]): SettlementApprovalTotalsDto {
  return lines.reduce(
    (summary, line) => ({
      ...summary,
      grossSalesMinor:
        line.lineType === SettlementApprovalLineType.SALE
          ? summary.grossSalesMinor + line.amountMinor
          : summary.grossSalesMinor,
      refundTotalMinor:
        line.lineType === SettlementApprovalLineType.REFUND
          ? summary.refundTotalMinor + line.amountMinor
          : summary.refundTotalMinor,
      commissionMinor: summary.commissionMinor + line.commissionMinor,
      commissionVatMinor: summary.commissionVatMinor + line.commissionVatMinor,
      netPayableMinor: summary.netPayableMinor + line.payableImpactMinor,
    }),
    {
      grossSalesMinor: 0,
      refundTotalMinor: 0,
      commissionMinor: 0,
      commissionVatMinor: 0,
      netPayableMinor: 0,
      correctionCreditMinor: 0,
      correctionDeductionMinor: 0,
      currency: 'TRY' as const,
    },
  );
}

function summarizeSettlementTotals(
  lines: readonly SettlementMonetaryLine[],
  creditLines: readonly { amountMinor: number }[],
  deductionLines: readonly { amountMinor: number }[],
): SettlementApprovalTotalsDto {
  const lineTotals = summarizeLines(lines);
  const correctionCreditMinor = creditLines.reduce((sum, line) => sum + line.amountMinor, 0);
  const correctionDeductionMinor = deductionLines.reduce((sum, line) => sum + line.amountMinor, 0);
  return {
    ...lineTotals,
    correctionCreditMinor,
    correctionDeductionMinor,
    netPayableMinor: lineTotals.netPayableMinor + correctionCreditMinor - correctionDeductionMinor,
  };
}

function buildRevalidationReason(
  line: SettlementApprovalLine,
  code: string,
  reason: string,
  details?: Record<string, unknown>,
): SettlementApprovalRevalidationReason {
  return {
    settlementApprovalLineId: line.id,
    financeLedgerEntryId: line.financeLedgerEntryId,
    code,
    reason,
    ...(details ? { details } : {}),
  };
}

function getConflictingSettlementApprovalLine(
  row: SettlementApprovalRevalidationLedgerRow,
  settlementApprovalId: string,
) {
  return row.settlementApprovalLines.find((line) => line.settlementApproval.id !== settlementApprovalId) ?? null;
}

function getSnapshotRefundCount(line: SettlementApprovalLine) {
  return readLineExplanation(line.sourceSnapshotJson).refundCount;
}

async function getBlockingIntegrityAlertsForRow(
  tx: SettlementApprovalTransaction,
  row: Pick<SettlementApprovalLedgerRow, 'vendorAllocation'> | null,
) {
  const vendorAllocationId = row?.vendorAllocation?.id ?? null;
  if (!vendorAllocationId) {
    return [];
  }

  return findBlockingFinanceIntegrityAlerts({ vendorAllocationId }, tx);
}

function lineAmountsChanged(line: Pick<SettlementApprovalLine, 'lineType'|'amountMinor'|'commissionMinor'|'commissionVatMinor'|'payableImpactMinor'>, currentLine: SettlementApprovalLineDraft) {
  return (
    line.lineType !== currentLine.lineType ||
    line.amountMinor !== currentLine.amountMinor ||
    line.commissionMinor !== currentLine.commissionMinor ||
    line.commissionVatMinor !== currentLine.commissionVatMinor ||
    line.payableImpactMinor !== currentLine.payableImpactMinor
  );
}

async function validateRefundAdjustmentApprovalLine(
  tx: SettlementApprovalTransaction,
  approval: Pick<SettlementApproval, 'id' | 'vendorId'>,
  line: SettlementApprovalLine,
  row: SettlementApprovalRevalidationLedgerRow | null,
) {
  const reasons: SettlementApprovalRevalidationReason[] = [];
  if (!row) {
    return [
      buildRevalidationReason(line, 'ledger_missing', 'Ledger row no longer exists'),
    ];
  }

  if (row.vendorId !== approval.vendorId) {
    reasons.push(buildRevalidationReason(line, 'vendor_mismatch', 'Ledger row vendor changed since draft creation'));
  }

  if (normalizeType(row.entryType) !== 'refund') {
    reasons.push(buildRevalidationReason(line, 'entry_type_changed', 'Refund adjustment line is no longer linked to a refund ledger row'));
  }

  if (normalizeStatus(row.payoutStatus) === 'paid') {
    reasons.push(buildRevalidationReason(line, 'ledger_paid', 'Ledger row already paid'));
  }

  const applicationId = (line as SettlementApprovalLine & { settlementRefundAdjustmentApplicationId?: string | null })
    .settlementRefundAdjustmentApplicationId
    ?? readSnapshotString(readSnapshotRecord(line.sourceSnapshotJson).settlementRefundAdjustmentApplicationId);
  if (applicationId) {
    const application = await tx.settlementRefundAdjustmentApplication.findUnique({
      where: { id: applicationId },
      include: {
        settlementRefundAdjustment: true,
      },
    });
    if (!application || application.status !== SettlementRefundAdjustmentApplicationStatus.ACTIVE) {
      reasons.push(buildRevalidationReason(line, 'refund_adjustment_application_missing', 'Settlement refund adjustment application is not active'));
      return reasons;
    }
    if (application.settlementApprovalId !== approval.id || application.settlementApprovalLineId !== line.id) {
      reasons.push(buildRevalidationReason(line, 'refund_adjustment_application_mismatch', 'Settlement refund adjustment application is linked to a different approval line'));
    }
    if (application.settlementRefundAdjustment.vendorId !== approval.vendorId) {
      reasons.push(buildRevalidationReason(line, 'vendor_mismatch', 'Settlement refund adjustment vendor changed since draft creation'));
    }
    if (application.settlementRefundAdjustment.refundFinanceLedgerEntryId !== line.financeLedgerEntryId) {
      reasons.push(buildRevalidationReason(line, 'refund_adjustment_ledger_mismatch', 'Settlement refund adjustment is linked to a different refund ledger row'));
    }
    if (
      application.settlementRefundAdjustment.status !== SettlementRefundAdjustmentStatus.APPLIED &&
      application.settlementRefundAdjustment.status !== SettlementRefundAdjustmentStatus.PARTIALLY_APPLIED
    ) {
      reasons.push(buildRevalidationReason(line, 'refund_adjustment_not_applied', 'Settlement refund adjustment is not applied'));
    }
    if (
      line.lineType !== SettlementApprovalLineType.REFUND_ADJUSTMENT ||
      line.amountMinor !== application.amountMinor ||
      line.commissionMinor !== 0 ||
      line.commissionVatMinor !== 0 ||
      line.payableImpactMinor !== -application.amountMinor
    ) {
      reasons.push(buildRevalidationReason(line, 'settlement_amount_changed', 'Settlement refund adjustment amount changed since draft creation'));
    }

    return reasons;
  }

  const adjustmentId = line.settlementRefundAdjustmentId
    ?? readSnapshotString(readSnapshotRecord(line.sourceSnapshotJson).settlementRefundAdjustmentId);
  if (!adjustmentId) {
    reasons.push(buildRevalidationReason(line, 'refund_adjustment_missing', 'Settlement refund adjustment link is missing'));
    return reasons;
  }

  const adjustment = await tx.settlementRefundAdjustment.findUnique({
    where: {
      id: adjustmentId,
    },
    select: {
      id: true,
      vendorId: true,
      status: true,
      amountMinor: true,
      refundFinanceLedgerEntryId: true,
      appliedSettlementApprovalId: true,
      appliedSettlementApprovalLineId: true,
    },
  });
  if (!adjustment) {
    reasons.push(buildRevalidationReason(line, 'refund_adjustment_missing', 'Settlement refund adjustment no longer exists'));
    return reasons;
  }

  if (adjustment.vendorId !== approval.vendorId) {
    reasons.push(buildRevalidationReason(line, 'vendor_mismatch', 'Settlement refund adjustment vendor changed since draft creation'));
  }
  if (adjustment.status !== 'APPLIED') {
    reasons.push(buildRevalidationReason(line, 'refund_adjustment_not_applied', 'Settlement refund adjustment is not marked APPLIED'));
  }
  if (adjustment.refundFinanceLedgerEntryId !== line.financeLedgerEntryId) {
    reasons.push(buildRevalidationReason(line, 'refund_adjustment_ledger_mismatch', 'Settlement refund adjustment is linked to a different refund ledger row'));
  }
  if (
    adjustment.appliedSettlementApprovalId !== approval.id ||
    adjustment.appliedSettlementApprovalLineId !== line.id
  ) {
    reasons.push(buildRevalidationReason(line, 'refund_adjustment_application_mismatch', 'Settlement refund adjustment is applied to a different settlement approval line'));
  }
  if (
    line.lineType !== SettlementApprovalLineType.REFUND_ADJUSTMENT ||
    line.amountMinor !== adjustment.amountMinor ||
    line.commissionMinor !== 0 ||
    line.commissionVatMinor !== 0 ||
    line.payableImpactMinor !== -adjustment.amountMinor
  ) {
    reasons.push(buildRevalidationReason(line, 'settlement_amount_changed', 'Settlement refund adjustment amount changed since draft creation'));
  }

  return reasons;
}

function validateApprovalLineAgainstCurrentLedger(
  approval: Pick<SettlementApproval, 'id' | 'vendorId'>,
  line: SettlementApprovalLine,
  row: SettlementApprovalRevalidationLedgerRow | null,
) {
  const reasons: SettlementApprovalRevalidationReason[] = [];
  if (!row) {
    return [
      buildRevalidationReason(line, 'ledger_missing', 'Ledger row no longer exists'),
    ];
  }

  if (line.lineType === SettlementApprovalLineType.REFUND_ADJUSTMENT) {
    return reasons;
  }

  if (isLedgerVoided(row)) {
    reasons.push(buildRevalidationReason(
      line,
      'ledger_voided',
      'Ledger has been voided or superseded and cannot be approved.',
      {
        voidedAt: toIso(row.voidedAt ?? null),
        voidReason: row.voidReason,
        supersededByLedgerId: row.supersededByLedgerId,
      },
    ));
  }

  if (hasActiveCustomerCancellationFinanceHold(row.vendorAllocation)) {
    reasons.push(buildRevalidationReason(
      line,
      'customer_cancellation_pending',
      CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON,
      {
        vendorAllocationId: row.vendorAllocation?.id ?? null,
      },
    ));
  }

  if (row.vendorId !== approval.vendorId) {
    reasons.push(buildRevalidationReason(line, 'vendor_mismatch', 'Ledger row vendor changed since draft creation'));
  }

  const currentType = normalizeType(row.entryType);
  const expectedType = line.lineType === SettlementApprovalLineType.REFUND ? 'refund' : 'sale';
  if (currentType !== expectedType) {
    reasons.push(buildRevalidationReason(line, 'entry_type_changed', 'Ledger row type changed since draft creation'));
  }

  const payoutStatus = normalizeStatus(row.payoutStatus);
  if (payoutStatus === 'paid') {
    reasons.push(buildRevalidationReason(line, 'ledger_paid', 'Ledger row already paid'));
  }

  if (hasBlockingCancelRefundReviewStatus(row.vendorAllocation)) {
    reasons.push(buildRevalidationReason(
      line,
      'cancel_refund_review_active',
      CANCEL_REFUND_REVIEW_HOLD_REASON,
      {
        cancelRefundReviewStatus: row.vendorAllocation?.cancelRefundReviewStatus ?? null,
      },
    ));
  }

  if (hasActiveVendorBlockedFinanceHold(row.vendorAllocation)) {
    reasons.push(buildRevalidationReason(
      line,
      'vendor_blocked_finance_hold_active',
      VENDOR_BLOCKED_FINANCE_HOLD_REASON,
      {
        vendorAllocationId: row.vendorAllocation?.id ?? null,
        allocationStatus: row.vendorAllocation?.allocationStatus ?? null,
      },
    ));
  }

  if (row.payoutBatchLines.length > 0) {
    reasons.push(buildRevalidationReason(
      line,
      'active_payout_batch',
      'Ledger row is already included in an active payout batch',
      {
        payoutBatchIds: row.payoutBatchLines.map((batchLine) => batchLine.payoutBatch.id),
      },
    ));
  }

  const conflictingApprovalLine = getConflictingSettlementApprovalLine(row, approval.id);
  if (conflictingApprovalLine) {
    reasons.push(buildRevalidationReason(
      line,
      'active_settlement_approval_conflict',
      'Ledger row is locked by another active settlement approval',
      {
        settlementApprovalId: conflictingApprovalLine.settlementApproval.id,
        settlementApprovalStatus: conflictingApprovalLine.settlementApproval.status,
      },
    ));
  }

  if (expectedType === 'sale') {
    const currentRefundCount = row.vendorAllocation?.refundRecords.length ?? 0;
    const snapshotRefundCount = getSnapshotRefundCount(line);
    if (currentRefundCount > snapshotRefundCount) {
      reasons.push(buildRevalidationReason(
        line,
        'refund_arrived_after_draft',
        'Refund arrived after draft creation',
        {
          snapshotRefundCount,
          currentRefundCount,
        },
      ));
    }

    if (hasApprovedOpenReturnHold(row)) {
      reasons.push(buildRevalidationReason(line, 'approved_return_hold_active', 'Approved return hold is now active'));
    }
  }

  const settlementDelay = evaluateSaleSettlementDelay(row);
  if (settlementDelay.applies && !settlementDelay.eligible) {
    reasons.push(buildRevalidationReason(
      line,
      'settlement_delay_not_satisfied',
      'Settlement delay is no longer satisfied',
      {
        blockerReason: settlementDelay.blockerReason,
        eligibleAt: toIso(settlementDelay.eligibleAt),
      },
    ));
  }

  if (!rowIsEligible(row, approval.id)) {
    const explanation = buildSettlementEligibilityExplanation(row);
    const alreadyExplained = reasons.some((reason) =>
      [
        'ledger_paid',
        'approved_return_hold_active',
        'settlement_delay_not_satisfied',
        'cancel_refund_review_active',
        'customer_cancellation_pending',
      ].includes(reason.code),
    );
    if (!alreadyExplained) {
      reasons.push(buildRevalidationReason(
        line,
        'settlement_row_not_eligible',
        explanation.eligibilityReason,
        {
          derivedSettlementStatus: explanation.derivedSettlementStatus,
          payoutStatus: explanation.payoutStatus,
        },
      ));
    }
  }

  if (reasons.length === 0) {
    const currentLine = buildLine(row);
    if (lineAmountsChanged(line, currentLine)) {
      reasons.push(buildRevalidationReason(
        line,
        'settlement_amount_changed',
        'Settlement amount changed since draft creation',
        {
          frozen: {
            lineType: line.lineType,
            amountMinor: line.amountMinor,
            commissionMinor: line.commissionMinor,
            commissionVatMinor: line.commissionVatMinor,
            payableImpactMinor: line.payableImpactMinor,
          },
          current: {
            lineType: currentLine.lineType,
            amountMinor: currentLine.amountMinor,
            commissionMinor: currentLine.commissionMinor,
            commissionVatMinor: currentLine.commissionVatMinor,
            payableImpactMinor: currentLine.payableImpactMinor,
          },
        },
      ));
    }
  }

  return reasons;
}

async function loadCurrentLedgerRowForApprovalLine(
  tx: SettlementApprovalTransaction,
  line: SettlementApprovalLine,
): Promise<SettlementApprovalRevalidationLedgerRow | null> {
  const row = await tx.financeLedgerEntry.findUnique({
    where: {
      id: line.financeLedgerEntryId,
    },
    select: {
      id: true,
      vendorId: true,
      entryType: true,
      amount: true,
      payoutStatus: true,
      description: true,
      commissionPercentSnapshot: true,
      commissionVatPercentSnapshot: true,
      deductShippingEnabledSnapshot: true,
      shippingModeSnapshot: true,
      fixedShippingFeeSnapshot: true,
      shippingCostSnapshot: true,
      shippingVatAmountSnapshot: true,
      shippingCostSourceSnapshot: true,
      shippingCostProviderSnapshot: true,
      financialProfileIdSnapshot: true,
      settlementDelayDaysSnapshot: true,
      settlementStatus: true,
      settlementEligibleAt: true,
      accruedAt: true,
      payableAt: true,
      settledAt: true,
      settlementHoldReason: true,
      voidedAt: true,
      voidReason: true,
      supersededByLedgerId: true,
      createdAt: true,
      refundEvidenceSnapshot: {
        select: {
          refundFinanceLedgerEntryId: true,
          refundRecordId: true,
          sourceShopifyRefundId: true,
          vendorAllocationId: true,
          historicalEconomicVendorId: true,
          historicalSaleFinanceLedgerEntryId: true,
        },
      },
      vendorAllocation: {
        select: {
          id: true,
          allocationStatus: true,
          cancelRefundReviewStatus: true,
          customerCancellationRequestItems: {
            select: customerCancellationFinanceHoldSelect,
          },
          fulfillmentStatus: true,
          shippingStatus: true,
          outboundMethodSnapshot: true,
          outboundIntegrationProviderSnapshot: true,
          deliveredObservation: true,
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
          order: {
            select: {
              cancelledAt: true,
            },
          },
          fulfillment: {
            select: {
              fulfilledAt: true,
              shipmentUpdatedAt: true,
            },
          },
          refundRecords: {
            select: {
              id: true,
              sourceShopifyRefundId: true,
              amount: true,
            },
          },
          returnRecords: {
            select: {
              id: true,
              status: true,
              returnLifecycleStatus: true,
              sourceShopifyRefundId: true,
            },
          },
          financeEntries: {
            where: {
              ...activeFinanceLedgerWhere,
              entryType: 'sale',
            },
            select: {
              id: true,
              vendorId: true,
              entryType: true,
              payoutStatus: true,
              settlementStatus: true,
              commissionPercentSnapshot: true,
              commissionVatPercentSnapshot: true,
              payoutBatchLines: {
                where: {
                  payoutBatch: {
                    status: {
                      in: [...ACTIVE_PAYOUT_BATCH_STATUSES],
                    },
                  },
                },
                select: {
                  payoutBatch: {
                    select: {
                      status: true,
                    },
                  },
                },
              },
              settlementApprovalLines: {
                where: {
                  settlementApproval: {
                    status: {
                      in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
                    },
                  },
                },
                select: {
                  settlementApproval: {
                    select: {
                      id: true,
                      status: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      settlementApprovalLines: {
        where: {
          settlementApproval: {
            status: {
              in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
            },
          },
        },
        select: {
          id: true,
          settlementApproval: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      },
      payoutBatchLines: {
        where: {
          payoutBatch: {
            status: {
              in: [...ACTIVE_PAYOUT_BATCH_STATUSES],
            },
          },
        },
        select: {
          id: true,
          payoutBatch: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      },
    },
  });

  return row as SettlementApprovalRevalidationLedgerRow | null;
}

export async function validateSettlementApprovalBeforeApprove(
  tx: SettlementApprovalTransaction,
  approval: SettlementApproval & { lines: SettlementApprovalLine[] },
) {
  const reasons: SettlementApprovalRevalidationReason[] = [];
  for (const line of approval.lines) {
    const row = await loadCurrentLedgerRowForApprovalLine(tx, line);
    if (line.lineType === SettlementApprovalLineType.REFUND_ADJUSTMENT) {
      reasons.push(...await validateRefundAdjustmentApprovalLine(tx, approval, line, row));
    } else {
      reasons.push(...validateApprovalLineAgainstCurrentLedger(approval, line, row));
    }

    const blockingAlerts = await getBlockingIntegrityAlertsForRow(tx, row);
    for (const alert of blockingAlerts) {
      reasons.push(buildRevalidationReason(
        line,
        'finance_integrity_alert_open',
        `Money movement blocked by blocking finance integrity alert: ${alert.category}.`,
        {
          alertCategory: alert.category,
          alertSeverity: alert.severity,
          alertReason: alert.reason,
          dedupeKey: alert.dedupeKey,
          vendorAllocationId: alert.vendorAllocationId,
          allocationEconomicTransferId: alert.allocationEconomicTransferId,
        },
      ));
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}

export type SettlementApprovalReadinessDto = {
  ok: true;
  writesPerformed: false;
  settlementApprovalId: string;
  vendorId: string;
  currency: string;
  status: SettlementApprovalStatus;
  classification: 'VERIFIED_BY_EXISTING_CHECKS' | 'BLOCKED' | 'UNKNOWN';
  sourceValidation: {
    evaluated: boolean;
    ok: boolean;
    reasons: SettlementApprovalRevalidationReason[];
  };
  blockers: string[];
  missingEvidence: string[];
  adminReviewRequired: true;
};

const MISSING_APPROVAL_EVIDENCE_CODES = new Set([
  'ledger_missing',
  'refund_adjustment_missing',
  'refund_adjustment_application_missing',
]);

/** A diagnostic snapshot only. Manual approval still revalidates inside its write transaction. */
export async function assessSettlementApprovalReadiness(
  id: string,
): Promise<SettlementApprovalReadinessDto | null> {
  return prisma.$transaction(async (tx) => {
    const approval = await tx.settlementApproval.findUnique({
      where: { id },
      include: { lines: true, correctionCreditLines: true, correctionDeductionLines: true },
    });
    if (!approval) return null;

    const base = {
      ok: true as const,
      writesPerformed: false as const,
      settlementApprovalId: approval.id,
      vendorId: approval.vendorId,
      currency: approval.currency,
      status: approval.status,
      adminReviewRequired: true as const,
    };
    if (approval.status !== SettlementApprovalStatus.DRAFT) {
      return {
        ...base,
        classification: 'BLOCKED' as const,
        sourceValidation: { evaluated: false, ok: false, reasons: [] },
        blockers: ['Only DRAFT settlement approvals can be approved.'],
        missingEvidence: [],
      };
    }

    const sourceValidation = await validateSettlementApprovalBeforeApprove(tx, approval);
    const missingEvidence = sourceValidation.reasons
      .filter((reason) => MISSING_APPROVAL_EVIDENCE_CODES.has(reason.code) ||
        (reason.code === 'settlement_delay_not_satisfied' && reason.details?.blockerReason === MISSING_DELIVERY_DATE_REASON))
      .map((reason) => reason.reason);
    if (!sourceValidation.ok) {
      return {
        ...base,
        classification: 'BLOCKED' as const,
        sourceValidation: { evaluated: true, ...sourceValidation },
        blockers: sourceValidation.reasons.map((reason) => reason.reason),
        missingEvidence,
      };
    }

    // These additional branches have write-time authority checks beyond ordinary
    // ledger-line revalidation. A partial read must never be presented as approval-ready.
    const unverifiedAuthority = [
      ...(approval.replacesSettlementApprovalId
        ? ['Controlled replacement and late-refund authority are not verified by this assessment.'] : []),
      ...(approval.correctionCreditLines.length || approval.correctionDeductionLines.length ||
        approval.correctionCreditMinor || approval.correctionDeductionMinor
        ? ['Financial Correction source authority is not verified by this assessment.'] : []),
      ...(approval.lines.length === 0
        ? ['No ordinary settlement lines are available for this readiness check.'] : []),
    ];
    return {
      ...base,
      classification: unverifiedAuthority.length ? 'UNKNOWN' as const : 'VERIFIED_BY_EXISTING_CHECKS' as const,
      sourceValidation: { evaluated: true, ...sourceValidation },
      blockers: unverifiedAuthority,
      missingEvidence,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

function sortedNumbers(values: Set<number>) {
  return Array.from(values).sort((a, b) => a - b);
}

function sortedStrings(values: Set<string>) {
  return Array.from(values).sort((a, b) => a.localeCompare(b));
}

function normalizeQualityNumber(value: unknown) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const numeric = toNumber(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function buildCandidateQualitySummary(
  rows: SettlementApprovalLedgerRow[],
  input: SettlementApprovalInput,
) {
  const commissionRates = new Set<number>();
  const commissionVatRates = new Set<number>();
  const shippingModes = new Set<string>();
  const financialProfileIds = new Set<string>();

  for (const row of rows) {
    if (normalizeType(row.entryType) !== 'sale') {
      continue;
    }

    const commissionRate = normalizeQualityNumber(row.commissionPercentSnapshot);
    if (commissionRate !== null) {
      commissionRates.add(commissionRate);
    }

    const commissionVatRate = normalizeQualityNumber(row.commissionVatPercentSnapshot);
    if (commissionVatRate !== null) {
      commissionVatRates.add(commissionVatRate);
    }

    const shippingMode = row.shippingModeSnapshot?.trim();
    if (shippingMode) {
      shippingModes.add(shippingMode);
    }

    const financialProfileId = row.financialProfileIdSnapshot?.trim();
    if (financialProfileId) {
      financialProfileIds.add(financialProfileId);
    }
  }

  const detectedCommissionRates = sortedNumbers(commissionRates);
  const detectedCommissionVatRates = sortedNumbers(commissionVatRates);
  const detectedShippingModes = sortedStrings(shippingModes);
  const detectedFinancialProfileSnapshotIds = sortedStrings(financialProfileIds);
  const mixedCommissionRate = detectedCommissionRates.length > 1;
  const mixedCommissionVatRate = detectedCommissionVatRates.length > 1;
  const mixedShippingMode = detectedShippingModes.length > 1;
  const candidateQualityWarnings: string[] = [];

  if (determineCandidateScope(input) === 'vendor_wide') {
    candidateQualityWarnings.push('Vendor-wide preview can include historical or test rows.');
  }
  if (mixedCommissionRate) {
    candidateQualityWarnings.push('Candidate rows include mixed commission rates.');
  }
  if (mixedCommissionVatRate) {
    candidateQualityWarnings.push('Candidate rows include mixed commission VAT rates. Logo readiness will block mixed VAT settlements.');
  }
  if (mixedShippingMode) {
    candidateQualityWarnings.push('Candidate rows include mixed shipping modes.');
  }

  return {
    detectedCommissionRates,
    detectedCommissionVatRates,
    detectedShippingModes,
    detectedFinancialProfileSnapshotIds,
    mixedCommissionRate,
    mixedCommissionVatRate,
    mixedShippingMode,
    candidateQualityWarnings,
  };
}

function buildPeriodWhere(input: SettlementApprovalInput) {
  const createdAt: { gte?: Date; lte?: Date } = {};
  if (input.periodStart) {
    createdAt.gte = input.periodStart;
  }
  if (input.periodEnd) {
    createdAt.lte = input.periodEnd;
  }

  return Object.keys(createdAt).length ? { createdAt } : {};
}

function normalizeSelectionValues(values: string[] | null | undefined) {
  return Array.from(new Set((values ?? []).map((value) => value.trim()).filter(Boolean)));
}

function normalizeOrderNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }
  return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

function normalizeOrderNumberLoose(value: string | null | undefined) {
  return value?.trim().replace(/^#/, '') ?? '';
}

function orderMatchesIdentifier(row: SettlementApprovalLedgerRow, identifier: string) {
  const orderId = row.vendorAllocation?.sourceShopifyOrderId ?? '';
  const orderNumber = row.vendorAllocation?.sourceShopifyOrderNumber ?? '';
  return orderId === identifier || orderNumber === identifier || orderNumber === normalizeOrderNumber(identifier);
}

function orderNumberFormatMismatchesIdentifier(row: SettlementApprovalLedgerRow, identifier: string) {
  const orderNumber = row.vendorAllocation?.sourceShopifyOrderNumber ?? '';
  const normalizedStoredNumber = normalizeOrderNumberLoose(orderNumber);
  const normalizedIdentifier = normalizeOrderNumberLoose(identifier);
  return Boolean(
    normalizedStoredNumber &&
      normalizedIdentifier &&
      normalizedStoredNumber === normalizedIdentifier &&
      !orderMatchesIdentifier(row, identifier),
  );
}

function getActiveApprovalLine(row: SettlementApprovalLedgerRow) {
  return row.settlementApprovalLines.find(
    (line) => line.settlementApproval.status !== SettlementApprovalStatus.CANCELLED,
  ) ?? null;
}

function buildMatchedOrderDiagnostic(
  requestedIdentifier: string,
  row: SettlementApprovalLedgerRow,
  finalLineIds: ReadonlySet<string>,
  blockingAlertCategoriesByRowId: ReadonlyMap<string, string>,
  asOfDate?: Date | null,
): SelectedOrderDiagnosticDto {
  const explanation = buildSettlementEligibilityExplanation(row, asOfDate);
  const activeApprovalLine = getActiveApprovalLine(row);
  const candidateIncluded = finalLineIds.has(row.id);
  const blockingAlertCategory = blockingAlertCategoriesByRowId.get(row.id);

  return {
    requestedIdentifier,
    matched: true,
    matchedOrderNumber: row.vendorAllocation?.sourceShopifyOrderNumber ?? null,
    matchedShopifyOrderId: row.vendorAllocation?.sourceShopifyOrderId ?? null,
    financeLedgerEntryId: row.id,
    candidateIncluded,
    excludedReason: candidateIncluded
      ? null
      : blockingAlertCategory && !activeApprovalLine
        ? `Money movement blocked by blocking finance integrity alert: ${blockingAlertCategory}.`
        : explanation.eligibilityReason,
    lockedApprovalId: activeApprovalLine?.settlementApproval.id ?? null,
    lockedApprovalStatus: activeApprovalLine?.settlementApproval.status ?? null,
    currentSettlementStatus: row.settlementStatus,
    derivedSettlementStatus: explanation.derivedSettlementStatus,
  };
}

function buildUnmatchedOrderDiagnostic(
  requestedIdentifier: string,
  rows: SettlementApprovalLedgerRow[],
  crossVendorRows: SettlementApprovalLedgerRow[],
  asOfDate?: Date | null,
): SelectedOrderDiagnosticDto {
  const formatMismatchRow = rows.find((row) => orderNumberFormatMismatchesIdentifier(row, requestedIdentifier));
  if (formatMismatchRow) {
    const explanation = buildSettlementEligibilityExplanation(formatMismatchRow, asOfDate);
    return {
      requestedIdentifier,
      matched: false,
      matchedOrderNumber: formatMismatchRow.vendorAllocation?.sourceShopifyOrderNumber ?? null,
      matchedShopifyOrderId: formatMismatchRow.vendorAllocation?.sourceShopifyOrderId ?? null,
      financeLedgerEntryId: null,
      candidateIncluded: false,
      excludedReason:
        'A finance ledger row matched this order after order-number normalization, but the stored order number format did not match the selected identifier.',
      lockedApprovalId: null,
      lockedApprovalStatus: null,
      currentSettlementStatus: formatMismatchRow.settlementStatus,
      derivedSettlementStatus: explanation.derivedSettlementStatus,
    };
  }

  const crossVendorRow = crossVendorRows.find((row) => orderMatchesIdentifier(row, requestedIdentifier));
  if (crossVendorRow) {
    const explanation = buildSettlementEligibilityExplanation(crossVendorRow, asOfDate);
    return {
      requestedIdentifier,
      matched: false,
      matchedOrderNumber: crossVendorRow.vendorAllocation?.sourceShopifyOrderNumber ?? null,
      matchedShopifyOrderId: crossVendorRow.vendorAllocation?.sourceShopifyOrderId ?? null,
      financeLedgerEntryId: null,
      candidateIncluded: false,
      excludedReason: 'A finance ledger row matched this selected order, but not for the selected vendor.',
      lockedApprovalId: null,
      lockedApprovalStatus: null,
      currentSettlementStatus: crossVendorRow.settlementStatus,
      derivedSettlementStatus: explanation.derivedSettlementStatus,
    };
  }

  return {
    requestedIdentifier,
    matched: false,
    matchedOrderNumber: null,
    matchedShopifyOrderId: null,
    financeLedgerEntryId: null,
    candidateIncluded: false,
    excludedReason: 'No finance ledger row matched this selected order.',
    lockedApprovalId: null,
    lockedApprovalStatus: null,
    currentSettlementStatus: null,
    derivedSettlementStatus: null,
  };
}

function buildSelectedOrderDiagnostics(
  rows: SettlementApprovalLedgerRow[],
  input: SettlementApprovalInput,
  crossVendorRows: SettlementApprovalLedgerRow[] = [],
  finalLineIds: ReadonlySet<string>,
  blockingAlertCategoriesByRowId: ReadonlyMap<string, string>,
  asOfDate?: Date | null,
): SelectedOrderDiagnosticDto[] {
  const requestedOrders = normalizeSelectionValues([
    ...(input.selectedOrderIds ?? []),
    ...(input.selectedShopifyOrderIds ?? []),
  ]);
  if (determineCandidateScope(input) !== 'selected_orders' || requestedOrders.length === 0) {
    return [];
  }

  return requestedOrders.map((requestedIdentifier) => {
    const matchedRows = rows.filter((row) => orderMatchesIdentifier(row, requestedIdentifier));
    const includedRow = matchedRows.find((row) => finalLineIds.has(row.id));
    const eligibleLockedRow = matchedRows.find((row) => rowIsEligible(row, undefined, asOfDate) && rowHasActiveApproval(row));
    const alertBlockedRow = matchedRows.find((row) => blockingAlertCategoriesByRowId.has(row.id));
    const firstMatchedRow = includedRow ?? eligibleLockedRow ?? alertBlockedRow ?? matchedRows[0];

    if (firstMatchedRow) {
      return buildMatchedOrderDiagnostic(
        requestedIdentifier,
        firstMatchedRow,
        finalLineIds,
        blockingAlertCategoriesByRowId,
        asOfDate,
      );
    }

    return buildUnmatchedOrderDiagnostic(requestedIdentifier, rows, crossVendorRows, asOfDate);
  });
}

function determineCandidateScope(input: SettlementApprovalInput): CandidateScope {
  const selectedOrders = normalizeSelectionValues([
    ...(input.selectedOrderIds ?? []),
    ...(input.selectedShopifyOrderIds ?? []),
  ]);
  const selectedAllocations = normalizeSelectionValues(input.selectedAllocationIds);
  const requestedScope = input.candidateScope ?? null;

  if (selectedOrders.length && selectedAllocations.length) {
    throw new Error('Use selected orders or selected allocations, not both.');
  }
  if (requestedScope === 'selected_orders') {
    return 'selected_orders';
  }
  if (requestedScope === 'selected_allocations') {
    return 'selected_allocations';
  }
  if (requestedScope === 'date_range') {
    if (!input.periodStart && !input.periodEnd) {
      throw new Error('At least one period date is required for date range settlement candidate mode.');
    }
    return 'date_range';
  }
  if (selectedOrders.length) {
    return 'selected_orders';
  }
  if (selectedAllocations.length) {
    return 'selected_allocations';
  }
  if (input.periodStart || input.periodEnd) {
    return 'date_range';
  }
  return 'vendor_wide';
}

function filterRowsByCandidateSelection(rows: SettlementApprovalLedgerRow[], input: SettlementApprovalInput) {
  const requestedOrderIds = normalizeSelectionValues(input.selectedOrderIds);
  const requestedShopifyOrderIds = normalizeSelectionValues(input.selectedShopifyOrderIds);
  const requestedOrders = normalizeSelectionValues([...requestedOrderIds, ...requestedShopifyOrderIds]);
  const requestedAllocations = normalizeSelectionValues(input.selectedAllocationIds);
  const candidateScope = determineCandidateScope(input);

  let selectedRows = rows;
  if (candidateScope === 'selected_orders') {
    selectedRows = rows.filter((row) => requestedOrders.some((identifier) => orderMatchesIdentifier(row, identifier)));
  }
  if (candidateScope === 'selected_allocations') {
    selectedRows = rows.filter((row) => requestedAllocations.includes(row.vendorAllocation?.id ?? ''));
  }

  const matchedOrders = requestedOrders.filter((identifier) =>
    selectedRows.some((row) => orderMatchesIdentifier(row, identifier)),
  );
  const matchedAllocations = requestedAllocations.filter((identifier) =>
    selectedRows.some((row) => row.vendorAllocation?.id === identifier),
  );

  return {
    rows: selectedRows,
    candidateScope,
    candidateSelectionSummary: {
      requestedOrders,
      matchedOrders,
      unmatchedOrders: requestedOrders.filter((identifier) => !matchedOrders.includes(identifier)),
      requestedAllocations,
      matchedAllocations,
      unmatchedAllocations: requestedAllocations.filter((identifier) => !matchedAllocations.includes(identifier)),
      candidateRowCount: selectedRows.length,
    },
  };
}

/** Shared candidate query only; caller owns the snapshot. No locks, writes or provider calls. */
async function readApprovalCandidateRows(input: SettlementApprovalInput, tx: SettlementApprovalTransaction, directOnly = false) {
  return await tx.financeLedgerEntry.findMany({
    where: {
      vendorId: input.vendorId,
      ...activeFinanceLedgerWhere,
      entryType: {
        in: directOnly ? ['refund'] : ['sale', 'refund'],
      },
      ...buildPeriodWhere(input),
    },
    select: {
      id: true,
      voidedAt: true,
      supersededByLedgerId: true,
      vendorId: true,
      entryType: true,
      amount: true,
      payoutStatus: true,
      description: true,
      commissionPercentSnapshot: true,
      commissionVatPercentSnapshot: true,
      deductShippingEnabledSnapshot: true,
      shippingModeSnapshot: true,
      fixedShippingFeeSnapshot: true,
      shippingCostSnapshot: true,
      shippingVatAmountSnapshot: true,
      shippingCostSourceSnapshot: true,
      shippingCostProviderSnapshot: true,
      financialProfileIdSnapshot: true,
      settlementDelayDaysSnapshot: true,
      settlementStatus: true,
      settlementEligibleAt: true,
      accruedAt: true,
      payableAt: true,
      settledAt: true,
      settlementHoldReason: true,
      createdAt: true,
      refundAdjustments: {select: {id:true}},
      vendorBalanceEvents: {where:{type:'VENDOR_DEBT_CREATED'},select:{id:true}},
      directRefundApplications: {select:{status:true, vendorId:true, currency:true, originalAmountMinor:true,
        amountMinor:true, establishedAt:true, sourceSnapshotJson:true}},
      payoutBatchLines: {select:{settlementApprovalLineId:true,amountSnapshot:true,
        payoutBatch:{select:{status:true,vendorId:true,currency:true}}}},
      refundEvidenceSnapshot: {
        select: {
          id:true, capturedAt:true, currency:true, monetaryClassification:true, refundTotalAmount:true,
          evidenceHash:true, hashAlgorithm:true, normalizedEvidenceJson:true,
          refundFinanceLedgerEntryId: true,
          refundRecordId: true,
          sourceShopifyRefundId: true,
          vendorAllocationId: true,
          historicalEconomicVendorId: true,
          historicalSaleFinanceLedgerEntryId: true,
        },
      },
      vendorAllocation: {
        select: {
          id: true,
          allocationStatus: true,
          cancelRefundReviewStatus: true,
          customerCancellationRequestItems: {
            select: customerCancellationFinanceHoldSelect,
          },
          fulfillmentStatus: true,
          shippingStatus: true,
          outboundMethodSnapshot: true,
          outboundIntegrationProviderSnapshot: true,
          deliveredObservation: true,
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
          order: {
            select: {
              cancelledAt: true,
            },
          },
          fulfillment: {
            select: {
              fulfilledAt: true,
              shipmentUpdatedAt: true,
            },
          },
          refundRecords: {
            select: {
              id: true,
              sourceShopifyRefundId: true,
              amount: true,
            },
          },
          returnRecords: {
            select: {
              id: true,
              status: true,
              returnLifecycleStatus: true,
              sourceShopifyRefundId: true,
            },
          },
          financeEntries: {
            where: {
              ...activeFinanceLedgerWhere,
              entryType: 'sale',
            },
            select: {
              id: true,
              vendorId: true,
              entryType: true,
              payoutStatus: true,
              settlementStatus: true,
              commissionPercentSnapshot: true,
              commissionVatPercentSnapshot: true,
              payoutBatchLines: {
                where: {
                  payoutBatch: {
                    status: {
                      in: [...ACTIVE_PAYOUT_BATCH_STATUSES],
                    },
                  },
                },
                select: {
                  payoutBatch: {
                    select: {
                      status: true,
                    },
                  },
                },
              },
              settlementApprovalLines: {
                where: {
                  settlementApproval: {
                    status: {
                      in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
                    },
                  },
                },
                select: {
                  settlementApproval: {
                    select: {
                      id: true,
                      status: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      settlementApprovalLines: {
        where: {
          settlementApproval: {
            status: {
              in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
            },
          },
        },
        select: {
          id: true, settlementApprovalId:true, lineType:true, amountMinor:true, commissionMinor:true,
          commissionVatMinor:true, payableImpactMinor:true,
          settlementApproval: {
            select: {
              id: true, vendorId:true, currency:true, approvedAt:true, netPayableMinor:true, monetaryCalculation:{select:{status:true}},
              status: true,
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: 'asc',
    },
  });

}

/** A direct REFUND owns one frozen reversal. Its historical approval is provenance,
 * while an active historical payout owns the whole line. Only target applications
 * may split the remaining authority. The caller owns the snapshot/Vendor fence. */
export async function readDirectRefundAuthority(
  tx: SettlementApprovalTransaction, vendorId: string, currentDraftId?: string,
  paymentApplicationKeys?: ReadonlySet<string>,
) {
  const rows = await readApprovalCandidateRows({vendorId}, tx, true);
  const sources: Array<{
    id: string; original: number; available: number; at: Date;
    historicalApplied: number; historicalReserved: number; hasTargetOwnership: boolean;
    snapshot: Prisma.InputJsonObject; eligible: boolean; provableSince: Date | null;
  }> = [];
  for (const row of rows) {
    const evidence = row.refundEvidenceSnapshot;
    const exact = getExactRefundEvidence(row);
    const members = row.settlementApprovalLines;
    const historical = members.find(line => line.settlementApproval.status === 'APPROVED');
    const owned = row.directRefundApplications.filter(a => a.status !== 'RELEASED');
    const requiresVerification = !paymentApplicationKeys ||
      paymentApplicationKeys.has(JSON.stringify(['DIRECT_REFUND',row.id]));
    // Already closed ledger rows with no pending Settlement authority are not
    // newly available obligations. A signed refund netted against its own SALE
    // inside a nonnegative historical approval belongs to that whole frozen membership.
    if (!owned.length && !historical && (row.payoutStatus === 'PAID' || row.settlementStatus === 'SETTLED')) continue;
    if (historical && historical.settlementApproval.netPayableMinor >= 0) {
      if (owned.length && requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_LINE_CONFLICT');
      continue;
    }
    if (row.refundAdjustments.length || row.vendorBalanceEvents.length) {
      if (owned.length && requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_COMPETING_SOURCE');
      continue;
    }
    if (!evidence || !exact || !row.vendorAllocation || !evidence.capturedAt ||
        evidence.currency !== 'TRY' || evidence.monetaryClassification !== 'MONETARY_REFUND' ||
        !verifyNormalizedRefundEvidenceHash(evidence) || !evidence.refundTotalAmount.greaterThanOrEqualTo(row.amount) ||
        !exact.record.amount || String(exact.record.amount) !== String(row.amount) ||
        row.supersededByLedgerId || members.length > 1 ||
        members.some(line => line.lineType !== 'REFUND' || line.settlementApproval.vendorId !== vendorId ||
          line.settlementApproval.currency !== 'TRY')) {
      if ((owned.length || historical) && requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_EVIDENCE_INVALID');
      continue;
    }
    // A legacy target's ordinary signed line is already in its base.
    if (historical?.settlementApproval.monetaryCalculation || members.some(line => line.settlementApproval.status === 'DRAFT')) {
      if (owned.length && requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_LINE_CONFLICT');
      continue;
    }
    const rates = resolveRefundCommissionSnapshot(row);
    if (rates.commissionPercentSnapshot == null || rates.commissionVatPercentSnapshot == null) {
      if (requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_EVIDENCE_INVALID');
      continue;
    }
    const frozen = buildLine(row);
    if (historical && (lineAmountsChanged(historical, frozen) || !historical.settlementApproval.approvedAt)) {
      if (requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_AMOUNT_CONFLICT');
      continue;
    }
    const original = -(historical?.payableImpactMinor ?? frozen.payableImpactMinor);
    if (!Number.isSafeInteger(original) || original <= 0) continue;
    const payouts = row.payoutBatchLines.filter(p => p.payoutBatch.status !== 'CANCELLED');
    if (payouts.length > 1 || payouts.some(p => p.payoutBatch.vendorId !== vendorId ||
        p.payoutBatch.currency !== 'TRY' || !historical ||
        (p.settlementApprovalLineId && p.settlementApprovalLineId !== historical.id) ||
        !p.amountSnapshot.equals(-original / 100))) {
      if (requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_PAYOUT_CONFLICT');
      continue;
    }
    const paid = payouts.some(p => ['PAID','PAID_PLACEHOLDER','CASHLESS_COMPLETED'].includes(p.payoutBatch.status));
    if ((row.payoutStatus === 'PAID') !== paid || (owned.length && payouts.length)) {
      if (requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_OWNERSHIP_CONFLICT');
      continue;
    }
    const historicalApplied = paid ? original : 0;
    const historicalReserved = !paid && payouts.length ? original : 0;
    const snapshot = {
      ledgerId: row.id, evidenceId: evidence.id, evidenceHash: evidence.evidenceHash,
      refundRecordId: evidence.refundRecordId, saleLedgerId: evidence.historicalSaleFinanceLedgerEntryId,
      allocationId: evidence.vendorAllocationId, historicalSettlementId: historical?.settlementApprovalId ?? null,
      historicalLineId: historical?.id ?? null, grossMinor: frozen.amountMinor,
      commissionMinor: frozen.commissionMinor, commissionVatMinor: frozen.commissionVatMinor,
      payableImpactMinor: -original,
    };
    if (owned.some(a => a.vendorId !== vendorId || a.currency !== 'TRY' || a.originalAmountMinor !== original ||
        a.establishedAt.getTime() !== evidence.capturedAt.getTime() ||
        Object.entries(snapshot).some(([key,value]) => readSnapshotRecord(a.sourceSnapshotJson)?.[key] !== value)) ||
        owned.reduce((sum,a) => sum + a.amountMinor, 0) > original) {
      if (requiresVerification) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_OWNERSHIP_CONFLICT');
      continue;
    }
    const eligible = !paid && !historicalReserved && !isFullOrderCancelled(row.vendorAllocation.order) &&
      !hasActiveVendorBlockedFinanceHold(row.vendorAllocation) &&
      !hasActiveCustomerCancellationFinanceHold(row.vendorAllocation) &&
      !hasBlockingCancelRefundReviewStatus(row.vendorAllocation) &&
      !hasApprovedOpenReturnHold(row) && row.payoutStatus !== 'HOLD' &&
      !['HELD','DISPUTED','SETTLED'].includes(row.settlementStatus) &&
      (Boolean(historical) || owned.length > 0 || rowIsEligible(row, currentDraftId)) &&
      !(await getBlockingIntegrityAlertsForRow(tx,row)).length;
    sources.push({
      id: row.id, original, at: evidence.capturedAt, snapshot, historicalApplied, historicalReserved, hasTargetOwnership: owned.length > 0,
      available: original - historicalApplied - historicalReserved, eligible,
      // Only a verified, already-approved historical member with no prior competing
      // history is sufficient for the retrospective omission check.
      provableSince: historical && !row.payoutBatchLines.length && !row.directRefundApplications.length
        ? historical.settlementApproval.approvedAt : null,
    });
  }
  return sources;
}

/** Read-only estimate composition. Missing frozen authority is explicitly unknown;
 * neither current profile defaults nor bank readiness establish a financial fact.
 * Selection and money reuse the canonical validators/calculator above.
 */
export async function readSettlementPipelineInTransaction(tx: Prisma.TransactionClient, vendorId: string, asOfDate: Date) {
  const rows = await readApprovalCandidateRows({vendorId, asOfDate}, tx);
  const result: Array<{ledgerId:string;vendorId:string;currency:'TRY';position:'PENDING_MATURITY'|'ELIGIBLE_UNAPPROVED'|'UNKNOWN';netMinor:number|null;reason:string|null}> = [];
  for (const row of rows) {
    if (rowHasActiveApproval(row) || normalizeStatus(row.payoutStatus)==='paid' || row.directRefundApplications.some(a=>a.status!=='RELEASED')) continue;
    if (row.supersededByLedgerId) {
      result.push({ledgerId:row.id,vendorId,currency:'TRY',position:'UNKNOWN',netMinor:null,reason:'CONTRADICTORY_SUPERSESSION'}); continue;
    }
    if (row.commissionPercentSnapshot==null || row.commissionVatPercentSnapshot==null ||
        (normalizeType(row.entryType)==='sale' && (row.settlementDelayDaysSnapshot==null || row.deductShippingEnabledSnapshot==null ||
          (row.deductShippingEnabledSnapshot && (row.shippingModeSnapshot==null ||
            (row.shippingModeSnapshot==='FIXED' && row.fixedShippingFeeSnapshot==null) ||
            (row.shippingModeSnapshot==='EXTERNAL_PROVIDER' && (row.shippingCostSnapshot==null || row.shippingVatAmountSnapshot==null))))))) {
      result.push({ledgerId:row.id,vendorId,currency:'TRY',position:'UNKNOWN',netMinor:null,reason:'FROZEN_AUTHORITY_MISSING'}); continue;
    }
    const delay=evaluateSaleSettlementDelay(row,asOfDate);
    const pending=normalizeType(row.entryType)==='sale' && delay.blockerReason===SETTLEMENT_DELAY_PENDING_REASON;
    const eligibilityTime=pending ? delay.eligibleAt : asOfDate;
    if (!rowIsEligible(row,undefined,eligibilityTime)) {
      if(delay.blockerReason===MISSING_DELIVERY_DATE_REASON)
        result.push({ledgerId:row.id,vendorId,currency:'TRY',position:'UNKNOWN',netMinor:null,reason:'DELIVERY_AUTHORITY_MISSING'});
      continue;
    }
    if((await getBlockingIntegrityAlertsForRow(tx,row)).length) continue;
    const line=buildLine(row,eligibilityTime);
    result.push({ledgerId:row.id,vendorId,currency:'TRY',position:pending?'PENDING_MATURITY':'ELIGIBLE_UNAPPROVED',netMinor:line.payableImpactMinor,reason:null});
  }
  return result;
}

async function buildApprovalPreview(
  input: SettlementApprovalInput,
  tx: SettlementApprovalTransaction = prisma,
  targetCutoff?: Date,
): Promise<SettlementApprovalPreviewDto> {
  if (!input.vendorId) {
    throw new Error('vendorId is required.');
  }

  const rows = await readApprovalCandidateRows(input, tx);
  const requestedOrders = normalizeSelectionValues([
    ...(input.selectedOrderIds ?? []),
    ...(input.selectedShopifyOrderIds ?? []),
  ]);
  const selectedOrderNumbers = Array.from(new Set([
    ...requestedOrders,
    ...requestedOrders.map(normalizeOrderNumber),
  ]));
  const crossVendorRows = determineCandidateScope(input) === 'selected_orders' && requestedOrders.length
    ? await tx.financeLedgerEntry.findMany({
      where: {
        vendorId: {
          not: input.vendorId,
        },
        entryType: {
          in: ['sale', 'refund'],
        },
        ...activeFinanceLedgerWhere,
        vendorAllocation: {
          OR: [
            {
              sourceShopifyOrderId: {
                in: requestedOrders,
              },
            },
            {
              sourceShopifyOrderNumber: {
                in: selectedOrderNumbers,
              },
            },
          ],
        },
      },
      select: {
        id: true,
        vendorId: true,
        entryType: true,
        amount: true,
        payoutStatus: true,
        description: true,
        commissionPercentSnapshot: true,
        commissionVatPercentSnapshot: true,
        deductShippingEnabledSnapshot: true,
        shippingModeSnapshot: true,
        fixedShippingFeeSnapshot: true,
        shippingCostSnapshot: true,
        shippingVatAmountSnapshot: true,
        shippingCostSourceSnapshot: true,
        shippingCostProviderSnapshot: true,
        financialProfileIdSnapshot: true,
        settlementDelayDaysSnapshot: true,
        settlementStatus: true,
        settlementEligibleAt: true,
        accruedAt: true,
        payableAt: true,
        settledAt: true,
        settlementHoldReason: true,
        createdAt: true,
        refundEvidenceSnapshot: {
          select: {
            refundFinanceLedgerEntryId: true,
            refundRecordId: true,
            sourceShopifyRefundId: true,
            vendorAllocationId: true,
            historicalEconomicVendorId: true,
            historicalSaleFinanceLedgerEntryId: true,
          },
        },
        vendorAllocation: {
          select: {
            id: true,
            allocationStatus: true,
            cancelRefundReviewStatus: true,
            customerCancellationRequestItems: {
              select: customerCancellationFinanceHoldSelect,
            },
            fulfillmentStatus: true,
            shippingStatus: true,
            outboundMethodSnapshot: true,
            outboundIntegrationProviderSnapshot: true,
            deliveredObservation: true,
            sourceShopifyOrderId: true,
            sourceShopifyOrderNumber: true,
            order: {
              select: {
                cancelledAt: true,
              },
            },
            fulfillment: {
              select: {
                fulfilledAt: true,
                shipmentUpdatedAt: true,
              },
            },
            refundRecords: {
              select: {
                id: true,
                sourceShopifyRefundId: true,
                amount: true,
              },
            },
            returnRecords: {
              select: {
                id: true,
                status: true,
                returnLifecycleStatus: true,
                sourceShopifyRefundId: true,
              },
            },
            financeEntries: {
              where: {
                ...activeFinanceLedgerWhere,
                entryType: 'sale',
              },
              select: {
                id: true,
                vendorId: true,
                entryType: true,
                payoutStatus: true,
                settlementStatus: true,
                commissionPercentSnapshot: true,
                commissionVatPercentSnapshot: true,
                payoutBatchLines: {
                  where: {
                    payoutBatch: {
                      status: {
                        in: [...ACTIVE_PAYOUT_BATCH_STATUSES],
                      },
                    },
                  },
                  select: {
                    payoutBatch: {
                      select: {
                        status: true,
                      },
                    },
                  },
                },
                settlementApprovalLines: {
                  where: {
                    settlementApproval: {
                      status: {
                        in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
                      },
                    },
                  },
                  select: {
                    settlementApproval: {
                      select: {
                        id: true,
                        status: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        settlementApprovalLines: {
          where: {
            settlementApproval: {
              status: {
                in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
              },
            },
          },
          select: {
            id: true,
            settlementApproval: {
              select: {
                id: true,
                status: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    })
    : [];

  const candidateSelection = filterRowsByCandidateSelection(rows as SettlementApprovalLedgerRow[], input);
  const eligibleRows = candidateSelection.rows.filter((row) => rowIsEligible(row, undefined, input.asOfDate));
  const integritySafeRows: SettlementApprovalLedgerRow[] = [];
  const blockingAlertCategoriesByRowId = new Map<string, string>();
  for (const row of eligibleRows) {
    const blockingAlerts = await getBlockingIntegrityAlertsForRow(tx, row);
    if (blockingAlerts.length === 0) {
      integritySafeRows.push(row);
    } else {
      blockingAlertCategoriesByRowId.set(row.id, blockingAlerts[0].category);
    }
  }
  const unapprovedRows = integritySafeRows.filter((row) => !rowHasActiveApproval(row));
  // Preserve ordinary signed membership for an exact, fully covered SALE
  // and its own refunds. Only independent obligations enter the FIFO plan.
  const ordinaryRefunds = new Set<string>();
  if (targetCutoff && unapprovedRows.some(row => normalizeType(row.entryType) === 'refund')) {
    const direct = await readDirectRefundAuthority(tx, input.vendorId);
    const refundsBySale = new Map<string, typeof direct>();
    for (const row of unapprovedRows) {
      if (normalizeType(row.entryType) !== 'refund') continue;
      const source = direct.find(item => item.id === row.id);
      if (!source) throw new Error('SETTLEMENT_MONETARY_DIRECT_REFUND_EVIDENCE_INVALID');
      const saleId = row.refundEvidenceSnapshot!.historicalSaleFinanceLedgerEntryId;
      if (source.at > targetCutoff || source.hasTargetOwnership) continue;
      const group = refundsBySale.get(saleId) ?? [];
      group.push(source);
      refundsBySale.set(saleId, group);
    }
    for (const sale of unapprovedRows) {
      const group = refundsBySale.get(sale.id);
      if (group && buildLine(sale, input.asOfDate).payableImpactMinor >= group.reduce((sum, refund) => sum + refund.original, 0)) {
        for (const refund of group) ordinaryRefunds.add(refund.id);
      }
    }
  }
  const lines = unapprovedRows
    .filter(row => !targetCutoff || normalizeType(row.entryType) !== 'refund' || ordinaryRefunds.has(row.id))
    .map(row => buildLine(row, input.asOfDate));
  const finalLineIds = new Set(lines.map((line) => line.financeLedgerEntryId));
  // Explicit order/allocation/date scopes must not silently pull in an unrelated credit.
  const correctionCredits = (candidateSelection.candidateScope === 'vendor_wide' ||
    (!!targetCutoff && candidateSelection.candidateScope === 'date_range'))
    ? (await getAvailableFinancialCorrectionCredits(tx, input.vendorId)).filter(c => !targetCutoff || c.authority.appliedAt <= targetCutoff)
    : [];
  if(targetCutoff && ['selected_orders','selected_allocations'].includes(candidateSelection.candidateScope) &&
      (await getAvailableFinancialCorrectionDeductions(tx,input.vendorId)).length) {
    throw new Error('A pending Financial Correction deduction requires a vendor-wide settlement draft.');
  }
  const correctionDeductions = targetCutoff ? [] : await getAvailableFinancialCorrectionDeductions(tx, input.vendorId);
  if (candidateSelection.candidateScope !== 'vendor_wide' && correctionDeductions.length > 0) {
    throw new Error('A pending Financial Correction deduction requires a vendor-wide settlement draft.');
  }
  const correctionCreditMinor = correctionCredits.reduce((sum, credit) => sum + credit.amountMinor, 0);
  const correctionDeductionMinor = correctionDeductions.reduce((sum, deduction) => sum + deduction.amountMinor, 0);
  const lineTotals = summarizeLines(lines);
  if (correctionDeductionMinor > 0 && lineTotals.netPayableMinor + correctionCreditMinor < correctionDeductionMinor) {
    throw new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
  }
  const totals = {
    ...lineTotals,
    correctionCreditMinor,
    correctionDeductionMinor,
    netPayableMinor: lineTotals.netPayableMinor + correctionCreditMinor - correctionDeductionMinor,
  };
  const candidateQualitySummary = buildCandidateQualitySummary(unapprovedRows, input);
  const vendorBalance = await getVendorBalanceSummary(tx, input.vendorId, totals.currency);
  const debtPreview = calculateVendorDebtOffset({
    grossPayableMinor: Math.max(totals.netPayableMinor, 0),
    outstandingDebtMinor: vendorBalance.outstandingDebtMinor,
  });
  const pendingRefundAdjustments = await previewPendingRefundAdjustmentApplication({
    vendorId: input.vendorId,
    currencyCode: totals.currency,
    currentCandidateNetPayableMinor: totals.netPayableMinor,
    db: tx,
  });

  return {
    ok: true,
    writesPerformed: false,
    vendorId: input.vendorId,
    periodStart: toIso(input.periodStart),
    periodEnd: toIso(input.periodEnd),
    candidateScope: candidateSelection.candidateScope,
    candidateSelectionSummary: candidateSelection.candidateSelectionSummary,
    selectedOrderDiagnostics: buildSelectedOrderDiagnostics(
      rows as SettlementApprovalLedgerRow[],
      input,
      crossVendorRows as SettlementApprovalLedgerRow[],
      finalLineIds,
      blockingAlertCategoriesByRowId,
      input.asOfDate,
    ),
    summary: {
      ...totals,
      eligibleRowCount: lines.length,
      excludedActiveApprovalRowCount: integritySafeRows.length - unapprovedRows.length,
      ...candidateQualitySummary,
      outstandingVendorDebtMinor: vendorBalance.outstandingDebtMinor,
      debtOffsetPreviewMinor: debtPreview.debtOffsetMinor,
      netPayableAfterDebtOffsetMinor:
        totals.netPayableMinor > 0 ? debtPreview.netPayableMinor : totals.netPayableMinor,
      remainingVendorDebtMinor: debtPreview.remainingDebtMinor,
      pendingRefundAdjustmentCount: pendingRefundAdjustments.pendingAdjustmentCount,
      pendingRefundAdjustmentTotalMinor: pendingRefundAdjustments.pendingAdjustmentTotalMinor,
      netAfterPendingRefundAdjustmentsMinor:
        pendingRefundAdjustments.netAfterPendingRefundAdjustmentsMinor ?? totals.netPayableMinor,
    },
    pendingRefundAdjustments,
    lines,
    correctionCredits: correctionCredits.map((credit) => ({
      id: credit.id, authorityId: credit.authorityId, amountMinor: credit.amountMinor, currency: 'TRY' as const,
    })),
    correctionDeductions: correctionDeductions.map((deduction) => ({
      id: deduction.id, authorityId: deduction.authorityId, amountMinor: deduction.amountMinor, currency: 'TRY' as const,
    })),
  };
}

function mapApproval(
  approval: SettlementApproval & { lines: SettlementApprovalLine[]; correctionCreditLines?: Array<{ id: string; creditId: string; amountMinor: number; status: string }>;
    correctionDeductionLines?: Array<{ id: string; deductionId: string; amountMinor: number; status: string }> },
  writesPerformed: boolean,
): SettlementApprovalDto {
  return {
    ok: true,
    writesPerformed,
    id: approval.id,
    createdAt: approval.createdAt.toISOString(),
    vendorId: approval.vendorId,
    status: approval.status.toLowerCase() as SettlementApprovalDto['status'],
    periodStart: toIso(approval.periodStart),
    periodEnd: toIso(approval.periodEnd),
    scheduledRunDate: toIso(approval.scheduledRunDate),
    scheduledPeriodEnd: toIso(approval.scheduledPeriodEnd),
    scheduledCycleKey: approval.scheduledCycleKey,
    currency: approval.currency,
    grossSalesMinor: approval.grossSalesMinor,
    refundTotalMinor: approval.refundTotalMinor,
    commissionMinor: approval.commissionMinor,
    commissionVatMinor: approval.commissionVatMinor,
    netPayableMinor: approval.netPayableMinor,
    correctionCreditMinor: approval.correctionCreditMinor,
    correctionDeductionMinor: approval.correctionDeductionMinor,
    approvedBy: approval.approvedBy,
    approvedAt: toIso(approval.approvedAt),
    cancelledBy: approval.cancelledBy,
    cancelledAt: toIso(approval.cancelledAt),
    notes: approval.notes,
    sourceSnapshotJson: approval.sourceSnapshotJson,
    lines: approval.lines.map((line) => ({
      id: line.id,
      financeLedgerEntryId: line.financeLedgerEntryId,
      settlementRefundAdjustmentId: line.settlementRefundAdjustmentId,
      settlementRefundAdjustmentApplicationId:
        (line as SettlementApprovalLine & { settlementRefundAdjustmentApplicationId?: string | null })
          .settlementRefundAdjustmentApplicationId ?? null,
      lineType: line.lineType,
      amountMinor: line.amountMinor,
      commissionMinor: line.commissionMinor,
      commissionVatMinor: line.commissionVatMinor,
      payableImpactMinor: line.payableImpactMinor,
      sourceSnapshotJson: line.sourceSnapshotJson as Prisma.InputJsonValue,
      ...readLineExplanation(line.sourceSnapshotJson),
    })),
    correctionCreditLines: (approval.correctionCreditLines ?? []).map((line) => ({
      id: line.id, creditId: line.creditId, amountMinor: line.amountMinor, status: line.status,
    })),
    correctionDeductionLines: (approval.correctionDeductionLines ?? []).map((line) => ({
      id: line.id, deductionId: line.deductionId, amountMinor: line.amountMinor, status: line.status,
    })),
  };
}

function mapApprovalSummary(approval: SettlementApproval & { _count: { lines: number; correctionCreditLines?: number; correctionDeductionLines?: number } }): SettlementApprovalSummaryDto {
  return {
    id: approval.id,
    createdAt: approval.createdAt.toISOString(),
    vendorId: approval.vendorId,
    status: approval.status.toLowerCase() as SettlementApprovalDto['status'],
    currency: approval.currency,
    grossSalesMinor: approval.grossSalesMinor,
    netPayableMinor: approval.netPayableMinor,
    approvedAt: toIso(approval.approvedAt),
    scheduledRunDate: toIso(approval.scheduledRunDate),
    scheduledPeriodEnd: toIso(approval.scheduledPeriodEnd),
    scheduledCycleKey: approval.scheduledCycleKey,
    lineCount: approval._count.lines + (approval._count.correctionCreditLines ?? 0) + (approval._count.correctionDeductionLines ?? 0),
  };
}

function readSnapshotRecord(value: unknown): Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readSnapshotString(value: unknown) {
  return typeof value === 'string' ? value : null;
}

function readSnapshotBoolean(value: unknown) {
  return typeof value === 'boolean' ? value : false;
}

function readSnapshotNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readLineExplanation(sourceSnapshotJson: unknown) {
  const snapshot = readSnapshotRecord(sourceSnapshotJson);
  return {
    storedSettlementStatus:
      readSnapshotString(snapshot.storedSettlementStatus) ?? readSnapshotString(snapshot.settlementStatus),
    derivedSettlementStatus:
      readSnapshotString(snapshot.derivedSettlementStatus) ??
      readSnapshotString(snapshot.resolvedSettlementStatus) ??
      'unknown',
    payoutStatus: readSnapshotString(snapshot.payoutStatus),
    eligibilityDecision:
      snapshot.eligibilityDecision === 'excluded' ? ('excluded' as const) : ('included' as const),
    eligibilityReason: readSnapshotString(snapshot.eligibilityReason) ?? 'Eligibility explanation unavailable.',
    refundDetected: readSnapshotBoolean(snapshot.refundDetected),
    refundCount: readSnapshotNumber(snapshot.refundCount),
    fulfillmentEvidencePresent: readSnapshotBoolean(snapshot.fulfillmentEvidencePresent),
    shippingEvidencePresent: readSnapshotBoolean(snapshot.shippingEvidencePresent),
  };
}

export async function previewMonetaryDraft(
  vendorId: string,
  periodStart?: Date | null,
  periodEnd?: Date | null,
  selection?: Pick<SettlementApprovalInput, 'candidateScope' | 'selectedOrderIds' | 'selectedShopifyOrderIds' | 'selectedAllocationIds' | 'asOfDate'>,
  db?: SettlementApprovalTransaction,
) {
  const now = new Date();
  const cutoff = periodEnd ?? now;
  const read = async (tx: SettlementApprovalTransaction) => {
    const preview = await buildApprovalPreview({vendorId, periodStart, periodEnd, ...selection,
      asOfDate: selection?.asOfDate ?? now}, tx, cutoff);
    const included = new Set(preview.lines.map(line => line.financeLedgerEntryId));
    const sources = (await readAvailableMonetarySources(tx, vendorId, cutoff))
      .filter(source => source.type !== 'DIRECT_REFUND' || !included.has(source.id));
    const {plans,remaining} = planMonetaryApplications(sources, preview.summary.netPayableMinor);
    return {...preview, monetaryEstimate: {
      outstandingDirectRefundMinor: sources.filter(s => s.type === 'DIRECT_REFUND').reduce((n,s) => n+s.available,0),
      cutoff: cutoff.toISOString(), baseNetMinor: preview.summary.netPayableMinor, netPayableMinor: remaining,
      applications: plans.map(({s,amount})=>({type:s.type,id:s.id,amountMinor:amount})),
    }};
  };
  if (db) return read(db);
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return read(tx);
  }, {isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead});
}

export async function previewApproval(
  vendorId: string,
  periodStart?: Date | null,
  periodEnd?: Date | null,
  selection?: Pick<SettlementApprovalInput, 'candidateScope' | 'selectedOrderIds' | 'selectedShopifyOrderIds' | 'selectedAllocationIds' | 'asOfDate'>,
  db?: SettlementApprovalTransaction,
): Promise<SettlementApprovalPreviewDto> {
  return buildApprovalPreview({ vendorId, periodStart, periodEnd, ...selection }, db);
}

export async function createDraftApproval(
  input: SettlementApprovalInput,
): Promise<SettlementApprovalDto> {
  return createDraftApprovalWithOrigin(input, null);
}

/** Only the authenticated Admin creation route calls this entry point. */
export async function createAdminManualDraftApproval(
  input: SettlementApprovalInput,
): Promise<SettlementApprovalDto> {
  return createTrustedMonetaryDraft(input, SettlementDraftCreationOrigin.ADMIN_MANUAL);
}

/** Internal scheduled-service entry points. Neither accepts an origin string from a caller. */
export async function createAutonomousScheduledDraftApproval(input: SettlementApprovalInput): Promise<SettlementApprovalDto> {
  return createTrustedMonetaryDraft(input, SettlementDraftCreationOrigin.AUTONOMOUS_SCHEDULER);
}

export async function createAdminScheduledDraftApproval(input: SettlementApprovalInput): Promise<SettlementApprovalDto> {
  return createTrustedMonetaryDraft(input, SettlementDraftCreationOrigin.ADMIN_SCHEDULED);
}

async function createDraftApprovalWithOrigin(
  input: SettlementApprovalInput,
  origin: SettlementDraftCreationOrigin | null,
): Promise<SettlementApprovalDto> {
  assertScheduledDraftMetadata(input);
  return prisma.$transaction((tx) => createDraftApprovalInTransaction(input, tx, undefined, origin), {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  });
}

export async function createSettlementMonetaryDraft(input: SettlementApprovalInput) {
  return createTrustedMonetaryDraft(input, input.scheduledPeriodEnd
    ? SettlementDraftCreationOrigin.ADMIN_SCHEDULED : SettlementDraftCreationOrigin.ADMIN_MANUAL);
}

async function createTrustedMonetaryDraft(input: SettlementApprovalInput, creationOrigin: SettlementDraftCreationOrigin) {
  assertScheduledDraftMetadata(input);
  return prisma.$transaction(async tx => {
    await coordinateFinancialVendor(tx,input.vendorId);
    const selectionTimestamp = new Date();
    const cutoff = input.periodEnd ?? selectionTimestamp;
    if(!Number.isFinite(cutoff.getTime())) throw new Error('SETTLEMENT_MONETARY_CUTOFF_INVALID');
    const origin = input.scheduledPeriodEnd ? 'SCHEDULED' : input.periodEnd ? 'MANUAL_EXPLICIT' : 'MANUAL_CAPTURED';
    if(input.scheduledPeriodEnd && input.scheduledPeriodEnd.getTime()!==cutoff.getTime()) throw new Error('SETTLEMENT_MONETARY_SCHEDULED_CUTOFF_INVALID');
    // Manual maturity retains the existing current/asOf evaluation; only source
    // eligibility uses the financial cutoff. Scheduled asOf remains its UTC cutoff.
    const evaluationAt=input.scheduledPeriodEnd?cutoff:input.asOfDate??selectionTimestamp;
    const draft = await createDraftApprovalInTransaction({...input,asOfDate:evaluationAt},tx,undefined,
      creationOrigin, cutoff);
    await reserveSettlementMonetaryApplications(tx,{id:draft.id,vendorId:input.vendorId,cutoff,cutoffOrigin:origin,baseNetMinor:draft.netPayableMinor});
    const header=await tx.settlementApproval.findUniqueOrThrow({where:{id:draft.id},include:{lines:true,correctionCreditLines:true,correctionDeductionLines:true}});
    return mapApproval(header,true);
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}

/** Only the guarded internal replacement writer may call this with its locked Serializable transaction. */
export async function createReplacementDraftApprovalInTransaction(
  input: SettlementApprovalInput,
  audit: SettlementReplacementAudit,
  tx: SettlementApprovalTransaction,
): Promise<SettlementApprovalDto> {
  if (input.scheduledRunDate != null || input.scheduledPeriodEnd != null || input.scheduledCycleKey != null ||
      input.periodStart != null || !input.periodEnd || input.asOfDate?.getTime() !== input.periodEnd.getTime() ||
      input.candidateScope !== 'date_range') {
    throw new Error('Replacement draft requires its original frozen date-range cutoff and separate predecessor identity.');
  }
  if (!audit.originalSettlementApprovalId || !audit.requestId || !audit.requestedBy ||
      !audit.reason.trim() || Number.isNaN(audit.requestedAt.getTime())) {
    throw new Error('Replacement draft requires complete audit evidence.');
  }
  const predecessor=await readMonetaryCalculation(tx,audit.originalSettlementApprovalId);
  if(predecessor){
    const draft=await createDraftApprovalInTransaction(input,tx,audit,SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT,predecessor.effectiveCutoff);
    await reserveSettlementMonetaryApplications(tx,{id:draft.id,vendorId:input.vendorId,cutoff:predecessor.effectiveCutoff,cutoffOrigin:'SCHEDULED',baseNetMinor:draft.netPayableMinor,frozenFromSettlementId:audit.originalSettlementApprovalId});
    return mapApproval(await tx.settlementApproval.findUniqueOrThrow({where:{id:draft.id},include:{lines:true,correctionCreditLines:true,correctionDeductionLines:true}}),true);
  }
  return createDraftApprovalInTransaction(input, tx, audit, SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT);
}

async function createDraftApprovalInTransaction(
  input: SettlementApprovalInput,
  tx: SettlementApprovalTransaction,
  replacementAudit?: SettlementReplacementAudit,
  creationOrigin: SettlementDraftCreationOrigin | null = null,
  targetCutoff?: Date,
): Promise<SettlementApprovalDto> {
      // Serialize draft snapshots with before-settlement credit authorization for this vendor.
      // Normal drafts lock first; the replacement writer already locked this same vendor first.
      if(!targetCutoff) await coordinateFinancialVendor(tx, input.vendorId);
      await lockAvailableRefundAdjustmentAuthority(tx, input.vendorId, !!targetCutoff);
      if (!targetCutoff) await assertHistoricalMonetaryPreparation(tx, input.vendorId);
      const preview = await buildApprovalPreview(input, tx, targetCutoff);
      if(targetCutoff) preview.pendingRefundAdjustments.records = [];
      if (preview.lines.length === 0 && preview.correctionCredits.length === 0) {
        if (preview.pendingRefundAdjustments.pendingAdjustmentCount > 0) {
          throw new Error('Adjustment-only settlement drafts are not supported yet.');
        }
        throw new Error('No eligible settlement rows are available for approval.');
      }
      const directRefundIds = preview.lines
        .filter((line) => line.lineType === SettlementApprovalLineType.REFUND)
        .map((line) => line.financeLedgerEntryId);
      if (directRefundIds.length > 0 && await tx.payoutOffsetClaim.count({
        where: {
          vendorId: input.vendorId, status: { in: ['RESERVED', 'FINALIZED'] },
          OR: [
            { settlementRefundAdjustment: { refundFinanceLedgerEntryId: { in: directRefundIds } } },
            { vendorDebtOriginEvent: { financeLedgerEntryId: { in: directRefundIds } } },
          ],
        },
      })) throw new Error('R1_DIRECT_REFUND_CONFLICTS_WITH_PAYOUT_RESERVATION');
      if (input.scheduledCycleKey) {
        const existingScheduledApproval = await tx.settlementApproval.findFirst({
          where: {
            vendorId: input.vendorId,
            scheduledCycleKey: input.scheduledCycleKey,
            status: {
              not: SettlementApprovalStatus.CANCELLED,
            },
          },
          select: {
            id: true,
            status: true,
          },
        });
        if (existingScheduledApproval) {
          throw new Error('Scheduled settlement cycle already has an approval.');
        }
      }
      let availablePayableMinor = Math.max(preview.summary.netPayableMinor, 0);
      const adjustmentIds = preview.pendingRefundAdjustments.records.map((record) => record.adjustmentId);
      const payoutClaims = adjustmentIds.length > 0
        ? await tx.payoutOffsetClaim.findMany({
          where: { settlementRefundAdjustmentId: { in: adjustmentIds }, status: { in: ['RESERVED', 'FINALIZED'] } },
          select: { settlementRefundAdjustmentId: true, reservedAmountMinor: true, status: true },
        }) : [];
      if (payoutClaims.length > 0) {
        const currencies = [...new Set(preview.pendingRefundAdjustments.records
          .filter((record) => payoutClaims.some((claim) => claim.settlementRefundAdjustmentId === record.adjustmentId))
          .map((record) => record.currencyCode))];
        for (const currency of currencies) {
          const diagnostic = await reconcilePayoutOffsetAuthorityInTransaction(tx, {
            vendorId: input.vendorId, currency,
          });
          for (const record of preview.pendingRefundAdjustments.records.filter((item) => item.currencyCode === currency)) {
            if (!payoutClaims.some((claim) => claim.settlementRefundAdjustmentId === record.adjustmentId)) continue;
            const source = diagnostic.sources.find((item) =>
              item.sourceType === 'REFUND_ADJUSTMENT' && item.sourceId === record.adjustmentId);
            if (source?.status !== 'VERIFIED' || source.remainingAmountMinor !== record.remainingAmountMinor ||
                source.appliedAmountMinor !== record.appliedAmountMinor || source.unreservedAmountMinor === null) {
              throw new Error('R1_PAYOUT_ADJUSTMENT_RECONCILIATION_FAILED');
            }
          }
        }
      }
      const reservedByAdjustment = new Map<string, number>();
      for (const claim of payoutClaims) {
        // FINALIZED is already included in appliedAmountMinor and removed from remainingAmountMinor.
        if (claim.status !== 'RESERVED') continue;
        const id = claim.settlementRefundAdjustmentId!;
        reservedByAdjustment.set(id, (reservedByAdjustment.get(id) ?? 0) + claim.reservedAmountMinor);
      }
      const appliedAdjustmentPlans: Array<{
        record: PendingRefundAdjustmentApplicationPreview['records'][number];
        applyAmountMinor: number;
      }> = [];
      for (const record of preview.pendingRefundAdjustments.records) {
        if (availablePayableMinor <= 0) {
          break;
        }
        const unreservedMinor = record.remainingAmountMinor - (reservedByAdjustment.get(record.adjustmentId) ?? 0);
        if (unreservedMinor < 0) throw new Error('R1_REFUND_ADJUSTMENT_RESERVATION_EXCEEDS_REMAINING');
        const applyAmountMinor = Math.min(unreservedMinor, availablePayableMinor);
        if (applyAmountMinor <= 0) {
          continue;
        }
        appliedAdjustmentPlans.push({ record, applyAmountMinor });
        availablePayableMinor -= applyAmountMinor;
      }
      const adjustmentLines = appliedAdjustmentPlans.map((plan) =>
        buildRefundAdjustmentLine(plan.record, plan.applyAmountMinor),
      );
      const settlementLines = await copyDraftSaleQuantities(tx,[...preview.lines, ...adjustmentLines],input.vendorId,'TRY',replacementAudit?.originalSettlementApprovalId);
      const settlementTotals = summarizeSettlementTotals(
        settlementLines, preview.correctionCredits, preview.correctionDeductions,
      );
      const { correctionCreditMinor, correctionDeductionMinor } = settlementTotals;
      if (correctionDeductionMinor > 0 && settlementTotals.netPayableMinor < 0) {
        throw new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
      }

      const activeLineCount = await tx.settlementApprovalLine.count({
        where: {
          OR: [
            {
              financeLedgerEntryId: {
                in: preview.lines.map((line) => line.financeLedgerEntryId),
              },
            },
          ],
          settlementApproval: {
            status: {
              in: [SettlementApprovalStatus.DRAFT, SettlementApprovalStatus.APPROVED],
            },
          },
        },
      });
      if (activeLineCount > 0) {
        throw new Error('One or more settlement rows are already linked to an active approval.');
      }

      const billingProfile = await tx.vendorBillingProfile.findUnique({
        where: {
          vendorId: input.vendorId,
        },
      });
      const generatedAt = new Date();
      const settlementBillingSnapshot = buildSettlementBillingSnapshot(billingProfile, generatedAt);

      const approval = await tx.settlementApproval.create({
        data: {
          vendorId: input.vendorId,
          periodStart: input.periodStart ?? null,
          periodEnd: input.periodEnd ?? null,
          scheduledRunDate: input.scheduledRunDate ?? null,
          scheduledPeriodEnd: input.scheduledPeriodEnd ?? null,
          scheduledCycleKey: input.scheduledCycleKey ?? null,
          replacesSettlementApprovalId: replacementAudit?.originalSettlementApprovalId ?? null,
          replacementRequestId: replacementAudit?.requestId ?? null,
          replacementRequestedBy: replacementAudit?.requestedBy ?? null,
          replacementReason: replacementAudit?.reason ?? null,
          replacementRequestedAt: replacementAudit?.requestedAt ?? null,
          status: SettlementApprovalStatus.DRAFT,
          creationOrigin,
          currency: 'TRY',
          grossSalesMinor: settlementTotals.grossSalesMinor,
          refundTotalMinor: settlementTotals.refundTotalMinor,
          commissionMinor: settlementTotals.commissionMinor,
          commissionVatMinor: settlementTotals.commissionVatMinor,
          netPayableMinor: settlementTotals.netPayableMinor,
          correctionCreditMinor,
          correctionDeductionMinor,
          notes: input.notes ?? null,
          sourceSnapshotJson: {
            vendorId: input.vendorId,
            periodStart: toIso(input.periodStart),
            periodEnd: toIso(input.periodEnd),
            asOfDate: toIso(input.asOfDate),
            scheduledRunDate: toIso(input.scheduledRunDate),
            scheduledPeriodEnd: toIso(input.scheduledPeriodEnd),
            scheduledCycleKey: input.scheduledCycleKey ?? null,
            candidateScope: preview.candidateScope,
            candidateSelectionSummary: preview.candidateSelectionSummary,
            generatedAt: generatedAt.toISOString(),
            ...(targetCutoff ? {directRefundPolicy:'DIRECT_REFUND_V1'} : {}),
            settlementBillingSnapshot,
            eligibleRowCount: preview.summary.eligibleRowCount,
            excludedActiveApprovalRowCount: preview.summary.excludedActiveApprovalRowCount,
            outstandingVendorDebtMinor: preview.summary.outstandingVendorDebtMinor,
            debtOffsetPreviewMinor: preview.summary.debtOffsetPreviewMinor,
            netPayableAfterDebtOffsetMinor: preview.summary.netPayableAfterDebtOffsetMinor,
            remainingVendorDebtMinor: preview.summary.remainingVendorDebtMinor,
            pendingRefundAdjustmentCount: preview.summary.pendingRefundAdjustmentCount,
            pendingRefundAdjustmentTotalMinor: preview.summary.pendingRefundAdjustmentTotalMinor,
            netAfterPendingRefundAdjustmentsMinor: preview.summary.netAfterPendingRefundAdjustmentsMinor,
            appliedRefundAdjustments: appliedAdjustmentPlans.map((plan) => ({
              ...plan.record,
              appliedAmountMinor: plan.applyAmountMinor,
              remainingAmountMinorAfter: plan.record.remainingAmountMinor - plan.applyAmountMinor,
            })),
            ...(replacementAudit ? { lateRefundLedgerIds: replacementAudit.lateRefundLedgerIds } : {}),
            writesPerformed: false,
          },
          lines: {
            create: settlementLines.map((line) => ({
              financeLedgerEntryId: line.financeLedgerEntryId,
              settlementRefundAdjustmentId: line.settlementRefundAdjustmentId ?? null,
              settlementRefundAdjustmentApplicationId: line.settlementRefundAdjustmentApplicationId ?? null,
              lineType: line.lineType,
              amountMinor: line.amountMinor,
              commissionMinor: line.commissionMinor,
              commissionVatMinor: line.commissionVatMinor,
              payableImpactMinor: line.payableImpactMinor,
              sourceSnapshotJson: line.sourceSnapshotJson,
            })),
          },
          correctionCreditLines: {
            create: preview.correctionCredits.map((credit) => ({
              creditId: credit.id, amountMinor: credit.amountMinor,
            })),
          },
          correctionDeductionLines: {
            create: preview.correctionDeductions.map((deduction) => ({
              deductionId: deduction.id, amountMinor: deduction.amountMinor,
            })),
          },
        },
        include: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
        },
      });

      for (const plan of appliedAdjustmentPlans) {
        const line = approval.lines.find((candidate) => {
          if (candidate.lineType !== SettlementApprovalLineType.REFUND_ADJUSTMENT) {
            return false;
          }
          const snapshot = readSnapshotRecord(candidate.sourceSnapshotJson);
          return readSnapshotString(snapshot.settlementRefundAdjustmentId) === plan.record.adjustmentId;
        });
        if (!line) {
          throw new Error('Pending refund adjustment line could not be linked safely.');
        }
        const application = await tx.settlementRefundAdjustmentApplication.create({
          data: {
            settlementRefundAdjustmentId: plan.record.adjustmentId,
            settlementApprovalId: approval.id,
            settlementApprovalLineId: line.id,
            amountMinor: plan.applyAmountMinor,
            currencyCode: plan.record.currencyCode,
            status: SettlementRefundAdjustmentApplicationStatus.ACTIVE,
          },
        });
        await tx.settlementApprovalLine.update({
          where: { id: line.id },
          data: {
            settlementRefundAdjustmentApplicationId: application.id,
          },
        });
        const remainingAfterApply = plan.record.remainingAmountMinor - plan.applyAmountMinor;
        const nextStatus = remainingAfterApply === 0
          ? SettlementRefundAdjustmentStatus.APPLIED
          : SettlementRefundAdjustmentStatus.PARTIALLY_APPLIED;
        const result = await tx.settlementRefundAdjustment.updateMany({
          where: {
            id: plan.record.adjustmentId,
            vendorId: input.vendorId,
            status: {
              in: [
                SettlementRefundAdjustmentStatus.PENDING,
                SettlementRefundAdjustmentStatus.PARTIALLY_APPLIED,
              ],
            },
            remainingAmountMinor: {
              gte: plan.applyAmountMinor,
            },
          },
          data: {
            status: nextStatus,
            appliedAmountMinor: {
              increment: plan.applyAmountMinor,
            },
            remainingAmountMinor: {
              decrement: plan.applyAmountMinor,
            },
            appliedSettlementApprovalId: remainingAfterApply === 0 ? approval.id : null,
            appliedSettlementApprovalLineId: remainingAfterApply === 0 ? line.id : null,
          },
        });
        if (result.count !== 1) {
          throw new Error('Pending refund adjustment could not be applied safely.');
        }
        await createSettlementRefundAdjustmentEvent(tx, {
          settlementRefundAdjustmentId: plan.record.adjustmentId,
          eventType: nextStatus === SettlementRefundAdjustmentStatus.APPLIED
            ? SettlementRefundAdjustmentEventType.APPLIED
            : SettlementRefundAdjustmentEventType.PARTIALLY_APPLIED,
          metadataJson: {
            settlementApprovalId: approval.id,
            settlementApprovalLineId: line.id,
            settlementRefundAdjustmentApplicationId: application.id,
            appliedAmountMinor: plan.applyAmountMinor,
            remainingAmountMinorAfter: remainingAfterApply,
            currencyCode: plan.record.currencyCode,
          },
        });
      }

      await assertRefundAdjustmentAuthorityConserved(tx, input.vendorId,
        preview.pendingRefundAdjustments.records.map((record) => record.adjustmentId));

      const refreshedApproval = await tx.settlementApproval.findUnique({
        where: { id: approval.id },
        include: { lines: true, correctionCreditLines: true, correctionDeductionLines: true },
      });

      return mapApproval(refreshedApproval ?? approval, true);
}

export async function approveSettlementApproval(
  id: string,
  approvedBy: string | null,
): Promise<SettlementApprovalDto> {
  return executeCanonicalSettlementApproval({ id, approvedBy });
}

/** Internal system entry point. The actor cannot be supplied by its caller. */
export async function approveSettlementApprovalAsTrustedSystem(input: {
  settlementApprovalId: string;
  expectedVendorId: string;
  attemptId: string;
}): Promise<SettlementApprovalDto> {
  if (!input.settlementApprovalId?.trim() || !input.expectedVendorId?.trim() || !input.attemptId?.trim()) {
    throw new Error('System settlement approval requires exact settlement, vendor and attempt identities.');
  }
  await assertCanonicalManagedOwner(prisma,input.attemptId,input.expectedVendorId);
  return executeCanonicalSettlementApproval({
    id: input.settlementApprovalId,
    expectedVendorId: input.expectedVendorId,
    approvedBy: 'system:settlement_auto_approval',
    systemAttemptId: input.attemptId,
  });
}

async function executeCanonicalSettlementApproval(input: {
  id: string;
  approvedBy: string | null;
  expectedVendorId?: string;
  systemAttemptId?: string;
}): Promise<SettlementApprovalDto> {
  const { id, approvedBy, expectedVendorId, systemAttemptId } = input;
  const replacementLocator = await prisma.settlementApproval.findUnique({
    where: { id }, select: { vendorId: true, replacesSettlementApprovalId: true },
  });
  return observePostgresOperation({ owner: 'settlement-approval', operationId: id, vendorId: expectedVendorId ?? replacementLocator?.vendorId, attemptId: systemAttemptId }, () => prisma.$transaction(
    async (tx) => {
      if (replacementLocator) {
        await coordinateFinancialVendor(tx, replacementLocator.vendorId);
      }
      const existing = await tx.settlementApproval.findUnique({
        where: {
          id,
        },
        include: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
        },
      });
      if (!existing) {
        throw new Error('Settlement approval could not be found.');
      }
      if (expectedVendorId !== undefined && existing.vendorId !== expectedVendorId) {
        throw new Error('System settlement approval vendor identity does not match.');
      }
      if (systemAttemptId) {
        const attempt = await tx.settlementAutoApprovalAttempt.findUnique({ where: { id: systemAttemptId } });
        if (!attempt || attempt.settlementApprovalId !== id || attempt.vendorId !== existing.vendorId ||
            attempt.actorId !== 'system:settlement_auto_approval' || attempt.outcome !== 'STARTED') {
          throw new Error('System settlement approval attempt identity or state does not match.');
        }
        if (existing.creationOrigin !== SettlementDraftCreationOrigin.AUTONOMOUS_SCHEDULER &&
            existing.creationOrigin !== SettlementDraftCreationOrigin.ADMIN_SCHEDULED &&
            existing.creationOrigin !== SettlementDraftCreationOrigin.ADMIN_MANUAL &&
            existing.creationOrigin !== SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT) {
          throw new Error('System settlement approval requires an approved DRAFT creation origin.');
        }
        if (existing.creationOrigin === SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT &&
            (!existing.replacesSettlementApprovalId || !existing.replacementRequestId ||
              !existing.replacementRequestedBy || !existing.replacementReason?.trim() ||
              !existing.replacementRequestedAt || existing.scheduledRunDate ||
              existing.scheduledPeriodEnd || existing.scheduledCycleKey || existing.periodStart || !existing.periodEnd ||
              !Array.isArray((existing.sourceSnapshotJson as Record<string, unknown> | null)?.lateRefundLedgerIds))) {
          throw new Error('System controlled replacement provenance is incomplete.');
        }
        if (existing.replacesSettlementApprovalId &&
            existing.creationOrigin !== SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT) {
          throw new Error('System replacement approval requires controlled replacement origin.');
        }
      }
      if (existing.status !== SettlementApprovalStatus.DRAFT) {
        throw new Error('Only draft settlement approvals can be approved.');
      }
      if (existing.replacesSettlementApprovalId !== replacementLocator?.replacesSettlementApprovalId ||
          existing.vendorId !== replacementLocator?.vendorId) {
        throw new Error('Replacement approval identity changed before validation.');
      }

      let lateRefundBridges: Awaited<ReturnType<typeof verifyReplacementLateRefundBridges>>['bridges'] = [];
      if (existing.replacesSettlementApprovalId) {
        const original = await tx.settlementApproval.findUnique({
          where: { id: existing.replacesSettlementApprovalId },
          select: { vendorId: true, status: true, cancelledFromStatus: true,
            scheduledRunDate: true, scheduledCycleKey: true, scheduledPeriodEnd: true,
            lines: { select: { financeLedgerEntryId: true, lineType: true, amountMinor: true,
              commissionMinor: true, commissionVatMinor: true, payableImpactMinor: true } } },
        });
        if (!original?.scheduledPeriodEnd || original.status !== SettlementApprovalStatus.CANCELLED ||
            original.vendorId !== existing.vendorId ||
            existing.periodEnd?.getTime() !== original.scheduledPeriodEnd.getTime()) {
          throw new Error('Replacement frozen cutoff or original authority changed before approval.');
        }
        if (systemAttemptId && existing.creationOrigin === SettlementDraftCreationOrigin.CONTROLLED_REPLACEMENT &&
            (original.cancelledFromStatus !== SettlementApprovalStatus.DRAFT ||
              !original.scheduledRunDate || !original.scheduledCycleKey)) {
          throw new Error('System controlled replacement original scheduled provenance is incomplete.');
        }
        const frozenCutoff = original.scheduledPeriodEnd;
        const sourceKey = (line: { financeLedgerEntryId: string; lineType: SettlementApprovalLineType;
          amountMinor: number; commissionMinor: number; commissionVatMinor: number; payableImpactMinor: number }) =>
          JSON.stringify([line.financeLedgerEntryId, line.lineType, line.amountMinor, line.commissionMinor,
            line.commissionVatMinor, line.payableImpactMinor]);
        if (JSON.stringify(original.lines.map(sourceKey).sort()) !==
            JSON.stringify(existing.lines.map(sourceKey).sort())) {
          throw new Error('Replacement frozen financial sources changed before approval.');
        }
        const saleIds = existing.lines.filter((line) => line.lineType === SettlementApprovalLineType.SALE)
          .map((line) => line.financeLedgerEntryId);
        const saleLedgers = await tx.financeLedgerEntry.findMany({
          where: { id: { in: saleIds } }, select: { id: true, vendorAllocationId: true },
        });
        if (saleLedgers.length !== saleIds.length || saleLedgers.some((row) => !row.vendorAllocationId)) {
          throw new Error('Replacement SALE authority is incomplete.');
        }
        const checked = await verifyReplacementLateRefundBridges(tx, {
          vendorId: existing.vendorId, cutoff: frozenCutoff, saleLedgerIds: saleIds,
          allocationIds: [...new Set(saleLedgers.map((row) => row.vendorAllocationId as string))],
        });
        // A Serializable transaction can retain the snapshot taken while waiting
        // for the Vendor row lock. Re-run the same authority check in a fresh
        // transaction after the lock is held; a mismatch must fail closed.
        const fresh = await observeReplacementBridge(() => prisma.$transaction((freshTx) => verifyReplacementLateRefundBridges(freshTx, {
          vendorId: existing.vendorId, cutoff: frozenCutoff, saleLedgerIds: saleIds,
          allocationIds: [...new Set(saleLedgers.map((row) => row.vendorAllocationId as string))],
        }), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
        const bridgeKeys = (result: typeof checked) => result.bridges
          .map((bridge) => JSON.stringify([bridge.refundFinanceLedgerEntryId, bridge.refundRecordId,
            bridge.historicalSaleFinanceLedgerEntryId])).sort();
        if (JSON.stringify(bridgeKeys(checked)) !== JSON.stringify(bridgeKeys(fresh)) ||
            JSON.stringify([...checked.unverifiedRefundLedgerIds].sort()) !==
              JSON.stringify([...fresh.unverifiedRefundLedgerIds].sort())) {
          throw new Error('Replacement late-refund authority changed before approval.');
        }
        const frozenIds = (existing.sourceSnapshotJson as Record<string, unknown> | null)?.lateRefundLedgerIds;
        const frozenSorted = Array.isArray(frozenIds) && frozenIds.every((value) => typeof value === 'string')
          ? [...frozenIds].sort() : [];
        const currentSorted = checked.bridges.map((item) => item.refundFinanceLedgerEntryId).sort();
        if (checked.unverifiedRefundLedgerIds.length ||
            JSON.stringify(frozenSorted) !== JSON.stringify(currentSorted)) {
          throw new Error('Replacement late-refund authority changed before approval.');
        }
        lateRefundBridges = checked.bridges;
      }

      const revalidation = await validateSettlementApprovalBeforeApprove(tx, existing);
      if (!revalidation.ok) {
        throw new SettlementApprovalRevalidationError(revalidation.reasons);
      }
      const creditMinor = existing.correctionCreditLines.reduce((sum, line) => sum + line.amountMinor, 0);
      if (creditMinor !== existing.correctionCreditMinor ||
          (existing.lines.length === 0 && existing.correctionCreditLines.length === 0)) {
        throw new Error('Financial Correction Credit settlement amount is inconsistent.');
      }
      for (const line of existing.correctionCreditLines) {
        await assertActiveFinancialCorrectionCreditSettlement(tx, line.id, existing.id, existing.vendorId);
      }
      const deductionMinor = existing.correctionDeductionLines.reduce((sum, line) => sum + line.amountMinor, 0);
      const ordinaryPayableMinor = existing.lines.reduce((sum, line) => sum + line.payableImpactMinor, 0);
      if (deductionMinor !== existing.correctionDeductionMinor ||
          (deductionMinor > 0 && (existing.netPayableMinor < 0 ||
            ordinaryPayableMinor + creditMinor < deductionMinor ||
            existing.netPayableMinor !== ordinaryPayableMinor + creditMinor - deductionMinor))) {
        throw new Error('Financial Correction deduction settlement amount is inconsistent.');
      }
      for (const line of existing.correctionDeductionLines) {
        await assertActiveFinancialCorrectionDeductionSettlement(tx, line.id, existing.id, existing.vendorId);
      }

      const expectedTotals = summarizeSettlementTotals(
        existing.lines, existing.correctionCreditLines, existing.correctionDeductionLines,
      );
      const monetaryCalculation = await validateSettlementMonetaryApplications(tx,existing);
      if(monetaryCalculation) {
        if(expectedTotals.netPayableMinor!==monetaryCalculation.baseNetMinor) throw new Error('SETTLEMENT_MONETARY_BASE_CHANGED');
        expectedTotals.netPayableMinor -= monetaryCalculation.negativeAppliedMinor;
      }
      const monetaryFields = [
        'grossSalesMinor', 'refundTotalMinor', 'commissionMinor', 'commissionVatMinor',
        'netPayableMinor', 'correctionCreditMinor', 'correctionDeductionMinor',
      ] as const;
      for (const field of monetaryFields) {
        if (existing[field] !== expectedTotals[field]) {
          throw new Error(`Settlement approval monetary totals are inconsistent: ${field}.`);
        }
      }

      await finalizeSettlementMonetaryApplications(tx,id);
      const approved = await tx.settlementApproval.update({
        where: {
          id,
        },
        data: {
          status: SettlementApprovalStatus.APPROVED,
          approvedBy,
          approvedAt: new Date(),
          ...(systemAttemptId ? { successfulAutoApprovalAttemptId: systemAttemptId } : {}),
        },
        include: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
        },
      });

      for (const bridge of lateRefundBridges) {
        const adjustment = await createSettlementRefundAdjustmentForRefundLedger(tx, {
          refundFinanceLedgerEntryId: bridge.refundFinanceLedgerEntryId,
          refundRecordId: bridge.refundRecordId,
          createdBy: 'system:settlement_replacement_approval',
        });
        if (!adjustment || adjustment.originalSettlementApprovalId !== existing.id ||
            adjustment.refundRecordId !== bridge.refundRecordId || adjustment.status !== 'pending' ||
            adjustment.originalAmountMinor <= 0 || adjustment.appliedAmountMinor !== 0 ||
            adjustment.remainingAmountMinor !== adjustment.originalAmountMinor) {
          throw new Error('Replacement approval could not establish each late-refund obligation.');
        }
      }

      if (systemAttemptId) {
        rejectStaleExecutionOwner();
        await assertPresentServerOwner(tx);
        await tx.settlementAutoApprovalAttempt.update({
          where: { id: systemAttemptId },
          data: { outcome: 'APPROVED', completedAt: new Date() },
        });
        await tx.settlementAutoApprovalAttemptEvent.create({
          data: { attemptId: systemAttemptId, outcome: 'APPROVED', reasonCode: 'CANONICAL_APPROVAL_COMMITTED' },
        });
        rejectStaleExecutionOwner();
        await assertPresentServerOwner(tx);
      }

      return mapApproval(approved, true);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    },
  ));
}

type CancellationGuardApproval = {
  commissionInvoices: Array<{ id: string }>;
  correctionCreditLines: Array<{ payoutLines: Array<{ status: string; payoutBatch: { status: string } }> }>;
  correctionDeductionLines: Array<{ payoutLines: Array<{ status: string; payoutBatch: { status: string } }> }>;
};

const cancellationApprovalInclude = {
  commissionInvoices: {
    where: { status: { not: SettlementCommissionInvoiceStatus.CANCELLED } },
    select: { id: true },
  },
  lines: true,
  correctionCreditLines: { include: { payoutLines: { include: { payoutBatch: true } } } },
  correctionDeductionLines: { include: { payoutLines: { include: { payoutBatch: true } } } },
} satisfies Prisma.SettlementApprovalInclude;

type CancellationGuardResult = {
  state: 'blocked' | 'unknown';
  reason: SettlementCancellationReason;
  message: string;
};

function cancellationBlocker(
  reason: SettlementCancellationReason,
  message: string,
  state: CancellationGuardResult['state'] = 'blocked',
): CancellationGuardResult {
  return { state, reason, message };
}

// The writer calls this only after its existing Vendor and settlement locks.
// The read-only assessment uses the same predicates without taking payout locks.
async function findFirstCancellationGuard(
  tx: Prisma.TransactionClient,
  existing: CancellationGuardApproval,
  id: string,
  lockPayouts: boolean,
): Promise<CancellationGuardResult | null> {
  const activeDeductionCoverage = await tx.financialCorrectionApprovedDeductionCoverage.findFirst({
    where: { settlementApprovalId: id, status: 'ACTIVE' }, select: { id: true },
  });
  if (activeDeductionCoverage) return cancellationBlocker('ACTIVE_DEDUCTION_COVERAGE', 'ORIGIN_SETTLEMENT_CANCELLATION_BLOCKED');
  if (existing.commissionInvoices.length > 0) {
    return cancellationBlocker('ACTIVE_COMMISSION_INVOICE', 'Settlement approval cannot be cancelled because an active commission invoice record exists.');
  }

  const linkedPayoutBatches = await tx.$queryRaw<Array<{
    id: string;
    status: string;
    paidAt: Date | null;
  }>>(Prisma.sql`
    SELECT payout_batch."id", payout_batch."status"::text AS "status", payout_batch."paidAt"
    FROM "PayoutBatch" AS payout_batch
    INNER JOIN "PayoutBatchLine" AS payout_line
      ON payout_line."payoutBatchId" = payout_batch."id"
    INNER JOIN "SettlementApprovalLine" AS settlement_line
      ON settlement_line."id" = payout_line."settlementApprovalLineId"
    WHERE settlement_line."settlementApprovalId" = ${id}
    ORDER BY payout_batch."id"
    ${lockPayouts ? Prisma.sql`FOR UPDATE OF payout_batch` : Prisma.empty}
  `);
  if (linkedPayoutBatches.some((batch) => batch.status === 'PAID' || batch.paidAt)) {
    return cancellationBlocker('PAID_PAYOUT', 'Settlement approval cannot be cancelled because it is linked to a paid payout batch.');
  }
  if (linkedPayoutBatches.some((batch) => batch.status === 'CASHLESS_COMPLETED')) {
    return cancellationBlocker('CASHLESS_COMPLETED', 'Settlement approval cannot be cancelled because it is linked to a cashless completed payout batch.');
  }
  // Modern direct links remain authoritative. The writer locks historical
  // NULL-link batches, including unpaid ones, against a Mark Paid race.
  const legacyPayoutLines = await tx.$queryRaw<Array<{
    id: string;
    financeLedgerEntryId: string;
    amountSnapshot: Prisma.Decimal;
    payoutVendorId: string;
    payoutCurrency: string;
    payoutStatus: string;
    paidAt: Date | null;
  }>>(Prisma.sql`
    SELECT payout_line."id", payout_line."financeLedgerEntryId", payout_line."amountSnapshot",
      payout_batch."vendorId" AS "payoutVendorId", payout_batch."currency" AS "payoutCurrency",
      payout_batch."status"::text AS "payoutStatus", payout_batch."paidAt"
    FROM "PayoutBatch" AS payout_batch
    INNER JOIN "PayoutBatchLine" AS payout_line
      ON payout_line."payoutBatchId" = payout_batch."id"
    INNER JOIN "SettlementApprovalLine" AS settlement_line
      ON settlement_line."financeLedgerEntryId" = payout_line."financeLedgerEntryId"
    WHERE settlement_line."settlementApprovalId" = ${id}
      AND payout_line."settlementApprovalLineId" IS NULL
    ORDER BY payout_batch."id", payout_line."id"
    ${lockPayouts ? Prisma.sql`FOR UPDATE OF payout_batch` : Prisma.empty}
  `);
  for (const payoutLine of legacyPayoutLines) {
    if (payoutLine.payoutStatus !== 'PAID' &&
        payoutLine.payoutStatus !== 'CASHLESS_COMPLETED' && !payoutLine.paidAt) continue;
    // Match the transition resolver: count all settlement-line candidates,
    // including DRAFT/CANCELLED parents, before considering validity.
    const candidates = await tx.settlementApprovalLine.findMany({
      where: { financeLedgerEntryId: payoutLine.financeLedgerEntryId },
      take: 2,
      include: {
        settlementApproval: { select: { id: true, vendorId: true, status: true, currency: true } },
        financeLedgerEntry: { select: { id: true, vendorId: true, entryType: true } },
      },
    });
    if (candidates.length !== 1) {
      return cancellationBlocker('LEGACY_LINEAGE_AMBIGUOUS', 'Settlement approval cannot be cancelled because paid historical payout lineage is ambiguous.', 'unknown');
    }
    const candidate = candidates[0];
    const ledgerType = normalizeType(candidate.financeLedgerEntry.entryType);
    const lineType = candidate.lineType.toUpperCase();
    const amountSnapshot = Number(payoutLine.amountSnapshot);
    if (candidate.settlementApprovalId !== id || candidate.settlementApproval.status !== 'APPROVED' ||
        candidate.settlementApproval.vendorId !== payoutLine.payoutVendorId ||
        candidate.settlementApproval.currency !== payoutLine.payoutCurrency ||
        candidate.financeLedgerEntryId !== payoutLine.financeLedgerEntryId ||
        candidate.financeLedgerEntry.vendorId !== payoutLine.payoutVendorId ||
        !((ledgerType === 'sale' && lineType === 'SALE') ||
          (ledgerType === 'refund' && ['REFUND', 'REFUND_ADJUSTMENT'].includes(lineType))) ||
        !Number.isFinite(amountSnapshot) ||
        toMinorUnits(amountSnapshot) !== candidate.payableImpactMinor) {
      return cancellationBlocker('LEGACY_LINEAGE_INCONSISTENT', 'Settlement approval cannot be cancelled because paid historical payout lineage is inconsistent.', 'unknown');
    }
    return cancellationBlocker(
      payoutLine.payoutStatus === 'CASHLESS_COMPLETED' && !payoutLine.paidAt ? 'CASHLESS_COMPLETED' : 'PAID_PAYOUT',
      'Settlement approval cannot be cancelled because it is linked to a paid payout batch.',
    );
  }
  if (existing.correctionCreditLines.some((line) => line.payoutLines.some((payoutLine) =>
    payoutLine.status !== 'CANCELLED' && payoutLine.payoutBatch.status !== 'CANCELLED'))) {
    return cancellationBlocker('ACTIVE_CORRECTION_CREDIT_PAYOUT', 'Cancel the unpaid correction-credit payout before cancelling its settlement.');
  }
  if (existing.correctionDeductionLines.some((line) => line.payoutLines.some((payoutLine) =>
    payoutLine.status !== 'CANCELLED' && payoutLine.payoutBatch.status !== 'CANCELLED'))) {
    return cancellationBlocker('ACTIVE_CORRECTION_DEDUCTION_PAYOUT', 'Cancel the unpaid correction-deduction payout before cancelling its settlement.');
  }

  return null;
}

export async function assessSettlementCancellationEligibility(
  id: string,
  requestedVendorId: string,
): Promise<SettlementCancellationEligibilityDto | null> {
  const vendorId = requestedVendorId.trim();
  if (!id.trim() || !vendorId) throw new Error('Settlement ID and vendorId are required.');

  // This transaction only issues reads. It has no lock or write authority;
  // cancellation must revalidate under the writer's Serializable locks.
  return prisma.$transaction(async (tx) => {
    const existing = await tx.settlementApproval.findUnique({
      where: { id },
      include: cancellationApprovalInclude,
    });
    if (!existing || existing.vendorId !== vendorId) return null;

    const guard = existing.status === SettlementApprovalStatus.CANCELLED
      ? cancellationBlocker('ALREADY_CANCELLED', 'Settlement approval is already cancelled.')
      : await findFirstCancellationGuard(tx, existing, id, false);
    const finalized = !guard && (await readMonetaryCalculation(tx, id))?.status === 'FINALIZED';
    const restriction = finalized
      ? cancellationBlocker('FINALIZED_REVERSAL_NOT_AUTHORIZED', 'Finalized Settlement authority cannot be reversed.')
      : guard;
    return {
      ok: true,
      writesPerformed: false,
      settlementApprovalId: id,
      vendorId: existing.vendorId,
      settlementStatus: existing.status.toLowerCase() as SettlementApprovalDto['status'],
      state: restriction?.state ?? 'eligible',
      reason: restriction?.reason ?? null,
      assessedAt: new Date().toISOString(),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function cancelSettlementApproval(
  id: string,
  cancelledBy: string | null,
): Promise<SettlementApprovalDto> {
  // This read locates the vendor lock; it is not cancellation authority.
  const locator = await prisma.settlementApproval.findUnique({
    where: { id },
    select: { vendorId: true },
  });
  if (!locator) {
    throw new Error('Settlement approval could not be found.');
  }
  return prisma.$transaction(
    async (tx) => {
      // Preserve the vendor-first lock order used by settlement creation.
      await coordinateFinancialVendor(tx, locator.vendorId);
      await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "SettlementApproval" WHERE "id" = ${id} FOR UPDATE
      `);
      const existing = await tx.settlementApproval.findUnique({
        where: {
          id,
        },
        include: cancellationApprovalInclude,
      });
      if (!existing) {
        throw new Error('Settlement approval could not be found.');
      }
      if (existing.vendorId !== locator.vendorId) {
        throw new Error('Settlement approval vendor changed during cancellation.');
      }
      if (existing.status === SettlementApprovalStatus.CANCELLED) {
        throw new Error('Settlement approval is already cancelled.');
      }
      // All cancellation guards and cancelledFromStatus use this locked read.
      const guard = await findFirstCancellationGuard(tx, existing, id, true);
      if (guard) throw new Error(guard.message);

      await releaseSettlementMonetaryApplications(tx,id);
      const cancelled = await tx.settlementApproval.update({
        where: {
          id,
        },
        data: {
          status: SettlementApprovalStatus.CANCELLED,
          cancelledBy,
          cancelledAt: new Date(),
          cancelledFromStatus: existing.status,
        },
        include: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
        },
      });
      await tx.financialCorrectionCreditSettlementLine.updateMany({
        where: { settlementApprovalId: id, status: 'ACTIVE' },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.financialCorrectionDeductionSettlementLine.updateMany({
        where: { settlementApprovalId: id, status: 'ACTIVE' },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });

      const activeApplications = await tx.settlementRefundAdjustmentApplication.findMany({
        where: {
          settlementApprovalId: id,
          status: SettlementRefundAdjustmentApplicationStatus.ACTIVE,
        },
        include: {
          settlementRefundAdjustment: true,
        },
      });

      for (const application of activeApplications) {
        await tx.settlementRefundAdjustmentApplication.update({
          where: { id: application.id },
          data: {
            status: SettlementRefundAdjustmentApplicationStatus.CANCELLED,
          },
        });
        const appliedAfterCancel = Math.max(
          application.settlementRefundAdjustment.appliedAmountMinor - application.amountMinor,
          0,
        );
        const remainingAfterCancel = application.settlementRefundAdjustment.remainingAmountMinor + application.amountMinor;
        await tx.settlementRefundAdjustment.update({
          where: { id: application.settlementRefundAdjustmentId },
          data: {
            appliedAmountMinor: {
              decrement: application.amountMinor,
            },
            remainingAmountMinor: {
              increment: application.amountMinor,
            },
            status: appliedAfterCancel === 0
              ? SettlementRefundAdjustmentStatus.PENDING
              : (remainingAfterCancel > 0
                  ? SettlementRefundAdjustmentStatus.PARTIALLY_APPLIED
                  : SettlementRefundAdjustmentStatus.APPLIED),
            appliedSettlementApprovalId:
              application.settlementRefundAdjustment.appliedSettlementApprovalId === id ? null : undefined,
            appliedSettlementApprovalLineId:
              application.settlementRefundAdjustment.appliedSettlementApprovalId === id ? null : undefined,
          },
        });
        await createSettlementRefundAdjustmentEvent(tx, {
          settlementRefundAdjustmentId: application.settlementRefundAdjustmentId,
          eventType: SettlementRefundAdjustmentEventType.APPLICATION_CANCELLED,
          metadataJson: {
            settlementApprovalId: id,
            settlementApprovalLineId: application.settlementApprovalLineId,
            settlementRefundAdjustmentApplicationId: application.id,
            cancelledAmountMinor: application.amountMinor,
            appliedAmountMinorAfter: appliedAfterCancel,
            remainingAmountMinorAfter: remainingAfterCancel,
            currencyCode: application.currencyCode,
          },
        });
      }

      const legacyAppliedAdjustments = await tx.settlementRefundAdjustment.findMany({
        where: {
          appliedSettlementApprovalId: id,
          status: SettlementRefundAdjustmentStatus.APPLIED,
        },
        select: {
          id: true,
          originalAmountMinor: true,
          amountMinor: true,
        },
      });
      for (const adjustment of legacyAppliedAdjustments) {
        const originalAmountMinor = adjustment.originalAmountMinor || adjustment.amountMinor;
        await tx.settlementRefundAdjustment.update({
          where: { id: adjustment.id },
          data: {
            status: SettlementRefundAdjustmentStatus.PENDING,
            appliedAmountMinor: 0,
            remainingAmountMinor: originalAmountMinor,
            appliedSettlementApprovalId: null,
            appliedSettlementApprovalLineId: null,
          },
        });
      }

      return mapApproval({ ...cancelled, correctionCreditLines: cancelled.correctionCreditLines.map((line) => ({
        ...line, status: 'CANCELLED',
      })), correctionDeductionLines: cancelled.correctionDeductionLines.map((line) => ({
        ...line, status: 'CANCELLED',
      })) }, true);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    },
  );
}

export async function getSettlementApproval(id: string, includeOrders = false): Promise<SettlementApprovalDto | null> {
  if(includeOrders)return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const approval=await tx.settlementApproval.findUnique({where:{id},include:{lines:true,correctionCreditLines:true,correctionDeductionLines:true}});
    if(!approval)return null;
    const {readSettlementOrdersInTransaction}=await import('./finance-read-model.service.js');
    const orderSummary=await readSettlementOrdersInTransaction(tx,{audience:'ADMIN',vendorId:approval.vendorId},id);
    return {...mapApproval(approval,false),orderSummary};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  const approval = await prisma.settlementApproval.findUnique({
    where: {
      id,
    },
    include: {
      lines: true,
      correctionCreditLines: true,
      correctionDeductionLines: true,
    },
  });

  return approval ? mapApproval(approval, false) : null;
}

export async function getSettlementWorkflowCounts(
  vendorId: string, query: Record<string, unknown> = {}, client: typeof prisma = prisma,
) {
  if (!vendorId?.trim()) throw new Error('vendorId is required.');
  if (Object.keys(query).some(key => key !== 'vendorId')) throw new Error('Unsupported workflow counts query parameter.');
  const workflows = ['all', ...settlementHistoryWorkflows] as const;
  const counts = await client.$transaction(async tx => {
    const result = {} as Record<typeof workflows[number], number>;
    for (const workflow of workflows) {
      result[workflow] = await tx.settlementApproval.count({ where: { vendorId,
        AND: settlementHistoryFilterWhere({ status: null, periodKey: null, highValueOnly: false },
          workflow === 'all' ? null : workflow),
      } });
    }
    return result;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { ok: true, writesPerformed: false, vendorId, counts };
}

type PeriodMetadataBoundary = { createdAt: string; id: string };
export function buildSettlementPeriodMetadataQuery(vendorId: string, limit: number, boundary: PeriodMetadataBoundary | null = null) {
  // Bind the validated ISO cursor string, including Z: adapter-bound Date values lose
  // the offset before a timestamptz cast and otherwise depend on the session timezone.
  // DateTime columns are UTC timestamp(3) WITHOUT time zone: to_char has no session timezone conversion.
  return Prisma.sql`WITH keyed AS (
    SELECT "id", "createdAt", "scheduledCycleKey", "scheduledPeriodEnd", "scheduledRunDate",
      (COALESCE(NULLIF("scheduledCycleKey", ''), to_char("scheduledPeriodEnd", 'YYYY-MM-DD'),
        to_char("scheduledRunDate", 'YYYY-MM-DD'), to_char("createdAt", 'YYYY-MM'))) COLLATE "C" AS value
    FROM "SettlementApproval" WHERE "vendorId" = ${vendorId}
  ), ranked AS (
    SELECT *, first_value("createdAt") OVER (PARTITION BY value ORDER BY "createdAt" DESC, "id" DESC) AS first_created,
      first_value("id") OVER (PARTITION BY value ORDER BY "createdAt" DESC, "id" DESC) AS first_id,
      row_number() OVER (PARTITION BY value ORDER BY "createdAt" ASC, "id" ASC) AS oldest
    FROM keyed
  ) SELECT value, "id", "createdAt", "scheduledCycleKey", "scheduledPeriodEnd", "scheduledRunDate", first_created, first_id
    FROM ranked WHERE oldest = 1
      ${boundary ? Prisma.sql`AND (first_created < (${boundary.createdAt}::timestamptz AT TIME ZONE 'UTC') OR
        (first_created = (${boundary.createdAt}::timestamptz AT TIME ZONE 'UTC') AND first_id < ${boundary.id}))` : Prisma.empty}
    ORDER BY first_created DESC, first_id DESC LIMIT ${limit + 1}`;
}

export async function listSettlementPeriodMetadata(vendorId: string, query: Record<string, unknown> = {}) {
  if (!vendorId?.trim()) throw new Error('vendorId is required.');
  if (Object.keys(query).some(key => !['vendorId', 'limit', 'cursor'].includes(key)))
    throw new Error('Unsupported period metadata query parameter.');
  const parsed = parseSettlementHistoryQuery(vendorId, { pagination: 'cursor', limit: query.limit });
  let boundary: PeriodMetadataBoundary | null = null;
  if (query.cursor !== undefined) {
    try {
      if (typeof query.cursor !== 'string' || query.cursor.length > 16384 || !/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new Error();
      const raw = Buffer.from(query.cursor, 'base64url').toString('utf8');
      if (Buffer.from(raw).toString('base64url') !== query.cursor) throw new Error();
      const token = JSON.parse(raw);
      if (Object.keys(token).sort().join(',') !== 'createdAt,id,kind,limit,v,vendorId' || token.kind !== 'periods' || token.v !== 1) throw new Error();
      const { kind: _kind, ...legacy } = token;
      const position = parseSettlementHistoryQuery(vendorId, { pagination: 'cursor', limit: parsed.limit,
        cursor: Buffer.from(JSON.stringify(legacy)).toString('base64url') }).cursor!;
      boundary = { createdAt: position.createdAt, id: position.id };
    } catch { throw new Error('Invalid period metadata cursor or Vendor/limit mismatch.'); }
  }
  type Row = { value: string; id: string; createdAt: Date; scheduledCycleKey: string | null;
    scheduledPeriodEnd: Date | null; scheduledRunDate: Date | null; first_created: Date; first_id: string };
  const rows = await prisma.$queryRaw<Row[]>(buildSettlementPeriodMetadataQuery(vendorId, parsed.limit, boundary));
  const page = rows.slice(0, parsed.limit), hasMore = rows.length > parsed.limit, last = page.at(-1);
  return { ok: true, writesPerformed: false, vendorId, periods: page.map(row => ({ value: row.value,
    label: settlementSummaryPeriodLabel({ createdAt: row.createdAt.toISOString(), scheduledCycleKey: row.scheduledCycleKey,
      scheduledPeriodEnd: toIso(row.scheduledPeriodEnd), scheduledRunDate: toIso(row.scheduledRunDate) }),
  })), hasMore, nextCursor: hasMore && last ? Buffer.from(JSON.stringify({ v: 1, kind: 'periods', vendorId,
    limit: parsed.limit, createdAt: last.first_created.toISOString(), id: last.first_id })).toString('base64url') : null };
}

// Full Search is a separately opted-in bounded scan. null hasMore means unknown;
// clients MUST follow nextCursor through MORE_CANDIDATES, including empty pages.
async function searchSettlementHistory(vendorId: string, query: SettlementApprovalListQueryDto): Promise<SettlementApprovalSearchListDto> {
  const { search, searchVendorName, cursor, ...base } = query;
  if (typeof search !== 'string' || search.length > 512 ||
    (searchVendorName !== undefined && (typeof searchVendorName !== 'string' || searchVendorName.length > 512))) {
    throw new Error('search and optional searchVendorName must be strings of at most 512 characters.');
  }
  const term = search.trim().toLowerCase();
  const name = typeof searchVendorName === 'string' ? searchVendorName : '';
  const parsed = parseSettlementHistoryQuery(vendorId, base);
  const binding = { vendorId, search: term, searchVendorName: name, filters: parsed.filters,
    workflow: parsed.workflow, searchId: parsed.searchId, limit: parsed.limit };
  let boundary: SettlementHistoryCursor | null = null;
  if (cursor !== undefined) {
    try {
      if (typeof cursor !== 'string' || cursor.length > 32768 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
      const raw = Buffer.from(cursor, 'base64url').toString('utf8');
      if (Buffer.from(raw).toString('base64url') !== cursor) throw new Error();
      const token = JSON.parse(raw);
      if (Object.keys(token).sort().join(',') !== 'binding,position,v' || token.v !== 5 ||
        JSON.stringify(token.binding) !== JSON.stringify(binding) ||
        Object.keys(token.position).sort().join(',') !== 'createdAt,id') throw new Error();
      const legacy = { v: parsed.searchId ? 4 : parsed.workflow ? 3 : parsed.filtered ? 2 : 1,
        vendorId, limit: parsed.limit, ...token.position,
        ...(parsed.filtered || parsed.workflow || parsed.searchId ? { filters: parsed.filters } : {}),
        ...(parsed.workflow || parsed.searchId ? { workflow: parsed.workflow } : {}),
        ...(parsed.searchId ? { searchId: parsed.searchId } : {}) };
      boundary = parseSettlementHistoryQuery(vendorId, { ...base,
        cursor: Buffer.from(JSON.stringify(legacy)).toString('base64url') }).cursor;
    } catch { throw new Error('Invalid full Search cursor or query/context mismatch.'); }
  }
  const conditions = settlementHistoryFilterWhere(parsed.filters, parsed.workflow);
  if (parsed.searchId) conditions.push({ id: { contains: parsed.searchId.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } });
  const rows = await prisma.settlementApproval.findMany({ where: { vendorId,
    ...(conditions.length ? { AND: conditions } : {}),
    ...(boundary ? { OR: [{ createdAt: { lt: new Date(boundary.createdAt) } },
      { createdAt: new Date(boundary.createdAt), id: { lt: boundary.id } }] } : {}),
  }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 201,
    include: { _count: { select: { lines: true, correctionCreditLines: true, correctionDeductionLines: true } } } });
  const approvals: SettlementApprovalSummaryDto[] = [];
  let scanned = 0, lastScanned: typeof rows[number] | undefined;
  let moreMatches = false;
  for (const row of rows.slice(0, 200)) {
    scanned++; lastScanned = row;
    const summary = mapApprovalSummary(row);
    if (!matchesSettlementSearch(summary, term, name)) continue;
    if (approvals.length === parsed.limit) { moreMatches = true; break; }
    approvals.push(summary);
  }
  const moreCandidates = moreMatches || rows.length > 200;
  // Revisit the unreturned lookahead match; never advance beyond a known result.
  const position = moreMatches ? approvals.at(-1)! : lastScanned;
  const nextCursor = moreCandidates && position ? Buffer.from(JSON.stringify({ v: 5, binding,
    position: { id: position.id, createdAt: typeof position.createdAt === 'string' ? position.createdAt : position.createdAt.toISOString() },
  })).toString('base64url') : null;
  return { ok: true, writesPerformed: false, vendorId, approvals,
    hasMore: moreMatches ? true : moreCandidates ? null : false, nextCursor,
    searchState: moreMatches ? 'MORE_MATCHES' : moreCandidates ? 'MORE_CANDIDATES' : 'EXHAUSTED',
    candidatesScanned: scanned, candidateBatchCount: 1 };
}

export function listSettlementApprovalsForVendor(vendorId: string): Promise<SettlementApprovalListDto>;
export function listSettlementApprovalsForVendor(vendorId: string, query: SettlementApprovalListQueryDto):
  Promise<SettlementApprovalListDto | SettlementApprovalCursorListDto | SettlementApprovalSearchListDto>;
export async function listSettlementApprovalsForVendor(
  vendorId: string, query: SettlementApprovalListQueryDto = {},
): Promise<SettlementApprovalListDto | SettlementApprovalCursorListDto | SettlementApprovalSearchListDto> {
  if (!vendorId?.trim()) {
    throw new Error('vendorId is required.');
  }

  if (query.search !== undefined && query.pagination !== undefined) return searchSettlementHistory(vendorId, query);

  if (query.pagination !== undefined) {
    const { limit, cursor, filters, filtered, workflow, searchId } = parseSettlementHistoryQuery(vendorId, query);
    const conditions = settlementHistoryFilterWhere(filters, workflow);
    // Prisma contains uses LIKE/ILIKE: escape its pattern metacharacters literally.
    if (searchId) conditions.push({ id: { contains: searchId.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } });
    // Value-tuple continuation needs no surviving anchor row. It is a live traversal,
    // not a frozen snapshot: newer inserts appear when the first page is refreshed.
    const rows = await prisma.settlementApproval.findMany({
      where: {
        vendorId,
        ...(conditions.length ? { AND: conditions } : {}),
        ...(cursor ? { OR: [
          { createdAt: { lt: new Date(cursor.createdAt) } },
          { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
        ] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { _count: { select: { lines: true, correctionCreditLines: true, correctionDeductionLines: true } } },
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      ok: true, writesPerformed: false, vendorId, approvals: page.map(mapApprovalSummary), hasMore,
      nextCursor: hasMore && last ? Buffer.from(JSON.stringify({
        v: searchId ? 4 : workflow ? 3 : filtered ? 2 : 1, vendorId, createdAt: last.createdAt.toISOString(), id: last.id, limit,
        ...(filtered || workflow || searchId ? { filters } : {}),
        ...(workflow || searchId ? { workflow } : {}),
        ...(searchId ? { searchId } : {}),
      } satisfies SettlementHistoryCursor)).toString('base64url') : null,
    };
  }

  const approvals = await prisma.settlementApproval.findMany({
    where: {
      vendorId,
    },
    orderBy: {
      createdAt: 'desc',
    },
    take: 20,
    include: {
      _count: {
        select: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
        },
      },
    },
  });

  return {
    ok: true,
    writesPerformed: false,
    vendorId,
    approvals: approvals.map(mapApprovalSummary),
  };
}

export async function getSettlementApprovalAudit(id: string): Promise<SettlementApprovalAuditDto | null> {
  const approval = await getSettlementApproval(id);
  if (!approval) {
    return null;
  }

  return {
    approvalId: approval.id,
    status: approval.status,
    totals: {
      grossSalesMinor: approval.grossSalesMinor,
      refundTotalMinor: approval.refundTotalMinor,
      commissionMinor: approval.commissionMinor,
      commissionVatMinor: approval.commissionVatMinor,
      netPayableMinor: approval.netPayableMinor,
      correctionCreditMinor: approval.correctionCreditMinor,
      correctionDeductionMinor: approval.correctionDeductionMinor,
      currency: 'TRY',
    },
    lines: approval.lines.map((line) => ({
      financeLedgerEntryId: line.financeLedgerEntryId,
      storedSettlementStatus: line.storedSettlementStatus,
      derivedSettlementStatus: line.derivedSettlementStatus,
      payoutStatus: line.payoutStatus,
      eligibilityDecision: line.eligibilityDecision,
      eligibilityReason: line.eligibilityReason,
    })),
  };
}

export const __settlementApprovalTesting = {
  // Retained historical fixtures need a trusted origin without public creator dispatch.
  createHistoricalAdminDraft(input: SettlementApprovalInput) {
    if (process.env.NODE_ENV !== 'test') throw new Error('Historical Admin fixture requires test mode.');
    return createDraftApprovalWithOrigin(input, SettlementDraftCreationOrigin.ADMIN_MANUAL);
  },
  buildApprovalPreview,
  buildLine,
  buildSettlementEligibilityExplanation,
  getExactRefundEvidence,
  resolveSettlementStatus,
};
