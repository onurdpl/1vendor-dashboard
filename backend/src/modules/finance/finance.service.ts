import {getPaymentPreparationGuidance} from './financeOperationalProjection.js';
import {financeHistoryInterval} from './finance-history-pagination.service.js';
import { createHash } from 'node:crypto';
import {historyQuery,historyWindow,referenceMatch} from './finance-history-pagination.service.js';
import {coordinateManualPaymentReference} from './manual-payment-reference.service.js';
import { resolveSettlementFinancialContract, assertHistoricalPayoutFinancialContract } from './settlement-financial-contract.service.js';
import { coordinateFinancialVendor } from './financial-vendor-coordination.service.js';
import { observePostgresOperation, confirmedPostgresAbort, POSTGRES_AUTHORITY_RUNTIME } from '../../db/postgres-operation.js';
import { prisma } from '../../db/prisma.js';
import { FinanceEventType, Prisma } from '@prisma/client';
import {
  auditVendorProfileChanges,
  type VendorProfileAuditActor,
} from '../vendors/vendor-profile-audit-log.service.js';
import {
  calculateVendorPayout,
  DEFAULT_VENDOR_FINANCIAL_PROFILE,
  type ShippingMode,
  type VendorFinanceProfileConfig,
} from './payout-calculator.js';
import type {
  FinanceDashboardDto,
  FinanceDashboardSummaryDto,
  FinanceRecordDto,
  MarkPayoutBatchPaidDto,
  ReturnFinanceRecordsResponseDto,
  PayoutBatchDto,
  PayoutBatchReferenceDto,
  PayoutCalculationDto,
  PreparePayoutBatchDto,
  SettlementDto,
  SplitFinanceSummaryDto,
  VendorFinancialProfileDto,
  VendorFinancialProfileUpdateDto,
  ShippingCostDto,
  ShippingCostInputDto,
} from './finance.types.js';
import { createEventsIdempotently, type CreateFinanceEventInput } from './finance-event.service.js';
import { assertFinancialCorrectionCreditSource } from './financial-correction-credit-consumption.service.js';
import { assertFinancialCorrectionDeductionSource } from './financial-correction-deduction-consumption.service.js';
import { assertApprovedDeductionCoverage, getActiveApprovedDeductionCoverages } from './financial-correction-approved-deduction-consumption.service.js';
import { logDashboardTiming, startDashboardTimer, withDashboardTiming } from '../../lib/dashboard-timing.js';
import { hasApprovedOpenReturnHold } from './settlement-return-hold.service.js';
import {
  DEFAULT_SETTLEMENT_DELAY_DAYS,
  evaluateSaleSettlementDelay,
  normalizeSettlementDelayDays,
} from './settlement-delay-eligibility.service.js';
import {
  POST_APPROVAL_REFUND_ADJUSTMENT_REQUIRED_REASON,
  REFUND_EVIDENCE_UNVERIFIED_REASON,
  calculateRefundOffsetAmounts,
  classifyPostApprovalRefundRisk,
  getUnsettledRefundOffsetEligibility,
  type PostApprovalRefundRisk,
  type RefundOffsetSaleLedgerSnapshot,
} from './refund-offset.service.js';
import {
  calculateVendorDebtOffset,
  createVendorDebtOffsetForPayoutBatch,
  getVendorBalanceSummary,
} from './vendor-balance.service.js';
import { mapLinkedSettlementRefundAdjustments } from './settlement-refund-adjustment.service.js';
import { mapFinanceRecords } from './finance-search-record.js';
import { matchesFinanceLegacyReferences, type FinanceLegacyReference, getFinanceSearchableText, getPayoutActivityStatusLabel, getVendorFinanceScenario } from './financePresentation.js';
import {
  activeFinanceLedgerWhere,
  assertLedgerActiveForMoneyMovement,
  isLedgerVoided,
} from './active-ledger-policy.service.js';
import { findBlockingFinanceIntegrityAlerts } from './finance-integrity-alert.service.js';
import { parseAdminDeclaredEftTime } from './manual-eft-attestation.js';
import { classifyR1EftRefundTiming } from './r1-eft-refund-timing.service.js';
import { reserveVerifiedPayoutOffsetsInTransaction } from './payout-offset-reservation.service.js';
import { lockAvailableRefundAdjustmentAuthority } from './refund-adjustment-authority.service.js';
import { assertR1PayoutMonetaryAuthority } from './payout-offset-lifecycle.service.js';
import { proveR1ClaimCoveredRefunds, proveR1MissedRefundsForSentEft, type R1MissedRefundProof } from './payout-offset-missed-refund.service.js';
import { finalizeR1PayoutOffsetClaimsInTransaction } from './payout-offset-finalization.service.js';
import { reconcilePayoutOffsetAuthority, reconcilePayoutOffsetAuthorityInTransaction } from './payout-offset-authority-diagnostics.service.js';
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

const ACTIVE_PAYOUT_BATCH_STATUSES = ['DRAFT', 'REVIEW', 'APPROVED', 'EXECUTION_PENDING', 'PAID', 'PAID_PLACEHOLDER', 'CASHLESS_COMPLETED'] as const;
const PAYOUT_BATCH_REVISION_REQUIRED_MESSAGE =
  'Payout batch requires revision because financial facts changed after batch creation.';
const REFUND_OFFSET_REQUIRED_BEFORE_PAYOUT_REASON = 'Refund offset required before payout.';
const APPROVED_SETTLEMENT_SNAPSHOT_REQUIRED_REASON =
  'Approved settlement snapshot is required before payout batch preparation.';
const DEFAULT_SETTLEMENT_FREQUENCY_TYPE = 'WEEKLY' as const;
const DEFAULT_WEEKLY_SETTLEMENT_DAY = 'WEDNESDAY' as const;
const SUPPORTED_SETTLEMENT_FREQUENCY_TYPES = new Set(['WEEKLY', 'BIWEEKLY']);
const SUPPORTED_SETTLEMENT_WEEKDAYS = new Set(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY']);

type FinanceDbClient = Pick<
  Prisma.TransactionClient,
  '$queryRaw' | 'payoutBatch' | 'payoutBatchLine' | 'settlementApprovalLine' | 'vendorBalanceEvent' | 'financeIntegrityAlert' | 'financialCorrectionCreditPayoutLine' |
  'financialCorrectionDeductionPayoutLine' | 'financialCorrectionApprovedDeductionPayoutLine' |
  'financialCorrectionApprovedDeductionCoverage'
>;
type SettlementCommissionInvoiceReviewSnapshot = {
  id?: string | null;
  status?: string | null;
  invoiceNo?: string | null;
  providerUuid?: string | null;
};
type SettlementApprovalReviewSnapshot = {
  id?: string | null;
  status?: string | null;
  commissionInvoices?: SettlementCommissionInvoiceReviewSnapshot[] | null;
};
type SettlementApprovalLineReviewSnapshot = {
  settlementApproval?: SettlementApprovalReviewSnapshot | null;
};
const splitFinanceEventSelect = {
  id: true,
  sourceAllocationId: true,
  childAllocationId: true,
  reason: true,
  createdAt: true,
  sourceFinanceLedgerEntryId: true,
  remainingFinanceLedgerEntryId: true,
  childFinanceLedgerEntryId: true,
} satisfies Prisma.AllocationSplitEventSelect;
type SplitFinanceEventSnapshot = Prisma.AllocationSplitEventGetPayload<{ select: typeof splitFinanceEventSelect }>;
type SplitFinanceLedgerSnapshot = {
  id: string;
  entryType?: string | null;
  vendorAllocation?: {
    allocationStatus?: string | null;
    cancelRefundReviewStatus?: string | null;
    refundRecords?: Array<{ id?: string | null; sourceShopifyRefundId?: string | null; amount?: unknown }>;
    outboundShopifyRefundAttempts?: Array<{
      status?: string | null;
      resolvedAt?: Date | null;
      mutationResponseJson?: Prisma.JsonValue | null;
    }>;
  } | null;
  sourceAllocationSplitEvents?: SplitFinanceEventSnapshot[];
  remainingAllocationSplitEvents?: SplitFinanceEventSnapshot[];
  childAllocationSplitEvents?: SplitFinanceEventSnapshot[];
};

export type PayoutBatchTransitionBlockerCode =
  | 'refund_arrived_after_batch_creation'
  | 'refund_offset_required_before_payout'
  | 'payout_amount_changed_since_batch_creation'
  | 'approved_return_hold_active'
  | 'cancel_refund_review_active'
  | 'vendor_blocked_finance_hold_active'
  | 'customer_cancellation_pending'
  | 'finance_integrity_alert_open'
  | 'ledger_row_voided'
  | 'ledger_row_paid'
  | 'full_order_cancelled'
  | 'approved_settlement_snapshot_required'
  | 'settlement_approval_line_missing'
  | 'settlement_approval_line_ambiguous'
  | 'settlement_approval_not_approved'
  | 'settlement_approval_scope_mismatch'
  | 'settlement_approval_line_ledger_mismatch'
  | 'settlement_approval_line_membership_conflict'
  | 'correction_credit_source_changed'
  | 'correction_deduction_source_changed'
  | 'correction_credit_membership_conflict'
  | 'ledger_row_no_longer_eligible'
  | 'ledger_row_missing';

export type PayoutBatchTransitionBlocker = {
  code: PayoutBatchTransitionBlockerCode;
  reason: string;
  payoutBatchLineId: string;
  financeLedgerEntryId: string | null;
  metadata?: Record<string, unknown>;
};

export class PayoutBatchTransitionRevalidationError extends Error {
  blockers: PayoutBatchTransitionBlocker[];

  constructor(blockers: PayoutBatchTransitionBlocker[]) {
    super(PAYOUT_BATCH_REVISION_REQUIRED_MESSAGE);
    this.name = 'PayoutBatchTransitionRevalidationError';
    this.blockers = blockers;
  }
}

function toAmountString(value: number) {
  return value.toFixed(2);
}

function toNumber(value: unknown) {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function toMinorUnits(value: unknown) {
  return Math.round(toNumber(value) * 100);
}

function toPercentString(value: number) {
  return value.toFixed(2);
}

function normalizeType(entryType: string) {
  return entryType.trim().toLowerCase();
}

function mapStatus(status: string) {
  return status.trim().toLowerCase();
}

function toIso(value: Date | null | undefined) {
  return value ? value.toISOString() : null;
}

function mapPayoutBatchStatus(status: string) {
  return status.trim().toLowerCase() as PayoutBatchDto['status'];
}

function normalizeFinanceToken(value: string | null | undefined) {
  return value?.trim().toUpperCase() ?? '';
}

function hasPostRefundFulfillmentCheckPassed(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const mutationResponse = value as Record<string, unknown>;
  const postCheck = mutationResponse.postRefundFulfillmentCheck;
  if (!postCheck || typeof postCheck !== 'object' || Array.isArray(postCheck)) {
    return false;
  }
  return normalizeFinanceToken((postCheck as Record<string, unknown>).status as string | null | undefined) === 'PASSED';
}

function isRefundedSplitChildSaleBasis(entry: SplitFinanceLedgerSnapshot) {
  const allocation = entry.vendorAllocation;
  if (
    normalizeType(entry.entryType ?? '') !== 'sale' ||
    !entry.childAllocationSplitEvents?.length ||
    normalizeFinanceToken(allocation?.allocationStatus) !== 'VENDOR_BLOCKED' ||
    normalizeFinanceToken(allocation?.cancelRefundReviewStatus) !== 'RESOLVED' ||
    !(allocation?.refundRecords?.length ?? 0)
  ) {
    return false;
  }

  return (allocation?.outboundShopifyRefundAttempts ?? []).some((attempt) =>
    normalizeFinanceToken(attempt.status) === 'RESOLVED' &&
    Boolean(attempt.resolvedAt) &&
    hasPostRefundFulfillmentCheckPassed(attempt.mutationResponseJson)
  );
}

function mapSplitFinanceSummary(entry: SplitFinanceLedgerSnapshot): SplitFinanceSummaryDto | null {
  const sourceEvent = entry.sourceAllocationSplitEvents?.[0] ?? null;
  const remainingEvent = entry.remainingAllocationSplitEvents?.[0] ?? null;
  const childEvent = entry.childAllocationSplitEvents?.[0] ?? null;
  const event = childEvent ?? remainingEvent ?? sourceEvent;
  if (!event) {
    return null;
  }

  return {
    splitEventId: event.id,
    sourceAllocationId: event.sourceAllocationId,
    childAllocationId: event.childAllocationId,
    sourceFinanceLedgerEntryId: event.sourceFinanceLedgerEntryId ?? null,
    remainingFinanceLedgerEntryId: event.remainingFinanceLedgerEntryId ?? null,
    childFinanceLedgerEntryId: event.childFinanceLedgerEntryId ?? null,
    lineageRole: childEvent ? 'child' : 'source',
    splitReason: event.reason,
    splitCreatedAt: event.createdAt.toISOString(),
    ...(isRefundedSplitChildSaleBasis(entry)
      ? {
          refundedChildSaleBasis: true,
          refundOffsetStatus: 'settlement_review_pending' as const,
        }
      : {}),
  };
}

function normalizeApprovalStatus(status: string | null | undefined) {
  const normalized = mapStatus(status ?? '');
  return normalized === 'draft' || normalized === 'approved' ? normalized : null;
}

function isActiveSettlementApprovalLine(line: SettlementApprovalLineReviewSnapshot) {
  return normalizeApprovalStatus(line.settlementApproval?.status) !== null;
}

function getActiveSettlementReview(entry: {
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
}): SettlementDto['review'] {
  const activeLines = (entry.settlementApprovalLines ?? [])
    .filter(isActiveSettlementApprovalLine)
    .sort((left, right) => {
      const leftStatus = normalizeApprovalStatus(left.settlementApproval?.status);
      const rightStatus = normalizeApprovalStatus(right.settlementApproval?.status);
      if (leftStatus === rightStatus) {
        return 0;
      }
      return leftStatus === 'approved' ? -1 : 1;
    });
  const approval = activeLines[0]?.settlementApproval ?? null;
  const approvalStatus = normalizeApprovalStatus(approval?.status);
  if (!approval?.id || !approvalStatus) {
    return null;
  }
  const commissionInvoice =
    (approval.commissionInvoices ?? []).find((invoice) => mapStatus(invoice.status ?? '') !== 'cancelled') ?? null;

  return {
    approvalId: approval.id,
    approvalStatus,
    commissionInvoiceId: commissionInvoice?.id ?? null,
    commissionInvoiceStatus: commissionInvoice?.status ? mapStatus(commissionInvoice.status) : null,
    invoiceNo: commissionInvoice?.invoiceNo ?? null,
    providerUuid: commissionInvoice?.providerUuid ?? null,
  };
}

function hasActiveSettlementReview(entry: {
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
}) {
  return getActiveSettlementReview(entry) !== null;
}

function hasDraftSettlementReview(entry: {
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
}) {
  return getActiveSettlementReview(entry)?.approvalStatus === 'draft';
}

function hasApprovedSettlementSnapshot(entry: {
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
}) {
  return (entry.settlementApprovalLines ?? []).some(
    (line) => normalizeApprovalStatus(line.settlementApproval?.status) === 'approved',
  );
}

function getSettlementReviewNote(review: NonNullable<SettlementDto['review']>) {
  if (review.commissionInvoiceStatus === 'created') {
    return 'Settlement approval is locked and the Logo commission invoice has been created.';
  }
  if (review.approvalStatus === 'approved') {
    return 'Settlement approval is locked for invoice and payout workflow.';
  }
  return 'Settlement row is locked in a draft settlement approval.';
}

function mapShippingMode(mode: string): ShippingMode {
  const normalized = mode.trim().toLowerCase();
  if (normalized === 'fixed') {
    return 'fixed';
  }
  if (normalized === 'external_provider') {
    return 'external_provider';
  }
  return 'disabled';
}

function mapSettlementFrequencyType(value: unknown): VendorFinancialProfileDto['settlementFrequencyType'] {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (normalized === 'BIWEEKLY') {
    return normalized;
  }
  return DEFAULT_SETTLEMENT_FREQUENCY_TYPE;
}

function mapSettlementWeekday(value: unknown): VendorFinancialProfileDto['weeklySettlementDay'] {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (SUPPORTED_SETTLEMENT_WEEKDAYS.has(normalized)) {
    return normalized as VendorFinancialProfileDto['weeklySettlementDay'];
  }
  return DEFAULT_WEEKLY_SETTLEMENT_DAY;
}

function mapProfile(profile: {
  vendorId: string;
  commissionPercent: unknown;
  commissionVatPercent: unknown;
  deductShippingEnabled: boolean;
  shippingMode: string;
  fixedShippingFee: unknown;
  settlementDelayDays?: unknown;
  settlementFrequencyType?: unknown;
  weeklySettlementDay?: unknown;
  autoSettlementDraftEnabled?: boolean;
  autoSettlementApproveEnabled?: boolean;
  autoSettlementInvoiceEnabled?: boolean;
  active: boolean;
} | null, vendorId: string): VendorFinancialProfileDto {
  const config = profile
    ? {
        commissionPercent: toNumber(profile.commissionPercent),
        commissionVatPercent: toNumber(profile.commissionVatPercent),
        deductShippingEnabled: profile.deductShippingEnabled,
        shippingMode: mapShippingMode(profile.shippingMode),
        fixedShippingFee: profile.fixedShippingFee === null ? null : toNumber(profile.fixedShippingFee),
        settlementDelayDays: normalizeSettlementDelayDays(profile.settlementDelayDays),
        settlementFrequencyType: mapSettlementFrequencyType(profile.settlementFrequencyType),
        weeklySettlementDay: mapSettlementWeekday(profile.weeklySettlementDay),
        autoSettlementDraftEnabled: profile.autoSettlementDraftEnabled ?? false,
        autoSettlementApproveEnabled: profile.autoSettlementApproveEnabled ?? false,
        autoSettlementInvoiceEnabled: profile.autoSettlementInvoiceEnabled ?? false,
        active: profile.active,
        source: 'configured' as const,
      }
    : {
        ...DEFAULT_VENDOR_FINANCIAL_PROFILE,
        settlementFrequencyType: DEFAULT_SETTLEMENT_FREQUENCY_TYPE,
        weeklySettlementDay: DEFAULT_WEEKLY_SETTLEMENT_DAY,
        autoSettlementDraftEnabled: false,
        autoSettlementApproveEnabled: false,
        autoSettlementInvoiceEnabled: false,
        active: true,
        source: 'default' as const,
      };

  return {
    vendorId: profile?.vendorId ?? vendorId,
    commissionPercent: toPercentString(config.commissionPercent),
    commissionVatPercent: toPercentString(config.commissionVatPercent),
    deductShippingEnabled: config.deductShippingEnabled,
    shippingMode: config.shippingMode,
    fixedShippingFee: config.fixedShippingFee === null ? null : toAmountString(config.fixedShippingFee),
    settlementDelayDays: config.settlementDelayDays,
    settlementFrequencyType: config.settlementFrequencyType,
    weeklySettlementDay: config.weeklySettlementDay,
    autoSettlementDraftEnabled: config.autoSettlementDraftEnabled,
    autoSettlementApproveEnabled: config.autoSettlementApproveEnabled,
    autoSettlementInvoiceEnabled: config.autoSettlementInvoiceEnabled,
    active: config.active,
    source: config.source,
  };
}

function profileToCalculationConfig(profile: VendorFinancialProfileDto): VendorFinanceProfileConfig {
  return {
    commissionPercent: toNumber(profile.commissionPercent),
    commissionVatPercent: toNumber(profile.commissionVatPercent),
    deductShippingEnabled: profile.deductShippingEnabled,
    shippingMode: profile.shippingMode,
    fixedShippingFee: profile.fixedShippingFee === null ? null : toNumber(profile.fixedShippingFee),
    settlementDelayDays: profile.settlementDelayDays,
  };
}

type CalculationProfile = VendorFinanceProfileConfig & {
  source: 'snapshot' | 'current' | 'default';
};

function entrySnapshotToCalculationProfile(entry: {
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  deductShippingEnabledSnapshot?: boolean | null;
  shippingModeSnapshot?: string | null;
  fixedShippingFeeSnapshot?: unknown;
  shippingCostSnapshot?: unknown;
  shippingVatAmountSnapshot?: unknown;
  shippingCostSourceSnapshot?: string | null;
  shippingCostProviderSnapshot?: string | null;
  settlementDelayDaysSnapshot?: unknown;
}): CalculationProfile | null {
  if (entry.commissionPercentSnapshot === null || entry.commissionPercentSnapshot === undefined) {
    return null;
  }

  return {
    commissionPercent: toNumber(entry.commissionPercentSnapshot),
    commissionVatPercent: toNumber(entry.commissionVatPercentSnapshot),
    deductShippingEnabled: entry.deductShippingEnabledSnapshot ?? false,
    shippingMode: mapShippingMode(entry.shippingModeSnapshot ?? 'disabled'),
    fixedShippingFee:
      entry.fixedShippingFeeSnapshot === null || entry.fixedShippingFeeSnapshot === undefined
        ? null
        : toNumber(entry.fixedShippingFeeSnapshot),
    externalProviderShippingCost:
      entry.shippingCostSnapshot === null || entry.shippingCostSnapshot === undefined
        ? null
        : toNumber(entry.shippingCostSnapshot),
    externalProviderShippingVatAmount:
      entry.shippingVatAmountSnapshot === null || entry.shippingVatAmountSnapshot === undefined
        ? null
        : toNumber(entry.shippingVatAmountSnapshot),
    shippingCostSource: entry.shippingCostSourceSnapshot ?? null,
    shippingCostProvider: entry.shippingCostProviderSnapshot ?? null,
    settlementDelayDays: normalizeSettlementDelayDays(entry.settlementDelayDaysSnapshot),
    source: 'snapshot',
  };
}

function resolveCalculationProfile(
  entry: {
    commissionPercentSnapshot?: unknown;
    commissionVatPercentSnapshot?: unknown;
    deductShippingEnabledSnapshot?: boolean | null;
    shippingModeSnapshot?: string | null;
    fixedShippingFeeSnapshot?: unknown;
    shippingCostSnapshot?: unknown;
    shippingVatAmountSnapshot?: unknown;
    shippingCostSourceSnapshot?: string | null;
    shippingCostProviderSnapshot?: string | null;
    settlementDelayDaysSnapshot?: unknown;
  },
  activeProfile: VendorFinancialProfileDto,
): CalculationProfile {
  const snapshotProfile = entrySnapshotToCalculationProfile(entry);
  if (snapshotProfile) {
    return snapshotProfile;
  }

  return {
    ...profileToCalculationConfig(activeProfile),
    source: activeProfile.source === 'configured' ? 'current' : 'default',
  };
}

function isFulfilledForShipping(allocation: {
  allocationStatus?: string;
  fulfillmentStatus?: string | null;
  shippingStatus?: string | null;
  fulfillment?: { fulfilledAt: Date | null } | null;
} | null | undefined) {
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

type FinanceSummaryCalculationEntry = {
  entryType: string;
  amount: unknown;
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  deductShippingEnabledSnapshot?: boolean | null;
  shippingModeSnapshot?: string | null;
  fixedShippingFeeSnapshot?: unknown;
  shippingCostSnapshot?: unknown;
  shippingVatAmountSnapshot?: unknown;
  shippingCostSourceSnapshot?: string | null;
  shippingCostProviderSnapshot?: string | null;
  vendorAllocation?: {
    allocationStatus?: string;
    cancelRefundReviewStatus?: string | null;
    fulfillmentStatus?: string | null;
    shippingStatus?: string | null;
    order?: { cancelledAt?: Date | string | null } | null;
    fulfillment?: { fulfilledAt: Date | null } | null;
  } | null;
};

function calculateFinanceSummaryAmounts(
  summaryEntries: FinanceSummaryCalculationEntry[],
  profile: VendorFinancialProfileDto,
) {
  const grossSales = summaryEntries
    .filter((entry) => normalizeType(entry.entryType) === 'sale')
    .reduce((sum, entry) => sum + toNumber(entry.amount), 0);
  const refunds = summaryEntries
    .filter((entry) => normalizeType(entry.entryType) === 'refund')
    .reduce((sum, entry) => sum + toNumber(entry.amount), 0);
  const netRevenue = grossSales - refunds;
  const saleSummary = summaryEntries
    .filter((entry) => normalizeType(entry.entryType) === 'sale')
    .reduce(
      (summary, entry) => {
        const entryProfile = resolveCalculationProfile(entry, profile);
        const calculation = calculateVendorPayout({
          grossAmount: toNumber(entry.amount),
          refundAmount: 0,
          fulfilled: isFulfilledForShipping(entry.vendorAllocation),
          profile: entryProfile,
        });

        return {
          platformFee: summary.platformFee + calculation.commission,
          commissionVat: summary.commissionVat + calculation.commissionVat,
          shippingDeductions: summary.shippingDeductions + calculation.shippingDeduction,
        };
      },
      {
        platformFee: 0,
        commissionVat: 0,
        shippingDeductions: 0,
      },
    );
  const platformFee = saleSummary.platformFee;
  const commissionVat = saleSummary.commissionVat;
  const shippingDeductions = saleSummary.shippingDeductions;
  const payoutEstimate = grossSales - platformFee - commissionVat - shippingDeductions - refunds;

  return {
    grossSales,
    refunds,
    netRevenue,
    platformFee,
    commissionVat,
    shippingDeductions,
    payoutEstimate,
  };
}

function mapCalculation(
  calculation: ReturnType<typeof calculateVendorPayout>,
  profile: CalculationProfile,
  entry: {
    shippingCostSnapshot?: unknown;
    shippingVatAmountSnapshot?: unknown;
    shippingCostProviderSnapshot?: string | null;
  },
  fulfilled: boolean,
): PayoutCalculationDto {
  const hasShippingCostSnapshot = entry.shippingCostSnapshot !== null && entry.shippingCostSnapshot !== undefined;
  return {
    grossAmount: toAmountString(calculation.grossAmount),
    commission: toAmountString(calculation.commission),
    commissionVat: toAmountString(calculation.commissionVat),
    shippingDeduction: toAmountString(calculation.shippingDeduction),
    shippingVatAmount: toAmountString(calculation.shippingVatAmount),
    shippingDeductionSource: calculation.shippingDeductionSource,
    shippingCostProvider: calculation.shippingCostProvider,
    shippingCostSnapshot: hasShippingCostSnapshot ? toAmountString(toNumber(entry.shippingCostSnapshot)) : null,
    shippingCostStatus:
      hasShippingCostSnapshot
        ? 'snapshot'
        : fulfilled && profile.deductShippingEnabled && profile.shippingMode === 'external_provider'
          ? 'pending_provider_cost'
          : 'not_applicable',
    refundImpact: toAmountString(calculation.refundImpact),
    estimatedPayout: toAmountString(calculation.estimatedPayout),
    shippingApplied: calculation.shippingApplied,
    shippingMode: calculation.shippingMode,
    profileSource: profile.source,
    commissionPercent: toPercentString(profile.commissionPercent),
    commissionVatPercent: toPercentString(profile.commissionVatPercent),
  };
}

function mapShippingCost(cost: {
  id: string;
  vendorId: string;
  allocationId: string;
  sourceShopifyOrderId: string;
  sourceShopifyFulfillmentId: string | null;
  providerName: string;
  providerReference: string | null;
  shippingCost: unknown;
  shippingVatAmount: unknown;
  currency: string;
  status: string;
  sourceType: string;
  createdAt: Date;
  updatedAt: Date;
}): ShippingCostDto {
  return {
    id: cost.id,
    vendorId: cost.vendorId,
    allocationId: cost.allocationId,
    sourceShopifyOrderId: cost.sourceShopifyOrderId,
    sourceShopifyFulfillmentId: cost.sourceShopifyFulfillmentId,
    providerName: cost.providerName,
    providerReference: cost.providerReference,
    shippingCost: toAmountString(toNumber(cost.shippingCost)),
    shippingVatAmount: cost.shippingVatAmount === null ? null : toAmountString(toNumber(cost.shippingVatAmount)),
    currency: cost.currency,
    status: cost.status.trim().toLowerCase() as ShippingCostDto['status'],
    sourceType: cost.sourceType.trim().toLowerCase() as ShippingCostDto['sourceType'],
    createdAt: cost.createdAt.toISOString(),
    updatedAt: cost.updatedAt.toISOString(),
  };
}

type FinanceRefundLedger = RefundOffsetSaleLedgerSnapshot & {
  vendorId?: string | null;
  refundAdjustments?: Array<{
    status: string;
    remainingAmountMinor: number;
  }>;
  refundEvidenceSnapshot?: {
    refundFinanceLedgerEntryId: string;
    refundRecordId: string;
    sourceShopifyRefundId: string;
    vendorAllocationId: string;
    historicalEconomicVendorId: string;
    historicalSaleFinanceLedgerEntryId: string;
  } | null;
};

type FinanceRefundAllocation = {
  id?: string | null;
  refundRecords?: Array<{ id?: string | null; sourceShopifyRefundId?: string | null; amount?: unknown }>;
  financeEntries?: FinanceRefundLedger[];
};

function resolveExactRefundEvidence(allocation: FinanceRefundAllocation | null | undefined, ledger: FinanceRefundLedger) {
  const evidence = ledger.refundEvidenceSnapshot;
  if (!allocation?.id || !ledger.id || !ledger.vendorId || !evidence ||
      evidence.refundFinanceLedgerEntryId !== ledger.id ||
      evidence.vendorAllocationId !== allocation.id ||
      evidence.historicalEconomicVendorId !== ledger.vendorId) {
    return null;
  }
  const record = allocation.refundRecords?.find((refund) => refund.id === evidence.refundRecordId);
  const sale = allocation.financeEntries?.find((entry) =>
    entry.id === evidence.historicalSaleFinanceLedgerEntryId && normalizeType(entry.entryType ?? '') === 'sale');
  if (!record || record.sourceShopifyRefundId !== evidence.sourceShopifyRefundId || !sale ||
      sale.vendorId !== ledger.vendorId) {
    return null;
  }
  return { record, sale };
}

function mapRelatedReferences(record: {
  id: string;
  entryType: string;
  vendorAllocation: {
    id: string;
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber: string;
    returnRecords: Array<{ id: string }>;
    refundRecords: Array<{ id: string; sourceShopifyRefundId: string; amount?: unknown }>;
    financeEntries?: FinanceRefundLedger[];
  } | null;
}) {
  const relatedOrderId = record.vendorAllocation?.sourceShopifyOrderId ?? null;
  const relatedOrderNumber = record.vendorAllocation?.sourceShopifyOrderNumber ?? null;
  const relatedReturnId = record.vendorAllocation?.returnRecords?.[0]?.id ?? null;
  const refunds = record.vendorAllocation?.refundRecords ?? [];
  const exactRefund = normalizeType(record.entryType) === 'refund'
    ? resolveExactRefundEvidence(record.vendorAllocation,
      record.vendorAllocation?.financeEntries?.find((entry) => entry.id === record.id) ?? {})?.record
    : null;
  const relatedRefundId = normalizeType(record.entryType) === 'refund'
    ? exactRefund?.sourceShopifyRefundId ?? null
    : refunds.length === 1 ? refunds[0]?.sourceShopifyRefundId ?? refunds[0]?.id ?? null : null;

  return {
    relatedOrderId,
    relatedOrderNumber,
    relatedReturnId,
    relatedRefundId,
  };
}

function sumRefundImpact(refundRecords: Array<{ amount?: unknown }> | undefined) {
  return (refundRecords ?? []).reduce((sum, refundRecord) => sum + toNumber(refundRecord.amount), 0);
}

function getRelatedSaleLedgerEntry(entry: {
  id?: string | null;
  entryType?: string | null;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  vendorAllocation?: {
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
  } | null;
}) {
  if (normalizeType(entry.entryType ?? '') === 'sale') {
    return entry;
  }

  return entry.vendorAllocation?.financeEntries?.find((ledgerEntry) =>
    normalizeType(ledgerEntry.entryType ?? '') === 'sale' && ledgerEntry.id !== entry.id
  ) ?? null;
}

function getRefundOffsetEligibility(entry: {
  id?: string | null;
  entryType?: string | null;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  vendorAllocation?: {
    refundRecords?: Array<{ id?: string | null; sourceShopifyRefundId?: string | null; amount?: unknown }>;
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
  } | null;
}) {
  const exact = resolveExactRefundEvidence(entry.vendorAllocation,
    entry.vendorAllocation?.financeEntries?.find((ledger) => ledger.id === entry.id) ?? {});
  return getUnsettledRefundOffsetEligibility({
    refundRecord: exact?.record ?? null,
    relatedSaleLedgerEntry: exact?.sale ?? null,
  });
}

function getPostApprovalRefundRisk(entry: {
  id?: string | null;
  entryType?: string | null;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  vendorAllocation?: {
    id?: string | null;
    refundRecords?: Array<{ id?: string | null; sourceShopifyRefundId?: string | null; amount?: unknown }>;
    financeEntries?: FinanceRefundLedger[];
  } | null;
}): PostApprovalRefundRisk {
  const type = normalizeType(entry.entryType ?? '');
  if (type !== 'sale' && type !== 'refund') return { state: 'none', reason: null };
  const allocation = entry.vendorAllocation;
  const refundLedgers = (allocation?.financeEntries ?? []).filter((ledger) =>
    normalizeType(ledger.entryType ?? '') === 'refund');
  const resolved = refundLedgers.map((ledger) => ({ ledger, exact: resolveExactRefundEvidence(allocation, ledger) }));
  if (resolved.some(({ exact }) => !exact)) {
    return { state: 'evidence_unverified', reason: REFUND_EVIDENCE_UNVERIFIED_REASON };
  }
  const representedRecords = new Set(resolved.map(({ exact }) => exact!.record.id));
  if (type === 'sale' && (allocation?.refundRecords ?? []).some((record) =>
    !record.id || !representedRecords.has(record.id))) {
    return { state: 'evidence_unverified', reason: REFUND_EVIDENCE_UNVERIFIED_REASON };
  }
  const relevant = type === 'refund'
    ? resolved.filter(({ ledger }) => ledger.id === entry.id)
    : resolved.filter(({ exact }) => exact!.sale.id === entry.id);
  if (relevant.length === 0) {
    return type === 'refund'
      ? { state: 'evidence_unverified', reason: REFUND_EVIDENCE_UNVERIFIED_REASON }
      : { state: 'none', reason: null };
  }
  const risks: PostApprovalRefundRisk[] = [];
  for (const { ledger, exact } of relevant) {
    const adjustment = ledger.refundAdjustments?.[0];
    if (adjustment && (
      (adjustment.status === 'APPLIED' && adjustment.remainingAmountMinor !== 0) ||
      (['PENDING', 'PARTIALLY_APPLIED'].includes(adjustment.status) && adjustment.remainingAmountMinor <= 0)
    )) {
      return { state: 'evidence_unverified', reason: REFUND_EVIDENCE_UNVERIFIED_REASON };
    }
    if (adjustment && ['PENDING', 'PARTIALLY_APPLIED'].includes(adjustment.status) &&
        adjustment.remainingAmountMinor > 0) {
      risks.push({ state: 'approved_settlement_adjustment_required',
        reason: POST_APPROVAL_REFUND_ADJUSTMENT_REQUIRED_REASON });
      continue;
    }
    risks.push(classifyPostApprovalRefundRisk({
      refundRecord: exact!.record,
      relatedSaleLedgerEntry: exact!.sale,
      refundLedgerEntry: ledger,
    }));
  }
  return risks.find((risk) => risk.state === 'approved_settlement_adjustment_required') ??
    risks.find((risk) => risk.state === 'already_paid_requires_vendor_debt') ??
    risks.find((risk) => risk.state === 'unsettled_offset_eligible') ??
    { state: 'none', reason: null };
}

function isBlockingPostApprovalRefundRisk(risk: PostApprovalRefundRisk) {
  return risk.state === 'approved_settlement_adjustment_required' || risk.state === 'evidence_unverified';
}

function resolveRefundCommissionSnapshot(entry: {
  commissionPercentSnapshot?: unknown;
  commissionVatPercentSnapshot?: unknown;
  vendorAllocation?: {
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
  } | null;
}) {
  const relatedSale = getRelatedSaleLedgerEntry(entry);
  return {
    commissionPercentSnapshot: entry.commissionPercentSnapshot ?? relatedSale?.commissionPercentSnapshot ?? null,
    commissionVatPercentSnapshot: entry.commissionVatPercentSnapshot ?? relatedSale?.commissionVatPercentSnapshot ?? null,
  };
}

function normalizeSettlementStatus(status: string | null | undefined): SettlementDto['status'] {
  const normalized = status?.trim().toLowerCase() ?? 'pending';
  if (
    normalized === 'accruing' ||
    normalized === 'payable' ||
    normalized === 'partially_refunded' ||
    normalized === 'held' ||
    normalized === 'settled' ||
    normalized === 'cashless_completed' ||
    normalized === 'disputed'
  ) {
    return normalized;
  }
  return 'pending';
}

type SaleDeliveryAuthoritySnapshot = {
  id?: string | null;
  outboundMethodSnapshot?: string | null;
  outboundIntegrationProviderSnapshot?: string | null;
  deliveredObservation?: {
    vendorAllocationId: string;
    outboundMethod: string;
    outboundIntegrationProvider: string | null;
    firstObservedDeliveredAt: Date;
  } | null;
};

export function getSettlementStatus(entry: {
  id?: string | null;
  entryType: string;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  settlementDelayDaysSnapshot?: unknown;
  vendorAllocation?: ({
    allocationStatus?: string;
    cancelRefundReviewStatus?: string | null;
    fulfillmentStatus?: string | null;
    shippingStatus?: string | null;
    order?: { cancelledAt?: Date | string | null } | null;
    fulfillment?: { fulfilledAt: Date | null; shipmentUpdatedAt?: Date | null } | null;
    refundRecords?: Array<{ amount?: unknown }>;
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
    returnRecords?: Array<{
      status?: string | null;
      returnLifecycleStatus?: string | null;
      sourceShopifyRefundId?: string | null;
    }>;
  } & CustomerCancellationFinanceHoldSnapshot & SaleDeliveryAuthoritySnapshot) | null;
}): SettlementDto['status'] {
  const type = normalizeType(entry.entryType);
  const payoutStatus = mapStatus(entry.payoutStatus ?? '');
  if (payoutStatus === 'paid') {
    return 'settled';
  }
  if (payoutStatus === 'cashless_completed') {
    return 'cashless_completed';
  }
  if (isBlockingPostApprovalRefundRisk(getPostApprovalRefundRisk(entry))) {
    return 'held';
  }
  if (isFullOrderCancelled(entry.vendorAllocation?.order)) {
    return 'held';
  }
  if (type === 'refund' && getRefundOffsetEligibility(entry).eligible) {
    return 'partially_refunded';
  }
  if (payoutStatus === 'hold') {
    return 'held';
  }
  if (hasActiveVendorBlockedFinanceHold(entry.vendorAllocation)) {
    return 'held';
  }
  if (hasActiveCustomerCancellationFinanceHold(entry.vendorAllocation)) {
    return 'held';
  }
  if (hasBlockingCancelRefundReviewStatus(entry.vendorAllocation)) {
    return 'held';
  }

  const storedStatus = normalizeSettlementStatus(entry.settlementStatus);
  if (storedStatus === 'held' || storedStatus === 'settled' || storedStatus === 'disputed') {
    return storedStatus;
  }

  if (type === 'sale' && !evaluateSaleSettlementDelay(entry).eligible) {
    return 'accruing';
  }
  if (type === 'refund' || sumRefundImpact(entry.vendorAllocation?.refundRecords) > 0) {
    return 'partially_refunded';
  }
  if (hasApprovedOpenReturnHold(entry)) {
    return 'held';
  }
  if (type === 'sale') {
    return 'payable';
  }
  return storedStatus;
}

function buildSettlement(entry: {
  id?: string | null;
  entryType: string;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  settlementEligibleAt?: Date | null;
  accruedAt?: Date | null;
  payableAt?: Date | null;
  settledAt?: Date | null;
  settlementHoldReason?: string | null;
  createdAt?: Date;
  settlementDelayDaysSnapshot?: unknown;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  vendorAllocation?: ({
    allocationStatus?: string;
    cancelRefundReviewStatus?: string | null;
    fulfillmentStatus?: string | null;
    shippingStatus?: string | null;
    order?: { cancelledAt?: Date | string | null } | null;
    fulfillment?: { fulfilledAt: Date | null; shipmentUpdatedAt?: Date | null } | null;
    refundRecords?: Array<{ amount?: unknown }>;
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
    returnRecords?: Array<{
      status?: string | null;
      returnLifecycleStatus?: string | null;
      sourceShopifyRefundId?: string | null;
    }>;
  } & CustomerCancellationFinanceHoldSnapshot & SaleDeliveryAuthoritySnapshot) | null;
}): SettlementDto {
  const status = getSettlementStatus(entry);
  const review = getActiveSettlementReview(entry);
  const postApprovalRefundRisk = getPostApprovalRefundRisk(entry);
  const cancelRefundReviewActive = hasBlockingCancelRefundReviewStatus(entry.vendorAllocation);
  const customerCancellationHoldActive = hasActiveCustomerCancellationFinanceHold(entry.vendorAllocation);
  const saleDelay = evaluateSaleSettlementDelay(entry);
  const payableAt =
    saleDelay.applies
      ? saleDelay.eligibleAt
      : entry.payableAt ?? entry.vendorAllocation?.fulfillment?.fulfilledAt ?? (status === 'payable' ? entry.createdAt : null) ?? null;
  const accruedAt = entry.accruedAt ?? (normalizeType(entry.entryType) === 'sale' ? entry.createdAt : null) ?? null;
  const eligibleAt = saleDelay.applies ? saleDelay.eligibleAt : entry.settlementEligibleAt ?? payableAt;
  const payoutReady = !review && (status === 'payable' || status === 'partially_refunded');
  const noteByStatus: Record<SettlementDto['status'], string> = {
    pending: 'Awaiting settlement classification.',
    accruing: 'Accruing until delivery evidence and settlement delay are satisfied.',
    payable: 'Delivered sale has satisfied the vendor settlement delay.',
    partially_refunded: 'Refund impact is reducing the vendor balance.',
    held:
      isBlockingPostApprovalRefundRisk(postApprovalRefundRisk)
        ? postApprovalRefundRisk.reason ?? REFUND_EVIDENCE_UNVERIFIED_REASON
        : hasActiveVendorBlockedFinanceHold(entry.vendorAllocation)
          ? VENDOR_BLOCKED_FINANCE_HOLD_REASON
        : customerCancellationHoldActive
          ? CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON
        : cancelRefundReviewActive
          ? CANCEL_REFUND_REVIEW_HOLD_REASON
        : isFullOrderCancelled(entry.vendorAllocation?.order)
          ? FULL_ORDER_CANCELLATION_BLOCKED_MESSAGE
        : entry.settlementHoldReason ?? 'Settlement is held for operator review.',
    settled: 'Marked settled in the operational ledger.',
    cashless_completed: 'Approved payable was fully consumed by verified offsets; no bank payment was made.',
    disputed: 'Settlement is disputed and requires operator review.',
  };
  const reviewNote = review ? getSettlementReviewNote(review) : null;

  return {
    status,
    payoutReady,
    eligibleAt: toIso(eligibleAt),
    accruedAt: toIso(accruedAt),
    payableAt: toIso(payableAt),
    settledAt: toIso(entry.settledAt),
    holdReason:
      status === 'held' && isBlockingPostApprovalRefundRisk(postApprovalRefundRisk)
        ? postApprovalRefundRisk.reason ?? REFUND_EVIDENCE_UNVERIFIED_REASON
        : hasActiveVendorBlockedFinanceHold(entry.vendorAllocation)
          ? VENDOR_BLOCKED_FINANCE_HOLD_REASON
        : customerCancellationHoldActive
          ? CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON
        : cancelRefundReviewActive
          ? CANCEL_REFUND_REVIEW_HOLD_REASON
        : entry.settlementHoldReason ?? null,
    note: status === 'held' || status === 'disputed' ? noteByStatus[status] : reviewNote ?? noteByStatus[status],
    review,
  };
}

function isEntryEligibleForPayoutBatch(entry: {
  id?: string | null;
  entryType: string;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  settlementEligibleAt?: Date | null;
  accruedAt?: Date | null;
  payableAt?: Date | null;
  settledAt?: Date | null;
  settlementHoldReason?: string | null;
  createdAt?: Date;
  settlementDelayDaysSnapshot?: unknown;
  payoutBatchLines?: Array<{ payoutBatch?: { status?: string | null } | null }>;
  settlementApprovalLines?: SettlementApprovalLineReviewSnapshot[];
  vendorAllocation?: ({
    allocationStatus?: string;
    cancelRefundReviewStatus?: string | null;
    fulfillmentStatus?: string | null;
    shippingStatus?: string | null;
    order?: { cancelledAt?: Date | string | null } | null;
    fulfillment?: { fulfilledAt: Date | null; shipmentUpdatedAt?: Date | null } | null;
    refundRecords?: Array<{ amount?: unknown }>;
    financeEntries?: RefundOffsetSaleLedgerSnapshot[];
    returnRecords?: Array<{
      status?: string | null;
      returnLifecycleStatus?: string | null;
      sourceShopifyRefundId?: string | null;
    }>;
  } & CustomerCancellationFinanceHoldSnapshot & SaleDeliveryAuthoritySnapshot) | null;
}, options: { requireApprovedSettlementSnapshot?: boolean } = {}) {
  const requireApprovedSettlementSnapshot = options.requireApprovedSettlementSnapshot ?? true;
  const type = normalizeType(entry.entryType);
  if (isFullOrderCancelled(entry.vendorAllocation?.order)) {
    return false;
  }
  if (type !== 'sale' && type !== 'refund') {
    return false;
  }
  if ((entry.payoutBatchLines?.length ?? 0) > 0) {
    return false;
  }
  if (mapStatus(entry.payoutStatus ?? '') === 'paid') {
    return false;
  }
  if (hasDraftSettlementReview(entry)) {
    return false;
  }
  if (hasActiveVendorBlockedFinanceHold(entry.vendorAllocation)) {
    return false;
  }
  if (hasActiveCustomerCancellationFinanceHold(entry.vendorAllocation)) {
    return false;
  }
  if (hasBlockingCancelRefundReviewStatus(entry.vendorAllocation)) {
    return false;
  }
  if (isBlockingPostApprovalRefundRisk(getPostApprovalRefundRisk(entry))) {
    return false;
  }
  if (type === 'refund' && !getRefundOffsetEligibility(entry).eligible && !hasApprovedSettlementSnapshot(entry)) {
    return false;
  }

  const settlement = buildSettlement(entry);
  if (settlement.status !== 'payable' && settlement.status !== 'partially_refunded') {
    return false;
  }

  return !requireApprovedSettlementSnapshot || hasApprovedSettlementSnapshot(entry);
}

function calculateEntryBatchAmounts(
  entry: {
    id?: string | null;
    entryType: string;
    amount: unknown;
    commissionPercentSnapshot?: unknown;
    commissionVatPercentSnapshot?: unknown;
    deductShippingEnabledSnapshot?: boolean | null;
    shippingModeSnapshot?: string | null;
    fixedShippingFeeSnapshot?: unknown;
    shippingCostSnapshot?: unknown;
    shippingVatAmountSnapshot?: unknown;
    shippingCostSourceSnapshot?: string | null;
    shippingCostProviderSnapshot?: string | null;
    settlementDelayDaysSnapshot?: unknown;
    vendorAllocation?: {
      allocationStatus?: string;
      fulfillmentStatus?: string | null;
      shippingStatus?: string | null;
      fulfillment?: { fulfilledAt: Date | null } | null;
      refundRecords?: Array<{ amount?: unknown }>;
      financeEntries?: RefundOffsetSaleLedgerSnapshot[];
    } | null;
  },
  activeProfile: VendorFinancialProfileDto,
) {
  const type = normalizeType(entry.entryType);
  if (type === 'refund') {
    const snapshots = resolveRefundCommissionSnapshot(entry);
    const refundOffset = calculateRefundOffsetAmounts({
      refundAmount: entry.amount,
      ...snapshots,
    });
    const refundAmount = refundOffset.refundMinor / 100;
    const commissionAmount = -(refundOffset.commissionReversalMinor / 100);
    const commissionVatAmount = -(refundOffset.commissionVatReversalMinor / 100);
    const vendorPayableReversalAmount = refundOffset.vendorPayableReversalMinor / 100;
    return {
      grossAmount: 0,
      commissionAmount,
      commissionVatAmount,
      shippingDeductionAmount: 0,
      refundAmount,
      netAmount: -vendorPayableReversalAmount,
    };
  }

  const entryProfile = resolveCalculationProfile(entry, activeProfile);
  const calculation = calculateVendorPayout({
    grossAmount: toNumber(entry.amount),
    refundAmount: 0,
    fulfilled: isFulfilledForShipping(entry.vendorAllocation),
    profile: entryProfile,
  });

  return {
    grossAmount: calculation.grossAmount,
    commissionAmount: calculation.commission,
    commissionVatAmount: calculation.commissionVat,
    shippingDeductionAmount: calculation.shippingDeduction,
    refundAmount: 0,
    netAmount: calculation.estimatedPayout,
  };
}

type ApprovedPayoutLineSnapshot = {
  id: string;
  financeLedgerEntryId: string;
  lineType: string;
  amountMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  payableImpactMinor: number;
  settlementApproval: {
    id: string;
    vendorId: string;
    status: string;
    currency: string;
  };
  payoutBatchLines?: Array<{
    payoutBatch?: {
      id?: string | null;
      status?: string | null;
    } | null;
  }>;
};

function isRefundAdjustmentSettlementLine(line: ApprovedPayoutLineSnapshot) {
  return line.lineType.trim().toUpperCase() === 'REFUND_ADJUSTMENT';
}

function isApprovedSettlementLineEligibleForPayout(
  line: ApprovedPayoutLineSnapshot,
  entry: Parameters<typeof isEntryEligibleForPayoutBatch>[0],
) {
  if (line.settlementApproval.status.trim().toUpperCase() !== 'APPROVED') {
    return false;
  }
  if ((line.payoutBatchLines ?? []).some((batchLine) =>
    ACTIVE_PAYOUT_BATCH_STATUSES.includes(
      String(batchLine.payoutBatch?.status ?? '').toUpperCase() as typeof ACTIVE_PAYOUT_BATCH_STATUSES[number],
    )
  )) {
    return false;
  }

  if (isRefundAdjustmentSettlementLine(line)) {
    return !isFullOrderCancelled(entry.vendorAllocation?.order) &&
      !hasActiveVendorBlockedFinanceHold(entry.vendorAllocation) &&
      !hasActiveCustomerCancellationFinanceHold(entry.vendorAllocation) &&
      !hasBlockingCancelRefundReviewStatus(entry.vendorAllocation);
  }

  return isEntryEligibleForPayoutBatch({
    ...entry,
    payoutBatchLines: [],
    settlementApprovalLines: [{ settlementApproval: line.settlementApproval }],
  });
}

function approvedPayoutLineAmounts(line: ApprovedPayoutLineSnapshot) {
  const lineType = line.lineType.trim().toUpperCase();
  if (lineType === 'SALE') {
    return {
      grossAmountMinor: line.amountMinor,
      commissionAmountMinor: line.commissionMinor,
      commissionVatAmountMinor: line.commissionVatMinor,
      shippingDeductionAmountMinor:
        line.amountMinor - line.commissionMinor - line.commissionVatMinor - line.payableImpactMinor,
      refundAmountMinor: 0,
      netAmountMinor: line.payableImpactMinor,
    };
  }
  if (lineType === 'REFUND') {
    return {
      grossAmountMinor: 0,
      commissionAmountMinor: line.commissionMinor,
      commissionVatAmountMinor: line.commissionVatMinor,
      shippingDeductionAmountMinor: 0,
      refundAmountMinor: line.amountMinor,
      netAmountMinor: line.payableImpactMinor,
    };
  }
  if (lineType === 'REFUND_ADJUSTMENT') {
    return {
      grossAmountMinor: 0,
      commissionAmountMinor: 0,
      commissionVatAmountMinor: 0,
      shippingDeductionAmountMinor: 0,
      refundAmountMinor: line.amountMinor,
      netAmountMinor: line.payableImpactMinor,
    };
  }

  throw new Error(`Unsupported approved settlement line type: ${line.lineType}.`);
}

function mapPayoutBatch(batch: {
  id: string;
  vendorId: string;
  status: string;
  grossAmount: unknown;
  commissionAmount: unknown;
  commissionVatAmount: unknown;
  shippingDeductionAmount: unknown;
  refundAmount: unknown;
  correctionCreditAmount: unknown;
  correctionDeductionAmount: unknown;
  netAmount: unknown;
  r1OffsetTotalMinor?: number;
  payoutOffsetClaims?: Array<{ sourceType: string; reservedAmountMinor: number; status: string }>;
  currency: string;
  createdByUserId: string | null;
  paidAt?: Date | null;
  paidByUserId?: string | null;
  eftExecutedAt?: Date | null;
  eftDeclaredAt?: string | null;
  eftAttestedAt?: Date | null;
  eftAttestedByUserId?: string | null;
  paymentReference?: string | null;
  internalNote?: string | null;
  createdAt: Date;
  updatedAt: Date;
  vendorBalanceEvents?: Array<{
    type: string;
    amountMinor: number;
    metadataJson: Prisma.JsonValue | null;
  }>;
  lines?: Array<{
    id: string;
    financeLedgerEntryId: string;
    amountSnapshot: unknown;
    createdAt: Date;
  }>;
  correctionCreditLines?: Array<{ id: string; settlementCreditLineId: string; amountMinor: number; status: string }>;
  correctionDeductionLines?: Array<{ id: string; settlementDeductionLineId: string; amountMinor: number; status: string }>;
  approvedDeductionLines?: Array<{ id: string; coverageId: string; amountMinor: number; status: string }>;
  _count?: { lines: number; correctionCreditLines?: number; correctionDeductionLines?: number;
    approvedDeductionLines?: number };
}): PayoutBatchDto {
  const lineCount = (batch._count?.lines ?? batch.lines?.length ?? 0) +
    (batch._count?.correctionCreditLines ?? batch.correctionCreditLines?.length ?? 0) +
    (batch._count?.correctionDeductionLines ?? batch.correctionDeductionLines?.length ?? 0) +
    (batch._count?.approvedDeductionLines ?? batch.approvedDeductionLines?.length ?? 0);
  const debtOffsetEvents = (batch.vendorBalanceEvents ?? []).filter((event) =>
    event.type === 'VENDOR_DEBT_OFFSET'
  );
  const debtOffsetMinor = debtOffsetEvents.reduce((sum, event) => sum + event.amountMinor, 0);
  const firstDebtOffsetMetadata = debtOffsetEvents.find((event) => event.metadataJson)?.metadataJson;
  const metadata = firstDebtOffsetMetadata && typeof firstDebtOffsetMetadata === 'object' && !Array.isArray(firstDebtOffsetMetadata)
    ? firstDebtOffsetMetadata as Record<string, unknown>
    : {};
  const netAmount = toNumber(batch.netAmount);
  const netAmountMinor = toMinorUnits(netAmount);
  const r1OffsetMinor = batch.r1OffsetTotalMinor ?? 0;
  const r1RefundOffsetMinor = batch.payoutOffsetClaims?.filter((claim) => claim.sourceType === 'REFUND_ADJUSTMENT')
    .reduce((sum, claim) => sum + claim.reservedAmountMinor, 0);
  const r1DebtOffsetMinor = batch.payoutOffsetClaims?.filter((claim) => claim.sourceType === 'VENDOR_DEBT')
    .reduce((sum, claim) => sum + claim.reservedAmountMinor, 0);
  const payableBeforeDebtOffsetMinor = Number.isFinite(Number(metadata.grossPayableMinor))
    ? Number(metadata.grossPayableMinor)
    : netAmountMinor + debtOffsetMinor;
  const outstandingDebtMinor = Number.isFinite(Number(metadata.outstandingDebtMinor))
    ? Number(metadata.outstandingDebtMinor)
    : 0;
  const remainingDebtMinor = Number.isFinite(Number(metadata.remainingDebtMinor))
    ? Number(metadata.remainingDebtMinor)
    : Math.max(outstandingDebtMinor - debtOffsetMinor, 0);

  return {
    id: batch.id,
    vendorId: batch.vendorId,
    status: mapPayoutBatchStatus(batch.status),
    grossAmount: toAmountString(toNumber(batch.grossAmount)),
    commissionAmount: toAmountString(toNumber(batch.commissionAmount)),
    commissionVatAmount: toAmountString(toNumber(batch.commissionVatAmount)),
    shippingDeductionAmount: toAmountString(toNumber(batch.shippingDeductionAmount)),
    refundAmount: toAmountString(toNumber(batch.refundAmount)),
    correctionCreditAmount: toAmountString(toNumber(batch.correctionCreditAmount)),
    correctionDeductionAmount: toAmountString(toNumber(batch.correctionDeductionAmount)),
    payableBeforeDebtOffset: toAmountString(payableBeforeDebtOffsetMinor / 100),
    outstandingDebtAmount: toAmountString(outstandingDebtMinor / 100),
    debtOffsetAmount: toAmountString(debtOffsetMinor / 100),
    netAmount: toAmountString(netAmount),
    r1OffsetAmount: toAmountString(r1OffsetMinor / 100),
    r1RefundOffsetAmount: r1RefundOffsetMinor === undefined ? null : toAmountString(r1RefundOffsetMinor / 100),
    r1DebtOffsetAmount: r1DebtOffsetMinor === undefined ? null : toAmountString(r1DebtOffsetMinor / 100),
    r1ApprovedPayable: r1OffsetMinor > 0 ? toAmountString((netAmountMinor + r1OffsetMinor) / 100) : null,
    remainingDebtAmount: toAmountString(remainingDebtMinor / 100),
    currency: batch.currency,
    createdByUserId: batch.createdByUserId,
    paidAt: toIso(batch.paidAt),
    paidByUserId: batch.paidByUserId ?? null,
    eftExecutedAt: toIso(batch.eftExecutedAt),
    eftDeclaredAt: batch.eftDeclaredAt ?? null,
    eftAttestedAt: toIso(batch.eftAttestedAt),
    eftAttestedByUserId: batch.eftAttestedByUserId ?? null,
    paymentReference: batch.paymentReference ?? null,
    internalNote: batch.internalNote ?? null,
    createdAt: batch.createdAt.toISOString(),
    updatedAt: batch.updatedAt.toISOString(),
    lineCount,
    warning:
      remainingDebtMinor > 0
        ? 'Vendor debt remains after this payout draft.'
        : netAmount < 0
          ? 'Negative payout draft requires operator review.'
          : null,
    lines: batch.lines?.map((line) => ({
      id: line.id,
      financeLedgerEntryId: line.financeLedgerEntryId,
      amountSnapshot: toAmountString(toNumber(line.amountSnapshot)),
      createdAt: line.createdAt.toISOString(),
    })),
    correctionCreditLines: batch.correctionCreditLines?.map((line) => ({
      id: line.id, settlementCreditLineId: line.settlementCreditLineId,
      amountMinor: line.amountMinor, status: line.status,
    })),
    correctionDeductionLines: batch.correctionDeductionLines?.map((line) => ({
      id: line.id, settlementDeductionLineId: line.settlementDeductionLineId,
      amountMinor: line.amountMinor, status: line.status,
    })),
    approvedDeductionLines: batch.approvedDeductionLines?.map((line) => ({
      id: line.id, coverageId: line.coverageId, amountMinor: line.amountMinor, status: line.status,
    })),
  };
}

function mapPayoutBatchReference(line?: {
  payoutBatch: {
    id: string;
    status: string;
    netAmount: unknown;
    r1OffsetTotalMinor: number;
    createdAt: Date;
    paidAt?: Date | null;
    paymentReference?: string | null;
  };
}): PayoutBatchReferenceDto | null {
  if (!line) {
    return null;
  }

  return {
    id: line.payoutBatch.id,
    status: mapPayoutBatchStatus(line.payoutBatch.status),
    netAmount: toAmountString(toNumber(line.payoutBatch.netAmount)),
    r1OffsetAmount: toAmountString(line.payoutBatch.r1OffsetTotalMinor / 100),
    r1ApprovedPayable: line.payoutBatch.r1OffsetTotalMinor > 0
      ? toAmountString(toNumber(line.payoutBatch.netAmount) + line.payoutBatch.r1OffsetTotalMinor / 100) : null,
    createdAt: line.payoutBatch.createdAt.toISOString(),
    paidAt: toIso(line.payoutBatch.paidAt),
    paymentReference: line.payoutBatch.paymentReference ?? null,
  };
}

async function findVendorFinanceEntries(
  vendorId: string,
  options: { limit?: number; offset?: number; keyset?: boolean; cursor?: { createdAt: Date; id: string }; ledgerId?: string;
    referenceWhere?: Prisma.FinanceLedgerEntryWhereInput; createdFrom?: string; createdBefore?: string } = {},
  readClient:Prisma.TransactionClient=prisma,
) {
  return withDashboardTiming('finance.records_fetch', () => readClient.financeLedgerEntry.findMany({
      where: {
        vendorId,
        ...(options.ledgerId ? { id: options.ledgerId } : {}),
        ...options.referenceWhere,
        ...((options.createdFrom||options.createdBefore)?{createdAt:{...(options.createdFrom?{gte:new Date(options.createdFrom)}:{}),...(options.createdBefore?{lt:new Date(options.createdBefore)}:{})}}:{}),
        ...activeFinanceLedgerWhere,
        ...(options.cursor ? { OR: [
          { createdAt: { lt: options.cursor.createdAt } },
          { createdAt: options.cursor.createdAt, id: { lt: options.cursor.id } },
        ] } : {}),
      },
      select: {
        id: true,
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
        settlementDelayDaysSnapshot: true,
        settlementStatus: true,
        settlementEligibleAt: true,
        accruedAt: true,
        payableAt: true,
        settledAt: true,
        settlementHoldReason: true,
        createdAt: true,
        vendorAllocation: {
          select: {
            id: true,
            sourceShopifyOrderId: true,
            sourceShopifyOrderNumber: true,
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
            returnRecords: {
              select: {
                id: true,
                status: true,
                returnLifecycleStatus: true,
                sourceShopifyRefundId: true,
              },
              orderBy: {
                createdAt: 'asc',
              },
              take: 1,
            },
            refundRecords: {
              select: {
                id: true,
                sourceShopifyRefundId: true,
                amount: true,
              },
              orderBy: {
                createdAt: 'asc',
              },
            },
            outboundShopifyRefundAttempts: {
              select: {
                status: true,
                resolvedAt: true,
                mutationResponseJson: true,
              },
              orderBy: {
                updatedAt: 'desc',
              },
              take: 1,
            },
            financeEntries: {
              where: activeFinanceLedgerWhere,
              select: {
                id: true,
                vendorId: true,
                entryType: true,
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
                refundAdjustments: {
                  select: { status: true, remainingAmountMinor: true },
                },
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
                        in: ['DRAFT', 'APPROVED'],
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
                id: true,
                status: true,
                netAmount: true,
                r1OffsetTotalMinor: true,
                createdAt: true,
                paidAt: true,
                paymentReference: true,
              },
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
        },
        settlementApprovalLines: {
          where: {
            settlementApproval: {
              status: {
                in: ['DRAFT', 'APPROVED'],
              },
            },
          },
          select: {
            settlementApproval: {
              select: {
                id: true,
                status: true,
                commissionInvoices: {
                  where: {
                    status: {
                      not: 'CANCELLED',
                    },
                  },
                  select: {
                    id: true,
                    status: true,
                    invoiceNo: true,
                    providerUuid: true,
                  },
                  orderBy: {
                    createdAt: 'desc',
                  },
                  take: 1,
                },
              },
            },
          },
        },
        refundAdjustments: {
          select: {
            id: true,
            status: true,
            amountMinor: true,
            originalOrderId: true,
            originalAmountMinor: true,
            appliedAmountMinor: true,
            remainingAmountMinor: true,
            currencyCode: true,
            reason: true,
            originalSettlementApprovalId: true,
            originalSettlementApprovalLineId: true,
            originalSettlementCommissionInvoiceId: true,
            appliedSettlementApprovalId: true,
            appliedSettlementApprovalLineId: true,
            blockedReason: true,
            createdAt: true,
            updatedAt: true,
            applications: {
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                settlementApprovalId: true,
                settlementApprovalLineId: true,
                amountMinor: true,
                currencyCode: true,
                status: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            events: {
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                eventType: true,
                createdAt: true,
                metadataJson: true,
              },
            },
            originalOrder: {
              select: { sourceShopifyOrderNumber: true },
            },
            refundRecord: {
              select: {
                sourceShopifyRefundId: true,
                sourceShopifyOrderNumber: true,
              },
            },
            originalSettlementApproval: {
              select: {
                id: true,
                createdAt: true,
                sourceSnapshotJson: true,
              },
            },
            originalSettlementCommissionInvoice: {
              select: {
                id: true,
                invoiceNo: true,
                providerInvoiceId: true,
                providerUuid: true,
              },
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
        sourceAllocationSplitEvents: {
          select: splitFinanceEventSelect,
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
        },
        remainingAllocationSplitEvents: {
          select: splitFinanceEventSelect,
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
        },
        childAllocationSplitEvents: {
          select: splitFinanceEventSelect,
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
        },
      },
      orderBy: options.keyset ? [{ createdAt: 'desc' }, { id: 'desc' }] : { createdAt: 'desc' },
      take: options.limit ?? 100,
      skip: options.offset ?? 0,
    }));
}

function mapFinanceEntries(
  entries: Awaited<ReturnType<typeof findVendorFinanceEntries>>,
  profile: ReturnType<typeof mapProfile>,
): FinanceRecordDto[] {
  const records: FinanceRecordDto[] = entries.map((entry) => {
    const references = mapRelatedReferences(entry);
    const type = normalizeType(entry.entryType);
    const entryProfile = resolveCalculationProfile(entry, profile);
    const settlement = buildSettlement(entry);
    const fulfilled = isFulfilledForShipping(entry.vendorAllocation);
    const payoutCalculation = calculateVendorPayout({
      grossAmount: type === 'refund' ? 0 : toNumber(entry.amount),
      refundAmount:
        type === 'refund'
          ? toNumber(entry.amount)
          : sumRefundImpact(entry.vendorAllocation?.refundRecords),
      fulfilled,
      profile: entryProfile,
    });

    return {
      id: entry.id,
      type,
      amount: toAmountString(toNumber(entry.amount)),
      status: mapStatus(entry.payoutStatus),
      payoutStatus: mapStatus(entry.payoutStatus),
      description: entry.description,
      relatedOrderId: references.relatedOrderId,
      relatedOrderNumber: references.relatedOrderNumber,
      relatedReturnId: references.relatedReturnId,
      relatedRefundId: references.relatedRefundId,
      createdAt: entry.createdAt.toISOString(),
      payoutCalculation: mapCalculation(payoutCalculation, entryProfile, entry, fulfilled),
      settlement,
      payoutBatch: mapPayoutBatchReference(entry.payoutBatchLines?.[0]),
      settlementRefundAdjustments: mapLinkedSettlementRefundAdjustments(entry.refundAdjustments),
      splitFinanceSummary: mapSplitFinanceSummary(entry),
    };
  });
  return records;
}

export async function getVendorFinanceRecordById(vendorId: string, ledgerId: string): Promise<FinanceRecordDto | null> {
  const entries = await findVendorFinanceEntries(vendorId, { ledgerId, limit: 1 });
  if (!entries.length) return null;
  const profile = mapProfile(await prisma.vendorFinancialProfile.findFirst({ where: { vendorId, active: true } }), vendorId);
  return mapFinanceEntries(entries, profile)[0] ?? null;
}

export class FinanceTransactionsCursorError extends Error {}

export type FinanceTransactionsReference =
  | { type: 'localOrderId' | 'sourceShopifyOrderId' | 'refundRecordId' | 'sourceShopifyRefundId'; id: string };

function financeTransactionsReferenceWhere(
  reference: FinanceTransactionsReference | undefined, vendorId: string,
): Prisma.FinanceLedgerEntryWhereInput | undefined {
  if (!reference) return undefined;
  switch (reference.type) {
    case 'localOrderId':
      return { vendorAllocation: { is: { sourceShopifyOrderId: reference.id } } };
    case 'sourceShopifyOrderId':
      return { vendorAllocation: { is: { order: { is: { sourceShopifyOrderId: reference.id } } } } };
    case 'refundRecordId':
      return { refundEvidenceSnapshot: { is: { refundRecordId: reference.id, historicalEconomicVendorId: vendorId } } };
    case 'sourceShopifyRefundId':
      return { refundEvidenceSnapshot: { is: { sourceShopifyRefundId: reference.id, historicalEconomicVendorId: vendorId } } };
  }
}

function hasExactRefundTransactionReference(
  entry: Awaited<ReturnType<typeof findVendorFinanceEntries>>[number],
  reference: FinanceTransactionsReference, vendorId: string,
) {
  if (normalizeType(entry.entryType) !== 'refund') return false;
  const allocation = entry.vendorAllocation;
  const ledger = allocation?.financeEntries?.find((item) => item.id === entry.id);
  const evidence = ledger?.refundEvidenceSnapshot;
  if (!allocation?.id || !evidence || evidence.refundFinanceLedgerEntryId !== entry.id ||
      evidence.vendorAllocationId !== allocation.id || evidence.historicalEconomicVendorId !== vendorId) return false;
  const record = allocation.refundRecords?.find((item) => item.id === evidence.refundRecordId);
  if (!record || record.sourceShopifyRefundId !== evidence.sourceShopifyRefundId) return false;
  return reference.type === 'refundRecordId'
    ? record.id === reference.id
    : record.sourceShopifyRefundId === reference.id;
}

export type FinanceTransactionsSearchOptions = {
  search?: string;
  status?: string;
  category?: string;
  workflow?: string;
  cursor?: string;
  reference?: FinanceTransactionsReference;
  legacyReferences?: FinanceLegacyReference[];
  audience: 'admin' | 'vendor';
  vendorName: string;
  createdFrom?: string; createdBefore?: string;
};

type FinanceTransactionsCursor = {
  version: 1;
  vendorId: string;
  audience: 'admin' | 'vendor';
  search: string;
  status: string;
  category: string;
  workflow: string;
  referenceType?: FinanceTransactionsReference['type'];
  referenceId?: string;
  legacyReferences?: string;
  createdAt: string;
  id: string;
  createdFrom?: string; createdBefore?: string;
};

function decodeFinanceTransactionsCursor(encoded: string, expected: Omit<FinanceTransactionsCursor, 'createdAt' | 'id'>) {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length > 4096) throw new Error('Invalid encoding');
    const value: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!value || typeof value !== 'object') throw new Error('Invalid cursor');
    const cursor = value as FinanceTransactionsCursor;
    if (cursor.version !== expected.version || cursor.vendorId !== expected.vendorId ||
        cursor.audience !== expected.audience || cursor.search !== expected.search ||
        cursor.status !== expected.status || cursor.category !== expected.category ||
        cursor.workflow !== expected.workflow || cursor.createdFrom !== expected.createdFrom || cursor.createdBefore !== expected.createdBefore || typeof cursor.id !== 'string' || !cursor.id ||
        cursor.referenceType !== expected.referenceType || cursor.referenceId !== expected.referenceId ||
        cursor.legacyReferences !== expected.legacyReferences ||
        typeof cursor.createdAt !== 'string' || !cursor.createdAt ||
        !Number.isFinite(Date.parse(cursor.createdAt)) || new Date(cursor.createdAt).toISOString() !== cursor.createdAt) {
      throw new Error('Cursor does not match the current Finance query');
    }
    return { createdAt: new Date(cursor.createdAt), id: cursor.id };
  } catch {
    throw new FinanceTransactionsCursorError('Invalid Finance Transactions cursor.');
  }
}

export async function getVendorFinanceTransactionsPage(vendorId: string, options: FinanceTransactionsSearchOptions) {
  let interval:ReturnType<typeof financeHistoryInterval>;try{interval=financeHistoryInterval(options.createdFrom,options.createdBefore);}catch{throw new FinanceTransactionsCursorError('Invalid financial record creation interval.');}
  const search = (options.search ?? '').trim().toLowerCase();
  const status = options.status ?? 'all';
  const category = options.category ?? 'all';
  const workflow = options.workflow ?? 'all';
  const binding = { version: 1 as const, vendorId, audience: options.audience, search, status, category, workflow,
    ...(interval.from?{createdFrom:interval.from}:{}),...(interval.before?{createdBefore:interval.before}:{}),
    ...(options.legacyReferences ? { legacyReferences: createHash('sha256').update(JSON.stringify(options.legacyReferences)).digest('hex') } : {}),
    ...(options.reference ? { referenceType: options.reference.type, referenceId: options.reference.id } : {}) };
  let cursor = options.cursor ? decodeFinanceTransactionsCursor(options.cursor, binding) : undefined;
  const profile = mapProfile(await prisma.vendorFinancialProfile.findFirst({ where: { vendorId, active: true } }), vendorId);
  const matches: Array<{ record: FinanceRecordDto; createdAt: string; id: string }> = [];
  let scanned = 0;
  let exhausted = false;
  const batchSize = 250;
  const referenceWhere = financeTransactionsReferenceWhere(options.reference, vendorId);

  while (matches.length < 101 && !exhausted) {
    const entries = await findVendorFinanceEntries(vendorId, { limit: batchSize, keyset: true, cursor, referenceWhere, createdFrom:interval.from, createdBefore:interval.before });
    scanned += entries.length;
    if (entries.length < batchSize) exhausted = true;
    if (!entries.length) break;
    const scopedEntries = options.reference &&
      (options.reference.type === 'refundRecordId' || options.reference.type === 'sourceShopifyRefundId')
      ? entries.filter((entry) => hasExactRefundTransactionReference(entry, options.reference!, vendorId)) : entries;
    const canonical = mapFinanceEntries(scopedEntries, profile);
    const presented = mapFinanceRecords(canonical);
    for (let index = 0; index < scopedEntries.length; index += 1) {
      const record = presented[index];
      if (options.legacyReferences && !matchesFinanceLegacyReferences(record, options.legacyReferences)) continue;
      const displayStatus = getPayoutActivityStatusLabel(record, options.audience);
      if (status !== 'all' && displayStatus !== status) continue;
      if (category !== 'all' && record.category !== category) continue;
      if (workflow === 'settlement-review' &&
          record.category !== 'Payout' && !record.payoutBatch && displayStatus !== 'Pending review') continue;
      const searchable = getFinanceSearchableText(record, options.audience, { vendorId, vendorName: options.vendorName });
      const vendorLabel = options.audience === 'vendor' ? getVendorFinanceScenario(record).status.toLowerCase() : '';
      if (search && !searchable.includes(search) && !vendorLabel.includes(search)) continue;
      matches.push({ record: canonical[index], createdAt: canonical[index].createdAt, id: canonical[index].id });
      if (matches.length === 101) break;
    }
    const last = entries[entries.length - 1];
    cursor = { createdAt: last.createdAt, id: last.id };
  }

  const hasNextPage = matches.length > 100;
  const page = matches.slice(0, 100);
  const last = page[page.length - 1];
  return {
    vendorId,
    records: page.map((item) => item.record),
    hasNextPage,
    nextCursor: hasNextPage && last ? Buffer.from(JSON.stringify({ ...binding, createdAt: last.createdAt, id: last.id })).toString('base64url') : null,
    scanned,
  };
}

export async function getVendorFinanceDashboard(
  vendorId: string,
  options: { limit?: number; offset?: number } = {},
  readClient:Prisma.TransactionClient=prisma,
): Promise<FinanceDashboardDto> {
  const [summaryEntries, entries, storedProfile, latestBatch, vendorBalance, eligibleCreditLines] = await Promise.all([
    withDashboardTiming('finance.summary_entries_fetch', () => readClient.financeLedgerEntry.findMany({
      where: {
        vendorId,
        ...activeFinanceLedgerWhere,
      },
      select: {
        id: true,
        entryType: true,
        amount: true,
        payoutStatus: true,
        commissionPercentSnapshot: true,
        commissionVatPercentSnapshot: true,
        deductShippingEnabledSnapshot: true,
        shippingModeSnapshot: true,
        fixedShippingFeeSnapshot: true,
        shippingCostSnapshot: true,
        shippingVatAmountSnapshot: true,
        shippingCostSourceSnapshot: true,
        shippingCostProviderSnapshot: true,
        settlementDelayDaysSnapshot: true,
        settlementStatus: true,
        settlementEligibleAt: true,
        accruedAt: true,
        payableAt: true,
        settledAt: true,
        settlementHoldReason: true,
        createdAt: true,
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
            financeEntries: {
              where: activeFinanceLedgerWhere,
              select: {
                id: true,
                vendorId: true,
                entryType: true,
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
                refundAdjustments: {
                  select: { status: true, remainingAmountMinor: true },
                },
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
                        in: ['DRAFT', 'APPROVED'],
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
            returnRecords: {
              select: {
                id: true,
                status: true,
                returnLifecycleStatus: true,
                sourceShopifyRefundId: true,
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
                status: true,
              },
            },
          },
          take: 1,
        },
        settlementApprovalLines: {
          where: {
            settlementApproval: {
              status: {
                in: ['DRAFT', 'APPROVED'],
              },
            },
          },
          select: {
            settlementApproval: {
              select: {
                id: true,
                status: true,
                commissionInvoices: {
                  where: {
                    status: {
                      not: 'CANCELLED',
                    },
                  },
                  select: {
                    id: true,
                    status: true,
                    invoiceNo: true,
                    providerUuid: true,
                  },
                  orderBy: {
                    createdAt: 'desc',
                  },
                  take: 1,
                },
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    })),
    findVendorFinanceEntries(vendorId, options,readClient),
    withDashboardTiming('finance.vendor_profile_fetch', () => readClient.vendorFinancialProfile.findFirst({
      where: {
        vendorId,
        active: true,
      },
    })),
    withDashboardTiming('finance.latest_payout_batch_fetch', () => readClient.payoutBatch.findFirst({
      where: {
        vendorId,
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        _count: {
          select: {
            lines: true,
            correctionCreditLines: true,
            correctionDeductionLines: true,
            approvedDeductionLines: true,
          },
        },
        vendorBalanceEvents: true,
        payoutOffsetClaims: true,
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
      },
    })),
    withDashboardTiming('finance.vendor_balance_fetch', () => getVendorBalanceSummary(readClient, vendorId, 'TRY')),
    readClient.financialCorrectionCreditSettlementLine.findMany({
      where: {
        status: 'ACTIVE',
        credit: { vendorId, currency: 'TRY' },
        settlementApproval: { vendorId, currency: 'TRY', status: 'APPROVED' },
        payoutLines: { none: { status: { in: ['ACTIVE', 'PAID'] } } },
      },
      select: { amountMinor: true, creditId:true,
        credit: { select: { vendorId: true, currency: true, amountMinor: true,
          authority: { select: { vendorId: true, currency: true, economicDirection: true,
            applicationRoute: true, vendorPayableDifferenceMinor: true, appliedAt: true,
            historicalPayoutBatchId: true, historicalPayoutPaidAt: true } } } } },
    }),
  ]);
  const aggregationStartedAt = startDashboardTimer();
  const profile = mapProfile(storedProfile, vendorId);

  const {
    grossSales,
    refunds,
    netRevenue,
    platformFee,
    commissionVat,
    shippingDeductions,
    payoutEstimate,
  } = calculateFinanceSummaryAmounts(summaryEntries, profile);
  const balanceSummary = summaryEntries.reduce(
    (summary, entry) => {
      const type = normalizeType(entry.entryType);
      const ledgerSettlementStatus = mapStatus(entry.settlementStatus);
      if (ledgerSettlementStatus === 'settled' || ledgerSettlementStatus === 'cashless_completed') {
        return summary;
      }
      const settlement = buildSettlement(entry);
      if (type === 'sale') {
        const entryProfile = resolveCalculationProfile(entry, profile);
        const calculation = calculateVendorPayout({
          grossAmount: toNumber(entry.amount),
          refundAmount: 0,
          fulfilled: isFulfilledForShipping(entry.vendorAllocation),
          profile: entryProfile,
        });
        const saleNet = calculation.estimatedPayout;

        if (settlement.status === 'held' || settlement.status === 'disputed') {
          return {
            ...summary,
            heldBalance: summary.heldBalance + saleNet,
            pendingSettlement: summary.pendingSettlement + saleNet,
          };
        }
        if (settlement.status === 'payable' || settlement.status === 'partially_refunded' || settlement.status === 'settled') {
          return {
            ...summary,
            payableBalance: summary.payableBalance + saleNet,
          };
        }

        return {
          ...summary,
          accruedBalance: summary.accruedBalance + saleNet,
          pendingSettlement: summary.pendingSettlement + saleNet,
        };
      }

      if (type === 'refund') {
        const refundAmount = toNumber(entry.amount);
        const refundAppliesToPayable = isFulfilledForShipping(entry.vendorAllocation);

        return {
          ...summary,
          refundedBalance: summary.refundedBalance + refundAmount,
          payableBalance: refundAppliesToPayable ? summary.payableBalance - refundAmount : summary.payableBalance,
          accruedBalance: refundAppliesToPayable ? summary.accruedBalance : summary.accruedBalance - refundAmount,
        };
      }

      return summary;
    },
    {
      accruedBalance: 0,
      payableBalance: 0,
      heldBalance: 0,
      refundedBalance: 0,
      pendingSettlement: 0,
    },
  );
  const pendingReviewBalance = summaryEntries.reduce((sum, entry) => {
    const settlement = buildSettlement(entry);
    if (!settlement.payoutReady) {
      return sum;
    }
    return sum + calculateEntryBatchAmounts(entry, profile).netAmount;
  }, 0);
  const payoutStatus = summaryEntries[0]?.payoutStatus?.toLowerCase() ?? 'pending';
  // The Ready queue represents exact approved units. Historical signed rows
  // are not independently payable and target applications are already netted.
  const approvedUnits=await readClient.settlementApproval.findMany({
    where:{vendorId,status:'APPROVED',approvedAt:{not:null},netPayableMinor:{gte:0},
      paymentAllocations:{none:{status:{in:['ACTIVE','COMPLETED']}}}},
    select:{id:true,netPayableMinor:true,monetaryCalculation:{select:{status:true}},
      lines:{select:{financeLedgerEntryId:true}},correctionCreditLines:{where:{status:'ACTIVE'},select:{creditId:true}}},
  });
  const {readSettlementPaymentRestrictionInTransaction}=await import('./settlement-payment.service.js');
  const readyUnits=await Promise.all(approvedUnits.map(async unit=>({
    unit,restriction:await readSettlementPaymentRestrictionInTransaction(readClient,unit.id,vendorId),
  })));
  const eligibleUnits=readyUnits.filter(r=>!r.restriction.restricted).map(r=>r.unit);
  const targetUnits=eligibleUnits.filter(u=>u.monetaryCalculation);
  const historicalUnits=eligibleUnits.filter(u=>!u.monetaryCalculation);
  const historicalIds=new Set(historicalUnits.map(u=>u.id));
  const historicalCredits=eligibleCreditLines.filter(l=>historicalUnits.some(u=>u.correctionCreditLines.some(c=>c.creditId===l.creditId)));
  const payoutBatchEligibility = summaryEntries.reduce(
    (summary, entry) => {
      if (hasDraftSettlementReview(entry)) {
        return summary;
      }
      if (!entry.settlementApprovalLines.some(l=>historicalIds.has(l.settlementApproval.id)) ||
          !isEntryEligibleForPayoutBatch(entry)) {
        const settlement = buildSettlement(entry);
        const type = normalizeType(entry.entryType);
        return {
          ...summary,
          blockedRowCount:
            type === 'sale' || type === 'refund' || settlement.status === 'held' || settlement.status === 'disputed'
              ? summary.blockedRowCount + 1
              : summary.blockedRowCount,
        };
      }

      const amounts = calculateEntryBatchAmounts(entry, profile);
      return {
        eligibleRowCount: summary.eligibleRowCount + 1,
        eligibleNetAmount: summary.eligibleNetAmount + amounts.netAmount,
        blockedRowCount: summary.blockedRowCount,
      };
    },
    {
      eligibleRowCount: 0,
      eligibleNetAmount: 0,
      blockedRowCount: 0,
    },
  );
  for (const line of historicalCredits) {
    assertFinancialCorrectionCreditSource(line.credit);
    if (line.amountMinor !== line.credit.amountMinor) throw new Error('Financial Correction Credit settlement source is inconsistent.');
  }
  const eligibleCreditMinor = historicalCredits.reduce((sum, line) => sum + line.amountMinor, 0);
  const historicalNetMinor = toMinorUnits(payoutBatchEligibility.eligibleNetAmount) + eligibleCreditMinor;
  const targetNetMinor = targetUnits.reduce((total,u)=>total+u.netPayableMinor,0);
  const eligibleNetTotalMinor = historicalNetMinor + targetNetMinor;
  const debtPreview = calculateVendorDebtOffset({
    grossPayableMinor: Math.max(historicalNetMinor, 0),
    outstandingDebtMinor: vendorBalance.outstandingDebtMinor,
  });

  const records = mapFinanceEntries(entries, profile);

  const dashboard: FinanceDashboardDto = {
    summary: {
      grossSales: toAmountString(grossSales),
      refunds: toAmountString(refunds),
      netRevenue: toAmountString(netRevenue),
      platformFee: toAmountString(platformFee),
      commissionVat: toAmountString(commissionVat),
      shippingDeductions: toAmountString(shippingDeductions),
      payoutEstimate: toAmountString(payoutEstimate),
      payoutStatus,
      pendingReviewBalance: toAmountString(pendingReviewBalance),
      accruedBalance: toAmountString(balanceSummary.accruedBalance),
      payableBalance: toAmountString(balanceSummary.payableBalance),
      heldBalance: toAmountString(balanceSummary.heldBalance),
      refundedBalance: toAmountString(balanceSummary.refundedBalance),
      pendingSettlement: toAmountString(balanceSummary.pendingSettlement),
      vendorBalance: toAmountString(vendorBalance.balanceMinor / 100),
      outstandingVendorDebt: toAmountString(vendorBalance.outstandingDebtMinor / 100),
      netPayableAfterDebt: toAmountString(
        (eligibleNetTotalMinor > 0
          ? debtPreview.netPayableMinor + targetNetMinor
          : eligibleNetTotalMinor) / 100,
      ),
    },
    profile,
    payoutBatchSummary: {
      eligibleRowCount: payoutBatchEligibility.eligibleRowCount + targetUnits.reduce((n,u)=>n+u.lines.length,0),
      eligibleSettlementCount: eligibleUnits.length,
      eligibleClosureCount: eligibleUnits.filter(unit=>unit.netPayableMinor===0).length,
      eligibleCreditCount: historicalCredits.length + targetUnits.reduce((n,u)=>n+u.correctionCreditLines.length,0),
      eligibleCreditAmount: toAmountString(eligibleCreditMinor / 100),
      eligibleNetAmount: toAmountString(eligibleNetTotalMinor / 100),
      blockedRowCount: payoutBatchEligibility.blockedRowCount,
      outstandingDebtAmount: toAmountString(vendorBalance.outstandingDebtMinor / 100),
      debtOffsetPreviewAmount: toAmountString(debtPreview.debtOffsetMinor / 100),
      netEligibleAfterDebtOffset: toAmountString(
        (eligibleNetTotalMinor > 0
          ? debtPreview.netPayableMinor + targetNetMinor
          : eligibleNetTotalMinor) / 100,
      ),
      remainingDebtAfterPreview: toAmountString(debtPreview.remainingDebtMinor / 100),
      latestBatch: latestBatch ? mapPayoutBatch(latestBatch) : null,
    },
    records,
  };
  logDashboardTiming('finance.metrics_aggregation', aggregationStartedAt);
  return dashboard;
}

export async function getVendorFinanceSummary(vendorId: string): Promise<FinanceDashboardSummaryDto> {
  const [summaryEntries, latestCompletedPayment] = await Promise.all([
    withDashboardTiming('finance.summary_entries_fetch', () => prisma.financeLedgerEntry.findMany({
      where: {
        vendorId,
        ...activeFinanceLedgerWhere,
      },
      select: {
        entryType: true,
        amount: true,
        commissionPercentSnapshot: true,
        commissionVatPercentSnapshot: true,
        deductShippingEnabledSnapshot: true,
        shippingModeSnapshot: true,
        fixedShippingFeeSnapshot: true,
        shippingCostSnapshot: true,
        shippingVatAmountSnapshot: true,
        shippingCostSourceSnapshot: true,
        shippingCostProviderSnapshot: true,
        settlementDelayDaysSnapshot: true,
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
          },
        },
      },
    })),
    withDashboardTiming('finance.latest_completed_payment_fetch', () => prisma.payoutBatch.findFirst({
      where: {
        vendorId,
        status: 'PAID',
        paidAt: {
          not: null,
        },
      },
      select: {
        id: true,
        netAmount: true,
        currency: true,
        paidAt: true,
      },
      orderBy: [
        { paidAt: 'desc' },
        { id: 'desc' },
      ],
    })),
  ]);
  const defaultProfile = mapProfile(null, vendorId);
  const { grossSales, refunds, netRevenue, payoutEstimate } = calculateFinanceSummaryAmounts(
    summaryEntries,
    defaultProfile,
  );

  return {
    summary: {
      grossSales: toAmountString(grossSales),
      refunds: toAmountString(refunds),
      netRevenue: toAmountString(netRevenue),
      payoutEstimate: toAmountString(payoutEstimate),
    },
    latestCompletedPayment: latestCompletedPayment?.paidAt
      ? {
          id: latestCompletedPayment.id,
          netAmount: toAmountString(toNumber(latestCompletedPayment.netAmount)),
          currency: latestCompletedPayment.currency,
          paidAt: latestCompletedPayment.paidAt.toISOString(),
        }
      : null,
  };
}

export async function getVendorReturnFinanceRecords(
  vendorId: string,
  input: { shopifyRefundId?: string | null; shopifyOrderNumber?: string | null },
): Promise<ReturnFinanceRecordsResponseDto> {
  const shopifyRefundId = input.shopifyRefundId?.trim();
  const shopifyOrderNumber = input.shopifyOrderNumber?.trim();
  const referenceFilters = [
    shopifyRefundId
      ? {
          vendorAllocation: {
            is: {
              refundRecords: {
                some: {
                  OR: [
                    { sourceShopifyRefundId: shopifyRefundId },
                    { id: shopifyRefundId },
                  ],
                },
              },
            },
          },
        }
      : null,
    shopifyOrderNumber
      ? {
          vendorAllocation: {
            is: {
              sourceShopifyOrderNumber: shopifyOrderNumber,
            },
          },
        }
      : null,
  ].filter((filter): filter is NonNullable<typeof filter> => Boolean(filter));

  if (!referenceFilters.length) {
    return { records: [] };
  }

  const entries = await withDashboardTiming('finance.return_records_fetch', () => prisma.financeLedgerEntry.findMany({
    where: {
      vendorId,
      OR: referenceFilters,
    },
      select: {
        id: true,
        entryType: true,
        amount: true,
        payoutStatus: true,
        createdAt: true,
        refundAdjustments: {
          select: {
            id: true,
            status: true,
            amountMinor: true,
            originalOrderId: true,
            originalAmountMinor: true,
            appliedAmountMinor: true,
            remainingAmountMinor: true,
            currencyCode: true,
            reason: true,
            originalSettlementApprovalId: true,
            originalSettlementApprovalLineId: true,
            originalSettlementCommissionInvoiceId: true,
            appliedSettlementApprovalId: true,
            appliedSettlementApprovalLineId: true,
            blockedReason: true,
            createdAt: true,
            updatedAt: true,
            applications: {
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                settlementApprovalId: true,
                settlementApprovalLineId: true,
                amountMinor: true,
                currencyCode: true,
                status: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            events: {
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                eventType: true,
                createdAt: true,
                metadataJson: true,
              },
            },
            originalOrder: {
              select: { sourceShopifyOrderNumber: true },
            },
            refundRecord: {
              select: {
                sourceShopifyRefundId: true,
                sourceShopifyOrderNumber: true,
              },
            },
            originalSettlementApproval: {
              select: {
                id: true,
                createdAt: true,
                sourceSnapshotJson: true,
              },
            },
            originalSettlementCommissionInvoice: {
              select: {
                id: true,
                invoiceNo: true,
                providerInvoiceId: true,
                providerUuid: true,
              },
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    orderBy: {
      createdAt: 'desc',
    },
  }));

  return {
    records: entries.map((entry) => ({
      id: entry.id,
      category: normalizeType(entry.entryType),
      amount: toNumber(entry.amount),
      status: mapStatus(entry.payoutStatus),
      date: entry.createdAt.toISOString(),
      settlementRefundAdjustments: mapLinkedSettlementRefundAdjustments(entry.refundAdjustments),
    })),
  };
}

export async function getVendorFinancialProfile(vendorId: string): Promise<VendorFinancialProfileDto> {
  const profile = await prisma.vendorFinancialProfile.findFirst({
    where: {
      vendorId,
      active: true,
    },
  });

  return mapProfile(profile, vendorId);
}

export async function getAdminVendorFinancialProfile(vendorId: string): Promise<VendorFinancialProfileDto> {
  const profile = await prisma.vendorFinancialProfile.findUnique({ where: { vendorId } });
  return mapProfile(profile, vendorId);
}

export async function adminVendorFinancialProfileTargetExists(vendorId: string): Promise<boolean> {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true } });
  return Boolean(vendor);
}

function normalizeShippingCostStatus(value: ShippingCostInputDto['status'] | undefined) {
  const normalized = (value ?? 'confirmed').toUpperCase();
  if (normalized === 'PENDING' || normalized === 'CONFIRMED' || normalized === 'DISPUTED' || normalized === 'IGNORED') {
    return normalized as 'PENDING' | 'CONFIRMED' | 'DISPUTED' | 'IGNORED';
  }
  throw new Error('Unsupported shipping cost status.');
}

function normalizeShippingCostSourceType(value: ShippingCostInputDto['sourceType'] | undefined) {
  const normalized = (value ?? 'manual').toUpperCase();
  if (normalized === 'MANUAL' || normalized === 'IMPORTED' || normalized === 'EXTERNAL_PROVIDER') {
    return normalized as 'MANUAL' | 'IMPORTED' | 'EXTERNAL_PROVIDER';
  }
  throw new Error('Unsupported shipping cost source type.');
}

function buildShippingCostId(input: {
  vendorId: string;
  allocationId: string;
  providerName: string;
  providerReference?: string | null;
}) {
  const provider = input.providerName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'provider';
  const reference = (input.providerReference?.trim() || 'manual')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return `shipcost-${input.vendorId}-${input.allocationId}-${provider}-${reference}`;
}

export async function upsertShipmentShippingCost(input: ShippingCostInputDto): Promise<ShippingCostDto> {
  if (!input.vendorId || !input.providerName || (!input.allocationId && !input.financeLedgerEntryId)) {
    throw new Error('vendorId, providerName, and allocation or finance ledger reference are required.');
  }
  if (!Number.isFinite(input.shippingCost) || input.shippingCost < 0) {
    throw new Error('shippingCost must be zero or greater.');
  }
  if (input.shippingVatAmount !== undefined && input.shippingVatAmount !== null && (!Number.isFinite(input.shippingVatAmount) || input.shippingVatAmount < 0)) {
    throw new Error('shippingVatAmount must be zero or greater.');
  }

  const ledgerEntry = input.financeLedgerEntryId
    ? await prisma.financeLedgerEntry.findUnique({
        where: {
          id: input.financeLedgerEntryId,
        },
        select: {
          vendorAllocationId: true,
          vendorId: true,
          voidedAt: true,
          voidReason: true,
          supersededByLedgerId: true,
        },
      })
    : null;
  assertLedgerActiveForMoneyMovement(
    ledgerEntry,
    'Finance ledger row has been voided or superseded and cannot receive shipping cost.',
  );
  if (ledgerEntry && ledgerEntry.vendorId !== input.vendorId) {
    throw new Error('Finance ledger row does not belong to the selected vendor.');
  }

  const allocationId = input.allocationId ?? ledgerEntry?.vendorAllocationId ?? null;
  const allocation = allocationId
    ? await prisma.vendorAllocation.findUnique({
        where: {
          id: allocationId,
        },
        include: {
          fulfillment: true,
          order: true,
        },
      })
    : null;
  if (!allocation || allocation.assignedVendorId !== input.vendorId) {
    throw new Error('Allocation could not be found for the selected vendor.');
  }

  const costId = buildShippingCostId({
    vendorId: input.vendorId,
    allocationId: allocation.id,
    providerName: input.providerName,
    providerReference: input.providerReference,
  });
  const cost = await prisma.shipmentShippingCost.upsert({
    where: {
      id: costId,
    },
    update: {
      sourceShopifyFulfillmentId: input.sourceShopifyFulfillmentId ?? allocation.fulfillment?.shopifyFulfillmentId ?? null,
      providerName: input.providerName,
      providerReference: input.providerReference ?? null,
      shippingCost: input.shippingCost,
      shippingVatAmount: input.shippingVatAmount ?? null,
      currency: input.currency ?? 'TRY',
      status: normalizeShippingCostStatus(input.status),
      sourceType: normalizeShippingCostSourceType(input.sourceType),
    },
    create: {
      id: costId,
      vendorId: input.vendorId,
      allocationId: allocation.id,
      sourceShopifyOrderId: allocation.sourceShopifyOrderId,
      sourceShopifyFulfillmentId: input.sourceShopifyFulfillmentId ?? allocation.fulfillment?.shopifyFulfillmentId ?? null,
      providerName: input.providerName,
      providerReference: input.providerReference ?? null,
      shippingCost: input.shippingCost,
      shippingVatAmount: input.shippingVatAmount ?? null,
      currency: input.currency ?? 'TRY',
      status: normalizeShippingCostStatus(input.status),
      sourceType: normalizeShippingCostSourceType(input.sourceType),
    },
  });

  return mapShippingCost(cost);
}

export async function listPayoutBatches(vendorId?: string): Promise<PayoutBatchDto[]> {
  const batches = await prisma.payoutBatch.findMany({
    where: vendorId ? { vendorId } : undefined,
    orderBy: {
      createdAt: 'desc',
    },
    take: 50,
    include: {
      _count: {
        select: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
          approvedDeductionLines: true,
        },
      },
      vendorBalanceEvents: true,
      payoutOffsetClaims: true,
      correctionCreditLines: true,
      correctionDeductionLines: true,
      approvedDeductionLines: true,
    },
  });

  return batches.map(mapPayoutBatch);
}

export async function getPayoutBatch(batchId: string): Promise<PayoutBatchDto | null> {
  const batch = await prisma.payoutBatch.findUnique({
    where: {
      id: batchId,
    },
    include: {
      settlementPayment: true,
      vendorBalanceEvents: true,
      payoutOffsetClaims: true,
      correctionCreditLines: true,
      correctionDeductionLines: true,
      approvedDeductionLines: true,
      lines: {
        orderBy: {
          createdAt: 'asc',
        },
      },
    },
  });

  if(!batch)return null;
  const p=batch.settlementPayment;
  return {...mapPayoutBatch(batch),...(p?{compatiblePayment:{settlementId:p.settlementApprovalId,contract:p.financialContract,
    status:p.status,amountMinor:p.paymentAmountMinor,currency:p.currency,paymentReference:p.paymentReference,
    cancelledBy:p.cancelledBy,cancellationReason:p.cancellationReason,confirmedEftNotSent:p.confirmedEftNotSent,
    destination:p.destinationCapturedAt?{iban:p.destinationIban!,beneficiary:p.destinationBeneficiary!,profileId:p.destinationProfileId!,version:p.destinationVersion!,recordedBy:p.destinationRecordedBy!,recordedAt:p.destinationRecordedAt!.toISOString(),capturedBy:p.destinationCapturedBy!,capturedAt:p.destinationCapturedAt.toISOString()}:null}}:{})};
}

/** Read-only, vendor-scoped projection. Unknown source authority is never rendered as zero. */
export async function getPayoutOffsetObligationSummary(vendorId: string) {
  const [adjustments, debtOrigins] = await Promise.all([
    prisma.settlementRefundAdjustment.findMany({ where: { vendorId }, select: { currencyCode: true } }),
    prisma.vendorBalanceEvent.findMany({ where: { vendorId, type: 'VENDOR_DEBT_CREATED' },
      select: { currency: true } }),
  ]);
  const currencies = new Set([
    ...adjustments.map((row) => row.currencyCode), ...debtOrigins.map((row) => row.currency),
  ]);
  if (currencies.size > 1 || (currencies.size === 1 && !currencies.has('TRY'))) {
    return {
      vendorId, currency: 'TRY', status: 'UNKNOWN' as const,
      outstandingRefundAmount: null, outstandingDebtAmount: null,
      reservedRefundAmount: null, reservedDebtAmount: null,
      availableAfterReservationsRefundAmount: null, availableAfterReservationsDebtAmount: null,
      reasons: ['R1_PAYOUT_CURRENCY_SCOPE_UNKNOWN'], writesPerformed: false as const,
    };
  }
  const evidence = await reconcilePayoutOffsetAuthority({ vendorId, currency: 'TRY' });
  const verified = evidence.status === 'VERIFIED';
  const sum = (sourceType: 'REFUND_ADJUSTMENT' | 'VENDOR_DEBT',
    field: 'remainingAmountMinor' | 'activeReservationMinor' | 'unreservedAmountMinor') =>
    evidence.sources.filter((source) => source.sourceType === sourceType)
      .reduce((total, source) => total + (source[field] ?? 0), 0);
  return {
    vendorId, currency: 'TRY', status: evidence.status,
    outstandingRefundAmount: verified ? toAmountString(sum('REFUND_ADJUSTMENT', 'remainingAmountMinor') / 100) : null,
    outstandingDebtAmount: verified ? toAmountString(sum('VENDOR_DEBT', 'remainingAmountMinor') / 100) : null,
    reservedRefundAmount: verified ? toAmountString(sum('REFUND_ADJUSTMENT', 'activeReservationMinor') / 100) : null,
    reservedDebtAmount: verified ? toAmountString(sum('VENDOR_DEBT', 'activeReservationMinor') / 100) : null,
    availableAfterReservationsRefundAmount: verified ? toAmountString(sum('REFUND_ADJUSTMENT', 'unreservedAmountMinor') / 100) : null,
    availableAfterReservationsDebtAmount: verified ? toAmountString(sum('VENDOR_DEBT', 'unreservedAmountMinor') / 100) : null,
    reasons: evidence.reasons,
    writesPerformed: false as const,
  };
}

/** Only emitted after both known retryable transaction failures have rolled back. */
export class PayoutPreparationExhaustedError extends Error {
  constructor(readonly verifiedVendorId: string | null) {
    super('Payout preparation stopped because financial state changed concurrently. Refresh payment preparation and try again.');
    this.name = 'PayoutPreparationExhaustedError';
  }
}

export async function preparePayoutBatch(
  input: PreparePayoutBatchDto,
  createdByUserId: string | null,
): Promise<PayoutBatchDto> {
  if (!input.vendorId) {
    throw new Error('vendorId is required.');
  }

  return runOrdinaryPayoutPreparation(input.vendorId, (tx, verified) =>
    preparePayoutBatchInTransaction(tx, input, createdByUserId, false, verified));
}

/** The historical executor retains its original confirmed-rollback retry and
 * failure evidence. Target payments must never enter that retry policy. */
export async function runOrdinaryPayoutPreparation<T>(
  vendorId: string,
  execute: (tx: Prisma.TransactionClient, verified: (id: string) => void) => Promise<T>,
  historicalOnly = false,
): Promise<T> {
  let verifiedVendorId: string | null = null;
  for (let attempt = 1; ; attempt += 1) {
    let verifiedThisAttempt = false;
    try {
      return await observePostgresOperation({owner:'ordinary-payout',operationId:vendorId,vendorId},()=>prisma.$transaction(
        tx => execute(tx, id => { verifiedVendorId = id; verifiedThisAttempt = true; }), {
          isolationLevel: 'ReadCommitted',
        }));
    } catch (error) {
      const observed = confirmedPostgresAbort(error, 'ordinary-payout');
      const supportedObserved = observed?.sqlState === '40001' || observed?.sqlState === '40P01' && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
      const supportedNative = POSTGRES_AUTHORITY_RUNTIME.client === '6.19.3' && error instanceof Prisma.PrismaClientKnownRequestError && error.clientVersion === '6.19.3' &&
        (error.code === 'P2034' || error.code === 'P2010' && error.meta?.code === '40001');
      if ((historicalOnly && !verifiedThisAttempt) || (!supportedObserved && !supportedNative)) {
        throw error;
      }
      if (attempt === 2) {
        throw new PayoutPreparationExhaustedError(verifiedVendorId);
      }
    }
  }
}

/** Isolated R1 path; intentionally not registered in any route or worker. */
export async function prepareR1PayoutBatch(input: PreparePayoutBatchDto, actorId: string, requestId: string) {
  if (!input.vendorId?.trim() || !actorId?.trim() || !requestId?.trim()) {
    throw new Error('R1_PAYOUT_PREPARATION_IDENTITY_REQUIRED');
  }
  return prisma.$transaction((tx) => prepareR1PayoutBatchInTransaction(tx, input, actorId, requestId),
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

async function prepareR1PayoutBatchInTransaction(
  tx: Prisma.TransactionClient, input: PreparePayoutBatchDto, actorId: string, requestId: string,
) {
    const prepared = await preparePayoutBatchInTransaction(tx, input, actorId, true);
    const reservation = await reserveVerifiedPayoutOffsetsInTransaction(tx, {
      vendorId: input.vendorId, currency: prepared.currency, payoutBatchId: prepared.id,
      requestId, actorId,
    }, { allowExactOwnOriginRefund: true });
    if (reservation.claims.length === 0) throw new Error('R1_PAYOUT_NO_VERIFIED_OFFSET');
    const baseMinor = toMinorUnits(prepared.netAmount);
    const offsetMinor = reservation.claims.reduce((sum, claim) => sum + claim.reservedAmountMinor, 0);
    if (!Number.isSafeInteger(offsetMinor) || offsetMinor <= 0 || offsetMinor > baseMinor) {
      throw new Error('R1_PAYOUT_OFFSET_EXCEEDS_APPROVED_BASE');
    }
    const netCashMinor = baseMinor - offsetMinor;
    await tx.payoutBatch.update({ where: { id: prepared.id },
      data: { netAmount: netCashMinor / 100, r1OffsetTotalMinor: offsetMinor } });
    await assertR1PayoutMonetaryAuthority(tx, prepared.id, { requireCurrentOwnRefundCoverage: true });
    return { payoutBatchId: prepared.id, currency: prepared.currency, approvedBaseMinor: baseMinor,
      offsetMinor, netCashMinor, claims: reservation.claims };
}

/** Default-disabled Admin entry point. The vendor lock covers route selection and preparation. */
export async function prepareAdminPayoutBatchWithR1(
  input: PreparePayoutBatchDto, actorId: string, requestId: string,
): Promise<PayoutBatchDto> {
  if (!input.vendorId?.trim() || !actorId?.trim() || !requestId?.trim() || requestId.includes(':')) {
    throw new Error('R1_PAYOUT_PREPARATION_IDENTITY_REQUIRED');
  }
  return prisma.$transaction(async (tx) => {
    const vendor = await coordinateFinancialVendor(tx, input.vendorId);
    if (vendor.length !== 1) throw new Error('R1_VENDOR_NOT_FOUND');
    await lockAvailableRefundAdjustmentAuthority(tx, input.vendorId);
    const priorClaims = await tx.payoutOffsetClaim.findMany({
      where: { idempotencyKey: { startsWith: `r1:${requestId}:` } },
      select: { payoutBatchId: true, vendorId: true, reservedBy: true },
    });
    if (priorClaims.length) {
      const priorBatchId = priorClaims[0]!.payoutBatchId;
      if (priorClaims.some((claim) => claim.payoutBatchId !== priorBatchId ||
          claim.vendorId !== input.vendorId || claim.reservedBy !== actorId)) {
        throw new Error('R1_RESERVATION_IDEMPOTENCY_CONFLICT');
      }
      const priorBatch = await tx.payoutBatch.findUnique({ where: { id: priorBatchId }, include: {
        lines: true, correctionCreditLines: true, correctionDeductionLines: true,
        approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true,
      } });
      if (!priorBatch || priorBatch.vendorId !== input.vendorId) {
        throw new Error('R1_RESERVATION_IDEMPOTENCY_CONFLICT');
      }
      return mapPayoutBatch(priorBatch);
    }
    const [adjustments, debtOrigins] = await Promise.all([
      tx.settlementRefundAdjustment.findMany({ where: { vendorId: input.vendorId },
        select: { currencyCode: true } }),
      tx.vendorBalanceEvent.findMany({ where: { vendorId: input.vendorId, type: 'VENDOR_DEBT_CREATED' },
        select: { currency: true } }),
    ]);
    const currencies = new Set([
      ...adjustments.map((row) => row.currencyCode), ...debtOrigins.map((row) => row.currency),
    ]);
    if (currencies.size > 1 || (currencies.size === 1 && !currencies.has('TRY'))) {
      throw new Error('R1_PAYOUT_CURRENCY_SCOPE_UNKNOWN');
    }
    const authority = await reconcilePayoutOffsetAuthorityInTransaction(tx, {
      vendorId: input.vendorId, currency: 'TRY',
    });
    if (authority.status !== 'VERIFIED') {
      throw new Error(`R1_PAYOUT_SOURCE_AUTHORITY_NOT_VERIFIED:${authority.reasons.join(',')}`);
    }
    if (!authority.sources.some((source) => (source.unreservedAmountMinor ?? 0) > 0)) {
      return preparePayoutBatchInTransaction(tx, input, actorId, false);
    }
    const prepared = await prepareR1PayoutBatchInTransaction(tx, input, actorId, requestId);
    const batch = await tx.payoutBatch.findUnique({ where: { id: prepared.payoutBatchId }, include: {
      lines: true, correctionCreditLines: true, correctionDeductionLines: true,
      approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true,
    } });
    if (!batch) throw new Error('R1_PAYOUT_BATCH_NOT_FOUND');
    return mapPayoutBatch(batch);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

async function preparePayoutBatchInTransaction(
  tx: Prisma.TransactionClient,
  input: PreparePayoutBatchDto,
  createdByUserId: string | null,
  r1Isolated: boolean,
  onVerifiedVendor?: (vendorId: string) => void,
  compatibleSettlementId?: string,
): Promise<PayoutBatchDto> {
    // Serialize first-payout selection with approved-settlement correction Apply.
    const lockedVendors = await coordinateFinancialVendor(tx, input.vendorId);
    // Capture original-operation evidence only; no post-rollback identity lookup.
    if (lockedVendors?.length === 1 && lockedVendors[0].id === input.vendorId) {
      onVerifiedVendor?.(lockedVendors[0].id);
    }
    if (lockedVendors?.length === 1) {
      await lockAvailableRefundAdjustmentAuthority(tx, input.vendorId, Boolean(compatibleSettlementId));
    }
    // Historical FINALIZED claims are not fresh debt. Only exact, completely
    // consumed VERIFIED source history can permit the ordinary no-offset route.
    if (!r1Isolated) {
      const history = await tx.payoutOffsetClaim.findMany({
        where: { vendorId: input.vendorId, sourceType: 'VENDOR_DEBT', status: { in: ['RESERVED', 'FINALIZED'] } },
        select: { id: true, currency: true, vendorDebtOriginEventId: true, status: true },
      });
      if (history.length) {
        const authority = await reconcilePayoutOffsetAuthorityInTransaction(tx, {vendorId:input.vendorId,currency:'TRY'});
        const debt = authority.sources.filter(source => source.sourceType === 'VENDOR_DEBT');
        const foreignDebt = await tx.vendorBalanceEvent.count({where:{vendorId:input.vendorId,type:'VENDOR_DEBT_CREATED',currency:{not:'TRY'}}});
        const exactConsumed = foreignDebt === 0 && authority.status === 'VERIFIED' && debt.length > 0 &&
          debt.every(source => source.status === 'VERIFIED' && source.remainingAmountMinor === 0 &&
            source.activeReservationMinor === 0 && source.appliedAmountMinor === source.originalAmountMinor) &&
          history.every(claim => claim.currency === 'TRY' && claim.status === 'FINALIZED' &&
            debt.some(source => source.sourceId === claim.vendorDebtOriginEventId) &&
            authority.claims.some(record => record.id === claim.id && record.status === 'FINALIZED'));
        if (!exactConsumed) throw new Error('R1_VENDOR_DEBT_RESERVATION_REQUIRES_SOURCE_LEVEL_RECONCILIATION');
      }
    }
    const unsettledApprovedCorrectionCredit = await tx.financialCorrectionCredit.findFirst({
      where: {
        vendorId: input.vendorId,
        currency: 'TRY',
        authority: { applicationRoute: { in: ['APPROVED_SETTLEMENT_VENDOR_CREDIT', 'DRAFT_PAYOUT_VENDOR_CREDIT', 'REVIEW_PAYOUT_VENDOR_CREDIT'] } },
        settlementLines: { none: {
          status: 'ACTIVE', settlementApproval: { status: 'APPROVED' },
        } },
      },
      select: { id: true },
    });
    if (unsettledApprovedCorrectionCredit) {
      throw new Error('FINANCIAL_CORRECTION_CREDIT_AWAITING_SETTLEMENT_APPROVAL');
    }
    const entries = await tx.financeLedgerEntry.findMany({
        where: {
          vendorId: input.vendorId,
          ...activeFinanceLedgerWhere,
          entryType: {
            in: ['sale', 'refund'],
          },
        },
        include: {
          vendorAllocation: {
            include: {
              deliveredObservation: true,
              customerCancellationRequestItems: {
                select: customerCancellationFinanceHoldSelect,
              },
              order: {
                select: {
                  cancelledAt: true,
                },
              },
              fulfillment: true,
              refundRecords: true,
              financeEntries: {
                where: activeFinanceLedgerWhere,
                select: {
                  id: true,
                  vendorId: true,
                  entryType: true,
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
                  refundAdjustments: {
                    select: { id: true, status: true, remainingAmountMinor: true,
                      originalSettlementApprovalLineId: true },
                  },
                  payoutStatus: true,
                  settlementStatus: true,
                  commissionPercentSnapshot: true,
                  commissionVatPercentSnapshot: true,
                  voidedAt: true,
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
                          in: ['DRAFT', 'APPROVED'],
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
              returnRecords: {
                select: {
                  id: true,
                  status: true,
                  returnLifecycleStatus: true,
                  sourceShopifyRefundId: true,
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
                  status: true,
                },
              },
            },
            take: 1,
          },
          settlementApprovalLines: {
            where: {
              settlementApproval: {
                status: 'APPROVED',
              },
            },
            select: {
              id: true,
              financeLedgerEntryId: true,
              lineType: true,
              amountMinor: true,
              commissionMinor: true,
              commissionVatMinor: true,
              payableImpactMinor: true,
              settlementApproval: {
                select: {
                  id: true,
                  vendorId: true,
                  status: true,
                  currency: true,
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
                  payoutBatch: {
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
        orderBy: {
          createdAt: 'asc',
        },
      });
    const r1Currencies = new Set(entries.flatMap((entry) => entry.settlementApprovalLines.map(
      (line) => line.settlementApproval.currency)));
    if (r1Isolated && r1Currencies.size !== 1) throw new Error('R1_APPROVED_CURRENCY_SCOPE_UNKNOWN');
    const r1Diagnostic = r1Isolated ? await reconcilePayoutOffsetAuthorityInTransaction(tx, {
      vendorId: input.vendorId, currency: [...r1Currencies][0]!,
    }) : null;
    if (r1Diagnostic && r1Diagnostic.status !== 'VERIFIED') {
      throw new Error('R1_PREPARATION_REFUND_AUTHORITY_NOT_VERIFIED');
    }
    const r1OwnRefundBySale = new Map<string, { refundLedgerIds: Set<string>; refundRecordIds: Set<string> }>();
    if (r1Diagnostic) {
      for (const entry of entries) {
        if (entry.entryType.toLowerCase() !== 'sale' || !entry.vendorAllocation) continue;
        for (const line of entry.settlementApprovalLines) {
          for (const refund of entry.vendorAllocation.financeEntries.filter((item) =>
            item.entryType.toLowerCase() === 'refund')) {
            const exact = resolveExactRefundEvidence(entry.vendorAllocation, refund);
            const adjustment = refund.refundAdjustments[0];
            const source = r1Diagnostic.sources.find((candidate) =>
              candidate.sourceType === 'REFUND_ADJUSTMENT' && candidate.sourceId === adjustment?.id);
            if (!exact || exact.sale.id !== entry.id || !adjustment ||
                adjustment.originalSettlementApprovalLineId !== line.id ||
                adjustment.remainingAmountMinor <= 0 || !source || source.status !== 'VERIFIED' ||
                source.refundFinanceLedgerEntryId !== refund.id) continue;
            const covered = r1OwnRefundBySale.get(entry.id) ?? {
              refundLedgerIds: new Set<string>(), refundRecordIds: new Set<string>(),
            };
            covered.refundLedgerIds.add(refund.id);
            covered.refundRecordIds.add(exact.record.id!);
            r1OwnRefundBySale.set(entry.id, covered);
          }
        }
      }
    }
    const r1EligibleProjection = (entry: typeof entries[number]) => {
      const covered = r1OwnRefundBySale.get(entry.id);
      if (!covered || !entry.vendorAllocation) return entry;
      return { ...entry, vendorAllocation: { ...entry.vendorAllocation,
        refundRecords: entry.vendorAllocation.refundRecords.filter((record) =>
          !covered.refundRecordIds.has(record.id)),
        financeEntries: entry.vendorAllocation.financeEntries.filter((row) =>
          !covered.refundLedgerIds.has(row.id)),
      } };
    };
    const fullOrderCancelledEntries = entries.filter((entry) =>
      isFullOrderCancelled(entry.vendorAllocation?.order));
    const customerCancellationHeldEntries = entries.filter((entry) =>
      hasActiveCustomerCancellationFinanceHold(entry.vendorAllocation));
    const directOwners = await tx.settlementMonetaryApplication.findMany({
      where:{vendorId:input.vendorId,sourceType:'DIRECT_REFUND',status:{in:['PROVISIONAL','FINALIZED']}},
      select:{directRefundLedgerId:true},
    });
    const directIds = new Set(directOwners.map(a=>a.directRefundLedgerId));
    const approvedCandidates = entries.flatMap((entry) =>
      entry.settlementApprovalLines.map((settlementLine) => ({
        entry,
        settlementLine,
      }))
    );
    const allEligibleCandidates = approvedCandidates.filter(({ entry, settlementLine }) =>
      !directIds.has(entry.id) && isApprovedSettlementLineEligibleForPayout(settlementLine, r1EligibleProjection(entry))
    );
    const eligibleCandidates = allEligibleCandidates.filter(({settlementLine})=>!compatibleSettlementId||settlementLine.settlementApproval.id===compatibleSettlementId);
    // A payout must not select only the apparently eligible lines of an approved
    // settlement while another line of that same frozen approval has unresolved
    // refund authority. Unrelated approvals remain independently selectable.
    const blockedApprovalReasons = new Map<string, string>();
    for (const entry of entries) {
      const risk = getPostApprovalRefundRisk(r1EligibleProjection(entry));
      if (!isBlockingPostApprovalRefundRisk(risk)) continue;
      for (const line of entry.settlementApprovalLines) {
        blockedApprovalReasons.set(line.settlementApproval.id, risk.reason ?? REFUND_EVIDENCE_UNVERIFIED_REASON);
      }
    }
    for (const {entry,settlementLine} of approvedCandidates) {
      if(directIds.has(entry.id))blockedApprovalReasons.set(settlementLine.settlementApproval.id,'SETTLEMENT_PAYMENT_DIRECT_REFUND_ALREADY_OWNED');
    }
    const selectedBlockedApproval = eligibleCandidates.find(({ settlementLine }) =>
      blockedApprovalReasons.has(settlementLine.settlementApproval.id));
    if (selectedBlockedApproval) {
      throw new Error(blockedApprovalReasons.get(selectedBlockedApproval.settlementLine.settlementApproval.id));
    }
    const creditCandidates = await tx.financialCorrectionCreditSettlementLine.findMany({
      where: {
        status: 'ACTIVE',
        ...(compatibleSettlementId ? {settlementApprovalId:compatibleSettlementId} : {}),
        credit: { vendorId: input.vendorId, currency: 'TRY' },
        settlementApproval: { vendorId: input.vendorId, currency: 'TRY', status: 'APPROVED' },
        payoutLines: { none: { status: { in: ['ACTIVE', 'PAID'] } } },
      },
      include: { credit: { include: { authority: true } }, settlementApproval: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const line of creditCandidates) {
      assertFinancialCorrectionCreditSource(line.credit);
      if (line.cancelledAt || line.amountMinor <= 0 || line.amountMinor !== line.credit.amountMinor ||
          line.settlementApproval.correctionCreditMinor < line.amountMinor) {
        throw new Error('Financial Correction Credit settlement source is inconsistent.');
      }
      if (['APPROVED_SETTLEMENT_VENDOR_CREDIT', 'DRAFT_PAYOUT_VENDOR_CREDIT', 'REVIEW_PAYOUT_VENDOR_CREDIT'].includes(line.credit.authority.applicationRoute)) {
        const originId = line.credit.authority.historicalApprovedSettlementId;
        const origin = originId ? await tx.settlementApproval.findUnique({
          where: { id: originId },
          select: { status: true, vendorId: true, currency: true, approvedAt: true,
            netPayableMinor: true, _count: { select: { lines: true } } },
        }) : null;
        const eligibleOriginLines = eligibleCandidates.filter(({ settlementLine }) =>
          settlementLine.settlementApproval.id === originId);
        if (!origin || origin.status !== 'APPROVED' || origin.vendorId !== input.vendorId ||
            origin.currency !== 'TRY' || !origin.approvedAt ||
            origin.approvedAt.getTime() !== line.credit.authority.historicalApprovedSettlementAt?.getTime() ||
            origin.netPayableMinor !== line.credit.authority.historicalApprovedSettlementNetMinor ||
            eligibleOriginLines.length !== origin._count.lines) {
          throw new Error('APPROVED_SETTLEMENT_CREDIT_ROUTE_UNAVAILABLE');
        }
      }
    }
    const deductionCandidates = await tx.financialCorrectionDeductionSettlementLine.findMany({
      where: {
        status: 'ACTIVE',
        ...(compatibleSettlementId ? {settlementApprovalId:compatibleSettlementId} : {}),
        deduction: { vendorId: input.vendorId, currency: 'TRY' },
        settlementApproval: { vendorId: input.vendorId, currency: 'TRY', status: 'APPROVED' },
        payoutLines: { none: { status: { in: ['ACTIVE', 'PAID'] } } },
      },
      include: { deduction: { include: { authority: true } }, settlementApproval: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const line of deductionCandidates) {
      assertFinancialCorrectionDeductionSource(line.deduction);
      if (line.cancelledAt || line.amountMinor <= 0 || line.amountMinor !== line.deduction.amountMinor ||
          line.settlementApproval.correctionDeductionMinor < line.amountMinor) {
        throw new Error('Financial Correction deduction settlement source is inconsistent.');
      }
      const availableFromSameApproval = eligibleCandidates
        .filter((candidate) => candidate.settlementLine.settlementApproval.id === line.settlementApprovalId)
        .reduce((sum, candidate) => sum + candidate.settlementLine.payableImpactMinor, 0) +
        creditCandidates.filter((credit) => credit.settlementApprovalId === line.settlementApprovalId)
          .reduce((sum, credit) => sum + credit.amountMinor, 0);
      if (availableFromSameApproval < line.amountMinor) {
        throw new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
      }
    }
    const approvedDeductionCoverages = await getActiveApprovedDeductionCoverages(tx, input.vendorId);
    const approvedDeductionCandidates = approvedDeductionCoverages.filter((coverage) => coverage.payoutLines.length === 0 && (!compatibleSettlementId || coverage.settlementApprovalId === compatibleSettlementId));
    for (const coverage of approvedDeductionCandidates) {
      const origin = await tx.settlementApproval.findUnique({
        where: { id: coverage.settlementApprovalId },
        include: { lines: { select: { id: true } },
          correctionCreditLines: { where: { status: 'ACTIVE' }, select: { id: true } },
          correctionDeductionLines: { where: { status: 'ACTIVE' }, select: { id: true } } },
      });
      if (!origin || origin.status !== 'APPROVED') throw new Error('APPROVED_DEDUCTION_COVERAGE_CHANGED');
      const originLines = eligibleCandidates.filter(({ settlementLine }) =>
        settlementLine.settlementApproval.id === origin.id);
      const originCredits = creditCandidates.filter((line) => line.settlementApprovalId === origin.id);
      const originDeductions = deductionCandidates.filter((line) => line.settlementApprovalId === origin.id);
      const originPayable = originLines.reduce((sum, candidate) => sum + candidate.settlementLine.payableImpactMinor, 0) +
        originCredits.reduce((sum, line) => sum + line.amountMinor, 0) -
        originDeductions.reduce((sum, line) => sum + line.amountMinor, 0);
      if (originLines.length !== origin.lines.length ||
          originCredits.length !== origin.correctionCreditLines.length ||
          originDeductions.length !== origin.correctionDeductionLines.length ||
          originPayable !== origin.netPayableMinor || originPayable <= 0) {
        throw new Error('APPROVED_DEDUCTION_ORIGIN_NOT_FULLY_PAYABLE');
      }
      const sameOriginReserved = approvedDeductionCandidates
        .filter((candidate) => candidate.settlementApprovalId === origin.id)
        .reduce((sum, candidate) => sum + candidate.amountMinor, 0);
      if (sameOriginReserved > originPayable) throw new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
    }
    const approvedSettlementRequiredEntries = entries.filter(
      (entry) =>
        !hasApprovedSettlementSnapshot(entry) &&
        isEntryEligibleForPayoutBatch(entry, { requireApprovedSettlementSnapshot: false }),
    );
    const adjustmentRequiredEntries = entries.filter(
      (entry) => getPostApprovalRefundRisk(r1EligibleProjection(entry)).state === 'approved_settlement_adjustment_required',
    );
    const unverifiedRefundEntries = entries.filter(
      (entry) => getPostApprovalRefundRisk(entry).state === 'evidence_unverified',
    );

    if (eligibleCandidates.length === 0 && creditCandidates.length === 0) {
      if (fullOrderCancelledEntries.length > 0) {
        throw new Error(FULL_ORDER_CANCELLATION_BLOCKED_MESSAGE);
      }
      if (customerCancellationHeldEntries.length > 0) {
        throw new Error(CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON);
      }
      if (adjustmentRequiredEntries.length > 0) {
        throw new Error(POST_APPROVAL_REFUND_ADJUSTMENT_REQUIRED_REASON);
      }
      if (unverifiedRefundEntries.length > 0) {
        throw new Error(REFUND_EVIDENCE_UNVERIFIED_REASON);
      }
      if (approvedSettlementRequiredEntries.length > 0) {
        throw new Error(APPROVED_SETTLEMENT_SNAPSHOT_REQUIRED_REASON);
      }
      throw new Error('No eligible payable ledger rows are available for payout batch preparation.');
    }

    const currencies = new Set(
      [...eligibleCandidates.map(({ settlementLine }) => settlementLine.settlementApproval.currency),
        ...creditCandidates.map((line) => line.settlementApproval.currency),
        ...deductionCandidates.map((line) => line.settlementApproval.currency)],
    );
    if (currencies.size !== 1) {
      throw new Error('Approved settlement lines with different currencies cannot share one payout batch.');
    }
    const currency = [...currencies][0];
    if (!currency) {
      throw new Error('Approved settlement currency is required for payout preparation.');
    }
    const vendorBalance = await getVendorBalanceSummary(tx, input.vendorId, currency);
    const ordinaryTotalsMinor = eligibleCandidates.reduce(
      (summary, { settlementLine }) => {
        const amounts = approvedPayoutLineAmounts(settlementLine);
        return {
          grossAmountMinor: summary.grossAmountMinor + amounts.grossAmountMinor,
          commissionAmountMinor: summary.commissionAmountMinor + amounts.commissionAmountMinor,
          commissionVatAmountMinor: summary.commissionVatAmountMinor + amounts.commissionVatAmountMinor,
          shippingDeductionAmountMinor:
            summary.shippingDeductionAmountMinor + amounts.shippingDeductionAmountMinor,
          refundAmountMinor: summary.refundAmountMinor + amounts.refundAmountMinor,
          netAmountMinor: summary.netAmountMinor + amounts.netAmountMinor,
        };
      },
      {
        grossAmountMinor: 0,
        commissionAmountMinor: 0,
        commissionVatAmountMinor: 0,
        shippingDeductionAmountMinor: 0,
        refundAmountMinor: 0,
        netAmountMinor: 0,
      },
    );
    const correctionCreditMinor = creditCandidates.reduce((sum, line) => sum + line.amountMinor, 0);
    const correctionDeductionMinor = deductionCandidates.reduce((sum, line) => sum + line.amountMinor, 0) +
      approvedDeductionCandidates.reduce((sum, coverage) => sum + coverage.amountMinor, 0);
    const totalsMinor = { ...ordinaryTotalsMinor,
      netAmountMinor: ordinaryTotalsMinor.netAmountMinor + correctionCreditMinor - correctionDeductionMinor };
    if (correctionDeductionMinor > 0 && totalsMinor.netAmountMinor < 0) {
      throw new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION');
    }
    // Target debt slices already reserve/finalize their exact authority without
    // changing the legacy aggregate balance. Do not spend them again here.
    const [targetDebt] = compatibleSettlementId ? await tx.$queryRaw<Array<{used:bigint}>>`SELECT COALESCE(sum("amountMinor"),0)::bigint AS used FROM "SettlementMonetaryApplication" WHERE "vendorId"=${input.vendorId} AND "currency"=${currency} AND "sourceType"='VENDOR_DEBT' AND "status" IN ('PROVISIONAL','FINALIZED')` : [{used:0n}];
    const compatibleDebt = Math.max(0, vendorBalance.outstandingDebtMinor - Number(targetDebt.used));
    if(compatibleSettlementId && compatibleDebt>0) {
      const earlier = await tx.settlementApproval.findMany({where:{vendorId:input.vendorId,currency,status:'APPROVED',monetaryCalculation:null},
        include:{_count:{select:{lines:true}},
          correctionCreditLines:{where:{status:'ACTIVE'},include:{credit:{include:{authority:true}},payoutLines:{where:{status:{in:['ACTIVE','PAID']}}}}},
          correctionDeductionLines:{where:{status:'ACTIVE'},include:{deduction:{include:{authority:true}},payoutLines:{where:{status:{in:['ACTIVE','PAID']}}}}}},
        orderBy:[{approvedAt:'asc'},{id:'asc'}]});
      const first=earlier.find(h=>{
        const lines=allEligibleCandidates.filter(c=>c.settlementLine.settlementApproval.id===h.id);
        if(!h.approvedAt||blockedApprovalReasons.has(h.id)||lines.length!==h._count.lines)return false;
        // Credit-only approvals are real eligible payment units too. Do not
        // silently assign their oldest-first debt to a later ordinary sale.
        try {
          for(const c of h.correctionCreditLines){assertFinancialCorrectionCreditSource(c.credit);if(c.cancelledAt||c.payoutLines.length||c.amountMinor<=0||c.amountMinor!==c.credit.amountMinor)return false;
            if(['APPROVED_SETTLEMENT_VENDOR_CREDIT','DRAFT_PAYOUT_VENDOR_CREDIT','REVIEW_PAYOUT_VENDOR_CREDIT'].includes(c.credit.authority.applicationRoute)&&c.credit.authority.historicalApprovedSettlementId!==h.id)return false;}
          for(const d of h.correctionDeductionLines){assertFinancialCorrectionDeductionSource(d.deduction);if(d.cancelledAt||d.payoutLines.length||d.amountMinor<=0||d.amountMinor!==d.deduction.amountMinor)return false;}
        }catch{return false;}
        const coverages=approvedDeductionCoverages.filter(c=>c.settlementApprovalId===h.id);
        if(coverages.some(c=>c.payoutLines.length))return false;
        return lines.reduce((n,c)=>n+c.settlementLine.payableImpactMinor,0)+h.correctionCreditLines.reduce((n,c)=>n+c.amountMinor,0)-h.correctionDeductionLines.reduce((n,d)=>n+d.amountMinor,0)-coverages.reduce((n,c)=>n+c.amountMinor,0)>0;
      });
      if(first && first.id!==compatibleSettlementId)throw new Error('HISTORICAL_DEBT_OLDER_ELIGIBLE_SETTLEMENT_FIRST');
    }
    const debtOffset = calculateVendorDebtOffset({
      grossPayableMinor: Math.max(totalsMinor.netAmountMinor, 0),
      outstandingDebtMinor: r1Isolated ? 0 : compatibleSettlementId ? compatibleDebt : vendorBalance.outstandingDebtMinor,
    });
    const netAmountAfterDebtOffsetMinor =
      totalsMinor.netAmountMinor > 0
        ? debtOffset.netPayableMinor
        : totalsMinor.netAmountMinor;

    const batch = await tx.payoutBatch.create({
      data: {
        vendorId: input.vendorId,
        status: 'DRAFT',
        grossAmount: totalsMinor.grossAmountMinor / 100,
        commissionAmount: totalsMinor.commissionAmountMinor / 100,
        commissionVatAmount: totalsMinor.commissionVatAmountMinor / 100,
        shippingDeductionAmount: totalsMinor.shippingDeductionAmountMinor / 100,
        refundAmount: totalsMinor.refundAmountMinor / 100,
        correctionCreditAmount: correctionCreditMinor / 100,
        correctionDeductionAmount: correctionDeductionMinor / 100,
        netAmount: netAmountAfterDebtOffsetMinor / 100,
        currency,
        createdByUserId,
        lines: {
          create: eligibleCandidates.map(({ settlementLine }) => ({
            financeLedgerEntryId: settlementLine.financeLedgerEntryId,
            settlementApprovalLineId: settlementLine.id,
            amountSnapshot: settlementLine.payableImpactMinor / 100,
          })),
        },
        correctionCreditLines: {
          create: creditCandidates.map((line) => ({
            settlementCreditLineId: line.id, amountMinor: line.amountMinor,
          })),
        },
        correctionDeductionLines: {
          create: deductionCandidates.map((line) => ({
            settlementDeductionLineId: line.id, amountMinor: line.amountMinor,
          })),
        },
        approvedDeductionLines: {
          create: approvedDeductionCandidates.map((coverage) => ({
            coverageId: coverage.id, amountMinor: coverage.amountMinor,
          })),
        },
      },
      include: {
        vendorBalanceEvents: true,
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
        lines: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    const debtOffsetEvent = await createVendorDebtOffsetForPayoutBatch(tx, {
      vendorId: input.vendorId,
      payoutBatchId: batch.id,
      debtOffsetMinor: debtOffset.debtOffsetMinor,
      grossPayableMinor: debtOffset.grossPayableMinor,
      outstandingDebtMinor: debtOffset.outstandingDebtMinor,
      remainingDebtMinor: debtOffset.remainingDebtMinor,
      currency: batch.currency,
      createdByUserId,
    });

    return mapPayoutBatch({
      ...batch,
      vendorBalanceEvents: debtOffsetEvent ? [debtOffsetEvent] : [],
    });
}

function buildPayoutBatchTransitionBlocker(input: {
  code: PayoutBatchTransitionBlockerCode;
  reason: string;
  payoutBatchLineId: string;
  financeLedgerEntryId: string | null;
  metadata?: Record<string, unknown>;
}): PayoutBatchTransitionBlocker {
  return {
    code: input.code,
    reason: input.reason,
    payoutBatchLineId: input.payoutBatchLineId,
    financeLedgerEntryId: input.financeLedgerEntryId,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
}

function isCurrentPayoutBatchLine(
  line: { payoutBatch?: { id?: string | null; status?: string | null } | null },
  payoutBatchId: string,
) {
  return line.payoutBatch?.id === payoutBatchId;
}

function stripCurrentPayoutBatchEvidence<T extends {
  payoutBatchLines?: Array<{ payoutBatch?: { id?: string | null; status?: string | null } | null }>;
  vendorAllocation?: {
    financeEntries?: Array<RefundOffsetSaleLedgerSnapshot & {
      payoutBatchLines?: Array<{ payoutBatch?: { id?: string | null; status?: string | null } | null }>;
    }>;
  } | null;
}>(entry: T, payoutBatchId: string) {
  return {
    ...entry,
    payoutBatchLines: (entry.payoutBatchLines ?? []).filter((line) => !isCurrentPayoutBatchLine(line, payoutBatchId)),
    vendorAllocation: entry.vendorAllocation
      ? {
          ...entry.vendorAllocation,
          financeEntries: (entry.vendorAllocation.financeEntries ?? []).map((ledgerEntry) => ({
            ...ledgerEntry,
            payoutBatchLines: (ledgerEntry.payoutBatchLines ?? []).filter(
              (line) => !isCurrentPayoutBatchLine(line, payoutBatchId),
            ),
          })),
        }
      : entry.vendorAllocation,
  };
}

function hasRefundRecordCreatedAfterBatch(entry: {
  vendorAllocation?: {
    refundRecords?: Array<{ id?: string | null; sourceShopifyRefundId?: string | null; createdAt?: Date | null }>;
  } | null;
}, batchCreatedAt: Date) {
  return (entry.vendorAllocation?.refundRecords ?? []).filter((refundRecord) =>
    refundRecord.createdAt ? refundRecord.createdAt.getTime() > batchCreatedAt.getTime() : false
  );
}

function getRefundOffsetRequiredLedgerEntries(entry: {
  id?: string | null;
  entryType?: string | null;
  payoutStatus?: string | null;
  settlementHoldReason?: string | null;
  vendorAllocation?: {
    financeEntries?: Array<{
      id?: string | null;
      entryType?: string | null;
      payoutStatus?: string | null;
      settlementHoldReason?: string | null;
    }>;
  } | null;
}) {
  const entries = [
    entry,
    ...(entry.vendorAllocation?.financeEntries ?? []),
  ];

  return entries.filter((ledgerEntry) =>
    normalizeType(ledgerEntry.entryType ?? '') === 'refund' &&
    mapStatus(ledgerEntry.payoutStatus ?? '') === 'hold' &&
    ledgerEntry.settlementHoldReason === REFUND_OFFSET_REQUIRED_BEFORE_PAYOUT_REASON
  );
}

function addPayoutAmountChangedBlocker(input: {
  blockers: PayoutBatchTransitionBlocker[];
  payoutBatchLineId: string;
  financeLedgerEntryId: string;
  expectedAmount: number;
  amountSnapshot: unknown;
}) {
  const expectedMinor = toMinorUnits(input.expectedAmount);
  const snapshotMinor = toMinorUnits(input.amountSnapshot);
  if (expectedMinor === snapshotMinor) {
    return;
  }

  input.blockers.push(buildPayoutBatchTransitionBlocker({
    code: 'payout_amount_changed_since_batch_creation',
    reason: 'Payout line amount no longer matches the approved settlement line.',
    payoutBatchLineId: input.payoutBatchLineId,
    financeLedgerEntryId: input.financeLedgerEntryId,
    metadata: {
      approvedSettlementAmount: toAmountString(expectedMinor / 100),
      amountSnapshot: toAmountString(snapshotMinor / 100),
    },
  }));
}

async function validatePayoutBatchBeforeTransitionWithClient(
  db: FinanceDbClient,
  payoutBatchId: string,
  r1OffsetMinor = 0,
  r1MissedRefunds?: R1MissedRefundProof['bySaleLedgerId'],
  compatibleHistorical = false,
): Promise<Map<string, string>> {
  const batch = await db.payoutBatch.findUnique({
    where: {
      id: payoutBatchId,
    },
    include: {
      settlementPayment: true,
      lines: {
        orderBy: {
          createdAt: 'asc',
        },
        include: {
          settlementApprovalLine: {
            include: {
              settlementApproval: {
                select: {
                  id: true,
                  vendorId: true,
                  status: true,
                  currency: true,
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
          },
          financeLedgerEntry: {
            include: {
              vendorAllocation: {
                include: {
                  deliveredObservation: true,
                  customerCancellationRequestItems: {
                    select: customerCancellationFinanceHoldSelect,
                  },
                  order: {
                    select: {
                      cancelledAt: true,
                    },
                  },
                  fulfillment: true,
                  refundRecords: true,
                  returnRecords: {
                    select: {
                      id: true,
                      status: true,
                      returnLifecycleStatus: true,
                      sourceShopifyRefundId: true,
                    },
                  },
                  financeEntries: {
                    where: activeFinanceLedgerWhere,
                    select: {
                      id: true,
                      vendorId: true,
                      entryType: true,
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
                      refundAdjustments: {
                        select: { status: true, remainingAmountMinor: true },
                      },
                      payoutStatus: true,
                      settlementStatus: true,
                      settlementHoldReason: true,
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
                              id: true,
                              status: true,
                            },
                          },
                        },
                      },
                      settlementApprovalLines: {
                        where: {
                          settlementApproval: {
                            status: {
                              in: ['DRAFT', 'APPROVED'],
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
                      id: true,
                      status: true,
                    },
                  },
                },
              },
              settlementApprovalLines: {
                where: {
                  settlementApproval: {
                    status: {
                      in: ['DRAFT', 'APPROVED'],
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
    },
  });

  if (!batch) {
    throw new Error('Payout batch not found.');
  }

  if (!compatibleHistorical && batch.settlementPayment) {
    throw new Error('SETTLEMENT_PAYMENT_COMPATIBLE_EXECUTOR_REQUIRED');
  }
  await assertHistoricalPayoutFinancialContract(db, payoutBatchId);

  const blockers: PayoutBatchTransitionBlocker[] = [];

  // Historical payout lines predate the direct settlement-line reference. Never
  // infer from an approved-only subset: another (even cancelled) settlement
  // line for the ledger makes the original lineage ambiguous.
  const effectiveLines = await Promise.all(batch.lines.map(async (line) => {
    if (line.settlementApprovalLineId) {
      return { ...line, effectiveSettlementLine: line.settlementApprovalLine, legacyCandidateCount: null };
    }
    const candidates = await db.settlementApprovalLine.findMany({
      where: { financeLedgerEntryId: line.financeLedgerEntryId },
      take: 2,
      include: {
        settlementApproval: {
          select: { id: true, vendorId: true, status: true, currency: true },
        },
        payoutBatchLines: {
          where: { payoutBatch: { status: { in: [...ACTIVE_PAYOUT_BATCH_STATUSES] } } },
          select: { id: true, payoutBatch: { select: { id: true, status: true } } },
        },
      },
    });
    return {
      ...line,
      effectiveSettlementLine: candidates.length === 1 ? candidates[0] : null,
      legacyCandidateCount: candidates.length,
    };
  }));
  const effectiveLineIds = new Set<string>();

  for (const line of effectiveLines) {
    const approvedLine = line.effectiveSettlementLine;
    const refundAdjustmentApprovedLine = approvedLine
      ? isRefundAdjustmentSettlementLine(approvedLine)
      : false;
    if (line.legacyCandidateCount === 2) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'settlement_approval_line_ambiguous',
        reason: 'Payout line has ambiguous historical settlement lineage.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: line.financeLedgerEntryId,
      }));
    } else if (!approvedLine) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'settlement_approval_line_missing',
        reason: 'Payout line is not linked to an exact approved settlement line.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: line.financeLedgerEntryId,
      }));
    } else {
      if (effectiveLineIds.has(approvedLine.id)) {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'settlement_approval_line_membership_conflict',
          reason: 'Approved settlement line is claimed more than once by this payout.',
          payoutBatchLineId: line.id,
          financeLedgerEntryId: line.financeLedgerEntryId,
        }));
      }
      effectiveLineIds.add(approvedLine.id);
      const approval = approvedLine.settlementApproval;
      if (approval.status !== 'APPROVED') {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'settlement_approval_not_approved',
          reason: 'Linked settlement approval is not approved.',
          payoutBatchLineId: line.id,
          financeLedgerEntryId: line.financeLedgerEntryId,
          metadata: {
            settlementApprovalLineId: approvedLine.id,
            settlementApprovalId: approval.id,
            settlementApprovalStatus: approval.status,
          },
        }));
      }
      if (approval.vendorId !== batch.vendorId || approval.currency !== batch.currency) {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'settlement_approval_scope_mismatch',
          reason: 'Linked settlement approval does not match the payout vendor and currency scope.',
          payoutBatchLineId: line.id,
          financeLedgerEntryId: line.financeLedgerEntryId,
          metadata: {
            settlementApprovalLineId: approvedLine.id,
            settlementApprovalId: approval.id,
            settlementVendorId: approval.vendorId,
            payoutVendorId: batch.vendorId,
            settlementCurrency: approval.currency,
            payoutCurrency: batch.currency,
          },
        }));
      }
      if (approvedLine.financeLedgerEntryId !== line.financeLedgerEntryId) {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'settlement_approval_line_ledger_mismatch',
          reason: 'Payout line ledger reference differs from its approved settlement line.',
          payoutBatchLineId: line.id,
          financeLedgerEntryId: line.financeLedgerEntryId,
          metadata: {
            settlementApprovalLineId: approvedLine.id,
            settlementFinanceLedgerEntryId: approvedLine.financeLedgerEntryId,
          },
        }));
      }
      if (line.legacyCandidateCount !== null) {
        const ledgerType = normalizeType(line.financeLedgerEntry?.entryType ?? '');
        const settlementType = approvedLine.lineType.trim().toUpperCase();
        if (!((ledgerType === 'sale' && settlementType === 'SALE') ||
              (ledgerType === 'refund' && ['REFUND', 'REFUND_ADJUSTMENT'].includes(settlementType)))) {
          blockers.push(buildPayoutBatchTransitionBlocker({
            code: 'settlement_approval_line_ledger_mismatch',
            reason: 'Historical settlement line type does not match its payout source.',
            payoutBatchLineId: line.id,
            financeLedgerEntryId: line.financeLedgerEntryId,
          }));
        }
        // A NULL direct link is invisible to the settlement line's relation.
        // Check other active batches by ledger as well as the relation below.
        const otherLegacyClaim = await db.payoutBatchLine.findFirst({
          where: {
            financeLedgerEntryId: line.financeLedgerEntryId,
            payoutBatchId: { not: batch.id },
            payoutBatch: { status: { in: [...ACTIVE_PAYOUT_BATCH_STATUSES] } },
          },
          select: { id: true },
        });
        if (otherLegacyClaim) {
          blockers.push(buildPayoutBatchTransitionBlocker({
            code: 'settlement_approval_line_membership_conflict',
            reason: 'Historical settlement source belongs to another active payout.',
            payoutBatchLineId: line.id,
            financeLedgerEntryId: line.financeLedgerEntryId,
          }));
        }
      }
      const conflictingMemberships = approvedLine.payoutBatchLines.filter(
        (membership) => membership.payoutBatch.id !== batch.id,
      );
      if (conflictingMemberships.length > 0) {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'settlement_approval_line_membership_conflict',
          reason: 'Approved settlement line already belongs to another active payout batch.',
          payoutBatchLineId: line.id,
          financeLedgerEntryId: line.financeLedgerEntryId,
          metadata: {
            settlementApprovalLineId: approvedLine.id,
            payoutBatchIds: conflictingMemberships.map((membership) => membership.payoutBatch.id),
          },
        }));
      }
      addPayoutAmountChangedBlocker({
        blockers,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: line.financeLedgerEntryId,
        expectedAmount: approvedLine.payableImpactMinor / 100,
        amountSnapshot: line.amountSnapshot,
      });
    }

    const ledgerEntry = line.financeLedgerEntry;
    if (!ledgerEntry) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'ledger_row_missing',
        reason: 'Ledger row no longer exists.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: line.financeLedgerEntryId,
      }));
      continue;
    }

    const transitionEntry = stripCurrentPayoutBatchEvidence(ledgerEntry, batch.id);
    const ledgerEntryId = ledgerEntry.id;
    const exactMissed = r1MissedRefunds?.get(ledgerEntryId);
    // Only exact refund siblings proven either covered by this R1 batch's
    // reserved claim or missed by an already sent EFT leave this projection.
    const eligibilityEntry = exactMissed && transitionEntry.vendorAllocation ? {
      ...transitionEntry,
      vendorAllocation: {
        ...transitionEntry.vendorAllocation,
        refundRecords: transitionEntry.vendorAllocation.refundRecords.filter((record) =>
          !exactMissed.refundRecordIds.has(record.id)),
        financeEntries: transitionEntry.vendorAllocation.financeEntries.filter((entry) =>
          !exactMissed.refundLedgerIds.has(entry.id)),
      },
    } : transitionEntry;
    const type = normalizeType(transitionEntry.entryType);
    const payoutStatus = mapStatus(transitionEntry.payoutStatus ?? '');
    const vendorAllocationId = ledgerEntry.vendorAllocation?.id ?? ledgerEntry.vendorAllocationId ?? null;
    const fullOrderCancelled = isFullOrderCancelled(transitionEntry.vendorAllocation?.order);

    if (fullOrderCancelled) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'full_order_cancelled',
        reason: FULL_ORDER_CANCELLATION_BLOCKED_MESSAGE,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
      }));
    }

    if (vendorAllocationId) {
      const blockingAlerts = await findBlockingFinanceIntegrityAlerts({ vendorAllocationId }, db);
      for (const alert of blockingAlerts) {
        blockers.push(buildPayoutBatchTransitionBlocker({
          code: 'finance_integrity_alert_open',
          reason: `Money movement blocked by blocking finance integrity alert: ${alert.category}.`,
          payoutBatchLineId: line.id,
          financeLedgerEntryId: ledgerEntryId,
          metadata: {
            alertCategory: alert.category,
            alertSeverity: alert.severity,
            alertReason: alert.reason,
            dedupeKey: alert.dedupeKey,
            vendorAllocationId: alert.vendorAllocationId,
            allocationEconomicTransferId: alert.allocationEconomicTransferId,
          },
        }));
      }
    }

    if (isLedgerVoided(ledgerEntry)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'ledger_row_voided',
        reason: 'Ledger row has been voided or superseded and cannot move through payout.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          voidedAt: ledgerEntry.voidedAt?.toISOString?.() ?? String(ledgerEntry.voidedAt),
          voidReason: ledgerEntry.voidReason,
          supersededByLedgerId: ledgerEntry.supersededByLedgerId,
        },
      }));
    }

    if (payoutStatus === 'paid' && !refundAdjustmentApprovedLine) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'ledger_row_paid',
        reason: 'Ledger row already paid.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
      }));
    }

    const lateRefundRecords = hasRefundRecordCreatedAfterBatch(eligibilityEntry, batch.createdAt);
    if (lateRefundRecords.length > 0) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'refund_arrived_after_batch_creation',
        reason: 'Refund arrived after payout batch creation.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          refundRecordIds: lateRefundRecords.map((refundRecord) => refundRecord.sourceShopifyRefundId ?? refundRecord.id),
        },
      }));
    }

    const refundHoldEntries = getRefundOffsetRequiredLedgerEntries(eligibilityEntry);
    if (refundHoldEntries.length > 0) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'refund_offset_required_before_payout',
        reason: REFUND_OFFSET_REQUIRED_BEFORE_PAYOUT_REASON,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          refundLedgerEntryIds: refundHoldEntries.map((refundEntry) => refundEntry.id).filter(Boolean),
        },
      }));
    }

    if (hasApprovedOpenReturnHold(transitionEntry)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'approved_return_hold_active',
        reason: 'Approved return hold is active.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
      }));
    }

    if (hasActiveVendorBlockedFinanceHold(transitionEntry.vendorAllocation)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'vendor_blocked_finance_hold_active',
        reason: VENDOR_BLOCKED_FINANCE_HOLD_REASON,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          allocationStatus: transitionEntry.vendorAllocation?.allocationStatus ?? null,
        },
      }));
    }

    const customerCancellationHoldActive = hasActiveCustomerCancellationFinanceHold(
      transitionEntry.vendorAllocation,
    );
    if (customerCancellationHoldActive) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'customer_cancellation_pending',
        reason: CUSTOMER_CANCELLATION_FINANCE_HOLD_REASON,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          vendorAllocationId,
        },
      }));
    }

    const cancelRefundReviewActive = hasBlockingCancelRefundReviewStatus(transitionEntry.vendorAllocation);
    if (cancelRefundReviewActive) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'cancel_refund_review_active',
        reason: CANCEL_REFUND_REVIEW_HOLD_REASON,
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          cancelRefundReviewStatus: transitionEntry.vendorAllocation?.cancelRefundReviewStatus ?? null,
        },
      }));
    }

    const approvedSettlementSnapshotMissing = !approvedLine || approvedLine.settlementApproval.status !== 'APPROVED';

    if (
      (type !== 'sale' && type !== 'refund') ||
      (!refundAdjustmentApprovedLine &&
        payoutStatus === 'hold' &&
        transitionEntry.settlementHoldReason !== REFUND_OFFSET_REQUIRED_BEFORE_PAYOUT_REASON) ||
      (!refundAdjustmentApprovedLine &&
        !fullOrderCancelled &&
        !customerCancellationHoldActive &&
        !cancelRefundReviewActive &&
        !approvedSettlementSnapshotMissing &&
        !isEntryEligibleForPayoutBatch(eligibilityEntry))
    ) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'ledger_row_no_longer_eligible',
        reason: 'Ledger row is no longer eligible for payout.',
        payoutBatchLineId: line.id,
        financeLedgerEntryId: ledgerEntryId,
        metadata: {
          entryType: transitionEntry.entryType,
          payoutStatus: transitionEntry.payoutStatus,
          settlementStatus: transitionEntry.settlementStatus,
          settlementHoldReason: transitionEntry.settlementHoldReason,
        },
      }));
    }

  }

  const creditLines = await db.financialCorrectionCreditPayoutLine.findMany({
    where: { payoutBatchId },
    include: {
      settlementCreditLine: {
        include: { credit: { include: { authority: true } }, settlementApproval: true,
          payoutLines: { where: { status: { in: ['ACTIVE', 'PAID'] } }, select: { id: true, payoutBatchId: true } } },
      },
    },
  });
  const creditMinor = creditLines.reduce((sum, line) => sum + line.amountMinor, 0);
  if (creditMinor !== toMinorUnits(batch.correctionCreditAmount)) {
    blockers.push(buildPayoutBatchTransitionBlocker({
      code: 'correction_credit_source_changed', reason: 'Correction credit payout total differs from its frozen sources.',
      payoutBatchLineId: creditLines[0]?.id ?? payoutBatchId, financeLedgerEntryId: null,
    }));
  }
  for (const line of creditLines) {
    const source = line.settlementCreditLine;
    assertFinancialCorrectionCreditSource(source.credit);
    if (line.status !== 'ACTIVE' || line.cancelledAt || line.paidAt || line.amountMinor <= 0 ||
        source.status !== 'ACTIVE' || source.cancelledAt || source.amountMinor !== line.amountMinor ||
        source.credit.amountMinor !== line.amountMinor || source.credit.vendorId !== batch.vendorId ||
        source.credit.currency !== batch.currency || source.settlementApproval.status !== 'APPROVED' ||
        source.settlementApproval.vendorId !== batch.vendorId || source.settlementApproval.currency !== batch.currency) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_credit_source_changed', reason: 'Correction credit source is no longer payable.',
        payoutBatchLineId: line.id, financeLedgerEntryId: null,
      }));
    }
    if (source.payoutLines.some((other) => other.id !== line.id)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_credit_membership_conflict', reason: 'Correction credit belongs to another active payout.',
        payoutBatchLineId: line.id, financeLedgerEntryId: null,
      }));
    }
  }

  const deductionLines = await db.financialCorrectionDeductionPayoutLine.findMany({
    where: { payoutBatchId },
    include: { settlementDeductionLine: {
      include: { deduction: { include: { authority: true } }, settlementApproval: true,
        payoutLines: { where: { status: { in: ['ACTIVE', 'PAID'] } }, select: { id: true } } },
    } },
  });
  const approvedDeductionLines = await db.financialCorrectionApprovedDeductionPayoutLine.findMany({
    where: { payoutBatchId },
    include: { coverage: { include: { deduction: { include: { authority: true } },
      settlementApproval: { include: { lines: { select: { id: true } },
        correctionCreditLines: { where: { status: 'ACTIVE' }, select: { id: true } },
        correctionDeductionLines: { where: { status: 'ACTIVE' }, select: { id: true } } } },
      payoutLines: { where: { status: { in: ['ACTIVE', 'PAID'] } }, select: { id: true } } } } },
  });
  const payoutApprovalIds = [...new Set(effectiveLines.map((line) => line.effectiveSettlementLine?.settlementApprovalId).filter((id): id is string => !!id))];
  const requiredCoverages = await db.financialCorrectionApprovedDeductionCoverage.findMany({
    where: { vendorId: batch.vendorId, status: 'ACTIVE', settlementApprovalId: { in: payoutApprovalIds } },
    select: { id: true },
  });
  for (const coverage of requiredCoverages) {
    if (!approvedDeductionLines.some((line) => line.coverageId === coverage.id)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_deduction_source_changed',
        reason: 'An approved-settlement deduction is missing from the payout.',
        payoutBatchLineId: payoutBatchId, financeLedgerEntryId: null,
      }));
    }
  }
  for (const line of approvedDeductionLines) {
    const coverage = line.coverage;
    const origin = coverage.settlementApproval;
    assertApprovedDeductionCoverage(coverage);
    const ordinary = effectiveLines.filter((candidate) =>
      candidate.effectiveSettlementLine?.settlementApprovalId === origin.id);
    const originCreditLines = creditLines.filter((candidate) =>
      candidate.settlementCreditLine.settlementApprovalId === origin.id);
    const originDeductionLines = deductionLines.filter((candidate) =>
      candidate.settlementDeductionLine.settlementApprovalId === origin.id);
    const signedNet = ordinary.reduce((sum, candidate) => sum +
      (candidate.effectiveSettlementLine?.payableImpactMinor ?? 0), 0) +
      originCreditLines.reduce((sum, candidate) => sum + candidate.amountMinor, 0) -
      originDeductionLines.reduce((sum, candidate) => sum + candidate.amountMinor, 0);
    const sameOriginReserved = approvedDeductionLines.filter((candidate) =>
      candidate.coverage.settlementApprovalId === origin.id)
      .reduce((sum, candidate) => sum + candidate.amountMinor, 0);
    if (line.status !== 'ACTIVE' || line.cancelledAt || line.paidAt ||
        line.amountMinor !== coverage.amountMinor || coverage.payoutLines.some((other) => other.id !== line.id) ||
        ordinary.length !== origin.lines.length ||
        originCreditLines.length !== origin.correctionCreditLines.length ||
        originDeductionLines.length !== origin.correctionDeductionLines.length ||
        signedNet !== origin.netPayableMinor || sameOriginReserved > signedNet) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_deduction_source_changed',
        reason: 'Approved-settlement deduction coverage no longer matches this payout.',
        payoutBatchLineId: line.id, financeLedgerEntryId: null,
      }));
    }
  }
  const deductionMinor = deductionLines.reduce((sum, line) => sum + line.amountMinor, 0) +
    approvedDeductionLines.reduce((sum, line) => sum + line.amountMinor, 0);
  if (deductionMinor !== toMinorUnits(batch.correctionDeductionAmount)) {
    blockers.push(buildPayoutBatchTransitionBlocker({
      code: 'correction_deduction_source_changed',
      reason: 'Correction deduction payout total differs from its frozen sources.',
      payoutBatchLineId: deductionLines[0]?.id ?? payoutBatchId, financeLedgerEntryId: null,
    }));
  }
  for (const line of deductionLines) {
    const source = line.settlementDeductionLine;
    assertFinancialCorrectionDeductionSource(source.deduction);
    const sameApprovalPayable = effectiveLines
      .filter((candidate) => candidate.effectiveSettlementLine?.settlementApprovalId === source.settlementApprovalId)
      .reduce((sum, candidate) => sum + (candidate.effectiveSettlementLine?.payableImpactMinor ?? 0), 0) +
      creditLines.filter((credit) => credit.settlementCreditLine.settlementApprovalId === source.settlementApprovalId)
        .reduce((sum, credit) => sum + credit.amountMinor, 0);
    if (line.status !== 'ACTIVE' || line.cancelledAt || line.paidAt || line.amountMinor <= 0 ||
        source.status !== 'ACTIVE' || source.cancelledAt || source.amountMinor !== line.amountMinor ||
        source.deduction.amountMinor !== line.amountMinor || source.deduction.vendorId !== batch.vendorId ||
        source.deduction.currency !== batch.currency || source.settlementApproval.status !== 'APPROVED' ||
        source.settlementApproval.vendorId !== batch.vendorId || source.settlementApproval.currency !== batch.currency ||
        sameApprovalPayable < line.amountMinor || source.payoutLines.some((other) => other.id !== line.id)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_deduction_source_changed',
        reason: 'Correction deduction source is no longer valid for this payout.',
        payoutBatchLineId: line.id, financeLedgerEntryId: null,
      }));
    }
  }
  if (deductionMinor > 0) {
    const debtEvents = await db.vendorBalanceEvent.findMany({
      where: { payoutBatchId, type: 'VENDOR_DEBT_OFFSET' }, select: { amountMinor: true },
    });
    const ordinaryMinor = batch.lines.reduce((sum, line) => sum + toMinorUnits(line.amountSnapshot), 0);
    const debtOffsetMinor = debtEvents.reduce((sum, event) => sum + event.amountMinor, 0);
    const expectedNetMinor = ordinaryMinor + creditMinor - deductionMinor - debtOffsetMinor - r1OffsetMinor;
    if (expectedNetMinor < 0 || expectedNetMinor !== toMinorUnits(batch.netAmount)) {
      blockers.push(buildPayoutBatchTransitionBlocker({
        code: 'correction_deduction_source_changed',
        reason: 'Correction deduction payout does not reconcile to its frozen net amount.',
        payoutBatchLineId: deductionLines[0]?.id ?? approvedDeductionLines[0]?.id ?? payoutBatchId,
        financeLedgerEntryId: null,
      }));
    }
  }

  if (blockers.length > 0) {
    throw new PayoutBatchTransitionRevalidationError(blockers);
  }
  return new Map(effectiveLines.map((line) => [line.id, line.effectiveSettlementLine!.id]));
}

export async function validatePayoutBatchBeforeTransition(payoutBatchId: string): Promise<void> {
  await prisma.$transaction(async (tx) => validatePayoutBatchBeforeTransitionWithClient(tx, payoutBatchId));
}

async function releaseCancelledPayoutSources(tx: Prisma.TransactionClient, batchId: string, cancelledAt: Date) {
    await tx.financialCorrectionCreditPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'CANCELLED', cancelledAt },
    });
    await tx.financialCorrectionDeductionPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'CANCELLED', cancelledAt },
    });
    await tx.financialCorrectionApprovedDeductionPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'CANCELLED', cancelledAt },
    });
}

async function releaseCancelledPayoutOffsetClaims(
  tx: Prisma.TransactionClient, batchId: string, cancelledAt: Date, actorId?: string,
  originalStatus: string = 'DRAFT',
) {
  const claims = await tx.payoutOffsetClaim.findMany({ where: { payoutBatchId: batchId } });
  if (claims.length === 0) return;
  const batch = await tx.payoutBatch.findUnique({
    where: { id: batchId }, select: { vendorId: true, currency: true, status: true, paidAt: true,
      netAmount: true, r1OffsetTotalMinor: true },
  });
  const reviewEvidence = originalStatus === 'REVIEW'
    ? await tx.payoutR1ReviewCancellationAttestation.findUnique({ where: { payoutBatchId: batchId } })
    : null;
  if (!batch || !['DRAFT', 'REVIEW'].includes(originalStatus) || batch.status !== 'CANCELLED' ||
      batch.paidAt || !actorId?.trim() ||
      (originalStatus === 'REVIEW' && (!reviewEvidence || !reviewEvidence.confirmedEftNotSent ||
        reviewEvidence.actorUserId !== actorId ||
        reviewEvidence.frozenNetMinor !== toMinorUnits(batch.netAmount) ||
        reviewEvidence.frozenOffsetMinor !== batch.r1OffsetTotalMinor)) ||
      claims.some((claim) => claim.status !== 'RESERVED' || claim.vendorId !== batch.vendorId ||
        claim.currency !== batch.currency || claim.payoutBatchId !== batchId)) {
    throw new Error('R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED');
  }
  for (const claim of claims) {
    const released = await tx.payoutOffsetClaim.updateMany({
      where: { id: claim.id, payoutBatchId: batchId, vendorId: batch.vendorId,
        currency: batch.currency, status: 'RESERVED' },
      data: { status: 'RELEASED', releasedBy: actorId.trim(), releasedAt: cancelledAt },
    });
    if (released.count !== 1) throw new Error('R1_PAYOUT_CLAIM_RELEASE_RACE');
  }
}

async function assertNoReservedPayoutOffsetClaims(tx: Prisma.TransactionClient, batchId: string) {
  if (await tx.payoutOffsetClaim.count({ where: { payoutBatchId: batchId, status: 'RESERVED' } })) {
    throw new Error('R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION');
  }
}

export async function cancelDraftPayoutBatchWithClient(
  tx: Prisma.TransactionClient, batchId: string, cancelledAt: Date, actorId?: string, compatiblePaymentOwner = false,
) {
  // Caller (Financial Correction) already holds the vendor lock before the payout row lock.
  const cancellation = await tx.payoutBatch.updateMany({
    where: { id: batchId, status: 'DRAFT', paidAt: null },
    data: { status: 'CANCELLED' },
  });
  if (cancellation.count !== 1) throw new Error('DRAFT_PAYOUT_STATE_CHANGED');
  await releaseCancelledPayoutOffsetClaims(tx, batchId, cancelledAt, actorId);
  await releaseCancelledPayoutSources(tx, batchId, cancelledAt);
  if(!compatiblePaymentOwner)await tx.settlementPaymentAllocation.updateMany({where:{payoutBatchId:batchId,status:'ACTIVE'},data:{status:'RELEASED',releasedAt:cancelledAt,cancelledBy:actorId,cancellationReason:'Existing Financial Correction DRAFT cancellation contract'}});
}

export async function cancelReviewPayoutBatchWithClient(tx: Prisma.TransactionClient, batchId: string, cancelledAt: Date, compatiblePaymentOwner = false) {
  await assertNoReservedPayoutOffsetClaims(tx, batchId);
  const cancellation = await tx.payoutBatch.updateMany({
    where: { id: batchId, status: 'REVIEW', paidAt: null },
    data: { status: 'CANCELLED' },
  });
  if (cancellation.count !== 1) throw new Error('REVIEW_PAYOUT_STATE_CHANGED');
  await releaseCancelledPayoutSources(tx, batchId, cancelledAt);
  if(!compatiblePaymentOwner)await tx.settlementPaymentAllocation.updateMany({where:{payoutBatchId:batchId,status:'ACTIVE'},data:{status:'RELEASED',releasedAt:cancelledAt,confirmedEftNotSent:true,cancellationReason:'Existing authorized Financial Correction REVIEW no-EFT cancellation contract'}});
}

/** Isolated R1 pre-EFT recovery; deliberately not registered in Admin routes. */
export async function cancelR1ReviewPayoutBeforeEft(input: {
  payoutBatchId: string;
  actorUserId: string;
  reason: string;
  confirmEftNotSent: boolean;
}): Promise<PayoutBatchDto> {
  const reason = input.reason?.trim();
  if (!input.payoutBatchId?.trim() || !input.actorUserId?.trim() || !reason ||
      reason.length > 500 || input.confirmEftNotSent !== true) {
    throw new Error('R1_REVIEW_EFT_NOT_SENT_ATTESTATION_REQUIRED');
  }
  return prisma.$transaction(async (tx) => {
    const initial = await tx.payoutBatch.findUnique({ where: { id: input.payoutBatchId },
      select: { vendorId: true } });
    if (!initial) throw new Error('R1_REVIEW_PAYOUT_NOT_FOUND');
    const vendor = await coordinateFinancialVendor(tx, initial.vendorId);
    if (vendor.length !== 1) throw new Error('R1_REVIEW_VENDOR_NOT_FOUND');
    await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "PayoutBatch" WHERE "id" = ${input.payoutBatchId} FOR UPDATE
    `);
    const actor = await tx.user.findUnique({ where: { id: input.actorUserId },
      select: { role: true, status: true } });
    if (actor?.role !== 'ADMIN' || actor.status !== 'active') throw new Error('R1_ACTIVE_ADMIN_REQUIRED');
    const authority = await assertR1PayoutMonetaryAuthority(tx, input.payoutBatchId);
    if (authority.batch.status !== 'REVIEW' || authority.batch.eftExecutedAt ||
        authority.batch.eftAttestedAt || authority.batch.paidAt) {
      throw new Error('R1_REVIEW_EXTERNAL_EFT_STATE_UNSAFE');
    }
    const [{ cancelledAt }] = await tx.$queryRaw<Array<{ cancelledAt: Date }>>(Prisma.sql`
      SELECT clock_timestamp() AS "cancelledAt"
    `);
    await tx.payoutR1ReviewCancellationAttestation.create({ data: {
      payoutBatchId: input.payoutBatchId, actorUserId: input.actorUserId,
      reason, confirmedEftNotSent: true, frozenNetMinor: authority.netCashMinor,
      frozenOffsetMinor: authority.offsetMinor, confirmedAt: cancelledAt,
    } });
    const changed = await tx.payoutBatch.updateMany({ where: {
      id: input.payoutBatchId, vendorId: initial.vendorId, status: 'REVIEW', paidAt: null,
      eftExecutedAt: null, eftAttestedAt: null,
    }, data: { status: 'CANCELLED' } });
    if (changed.count !== 1) throw new Error('R1_REVIEW_PAYOUT_STATE_CHANGED');
    await releaseCancelledPayoutOffsetClaims(tx, input.payoutBatchId, cancelledAt, input.actorUserId, 'REVIEW');
    await releaseCancelledPayoutSources(tx, input.payoutBatchId, cancelledAt);
    const batch = await tx.payoutBatch.findUnique({ where: { id: input.payoutBatchId }, include: {
      lines: true, correctionCreditLines: true, correctionDeductionLines: true,
      approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true,
    } });
    if (!batch) throw new Error('R1_REVIEW_PAYOUT_NOT_FOUND');
    return mapPayoutBatch(batch);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function cancelPayoutBatch(batchId: string, actorId?: string): Promise<PayoutBatchDto> {
  return prisma.$transaction(async (tx) => {
    const [initialBatch] = await tx.$queryRaw<Array<{ vendorId: string; status: string; compatible?: boolean }>>(Prisma.sql`
      SELECT "vendorId", "status", EXISTS(SELECT 1 FROM "SettlementPaymentAllocation" p WHERE p."payoutBatchId" = ${batchId}) AS compatible FROM "PayoutBatch" WHERE "id" = ${batchId}
    `);
    if (!initialBatch) throw new Error('Payout batch not found.');
    const vendor = await coordinateFinancialVendor(tx, initialBatch.vendorId);
    if (vendor.length !== 1) throw new Error('Payout batch vendor not found.');
    if(initialBatch.compatible) throw new Error('SETTLEMENT_PAYMENT_COMPATIBLE_EXECUTOR_REQUIRED');
    const cancellation = await tx.payoutBatch.updateMany({
      where: {
        id: batchId,
        vendorId: initialBatch.vendorId,
        status: {
          notIn: ['PAID', 'CASHLESS_COMPLETED', 'CANCELLED', 'REVIEW'],
        },
        paidAt: null,
      },
      data: {
        status: 'CANCELLED',
      },
    });

    if (cancellation.count !== 1) {
      const currentBatch = await tx.payoutBatch.findUnique({
        where: {
          id: batchId,
        },
        select: {
          status: true,
          paidAt: true,
        },
      });

      if (!currentBatch) {
        throw new Error('Payout batch not found.');
      }
      if (currentBatch.status === 'PAID' || currentBatch.paidAt) {
        throw new Error('Paid payout batches cannot be cancelled.');
      }
      if (currentBatch.status === 'CASHLESS_COMPLETED') {
        throw new Error('Cashless completed payout batches cannot be cancelled.');
      }
      if (currentBatch.status === 'REVIEW') {
        throw new Error('REVIEW_GENERAL_CANCELLATION_FORBIDDEN');
      }

      throw new Error('Payout batch could not be cancelled because its status changed.');
    }

    const cancelledAt = new Date();
    await releaseCancelledPayoutOffsetClaims(tx, batchId, cancelledAt, actorId, initialBatch.status);
    await releaseCancelledPayoutSources(tx, batchId, cancelledAt);

    const batch = await tx.payoutBatch.findUnique({
      where: {
        id: batchId,
      },
      include: {
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
        lines: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!batch) {
      throw new Error('Payout batch not found.');
    }

    return mapPayoutBatch(batch);
  });
}

function normalizeOptionalPaymentEvidenceString(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function parseMarkPayoutBatchPaidInput(input: MarkPayoutBatchPaidDto) {
  if (!input.paidAt) {
    throw new Error('paidAt is required.');
  }

  const paidAt = new Date(input.paidAt);
  if (!Number.isFinite(paidAt.getTime())) {
    throw new Error('paidAt must be a valid date.');
  }

  return {
    paidAt,
    eftDeclaredAt: normalizeOptionalPaymentEvidenceString(input.eftDeclaredAt),
    eftExecutedAt: input.eftDeclaredAt?.trim() ? parseAdminDeclaredEftTime(input.eftDeclaredAt.trim()) : null,
    paymentReference: normalizeOptionalPaymentEvidenceString(input.paymentReference),
    internalNote: normalizeOptionalPaymentEvidenceString(input.internalNote),
  };
}

function buildPayoutPaidEvents(input: {
  batch: {
    id: string;
    vendorId: string;
    netAmount: unknown;
    currency: string;
    lines: Array<{
      id: string;
      financeLedgerEntryId: string;
      settlementApprovalLineId: string | null;
      amountSnapshot: unknown;
    }>;
  };
  paidAt: Date;
  paidByUserId: string;
  paymentReference: string | null;
  internalNote: string | null;
  effectiveSettlementLineIds: Map<string, string>;
  paymentExecutionEvidence?: Prisma.InputJsonObject;
}): CreateFinanceEventInput[] {
  return input.batch.lines.map((line) => {
    const settlementApprovalLineId = input.effectiveSettlementLineIds.get(line.id);
    if (!settlementApprovalLineId) {
      throw new Error('Payout line is missing approved settlement traceability.');
    }
    const metadata: Prisma.InputJsonObject = {
      ...input.paymentExecutionEvidence,
      paymentSource: 'manual_eft',
      payoutBatchId: input.batch.id,
      payoutBatchLineId: line.id,
      settlementApprovalLineId,
      paidAt: input.paidAt.toISOString(),
      paidByUserId: input.paidByUserId,
      batchNetAmount: toAmountString(toNumber(input.batch.netAmount)),
      lineAmountSnapshot: toAmountString(toNumber(line.amountSnapshot)),
      ...(input.paymentReference ? { paymentReference: input.paymentReference } : {}),
      ...(input.internalNote ? { internalNote: input.internalNote } : {}),
    };

    return {
      vendorId: input.batch.vendorId,
      financeLedgerEntryId: line.financeLedgerEntryId,
      eventType: FinanceEventType.PAYOUT_PAID,
      amountMinor: toMinorUnits(line.amountSnapshot),
      currency: input.batch.currency,
      referenceType: 'payout_batch',
      referenceId: input.batch.id,
      metadataJson: metadata,
      createdBy: input.paidByUserId,
      idempotencyKey: `payout-batch:${input.batch.id}:mark-paid:${settlementApprovalLineId}`,
    };
  });
}

export async function markPayoutBatchReview(batchId: string): Promise<PayoutBatchDto> {
  return prisma.$transaction(async (tx) => {
    const [initialBatch] = await tx.$queryRaw<Array<{ vendorId: string }>>(Prisma.sql`
      SELECT "vendorId" FROM "PayoutBatch" WHERE "id" = ${batchId}
    `);
    if (!initialBatch) throw new Error('Payout batch not found.');
    const vendor = await coordinateFinancialVendor(tx, initialBatch.vendorId);
    if (vendor.length !== 1) throw new Error('Payout batch vendor not found.');
    await assertNoReservedPayoutOffsetClaims(tx, batchId);
    await validatePayoutBatchBeforeTransitionWithClient(tx, batchId);

    const transition = await tx.payoutBatch.updateMany({
      where: { id: batchId, vendorId: initialBatch.vendorId, status: 'DRAFT', paidAt: null },
      data: { status: 'REVIEW' },
    });
    if (transition.count !== 1) throw new Error('Payout batch must still be DRAFT to enter review.');
    const batch = await tx.payoutBatch.findUnique({
      where: { id: batchId },
      include: {
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
        lines: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });
    if (!batch) throw new Error('Payout batch not found.');
    return mapPayoutBatch(batch);
  });
}

/** R1 transition is deliberately not registered on the ordinary Admin route. */
export async function markR1PayoutBatchReview(batchId: string): Promise<PayoutBatchDto> {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.payoutBatch.findUnique({ where: { id: batchId }, select: { vendorId: true } });
    if (!initial) throw new Error('Payout batch not found.');
    const vendor = await coordinateFinancialVendor(tx, initial.vendorId);
    if (vendor.length !== 1) throw new Error('R1_VENDOR_NOT_FOUND');
    await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "PayoutBatch" WHERE "id" = ${batchId} FOR UPDATE
    `);
    const authority = await assertR1PayoutMonetaryAuthority(tx, batchId,
      { requireCurrentOwnRefundCoverage: true });
    if (authority.batch.status !== 'DRAFT') throw new Error('R1_PAYOUT_REVIEW_STATE_CHANGED');
    const claimCoveredRefunds = await proveR1ClaimCoveredRefunds(tx, batchId);
    await validatePayoutBatchBeforeTransitionWithClient(tx, batchId, authority.offsetMinor,
      claimCoveredRefunds);
    const changed = await tx.payoutBatch.updateMany({
      where: { id: batchId, vendorId: initial.vendorId, status: 'DRAFT', paidAt: null },
      data: { status: 'REVIEW' },
    });
    if (changed.count !== 1) throw new Error('R1_PAYOUT_REVIEW_STATE_CHANGED');
    const batch = await tx.payoutBatch.findUnique({ where: { id: batchId },
      include: { lines: true, correctionCreditLines: true, correctionDeductionLines: true,
        approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true } });
    if (!batch) throw new Error('Payout batch not found.');
    return mapPayoutBatch(batch);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Isolated R1-only operation. No production route or worker invokes it. */
export async function completeR1CashlessPayout(input: {
  payoutBatchId: string;
  actorUserId: string;
  reason: string;
  confirmCashlessCompletion: boolean;
  confirmEftNotSent: boolean;
}): Promise<PayoutBatchDto> {
  const reason = input.reason?.trim();
  if (!input.payoutBatchId?.trim() || !input.actorUserId?.trim() || !reason ||
      reason.length > 500 || input.confirmCashlessCompletion !== true ||
      input.confirmEftNotSent !== true) {
    throw new Error('R1_CASHLESS_ADMIN_CONFIRMATION_REQUIRED');
  }
  return prisma.$transaction(async (tx) => {
    const initial = await tx.payoutBatch.findUnique({ where: { id: input.payoutBatchId },
      select: { vendorId: true } });
    if (!initial) throw new Error('R1_CASHLESS_PAYOUT_NOT_FOUND');
    const vendor = await coordinateFinancialVendor(tx, initial.vendorId);
    if (vendor.length !== 1) throw new Error('R1_CASHLESS_VENDOR_NOT_FOUND');
    await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "PayoutBatch" WHERE "id" = ${input.payoutBatchId} FOR UPDATE
    `);
    const actor = await tx.user.findUnique({ where: { id: input.actorUserId },
      select: { role: true, status: true } });
    if (actor?.role !== 'ADMIN' || actor.status !== 'active') throw new Error('R1_ACTIVE_ADMIN_REQUIRED');
    const priorCompletion = await tx.payoutR1CashlessCompletion.findUnique({
      where: { payoutBatchId: input.payoutBatchId },
    });
    if (priorCompletion) {
      const completed = await tx.payoutBatch.findUnique({ where: { id: input.payoutBatchId }, include: {
        lines: true, correctionCreditLines: true, correctionDeductionLines: true,
        approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true,
      } });
      if (!completed || completed.status !== 'CASHLESS_COMPLETED' || completed.netAmount.mul(100).toNumber() !== 0 ||
          completed.paidAt || completed.eftExecutedAt || priorCompletion.actorUserId !== input.actorUserId ||
          priorCompletion.reason !== reason || completed.payoutOffsetClaims.length === 0 ||
          completed.payoutOffsetClaims.some((claim) => claim.status !== 'FINALIZED') ||
          completed.payoutOffsetClaims.reduce((sum, claim) => sum + claim.reservedAmountMinor, 0) !==
            priorCompletion.finalizedOffsetMinor) {
        throw new Error('R1_CASHLESS_IDEMPOTENCY_CONFLICT');
      }
      return mapPayoutBatch(completed);
    }
    const authority = await assertR1PayoutMonetaryAuthority(tx, input.payoutBatchId,
      { requireCurrentOwnRefundCoverage: true });
    const batch = authority.batch;
    if (batch.status !== 'REVIEW' || authority.netCashMinor !== 0 ||
        authority.approvedBaseMinor !== authority.offsetMinor) {
      throw new Error('R1_CASHLESS_ZERO_NET_REVIEW_REQUIRED');
    }
    if (batch.paidAt || batch.paidByUserId || batch.eftExecutedAt || batch.eftDeclaredAt ||
        batch.eftAttestedAt || batch.eftAttestedByUserId || batch.eftAmountMinor !== null ||
        batch.paymentReference) {
      throw new Error('R1_CASHLESS_EXTERNAL_EFT_STATE_UNSAFE');
    }
    const claimCoveredRefunds = await proveR1ClaimCoveredRefunds(tx, input.payoutBatchId);
    const effectiveSettlementLineIds = await validatePayoutBatchBeforeTransitionWithClient(
      tx, input.payoutBatchId, authority.offsetMinor, claimCoveredRefunds);
    if (effectiveSettlementLineIds.size !== batch.lines.length) {
      throw new Error('R1_CASHLESS_APPROVED_LINEAGE_CHANGED');
    }
    const [{ completedAt }] = await tx.$queryRaw<Array<{ completedAt: Date }>>(Prisma.sql`
      SELECT clock_timestamp() AS "completedAt"
    `);
    const finalized = await finalizeR1PayoutOffsetClaimsInTransaction(tx, {
      payoutBatchId: input.payoutBatchId, vendorId: batch.vendorId, currency: batch.currency,
      actorId: input.actorUserId, finalizedAt: completedAt,
    });
    if (finalized.finalizedAmountMinor !== authority.offsetMinor ||
        finalized.claimIds.length !== authority.claims.length) {
      throw new Error('R1_CASHLESS_FINALIZATION_RECONCILIATION_FAILED');
    }
    await tx.payoutR1CashlessCompletion.create({ data: {
      payoutBatchId: input.payoutBatchId, actorUserId: input.actorUserId,
      reason, confirmedNoEft: true, confirmedNetMinor: 0,
      finalizedOffsetMinor: finalized.finalizedAmountMinor,
      claimIdsJson: finalized.claimIds,
      completedAt,
    } });
    const changed = await tx.payoutBatch.updateMany({ where: {
      id: input.payoutBatchId, vendorId: batch.vendorId, status: 'REVIEW', paidAt: null,
      eftExecutedAt: null, eftAttestedAt: null,
    }, data: { status: 'CASHLESS_COMPLETED' } });
    if (changed.count !== 1) throw new Error('R1_CASHLESS_PAYOUT_STATE_CHANGED');
    const ledgerEntryIds = [...new Set(batch.lines.map((line) => line.financeLedgerEntryId))];
    const ledgerChanged = await tx.financeLedgerEntry.updateMany({ where: {
      id: { in: ledgerEntryIds }, vendorId: batch.vendorId,
      payoutStatus: { not: 'PAID' }, settledAt: null,
    }, data: { payoutStatus: 'CASHLESS_COMPLETED', settlementStatus: 'CASHLESS_COMPLETED' } });
    if (ledgerChanged.count !== ledgerEntryIds.length) {
      throw new Error('R1_CASHLESS_LEDGER_LINEAGE_CHANGED');
    }
    const completed = await tx.payoutBatch.findUnique({ where: { id: input.payoutBatchId }, include: {
      lines: true, correctionCreditLines: true, correctionDeductionLines: true,
      approvedDeductionLines: true, vendorBalanceEvents: true, payoutOffsetClaims: true,
    } });
    if (!completed) throw new Error('R1_CASHLESS_PAYOUT_NOT_FOUND');
    return mapPayoutBatch(completed);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function markPayoutBatchPaid(
  batchId: string,
  input: MarkPayoutBatchPaidDto,
  paidByUserId: string,
): Promise<PayoutBatchDto> {
  const paymentEvidence = parseMarkPayoutBatchPaidInput(input);
  return prisma.$transaction((tx) => markPayoutBatchPaidInTransaction(
    tx, batchId, paymentEvidence, paidByUserId, null,
  ));
}

/** Isolated R1 path; no Admin route or worker calls this service. */
export async function markR1PayoutBatchPaid(
  batchId: string,
  input: MarkPayoutBatchPaidDto,
  paidByUserId: string,
  actualEftAmountMinor: number,
): Promise<PayoutBatchDto> {
  const paymentEvidence = parseMarkPayoutBatchPaidInput(input);
  if (!paymentEvidence.eftExecutedAt || !paymentEvidence.eftDeclaredAt ||
      !Number.isSafeInteger(actualEftAmountMinor) || actualEftAmountMinor <= 0 ||
      !paidByUserId.trim()) throw new Error('R1_ACTUAL_EFT_ATTESTATION_REQUIRED');
  return prisma.$transaction((tx) => markPayoutBatchPaidInTransaction(
    tx, batchId, paymentEvidence, paidByUserId, actualEftAmountMinor,
  ), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function markPayoutBatchPaidInTransaction(
  tx: Prisma.TransactionClient,
  batchId: string,
  paymentEvidence: ReturnType<typeof parseMarkPayoutBatchPaidInput>,
  paidByUserId: string,
  actualR1EftAmountMinor: number | null,
  compatibleHistorical = false,
  paymentExecutionEvidence?: Prisma.InputJsonObject,
): Promise<PayoutBatchDto> {
    const [initialBatch] = await tx.$queryRaw<Array<{ vendorId: string }>>(Prisma.sql`
      SELECT "vendorId" FROM "PayoutBatch" WHERE "id" = ${batchId}
    `);
    if (!initialBatch) throw new Error('Payout batch not found.');
    const vendor = await coordinateFinancialVendor(tx, initialBatch.vendorId);
    if (vendor.length !== 1) throw new Error('Payout batch vendor not found.');
    await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id"
      FROM "PayoutBatch"
      WHERE "id" = ${batchId}
      FOR UPDATE
    `);

    const batch = await tx.payoutBatch.findUnique({
      where: {
        id: batchId,
      },
      include: {
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
        payoutOffsetClaims: true,
        lines: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!batch) {
      throw new Error('Payout batch not found.');
    }
    if (batch.vendorId !== initialBatch.vendorId) throw new Error('Payout batch vendor changed.');
    if (batch.status === 'PAID') {
      throw new Error('Payout batch is already paid.');
    }
    if (batch.status === 'CANCELLED') {
      throw new Error('Cancelled payout batches cannot be marked paid.');
    }
    if (batch.status !== 'REVIEW') {
      throw new Error('Only review payout batches can be marked paid.');
    }
    await coordinateManualPaymentReference(tx,batchId,paymentEvidence.paymentReference,false);
    const r1Authority = actualR1EftAmountMinor === null ? null :
      await assertR1PayoutMonetaryAuthority(tx, batchId);
    let missedRefunds: R1MissedRefundProof | null = null;
    if (r1Authority) {
      if (!paymentEvidence.eftExecutedAt || !paymentEvidence.eftDeclaredAt ||
          r1Authority.batch.status !== 'REVIEW' || r1Authority.netCashMinor <= 0 ||
          r1Authority.netCashMinor !== actualR1EftAmountMinor) {
        throw new Error('R1_ACTUAL_EFT_AMOUNT_OR_STATE_CONFLICT');
      }
      // The bank transfer is already external and immutable. Permit only
      // independently verified post-preparation refunds to remain outstanding.
      missedRefunds = await proveR1MissedRefundsForSentEft(tx, batchId, paymentEvidence.eftExecutedAt);
    } else {
      // Ordinary Admin Mark Paid remains fail-closed for every RESERVED claim.
      if (paymentEvidence.eftExecutedAt && await tx.payoutOffsetClaim.count({
        where: { payoutBatchId: batchId, status: 'RESERVED' },
      })) {
        const timing = await classifyR1EftRefundTiming(tx, batchId, paymentEvidence.eftExecutedAt);
        if (timing.unknownRefundLedgerIds.length) throw new Error('R1_EFT_REFUND_TIMING_UNKNOWN');
        if (timing.beforeEftRefundLedgerIds.length) throw new Error('R1_REFUND_ACCEPTED_BEFORE_EFT');
      }
      await assertNoReservedPayoutOffsetClaims(tx, batchId);
    }
    if (batch.lines.length === 0 && batch.correctionCreditLines.length === 0 &&
        batch.correctionDeductionLines.length === 0 && batch.approvedDeductionLines.length === 0) {
      throw new Error('Payout batch has no lines to mark paid.');
    }

    const effectiveSettlementLineIds = await validatePayoutBatchBeforeTransitionWithClient(
      tx, batchId, r1Authority?.offsetMinor ?? 0, missedRefunds?.bySaleLedgerId, compatibleHistorical,
    );

    const [{ attestedAt }] = await tx.$queryRaw<Array<{ attestedAt: Date }>>(Prisma.sql`
      SELECT clock_timestamp() AS "attestedAt"
    `);
    if (paymentEvidence.eftExecutedAt && paymentEvidence.eftExecutedAt.getTime() > attestedAt.getTime()) {
      throw new Error('EFT execution time cannot be after its Admin attestation.');
    }
    if (r1Authority) {
      await finalizeR1PayoutOffsetClaimsInTransaction(tx, {
        payoutBatchId: batchId, vendorId: batch.vendorId, currency: batch.currency,
        actorId: paidByUserId, finalizedAt: attestedAt,
      });
    }

    const batchUpdate = await tx.payoutBatch.updateMany({
      where: {
        id: batchId,
        status: 'REVIEW',
      },
      data: {
        status: 'PAID',
        paidAt: paymentEvidence.paidAt,
        paidByUserId,
        ...(paymentEvidence.eftExecutedAt && paymentEvidence.eftDeclaredAt ? {
          eftExecutedAt: paymentEvidence.eftExecutedAt,
          eftDeclaredAt: paymentEvidence.eftDeclaredAt,
          eftAttestedAt: attestedAt,
          eftAttestedByUserId: paidByUserId,
        } : {}),
        paymentReference: paymentEvidence.paymentReference,
        internalNote: paymentEvidence.internalNote,
        ...(r1Authority ? { eftAmountMinor: actualR1EftAmountMinor } : {}),
      },
    });
    if (batchUpdate.count !== 1) {
      throw new Error('Payout batch could not be marked paid because its status changed.');
    }
    if (missedRefunds && paymentEvidence.eftExecutedAt) {
      for (const refund of missedRefunds.records) {
        await tx.payoutR1MissedRefundReconciliation.create({ data: {
          payoutBatchId: batchId, vendorId: batch.vendorId, currency: batch.currency,
          refundFinanceLedgerEntryId: refund.refundFinanceLedgerEntryId,
          settlementRefundAdjustmentId: refund.settlementRefundAdjustmentId,
          acceptedAt: refund.acceptedAt, eftExecutedAt: paymentEvidence.eftExecutedAt,
          outstandingAmountMinor: refund.outstandingAmountMinor, recordedBy: paidByUserId,
        } });
      }
    }

    const ledgerEntryIds = [...new Set(batch.lines.map((line) => line.financeLedgerEntryId))];
    const ledgerUpdate = await tx.financeLedgerEntry.updateMany({
      where: {
        id: {
          in: ledgerEntryIds,
        },
      },
      data: {
        payoutStatus: 'PAID',
        settlementStatus: 'SETTLED',
        settledAt: paymentEvidence.paidAt,
      },
    });
    if (ledgerUpdate.count !== ledgerEntryIds.length) {
      throw new Error('Every payout batch ledger row must be updated before marking paid.');
    }

    const creditUpdate = await tx.financialCorrectionCreditPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'PAID', paidAt: paymentEvidence.paidAt },
    });
    if (creditUpdate.count !== batch.correctionCreditLines.length) {
      throw new Error('Every correction-credit payout line must be marked paid atomically.');
    }
    const deductionUpdate = await tx.financialCorrectionDeductionPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'PAID', paidAt: paymentEvidence.paidAt },
    });
    if (deductionUpdate.count !== batch.correctionDeductionLines.length) {
      throw new Error('Every correction-deduction payout line must be marked paid atomically.');
    }
    const approvedDeductionUpdate = await tx.financialCorrectionApprovedDeductionPayoutLine.updateMany({
      where: { payoutBatchId: batchId, status: 'ACTIVE' },
      data: { status: 'PAID', paidAt: paymentEvidence.paidAt },
    });
    if (approvedDeductionUpdate.count !== batch.approvedDeductionLines.length) {
      throw new Error('Every approved-settlement correction deduction must be marked paid atomically.');
    }

    await createEventsIdempotently(
      buildPayoutPaidEvents({
        batch,
        paidAt: paymentEvidence.paidAt,
        paidByUserId,
        paymentReference: paymentEvidence.paymentReference,
        internalNote: paymentEvidence.internalNote,
        effectiveSettlementLineIds,
        paymentExecutionEvidence,
      }),
      tx,
    );
    await createEventsIdempotently(batch.correctionCreditLines.map((line) => ({
      vendorId: batch.vendorId,
      eventType: FinanceEventType.PAYOUT_PAID,
      amountMinor: line.amountMinor,
      currency: batch.currency,
      referenceType: 'payout_batch',
      referenceId: batch.id,
      metadataJson: {
        paymentSource: 'manual_eft', payoutBatchId: batch.id,
        financialCorrectionCreditPayoutLineId: line.id,
        settlementCreditLineId: line.settlementCreditLineId,
        paidAt: paymentEvidence.paidAt.toISOString(), paidByUserId,
      },
      createdBy: paidByUserId,
      idempotencyKey: `payout-batch:${batch.id}:mark-paid:correction-credit:${line.settlementCreditLineId}`,
    })), tx);
    await createEventsIdempotently(batch.correctionDeductionLines.map((line) => ({
      vendorId: batch.vendorId,
      eventType: FinanceEventType.PAYOUT_PAID,
      amountMinor: -line.amountMinor,
      currency: batch.currency,
      referenceType: 'payout_batch',
      referenceId: batch.id,
      metadataJson: {
        paymentSource: 'manual_eft', payoutBatchId: batch.id,
        financialCorrectionDeductionPayoutLineId: line.id,
        settlementDeductionLineId: line.settlementDeductionLineId,
        paidAt: paymentEvidence.paidAt.toISOString(), paidByUserId,
      },
      createdBy: paidByUserId,
      idempotencyKey: `payout-batch:${batch.id}:mark-paid:correction-deduction:${line.settlementDeductionLineId}`,
    })), tx);
    await createEventsIdempotently(batch.approvedDeductionLines.map((line) => ({
      vendorId: batch.vendorId,
      eventType: FinanceEventType.PAYOUT_PAID,
      amountMinor: -line.amountMinor,
      currency: batch.currency,
      referenceType: 'payout_batch',
      referenceId: batch.id,
      metadataJson: {
        paymentSource: 'manual_eft', payoutBatchId: batch.id,
        approvedDeductionPayoutLineId: line.id,
        coverageId: line.coverageId,
        paidAt: paymentEvidence.paidAt.toISOString(), paidByUserId,
      },
      createdBy: paidByUserId,
      idempotencyKey: `payout-batch:${batch.id}:mark-paid:approved-deduction:${line.coverageId}`,
    })), tx);

    const paidBatch = await tx.payoutBatch.findUnique({
      where: {
        id: batchId,
      },
      include: {
        vendorBalanceEvents: true,
        correctionCreditLines: true,
        correctionDeductionLines: true,
        approvedDeductionLines: true,
        payoutOffsetClaims: true,
        lines: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!paidBatch) {
      throw new Error('Payout batch not found.');
    }

    return mapPayoutBatch(paidBatch);
}

function normalizePercent(value: number | undefined, fallback: number) {
  if (value === undefined) {
    return fallback;
  }

  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error('Percent values must be between 0 and 100.');
  }

  return Math.round(value * 100) / 100;
}

function normalizeShippingMode(value: VendorFinancialProfileUpdateDto['shippingMode'] | undefined, fallback: ShippingMode) {
  return value ?? fallback;
}

function normalizeSettlementDelayDaysInput(value: number | undefined, fallback: number) {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isFinite(value) || value < 0 || value > 365) {
    throw new Error('Settlement delay days must be between 0 and 365.');
  }
  return Math.round(value);
}

function normalizeSettlementFrequencyTypeInput(
  value: VendorFinancialProfileUpdateDto['settlementFrequencyType'],
  fallback: VendorFinancialProfileDto['settlementFrequencyType'],
) {
  if (value === undefined) {
    return fallback;
  }
  if (!SUPPORTED_SETTLEMENT_FREQUENCY_TYPES.has(value)) {
    throw new Error('settlementFrequencyType must be WEEKLY or BIWEEKLY.');
  }
  return value;
}

function normalizeWeeklySettlementDayInput(
  value: VendorFinancialProfileUpdateDto['weeklySettlementDay'],
  fallback: VendorFinancialProfileDto['weeklySettlementDay'],
) {
  if (value === undefined) {
    return fallback;
  }
  if (!SUPPORTED_SETTLEMENT_WEEKDAYS.has(value)) {
    throw new Error('weeklySettlementDay must be MONDAY, TUESDAY, WEDNESDAY, THURSDAY, or FRIDAY.');
  }
  return value;
}

export async function upsertVendorFinancialProfile(
  vendorId: string,
  input: VendorFinancialProfileUpdateDto,
  auditContext: {
    actor?: VendorProfileAuditActor | null;
    reason?: string | null;
    source?: string;
  } = {},
): Promise<VendorFinancialProfileDto> {
  const existing = await getAdminVendorFinancialProfile(vendorId);
  const commissionPercent = normalizePercent(input.commissionPercent, toNumber(existing.commissionPercent));
  const commissionVatPercent = normalizePercent(input.commissionVatPercent, toNumber(existing.commissionVatPercent));
  const shippingMode = normalizeShippingMode(input.shippingMode, existing.shippingMode);
  const fixedShippingFee =
    input.fixedShippingFee === undefined
      ? existing.fixedShippingFee === null
        ? null
        : toNumber(existing.fixedShippingFee)
      : input.fixedShippingFee;
  const settlementDelayDays = normalizeSettlementDelayDaysInput(
    input.settlementDelayDays,
    existing.settlementDelayDays ?? DEFAULT_SETTLEMENT_DELAY_DAYS,
  );
  const settlementFrequencyType = normalizeSettlementFrequencyTypeInput(
    input.settlementFrequencyType,
    existing.settlementFrequencyType ?? DEFAULT_SETTLEMENT_FREQUENCY_TYPE,
  );
  const weeklySettlementDay = normalizeWeeklySettlementDayInput(
    input.weeklySettlementDay,
    existing.weeklySettlementDay ?? DEFAULT_WEEKLY_SETTLEMENT_DAY,
  );

  if (fixedShippingFee !== null && (!Number.isFinite(fixedShippingFee) || fixedShippingFee < 0)) {
    throw new Error('Fixed shipping fee must be zero or greater.');
  }

  const profile = await prisma.vendorFinancialProfile.upsert({
    where: {
      vendorId,
    },
    update: {
      commissionPercent,
      commissionVatPercent,
      deductShippingEnabled: input.deductShippingEnabled ?? existing.deductShippingEnabled,
      shippingMode: shippingMode.toUpperCase() as 'DISABLED' | 'FIXED' | 'EXTERNAL_PROVIDER',
      fixedShippingFee,
      settlementDelayDays,
      settlementFrequencyType,
      weeklySettlementDay,
      autoSettlementDraftEnabled: input.autoSettlementDraftEnabled ?? existing.autoSettlementDraftEnabled,
      autoSettlementApproveEnabled: input.autoSettlementApproveEnabled ?? existing.autoSettlementApproveEnabled,
      autoSettlementInvoiceEnabled: input.autoSettlementInvoiceEnabled ?? existing.autoSettlementInvoiceEnabled,
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    create: {
      vendorId,
      commissionPercent,
      commissionVatPercent,
      deductShippingEnabled: input.deductShippingEnabled ?? existing.deductShippingEnabled,
      shippingMode: shippingMode.toUpperCase() as 'DISABLED' | 'FIXED' | 'EXTERNAL_PROVIDER',
      fixedShippingFee,
      settlementDelayDays,
      settlementFrequencyType,
      weeklySettlementDay,
      autoSettlementDraftEnabled: input.autoSettlementDraftEnabled ?? existing.autoSettlementDraftEnabled,
      autoSettlementApproveEnabled: input.autoSettlementApproveEnabled ?? existing.autoSettlementApproveEnabled,
      autoSettlementInvoiceEnabled: input.autoSettlementInvoiceEnabled ?? existing.autoSettlementInvoiceEnabled,
      active: input.active ?? true,
    },
  });

  const mappedProfile = mapProfile(profile, vendorId);
  await auditVendorProfileChanges({
    vendorId,
    section: 'finance_policy',
    before: existing as unknown as Record<string, unknown>,
    after: mappedProfile as unknown as Record<string, unknown>,
    fields: [
      'commissionPercent',
      'commissionVatPercent',
      'deductShippingEnabled',
      'shippingMode',
      'fixedShippingFee',
      'settlementDelayDays',
      'settlementFrequencyType',
      'weeklySettlementDay',
      'autoSettlementDraftEnabled',
      'autoSettlementApproveEnabled',
      'autoSettlementInvoiceEnabled',
      'active',
    ],
    actor: auditContext.actor,
    reason: auditContext.reason,
    source: auditContext.source ?? 'admin_finance_policy_update',
  });

  return mappedProfile;
}

/** Compatible per-Settlement historical owner. Caller owns economic Vendor.
 * Existing monetary formulas/selected line checks are reused, never target money. */
export async function prepareHistoricalSettlementPaymentInTransaction(tx:Prisma.TransactionClient,
 input:{vendorId:string;settlementId:string},actorId:string,verifiedVendor:(id:string)=>void) {
 const c=await resolveSettlementFinancialContract(tx,input.settlementId,input.vendorId);
 if(c.contract!=='HISTORICAL'||c.status!=='APPROVED')throw new Error('HISTORICAL_PAYMENT_AUTHORITY_REQUIRED');
 const batch=await preparePayoutBatchInTransaction(tx,{vendorId:input.vendorId},actorId,false,verifiedVendor,input.settlementId);
 return {...batch,netAmount:new Prisma.Decimal(batch.netAmount)};
}
export async function validateHistoricalSettlementPaymentInTransaction(tx:Prisma.TransactionClient,id:string){
 return validatePayoutBatchBeforeTransitionWithClient(tx,id,0,undefined,true);
}
export async function completeHistoricalSettlementPaymentInTransaction(tx:Prisma.TransactionClient,id:string,input:MarkPayoutBatchPaidDto,actorId:string,evidence:Prisma.InputJsonObject){
 return markPayoutBatchPaidInTransaction(tx,id,parseMarkPayoutBatchPaidInput(input),actorId,null,true,evidence);
}

type HistoryQueueItem={source:'ready';id:string;vendorId:string;dashboard:FinanceDashboardDto}|{source:'batch';id:string;vendorId:string;batch:PayoutBatchDto};
const parseSafeDate=(v:string|null|undefined)=>v&&Number.isFinite(Date.parse(v))?new Date(v):null;
const historyShortDate=(v:string,zone:string)=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:zone}).format(new Date(v));
function getAmountValue(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  const trimmed = value.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    return numeric;
  }

  const sanitized = trimmed.replace(/[^\d,.-]/g, '');
  const lastComma = sanitized.lastIndexOf(',');
  const lastDot = sanitized.lastIndexOf('.');
  const decimalSeparator = lastComma > lastDot ? ',' : '.';
  const normalized = sanitized
    .replace(decimalSeparator === ',' ? /\./g : /,/g, '')
    .replace(decimalSeparator, '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasAmount(value: string | null | undefined) {
  return Math.abs(getAmountValue(value)) > 0.0001;
}

function getPaymentPeriodKey(item: HistoryQueueItem) {
  if (item.source === 'ready') {
    return 'current';
  }
  const date = parseSafeDate(item.batch.createdAt || item.batch.updatedAt);
  return date ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}` : 'unknown';
}

function getPaymentLabel(item: HistoryQueueItem,zone='UTC') {
  if (item.source === 'ready') {
    return {
      primary: item.dashboard.payoutBatchSummary?.eligibleClosureCount &&
        item.dashboard.payoutBatchSummary.eligibleClosureCount===item.dashboard.payoutBatchSummary.eligibleSettlementCount
        ? 'Financial closure without EFT' : 'Preparation estimate',
      secondary: `${item.dashboard.payoutBatchSummary?.eligibleRowCount ?? 0} eligible ledger records${(item.dashboard.payoutBatchSummary?.eligibleCreditCount ?? 0) > 0 ? ` · ${item.dashboard.payoutBatchSummary?.eligibleCreditCount} correction credit` : ''}`,
    };
  }
  return {
    primary: 'Payment draft',
    secondary: historyShortDate(item.batch.createdAt,zone),
  };
}

function getGrossAmount(item: HistoryQueueItem) {
  if (item.source === 'ready') {
    return item.dashboard.payoutBatchSummary?.eligibleNetAmount ?? 'Estimate unavailable';
  }
  return item.batch.grossAmount;
}

function getNetPayable(item: HistoryQueueItem) {
  if (item.source === 'ready') {
    const summary = item.dashboard.payoutBatchSummary;
    return summary?.netEligibleAfterDebtOffset ?? summary?.eligibleNetAmount ?? 'Estimate unavailable';
  }
  return item.batch.netAmount;
}

function getQueueStatus(item: HistoryQueueItem): string {
  if (item.source === 'ready') {
    return 'Preparation estimate';
  }
  if (item.batch.status === 'draft') {
    return 'Needs Review';
  }
  if (item.batch.status === 'review') {
    return 'In Review';
  }
  if (item.batch.status === 'approved') {
    return 'Approved';
  }
  if (item.batch.status === 'execution_pending') {
    return 'In Review';
  }
  if (item.batch.status === 'paid') {
    return 'Paid';
  }
  if (item.batch.status === 'cashless_completed') {
    return 'Cashless Completed';
  }
  if (item.batch.status === 'paid_placeholder') {
    return 'In Review';
  }
  if (item.batch.status === 'cancelled') {
    return 'Cancelled';
  }
  return 'In Review';
}

function getIssues(item: HistoryQueueItem) { return getPaymentPreparationGuidance(item).issues; }

function getWaitingReason(item: HistoryQueueItem) { return getPaymentPreparationGuidance(item).guidance; }

function getNextAction(item: HistoryQueueItem): string {
  if (item.source === 'ready') {
    return 'Request preparation';
  }
  if (item.batch.status === 'draft') {
    return 'Mark for Review';
  }
  if (item.batch.status === 'review') {
    return hasAmount(item.batch.r1OffsetAmount) && !hasAmount(item.batch.netAmount) ? 'Complete Cashless' : 'Mark Paid';
  }
  return 'No action available';
}

function matchesWorkflow(item: HistoryQueueItem, workflow: string) {
  if (workflow === 'all') {
    return true;
  }
  if (workflow === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  if (item.source !== 'batch') {
    return false;
  }
  if (workflow === 'paid') {
    return item.batch.status === 'paid';
  }
  if (workflow === 'approved') {
    return item.batch.status === 'approved' || item.batch.status === 'execution_pending';
  }
  return item.batch.status === workflow;
}

function matchesStatusFilter(item: HistoryQueueItem, statusFilter: string) {
  if (statusFilter === 'all') {
    return true;
  }
  if (statusFilter === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  return item.source === 'batch' && item.batch.status === statusFilter;
}

function buildSearchHaystack(item: HistoryQueueItem, vendorLabel: string,zone:string) {
  const payment = getPaymentLabel(item,zone);
  return [
    vendorLabel,
    item.vendorId,
    payment.primary,
    payment.secondary,
    ...(item.source==='batch'?[item.batch.id,item.batch.paymentReference]:[]),
    getQueueStatus(item),
    item.source==='ready'?'ready_to_prepare ready':null,
    getNextAction(item),
    getIssues(item).join(' '),
    getWaitingReason(item),
    getGrossAmount(item),
    getNetPayable(item),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** Complete read-only presentation queue; never executable payment authority. */
export async function getPayoutHistoryPage(scope:import('./finance.types.js').FinanceHistoryScope,input:unknown):Promise<import('./finance.types.js').PaymentQueueHistory>{
 const protocol=historyQuery('payouts',input,scope),q=protocol.query;
 return prisma.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;
 const [batches,dashboard,vendor]=await Promise.all([
 tx.payoutBatch.findMany({where:{vendorId:scope.vendorId},
    include: {
      _count: {
        select: {
          lines: true,
          correctionCreditLines: true,
          correctionDeductionLines: true,
          approvedDeductionLines: true,
        },
      },
      vendorBalanceEvents: true,
      payoutOffsetClaims: true,
      correctionCreditLines: true,
      correctionDeductionLines: true,
      approvedDeductionLines: true,
    },
 }),getVendorFinanceDashboard(scope.vendorId,{limit:1},tx),tx.vendor.findUniqueOrThrow({where:{id:scope.vendorId},select:{name:true}})]);
 const mapped=batches.map(mapPayoutBatch),summary=dashboard.payoutBatchSummary;
 // Match existing real frontend transport formatting for Ready search/high-value predicates only.
 const money=(v:string)=>Number(v).toLocaleString('en-US',{style:'currency',currency:'TRY',minimumFractionDigits:2,maximumFractionDigits:2});
 const displayed={...dashboard,summary:{...dashboard.summary,grossSales:money(dashboard.summary.grossSales),payableBalance:money(dashboard.summary.payableBalance??'0')},payoutBatchSummary:summary?{...summary,eligibleNetAmount:money(summary.eligibleNetAmount),netEligibleAfterDebtOffset:money(summary.netEligibleAfterDebtOffset)}:summary};
 const ready:HistoryQueueItem|null=summary&&(summary.eligibleSettlementCount??0)>0?{source:'ready',id:'ready:'+scope.vendorId,vendorId:scope.vendorId,dashboard:displayed}:null;
 const items:HistoryQueueItem[]=[...(ready?[ready]:[]),...mapped.map(batch=>({source:'batch' as const,id:'batch:'+batch.id,vendorId:batch.vendorId,batch}))];
 const advanced=items.filter(item=>matchesStatusFilter(item,q.status)&&(q.period==='all'||getPaymentPeriodKey(item)===q.period)&&(q.highValueOnly!=='true'||Math.abs(getAmountValue(getNetPayable(item)))>=100000)&&referenceMatch(q.q,[buildSearchHaystack(item,vendor.name,q.labelTimeZone)]));
 const tabs=['all','ready_to_prepare','draft','review','approved','paid','cashless_completed','cancelled'],workflowCounts=Object.fromEntries(tabs.map(tab=>[tab,advanced.filter(item=>matchesWorkflow(item,tab)).length]));
 const matching=advanced.filter(item=>matchesWorkflow(item,q.workflow)),readyMatch=matching.some(item=>item.source==='ready'),persisted=matching.flatMap(item=>item.source==='batch'?[item.batch]:[]);
 const window=historyWindow(mapped,persisted,protocol,readyMatch?1:0);window.page.totalRecords=items.length;window.page.matchingCount=matching.length;
 const [clock]=await tx.$queryRaw<Array<{at:Date}>>`SELECT transaction_timestamp() AS at`;
 return {scope:{vendorId:scope.vendorId,audience:scope.audience},asOf:clock.at.toISOString(),page:window.page,items:window.rows,ready:readyMatch&&!protocol.requestCursor?dashboard:null,payoutTotalRecords:mapped.length,payoutMatchingCount:persisted.length,readinessMatches:readyMatch?1:0,workflowCounts,periodOptions:[...new Set(items.map(getPaymentPeriodKey))].sort().reverse()};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
