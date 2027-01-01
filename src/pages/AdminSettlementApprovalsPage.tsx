import {formatFinanceTimestamp} from '../lib/financePositionPresentation';
import {SettlementOrderSummary} from '../features/finance/SettlementOrderSummary';
import { formatSettlementDateUtc, settlementSummaryPeriodLabel } from '../../backend/src/modules/finance/settlement-search-presentation';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  KPIStatCard,
  MetadataGroup,
  MetadataRow,
  OperationalTable,
  OperationalTableRow,
  SectionErrorRetry,
  StatusBadge,
} from '../components/OperationalPrimitives';
import { useAppReadiness } from '../lib/appReadiness';
import { ApiError } from '../lib/api/errors';
import { getCurrentVendorContext, onSessionReset, onVendorChange } from '../lib/auth';
import { SettlementAutoApprovalHistory } from './SettlementAutoApprovalHistory';
import {
  approveSettlementApproval,
  cancelSettlementApproval,
  createSettlementApprovalDraft,
  executeSettlementLogoCommissionInvoiceCreate,
  getDatabaseHealth,
  getSettlementApproval,
  getSettlementApprovalReadiness,
  getSettlementCancellationEligibility,
  getSettlementApprovalAudit,
  getSettlementCommissionInvoiceDiagnostics,
  getSettlementCommissionInvoiceRecords,
  listSettlementApprovals,
  listSettlementHistory, listSettlementPeriods, getSettlementWorkflowCounts,
  type SettlementHistoryQuery, type SettlementHistoryPage, type SettlementWorkflowCounts,
  persistLogoSalesInvoiceSync,
  persistSettlementLogoCommissionInvoiceRequestSnapshot,
  previewLogoOutgoingInvoiceSync,
  previewSettlementApproval,
  previewSettlementLogoCommissionInvoice,
  type DatabaseHealthResponse,
  type SettlementApproval,
  type SettlementApprovalReadiness,
  type SettlementCancellationEligibility,
  type SettlementCancellationReason,
  type SettlementApprovalAudit,
  type SettlementApprovalLine,
  type SettlementApprovalStatus,
  type SettlementApprovalSummary,
  type SettlementApprovalListResponse,
  type SettlementApprovalPreview,
  type SettlementCommissionInvoiceDiagnostics,
  type SettlementCommissionInvoiceRecord,
  type SettlementLogoCommissionInvoicePreview,
  type LogoOutgoingInvoiceSyncPreview,
} from '../features/finance/settlementApprovalsApi';
import { formatCurrency, safeArray, safeStatusLabel } from '../services/real/formatting';

type ActionName =
  | 'preview'
  | 'createDraft'
  | 'fetchApproval'
  | 'approve'
  | 'cancel'
  | 'audit'
  | 'logoPreview'
  | 'requestSnapshot'
  | 'invoiceRecords'
  | 'invoiceDiagnostics'
  | 'outgoingInvoiceSyncPreview'
  | 'salesInvoiceSync'
  | 'logoCreate';

type WorkflowStepStatus = 'Waiting' | 'Ready' | 'Completed' | 'Blocked' | 'Warning';

type WorkflowStep = {
  number: number;
  title: string;
  status: WorkflowStepStatus;
  details: Array<{ label: string; value: unknown }>;
};

type QualityClassification = 'CLEAN' | 'WARNING' | 'BLOCKED' | 'NOT READY' | 'EMPTY' | 'NO MATCH' | 'SNAPSHOT';
type CandidateScopeMode = 'vendor_wide' | 'date_range' | 'selected_orders' | 'selected_allocations';
type WorkspaceTab = 'audit' | 'logo' | 'invoices' | 'history';
type SettlementReviewWorkflowTab =
  | 'all'
  | 'needs_review'
  | 'ready_for_approval'
  | 'refund_review'
  | 'vendor_hold'
  | 'approved'
  | 'paid';
type SettlementReviewNextAction = 'Review for approval' | 'Investigate' | 'View';
type SettlementReviewPanelAction = 'Review for approval' | 'Investigate' | 'View';
type SettlementReviewIssue = 'Refund' | 'Debt' | 'Shipping' | 'Support' | 'Hold' | 'Ready';
type SettlementStatusFilter = 'all' | SettlementApprovalStatus;
type SettlementQueueAction = 'approve' | 'cancel';

type CancellationAssessment =
  | { key: string; phase: 'loading' }
  | { key: string; phase: 'resolved'; value: SettlementCancellationEligibility }
  | { key: string; phase: 'error'; message: string; retryable: boolean; requestId: string | null };

const CANCELLATION_REASON_TEXT: Record<SettlementCancellationReason, string> = {
  ALREADY_CANCELLED: 'Settlement already cancelled.',
  FINALIZED_REVERSAL_NOT_AUTHORIZED: 'Cancellation unavailable: finalized Settlement authority cannot be reversed.',
  ACTIVE_DEDUCTION_COVERAGE: 'Cancellation unavailable: active financial deduction coverage exists.',
  ACTIVE_COMMISSION_INVOICE: 'Cancellation unavailable: an active commission invoice exists.',
  PAID_PAYOUT: 'Cancellation unavailable: a linked payout has already been paid.',
  CASHLESS_COMPLETED: 'Cancellation unavailable: the linked cashless payout is complete.',
  LEGACY_LINEAGE_AMBIGUOUS: 'Cancellation cannot be verified because historical payout records require financial review.',
  LEGACY_LINEAGE_INCONSISTENT: 'Cancellation cannot be verified because historical payout records require financial review.',
  ACTIVE_CORRECTION_CREDIT_PAYOUT: 'Cancel the related correction-credit payout before cancelling this settlement.',
  ACTIVE_CORRECTION_DEDUCTION_PAYOUT: 'Cancel the related correction-deduction payout before cancelling this settlement.',
};

function isCancellationAssessment(value: unknown, id: string, vendorId: string, status: SettlementApprovalStatus):
  value is SettlementCancellationEligibility {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<SettlementCancellationEligibility>;
  if (result.ok !== true || result.writesPerformed !== false || result.settlementApprovalId !== id ||
      result.vendorId !== vendorId || result.settlementStatus !== status ||
      typeof result.assessedAt !== 'string' || !Number.isFinite(Date.parse(result.assessedAt))) return false;
  if (result.state === 'eligible') return result.reason === null;
  if (result.state !== 'blocked' && result.state !== 'unknown') return false;
  return typeof result.reason === 'string' &&
    Object.prototype.hasOwnProperty.call(CANCELLATION_REASON_TEXT, result.reason);
}

function cancellationRequestError(error: unknown) {
  const status = error instanceof ApiError ? error.status : undefined;
  const requestId = error instanceof ApiError ? error.diagnostics?.requestId ?? null : null;
  if (status === 401 || status === 403) {
    return { message: 'Cancellation eligibility requires an authorized Admin session.', retryable: false, requestId };
  }
  if (status === 400 || status === 404) {
    return { message: 'Cancellation eligibility could not be verified for this settlement and Vendor.', retryable: false, requestId };
  }
  return { message: 'Cancellation eligibility could not be verified. No cancellation was performed.', retryable: true, requestId };
}

type SettlementQueueSelection = {
  id: string;
  vendorId: string;
  contextVersion: number;
  urlId: string;
  source: 'link' | 'manual';
  state: 'pending' | 'verified' | 'failed';
};

type SettlementActionConfirmation = {
  type: SettlementQueueAction;
  approvalId: string;
  vendorId: string;
  selectedVendorId: string;
  contextVersion: number;
  selectionVersion: number;
  listVersion: number;
  status: SettlementApprovalStatus;
};

type RecommendedAction = {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  detail?: string;
};

type HeaderMetric = {
  label: string;
  value: ReactNode;
};

type SettlementReviewWorkflowConfig = {
  id: SettlementReviewWorkflowTab;
  label: string;
};

type SelectedOrderDiagnostic = NonNullable<SettlementApprovalPreview['selectedOrderDiagnostics']>[number];

type DraftFailureSummary = {
  headline: string;
  reasons: string[];
  details: Array<{ label: string; value: string }>;
};

const NO_ELIGIBLE_SETTLEMENT_ROWS_MESSAGE = 'No eligible settlement rows are available for approval.';
const ACTIVE_LOGO_COMMISSION_INVOICE_BLOCKER = /active LOGO_ISBASI commission invoice record/i;
const HIGH_VALUE_SETTLEMENT_MINOR = 100000;
const SETTLEMENT_REVIEW_WORKFLOW_TABS: SettlementReviewWorkflowConfig[] = [
  { id: 'all', label: 'All' },
  { id: 'needs_review', label: 'Summary flags' },
  { id: 'ready_for_approval', label: 'No summary flags' },
  { id: 'refund_review', label: 'Refund' },
  { id: 'vendor_hold', label: 'Hold' },
  { id: 'approved', label: 'Approved' },
  { id: 'paid', label: 'Paid' },
];

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed.';
}

function hasActiveLogoCommissionInvoiceBlocker(blockers: string[] | null | undefined) {
  return safeArray<string>(blockers).some((blocker) => ACTIVE_LOGO_COMMISSION_INVOICE_BLOCKER.test(blocker));
}

function isLogoCreateEligibleRecord(record: SettlementCommissionInvoiceRecord) {
  const status = record.status.toLowerCase();
  return (
    record.provider === 'logo_isbasi' &&
    (status === 'pending' || status === 'failed') &&
    Boolean(record.requestSnapshot?.requestSnapshotPresent)
  );
}

function isCreatedCommissionInvoiceRecord(record: SettlementCommissionInvoiceRecord | null | undefined) {
  return record?.provider === 'logo_isbasi' && record.status.toLowerCase() === 'created';
}

function getProviderReference(record: SettlementCommissionInvoiceRecord | null | undefined) {
  return record?.invoiceNo || record?.providerUuid || record?.providerInvoiceId || record?.providerEttn || null;
}

function hasReconciledInvoiceFacts(record: SettlementCommissionInvoiceRecord | null | undefined) {
  const facts = getInvoiceFacts(record);
  return Boolean(
    facts.invoiceNo ||
    facts.invoiceDate ||
    facts.invoiceTotalMinor !== null && facts.invoiceTotalMinor !== undefined ||
    facts.invoiceCurrency,
  );
}

function getInvoiceFacts(record: SettlementCommissionInvoiceRecord | null | undefined) {
  const evidence = record?.reconciliationEvidence;
  return {
    invoiceNo: record?.invoiceNo ?? evidence?.invoiceNo ?? null,
    invoiceDate: record?.invoiceDate ?? evidence?.invoiceDate ?? null,
    invoiceTotalMinor: record?.invoiceTotalMinor ?? evidence?.invoiceTotalMinor ?? null,
    invoiceCurrency: record?.invoiceCurrency ?? evidence?.invoiceCurrency ?? null,
    gibStatus: record?.gibStatus ?? evidence?.gibStatus ?? null,
    documentStatus: record?.documentStatus ?? evidence?.documentStatus ?? null,
  };
}

function hasSuccessfulSalesInvoiceSyncPreview(preview: LogoOutgoingInvoiceSyncPreview | undefined) {
  return Boolean(preview?.ok && preview.search.matched && !preview.search.ambiguity && preview.mappedFields.invoiceNumberAvailable);
}

function getInvoiceRecordStatusTone(record: SettlementCommissionInvoiceRecord) {
  return isCreatedCommissionInvoiceRecord(record) ? 'success' as const : undefined;
}

function getLogoCreateReadinessBlockers(
  record: SettlementCommissionInvoiceRecord,
  diagnostic: SettlementCommissionInvoiceDiagnostics | undefined,
) {
  const blockers: string[] = [];
  if (!diagnostic) {
    blockers.push('Read diagnostics before Logo create.');
    return blockers;
  }
  if (!diagnostic.record.environmentGuard) {
    blockers.push('Environment guard diagnostics are missing.');
  } else if (!diagnostic.record.environmentGuard.allowed) {
    blockers.push(...diagnostic.record.environmentGuard.blockers);
  }
  if (!diagnostic.record.executionContract.ok) {
    blockers.push(...diagnostic.record.executionContract.blockers);
  }
  if (diagnostic.record.status.toLowerCase() !== record.status.toLowerCase()) {
    blockers.push('Diagnostics status is stale. Read diagnostics again before Logo create.');
  }
  return Array.from(new Set(blockers));
}

function getExecutionContractDisplay(record: SettlementCommissionInvoiceDiagnostics['record']) {
  if (record.status.toLowerCase() === 'created') {
    return 'Not executable because invoice is already CREATED.';
  }
  return record.executionContract.ok ? 'Ready' : 'Blocked';
}

function formatMinor(value: number | null | undefined, currency = 'TRY') {
  return formatCurrency((Number(value ?? 0) / 100).toFixed(2), currency);
}

function formatSignedMinor(value: number | null | undefined, currency = 'TRY') {
  const numericValue = Number(value ?? 0);
  const formatted = formatMinor(numericValue, currency);
  return numericValue > 0 ? `+${formatted}` : formatted;
}

function formatNumber(value: number | null | undefined) {
  return Number(value ?? 0).toLocaleString('en-US');
}

function formatDate(value: string | null | undefined) {
  return formatSettlementDateUtc(value);
}

function formatQueueTimelineDate(value: string | null | undefined) {
  return value?formatFinanceTimestamp(value,undefined,'en-US'):'No finance activity recorded yet.';
}

function valueOrDash(value: unknown) {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  return String(value);
}

function formatPercentList(values: number[] | null | undefined) {
  return values?.length ? values.map((value) => `${value}%`).join(', ') : 'None';
}

function formatStringList(values: string[] | null | undefined) {
  return values?.length ? values.join(', ') : 'None';
}

function uniqueStrings(values: Array<string | null | undefined>) {
  return Array.from(new Set(values
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))));
}

function parseMultiValueInput(value: string) {
  return Array.from(new Set(value
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean)));
}

function readRecord(value: unknown): Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown) {
  return typeof value === 'string' ? value : null;
}

function readSnapshotString(line: SettlementApprovalLine, key: string) {
  const value = readRecord(line.sourceSnapshotJson)[key];
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

function getApprovalLineOrderLabel(line: SettlementApprovalLine) {
  return (
    readSnapshotString(line, 'sourceShopifyOrderNumber') ??
    readSnapshotString(line, 'sourceShopifyOrderId') ??
    readSnapshotString(line, 'originalOrderId') ??
    'Unavailable'
  );
}

function getApprovalLineAllocationLabel(line: SettlementApprovalLine) {
  return readSnapshotString(line, 'vendorAllocationId') ?? readSnapshotString(line, 'allocationId') ?? null;
}

function getApprovalLineStatus(line: SettlementApprovalLine) {
  return {
    stored:
      line.storedSettlementStatus ??
      readSnapshotString(line, 'storedSettlementStatus') ??
      readSnapshotString(line, 'settlementStatus'),
    derived:
      line.derivedSettlementStatus ??
      readSnapshotString(line, 'derivedSettlementStatus') ??
      readSnapshotString(line, 'resolvedSettlementStatus'),
  };
}

function getLineTypeToken(line: SettlementApprovalLine) {
  return String(line.lineType).toUpperCase();
}

function isSaleLine(line: SettlementApprovalLine) {
  return getLineTypeToken(line) === 'SALE';
}

function isRefundLine(line: SettlementApprovalLine) {
  return getLineTypeToken(line) === 'REFUND';
}

function isRefundAdjustmentLine(line: SettlementApprovalLine) {
  return getLineTypeToken(line) === 'REFUND_ADJUSTMENT';
}

function hasRefundedSaleContext(line: SettlementApprovalLine) {
  const status = getApprovalLineStatus(line);
  return Boolean(
    line.refundDetected ||
    (line.refundCount ?? 0) > 0 ||
    String(status.derived ?? '').toLowerCase().includes('refund') ||
    String(status.stored ?? '').toLowerCase().includes('refund'),
  );
}

function getSettlementLineDisplayLabel(line: SettlementApprovalLine) {
  if (isSaleLine(line)) {
    return hasRefundedSaleContext(line) ? 'Refunded sale basis' : 'Payable sale';
  }
  if (isRefundLine(line)) {
    return 'Refund offset';
  }
  if (isRefundAdjustmentLine(line)) {
    return 'Refund adjustment';
  }
  return safeStatusLabel(line.lineType);
}

function getSettlementLineTone(line: SettlementApprovalLine): 'neutral' | 'info' | 'success' | 'warning' {
  if (isRefundLine(line) || isRefundAdjustmentLine(line) || hasRefundedSaleContext(line)) {
    return 'warning';
  }
  return line.payableImpactMinor > 0 ? 'success' : 'neutral';
}

function getLineGroupingKey(line: SettlementApprovalLine) {
  const orderLabel = getApprovalLineOrderLabel(line);
  const allocationLabel = getApprovalLineAllocationLabel(line);
  if (orderLabel === 'Unavailable' || !allocationLabel) {
    return null;
  }
  return `${orderLabel}::${allocationLabel}`;
}

function buildSettlementComposition(lines: SettlementApprovalLine[], currency: string, netPayableMinor: number) {
  const buckets = [
    { key: 'payable-sales', label: 'Payable sales', predicate: (line: SettlementApprovalLine) => isSaleLine(line) && !hasRefundedSaleContext(line) },
    { key: 'refunded-sale-basis', label: 'Refunded sale gross basis', predicate: (line: SettlementApprovalLine) => isSaleLine(line) && hasRefundedSaleContext(line) },
    { key: 'refund-offsets', label: 'Refund gross offsets', predicate: isRefundLine },
    { key: 'refund-adjustments', label: 'Refund adjustments', predicate: isRefundAdjustmentLine },
  ];
  const refundPackageNetPayableImpactMinor = buildRefundOffsetPackages(lines)
    .reduce((total, item) => total + item.netPayableImpactMinor, 0);

  return {
    currency,
    items: buckets.map((bucket) => {
      const matchingLines = lines.filter(bucket.predicate);
      const grossAmountMinor = matchingLines.reduce((total, line) => {
        const amountMinor = Number(line.amountMinor ?? 0);
        if (bucket.key === 'refund-offsets' || bucket.key === 'refund-adjustments') {
          return total - Math.abs(amountMinor);
        }
        return total + amountMinor;
      }, 0);
      return {
        key: bucket.key,
        label: bucket.label,
        count: matchingLines.length,
        amountMinor: grossAmountMinor,
      };
    }),
    netPayableMinor,
    refundPackageNetPayableImpactMinor,
  };
}

function buildRefundOffsetPackages(lines: SettlementApprovalLine[]) {
  const groups = new Map<string, SettlementApprovalLine[]>();
  for (const line of lines) {
    const key = getLineGroupingKey(line);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }

  return Array.from(groups.entries())
    .map(([key, groupLines]) => {
      const saleLines = groupLines.filter(isSaleLine);
      const offsetLines = groupLines.filter((line) => isRefundLine(line) || isRefundAdjustmentLine(line));
      if (!saleLines.length || !offsetLines.length) {
        return null;
      }
      const firstLine = groupLines[0];
      return {
        key,
        orderLabel: getApprovalLineOrderLabel(firstLine),
        allocationLabel: getApprovalLineAllocationLabel(firstLine),
        saleGrossBasisMinor: saleLines.reduce((total, line) => total + line.amountMinor, 0),
        refundGrossAmountMinor: offsetLines.reduce((total, line) => total - Math.abs(line.amountMinor), 0),
        netPayableImpactMinor: groupLines.reduce((total, line) => total + line.payableImpactMinor, 0),
        lineIds: groupLines.map((line) => line.financeLedgerEntryId),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
}

function getSettlementDecisionMetrics(lines: SettlementApprovalLine[], netPayableMinor: number) {
  const offsetPackages = buildRefundOffsetPackages(lines);
  const payableSales = lines.filter((line) => isSaleLine(line) && line.payableImpactMinor > 0);
  const refundAdjustments = lines.filter(isRefundAdjustmentLine);
  return {
    rowCount: lines.length,
    approvalType: netPayableMinor > 0 ? 'Settlement payout' : 'Accounting review',
    resultAfterApproval: netPayableMinor > 0
      ? 'Vendor payout eligible after approval.'
      : 'Accounting review only. No payout amount will be created.',
    salePayableImpactMinor: lines.filter(isSaleLine).reduce((total, line) => total + line.payableImpactMinor, 0),
    refundOffsetImpactMinor: lines.filter(isRefundLine).reduce((total, line) => total + line.payableImpactMinor, 0),
    refundAdjustmentImpactMinor: refundAdjustments.reduce((total, line) => total + line.payableImpactMinor, 0),
    offsetPackages,
    payableSales,
    refundAdjustments,
  };
}

function getApprovalDetailForSummary(summary: SettlementApprovalSummary, activeApproval: SettlementApproval | null) {
  return activeApproval?.id === summary.id && activeApproval.vendorId === summary.vendorId ? activeApproval : null;
}

function isVendorScopedSettlementList(response: SettlementApprovalListResponse, vendorId: string) {
  return response?.vendorId === vendorId &&
    Array.isArray(response.approvals) &&
    response.approvals.every((item) => item.vendorId === vendorId);
}

function getSettlementSummaryPeriodLabel(summary: SettlementApprovalSummary) {
  return settlementSummaryPeriodLabel(summary);
}

function getSettlementPeriodLabel(summary: SettlementApprovalSummary, detail: SettlementApproval | null) {
  if (detail?.periodStart || detail?.periodEnd) {
    return `${formatDate(detail.periodStart)} - ${formatDate(detail.periodEnd)}`;
  }
  return getSettlementSummaryPeriodLabel(summary);
}

function getSettlementPeriodFilterValue(summary: SettlementApprovalSummary) {
  return (
    summary.scheduledCycleKey ||
    summary.scheduledPeriodEnd?.slice(0, 10) ||
    summary.scheduledRunDate?.slice(0, 10) ||
    summary.createdAt.slice(0, 7)
  );
}

function getSettlementReviewIssues(summary: SettlementApprovalSummary): SettlementReviewIssue[] {
  const issues: SettlementReviewIssue[] = [];
  if (summary.status === 'cancelled' || (summary.netPayableMinor <= 0 && summary.lineCount > 0)) {
    issues.push('Hold');
  }
  return issues.length ? Array.from(new Set(issues)) : ['Ready'];
}

function getSettlementDetailIssues(summary: SettlementApprovalSummary, detail: SettlementApproval | null): SettlementReviewIssue[] {
  const issues = getSettlementReviewIssues(summary).filter((issue) => issue !== 'Ready');
  if (detail) {
    const metrics = getSettlementDecisionMetrics(safeArray(detail.lines), detail.netPayableMinor);
    if (metrics.offsetPackages.length || metrics.refundAdjustments.length || metrics.refundOffsetImpactMinor < 0 || metrics.refundAdjustmentImpactMinor < 0) {
      issues.push('Refund');
    }
    if (safeArray(detail.lines).some((line) => line.shippingEvidencePresent === false)) {
      issues.push('Shipping');
    }
  }
  return issues.length ? Array.from(new Set(issues)) : ['Ready'];
}

function hasSettlementIssue(summary: SettlementApprovalSummary, issue: SettlementReviewIssue) {
  return getSettlementReviewIssues(summary).includes(issue);
}

function isReadyForSettlementApproval(summary: SettlementApprovalSummary) {
  return summary.status === 'draft' && getSettlementReviewIssues(summary).every((issue) => issue === 'Ready');
}

function isSettlementNeedsReview(summary: SettlementApprovalSummary) {
  return summary.status === 'draft' && !isReadyForSettlementApproval(summary);
}

function matchesSettlementWorkflowTab(
  summary: SettlementApprovalSummary,
  tab: SettlementReviewWorkflowTab,
) {
  if (tab === 'all') {
    return true;
  }
  if (tab === 'needs_review') {
    return isSettlementNeedsReview(summary);
  }
  if (tab === 'ready_for_approval') {
    return isReadyForSettlementApproval(summary);
  }
  if (tab === 'refund_review') {
    return hasSettlementIssue(summary, 'Refund');
  }
  if (tab === 'vendor_hold') {
    return hasSettlementIssue(summary, 'Hold');
  }
  if (tab === 'approved') {
    return summary.status === 'approved';
  }
  if (tab === 'paid') {
    // SettlementApprovalSummary has no paid status in the current contract.
    return false;
  }
  return false;
}

function getSettlementReviewNextAction(summary: SettlementApprovalSummary): SettlementReviewNextAction {
  if (summary.status === 'approved') {
    return 'View';
  }
  if (summary.status === 'cancelled') {
    return 'View';
  }
  if (isReadyForSettlementApproval(summary)) {
    return 'Review for approval';
  }
  if (hasSettlementIssue(summary, 'Refund') || hasSettlementIssue(summary, 'Shipping')) {
    return 'Investigate';
  }
  return 'Investigate';
}

function getSettlementReviewPanelAction(summary: SettlementApprovalSummary, detail: SettlementApproval | null): SettlementReviewPanelAction {
  if (summary.status === 'approved') {
    return 'View';
  }
  if (summary.status === 'cancelled') {
    return 'View';
  }
  if (summary.status === 'draft' && getSettlementDetailIssues(summary, detail).every((issue) => issue === 'Ready')) {
    return 'Review for approval';
  }
  return 'Investigate';
}

function getSettlementWaitingReason(summary: SettlementApprovalSummary, detail: SettlementApproval | null) {
  const issues = getSettlementDetailIssues(summary, detail);
  if (issues.includes('Refund')) {
    return 'Refund review';
  }
  if (issues.includes('Hold')) {
    return 'Vendor hold';
  }
  if (issues.includes('Support')) {
    return 'Support investigation';
  }
  if (issues.includes('Shipping')) {
    return 'Shipping adjustment';
  }
  return null;
}

function getSettlementReviewIssueTone(issue: SettlementReviewIssue) {
  if (issue === 'Ready') {
    return 'neutral';
  }
  if (issue === 'Hold' || issue === 'Support') {
    return 'warning';
  }
  if (issue === 'Refund' || issue === 'Debt' || issue === 'Shipping') {
    return 'attention';
  }
  return 'neutral';
}

function getOffsetPackageStatus(packageItem: ReturnType<typeof buildRefundOffsetPackages>[number]) {
  return packageItem.netPayableImpactMinor === 0 ? 'Fully offset' : 'Partial offset';
}

function getStatusTone(status: WorkflowStepStatus) {
  if (status === 'Completed') {
    return 'success';
  }
  if (status === 'Ready') {
    return 'info';
  }
  if (status === 'Blocked') {
    return 'danger';
  }
  if (status === 'Warning') {
    return 'warning';
  }
  return 'neutral';
}

function getQualityTone(classification: QualityClassification) {
  if (classification === 'CLEAN') {
    return 'success';
  }
  if (classification === 'BLOCKED') {
    return 'danger';
  }
  if (classification === 'SNAPSHOT') {
    return 'info';
  }
  if (classification === 'NO MATCH' || classification === 'WARNING') {
    return 'warning';
  }
  return 'neutral';
}

function getScopeLabel(scope: string) {
  if (scope === 'date_range') {
    return 'Period';
  }
  if (scope === 'selected_orders') {
    return 'Orders';
  }
  if (scope === 'selected_allocations') {
    return 'Allocations';
  }
  return 'Vendor';
}

function getRefundAdjustmentStatusCopy(status: string | null | undefined) {
  const normalized = String(status ?? '').toLowerCase();
  if (normalized === 'pending') {
    return 'Future settlement deduction pending';
  }
  if (normalized === 'partially_applied') {
    return 'Partially deducted; remaining amount will carry forward';
  }
  if (normalized === 'applied') {
    return 'Fully deducted from settlement';
  }
  if (normalized === 'blocked') {
    return 'Blocked; requires finance review';
  }
  if (normalized === 'cancelled') {
    return 'Cancelled';
  }
  return safeStatusLabel(status ?? 'Unknown');
}

function getDatabaseSourceLabel(health: DatabaseHealthResponse | null) {
  return (
    health?.financeAuditMetadata?.databaseSourceLabel ??
    health?.databaseSource?.databaseSourceLabel ??
    'unknown'
  );
}

function getDatabaseWarnings(health: DatabaseHealthResponse | null) {
  return [
    ...safeArray<string>(health?.databaseSource?.warnings),
    ...safeArray<string>(health?.financeAuditMetadata?.warnings),
  ];
}

function extractProductDetail(payload: Record<string, unknown> | null) {
  const details = Array.isArray(payload?.salesInvoiceDetails) ? payload?.salesInvoiceDetails : [];
  const firstDetail = details[0];
  if (!firstDetail || typeof firstDetail !== 'object' || Array.isArray(firstDetail)) {
    return null;
  }

  const productDetail = (firstDetail as Record<string, unknown>).productDetail;
  if (!productDetail || typeof productDetail !== 'object' || Array.isArray(productDetail)) {
    return null;
  }

  return productDetail as Record<string, unknown>;
}

function getApprovalTotals(approval: SettlementApproval | null) {
  if (!approval) {
    return null;
  }
  return {
    grossSalesMinor: approval.grossSalesMinor,
    refundTotalMinor: approval.refundTotalMinor,
    commissionMinor: approval.commissionMinor,
    commissionVatMinor: approval.commissionVatMinor,
    netPayableMinor: approval.netPayableMinor,
    currency: approval.currency,
  };
}

function buildDraftFailureSummary(
  preview: SettlementApprovalPreview | null,
  errorMessage: string,
): DraftFailureSummary | null {
  if (errorMessage !== NO_ELIGIBLE_SETTLEMENT_ROWS_MESSAGE || !preview || preview.summary.eligibleRowCount !== 0) {
    return null;
  }

  const diagnostics = safeArray<SelectedOrderDiagnostic>(preview.selectedOrderDiagnostics);
  const excludedDiagnostics = diagnostics.filter((diagnostic) => !diagnostic.candidateIncluded);
  const reasons = uniqueStrings(excludedDiagnostics.map((diagnostic) => diagnostic.excludedReason));

  if (!reasons.length && preview.summary.excludedActiveApprovalRowCount > 0) {
    reasons.push('Row already belongs to an active settlement approval.');
  }

  if (!reasons.length) {
    return null;
  }

  const matchedExcludedDiagnostics = excludedDiagnostics.filter((diagnostic) => diagnostic.matched);
  const singleSelectedOrder = matchedExcludedDiagnostics.length === 1
    ? matchedExcludedDiagnostics[0]
    : null;
  const excludedRowCount = excludedDiagnostics.length || preview.summary.excludedActiveApprovalRowCount;
  const headline = singleSelectedOrder
    ? `Order ${singleSelectedOrder.requestedIdentifier} is not yet eligible.`
    : `${formatNumber(excludedRowCount)} settlement ${excludedRowCount === 1 ? 'row was' : 'rows were'} excluded.`;

  return {
    headline,
    reasons,
    details: singleSelectedOrder
      ? [
          { label: 'Current status', value: valueOrDash(singleSelectedOrder.currentSettlementStatus) },
          { label: 'Derived status', value: valueOrDash(singleSelectedOrder.derivedSettlementStatus) },
        ]
      : [],
  };
}

function SettlementDraftFailurePanel({
  message,
  summary,
}: {
  message: string;
  summary: DraftFailureSummary | null;
}) {
  if (!summary) {
    return <SectionErrorRetry title="Finance action failed" description={message} />;
  }

  return (
    <div className="op-empty-state op-tone-danger">
      <h3>Settlement approval cannot be created.</h3>
      <p>{summary.headline}</p>
      {summary.details.length ? (
        <dl className="settlement-inline-metadata">
          {summary.details.map((detail) => (
            <Fragment key={detail.label}>
              <dt>{detail.label}</dt>
              <dd>{detail.value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      <div className="settlement-error-reasons">
        <strong>{summary.reasons.length === 1 ? 'Reason' : 'Reasons'}</strong>
        <ul>
          {summary.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function LineSamples({ lines, currency }: { lines: SettlementApprovalLine[]; currency: string }) {
  const visibleLines = lines.slice(0, 10);

  if (!visibleLines.length) {
    return <p className="page-description">No eligible line samples returned.</p>;
  }

  return (
    <>
      <RefundOffsetPackages lines={visibleLines} currency={currency} />
      <OperationalTable
        columns={['Ledger row', 'Type', 'Amount', 'Commission', 'VAT', 'Payable impact']}
        className="settlement-lines-table"
        stickyHeader={false}
      >
        {visibleLines.map((line) => (
          <OperationalTableRow key={`${line.financeLedgerEntryId}-${line.lineType}`}>
            <span>
              <strong>{line.financeLedgerEntryId}</strong>
              <small>{safeStatusLabel(line.eligibilityDecision, 'included')}</small>
            </span>
            <span><StatusBadge tone={getSettlementLineTone(line)}>{getSettlementLineDisplayLabel(line)}</StatusBadge></span>
            <span>{formatMinor(line.amountMinor)}</span>
            <span>{formatMinor(line.commissionMinor)}</span>
            <span>{formatMinor(line.commissionVatMinor)}</span>
            <span>{formatMinor(line.payableImpactMinor)}</span>
          </OperationalTableRow>
        ))}
      </OperationalTable>
    </>
  );
}

function SettlementCompositionSummary({
  lines,
  currency,
  netPayableMinor,
}: {
  lines: SettlementApprovalLine[];
  currency: string;
  netPayableMinor: number;
}) {
  const composition = buildSettlementComposition(lines, currency, netPayableMinor);

  return (
    <section className="settlement-composition-card" aria-label="Settlement composition">
      <div>
        <p className="eyebrow">Settlement composition</p>
        <h3>Rows included in this review</h3>
      </div>
      <div className="settlement-composition-grid">
        {composition.items.map((item) => (
          <SummaryField
            key={item.key}
            label={item.label}
            value={`${formatNumber(item.count)} ${item.count === 1 ? 'row' : 'rows'} / ${formatSignedMinor(item.amountMinor, composition.currency)}`}
          />
        ))}
        <SummaryField
          label="Refund package net payable impact"
          value={formatMinor(composition.refundPackageNetPayableImpactMinor, composition.currency)}
        />
        <SummaryField label="Net payable" value={formatMinor(composition.netPayableMinor, composition.currency)} />
      </div>
    </section>
  );
}

function RefundOffsetPackages({ lines, currency }: { lines: SettlementApprovalLine[]; currency: string }) {
  const packages = buildRefundOffsetPackages(lines);
  if (!packages.length) {
    return (
      <section className="settlement-decision-section" aria-label="Offset packages">
        <div>
          <p className="eyebrow">Refund offsets</p>
          <h3>Offset packages</h3>
          <p className="page-description">No sale/refund offset packages are included in this review.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="settlement-decision-section settlement-refund-packages" aria-label="Offset packages">
      <div>
        <p className="eyebrow">Refund offsets</p>
        <h3>Offset packages</h3>
        <p className="page-description">Sale basis and refund rows are grouped by order/allocation so the offset is visible before raw ledger evidence.</p>
      </div>
      {packages.map((item) => (
        <article key={item.key} className="settlement-refund-package">
          <div>
            <h4>{item.orderLabel}</h4>
            {item.allocationLabel ? <small>{item.allocationLabel}</small> : null}
          </div>
          <div className="settlement-refund-package-grid">
            <SummaryField label="Sale gross basis" value={formatSignedMinor(item.saleGrossBasisMinor, currency)} />
            <SummaryField label="Refund gross amount" value={formatSignedMinor(item.refundGrossAmountMinor, currency)} />
            <SummaryField label="Net payable impact" value={formatMinor(item.netPayableImpactMinor, currency)} />
            <SummaryField label="Status" value={getOffsetPackageStatus(item)} />
            <SummaryField label="Rows" value={formatNumber(item.lineIds.length)} />
          </div>
          <details className="settlement-audit-details">
            <summary>View audit details</summary>
            <small>Audit rows: {item.lineIds.join(', ')}</small>
          </details>
        </article>
      ))}
    </section>
  );
}

function SettlementOutcomeSection({
  vendorId,
  lines,
  currency,
  netPayableMinor,
}: {
  vendorId: string;
  lines: SettlementApprovalLine[];
  currency: string;
  netPayableMinor: number;
}) {
  const metrics = getSettlementDecisionMetrics(lines, netPayableMinor);

  return (
    <section className="settlement-outcome-card" aria-label="Settlement outcome">
      <div>
        <p className="eyebrow">Settlement outcome</p>
        <h3>Settlement outcome</h3>
        <p className="page-description">
          This is the decision summary for the selected rows.
        </p>
      </div>
      <div className="settlement-outcome-grid">
        <SummaryField label="Net payable" value={formatMinor(netPayableMinor, currency)} />
        <SummaryField label="Rows included" value={formatNumber(metrics.rowCount)} />
        <SummaryField label="Approval type" value={metrics.approvalType} />
        <SummaryField label="Vendor" value={vendorId} />
        <SummaryField label="Result after approval" value={metrics.resultAfterApproval} />
      </div>
    </section>
  );
}

function NetPayableExplanation({
  lines,
  currency,
  netPayableMinor,
}: {
  lines: SettlementApprovalLine[];
  currency: string;
  netPayableMinor: number;
}) {
  const metrics = getSettlementDecisionMetrics(lines, netPayableMinor);
  return (
    <section className="settlement-decision-section" aria-label="How net payable was calculated">
      <div>
        <p className="eyebrow">Settlement math</p>
        <h3>How net payable was calculated</h3>
      </div>
      <div className="settlement-composition-grid">
        <SummaryField label="Payable sales" value={formatSignedMinor(metrics.salePayableImpactMinor, currency)} />
        <SummaryField label="Refund offsets" value={formatSignedMinor(metrics.refundOffsetImpactMinor, currency)} />
        <SummaryField label="Refund adjustments" value={formatSignedMinor(metrics.refundAdjustmentImpactMinor, currency)} />
        <SummaryField label="Net payable" value={formatMinor(netPayableMinor, currency)} />
      </div>
    </section>
  );
}

function PayableSalesSection({ lines, currency }: { lines: SettlementApprovalLine[]; currency: string }) {
  const metrics = getSettlementDecisionMetrics(lines, 0);
  const payableSales = metrics.payableSales;
  return (
    <section className="settlement-decision-section" aria-label="Payable sales">
      <div>
        <p className="eyebrow">Payable sales</p>
        <h3>Payable sales</h3>
        <p className="page-description">Rows with positive payable impact. Refunded sale basis rows stay with offset packages instead of normal payable sales.</p>
      </div>
      {payableSales.length ? (
        <OperationalTable
          columns={['Order', 'Allocation', 'Amount', 'Commission', 'VAT', 'Payable impact']}
          className="settlement-lines-table"
          stickyHeader={false}
        >
          {payableSales.map((line) => (
            <OperationalTableRow key={`${line.financeLedgerEntryId}-payable-sale`}>
              <span>{getApprovalLineOrderLabel(line)}</span>
              <span>{getApprovalLineAllocationLabel(line) ?? 'Unavailable'}</span>
              <span>{formatMinor(line.amountMinor, currency)}</span>
              <span>{formatMinor(line.commissionMinor, currency)}</span>
              <span>{formatMinor(line.commissionVatMinor, currency)}</span>
              <span>{formatMinor(line.payableImpactMinor, currency)}</span>
            </OperationalTableRow>
          ))}
        </OperationalTable>
      ) : (
        <p className="settlement-compact-empty">No positive payable sale rows in this review.</p>
      )}
      <div className="settlement-payable-sales-subtotal">
        <SummaryField label="Total payable sales" value={formatMinor(metrics.salePayableImpactMinor, currency)} />
      </div>
    </section>
  );
}

function RefundAdjustmentsSection({ lines, currency }: { lines: SettlementApprovalLine[]; currency: string }) {
  const refundAdjustments = getSettlementDecisionMetrics(lines, 0).refundAdjustments;
  return (
    <details className="settlement-decision-section settlement-collapsible-section">
      <summary>
        <span>
          <span className="eyebrow">Adjustments</span>
          <strong>Carry-forward refund adjustments</strong>
        </span>
      </summary>
      <p className="page-description">Refund activity applied against previously reviewed settlement periods.</p>
      {refundAdjustments.length ? (
        <OperationalTable
          columns={['Adjustment amount', 'Payable impact', 'Adjustment reference']}
          className="settlement-lines-table"
          stickyHeader={false}
        >
          {refundAdjustments.map((line) => {
            const adjustmentId = line.settlementRefundAdjustmentId ?? readSnapshotString(line, 'settlementRefundAdjustmentId');
            const orderUnavailable = getApprovalLineOrderLabel(line) === 'Unavailable' || !getApprovalLineAllocationLabel(line);
            return (
              <OperationalTableRow key={`${line.financeLedgerEntryId}-refund-adjustment`}>
                <span>{formatMinor(line.amountMinor, currency)}</span>
                <span>{formatMinor(line.payableImpactMinor, currency)}</span>
                <span>
                  <strong>{valueOrDash(adjustmentId)}</strong>
                  {orderUnavailable ? (
                    <small>Carry-forward refund adjustment. Original order/allocation snapshot is not available on this settlement line.</small>
                  ) : null}
                </span>
              </OperationalTableRow>
            );
          })}
        </OperationalTable>
      ) : (
        <p className="settlement-compact-empty">No carry-forward refund adjustments in this review.</p>
      )}
    </details>
  );
}

function AuditEvidenceSection({ lines, currency }: { lines: SettlementApprovalLine[]; currency: string }) {
  return (
    <details className="settlement-decision-section settlement-audit-evidence" aria-label="Audit evidence">
      <summary>
        <span>
          <span className="eyebrow">Audit evidence</span>
          <strong>Audit evidence</strong>
        </span>
      </summary>
      <p className="settlement-line-helper">
        Settlement status is the business review state. Ledger state is the stored finance row state.
      </p>
      <div className="settlement-approval-lines-list" aria-label="Selected settlement rows">
        {lines.map((line) => {
          const status = getApprovalLineStatus(line);
          const shopifyOrderId = readSnapshotString(line, 'sourceShopifyOrderId');
          const allocationId = getApprovalLineAllocationLabel(line);
          const orderLabel = getApprovalLineOrderLabel(line);
          const adjustmentId = line.settlementRefundAdjustmentId ?? readSnapshotString(line, 'settlementRefundAdjustmentId');
          const adjustmentApplicationId =
            line.settlementRefundAdjustmentApplicationId ?? readSnapshotString(line, 'settlementRefundAdjustmentApplicationId');
          const orderOrAllocationUnavailable = orderLabel === 'Unavailable' || !allocationId;

          return (
            <article
              key={line.id ?? `${line.financeLedgerEntryId}-${line.lineType}`}
              className="settlement-approval-line-card"
              aria-label={`Settlement row ${orderLabel}`}
            >
              <div className="settlement-approval-line-identity">
                <div>
                  <span>Order</span>
                  <strong>{orderLabel}</strong>
                </div>
                <div>
                  <span>Ledger row</span>
                  <strong>{line.financeLedgerEntryId}</strong>
                </div>
                <div>
                  <span>Shopify id</span>
                  <strong>{shopifyOrderId ?? 'Unavailable'}</strong>
                </div>
                <div>
                  <span>Allocation</span>
                  <strong>{allocationId ?? 'Unavailable'}</strong>
                </div>
                <div>
                  <span>Status</span>
                  <strong>Settlement status: {safeStatusLabel(status.derived ?? 'Unknown')}</strong>
                  <small>Ledger state: {safeStatusLabel(status.stored ?? 'Unknown')}</small>
                </div>
                {isRefundAdjustmentLine(line) ? (
                  <div>
                    <span>Adjustment</span>
                    <StatusBadge tone="success">APPLIED</StatusBadge>
                    <small>{valueOrDash(adjustmentId)}</small>
                    {adjustmentApplicationId ? <small>Application {adjustmentApplicationId}</small> : null}
                  </div>
                ) : null}
              </div>
              {orderOrAllocationUnavailable ? (
                <p className="settlement-line-helper">
                  Carry-forward refund adjustment. Original order/allocation snapshot is not available on this settlement line.
                </p>
              ) : null}
              <dl className="settlement-approval-line-money-grid">
                <div>
                  <dt>Type</dt>
                  <dd><StatusBadge tone={getSettlementLineTone(line)}>{getSettlementLineDisplayLabel(line)}</StatusBadge></dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd>{formatMinor(line.amountMinor, currency)}</dd>
                </div>
                <div>
                  <dt>Commission</dt>
                  <dd>{formatMinor(line.commissionMinor, currency)}</dd>
                </div>
                <div>
                  <dt>VAT</dt>
                  <dd>{formatMinor(line.commissionVatMinor, currency)}</dd>
                </div>
                <div>
                  <dt>Payable impact</dt>
                  <dd>{formatMinor(line.payableImpactMinor, currency)}</dd>
                </div>
              </dl>
            </article>
          );
        })}
      </div>
    </details>
  );
}

function SettlementDecisionWorkspace({
  vendorId,
  lines,
  currency,
  netPayableMinor,
}: {
  vendorId: string;
  lines: SettlementApprovalLine[];
  currency: string;
  netPayableMinor: number;
}) {
  if (!lines.length) {
    return <p className="page-description">No settlement rows returned for this workspace.</p>;
  }

  return (
    <section className="op-panel-section settlement-decision-workspace" aria-label="Settlement decision workspace">
      <SettlementOutcomeSection vendorId={vendorId} lines={lines} currency={currency} netPayableMinor={netPayableMinor} />
      <NetPayableExplanation lines={lines} currency={currency} netPayableMinor={netPayableMinor} />
      <PayableSalesSection lines={lines} currency={currency} />
      <RefundOffsetPackages lines={lines} currency={currency} />
      <RefundAdjustmentsSection lines={lines} currency={currency} />
      <AuditEvidenceSection lines={lines} currency={currency} />
    </section>
  );
}

function ApprovalSnapshotLines({ approval }: { approval: SettlementApproval }) {
  return (
    <>
      <SettlementDecisionWorkspace
        vendorId={approval.vendorId}
        lines={safeArray(approval.lines)}
        currency={approval.currency}
        netPayableMinor={approval.netPayableMinor}
      />
      {(approval.correctionCreditLines?.length ?? 0) > 0 ? (
        <MetadataGroup title="Financial correction credits">
          {approval.correctionCreditLines?.map((line) => (
            <MetadataRow key={line.id} label={`Credit ${line.creditId}`} value={`${formatMinor(line.amountMinor, approval.currency)} · ${line.status}`} />
          ))}
        </MetadataGroup>
      ) : null}
      {(approval.correctionDeductionLines?.length ?? 0) > 0 ? (
        <MetadataGroup title="Financial correction deductions">
          {approval.correctionDeductionLines?.map((line) => (
            <MetadataRow key={line.id} label={`Deduction ${line.deductionId}`} value={`-${formatMinor(line.amountMinor, approval.currency)} · ${line.status}`} />
          ))}
        </MetadataGroup>
      ) : null}
    </>
  );
}

/** Exact recorded detail only. Mapping defaults are not independent historical proof. */
function RecordedFinancialInspection({approval}:{approval:SettlementApproval}) {
  const [expanded,setExpanded]=useState(false);
  const recorded=(value:unknown)=>typeof value==='string'&&value.trim()?value:'UNKNOWN';
  const money=(value:number|undefined)=>typeof value==='number'&&Number.isFinite(value)?formatMinor(value,approval.currency):'UNKNOWN';
  return <details aria-label="Recorded Financial Inspection" className="op-panel-section" open={expanded}
    onToggle={event=>setExpanded(event.currentTarget.open)} style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
    <summary>Recorded Financial Inspection</summary>
    {expanded&&<>
      <p>Read-only recorded evidence, not current eligibility. Snapshot classifications describe captured explanations; current readiness and financial operations remain separate.</p>
      <p>Classification values come from the existing snapshot mapper. Historical provenance is not independently verified here; missing evidence may produce mapper defaults such as included or unknown. A mapped value is not proof of historical eligibility.</p>
      <MetadataGroup title="Recorded header totals">
        <MetadataRow label="Settlement" value={approval.id}/><MetadataRow label="Vendor" value={approval.vendorId}/><MetadataRow label="Currency" value={approval.currency}/>
        <MetadataRow label="Recorded sales" value={money(approval.grossSalesMinor)}/><MetadataRow label="Recorded refunds" value={money(approval.refundTotalMinor)}/>
        <MetadataRow label="Recorded commission" value={money(approval.commissionMinor)}/><MetadataRow label="Recorded commission VAT" value={money(approval.commissionVatMinor)}/>
        <MetadataRow label="Recorded net" value={money(approval.netPayableMinor)}/><MetadataRow label="Recorded Correction Credit" value={money(approval.correctionCreditMinor)}/><MetadataRow label="Recorded Correction Deduction" value={money(approval.correctionDeductionMinor)}/>
      </MetadataGroup>
      <p>Header totals and individual line values retain their own recorded meanings. Correction amounts are not added to or deducted from net again. Recorded net is not executable payment authority.</p>
      <MetadataGroup title="Recorded lifecycle · Europe/Istanbul">
        <MetadataRow label="Status" value={approval.status}/><MetadataRow label="Created" value={approval.createdAt?formatFinanceTimestamp(approval.createdAt):'UNKNOWN'}/>
        <MetadataRow label="Approved" value={approval.approvedAt?formatFinanceTimestamp(approval.approvedAt):'Not recorded'}/><MetadataRow label="Cancelled" value={approval.cancelledAt?formatFinanceTimestamp(approval.cancelledAt):'Not recorded'}/>
      </MetadataGroup>
      <h4>Recorded financial lines</h4><p>{approval.lines.length} returned lines</p>
      {!approval.lines.length&&<p>No recorded financial lines returned.</p>}
      {approval.lines.map((line,index)=><article key={line.id??`${line.financeLedgerEntryId}:${index}`} data-recorded-line={line.id??`unavailable:${index}`} className="settlement-approval-line-card" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
        <MetadataGroup title={`Recorded line ${index+1}`}>
          <MetadataRow label="Financial line ID" value={recorded(line.id)}/><MetadataRow label="Ledger ID" value={line.financeLedgerEntryId}/><MetadataRow label="Type" value={line.lineType}/>
          {line.settlementRefundAdjustmentId&&<MetadataRow label="Refund Adjustment ID" value={line.settlementRefundAdjustmentId}/>}
          {line.settlementRefundAdjustmentApplicationId&&<MetadataRow label="Adjustment application ID" value={line.settlementRefundAdjustmentApplicationId}/>}
          <MetadataRow label="Frozen amount" value={money(line.amountMinor)}/><MetadataRow label="Frozen commission" value={money(line.commissionMinor)}/><MetadataRow label="Frozen commission VAT" value={money(line.commissionVatMinor)}/><MetadataRow label="Frozen payable impact" value={money(line.payableImpactMinor)}/>
          <MetadataRow label="Snapshot stored status · mapped" value={recorded(line.storedSettlementStatus)}/><MetadataRow label="Snapshot derived status · mapped" value={recorded(line.derivedSettlementStatus)}/><MetadataRow label="Snapshot payout state · mapped" value={recorded(line.payoutStatus)}/>
          <MetadataRow label="Snapshot eligibility decision · mapped, provenance unverified" value={recorded(line.eligibilityDecision)}/><MetadataRow label="Snapshot eligibility explanation" value={recorded(line.eligibilityReason)}/>
        </MetadataGroup>
      </article>)}
      {([{title:'Recorded Credit membership',rows:approval.correctionCreditLines??[],type:'creditId'},{title:'Recorded Deduction membership',rows:approval.correctionDeductionLines??[],type:'deductionId'}] as const).map(group=>group.rows.length?<section key={group.title}><h4>{group.title}</h4><p>{group.rows.length} returned members · separate from financial line count</p>{group.rows.map(member=><p key={member.id}>{member.id} · {'creditId'in member?member.creditId:member.deductionId} · {money(member.amountMinor)} · {member.status}</p>)}</section>:null)}
    </>}
  </details>;
}

function AuditLines({ audit }: { audit: SettlementApprovalAudit | null }) {
  const lines = safeArray(audit?.lines).slice(0, 25);

  if (!audit) {
    return <p className="page-description">Load audit details after selecting an approval.</p>;
  }

  if (!lines.length) {
    return <p className="page-description">No audit lines returned for this approval.</p>;
  }

  return (
    <OperationalTable
      columns={['Ledger row', 'Stored', 'Derived', 'Payout', 'Decision', 'Reason']}
      className="settlement-audit-table"
      stickyHeader={false}
    >
      {lines.map((line) => (
        <OperationalTableRow key={`${line.financeLedgerEntryId}-${line.eligibilityReason}`}>
          <span>
            <strong>{line.financeLedgerEntryId}</strong>
          </span>
          <span>{valueOrDash(line.storedSettlementStatus)}</span>
          <span>{valueOrDash(line.derivedSettlementStatus)}</span>
          <span>{valueOrDash(line.payoutStatus)}</span>
          <span>
            <StatusBadge status={line.eligibilityDecision}>{safeStatusLabel(line.eligibilityDecision)}</StatusBadge>
          </span>
          <span>
            <strong>{line.eligibilityReason}</strong>
          </span>
        </OperationalTableRow>
      ))}
    </OperationalTable>
  );
}

function ReadinessList({ title, items, tone }: { title: string; items: string[]; tone: 'danger' | 'warning' }) {
  if (!items.length) {
    return null;
  }

  return (
    <div className={`settlement-alert op-tone-${tone}`}>
      <strong>{title}</strong>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function WorkflowProgress({
  steps,
}: {
  steps: WorkflowStep[];
}) {
  return (
    <section className="settlement-workflow" aria-label="Settlement workflow progress">
      <div className="settlement-workflow-steps">
        {steps.map((step) => (
          <div key={step.number} className={`settlement-progress-step op-tone-${getStatusTone(step.status)}`}>
            <span aria-hidden="true">{step.status === 'Completed' ? '✓' : '○'}</span>
            <strong>{step.title}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

function SummaryField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="settlement-summary-field">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function WorkspaceHeader({
  metrics = [],
}: {
  metrics?: HeaderMetric[];
}) {
  return (
    <div className="op-page-heading">
      <div>
        <p className="eyebrow">ADMIN FINANCE</p>
        <h1>Settlement Review</h1>
        <p className="page-description">Review vendor settlements before payment approval.</p>
      </div>
      {metrics.length ? (
        <div className="settlement-executive-summary" aria-label="Settlement executive summary">
          {metrics.map((metric) => (
            <SummaryField key={metric.label} label={metric.label} value={metric.value} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function NextActionPanel({
  recommendedNextAction,
  recommendedAction,
}: {
  recommendedNextAction: string;
  recommendedAction: RecommendedAction;
}) {
  return (
    <aside className="settlement-next-action">
      <span className="eyebrow">Next Action</span>
      <h2>{recommendedAction.label}</h2>
      <p>{recommendedNextAction}</p>
      {recommendedAction.detail ? <small>{recommendedAction.detail}</small> : null}
      <button
        type="button"
        className="button button-primary"
        onClick={recommendedAction.onClick}
        disabled={recommendedAction.disabled || !recommendedAction.onClick}
      >
        {recommendedAction.label}
      </button>
    </aside>
  );
}

function SettlementReviewQueue({
  approvals, authorityApprovals, periodOptions, workflowCounts,
  loading, emptyMessage,
  onOpenApproval,
  onRequestSettlementAction,
  activeApprovalId,
  selectedApprovalDetail,
  explicitTargetVerified,
  actionListCurrent,
  renderedSelectionId,
  pendingSettlementAction,
  cancellationAssessment,
  onRetryCancellationAssessment,
  vendorId,
  vendorName,
  workflowTab,
  onWorkflowTabChange,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  periodFilter,
  onPeriodFilterChange,
  highValueOnly,
  onHighValueOnlyChange,
}: {
  approvals: SettlementApprovalSummary[];
  authorityApprovals: SettlementApprovalSummary[];
  periodOptions: Array<{ value: string; label: string }>;
  workflowCounts: SettlementWorkflowCounts | null;
  loading: boolean;
  emptyMessage: string | null;
  onOpenApproval: (id: string) => void;
  onRequestSettlementAction: (action: SettlementQueueAction, approval: SettlementApprovalSummary) => void;
  activeApprovalId: string;
  selectedApprovalDetail: SettlementApproval | null;
  explicitTargetVerified: boolean;
  actionListCurrent: boolean;
  renderedSelectionId: RefObject<string>;
  pendingSettlementAction: SettlementQueueAction | null;
  cancellationAssessment: CancellationAssessment | null;
  onRetryCancellationAssessment: () => void;
  vendorId: string;
  vendorName: string;
  workflowTab: SettlementReviewWorkflowTab;
  onWorkflowTabChange: (tab: SettlementReviewWorkflowTab) => void;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: SettlementStatusFilter;
  onStatusFilterChange: (value: SettlementStatusFilter) => void;
  periodFilter: string | null;
  onPeriodFilterChange: (value: string | null) => void;
  highValueOnly: boolean;
  onHighValueOnlyChange: (value: boolean) => void;
}) {
  const visibleApprovals = vendorId.trim()
    ? safeArray(approvals).filter((item) => item.vendorId === vendorId.trim())
    : [];
  const filteredApprovals = visibleApprovals;
  const listedTarget = visibleApprovals.find((item) => item.id === activeApprovalId);
  const exactDetail = explicitTargetVerified && selectedApprovalDetail?.id === activeApprovalId &&
    selectedApprovalDetail.vendorId === vendorId ? selectedApprovalDetail : null;
  // Display-only projection; never insert it into current-list action authority.
  const displayTarget: SettlementApprovalSummary | null = exactDetail ? {
    id: exactDetail.id, vendorId: exactDetail.vendorId, createdAt: exactDetail.createdAt,
    status: exactDetail.status, currency: exactDetail.currency,
    grossSalesMinor: exactDetail.grossSalesMinor, netPayableMinor: exactDetail.netPayableMinor,
    approvedAt: exactDetail.approvedAt,
    scheduledRunDate: exactDetail.scheduledRunDate ?? listedTarget?.scheduledRunDate,
    scheduledPeriodEnd: exactDetail.scheduledPeriodEnd ?? listedTarget?.scheduledPeriodEnd,
    scheduledCycleKey: exactDetail.scheduledCycleKey ?? listedTarget?.scheduledCycleKey,
    lineCount: exactDetail.lines.length + (exactDetail.correctionCreditLines?.length ?? 0) +
      (exactDetail.correctionDeductionLines?.length ?? 0),
  } : null;
  const selectedQueueApproval = activeApprovalId
    ? (exactDetail ? displayTarget : null)
    : filteredApprovals[0] ?? null;
  renderedSelectionId.current = selectedQueueApproval?.id ?? '';
  const hasActionAuthority = actionListCurrent && !loading && Boolean(selectedQueueApproval &&
    authorityApprovals.some((item) => item.id === selectedQueueApproval.id &&
      item.vendorId === vendorId && item.status === selectedQueueApproval.status));
  const outsideResults = Boolean(selectedQueueApproval && activeApprovalId &&
    !filteredApprovals.some((item) => item.id === activeApprovalId));
  const [approvalReadiness, setApprovalReadiness] = useState<SettlementApprovalReadiness | null>(null);
  const [approvalReadinessError, setApprovalReadinessError] = useState<string | null>(null);
  const [approvalReadinessLoading, setApprovalReadinessLoading] = useState(false);
  useEffect(() => {
    const id = selectedQueueApproval?.status === 'draft' ? selectedQueueApproval.id : null;
    setApprovalReadiness(null);
    setApprovalReadinessError(null);
    if (!id) {
      setApprovalReadinessLoading(false);
      return;
    }
    let cancelled = false;
    setApprovalReadinessLoading(true);
    void getSettlementApprovalReadiness(id)
      .then((result) => { if (!cancelled) setApprovalReadiness(result); })
      .catch((error) => { if (!cancelled) setApprovalReadinessError(getErrorMessage(error)); })
      .finally(() => { if (!cancelled) setApprovalReadinessLoading(false); });
    return () => { cancelled = true; };
  }, [selectedQueueApproval?.id, selectedQueueApproval?.status]);
  const selectedQueueDetail = selectedQueueApproval ? getApprovalDetailForSummary(selectedQueueApproval, selectedApprovalDetail) : null;
  const selectedQueueIssues = selectedQueueApproval
    ? getSettlementDetailIssues(selectedQueueApproval, selectedQueueDetail)
    : [];
  const selectedWaitingReason = selectedQueueApproval
    ? getSettlementWaitingReason(selectedQueueApproval, selectedQueueDetail)
    : null;
  const selectedMetrics = selectedQueueDetail
    ? getSettlementDecisionMetrics(safeArray(selectedQueueDetail.lines), selectedQueueDetail.netPayableMinor)
    : null;
  const selectedPanelAction = selectedQueueApproval
    ? getSettlementReviewPanelAction(selectedQueueApproval, selectedQueueDetail)
    : 'View';
  const canApproveSelectedSettlement = Boolean(
    hasActionAuthority && selectedQueueApproval &&
    selectedQueueApproval.status === 'draft' &&
    isReadyForSettlementApproval(selectedQueueApproval),
  );
  const canShowCancelSelectedSettlement = Boolean(
    hasActionAuthority && selectedQueueApproval &&
    selectedQueueApproval.status !== 'cancelled',
  );
  const canCancelSelectedSettlement = canShowCancelSelectedSettlement &&
    cancellationAssessment?.phase === 'resolved' && cancellationAssessment.value.state === 'eligible';


  return (
    <section className="settlement-review-queue" aria-label="Settlement review queue">
      <div className="orders-workflow-tabs settlement-review-tabs" aria-label="Settlement review workflow tabs">
        {SETTLEMENT_REVIEW_WORKFLOW_TABS.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={workflowTab === tab.id ? 'is-active' : ''}
            onClick={() => onWorkflowTabChange(tab.id)}
          >
            <span>{tab.label}</span>
            <strong>{workflowCounts?.[tab.id] ?? '—'}</strong>
          </button>
        ))}
      </div>
      <p className="page-description">Queue groups and badges use summary data, not verified financial readiness. Select a DRAFT for the current backend check; approval revalidates at confirmation.</p>
      <p className="page-description">Workflow counts reflect settlement summaries, not payout payments or complete refund evidence. Refund and Paid are not populated by the current summary classification.</p>
      <div className="op-toolbar settlement-review-filters" aria-label="Settlement review filters">
        <label className="op-search-input">
          <span>Search</span>
          <input value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Vendor, settlement, status" />
        </label>
        <label>
          <span>Vendor</span>
          <input value={vendorId ? vendorName || vendorId : ''} readOnly placeholder="No vendor selected" />
        </label>
        <label>
          <span>Status</span>
          <select value={statusFilter} onChange={(event) => onStatusFilterChange(event.target.value as SettlementStatusFilter)}>
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="approved">Approved</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
        <label>
          <span>Settlement Period</span>
          <select value={periodFilter === null ? 'all-periods' : JSON.stringify([periodFilter])} onChange={(event) => onPeriodFilterChange(event.target.value === 'all-periods' ? null : JSON.parse(event.target.value)[0])}>
            <option value="all-periods">All periods</option>
            {periodOptions.map(({value, label}) => (
              <option key={value} value={JSON.stringify([value])}>{label}</option>
            ))}
          </select>
        </label>
        <label className="op-checkbox-row settlement-review-high-value">
          <input
            type="checkbox"
            checked={highValueOnly}
            onChange={(event) => onHighValueOnlyChange(event.currentTarget.checked)}
          />
          <span>High Value only</span>
        </label>
      </div>
      {loading ? <p className="page-description">Loading recent approvals...</p> : null}
      {!loading && visibleApprovals.length === 0 && emptyMessage ? <p className="settlement-compact-empty">{emptyMessage}</p> : null}
      {filteredApprovals.length || activeApprovalId ? (
        <div className="settlement-review-layout">
          {filteredApprovals.length ? <OperationalTable
            columns={['Vendor', 'Settlement', 'Amount', 'Issues', 'Next Action', 'Updated']}
            className="settlement-review-table"
            stickyHeader={false}
          >
            {filteredApprovals.map((item) => {
              const itemIssues = getSettlementReviewIssues(item);
              const vendorDisplayName = item.vendorId === vendorId && vendorName ? vendorName : item.vendorId;
              return (
                <OperationalTableRow
                  key={item.id}
                  selected={item.id === selectedQueueApproval?.id}
                  onSelect={() => onOpenApproval(item.id)}
                >
                  <span>
                    <strong>{vendorDisplayName}</strong>
                    <small>{item.vendorId === vendorDisplayName ? 'Vendor context' : item.vendorId}</small>
                  </span>
                  <span>
                    <strong>Settlement</strong>
                    <small>{getSettlementSummaryPeriodLabel(item)}</small>
                  </span>
                  <span>
                    <strong>Gross {formatMinor(item.grossSalesMinor, item.currency)}</strong>
                    <small>Net {formatMinor(item.netPayableMinor, item.currency)}</small>
                  </span>
                  <span className="settlement-review-issue-list">
                    {itemIssues.map((issue) => (
                      <StatusBadge key={issue} tone={getSettlementReviewIssueTone(issue)}>{issue === 'Ready' ? 'No summary flags' : issue}</StatusBadge>
                    ))}
                  </span>
                  <span><strong>{getSettlementReviewNextAction(item)}</strong></span>
                  <span>{formatDate(item.approvedAt ?? item.createdAt)}</span>
                </OperationalTableRow>
              );
            })}
          </OperationalTable> : null}

          <aside className="op-side-panel settlement-review-panel" aria-label="Settlement review detail panel">
            {selectedQueueApproval ? (
              <>
                <MetadataGroup title="Summary">
                  {outsideResults ? <p>The selected settlement is outside the currently displayed results.</p> : null}
                  {exactDetail && !hasActionAuthority ? <p>{actionListCurrent && !loading
                    ? 'This record is read-only under the current action-authority data. Viewing it does not authorize Approve or Cancel.'
                    : 'Financial action availability is not verified while current data is loading or unavailable.'}</p> : null}
                  {activeApprovalId ? <>
                    <MetadataRow label="Settlement ID" value={selectedQueueApproval.id} />
                    <MetadataRow label="Status" value={selectedQueueApproval.status.toUpperCase()} />
                  </> : null}
                  <MetadataRow
                    label="Vendor"
                    value={selectedQueueApproval.vendorId === vendorId && vendorName ? vendorName : selectedQueueApproval.vendorId}
                  />
                  <MetadataRow label="Settlement Period" value={getSettlementPeriodLabel(selectedQueueApproval, selectedQueueDetail)} />
                  <MetadataRow label="Gross Amount" value={formatMinor(selectedQueueApproval.grossSalesMinor, selectedQueueApproval.currency)} />
                  <MetadataRow label="Net Amount" value={formatMinor(selectedQueueApproval.netPayableMinor, selectedQueueApproval.currency)} />
                </MetadataGroup>
                {selectedWaitingReason ? (
                  <section className="op-panel-section">
                    <h4>Current Blocker</h4>
                    <p className="page-description">{selectedWaitingReason}</p>
                  </section>
                ) : null}
                {selectedQueueApproval.status === 'draft' ? (
                  <section className="op-panel-section" aria-label="Settlement approval readiness">
                    <h4>Approval readiness</h4>
                    {approvalReadinessLoading ? <p>Checking current approval evidence…</p> : null}
                    {approvalReadinessError ? <p>Readiness unavailable: {approvalReadinessError}</p> : null}
                    {!approvalReadinessLoading && !approvalReadinessError &&
                      (approvalReadiness?.settlementApprovalId !== selectedQueueApproval.id ||
                        approvalReadiness.vendorId !== selectedQueueApproval.vendorId) ? (
                        <p>Financial readiness not verified.</p>
                      ) : null}
                    {approvalReadiness?.settlementApprovalId === selectedQueueApproval.id &&
                      approvalReadiness.vendorId === selectedQueueApproval.vendorId ? (
                      <>
                        <p><strong>{approvalReadiness.classification}</strong> · Admin review required</p>
                        <p>This is a read-only snapshot; manual approval revalidates current authority.</p>
                        <p>Existing source checks: {approvalReadiness.sourceValidation.ok ? 'passed' : 'blocked'}</p>
                        {approvalReadiness.blockers.length ? (
                          <ul>{approvalReadiness.blockers.map((blocker, index) => <li key={`${index}-${blocker}`}>{blocker}</li>)}</ul>
                        ) : null}
                        {approvalReadiness.missingEvidence.length ? (
                          <p>Missing evidence: {approvalReadiness.missingEvidence.join('; ')}</p>
                        ) : null}
                      </>
                    ) : null}
                  </section>
                ) : null}
                <MetadataGroup title="Next Action">
                  <MetadataRow label="Action" value={selectedPanelAction} />
                  {canShowCancelSelectedSettlement ? (
                    <div aria-live="polite" aria-label="Cancellation eligibility">
                      {!cancellationAssessment || cancellationAssessment.phase === 'loading'
                        ? <p>Checking cancellation eligibility…</p> : null}
                      {cancellationAssessment?.phase === 'resolved' ? (
                        <p>{cancellationAssessment.value.state === 'eligible'
                          ? 'Cancellation is currently available. The final action will revalidate financial records.'
                          : CANCELLATION_REASON_TEXT[cancellationAssessment.value.reason!]}</p>
                      ) : null}
                      {cancellationAssessment?.phase === 'error' ? (
                        <SectionErrorRetry title="Cancellation eligibility unavailable"
                          description={`${cancellationAssessment.message}${cancellationAssessment.requestId
                            ? ` Request ID: ${cancellationAssessment.requestId}` : ''}`}
                          onRetry={cancellationAssessment.retryable ? onRetryCancellationAssessment : undefined} />
                      ) : null}
                    </div>
                  ) : null}
                  {canApproveSelectedSettlement || canShowCancelSelectedSettlement ? (
                    <div className="settlement-panel-actions">
                      {canApproveSelectedSettlement ? (
                        <button
                          type="button"
                          className="button button-primary"
                          onClick={() => onRequestSettlementAction('approve', selectedQueueApproval)}
                          disabled={pendingSettlementAction !== null}
                        >
                          Approve Settlement
                        </button>
                      ) : null}
                      {canShowCancelSelectedSettlement ? (
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => onRequestSettlementAction('cancel', selectedQueueApproval)}
                          disabled={pendingSettlementAction !== null || !canCancelSelectedSettlement}
                        >
                          Cancel Settlement
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <MetadataRow label="Available action" value="No action available" />
                  )}
                </MetadataGroup>
                <MetadataGroup title="Payment Impact">
                  <MetadataRow
                    label="Refund adjustment"
                    value={
                      selectedMetrics && selectedMetrics.refundAdjustmentImpactMinor !== 0
                        ? formatMinor(Math.abs(selectedMetrics.refundAdjustmentImpactMinor), selectedQueueApproval.currency)
                        : 'No refund adjustment'
                    }
                  />
                  <MetadataRow label="Debt adjustment" value="No debt adjustment" />
                </MetadataGroup>
                <MetadataGroup title="Related Records">
                  <MetadataRow label="Orders" value={formatNumber(selectedQueueApproval.lineCount)} />
                  <MetadataRow label="Returns" value={selectedQueueIssues.includes('Refund') ? 'Linked refund activity' : 'No linked returns'} />
                  <MetadataRow label="Support" value={selectedQueueIssues.includes('Support') ? 'Support investigation' : 'No linked support'} />
                </MetadataGroup>
                <section className="op-panel-section">
                  <h4>Timeline</h4>
                  <ul className="settlement-review-timeline">
                    <li><strong>Settlement created</strong><span>{formatDate(selectedQueueApproval.createdAt)}</span></li>
                    {selectedQueueIssues.includes('Refund') ? <li><strong>Refund recorded</strong><span>{formatDate(selectedQueueApproval.createdAt)}</span></li> : null}
                    {selectedQueueApproval.status === 'draft' ? <li><strong>Review started</strong><span>{formatDate(selectedQueueApproval.createdAt)}</span></li> : null}
                    {selectedQueueApproval.approvedAt ? <li><strong>Approved</strong><span>{formatQueueTimelineDate(selectedQueueApproval.approvedAt)}</span></li> : null}
                  </ul>
                </section>
              </>
            ) : (
              <p className="settlement-compact-empty">Select a settlement to review.</p>
            )}
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function SettlementActionConfirmationDialog({
  action,
  busy,
  onCancel,
  onConfirm,
}: {
  action: SettlementActionConfirmation;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isApprove = action.type === 'approve';
  const title = isApprove ? 'Approve Settlement' : 'Cancel Settlement';
  const description = isApprove
    ? 'This will approve the settlement for vendor payment review.'
    : 'This will cancel the settlement approval. Active refund adjustment applications may be reversed by the backend.';

  return (
    <div className="support-modal-backdrop" role="presentation">
      <section className="support-modal" role="dialog" aria-modal="true" aria-labelledby="settlement-action-confirmation-title">
        <div className="support-modal-header">
          <div>
            <p className="eyebrow">Settlement Review</p>
            <h2 id="settlement-action-confirmation-title">{title}</h2>
            <p>{description}</p>
            <p>Vendor: <strong>{action.vendorId}</strong></p>
            <p>Settlement: <strong>{action.approvalId}</strong></p>
          </div>
          <button
            type="button"
            className="support-modal-close"
            onClick={onCancel}
            aria-label="Close settlement action confirmation"
            disabled={busy}
          >
            x
          </button>
        </div>
        <div className="support-modal-actions">
          <button type="button" className="button button-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={isApprove ? 'button button-primary' : 'button button-danger'}
            onClick={onConfirm}
            disabled={busy}
          >
            {title}
          </button>
        </div>
      </section>
    </div>
  );
}

function CandidateSelectionSummary({ preview }: { preview: SettlementApprovalPreview }) {
  const selection = preview.candidateSelectionSummary;
  return (
    <MetadataGroup title="Candidate selection">
      <MetadataRow label="Candidate Scope" value={getScopeLabel(preview.candidateScope)} />
      <MetadataRow label="Requested Orders" value={formatStringList(selection.requestedOrders)} />
      <MetadataRow label="Matched Orders" value={formatStringList(selection.matchedOrders)} />
      <MetadataRow label="Unmatched Orders" value={formatStringList(selection.unmatchedOrders)} />
      <MetadataRow label="Requested Allocations" value={formatStringList(selection.requestedAllocations)} />
      <MetadataRow label="Matched Allocations" value={formatStringList(selection.matchedAllocations)} />
      <MetadataRow label="Unmatched Allocations" value={formatStringList(selection.unmatchedAllocations)} />
      <MetadataRow label="Candidate Rows" value={formatNumber(selection.candidateRowCount)} />
    </MetadataGroup>
  );
}

function SelectedOrderDiagnostics({
  diagnostics,
  onOpenApproval,
}: {
  diagnostics: SelectedOrderDiagnostic[];
  onOpenApproval: (id: string) => void;
}) {
  if (!diagnostics.length) {
    return null;
  }

  return (
    <section className="settlement-selected-order-diagnostics">
      <div className="settlement-quality-heading">
        <div>
          <h3>Selected Order Diagnostics</h3>
        </div>
      </div>
      <div className="settlement-selected-order-list">
        {diagnostics.map((diagnostic) => {
          const stateLabel = diagnostic.candidateIncluded
            ? 'Included'
            : diagnostic.matched
              ? 'Excluded'
              : 'No match';
          const stateTone = diagnostic.candidateIncluded
            ? 'success'
            : diagnostic.matched
              ? 'warning'
              : 'danger';

          return (
            <article key={diagnostic.requestedIdentifier} className="settlement-selected-order-row">
              <div className="settlement-selected-order-main">
                <div>
                  <strong>{diagnostic.requestedIdentifier}</strong>
                  <small>
                    {diagnostic.matchedOrderNumber ? `Order ${diagnostic.matchedOrderNumber}` : 'No matched order number'}
                    {diagnostic.matchedShopifyOrderId ? ` · Shopify ${diagnostic.matchedShopifyOrderId}` : ''}
                  </small>
                </div>
                <StatusBadge tone={stateTone}>{stateLabel}</StatusBadge>
              </div>
              <div className="settlement-selected-order-details">
                <SummaryField label="Ledger row" value={diagnostic.financeLedgerEntryId ?? 'None'} />
                <SummaryField label="Current status" value={safeStatusLabel(diagnostic.currentSettlementStatus ?? 'Unknown')} />
                <SummaryField label="Derived status" value={safeStatusLabel(diagnostic.derivedSettlementStatus ?? 'Unknown')} />
                <SummaryField label="Reason" value={diagnostic.excludedReason ?? 'Candidate row is included.'} />
              </div>
              {diagnostic.lockedApprovalId ? (
                <div className="settlement-selected-order-lock">
                  <span>
                    Locked by {safeStatusLabel(diagnostic.lockedApprovalStatus ?? 'approval')} approval
                    {' '}
                    <strong>{diagnostic.lockedApprovalId}</strong>
                  </span>
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    onClick={() => onOpenApproval(diagnostic.lockedApprovalId!)}
                  >
                    Open
                  </button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function CandidateQualityCard({
  preview,
  classification,
  reasons,
  requiresAcknowledgement,
  acknowledged,
  onAcknowledgedChange,
}: {
  preview: SettlementApprovalPreview;
  classification: QualityClassification;
  reasons: string[];
  requiresAcknowledgement: boolean;
  acknowledged: boolean;
  onAcknowledgedChange: (value: boolean) => void;
}) {
  const summary = preview.summary;

  return (
    <section id="candidate-quality-card" className={`settlement-quality-card op-tone-${getQualityTone(classification)}`}>
      <div className="settlement-quality-heading">
        <div>
          <h3>Candidate Quality</h3>
        </div>
        <StatusBadge tone={getQualityTone(classification)}>{classification}</StatusBadge>
      </div>
      <div className="settlement-quality-metrics">
        <SummaryField label="Commission Rates" value={formatPercentList(summary.detectedCommissionRates)} />
        <SummaryField label="VAT Rates" value={formatPercentList(summary.detectedCommissionVatRates)} />
        <SummaryField label="Shipping Modes" value={formatStringList(summary.detectedShippingModes)} />
        <SummaryField label="Profile Groups" value={formatStringList(summary.detectedFinancialProfileSnapshotIds)} />
        <SummaryField label="Quality Classification" value={classification} />
      </div>
      {reasons.length ? (
        <div className={`settlement-alert op-tone-${classification === 'BLOCKED' ? 'danger' : 'warning'}`}>
          <strong>{classification === 'BLOCKED' ? 'Blocked candidate quality' : 'Quality warning'}</strong>
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {requiresAcknowledgement ? (
        <div className="settlement-alert op-tone-danger">
          <strong>Mixed VAT acknowledgement required</strong>
          <label className="settlement-acknowledgement">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => onAcknowledgedChange(event.target.checked)}
            />
            <span>I acknowledge this candidate is BLOCKED for Logo readiness and still want to create a review draft.</span>
          </label>
        </div>
      ) : null}
    </section>
  );
}

function PendingRefundAdjustmentsCard({ preview }: { preview: SettlementApprovalPreview }) {
  const adjustmentPreview = preview.pendingRefundAdjustments;
  const count = adjustmentPreview?.pendingAdjustmentCount ?? preview.summary.pendingRefundAdjustmentCount ?? 0;
  const total = adjustmentPreview?.pendingAdjustmentTotalMinor ?? preview.summary.pendingRefundAdjustmentTotalMinor ?? 0;
  const netAfterAdjustments =
    adjustmentPreview?.netAfterPendingRefundAdjustmentsMinor ??
    preview.summary.netAfterPendingRefundAdjustmentsMinor ??
    preview.summary.netPayableMinor - total;
  const records = adjustmentPreview?.records ?? [];
  const diagnosticExclusions = adjustmentPreview?.diagnosticExclusions;

  return (
    <section className="settlement-quality-card op-tone-warning" aria-label="Pending refund adjustments">
      <div className="settlement-quality-heading">
        <div>
          <h3>Pending Refund Adjustments</h3>
          <p className="page-description">
            Preview only — partial applications are created only when an admin creates a settlement draft.
          </p>
        </div>
        <StatusBadge tone={count > 0 ? 'warning' : 'neutral'}>{formatNumber(count)}</StatusBadge>
      </div>
      <div className="settlement-quality-metrics">
        <SummaryField label="Pending adjustments" value={formatNumber(count)} />
        <SummaryField label="Preview deduction" value={formatMinor(total, preview.summary.currency)} />
        <SummaryField label="Net after pending adjustments" value={formatMinor(netAfterAdjustments, preview.summary.currency)} />
      </div>
      <div className="settlement-alert op-tone-warning">
        <strong>Preview only</strong>
        <p>These deductions are preview-only and are not applied until the adjustment application phase.</p>
      </div>
      {records.length ? (
        <div className="settlement-adjustment-preview-list">
          {records.map((record) => (
            <article className="settlement-adjustment-preview-row" key={record.adjustmentId}>
              <div>
                <strong>{record.orderLabel ?? `Order ${record.originalOrderId}`}</strong>
                <span>{record.refundLabel ?? `Refund ${record.refundRecordId}`}</span>
                <span>Adjustment: {record.adjustmentId}</span>
                <span>Refund ledger: {record.refundFinanceLedgerEntryId}</span>
                <span>Status: {getRefundAdjustmentStatusCopy(record.status ?? 'pending')}</span>
              </div>
              <div>
                <SummaryField label="Original" value={formatMinor(record.originalAmountMinor ?? record.amountMinor, record.currencyCode)} />
                <SummaryField label="Applied" value={formatMinor(record.appliedAmountMinor ?? 0, record.currencyCode)} />
                <SummaryField label="Remaining" value={formatMinor(record.remainingAmountMinor ?? record.previewImpactMinor, record.currencyCode)} />
                <SummaryField label="Preview impact" value={formatMinor(record.previewImpactMinor, record.currencyCode)} />
                <SummaryField label="Linked settlement" value={valueOrDash(record.originalSettlementApprovalId)} />
                <SummaryField label="Linked commission invoice" value={valueOrDash(record.originalCommissionInvoiceLabel ?? record.originalSettlementCommissionInvoiceId)} />
                <SummaryField label="Reason" value={record.reason} />
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="settlement-preview-empty">No pending refund adjustments for this vendor and currency.</p>
      )}
      {diagnosticExclusions ? (
        <div className="settlement-alert op-tone-info">
          <strong>Adjustment diagnostics</strong>
          <p>
            Excluded: {formatNumber(diagnosticExclusions.currencyMismatch)} currency mismatch,
            {' '}{formatNumber(diagnosticExclusions.zeroOrInvalidAmount)} zero/invalid,
            {' '}{formatNumber(diagnosticExclusions.alreadyApplied)} already applied,
            {' '}{formatNumber(diagnosticExclusions.blocked)} blocked,
            {' '}{formatNumber(diagnosticExclusions.cancelled)} cancelled.
          </p>
        </div>
      ) : null}
    </section>
  );
}

type HistoryFilters = { search: string; status: SettlementStatusFilter; period: string | null;
  workflow: SettlementReviewWorkflowTab; highValue: boolean };
type SettlementHistoryPosition = { cursor?: string; page: number; hadMatches: boolean };
function useSettlementHistory(vendorId: string, generation: number, vendorName: string, filters: HistoryFilters, refresh: number) {
  const [term, setTerm] = useState(filters.search.trim().toLowerCase());
  const rawTerm = filters.search.trim().toLowerCase();
  useEffect(() => { const timer = window.setTimeout(() => setTerm(rawTerm), 300); return () => window.clearTimeout(timer); }, [rawTerm]);
  const scope = JSON.stringify([vendorId, generation, refresh]);
  const key = JSON.stringify([scope, rawTerm, vendorName, filters.status, filters.period, filters.workflow, filters.highValue]);
  // Query and Vendor generations invalidate rendering before passive effects run.
  const live = useRef({ key, scope }); live.current = { key, scope };
  // Independent channels must not invalidate one another when they finish out of order.
  const requests = useRef({ rows: 0, periods: 0, counts: 0 });
  const pending = useRef({ rows: false, periods: false });
  const [rows, setRows] = useState<{ key: string; data: SettlementHistoryPage | null; loading: boolean; error: string | null;
    cursor?: string; previous: SettlementHistoryPosition[]; page: number }>({ key: '', data: null, loading: false, error: null, previous: [], page: 1 });
  const [periods, setPeriods] = useState<{ scope: string; options: Array<{ value: string; label: string }>; cursor: string | null;
    loading: boolean; error: string | null }>({ scope: '', options: [], cursor: null, loading: false, error: null });
  const [counts, setCounts] = useState<{ scope: string; data: SettlementWorkflowCounts | null; loading: boolean; error: string | null }>(
    { scope: '', data: null, loading: false, error: null });
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const periodsRef = useRef(periods); periodsRef.current = periods;
  const requestedPage = useRef<{key: string; cursor?: string; previous: SettlementHistoryPosition[]; page: number} | null>(null);
  const authorized = () => Boolean(vendorId && getCurrentVendorContext().vendorId.trim() === vendorId);
  const invalidate = () => { requests.current.rows++; requests.current.periods++; requests.current.counts++;
    pending.current.rows = false; pending.current.periods = false; };
  async function loadRows(cursor?: string, previous: SettlementHistoryPosition[] = [], page = 1, signal?: AbortSignal) {
    if (!authorized() || pending.current.rows || rawTerm !== term) return;
    const version = ++requests.current.rows; pending.current.rows = true;
    requestedPage.current = { key, cursor, previous, page };
    const current = () => authorized() && live.current.key === key && requests.current.rows === version;
    setRows(old => ({ ...(old.key === key ? old : { key, data: null, previous: [], page: 1 }), loading: true, error: null }));
    const query: SettlementHistoryQuery = { limit: 20, ...(cursor ? { cursor } : {}), status: filters.status,
      workflow: filters.workflow, highValueOnly: filters.highValue,
      ...(filters.period !== null ? { periodKey: filters.period } : {}),
      ...(term ? { search: term, searchVendorName: vendorName } : {}) };
    try {
      const data = await listSettlementHistory(vendorId, query, signal);
      if (!current()) return;
      if (!isVendorScopedSettlementList(data, vendorId) || data.approvals.some(row => !row.id?.trim()) ||
        new Set(data.approvals.map(row => row.id)).size !== data.approvals.length ||
        !(data.nextCursor === null || typeof data.nextCursor === 'string') ||
        (term ? !(['MORE_MATCHES', 'MORE_CANDIDATES', 'EXHAUSTED'] as const).includes(data.searchState!) ||
          data.hasMore !== (data.searchState === 'MORE_MATCHES' ? true : data.searchState === 'MORE_CANDIDATES' ? null : false) : typeof data.hasMore !== 'boolean') ||
        ((data.hasMore !== false) !== Boolean(data.nextCursor))) throw new Error('Settlement history response identity or continuation did not match.');
      const shownPage = data.searchState === 'MORE_CANDIDATES' && data.approvals.length === 0
        ? previous.at(-1)?.page ?? 1 : page;
      setRows({ key, data, cursor, previous, page: shownPage, loading: false, error: null });
    } catch (error) { if (current()) setRows(old => ({ ...old, loading: false, error: getErrorMessage(error) })); }
    finally { if (current()) pending.current.rows = false; }
  }
  async function loadPeriods(cursor?: string, signal?: AbortSignal) {
    if (!authorized() || pending.current.periods) return;
    const version = ++requests.current.periods; pending.current.periods = true;
    const current = () => authorized() && live.current.scope === scope && requests.current.periods === version;
    setPeriods(old => ({ ...(old.scope === scope ? old : { scope, options: [], cursor: null }), loading: true, error: null }));
    try {
      const data = await listSettlementPeriods(vendorId, { limit: 20, ...(cursor ? { cursor } : {}) }, signal);
      if (!current()) return;
      if (data.ok !== true || data.writesPerformed !== false || data.vendorId !== vendorId ||
        !(data.nextCursor === null || typeof data.nextCursor === 'string') || !Array.isArray(data.periods) || data.periods.some(row => typeof row.value !== 'string' || typeof row.label !== 'string') ||
        typeof data.hasMore !== 'boolean' || data.hasMore !== Boolean(data.nextCursor)) throw new Error('Period metadata Vendor or continuation mismatch.');
      setPeriods(old => ({ scope, options: [...new Map([...(cursor && old.scope === scope ? old.options : []), ...data.periods].map(row => [row.value, row])).values()],
        cursor: data.nextCursor, loading: false, error: null }));
    } catch (error) { if (current()) setPeriods(old => ({ ...old, loading: false, error: getErrorMessage(error) })); }
    finally { if (current()) pending.current.periods = false; }
  }
  async function loadCounts(signal?: AbortSignal) {
    const version = ++requests.current.counts;
    const current = () => authorized() && live.current.scope === scope && requests.current.counts === version;
    if (!authorized()) return;
    setCounts({ scope, data: null, loading: true, error: null });
    try {
      const data = await getSettlementWorkflowCounts(vendorId, signal);
      if (!current()) return;
      if (data.ok !== true || data.writesPerformed !== false || data.vendorId !== vendorId || SETTLEMENT_REVIEW_WORKFLOW_TABS.some(tab => !Number.isSafeInteger(data.counts?.[tab.id]) || data.counts[tab.id] < 0))
        throw new Error('Workflow counts Vendor or value mismatch.');
      setCounts({ scope, data: data.counts, loading: false, error: null });
    } catch (error) { if (current()) setCounts({ scope, data: null, loading: false, error: getErrorMessage(error) }); }
  }
  useEffect(() => {
    requests.current.rows++; pending.current.rows = false;
    const controller = new AbortController();
    if (rawTerm === term) void loadRows(undefined, [], 1, controller.signal);
    return () => { requests.current.rows++; pending.current.rows = false; controller.abort(); };
  }, [key, term]);
  useEffect(() => {
    requests.current.periods++; requests.current.counts++; pending.current.periods = false;
    const controller = new AbortController();
    void loadPeriods(undefined, controller.signal); void loadCounts(controller.signal);
    return () => { requests.current.periods++; requests.current.counts++; pending.current.periods = false; controller.abort(); };
  }, [scope]);
  const currentRows = authorized() && rows.key === key && rawTerm === term;
  return { rows: currentRows ? rows.data?.approvals ?? [] : [], loading: Boolean(vendorId) && (!currentRows || rows.loading),
    error: currentRows ? rows.error : null, data: currentRows ? rows.data : null, page: currentRows ? rows.page : 1,
    hasEarlierMatches: currentRows && rows.previous.some(position => position.hadMatches),
    canPrevious: currentRows && rows.previous.length > 0,
    previous: () => { const old = rowsRef.current; const target = old.previous.at(-1); if (old.key === key && target) void loadRows(target.cursor, old.previous.slice(0, -1), target.page); },
    next: () => { const old = rowsRef.current; if (old.key === key && old.data?.nextCursor) void loadRows(old.data.nextCursor, [...old.previous, { cursor: old.cursor, page: old.page, hadMatches: old.data.approvals.length > 0 }], old.page + 1); },
    retry: () => { const target = requestedPage.current; if (target?.key === key) void loadRows(target.cursor, target.previous, target.page); },
    periods: authorized() && periods.scope === scope ? periods : { scope, options: [], cursor: null, loading: Boolean(vendorId), error: null },
    morePeriods: () => { const old = periodsRef.current; if (old.scope === scope && old.cursor) void loadPeriods(old.cursor); },
    retryPeriods: () => void loadPeriods(periodsRef.current.scope === scope ? periodsRef.current.cursor ?? undefined : undefined),
    counts: authorized() && counts.scope === scope ? counts : { scope, data: null, loading: Boolean(vendorId), error: null },
    retryCounts: () => void loadCounts(), invalidate };
}

export function AdminSettlementApprovalsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedApprovalId = searchParams.get('approvalId')?.trim() ?? '';
  const linkedApprovalIdRef = useRef(linkedApprovalId);
  linkedApprovalIdRef.current = linkedApprovalId;
  const appReadiness = useAppReadiness();
  const canonicalVendorId = appReadiness.currentVendor.vendorId.trim();
  const initialVendorId = appReadiness.currentVendor.vendorId;
  const activeVendorIdRef = useRef(initialVendorId);
  const [vendorId, setVendorId] = useState(initialVendorId);
  const [vendorGeneration, setVendorGeneration] = useState(0);
  const vendorContextRef = useRef(initialVendorId.trim());
  const vendorContextVersionRef = useRef(0);
  const listRequestVersionRef = useRef(0);
  const listAuthorityVersionRef = useRef(0);
  const detailRequestVersionRef = useRef(0);
  const actionRunVersionRef = useRef(0);
  const selectedQueueApprovalIdRef = useRef('');
  const [queueSelection, setQueueSelection] = useState<SettlementQueueSelection | null>(null);
  const queueSelectionRef = useRef<SettlementQueueSelection | null>(null);
  function updateQueueSelection(selection: SettlementQueueSelection | null) {
    queueSelectionRef.current = selection;
    setQueueSelection(selection);
  }
  const settlementPostInFlightRef = useRef(false);
  const cancellationRequestVersionRef = useRef(0);
  const cancellationKeyRef = useRef('');
  const cancellationAssessmentRef = useRef<CancellationAssessment | null>(null);
  const settlementActionConfirmationRef = useRef<SettlementActionConfirmation | null>(null);
  const [approvalId, setApprovalId] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [candidateScopeMode, setCandidateScopeMode] = useState<CandidateScopeMode>('vendor_wide');
  const [selectedOrderNumbers, setSelectedOrderNumbers] = useState('');
  const [selectedShopifyOrderIds, setSelectedShopifyOrderIds] = useState('');
  const [selectedAllocationIds, setSelectedAllocationIds] = useState('');
  const [notes, setNotes] = useState('Admin settlement approval draft');
  const [mixedVatAcknowledged, setMixedVatAcknowledged] = useState(false);
  const [health, setHealth] = useState<DatabaseHealthResponse | null>(null);
  const [preview, setPreview] = useState<SettlementApprovalPreview | null>(null);
  const [approval, setApproval] = useState<SettlementApproval | null>(null);
  const [linkedApprovalFailure, setLinkedApprovalFailure] = useState<{
    requestId: string; vendorId: string; contextVersion: number; message: string;
  } | null>(null);
  const [recentApprovalsState, setRecentApprovalsState] = useState<{
    vendorId: string;
    approvals: SettlementApprovalSummary[];
  }>({ vendorId: '', approvals: [] });
  const recentApprovalsStateRef = useRef(recentApprovalsState);
  recentApprovalsStateRef.current = recentApprovalsState;
  const [recentApprovalsLoading, setRecentApprovalsLoading] = useState(false);
  const [audit, setAudit] = useState<SettlementApprovalAudit | null>(null);
  const [logoPreview, setLogoPreview] = useState<SettlementLogoCommissionInvoicePreview | null>(null);
  const [invoiceRecords, setInvoiceRecords] = useState<SettlementCommissionInvoiceRecord[]>([]);
  const [diagnostics, setDiagnostics] = useState<Record<string, SettlementCommissionInvoiceDiagnostics>>({});
  const [outgoingInvoiceSyncPreviews, setOutgoingInvoiceSyncPreviews] = useState<Record<string, LogoOutgoingInvoiceSyncPreview>>({});
  const [busyAction, setBusyAction] = useState<ActionName | null>(null);
  const [settlementPostInFlight, setSettlementPostInFlight] = useState(false);
  const [cancellationAssessment, setCancellationAssessment] = useState<CancellationAssessment | null>(null);
  const [cancellationRetry, setCancellationRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [draftFailureSummary, setDraftFailureSummary] = useState<DraftFailureSummary | null>(null);
  const [invoiceRecordsWarning, setInvoiceRecordsWarning] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('history');
  const [settlementWorkflowTab, setSettlementWorkflowTab] = useState<SettlementReviewWorkflowTab>('all');
  const [settlementQueueSearch, setSettlementQueueSearch] = useState('');
  const [settlementQueueStatusFilter, setSettlementQueueStatusFilter] = useState<SettlementStatusFilter>('all');
  const [settlementQueuePeriodFilter, setSettlementQueuePeriodFilter] = useState<string | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [selectedPeriodOption, setSelectedPeriodOption] = useState<{
    vendorId: string; generation: number; option: { value: string; label: string };
  } | null>(null);
  const [settlementHighValueOnly, setSettlementHighValueOnly] = useState(false);
  const [settlementActionConfirmation, setSettlementActionConfirmation] = useState<SettlementActionConfirmation | null>(null);
  const [logoCreateConfirmations, setLogoCreateConfirmations] = useState<Record<string, boolean>>({});
  const [salesInvoiceSyncConfirmations, setSalesInvoiceSyncConfirmations] = useState<Record<string, boolean>>({});

  function clearSettlementActionConfirmation() {
    settlementActionConfirmationRef.current = null;
    setSettlementActionConfirmation(null);
  }

  function invalidateSettlementQueueSelection() {
    selectedQueueApprovalIdRef.current = '';
    if (settlementActionConfirmationRef.current) {
      clearSettlementActionConfirmation();
      setError('Settlement selection changed. Select the settlement action again.');
    }
  }

  function selectVendorId(nextVendorId: string) {
    cancellationRequestVersionRef.current += 1;
    cancellationKeyRef.current = '';
    cancellationAssessmentRef.current = null;
    setCancellationAssessment(null);
    history.invalidate();
    setSettlementQueuePeriodFilter(null);
    setSelectedPeriodOption(null);
    const hadConfirmation = settlementActionConfirmationRef.current !== null;
    if (hadConfirmation) clearSettlementActionConfirmation();
    selectedQueueApprovalIdRef.current = '';
    updateQueueSelection(null);
    vendorContextRef.current = nextVendorId.trim();
    vendorContextVersionRef.current += 1;
    setVendorGeneration(vendorContextVersionRef.current);
    listRequestVersionRef.current += 1;
    detailRequestVersionRef.current += 1;
    setBusyAction((current) => current === 'fetchApproval' ? null : current);
    setError(hadConfirmation
      ? settlementPostInFlightRef.current
        ? 'Vendor changed during a settlement request. Review the original vendor before another action.'
        : 'Vendor changed. Select the settlement action again.'
      : null);
    setSuccess(null);
    setLinkedApprovalFailure(null);
    setApprovalId('');
    setApproval(null);
    setRecentApprovalsState({ vendorId: '', approvals: [] });
    setVendorId(nextVendorId);
  }

  useEffect(() => {
    const invalidateContext = () => {
      const currentVendorId = getCurrentVendorContext().vendorId.trim();
      if (activeVendorIdRef.current !== currentVendorId) {
        activeVendorIdRef.current = currentVendorId;
        selectVendorId(currentVendorId);
      }
    };
    const unsubscribeVendor = onVendorChange(invalidateContext);
    const unsubscribeSession = onSessionReset(invalidateContext);
    const invalidateStoredContext = (event: StorageEvent) => {
      if (event.key !== null && event.key !== 'vendor-dashboard.current-vendor-id') return;
      // Invalidate even if a rapid cross-tab A -> B -> A has already returned to A.
      const currentVendorId = getCurrentVendorContext().vendorId.trim();
      activeVendorIdRef.current = currentVendorId;
      selectVendorId(currentVendorId);
    };
    window.addEventListener('storage', invalidateStoredContext);
    invalidateContext();
    return () => {
      unsubscribeVendor(); unsubscribeSession();
      window.removeEventListener('storage', invalidateStoredContext);
    };
  }, []);

  useEffect(() => {
    if (activeVendorIdRef.current !== appReadiness.currentVendor.vendorId) {
      activeVendorIdRef.current = appReadiness.currentVendor.vendorId;
      selectVendorId(appReadiness.currentVendor.vendorId);
    }
  }, [appReadiness.currentVendor.vendorId]);

  useEffect(() => {
    setLinkedApprovalFailure(null);
    if (!linkedApprovalId) {
      // Deliberate row selection removes the old link and owns its own GET.
      if (queueSelectionRef.current?.source === 'manual' && queueSelectionRef.current.urlId === '') return;
      updateQueueSelection(null);
      clearSettlementActionConfirmation();
      selectedQueueApprovalIdRef.current = '';
      detailRequestVersionRef.current += 1;
      setApprovalId(''); setApproval(null);
      return;
    }
    const requestVendorId = canonicalVendorId;
    const contextVersion = vendorContextVersionRef.current;
    const selection: SettlementQueueSelection = { id: linkedApprovalId, vendorId: requestVendorId,
      contextVersion, urlId: linkedApprovalId, source: 'link', state: 'pending' };
    updateQueueSelection(selection);
    const fail = (message: string) => {
      updateQueueSelection({ ...selection, state: 'failed' });
      setLinkedApprovalFailure({ requestId: linkedApprovalId, vendorId: requestVendorId, contextVersion, message });
    };
    if (!requestVendorId) {
      fail('Select a Vendor in your workspace to open this settlement.');
      return;
    }
    if (vendorGeneration !== contextVersion || vendorContextRef.current !== requestVendorId ||
        getCurrentVendorContext().vendorId.trim() !== requestVendorId) return;

    let cancelled = false;
    const requestVersion = ++detailRequestVersionRef.current;
    const isCurrent = () => !cancelled &&
      contextVersion === vendorContextVersionRef.current &&
      requestVersion === detailRequestVersionRef.current &&
      vendorContextRef.current === requestVendorId &&
      getCurrentVendorContext().vendorId.trim() === requestVendorId;
    clearSettlementActionConfirmation();
    selectedQueueApprovalIdRef.current = '';
    setApprovalId('');
    setApproval(null);
    setSuccess(null);
    void getSettlementApproval(linkedApprovalId)
      .then((result) => {
        if (!isCurrent()) return;
        if (!result || typeof result.id !== 'string' || result.id !== linkedApprovalId) {
          fail('The requested settlement response identity could not be verified.');
          return;
        }
        if (typeof result.vendorId !== 'string' || !result.vendorId.trim()) {
          fail('The requested settlement Vendor identity could not be verified.');
          return;
        }
        if (result.vendorId !== requestVendorId) {
          fail('The requested settlement belongs to a different Vendor. Switch to the appropriate Vendor in your workspace to view this record.');
          return;
        }
        updateQueueSelection({ ...selection, state: 'verified' });
        setApprovalId(result.id);
        setApproval(result);
      })
      .catch((requestError) => {
        if (isCurrent()) fail(getErrorMessage(requestError));
      });
    return () => { cancelled = true; };
  }, [linkedApprovalId, canonicalVendorId, vendorGeneration]);

  useEffect(() => {
    let cancelled = false;
    void getDatabaseHealth()
      .then((response) => {
        if (!cancelled) {
          setHealth(response);
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(getErrorMessage(requestError));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const selectedVendorId = vendorId.trim();
    if (!selectedVendorId || selectedVendorId !== canonicalVendorId) {
      setRecentApprovalsState({ vendorId: '', approvals: [] });
      setRecentApprovalsLoading(false);
      return;
    }

    let cancelled = false;
    const contextVersion = vendorContextVersionRef.current;
    const requestVersion = ++listRequestVersionRef.current;
    const isCurrent = () => !cancelled &&
      contextVersion === vendorContextVersionRef.current &&
      getCurrentVendorContext().vendorId.trim() === selectedVendorId &&
      requestVersion === listRequestVersionRef.current &&
      vendorContextRef.current === selectedVendorId;
    setRecentApprovalsLoading(true);
    void listSettlementApprovals(selectedVendorId)
      .then((response) => {
        if (isCurrent()) {
          if (!isVendorScopedSettlementList(response, selectedVendorId)) {
            setRecentApprovalsState({ vendorId: selectedVendorId, approvals: [] });
            setError('Settlement list vendor identity did not match the selected vendor.');
            return;
          }
        listAuthorityVersionRef.current = requestVersion;
          setRecentApprovalsState({ vendorId: selectedVendorId, approvals: response.approvals });
        }
      })
      .catch((requestError) => {
        if (isCurrent()) {
          setRecentApprovalsState({ vendorId: selectedVendorId, approvals: [] });
          setError(getErrorMessage(requestError));
        }
      })
      .finally(() => {
        if (isCurrent()) {
          setRecentApprovalsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [vendorId, canonicalVendorId, vendorGeneration]);

  const canonicalContextReady = Boolean(canonicalVendorId && vendorId.trim() === canonicalVendorId &&
    vendorContextRef.current === canonicalVendorId && activeVendorIdRef.current === canonicalVendorId);
  const visibleRecentApprovals = canonicalContextReady && recentApprovalsState.vendorId === canonicalVendorId
    ? recentApprovalsState.approvals.filter((item) => item.vendorId === vendorId.trim())
    : [];
  const history = useSettlementHistory(canonicalContextReady ? canonicalVendorId : '', vendorGeneration,
    appReadiness.currentVendor.vendorName, { search: settlementQueueSearch, status: settlementQueueStatusFilter,
      period: settlementQueuePeriodFilter, workflow: settlementWorkflowTab, highValue: settlementHighValueOnly }, historyRefresh);
  const currentSelection = canonicalContextReady && queueSelection?.vendorId === canonicalVendorId &&
    queueSelection.contextVersion === vendorContextVersionRef.current && queueSelection.urlId === linkedApprovalId
    ? queueSelection : null;
  // Honor URL intent before passive loading effects; pending/failed intent has no fallback.
  const selectedApprovalId = canonicalContextReady ? currentSelection?.id || linkedApprovalId : '';
  const visibleApproval = canonicalContextReady && approval?.vendorId === canonicalVendorId &&
    currentSelection?.state === 'verified' && approval.id === selectedApprovalId ? approval : null;
  const queueCandidate = selectedApprovalId
    ? (visibleApproval && currentSelection?.state === 'verified' ? visibleApproval : null)
    : history.rows[0] ?? null;
  const actionListCurrent = !history.error && !recentApprovalsLoading &&
    listAuthorityVersionRef.current === listRequestVersionRef.current;
  const actionSummary = queueCandidate && actionListCurrent && !history.loading && canonicalContextReady
    ? visibleRecentApprovals.find((item) => item.id === queueCandidate.id &&
      item.vendorId === canonicalVendorId && item.status === queueCandidate.status) ?? null : null;
  const cancellationTarget = actionSummary?.status !== 'cancelled' ? actionSummary : null;
  const cancellationKey = cancellationTarget
    ? [canonicalVendorId, cancellationTarget.id, cancellationTarget.status, vendorContextVersionRef.current,
      detailRequestVersionRef.current, listRequestVersionRef.current, historyRefresh, cancellationRetry].join(':') : '';
  cancellationKeyRef.current = cancellationKey;
  const visibleCancellationAssessment: CancellationAssessment | null = cancellationKey
    ? cancellationAssessment?.key === cancellationKey ? cancellationAssessment : { key: cancellationKey, phase: 'loading' }
    : null;
  cancellationAssessmentRef.current = visibleCancellationAssessment;
  useEffect(() => {
    const requestVersion = ++cancellationRequestVersionRef.current;
    if (!cancellationKey || !cancellationTarget) {
      setCancellationAssessment(null);
      return;
    }
    const controller = new AbortController();
    const contextVersion = vendorContextVersionRef.current;
    const id = cancellationTarget.id;
    const status = cancellationTarget.status;
    const requestVendorId = canonicalVendorId;
    const isCurrent = () => !controller.signal.aborted && requestVersion === cancellationRequestVersionRef.current &&
      cancellationKeyRef.current === cancellationKey && contextVersion === vendorContextVersionRef.current &&
      vendorContextRef.current === requestVendorId && getCurrentVendorContext().vendorId.trim() === requestVendorId;
    setCancellationAssessment({ key: cancellationKey, phase: 'loading' });
    void getSettlementCancellationEligibility(id, requestVendorId, controller.signal)
      .then((value) => {
        if (!isCurrent()) return;
        const next: CancellationAssessment = isCancellationAssessment(value, id, requestVendorId, status)
          ? { key: cancellationKey, phase: 'resolved', value }
          : { key: cancellationKey, phase: 'error', message: 'Cancellation eligibility response did not match the selected settlement.',
            retryable: true, requestId: null };
        cancellationAssessmentRef.current = next;
        setCancellationAssessment(next);
      })
      .catch((requestError) => {
        if (!isCurrent()) return;
        const next: CancellationAssessment = { key: cancellationKey, phase: 'error',
          ...cancellationRequestError(requestError) };
        cancellationAssessmentRef.current = next;
        setCancellationAssessment(next);
      });
    return () => { controller.abort(); };
  }, [cancellationKey, cancellationTarget?.id, cancellationTarget?.status, canonicalVendorId]);
  function retryCancellationAssessment() {
    if (cancellationKey && cancellationKeyRef.current === cancellationKey) setCancellationRetry((value) => value + 1);
  }
  function hasAcceptedCancellationEligibility(id: string, vendor: string, status: SettlementApprovalStatus) {
    const current = cancellationAssessmentRef.current;
    return Boolean(cancellationKeyRef.current && current?.key === cancellationKeyRef.current &&
      current.phase === 'resolved' && current.value.state === 'eligible' &&
      current.value.settlementApprovalId === id && current.value.vendorId === vendor &&
      current.value.settlementStatus === status);
  }
  const activeInvoiceRecords = useMemo(
    () => invoiceRecords.filter((record) => record.status.toLowerCase() !== 'cancelled'),
    [invoiceRecords],
  );
  const createdInvoiceRecord = useMemo(
    () => activeInvoiceRecords.find((record) => isCreatedCommissionInvoiceRecord(record)) ?? null,
    [activeInvoiceRecords],
  );
  const createdInvoiceFacts = getInvoiceFacts(createdInvoiceRecord);
  const storedImmutableRequestSnapshot = useMemo(() => {
    const diagnosticsSnapshot = Object.values(diagnostics)
      .find((item) =>
        item.record.settlementApprovalId === selectedApprovalId &&
        item.record.provider === 'logo_isbasi' &&
        item.record.snapshots.request.snapshotSource === 'immutable_settlement_truth' &&
        item.record.snapshots.request.requestSnapshotPresent,
      )
      ?.record.snapshots.request;
    if (diagnosticsSnapshot) {
      return diagnosticsSnapshot;
    }

    return invoiceRecords
      .find((record) =>
        record.settlementApprovalId === selectedApprovalId &&
        record.provider === 'logo_isbasi' &&
        record.requestSnapshot?.snapshotSource === 'immutable_settlement_truth' &&
        record.requestSnapshot.requestSnapshotPresent,
      )
      ?.requestSnapshot ?? null;
  }, [diagnostics, invoiceRecords, selectedApprovalId]);
  const productDetail = extractProductDetail(logoPreview?.logoPayloadPreview ?? null);
  const currentTotals = getApprovalTotals(approval);
  const previewTotals = preview
    ? {
        grossSalesMinor: preview.summary.grossSalesMinor,
        refundTotalMinor: preview.summary.refundTotalMinor,
        commissionMinor: preview.summary.commissionMinor,
        commissionVatMinor: preview.summary.commissionVatMinor,
        netPayableMinor: preview.summary.netPayableMinor,
        currency: preview.summary.currency,
      }
    : null;
  const workspaceTotals = currentTotals ?? previewTotals;
  const dbWarnings = getDatabaseWarnings(health);
  const previewRowsLockedInActiveApproval = Boolean(
    !approval &&
    preview &&
    preview.summary.eligibleRowCount === 0 &&
    (preview.correctionCredits?.length ?? 0) === 0 &&
    preview.summary.excludedActiveApprovalRowCount > 0,
  );
  const candidateQualityWarnings = safeArray<string>(preview?.summary.candidateQualityWarnings);
  const selectedOrderDiagnostics = safeArray<SelectedOrderDiagnostic>(preview?.selectedOrderDiagnostics);
  const selectedOrderNumberList = parseMultiValueInput(selectedOrderNumbers);
  const selectedShopifyOrderIdList = parseMultiValueInput(selectedShopifyOrderIds);
  const selectedAllocationIdList = parseMultiValueInput(selectedAllocationIds);
  const activeFilterSummary = (() => {
    if (candidateScopeMode === 'selected_orders') {
      return [
        selectedOrderNumberList.length ? `Orders ${formatStringList(selectedOrderNumberList)}` : null,
        selectedShopifyOrderIdList.length ? `Shopify IDs ${formatStringList(selectedShopifyOrderIdList)}` : null,
      ].filter(Boolean).join(' · ') || 'Selected Orders: no identifiers entered';
    }
    if (candidateScopeMode === 'selected_allocations') {
      return selectedAllocationIdList.length
        ? `Allocations ${formatStringList(selectedAllocationIdList)}`
        : 'Selected Allocations: no identifiers entered';
    }
    if (candidateScopeMode === 'date_range') {
      return [
        periodStart ? `Start ${periodStart}` : null,
        periodEnd ? `End ${periodEnd}` : null,
      ].filter(Boolean).join(' · ') || 'Date Range: no dates entered';
    }
    return 'Vendor-wide preview';
  })();
  const vendorWideMode = candidateScopeMode === 'vendor_wide';
  const approvalGeneratedAt = readString(readRecord(approval?.sourceSnapshotJson).generatedAt);
  const latestInvoiceRecord = invoiceRecords[0] ?? null;
  const auditReasonsAvailable = Boolean(audit?.lines.length && audit.lines.every((line) => line.eligibilityReason));
  const logoBindingReady = Boolean(
    logoPreview?.vendorBillingReadiness.logoCustomerCodePresent &&
    logoPreview.vendorBillingReadiness.logoCustomerIdPresent,
  );
  const selectedOrderNoMatch = Boolean(
    preview?.candidateScope === 'selected_orders' &&
    selectedOrderDiagnostics.length > 0 &&
    selectedOrderDiagnostics.every((diagnostic) => !diagnostic.matched),
  );
  const candidateQualityClassification: QualityClassification = !preview
    ? 'NOT READY'
    : selectedOrderNoMatch
      ? 'NO MATCH'
      : preview.summary.eligibleRowCount === 0 && (preview.correctionCredits?.length ?? 0) === 0
        ? 'EMPTY'
        : preview.summary.mixedCommissionVatRate
          ? 'BLOCKED'
          : preview.summary.mixedShippingMode || preview.summary.detectedFinancialProfileSnapshotIds.length > 1
            ? 'WARNING'
            : 'CLEAN';
  const candidateQualityReasons = (() => {
    if (!preview) {
      return [];
    }
    if (candidateQualityClassification === 'NO MATCH') {
      return ['Selected orders did not match finance ledger rows for this candidate scope.'];
    }
    if (candidateQualityClassification === 'EMPTY') {
      return ['No candidate rows or correction credits are available for this preview.'];
    }
    const reasons: string[] = [];
    if (preview.summary.mixedCommissionVatRate) {
      reasons.push('Mixed VAT rates prevent Logo commission invoice readiness.');
    }
    if (preview.summary.mixedShippingMode) {
      reasons.push('Multiple shipping modes require review before settlement approval.');
    }
    if (preview.summary.detectedFinancialProfileSnapshotIds.length > 1) {
      reasons.push('Multiple financial profile snapshot groups are included.');
    }
    return reasons.length || (preview.summary.eligibleRowCount === 0 && (preview.correctionCredits?.length ?? 0) === 0)
      ? reasons
      : ['Candidate snapshots are uniform for VAT, shipping mode, and financial profile group.'];
  })();
  const candidateScopeReady = candidateScopeMode !== 'date_range' || Boolean(periodStart || periodEnd);
  const draftBlockedByAcknowledgement = candidateQualityClassification === 'BLOCKED' && !mixedVatAcknowledged;
  const draftStepStatus: WorkflowStepStatus = approval
    ? 'Completed'
    : draftBlockedByAcknowledgement || (preview ? preview.summary.eligibleRowCount === 0 && (preview.correctionCredits?.length ?? 0) === 0 : false)
      ? 'Blocked'
      : preview
        ? 'Ready'
        : 'Waiting';
  const approvalStepStatus: WorkflowStepStatus = approval?.status === 'approved'
    ? 'Completed'
    : approval?.status === 'draft'
      ? 'Ready'
      : approval?.status === 'cancelled'
        ? 'Blocked'
        : 'Waiting';
  const auditStepStatus: WorkflowStepStatus = audit
    ? 'Completed'
    : approval?.status === 'approved'
      ? 'Ready'
      : 'Waiting';
  const logoStepStatus: WorkflowStepStatus = logoPreview
    ? logoPreview.readiness.canCreateLogoInvoiceLater && logoPreview.executionSnapshotGuard.ok
      ? 'Completed'
      : 'Blocked'
    : audit
      ? 'Ready'
      : 'Waiting';
  const requestSnapshotCanBeStored = Boolean(
    selectedApprovalId &&
    logoPreview?.immutableRequestSnapshot.status === 'READY' &&
    logoPreview.immutableRequestSnapshot.requestSnapshotPresent &&
    !storedImmutableRequestSnapshot,
  );
  const invoiceRecordsStepStatus: WorkflowStepStatus = createdInvoiceRecord || invoiceRecords.length || storedImmutableRequestSnapshot
    ? 'Completed'
    : logoPreview
      ? 'Ready'
      : 'Waiting';
  const workspaceRows = approval
      ? formatNumber(approval.lines.length)
      : preview
        ? `${formatNumber(preview.summary.eligibleRowCount)} eligible`
      : 'Not previewed';
  const workspaceGrossSales = workspaceTotals
    ? formatMinor(workspaceTotals.grossSalesMinor, workspaceTotals.currency)
    : 'Not previewed';
  const workspaceNetPayable = workspaceTotals
    ? formatMinor(workspaceTotals.netPayableMinor, workspaceTotals.currency)
    : 'Not previewed';
  const workspaceApprovalStatus = approval?.status ?? 'not created';
  const workspaceQualityLabel = approval ? 'SNAPSHOT' : candidateQualityClassification;
  const workspaceState = approval ? 'approval' : preview ? 'preview' : 'empty';
  const zeroPayableApprovalReview = Boolean(approval?.status === 'draft' && approval.netPayableMinor === 0);
  const previewDebtProjection = preview
    ? {
        outstandingVendorDebtMinor: preview.summary.outstandingVendorDebtMinor ?? 0,
        debtOffsetPreviewMinor: preview.summary.debtOffsetPreviewMinor ?? 0,
        netPayableAfterDebtOffsetMinor: preview.summary.netPayableAfterDebtOffsetMinor ?? preview.summary.netPayableMinor,
        remainingVendorDebtMinor: preview.summary.remainingVendorDebtMinor ?? 0,
      }
    : null;
  const selectedOrdersOrAllocations = (() => {
    if (candidateScopeMode === 'selected_orders') {
      return formatStringList([...selectedOrderNumberList, ...selectedShopifyOrderIdList]);
    }
    if (candidateScopeMode === 'selected_allocations') {
      return formatStringList(selectedAllocationIdList);
    }
    if (candidateScopeMode === 'date_range') {
      return activeFilterSummary;
    }
    return 'All eligible vendor rows';
  })();
  const candidateFilterChips = (() => {
    const chips: string[] = [getScopeLabel(candidateScopeMode)];
    if (candidateScopeMode === 'date_range') {
      if (periodStart) {
        chips.push(`Start ${periodStart}`);
      }
      if (periodEnd) {
        chips.push(`End ${periodEnd}`);
      }
      if (!periodStart && !periodEnd) {
        chips.push('No dates');
      }
    }
    if (candidateScopeMode === 'selected_orders') {
      chips.push(...selectedOrderNumberList.map((item) => `Order ${item}`));
      chips.push(...selectedShopifyOrderIdList.map((item) => `Shopify ${item}`));
      if (!selectedOrderNumberList.length && !selectedShopifyOrderIdList.length) {
        chips.push('No orders');
      }
    }
    if (candidateScopeMode === 'selected_allocations') {
      chips.push(...selectedAllocationIdList.map((item) => `Allocation ${item}`));
      if (!selectedAllocationIdList.length) {
        chips.push('No allocations');
      }
    }
    return chips;
  })();
  const headerMetrics: HeaderMetric[] = [
    { label: 'Vendor', value: vendorId.trim() || 'No vendor selected' },
    { label: 'Scope', value: getScopeLabel(candidateScopeMode) },
    { label: 'Rows', value: workspaceRows },
    { label: 'Quality', value: <StatusBadge tone={getQualityTone(workspaceQualityLabel)}>{workspaceQualityLabel}</StatusBadge> },
    { label: 'Approval', value: <StatusBadge status={workspaceApprovalStatus}>{safeStatusLabel(workspaceApprovalStatus)}</StatusBadge> },
    { label: 'Gross Sales', value: workspaceGrossSales },
    { label: 'Net Payable', value: workspaceNetPayable },
  ];
  const workflowSteps: WorkflowStep[] = [
    {
      number: 1,
      title: 'Candidate Selected',
      status: vendorId.trim() ? 'Ready' : 'Blocked',
      details: [
        { label: 'Vendor selected', value: vendorId.trim() || null },
        { label: 'Candidate scope', value: getScopeLabel(candidateScopeMode) },
        { label: 'Candidate filter', value: activeFilterSummary },
        { label: 'Selection warning', value: vendorWideMode ? 'Vendor-wide selection can include historical or test rows.' : 'Explicit candidate filter selected.' },
      ],
    },
    {
      number: 2,
      title: 'Preview Reviewed',
      status: preview ? 'Completed' : vendorId.trim() ? 'Ready' : 'Waiting',
      details: [
        { label: 'Eligible rows', value: preview ? formatNumber(preview.summary.eligibleRowCount) : 'No eligible rows' },
        { label: 'Excluded rows', value: preview ? formatNumber(preview.summary.excludedActiveApprovalRowCount) : 'No eligible rows' },
        ...(preview?.monetaryEstimate ? [
          {label:'Before source applications',value:formatMinor(preview.monetaryEstimate.baseNetMinor,preview.summary.currency)},
          {label:'Estimated Settlement net',value:formatMinor(preview.monetaryEstimate.netPayableMinor,preview.summary.currency)},
        ] : [
        { label: 'Net payable', value: preview ? formatMinor(preview.summary.netPayableMinor, preview.summary.currency) : 'No payment evidence yet' },
        { label: 'Debt offset', value: preview && previewDebtProjection ? formatMinor(previewDebtProjection.debtOffsetPreviewMinor, preview.summary.currency) : 'No debt adjustment' },
        { label: 'Net after debt', value: preview && previewDebtProjection ? formatMinor(previewDebtProjection.netPayableAfterDebtOffsetMinor, preview.summary.currency) : 'No payment evidence yet' },
        ]),
      ],
    },
    {
      number: 3,
      title: 'Draft Created',
      status: draftStepStatus,
      details: [
        { label: 'Draft exists', value: Boolean(approval) },
        { label: 'Draft id', value: approval?.id ?? null },
        { label: 'Created at', value: approval?.createdAt ? formatDate(approval.createdAt) : approvalGeneratedAt ? formatDate(approvalGeneratedAt) : 'Not available' },
      ],
    },
    {
      number: 4,
      title: 'Approved',
      status: approvalStepStatus,
      details: [
        { label: 'Approval status', value: approval?.status ?? 'Not created' },
        { label: 'Approved at', value: approval?.approvedAt ? formatDate(approval.approvedAt) : 'Not approved' },
        { label: 'Approved by', value: approval?.approvedBy ?? null },
      ],
    },
    {
      number: 5,
      title: 'Audit Loaded',
      status: auditStepStatus,
      details: [
        { label: 'Audit loaded', value: Boolean(audit) },
        { label: 'Line count', value: audit ? formatNumber(audit.lines.length) : 'No finance activity recorded yet.' },
        { label: 'Eligibility reasons', value: audit ? (auditReasonsAvailable ? 'Available' : 'Missing') : 'No payment evidence yet' },
      ],
    },
    {
      number: 6,
      title: 'Logo Ready',
      status: logoStepStatus,
      details: [
        { label: 'Can create later', value: logoPreview ? (logoPreview.readiness.canCreateLogoInvoiceLater ? 'Yes' : 'No') : 'Not checked' },
        { label: 'VAT source', value: logoPreview ? safeStatusLabel(logoPreview.vatRateSource) : 'Not checked' },
        { label: 'Detected VAT rates', value: logoPreview ? formatPercentList(logoPreview.detectedVatRates) : 'Not checked' },
        { label: 'Snapshot guard', value: logoPreview ? (logoPreview.executionSnapshotGuard.ok ? 'Pass' : 'Blocked') : 'Not checked' },
        { label: 'Billing readiness', value: logoPreview ? (logoPreview.vendorBillingReadiness.complete ? 'Complete' : 'Incomplete') : 'Not checked' },
        { label: 'Logo binding', value: logoPreview ? (logoBindingReady ? 'Ready' : 'Missing') : 'Not checked' },
      ],
    },
    {
      number: 7,
      title: 'Invoice Records',
      status: invoiceRecordsStepStatus,
      details: [
        { label: 'Record count', value: formatNumber(invoiceRecords.length) },
        { label: 'Active record exists', value: activeInvoiceRecords.length > 0 },
        { label: 'Latest status', value: latestInvoiceRecord?.status ?? 'No payment evidence yet' },
        { label: 'Immutable request snapshot', value: storedImmutableRequestSnapshot ? 'Stored' : 'Missing' },
      ],
    },
  ];
  const approvalDecisionMetrics = approval
    ? getSettlementDecisionMetrics(safeArray(approval.lines), approval.netPayableMinor)
    : null;
  const recommendedNextAction = (() => {
    if (!vendorId.trim()) {
      return 'Next: Select a vendor.';
    }
    if (!preview && !approval) {
      return 'Next: Preview settlement candidates.';
    }
    if (preview && !approval && draftBlockedByAcknowledgement) {
      return 'Next: Acknowledge blocked candidate quality before creating a draft.';
    }
    if (!approval) {
      return 'Next: Create Draft.';
    }
    if (approval.status === 'draft') {
      return zeroPayableApprovalReview
        ? 'Next: Approve Accounting Review.'
        : 'Next: Approve Settlement.';
    }
    if (approval.status === 'cancelled') {
      return 'Settlement is cancelled. Select or create another approval.';
    }
    if (createdInvoiceRecord) {
      return 'Logo commission invoice has been created. Review created invoice record.';
    }
    if (!audit) {
      return 'Next: Load Audit Snapshot.';
    }
    if (!logoPreview) {
      return 'Next: Run Logo Readiness.';
    }
    if (requestSnapshotCanBeStored) {
      return 'Next: Store Immutable Request Snapshot.';
    }
    if (!invoiceRecords.length) {
      return 'Next: Load Commission Invoice Records.';
    }
    return 'Workflow review is complete. Preview another candidate scope when needed.';
  })();
  const recommendedAction: RecommendedAction = (() => {
    if (!vendorId.trim()) {
      return { label: 'Select vendor', disabled: true };
    }
    if (!preview && !approval) {
      return {
        label: 'Preview Settlement',
        detail: 'Read-only candidate preview.',
        onClick: () => void handlePreview(),
        disabled: busyAction !== null || !vendorId.trim() || !candidateScopeReady,
      };
    }
    if (!approval) {
      return {
        label: 'Create Draft',
        detail: 'Writes local DB only. No external provider calls.',
        onClick: () => void handleCreateDraft(),
        disabled: busyAction !== null || !preview || draftBlockedByAcknowledgement || !candidateScopeReady,
      };
    }
    if (approval.status === 'draft') {
      return {
        label: zeroPayableApprovalReview ? 'Approve Accounting Review' : 'Approve Settlement',
        detail: zeroPayableApprovalReview
          ? `Approving this review reviews ${formatNumber(approvalDecisionMetrics?.rowCount ?? approval.lines.length)} rows, includes ${formatNumber(approvalDecisionMetrics?.offsetPackages.length ?? 0)} refund offset packages, includes ${formatNumber(approvalDecisionMetrics?.refundAdjustments.length ?? 0)} refund adjustments, and leaves audit history intact. Result: No payout amount. Accounting review only.`
          : `Approving this review reviews ${formatNumber(approvalDecisionMetrics?.rowCount ?? approval.lines.length)} rows, includes ${formatNumber(approvalDecisionMetrics?.offsetPackages.length ?? 0)} refund offset packages, includes ${formatNumber(approvalDecisionMetrics?.refundAdjustments.length ?? 0)} refund adjustments, and leaves audit history intact. Vendor payable amount: ${formatMinor(approval.netPayableMinor, approval.currency)}.`,
        onClick: () => void handleApprove(),
        disabled: busyAction !== null,
      };
    }
    if (approval.status === 'cancelled') {
      return { label: 'Select another approval', disabled: true };
    }
    if (createdInvoiceRecord) {
      return {
        label: 'Review created invoice record',
        detail: 'Logo create execution is complete for this settlement.',
        onClick: () => setActiveTab('invoices'),
        disabled: busyAction !== null,
      };
    }
    if (!audit) {
      return {
        label: 'Load Audit',
        detail: 'Read-only audit snapshot.',
        onClick: () => void handleLoadAudit(),
        disabled: busyAction !== null,
      };
    }
    if (!logoPreview) {
      return {
        label: 'Run Logo Readiness',
        detail: 'Read-only Logo readiness preview. No Logo invoice is created.',
        onClick: () => void handleLogoPreview(),
        disabled: busyAction !== null,
      };
    }
    if (requestSnapshotCanBeStored) {
      return {
        label: 'Store Request Snapshot',
        detail: 'Writes a local PENDING execution artifact only. No Logo call.',
        onClick: () => void handlePersistRequestSnapshot(),
        disabled: busyAction !== null,
      };
    }
    if (!invoiceRecords.length) {
      return {
        label: 'Load Commission Invoice Records',
        detail: 'Read-only invoice record list.',
        onClick: () => void handleInvoiceRecords(),
        disabled: busyAction !== null,
      };
    }
    return {
      label: 'Preview Settlement',
      detail: 'Read-only candidate preview for the current scope.',
      onClick: () => void handlePreview(),
      disabled: busyAction !== null || !vendorId.trim() || !candidateScopeReady,
    };
  })();

  function buildSettlementApprovalInput() {
    const base = {
      vendorId: vendorId.trim(),
      candidateScope: candidateScopeMode,
      periodStart: candidateScopeMode === 'date_range' ? periodStart || null : null,
      periodEnd: candidateScopeMode === 'date_range' ? periodEnd || null : null,
    };
    if (candidateScopeMode === 'selected_orders') {
      return {
        ...base,
        selectedOrderIds: selectedOrderNumberList,
        selectedShopifyOrderIds: selectedShopifyOrderIdList,
        selectedAllocationIds: [],
      };
    }
    if (candidateScopeMode === 'selected_allocations') {
      return {
        ...base,
        selectedOrderIds: [],
        selectedShopifyOrderIds: [],
        selectedAllocationIds: selectedAllocationIdList,
      };
    }
    return {
      ...base,
      selectedOrderIds: [],
      selectedShopifyOrderIds: [],
      selectedAllocationIds: [],
    };
  }

  function clearPeriodFilters() {
    setPeriodStart('');
    setPeriodEnd('');
    setSelectedOrderNumbers('');
    setSelectedShopifyOrderIds('');
    setSelectedAllocationIds('');
    setCandidateScopeMode('vendor_wide');
    setMixedVatAcknowledged(false);
  }

  function rememberApprovalSummary(nextApproval: SettlementApproval, listedOnly = false) {
    if (nextApproval.vendorId !== vendorContextRef.current) return;
    setRecentApprovalsState((current) => {
      const currentApprovals = current.vendorId === nextApproval.vendorId ? current.approvals : [];
      const existingSummary = currentApprovals.find((item) => item.id === nextApproval.id);
      if (listedOnly && !existingSummary) return current;
      const summary: SettlementApprovalSummary = {
        id: nextApproval.id,
        createdAt: nextApproval.createdAt,
        vendorId: nextApproval.vendorId,
        status: nextApproval.status,
        currency: nextApproval.currency,
        grossSalesMinor: nextApproval.grossSalesMinor,
        netPayableMinor: nextApproval.netPayableMinor,
        approvedAt: nextApproval.approvedAt,
        scheduledRunDate: nextApproval.scheduledRunDate ?? existingSummary?.scheduledRunDate,
        scheduledPeriodEnd: nextApproval.scheduledPeriodEnd ?? existingSummary?.scheduledPeriodEnd,
        scheduledCycleKey: nextApproval.scheduledCycleKey ?? existingSummary?.scheduledCycleKey,
        lineCount: existingSummary?.lineCount ?? nextApproval.lines.length + (nextApproval.correctionCreditLines?.length ?? 0) + (nextApproval.correctionDeductionLines?.length ?? 0),
      };
      return { vendorId: nextApproval.vendorId, approvals: [summary, ...currentApprovals.filter((item) => item.id !== summary.id)]
        .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
        .slice(0, 20) };
    });
  }

  async function runAction<T>(action: ActionName, callback: () => Promise<T>, successMessage?: string, isCurrent?: () => boolean) {
    const actionVersion = ++actionRunVersionRef.current;
    setBusyAction(action);
    setError(null);
    setDraftFailureSummary(null);
    setInvoiceRecordsWarning(null);
    setSuccess(null);
    try {
      const result = await callback();
      if (successMessage && (!isCurrent || isCurrent())) {
        setSuccess(successMessage);
      }
      return result;
    } catch (requestError) {
      const message = getErrorMessage(requestError);
      if (!isCurrent || isCurrent()) setError(message);
      if (action === 'createDraft' && (!isCurrent || isCurrent())) {
        setDraftFailureSummary(buildDraftFailureSummary(preview, message));
      }
      return null;
    } finally {
      if (actionVersion === actionRunVersionRef.current) setBusyAction(null);
    }
  }

  async function refetchSettlementApprovalState(nextApproval: SettlementApproval, contextVersion: number) {
    const selectionVersion = detailRequestVersionRef.current;
    const nextVendorId = nextApproval.vendorId || vendorId.trim();
    const isCurrent = () => vendorContextVersionRef.current === contextVersion &&
      getCurrentVendorContext().vendorId.trim() === nextVendorId &&
      vendorContextRef.current === nextVendorId;
    if (nextVendorId && isCurrent()) {
      setHistoryRefresh(value => value + 1);
      const requestVersion = ++listRequestVersionRef.current;
      const isCurrentList = () => isCurrent() && requestVersion === listRequestVersionRef.current;
      setRecentApprovalsLoading(true);
      try {
        const response = await listSettlementApprovals(nextVendorId);
        if (isCurrentList()) {
          if (!isVendorScopedSettlementList(response, nextVendorId)) {
            setRecentApprovalsState({ vendorId: nextVendorId, approvals: [] });
            setError('Settlement list vendor identity did not match the selected vendor.');
          } else {
            listAuthorityVersionRef.current = requestVersion;
            setRecentApprovalsState({ vendorId: nextVendorId, approvals: response.approvals });
          }
        }
      } catch (requestError) {
        if (isCurrentList()) setError(getErrorMessage(requestError));
      } finally {
        if (isCurrentList()) setRecentApprovalsLoading(false);
      }
    }

    if (!isCurrent() || detailRequestVersionRef.current !== selectionVersion) return;
    try {
      const refreshedApproval = await getSettlementApproval(nextApproval.id);
      if (isCurrent() && detailRequestVersionRef.current === selectionVersion &&
        refreshedApproval.vendorId === nextVendorId && refreshedApproval.id === nextApproval.id) {
        setApproval(refreshedApproval);
        rememberApprovalSummary(refreshedApproval, true);
      }
    } catch (requestError) {
      if (isCurrent() && detailRequestVersionRef.current === selectionVersion) setError(getErrorMessage(requestError));
    }
  }

  function isIntentionalSettlementTarget(id: string) {
    const selection = queueSelectionRef.current;
    if (selection) {
      return selection.state === 'verified' && selection.id === id &&
        selection.vendorId === vendorContextRef.current &&
        selection.contextVersion === vendorContextVersionRef.current &&
        selection.urlId === linkedApprovalIdRef.current;
    }
    return !linkedApprovalIdRef.current && selectedQueueApprovalIdRef.current === id;
  }

  function isCurrentSettlementActionTarget(target: SettlementActionConfirmation) {
    const list = recentApprovalsStateRef.current;
    const currentSummary = list.approvals.find((item) => item.id === target.approvalId);
    if (!currentSummary) return false;
    return settlementActionConfirmationRef.current === target &&
      isIntentionalSettlementTarget(target.approvalId) &&
      detailRequestVersionRef.current === target.selectionVersion &&
      listRequestVersionRef.current === target.listVersion &&
      listAuthorityVersionRef.current === target.listVersion &&
      getCurrentVendorContext().vendorId.trim() === target.selectedVendorId &&
      vendorContextVersionRef.current === target.contextVersion &&
      vendorContextRef.current === target.selectedVendorId &&
      target.vendorId === target.selectedVendorId &&
      selectedQueueApprovalIdRef.current === target.approvalId &&
      list.vendorId === target.vendorId &&
      currentSummary.vendorId === target.vendorId &&
      currentSummary.status === target.status &&
      (target.type === 'approve'
        ? currentSummary.status === 'draft' && isReadyForSettlementApproval(currentSummary)
        : currentSummary.status !== 'cancelled');
  }

  function handleRequestSettlementAction(action: SettlementQueueAction, selected: SettlementApprovalSummary) {
    if (settlementPostInFlightRef.current) return;
    const selectedVendorId = vendorContextRef.current;
    const currentSummary = recentApprovalsStateRef.current.approvals.find((item) => item.id === selected.id);
    if (!isIntentionalSettlementTarget(selected.id) || selectedQueueApprovalIdRef.current !== selected.id ||
      listAuthorityVersionRef.current !== listRequestVersionRef.current ||
      !selectedVendorId || getCurrentVendorContext().vendorId.trim() !== selectedVendorId ||
      recentApprovalsStateRef.current.vendorId !== selectedVendorId ||
      !currentSummary || currentSummary.vendorId !== selectedVendorId ||
      selected.vendorId !== selectedVendorId || currentSummary.status !== selected.status ||
      (action === 'approve'
        ? currentSummary.status !== 'draft' || !isReadyForSettlementApproval(currentSummary)
        : currentSummary.status === 'cancelled' ||
          !hasAcceptedCancellationEligibility(selected.id, selectedVendorId, currentSummary.status))) {
      clearSettlementActionConfirmation();
      setError('Settlement target no longer matches the selected vendor. Select the settlement action again.');
      return;
    }
    selectedQueueApprovalIdRef.current = selected.id;
    setApprovalId(selected.id);
    const confirmation: SettlementActionConfirmation = {
      type: action,
      approvalId: selected.id,
      vendorId: currentSummary.vendorId,
      selectedVendorId,
      contextVersion: vendorContextVersionRef.current,
      selectionVersion: detailRequestVersionRef.current,
      listVersion: listRequestVersionRef.current,
      status: currentSummary.status,
    };
    settlementActionConfirmationRef.current = confirmation;
    setSettlementActionConfirmation(confirmation);
    setError(null);
  }

  async function handleConfirmSettlementAction() {
    const target = settlementActionConfirmationRef.current;
    if (!target || settlementPostInFlightRef.current) return;
    if (!isCurrentSettlementActionTarget(target)) {
      clearSettlementActionConfirmation();
      setError('Settlement selection changed. Select the settlement action again.');
      return;
    }

    // A ref closes the same-render double-submit window before the first await.
    settlementPostInFlightRef.current = true;
    setSettlementPostInFlight(true);
    let targetInvalid = false;
    let targetInvalidMessage = 'Settlement target changed. Select the settlement action again.';
    const isCurrent = () => isCurrentSettlementActionTarget(target);
    try {
      const result = await runAction(
        target.type,
        async () => {
          const currentApproval = await getSettlementApproval(target.approvalId);
          if (!isCurrent() || currentApproval.id !== target.approvalId ||
            currentApproval.vendorId !== target.vendorId || currentApproval.status !== target.status) {
            targetInvalid = true;
            throw new Error('Settlement target changed. Select the settlement action again.');
          }
          if (target.type === 'cancel') {
            let latest: SettlementCancellationEligibility;
            try {
              latest = await getSettlementCancellationEligibility(target.approvalId, target.vendorId);
            } catch (requestError) {
              if (isCurrent()) {
                const next: CancellationAssessment = { key: cancellationKeyRef.current, phase: 'error',
                  ...cancellationRequestError(requestError) };
                cancellationAssessmentRef.current = next;
                setCancellationAssessment(next);
              }
              targetInvalid = true;
              targetInvalidMessage = cancellationRequestError(requestError).message;
              throw new Error(targetInvalidMessage);
            }
            if (!isCurrent() || !isCancellationAssessment(latest, target.approvalId, target.vendorId, target.status)) {
              targetInvalid = true;
              targetInvalidMessage = 'Cancellation eligibility could not be verified for this settlement. No cancellation was performed.';
              throw new Error(targetInvalidMessage);
            }
            const key = cancellationKeyRef.current;
            const next: CancellationAssessment = { key, phase: 'resolved', value: latest };
            cancellationAssessmentRef.current = next;
            setCancellationAssessment(next);
            if (latest.state !== 'eligible') {
              targetInvalid = true;
              targetInvalidMessage = CANCELLATION_REASON_TEXT[latest.reason!];
              throw new Error(targetInvalidMessage);
            }
          }
          return target.type === 'approve'
            ? approveSettlementApproval(target.approvalId)
            : cancelSettlementApproval(target.approvalId);
        },
        undefined,
        isCurrent,
      );

      if (targetInvalid && settlementActionConfirmationRef.current === target) {
        clearSettlementActionConfirmation();
        setError(targetInvalidMessage);
      }
      if (!result) {
        if (target.type === 'cancel' && !targetInvalid && isCurrent()) setCancellationRetry((value) => value + 1);
        return;
      }
      if (result.id !== target.approvalId || result.vendorId !== target.vendorId) {
        if (isCurrent()) {
          clearSettlementActionConfirmation();
          setError('Settlement response did not match the requested target. Review its current state before another action.');
        }
        return;
      }
      if (isCurrent()) {
        setSuccess(target.type === 'approve' ? 'Settlement approved.' : 'Settlement cancelled.');
        setApprovalId(result.id);
        setApproval(result);
        rememberApprovalSummary(result, true);
        await refetchSettlementApprovalState(result, target.contextVersion);
        if (settlementActionConfirmationRef.current === target) clearSettlementActionConfirmation();
      }
    } finally {
      settlementPostInFlightRef.current = false;
      setSettlementPostInFlight(false);
    }
  }

  async function loadCommissionInvoiceRecordsForApproval(
    id: string,
    options: {
      preserveMessages?: boolean;
      successMessage?: string;
      warningOnFailure?: string;
      manageBusy?: boolean;
    } = {},
  ) {
    if (options.manageBusy !== false) {
      setBusyAction('invoiceRecords');
    }
    setInvoiceRecordsWarning(null);
    setActiveTab('invoices');
    if (!options.preserveMessages) {
      setError(null);
      setDraftFailureSummary(null);
      setSuccess(null);
    }

    try {
      const result = await getSettlementCommissionInvoiceRecords(id);
      setInvoiceRecords(result.records);
      if (options.successMessage) {
        setSuccess(options.successMessage);
      }
      return result;
    } catch (requestError) {
      if (options.preserveMessages) {
        setInvoiceRecordsWarning(options.warningOnFailure ?? 'Could not load existing invoice records.');
      } else {
        setError(getErrorMessage(requestError));
      }
      return null;
    } finally {
      if (options.manageBusy !== false) {
        setBusyAction(null);
      }
    }
  }

  async function hydrateCommissionInvoiceRecordsForLoadedApproval(id: string) {
    setInvoiceRecordsWarning(null);
    try {
      const result = await getSettlementCommissionInvoiceRecords(id);
      if (result.records.some((record) => isCreatedCommissionInvoiceRecord(record))) {
        setInvoiceRecords(result.records);
        setActiveTab('invoices');
      }
      return result;
    } catch {
      setInvoiceRecordsWarning('Could not load existing invoice records.');
      return null;
    }
  }

  async function handlePreview() {
    setMixedVatAcknowledged(false);
    const result = await runAction('preview', () => previewSettlementApproval(buildSettlementApprovalInput()), 'Preview loaded.');
    if (result) {
      setPreview(result);
    }
  }

  async function handleCreateDraft() {
    const result = await runAction(
      'createDraft',
      () => createSettlementApprovalDraft({ ...buildSettlementApprovalInput(), notes: notes.trim() || null }),
      'Draft settlement approval created.',
    );
    if (result) {
      setApproval(result);
      setApprovalId(result.id);
      setPreview(null);
      rememberApprovalSummary(result);
      setAudit(null);
      setLogoPreview(null);
      setInvoiceRecords([]);
      setDiagnostics({});
      setOutgoingInvoiceSyncPreviews({});
      setSalesInvoiceSyncConfirmations({});
    }
  }

  async function handleFetchApproval() {
    const id = approvalId.trim();
    if (!id) {
      setError('Settlement approval id is required.');
      return;
    }
    if (settlementActionConfirmationRef.current && settlementActionConfirmationRef.current.approvalId !== id) {
      clearSettlementActionConfirmation();
    }
    selectedQueueApprovalIdRef.current = id;
    const contextVersion = vendorContextVersionRef.current;
    const requestVersion = ++detailRequestVersionRef.current;
    const isCurrent = () => vendorContextVersionRef.current === contextVersion &&
      detailRequestVersionRef.current === requestVersion;
    const result = await runAction('fetchApproval', () => getSettlementApproval(id), undefined, isCurrent);
    if (result && isCurrent() && result.id === id) {
      setApproval(result);
      selectVendorId(result.vendorId);
      setPreview(null);
      setMixedVatAcknowledged(false);
      setAudit(null);
      setLogoPreview(null);
      setInvoiceRecords([]);
      setDiagnostics({});
      setOutgoingInvoiceSyncPreviews({});
      setSalesInvoiceSyncConfirmations({});
      await hydrateCommissionInvoiceRecordsForLoadedApproval(result.id);
    }
  }

  async function handleOpenRecentApproval(id: string) {
    const currentVendorId = getCurrentVendorContext().vendorId.trim();
    if (!currentVendorId || currentVendorId !== vendorContextRef.current ||
      ![...history.rows, ...recentApprovalsStateRef.current.approvals].some((row) => row.id === id && row.vendorId === currentVendorId)) return;
    const selection: SettlementQueueSelection = { id, vendorId: currentVendorId,
      contextVersion: vendorContextVersionRef.current, urlId: '', source: 'manual', state: 'pending' };
    updateQueueSelection(selection);
    setLinkedApprovalFailure(null);
    setApproval(null);
    if (linkedApprovalIdRef.current) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('approvalId');
      linkedApprovalIdRef.current = '';
      setSearchParams(nextParams, { replace: true });
    }
    clearSettlementActionConfirmation();
    selectedQueueApprovalIdRef.current = id;
    const selectedVendorId = vendorContextRef.current;
    const contextVersion = vendorContextVersionRef.current;
    const requestVersion = ++detailRequestVersionRef.current;
    const isCurrent = () => vendorContextVersionRef.current === contextVersion &&
      vendorContextRef.current === selectedVendorId &&
      detailRequestVersionRef.current === requestVersion;
    setApprovalId(id);
    const result = await runAction('fetchApproval', () => getSettlementApproval(id), undefined, isCurrent);
    if (result && isCurrent() && result.id === id && result.vendorId === selectedVendorId) {
      updateQueueSelection({ ...selection, state: 'verified' });
      setApproval(result);
      setPreview(null);
      setMixedVatAcknowledged(false);
      setAudit(null);
      setLogoPreview(null);
      setInvoiceRecords([]);
      setDiagnostics({});
      setOutgoingInvoiceSyncPreviews({});
      setSalesInvoiceSyncConfirmations({});
      await hydrateCommissionInvoiceRecordsForLoadedApproval(result.id);
    } else if (isCurrent()) {
      updateQueueSelection({ ...selection, state: 'failed' });
      if (result) setError('Settlement response identity could not be verified.');
    }
  }

  async function handleApprove() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    const result = await runAction('approve', () => approveSettlementApproval(selectedApprovalId), 'Draft approved.');
    if (result) {
      setApproval(result);
      rememberApprovalSummary(result);
    }
  }

  async function handleCancel() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    const result = await runAction('cancel', () => cancelSettlementApproval(selectedApprovalId), 'Settlement approval cancelled.');
    if (result) {
      setApproval(result);
      rememberApprovalSummary(result);
    }
  }

  async function handleLoadAudit() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    const result = await runAction('audit', () => getSettlementApprovalAudit(selectedApprovalId), 'Audit detail loaded.');
    if (result) {
      setAudit(result);
      setActiveTab('audit');
    }
  }

  async function handleLogoPreview() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    const result = await runAction(
      'logoPreview',
      () => previewSettlementLogoCommissionInvoice(selectedApprovalId),
      'Logo readiness preview loaded.',
    );
    if (result) {
      setLogoPreview(result);
      setActiveTab('logo');
    }
  }

  async function handlePersistRequestSnapshot() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    const result = await runAction(
      'requestSnapshot',
      () => persistSettlementLogoCommissionInvoiceRequestSnapshot(selectedApprovalId),
    );
    if (!result) {
      return;
    }
    if (!result.ok || !result.record) {
      setError(result.blockers.join(' ') || 'Immutable request snapshot could not be stored.');
      if (hasActiveLogoCommissionInvoiceBlocker(result.blockers)) {
        await loadCommissionInvoiceRecordsForApproval(selectedApprovalId, {
          preserveMessages: true,
          warningOnFailure: 'Could not load existing invoice records.',
        });
      }
      return;
    }
    const storedRecord = result.record;
    setInvoiceRecords((current) => [storedRecord, ...current.filter((record) => record.id !== storedRecord.id)]);
    setSuccess('Immutable request snapshot stored as a pending local record. No Logo call was made.');
    setActiveTab('logo');
  }

  async function handleInvoiceRecords() {
    if (!selectedApprovalId) {
      setError('Settlement approval id is required.');
      return;
    }
    await loadCommissionInvoiceRecordsForApproval(selectedApprovalId, {
      successMessage: 'Commission invoice records loaded.',
    });
  }

  async function handleDiagnostics(recordId: string) {
    const result = await runAction(
      'invoiceDiagnostics',
      () => getSettlementCommissionInvoiceDiagnostics(recordId),
      'Commission invoice diagnostics loaded.',
    );
    if (result) {
      setDiagnostics((current) => ({ ...current, [recordId]: result }));
    }
  }

  async function handleOutgoingInvoiceSyncPreview(recordId: string) {
    const result = await runAction(
      'outgoingInvoiceSyncPreview',
      () => previewLogoOutgoingInvoiceSync(recordId),
      'Logo sales invoice sync preview loaded. No data was written.',
    );
    if (result) {
      setOutgoingInvoiceSyncPreviews((current) => ({ ...current, [recordId]: result }));
    }
  }

  async function handleSalesInvoiceSync(record: SettlementCommissionInvoiceRecord) {
    if (!salesInvoiceSyncConfirmations[record.id]) {
      setError('Explicit Logo sales invoice sync confirmation is required.');
      return;
    }

    setBusyAction('salesInvoiceSync');
    setError(null);
    setDraftFailureSummary(null);
    setSuccess(null);
    setInvoiceRecordsWarning(null);

    try {
      const result = await persistLogoSalesInvoiceSync(record.id, { confirmLogoSalesInvoiceSync: true });
      if (result.record) {
        setInvoiceRecords((current) => [result.record!, ...current.filter((item) => item.id !== result.record?.id)]);
      }
      if (selectedApprovalId) {
        await loadCommissionInvoiceRecordsForApproval(selectedApprovalId, {
          preserveMessages: true,
          warningOnFailure: 'Could not refresh existing invoice records.',
          manageBusy: false,
        });
      }
      try {
        const refreshedDiagnostics = await getSettlementCommissionInvoiceDiagnostics(record.id);
        setDiagnostics((current) => ({ ...current, [record.id]: refreshedDiagnostics }));
      } catch {
        setInvoiceRecordsWarning('Could not refresh invoice diagnostics after Logo sales invoice sync.');
      }
      setSalesInvoiceSyncConfirmations((current) => ({ ...current, [record.id]: false }));
      setActiveTab('invoices');
      const syncedInvoiceNo = result.record?.invoiceNo ?? result.preview?.mappedFields.invoiceNoCandidate;
      setSuccess(`Logo sales invoice details synced${syncedInvoiceNo ? `: ${syncedInvoiceNo}` : ''}.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateLogoInvoice(record: SettlementCommissionInvoiceRecord) {
    if (!logoCreateConfirmations[record.id]) {
      setError('Explicit Logo invoice create confirmation is required.');
      return;
    }

    setBusyAction('logoCreate');
    setError(null);
    setDraftFailureSummary(null);
    setSuccess(null);
    setInvoiceRecordsWarning(null);

    try {
      const result = await executeSettlementLogoCommissionInvoiceCreate(record.id, { confirmLogoCreate: true });
      if (result.record) {
        setInvoiceRecords((current) => [result.record!, ...current.filter((item) => item.id !== result.record?.id)]);
      }
      if (selectedApprovalId) {
        await loadCommissionInvoiceRecordsForApproval(selectedApprovalId, {
          preserveMessages: true,
          warningOnFailure: 'Could not refresh existing invoice records.',
          manageBusy: false,
        });
      }
      try {
        const refreshedDiagnostics = await getSettlementCommissionInvoiceDiagnostics(record.id);
        setDiagnostics((current) => ({ ...current, [record.id]: refreshedDiagnostics }));
      } catch {
        setInvoiceRecordsWarning('Could not refresh invoice diagnostics after Logo create.');
      }

	      setActiveTab('invoices');
	      setLogoCreateConfirmations((current) => ({ ...current, [record.id]: false }));
	      if (result.status === 'created') {
	        const invoiceNo = result.reconciliation.invoiceNo ?? result.providerResult?.invoiceNo;
	        setSuccess(
	          `Logo invoice created${invoiceNo ? `: ${invoiceNo}` : ''}.`,
	        );
      } else if (result.status === 'failed') {
        setError(result.record?.failureMessage || result.record?.failureCode || 'Logo invoice create failed.');
      } else if (result.status === 'unknown') {
        setError(result.blockers.join(' ') || 'Logo invoice create outcome needs review. Reconciliation is required.');
      } else {
        setError(result.blockers.join(' ') || 'Logo invoice create was blocked.');
      }
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setBusyAction(null);
    }
  }

  function changeBrowsing(action: () => void) {
    const selected = selectedQueueApprovalIdRef.current;
    if (!queueSelectionRef.current && selected) void handleOpenRecentApproval(selected);
    invalidateSettlementQueueSelection();
    action();
  }

  // Retain only the explicitly selected, previously verified option across a
  // same-Vendor metadata refresh; other pages are still loaded only on demand.
  const retainedPeriodOption = canonicalContextReady && selectedPeriodOption?.vendorId === canonicalVendorId &&
    selectedPeriodOption.generation === vendorGeneration && selectedPeriodOption.option.value === settlementQueuePeriodFilter
    ? selectedPeriodOption.option : null;
  const periodOptions = retainedPeriodOption && !history.periods.options.some(option => option.value === retainedPeriodOption.value)
    ? [...history.periods.options, retainedPeriodOption] : history.periods.options;
  function changePeriodFilter(value: string | null) {
    if (!canonicalContextReady || getCurrentVendorContext().vendorId.trim() !== canonicalVendorId) return;
    const option = value === null ? null : periodOptions.find(item => item.value === value);
    if (value !== null && !option) return;
    changeBrowsing(() => {
      setSelectedPeriodOption(option ? { vendorId: canonicalVendorId, generation: vendorGeneration, option } : null);
      setSettlementQueuePeriodFilter(value);
    });
  }

  const showSettlementDetailTools = false;

  return (
    <section className="op-page settlement-approvals-page">
      <WorkspaceHeader />

      {dbWarnings.length ? <ReadinessList title="Database warnings" items={dbWarnings} tone="warning" /> : null}

      {linkedApprovalFailure && linkedApprovalFailure.requestId === linkedApprovalId &&
        linkedApprovalFailure.vendorId === canonicalVendorId &&
        linkedApprovalFailure.contextVersion === vendorContextVersionRef.current ? (
        <SettlementDraftFailurePanel message={linkedApprovalFailure.message} summary={null} />
      ) : null}

      {canonicalContextReady && error ? <SettlementDraftFailurePanel message={error} summary={draftFailureSummary} /> : null}
      {canonicalContextReady && invoiceRecordsWarning ? (
        <div className="settlement-alert op-tone-warning">
          <strong>{invoiceRecordsWarning}</strong>
        </div>
      ) : null}
      {canonicalContextReady && success ? <div className="settlement-alert op-tone-success"><strong>{success}</strong></div> : null}

      <SettlementReviewQueue
        emptyMessage={history.error ? null : history.data?.searchState === 'MORE_CANDIDATES'
          ? 'No matches in this candidate batch. Continue Search to examine more history.'
          : history.data?.searchState === 'EXHAUSTED' && history.hasEarlierMatches
            ? 'Search completed. No additional settlements were found in this page. Use Previous to view earlier results.'
          : settlementQueueSearch.trim() || settlementQueueStatusFilter !== 'all' || settlementQueuePeriodFilter !== null || settlementHighValueOnly || settlementWorkflowTab !== 'all'
            ? 'No settlements match the selected workflow and filters.' : 'No settlement approvals found.'}
        approvals={history.rows}
        authorityApprovals={visibleRecentApprovals}
        periodOptions={periodOptions}
        workflowCounts={history.counts.data}
        loading={history.loading}

        activeApprovalId={selectedApprovalId}
        selectedApprovalDetail={visibleApproval}
        explicitTargetVerified={currentSelection?.state === 'verified'}
        actionListCurrent={actionListCurrent}
        renderedSelectionId={selectedQueueApprovalIdRef}
        pendingSettlementAction={
          settlementPostInFlight
            ? settlementActionConfirmation?.type ?? 'approve'
            : (busyAction === 'approve' || busyAction === 'cancel' ? busyAction : null)
        }
        cancellationAssessment={visibleCancellationAssessment}
        onRetryCancellationAssessment={retryCancellationAssessment}
        vendorId={canonicalVendorId}
        vendorName={appReadiness.currentVendor.vendorName}
        workflowTab={settlementWorkflowTab}
        onWorkflowTabChange={(value) => { changeBrowsing(() => setSettlementWorkflowTab(value)); }}
        search={settlementQueueSearch}
        onSearchChange={(value) => { changeBrowsing(() => setSettlementQueueSearch(value)); }}
        statusFilter={settlementQueueStatusFilter}
        onStatusFilterChange={(value) => { changeBrowsing(() => setSettlementQueueStatusFilter(value)); }}
        periodFilter={settlementQueuePeriodFilter}
        onPeriodFilterChange={changePeriodFilter}
        highValueOnly={settlementHighValueOnly}
        onHighValueOnlyChange={(value) => { changeBrowsing(() => setSettlementHighValueOnly(value)); }}
        onOpenApproval={(id) => void handleOpenRecentApproval(id)}
        onRequestSettlementAction={handleRequestSettlementAction}
      />

      {visibleApproval?.orderSummary && visibleApproval.orderSummary.vendorId===canonicalVendorId && visibleApproval.orderSummary.settlementId===visibleApproval.id ? <SettlementOrderSummary detail={visibleApproval.orderSummary} audience="ADMIN"/> : null}

      {visibleApproval ? <RecordedFinancialInspection key={`${canonicalVendorId}:${vendorGeneration}:${visibleApproval.id}`} approval={visibleApproval}/> : null}

      {canonicalContextReady ? <div className="settlement-review-queue" aria-label="Settlement history navigation">
        <span>Page {history.page}</span>
        <button type="button" disabled={history.loading || !history.canPrevious} onClick={() => changeBrowsing(history.previous)}>Previous</button>
        <button type="button" disabled={history.loading || !history.data?.nextCursor} onClick={() => changeBrowsing(history.next)}>
          {history.data?.searchState === 'MORE_CANDIDATES' ? 'Continue Search' : 'Next'}</button>
        {history.data?.searchState === 'MORE_CANDIDATES' ? <p>Search scan incomplete. More candidates remain; continue to check the next batch.</p> : null}
        {history.error ? <div role="alert">{history.error}<button onClick={() => changeBrowsing(history.retry)}>Retry history</button></div> : null}
        {history.periods.loading ? <p>Loading settlement periods...</p> : null}
        {history.periods.error ? <div role="alert">{history.periods.error}<button onClick={history.retryPeriods}>Retry periods</button></div> : null}
        {history.periods.cursor ? <button disabled={history.periods.loading} onClick={history.morePeriods}>Load More Periods</button> : null}
        {history.counts.loading ? <p>Loading workflow counts...</p> : null}
        {history.counts.error ? <div role="alert">{history.counts.error}<button onClick={history.retryCounts}>Retry counts</button></div> : null}
      </div> : null}

      {canonicalContextReady ? <SettlementAutoApprovalHistory key={`${canonicalVendorId}:${vendorGeneration}`} vendorId={canonicalVendorId} /> : null}

      {canonicalContextReady && settlementActionConfirmation &&
        settlementActionConfirmation.selectedVendorId === canonicalVendorId &&
        settlementActionConfirmation.contextVersion === vendorContextVersionRef.current &&
        isCurrentSettlementActionTarget(settlementActionConfirmation) ? (
        <SettlementActionConfirmationDialog
          action={settlementActionConfirmation}
          busy={settlementPostInFlight || busyAction === 'approve' || busyAction === 'cancel'}
          onCancel={() => { if (!settlementPostInFlightRef.current) clearSettlementActionConfirmation(); }}
          onConfirm={() => void handleConfirmSettlementAction()}
        />
      ) : null}

      {showSettlementDetailTools && canonicalContextReady ? (
        <>
      <section
        className={`settlement-workspace-grid is-${workspaceState}-state${approval ? ' is-loaded-approval-layout' : ''}`}
        aria-label="Settlement workspace layout"
      >
        <div className="settlement-left-rail">
          <aside className="settlement-context-panel">
            <div>
              <p className="eyebrow">Candidate Builder</p>
              <h2>Candidate source</h2>
            </div>
            <div className="op-toolbar settlement-toolbar" aria-label="Settlement vendor controls">
              <label>
                <span>Vendor</span>
                <input value={vendorId === appReadiness.currentVendor.vendorId ? appReadiness.currentVendor.vendorName || vendorId : vendorId} readOnly placeholder="No vendor selected" />
              </label>
              <label>
                <span>Draft notes</span>
                <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Internal admin note" />
              </label>
            </div>
            <section className="settlement-candidate-scope">
              <div className="settlement-scope-options" role="radiogroup" aria-label="Candidate Source">
                {(['vendor_wide', 'date_range', 'selected_orders', 'selected_allocations'] as CandidateScopeMode[]).map((scope) => (
                  <label key={scope}>
                    <input
                      type="radio"
                      name="candidateScope"
                      value={scope}
                      checked={candidateScopeMode === scope}
                      onChange={() => {
                        setCandidateScopeMode(scope);
                        setMixedVatAcknowledged(false);
                      }}
                    />
                    <span>{getScopeLabel(scope)}</span>
                  </label>
                ))}
              </div>
              {candidateScopeMode === 'date_range' ? (
                <div className="op-toolbar settlement-toolbar" aria-label="Settlement date range controls">
                  <label>
                    <span>Period start</span>
                    <input
                      type="date"
                      value={periodStart}
                      onChange={(event) => {
                        setPeriodStart(event.target.value);
                        setMixedVatAcknowledged(false);
                      }}
                    />
                  </label>
                  <label>
                    <span>Period end</span>
                    <input
                      type="date"
                      value={periodEnd}
                      onChange={(event) => {
                        setPeriodEnd(event.target.value);
                        setMixedVatAcknowledged(false);
                      }}
                    />
                  </label>
                </div>
              ) : null}
              {candidateScopeMode === 'date_range' && !candidateScopeReady ? (
                <div className="settlement-alert op-tone-warning">
                  <strong>Date Range mode requires a period start or period end before preview.</strong>
                </div>
              ) : null}
              {candidateScopeMode === 'selected_orders' ? (
                <div className="settlement-selection-grid">
                  <label>
                    <span>Order numbers</span>
                    <textarea
                      value={selectedOrderNumbers}
                      onChange={(event) => {
                        setSelectedOrderNumbers(event.target.value);
                        setMixedVatAcknowledged(false);
                      }}
                      placeholder="#1074, #1075"
                      rows={3}
                    />
                  </label>
                  <label>
                    <span>Shopify order ids</span>
                    <textarea
                      value={selectedShopifyOrderIds}
                      onChange={(event) => {
                        setSelectedShopifyOrderIds(event.target.value);
                        setMixedVatAcknowledged(false);
                      }}
                      placeholder="gid://shopify/Order/..."
                      rows={3}
                    />
                  </label>
                </div>
              ) : null}
              {candidateScopeMode === 'selected_allocations' ? (
                <div className="settlement-selection-grid">
                  <label>
                    <span>Allocation ids</span>
                    <textarea
                      value={selectedAllocationIds}
                      onChange={(event) => {
                        setSelectedAllocationIds(event.target.value);
                        setMixedVatAcknowledged(false);
                      }}
                      placeholder="allocation id, one per line or comma-separated"
                      rows={3}
                    />
                  </label>
                </div>
              ) : null}
            </section>
            <div className="settlement-filter-summary" aria-label="Selected candidate filters">
              <div className="settlement-chip-row">
                {candidateFilterChips.map((chip) => (
                  <span key={chip} className="settlement-chip">{chip}</span>
                ))}
              </div>
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={clearPeriodFilters}
                disabled={busyAction !== null || (candidateScopeMode === 'vendor_wide' && !periodStart && !periodEnd && !selectedOrderNumbers && !selectedShopifyOrderIds && !selectedAllocationIds)}
              >
                Clear filters
              </button>
            </div>
            {previewRowsLockedInActiveApproval ? (
              <div className="settlement-alert op-tone-warning">
                <strong>No eligible rows remain because rows are already locked in an active settlement approval.</strong>
              </div>
            ) : null}
          </aside>
          <NextActionPanel recommendedNextAction={recommendedNextAction} recommendedAction={recommendedAction} />
        </div>

        <main className="settlement-summary-panel" aria-label="Settlement workspace main panel">
          {approval ? (
            <>
              <div className="settlement-state-heading">
                <div>
                  <p className="eyebrow">Loaded approval snapshot</p>
                  <h2>Loaded Approval Snapshot</h2>
                  <p className="page-description">
                    These totals and rows come from saved settlement sources. Current candidate preview does not recalculate this saved approval truth.
                  </p>
                </div>
                <StatusBadge status={approval.status}>{safeStatusLabel(approval.status)}</StatusBadge>
              </div>
              <div className="op-kpi-row settlement-summary-cards">
                <KPIStatCard label="Gross sales" value={formatMinor(approval.grossSalesMinor, approval.currency)} tone="info" />
                <KPIStatCard label="Commission" value={formatMinor(approval.commissionMinor, approval.currency)} tone="info" />
                <KPIStatCard label="Commission VAT" value={formatMinor(approval.commissionVatMinor, approval.currency)} tone="info" />
                {(approval.correctionCreditMinor ?? 0) > 0 ? <KPIStatCard label="Financial correction credit" value={formatMinor(approval.correctionCreditMinor ?? 0, approval.currency)} tone="info" /> : null}
                {(approval.correctionDeductionMinor ?? 0) > 0 ? <KPIStatCard label="Financial correction deduction" value={`-${formatMinor(approval.correctionDeductionMinor ?? 0, approval.currency)}`} tone="info" /> : null}
                <KPIStatCard label="Net payable" value={formatMinor(approval.netPayableMinor, approval.currency)} tone={approval.netPayableMinor > 0 ? 'success' : 'neutral'} />
              </div>
              <ApprovalSnapshotLines approval={approval} />
            </>
          ) : preview ? (
            <>
              <div>
                <p className="eyebrow">Current candidate preview</p>
                <h2>Current Candidate Preview</h2>
                <p className="page-description">
                  Operational totals, quality warnings, and diagnostics reflect the current candidate selection only.
                </p>
              </div>
              <section className="settlement-current-preview-section">
                <SettlementDecisionWorkspace
                  vendorId={preview.vendorId}
                  lines={preview.lines}
                  currency={preview.summary.currency}
                  netPayableMinor={preview.summary.netPayableMinor}
                />
                {(preview.correctionCredits?.length ?? 0) > 0 ? (
                  <MetadataGroup title="Financial correction credits">
                    {preview.correctionCredits?.map((credit) => (
                      <MetadataRow key={credit.id} label={`Credit ${credit.id}`} value={formatMinor(credit.amountMinor, preview.summary.currency)} />
                    ))}
                  </MetadataGroup>
                ) : null}
                {(preview.correctionDeductions?.length ?? 0) > 0 ? (
                  <MetadataGroup title="Financial correction deductions">
                    {preview.correctionDeductions?.map((deduction) => (
                      <MetadataRow key={deduction.id} label={`Deduction ${deduction.id}`} value={`-${formatMinor(deduction.amountMinor, preview.summary.currency)}`} />
                    ))}
                  </MetadataGroup>
                ) : null}
                <div>
                  <h3>Operational totals</h3>
                  <p className="page-description">Saved approval math is unchanged; these preview totals remain available after the decision summary.</p>
                </div>
                <div className="op-kpi-row settlement-summary-cards">
                  <KPIStatCard label="Gross sales" value={formatMinor(preview.summary.grossSalesMinor, preview.summary.currency)} tone="info" />
                  <KPIStatCard label="Commission" value={formatMinor(preview.summary.commissionMinor, preview.summary.currency)} tone="info" />
                  <KPIStatCard label="Commission VAT" value={formatMinor(preview.summary.commissionVatMinor, preview.summary.currency)} tone="info" />
                  {(preview.summary.correctionCreditMinor ?? 0) > 0 ? <KPIStatCard label="Financial correction credit" value={formatMinor(preview.summary.correctionCreditMinor ?? 0, preview.summary.currency)} tone="info" /> : null}
                  {(preview.summary.correctionDeductionMinor ?? 0) > 0 ? <KPIStatCard label="Financial correction deduction" value={`-${formatMinor(preview.summary.correctionDeductionMinor ?? 0, preview.summary.currency)}`} tone="info" /> : null}
                  {preview.monetaryEstimate ? <>
                    <KPIStatCard label="Before source applications" value={formatMinor(preview.monetaryEstimate.baseNetMinor,preview.summary.currency)} tone="info"/>
                    <KPIStatCard label="Estimated Settlement net" value={formatMinor(preview.monetaryEstimate.netPayableMinor,preview.summary.currency)} tone="info"/>
                    {Boolean(preview.monetaryEstimate.outstandingDirectRefundMinor) && <p>
                      Outstanding direct refunds: {formatMinor(preview.monetaryEstimate.outstandingDirectRefundMinor!,preview.summary.currency)}
                      {preview.summary.eligibleRowCount===0 && !preview.correctionCredits?.length &&
                        ' · No eligible earnings. The refund remains outstanding without a new Settlement.'}
                    </p>}
                    {preview.monetaryEstimate.applications.map(a=><p key={a.type+':'+a.id}>{a.type} · {a.id} · −{formatMinor(a.amountMinor,preview.summary.currency)}</p>)}
                  </> : <>
                  {!preview.monetaryEstimate && <KPIStatCard label="Net payable" value={formatMinor(preview.summary.netPayableMinor, preview.summary.currency)} tone={preview.summary.netPayableMinor > 0 ? 'success' : 'neutral'} />}
                  <KPIStatCard label="Outstanding debt" value={formatMinor(previewDebtProjection?.outstandingVendorDebtMinor ?? 0, preview.summary.currency)} tone={(previewDebtProjection?.outstandingVendorDebtMinor ?? 0) > 0 ? 'danger' : 'neutral'} />
                  <KPIStatCard label="Debt offset" value={formatMinor(previewDebtProjection?.debtOffsetPreviewMinor ?? 0, preview.summary.currency)} tone={(previewDebtProjection?.debtOffsetPreviewMinor ?? 0) > 0 ? 'warning' : 'neutral'} />
                  {!preview.monetaryEstimate && <KPIStatCard label="Net after debt" value={formatMinor(previewDebtProjection?.netPayableAfterDebtOffsetMinor ?? preview.summary.netPayableMinor, preview.summary.currency)} tone={(previewDebtProjection?.netPayableAfterDebtOffsetMinor ?? preview.summary.netPayableMinor) > 0 ? 'success' : 'neutral'} />}
                  <KPIStatCard label="Remaining debt" value={formatMinor(previewDebtProjection?.remainingVendorDebtMinor ?? 0, preview.summary.currency)} tone={(previewDebtProjection?.remainingVendorDebtMinor ?? 0) > 0 ? 'danger' : 'neutral'} />
                  </>}
                </div>
                <SettlementCompositionSummary
                  lines={preview.lines}
                  currency={preview.summary.currency}
                  netPayableMinor={preview.summary.netPayableMinor}
                />
                <CandidateQualityCard
                  preview={preview}
                  classification={candidateQualityClassification}
                  reasons={candidateQualityReasons}
                  requiresAcknowledgement={candidateQualityClassification === 'BLOCKED'}
                  acknowledged={mixedVatAcknowledged}
                  onAcknowledgedChange={setMixedVatAcknowledged}
                />
                {!preview.monetaryEstimate && <PendingRefundAdjustmentsCard preview={preview} />}
                <SelectedOrderDiagnostics
                  diagnostics={selectedOrderDiagnostics}
                  onOpenApproval={(id) => void handleOpenRecentApproval(id)}
                />
                <ReadinessList title="Candidate quality warnings" items={candidateQualityWarnings} tone="warning" />
              </section>
            </>
          ) : (
            <>
              <div>
                <p className="eyebrow">Current candidate preview</p>
                <h2>Current Candidate Preview</h2>
              </div>
              <p className="settlement-preview-empty">Preview not generated yet.</p>
            </>
          )}
        </main>
      </section>

      <WorkflowProgress steps={workflowSteps} />

      <section className="settlement-tabs">
        <div className="settlement-tab-list" role="tablist" aria-label="Settlement workspace tabs">
          {[
            ['audit', 'Audit'],
            ['logo', 'Logo Readiness'],
            ['invoices', 'Commission Invoice Records'],
            ['history', 'History'],
          ].map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              role="tab"
              className={activeTab === tab ? 'is-active' : ''}
              aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab as WorkspaceTab)}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'audit' ? (
          <article className="settlement-tab-panel" role="tabpanel">
            <h3>Audit</h3>
            {audit ? (
              <>
                <MetadataGroup title="Audit snapshot">
                  <MetadataRow label="Status" value={safeStatusLabel(audit.status)} />
                  <MetadataRow label="Gross sales" value={formatMinor(audit.totals.grossSalesMinor, audit.totals.currency)} />
                  <MetadataRow label="Commission" value={formatMinor(audit.totals.commissionMinor, audit.totals.currency)} />
                  <MetadataRow label="Commission VAT" value={formatMinor(audit.totals.commissionVatMinor, audit.totals.currency)} />
                  <MetadataRow label="Net payable" value={formatMinor(audit.totals.netPayableMinor, audit.totals.currency)} />
                  <MetadataRow label="Eligibility reasons" value={auditReasonsAvailable ? 'Available' : 'Missing'} />
                </MetadataGroup>
                <AuditLines audit={audit} />
              </>
            ) : (
              <p className="settlement-compact-empty">No audit loaded yet.</p>
            )}
          </article>
        ) : null}

        {activeTab === 'logo' ? (
          <article className="settlement-tab-panel" role="tabpanel">
            <h3>Logo Readiness</h3>
            <p className="page-description">Read-only preview. This does not call Logo create and does not create an invoice.</p>
            {logoPreview ? (
              <>
                <MetadataGroup title="Readiness">
                  <MetadataRow label="writesPerformed" value={String(logoPreview.writesPerformed)} />
                  <MetadataRow label="Can create later" value={logoPreview.readiness.canCreateLogoInvoiceLater ? 'Yes' : 'No'} />
                  <MetadataRow label="Currency" value={logoPreview.amounts.currency} />
                  <MetadataRow label="VAT included" value={String(logoPreview.amounts.vatIncluded)} />
                  <MetadataRow label="Tax rate" value={logoPreview.amounts.taxRate === null ? 'Requires confirmation' : `${logoPreview.amounts.taxRate.toFixed(2)}%`} />
                  <MetadataRow label="VAT rate source" value={safeStatusLabel(logoPreview.vatRateSource)} />
                  <MetadataRow label="Detected VAT rates" value={logoPreview.detectedVatRates.length ? logoPreview.detectedVatRates.map((rate) => `${rate}%`).join(', ') : 'None'} />
                  <MetadataRow label="Commission" value={formatCurrency(logoPreview.amounts.commissionAmount, logoPreview.amounts.currency)} />
                  <MetadataRow label="Commission VAT" value={formatCurrency(logoPreview.amounts.commissionVatAmount, logoPreview.amounts.currency)} />
                  <MetadataRow label="Expected gross" value={formatCurrency(logoPreview.amounts.expectedGrossInvoiceAmount, logoPreview.amounts.currency)} />
                </MetadataGroup>
                <ReadinessList title="Logo blockers" items={logoPreview.readiness.blockers} tone="danger" />
                <ReadinessList title="Logo warnings" items={logoPreview.readiness.warnings} tone="warning" />
                <details className="settlement-advanced-diagnostics" open>
                  <summary>Immutable request snapshot</summary>
                  <MetadataGroup>
                    <MetadataRow label="Status" value={logoPreview.immutableRequestSnapshot.status} />
                    <MetadataRow label="Builder version" value={logoPreview.immutableRequestSnapshot.payloadBuilderVersion} />
                    <MetadataRow label="Request snapshot" value={logoPreview.immutableRequestSnapshot.requestSnapshotPresent ? 'Ready' : 'Not built'} />
                    <MetadataRow label="Stored snapshot" value={storedImmutableRequestSnapshot ? 'Request Snapshot Stored' : 'Missing Snapshot'} />
                    <MetadataRow label="Stored builder version" value={valueOrDash(storedImmutableRequestSnapshot?.payloadBuilderVersion)} />
                    <MetadataRow label="Stored built at" value={formatDate(storedImmutableRequestSnapshot?.requestBuiltAt)} />
                    <MetadataRow label="Stored source" value={valueOrDash(storedImmutableRequestSnapshot?.snapshotSource)} />
                  </MetadataGroup>
                  {requestSnapshotCanBeStored ? (
                    <button
                      type="button"
                      className="button button-secondary button-compact"
                      onClick={() => void handlePersistRequestSnapshot()}
                      disabled={busyAction !== null}
                    >
                      Store Request Snapshot (local DB only)
                    </button>
                  ) : null}
                  <ReadinessList
                    title="Immutable snapshot blockers"
                    items={logoPreview.immutableRequestSnapshot.blockers.map((item) => `Immutable request snapshot: ${item}`)}
                    tone="danger"
                  />
                  <ReadinessList
                    title="Immutable snapshot warnings"
                    items={logoPreview.immutableRequestSnapshot.warnings.map((item) => `Immutable request snapshot: ${item}`)}
                    tone="warning"
                  />
                </details>
                <details className="settlement-advanced-diagnostics" open>
                  <summary>Execution snapshot guard</summary>
                  <MetadataGroup>
                    <MetadataRow label="Guard status" value={logoPreview.executionSnapshotGuard.ok ? 'Pass' : 'Blocked'} />
                    <MetadataRow label="Required snapshots" value={logoPreview.executionSnapshotGuard.requiredSnapshotsPresent ? 'Present' : 'Missing'} />
                    <MetadataRow label="Settlement status" value={valueOrDash(logoPreview.executionSnapshotGuard.snapshotCompleteness.settlementApprovalStatus)} />
                    <MetadataRow label="Execution lines" value={formatNumber(logoPreview.executionSnapshotGuard.snapshotCompleteness.executionLineCount)} />
                    <MetadataRow
                      label="Detected commission VAT"
                      value={
                        logoPreview.executionSnapshotGuard.detectedCommissionVatRates.length
                          ? logoPreview.executionSnapshotGuard.detectedCommissionVatRates.map((rate) => `${rate}%`).join(', ')
                          : 'None'
                      }
                    />
                    <MetadataRow
                      label="Detected shipping modes"
                      value={logoPreview.executionSnapshotGuard.detectedShippingModes.join(', ') || 'None'}
                    />
                  </MetadataGroup>
                  <ReadinessList title="Execution snapshot blockers" items={logoPreview.executionSnapshotGuard.blockers} tone="danger" />
                  <ReadinessList title="Execution snapshot warnings" items={logoPreview.executionSnapshotGuard.warnings} tone="warning" />
                </details>
                <details className="settlement-advanced-diagnostics">
                  <summary>Vendor billing and payload diagnostics</summary>
                  <MetadataGroup title="Vendor billing readiness">
                    <MetadataRow label="Settlement snapshot" value={logoPreview.vendorBillingReadiness.billingSnapshotPresent ? 'Present' : 'Missing'} />
                    <MetadataRow label="Snapshot source" value={valueOrDash(logoPreview.vendorBillingReadiness.billingSnapshotSource)} />
                    <MetadataRow label="Complete" value={logoPreview.vendorBillingReadiness.complete ? 'Yes' : 'No'} />
                    <MetadataRow label="Missing fields" value={logoPreview.vendorBillingReadiness.missingFields.join(', ') || 'None'} />
                    <MetadataRow label="Logo customer code" value={logoPreview.vendorBillingReadiness.logoCustomerCodePresent ? 'Present' : 'Missing'} />
                    <MetadataRow label="Logo customer id" value={logoPreview.vendorBillingReadiness.logoCustomerIdPresent ? 'Present' : 'Missing'} />
                    <MetadataRow label="E-invoice eligible" value={valueOrDash(logoPreview.vendorBillingReadiness.logoEinvoiceEligible)} />
                  </MetadataGroup>
                  <MetadataGroup title="Product detail shape">
                    <MetadataRow label="Payload exists" value={logoPreview.logoPayloadPreview ? 'Yes' : 'No'} />
                    <MetadataRow label="itemCode" value={valueOrDash(productDetail?.itemCode)} />
                    <MetadataRow label="itemType" value={valueOrDash(productDetail?.itemType)} />
                  </MetadataGroup>
                </details>
              </>
            ) : (
              <p className="settlement-compact-empty">No Logo readiness loaded yet.</p>
            )}
          </article>
        ) : null}

        {activeTab === 'invoices' ? (
          <article className="settlement-tab-panel" role="tabpanel">
            <div className="settlement-quality-heading">
              <div>
                <h3>Commission Invoice Records</h3>
                <p className="page-description">Read-only list of local settlement commission invoice records.</p>
              </div>
            </div>
            {createdInvoiceRecord ? (
              <div className="settlement-alert op-tone-success">
                <strong>Logo commission invoice was created.</strong>
                <p>
                  Provider UUID {valueOrDash(createdInvoiceRecord.providerUuid)}
                  {' · '}
                  Invoice no {valueOrDash(createdInvoiceFacts.invoiceNo)}
                </p>
                {hasReconciledInvoiceFacts(createdInvoiceRecord) ? (
                  <p>
                    Reconciled from Logo sales invoice list
                    {' · '}
                    Date {formatDate(createdInvoiceFacts.invoiceDate)}
                    {' · '}
                    Total {
                      createdInvoiceFacts.invoiceTotalMinor === null ||
                      createdInvoiceFacts.invoiceTotalMinor === undefined
                        ? '—'
                        : formatMinor(
                          createdInvoiceFacts.invoiceTotalMinor,
                          createdInvoiceFacts.invoiceCurrency ?? 'TRY',
                        )
                    }
                    {' · '}
                    GIB {valueOrDash(createdInvoiceFacts.gibStatus)}
                  </p>
                ) : null}
                {!createdInvoiceFacts.invoiceNo ? (
                  <p>Invoice number not returned yet; provider UUID is available for reconciliation.</p>
                ) : null}
              </div>
            ) : null}
            {activeInvoiceRecords.length ? (
              <div className="settlement-alert op-tone-warning">
                <strong>Active commission invoice record exists.</strong>
                <p>Settlement cancellation should be blocked while a non-CANCELLED record exists.</p>
              </div>
            ) : null}
            {invoiceRecords.length ? (
              <OperationalTable
                columns={['Record', 'Provider', 'Status', 'Request snapshot', 'Provider reference', 'Retry', 'Diagnostics', 'Logo create']}
                className="settlement-invoice-table"
                stickyHeader={false}
              >
                {invoiceRecords.map((record) => {
                  const diagnostic = diagnostics[record.id];
                  const showLogoCreate = isLogoCreateEligibleRecord(record);
                  const logoCreateBlockers = showLogoCreate ? getLogoCreateReadinessBlockers(record, diagnostic) : [];
                  const logoCreateAllowed = showLogoCreate && logoCreateBlockers.length === 0;
                  const providerReference = getProviderReference(record);
                  const invoiceFacts = getInvoiceFacts(record);
                  const syncPreview = outgoingInvoiceSyncPreviews[record.id];
                  const logoSalesInvoiceSyncReady = isCreatedCommissionInvoiceRecord(record) &&
                    hasSuccessfulSalesInvoiceSyncPreview(syncPreview);
                  return (
                    <OperationalTableRow key={record.id}>
                      <span>
                        <strong>{record.id}</strong>
                        <small>{formatDate(record.createdAt)}</small>
                      </span>
                      <span>{safeStatusLabel(record.provider)}</span>
                      <span><StatusBadge status={record.status} tone={getInvoiceRecordStatusTone(record)}>{safeStatusLabel(record.status)}</StatusBadge></span>
                      <span>{record.requestSnapshot?.requestSnapshotPresent ? 'Stored' : 'Missing'}</span>
	                      <span>
	                        <strong>{valueOrDash(providerReference)}</strong>
	                        {record.providerUuid && record.providerUuid !== providerReference ? (
	                          <small>Provider UUID {record.providerUuid}</small>
	                        ) : null}
	                        {record.reconciliationStatus ? (
	                          <small>Reconciliation {safeStatusLabel(record.reconciliationStatus)}</small>
	                        ) : null}
	                        {invoiceFacts.invoiceDate ? (
	                          <small>Invoice date {formatDate(invoiceFacts.invoiceDate)}</small>
	                        ) : null}
	                        {invoiceFacts.invoiceTotalMinor !== null &&
	                        invoiceFacts.invoiceTotalMinor !== undefined ? (
	                          <small>
	                            Invoice total {
	                              formatMinor(
	                                invoiceFacts.invoiceTotalMinor,
	                                invoiceFacts.invoiceCurrency ?? 'TRY',
	                              )
	                            }
	                          </small>
	                        ) : null}
	                        {invoiceFacts.gibStatus ? (
	                          <small>GIB status {invoiceFacts.gibStatus}</small>
	                        ) : null}
	                        {invoiceFacts.documentStatus ? (
	                          <small>Document status {invoiceFacts.documentStatus}</small>
	                        ) : null}
	                        {!record.invoiceNo && record.providerUuid ? (
	                          <small>Invoice number not returned yet.</small>
	                        ) : null}
	                      </span>
                      <span>{formatNumber(record.retryCount)}</span>
                      <span>
                        <button
                          type="button"
                          className="button button-secondary button-compact"
                          onClick={() => void handleDiagnostics(record.id)}
                          disabled={busyAction !== null}
                        >
                          Read diagnostics (read-only)
                        </button>
                        {isCreatedCommissionInvoiceRecord(record) ? (
                          <button
                            type="button"
                            className="button button-secondary button-compact"
                            onClick={() => void handleOutgoingInvoiceSyncPreview(record.id)}
                            disabled={busyAction !== null}
	                          >
	                            Preview Logo sales invoice sync
	                          </button>
                        ) : null}
                        {logoSalesInvoiceSyncReady ? (
                          <div className="settlement-sync-action">
                            <label className="op-checkbox-row settlement-logo-create-confirmation">
                              <input
                                type="checkbox"
                                checked={Boolean(salesInvoiceSyncConfirmations[record.id])}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setSalesInvoiceSyncConfirmations((current) => ({
                                    ...current,
                                    [record.id]: checked,
                                  }));
                                }}
                              />
                              <span>I understand this will update Sporgym invoice metadata from Logo read-only data.</span>
                            </label>
                            <button
                              type="button"
                              className="button button-secondary button-compact"
                              onClick={() => void handleSalesInvoiceSync(record)}
                              disabled={busyAction !== null || !salesInvoiceSyncConfirmations[record.id]}
                            >
                              Sync Logo sales invoice details
                            </button>
                          </div>
                        ) : null}
                      </span>
                      <span className="settlement-logo-create-cell">
                        {showLogoCreate ? (
                          <>
                            <label className="op-checkbox-row settlement-logo-create-confirmation">
                              <input
                                type="checkbox"
                                checked={Boolean(logoCreateConfirmations[record.id])}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setLogoCreateConfirmations((current) => ({
                                    ...current,
                                    [record.id]: checked,
                                  }));
                                }}
                              />
                              <span>I understand this will call Logo İşbaşı and may create a real invoice.</span>
                            </label>
                            {logoCreateBlockers.length ? (
                              <ReadinessList title="Create blockers" items={logoCreateBlockers} tone="danger" />
                            ) : null}
                            <button
                              type="button"
                              className="button button-primary button-compact"
                              onClick={() => void handleCreateLogoInvoice(record)}
                              disabled={
                                busyAction !== null ||
                                !logoCreateAllowed ||
                                !logoCreateConfirmations[record.id]
                              }
                            >
                              Create Logo Invoice
                            </button>
                          </>
                        ) : isCreatedCommissionInvoiceRecord(record) ? (
                          <span className="settlement-compact-empty">Invoice already created.</span>
                        ) : (
                          <span className="settlement-compact-empty">Not available</span>
                        )}
                      </span>
                    </OperationalTableRow>
                  );
                })}
              </OperationalTable>
            ) : (
              <p className="settlement-compact-empty">No invoice records loaded yet.</p>
            )}
            {Object.values(diagnostics).length ? (
              <details className="settlement-advanced-diagnostics" open>
                <summary>Invoice diagnostics</summary>
                {Object.values(diagnostics).map((item) => (
                  <Fragment key={item.record.id}>
                    <MetadataGroup title={`Diagnostics ${item.record.id}`}>
                      <MetadataRow label="writesPerformed" value={String(item.writesPerformed)} />
                      <MetadataRow label="Status" value={safeStatusLabel(item.record.status)} />
                      <MetadataRow label="Provider UUID" value={valueOrDash(item.record.providerIdentifiers.providerUuid)} />
                      <MetadataRow label="Invoice no" value={valueOrDash(item.record.providerIdentifiers.invoiceNo)} />
                      <MetadataRow label="Persisted invoice date" value={formatDate(item.record.invoiceMetadata?.invoiceDate)} />
                      <MetadataRow
                        label="Persisted invoice total"
                        value={
                          item.record.invoiceMetadata?.invoiceTotalMinor === null ||
                          item.record.invoiceMetadata?.invoiceTotalMinor === undefined
                            ? '—'
                            : formatMinor(
                              item.record.invoiceMetadata.invoiceTotalMinor,
                              item.record.invoiceMetadata.invoiceCurrency ?? 'TRY',
                            )
                        }
                      />
                      <MetadataRow label="Persisted GIB status" value={valueOrDash(item.record.invoiceMetadata?.gibStatus)} />
                      <MetadataRow label="Persisted document status" value={valueOrDash(item.record.invoiceMetadata?.documentStatus)} />
                      <MetadataRow label="Last provider sync" value={formatDate(item.record.invoiceMetadata?.lastProviderSyncedAt)} />
                      <MetadataRow label="Environment guard" value={item.record.environmentGuard?.allowed ? 'Allowed' : 'Blocked'} />
                      <MetadataRow label="Logo environment" value={valueOrDash(item.record.environmentGuard?.environment)} />
                      <MetadataRow label="Tenant validation" value={valueOrDash(item.record.environmentGuard?.tenantValidationStatus ?? item.record.environmentGuard?.tenantValidation.status)} />
                      <MetadataRow label="Tenant configured" value={item.record.environmentGuard ? String(item.record.environmentGuard.expectedTenantConfigured) : '—'} />
                      <MetadataRow label="Tenant returned" value={item.record.environmentGuard ? String(item.record.environmentGuard.actualTenantPresent) : '—'} />
                      <MetadataRow label="Environment warnings" value={item.record.environmentGuard?.warnings.length ? item.record.environmentGuard.warnings.join(' ') : '—'} />
                      <MetadataRow label="Execution contract" value={getExecutionContractDisplay(item.record)} />
                      <MetadataRow label="Contract status" value={safeStatusLabel(item.record.executionContract.recordStatus)} />
                      <MetadataRow label="Payload present" value={valueOrDash(item.record.executionContract.payloadPresent)} />
                      <MetadataRow label="Request snapshot" value={`${item.record.snapshots.request.requestSnapshotPresent ? 'Present' : 'Missing'} · ${item.record.snapshots.request.type}`} />
                      <MetadataRow label="Payload builder version" value={valueOrDash(item.record.snapshots.request.payloadBuilderVersion)} />
                      <MetadataRow label="Request built at" value={formatDate(item.record.snapshots.request.requestBuiltAt)} />
                      <MetadataRow label="Snapshot source" value={valueOrDash(item.record.snapshots.request.snapshotSource)} />
                      <MetadataRow label="Response snapshot" value={`${item.record.snapshots.response.present ? 'Present' : 'Missing'} · ${item.record.snapshots.response.type}`} />
                      <MetadataRow label="Review reason" value={valueOrDash(item.record.unknown.reason)} />
                      <MetadataRow label="Review started" value={formatDate(item.record.unknown.unknownAt)} />
	                      <MetadataRow label="Reconciliation state" value={valueOrDash(item.record.unknown.reconciliationState)} />
	                      <MetadataRow label="Reconciled at" value={formatDate(item.record.unknown.reconciledAt)} />
	                      <MetadataRow label="Reconciliation evidence" value={`${item.record.unknown.reconciliationEvidence.present ? 'Present' : 'Missing'} · ${item.record.unknown.reconciliationEvidence.type}`} />
	                      <MetadataRow label="Reconciled invoice no" value={valueOrDash(item.record.unknown.reconciliationEvidenceSafe?.invoiceNo)} />
	                      <MetadataRow label="Reconciled invoice date" value={formatDate(item.record.unknown.reconciliationEvidenceSafe?.invoiceDate)} />
	                      <MetadataRow
	                        label="Reconciled invoice total"
	                        value={
	                          item.record.unknown.reconciliationEvidenceSafe?.invoiceTotalMinor === null ||
	                          item.record.unknown.reconciliationEvidenceSafe?.invoiceTotalMinor === undefined
	                            ? '—'
	                            : formatMinor(
	                              item.record.unknown.reconciliationEvidenceSafe.invoiceTotalMinor,
	                              item.record.unknown.reconciliationEvidenceSafe.invoiceCurrency ?? 'TRY',
	                            )
	                        }
	                      />
	                      <MetadataRow label="Reconciled currency" value={valueOrDash(item.record.unknown.reconciliationEvidenceSafe?.invoiceCurrency)} />
	                      <MetadataRow label="Failure" value={valueOrDash(item.record.failure.failureMessage ?? item.record.failure.failureCode)} />
                    </MetadataGroup>
                    <ReadinessList title="Environment guard blockers" items={item.record.environmentGuard?.blockers ?? []} tone="danger" />
                    {item.record.status.toLowerCase() === 'created' ? (
                      <div className="settlement-alert op-tone-success">
                        <strong>Execution complete</strong>
                        <p>Not executable because invoice is already CREATED.</p>
                      </div>
                    ) : (
                      <ReadinessList title="Execution contract blockers" items={item.record.executionContract.blockers} tone="danger" />
                    )}
                  </Fragment>
                ))}
              </details>
            ) : null}
            {Object.entries(outgoingInvoiceSyncPreviews).length ? (
              <details className="settlement-advanced-diagnostics" open>
	                <summary>Logo sales invoice sync previews</summary>
                {Object.entries(outgoingInvoiceSyncPreviews).map(([recordId, item]) => (
                  <Fragment key={recordId}>
                    <MetadataGroup title={`Sync preview ${recordId}`}>
                      <MetadataRow label="writesPerformed" value={String(item.writesPerformed)} />
                      <MetadataRow label="Matched" value={item.search.matched ? 'Yes' : item.search.ambiguity ? 'Ambiguous' : 'No'} />
                      <MetadataRow label="Pages checked" value={formatNumber(item.search.pagesChecked)} />
                      <MetadataRow label="Provider count" value={formatNumber(item.search.totalProviderCount)} />
                      <MetadataRow label="Provider UUID" value={valueOrDash(item.mappedFields.providerUuid ?? item.record?.providerUuid)} />
                      <MetadataRow label="Provider invoice id" value={valueOrDash(item.mappedFields.providerInvoiceId)} />
	                      <MetadataRow label="GIB status" value={item.mappedFields.gibStatus ?? 'No payment evidence yet'} />
                      <MetadataRow label="GIB status code" value={valueOrDash(item.mappedFields.gibStatusCode)} />
                      <MetadataRow label="Document status" value={valueOrDash(item.mappedFields.documentStatus)} />
                      <MetadataRow label="Document status code" value={valueOrDash(item.mappedFields.documentStatusCode)} />
                      <MetadataRow label="Invoice date" value={formatDate(item.mappedFields.invoiceDate)} />
                      <MetadataRow label="Invoice total" value={item.mappedFields.invoiceTotalMinor === null ? '—' : formatMinor(item.mappedFields.invoiceTotalMinor, item.mappedFields.invoiceCurrency ?? 'TRY')} />
                      <MetadataRow label="Invoice currency" value={valueOrDash(item.mappedFields.invoiceCurrency)} />
                      <MetadataRow label="Invoice no" value={item.mappedFields.invoiceNumberAvailable ? valueOrDash(item.mappedFields.invoiceNoCandidate) : 'No payment evidence yet'} />
                      <MetadataRow label="Invoice number source" value={valueOrDash(item.mappedFields.invoiceNumberSource)} />
                      <MetadataRow label="Invoice number recovery possible" value={valueOrDash(item.mappedFields.invoiceNumberRecoveryPossible)} />
                      <MetadataRow label="Fields observed" value={item.providerFieldsObserved.length ? item.providerFieldsObserved.join(', ') : '—'} />
                    </MetadataGroup>
                    <ReadinessList title="Sync preview blockers" items={item.blockers} tone="danger" />
                    <ReadinessList title="Sync preview warnings" items={item.warnings} tone="warning" />
	                    {!item.mappedFields.invoiceNumberAvailable ? (
	                      <div className="settlement-alert op-tone-warning">
	                        <strong>Invoice number needs review.</strong>
	                        <p>Logo sales invoice list did not return invoiceNumber, invoiceNo, documentNumber, or number for this match.</p>
	                      </div>
	                    ) : null}
	                    {item.candidateInvoices.length ? (
	                      <MetadataGroup title="Candidate sales invoices">
	                        {item.candidateInvoices.map((candidate, index) => (
	                          <MetadataRow
	                            key={`${candidate.id ?? candidate.uuid ?? candidate.uuId ?? candidate.salesInvoiceId ?? candidate.invoiceId ?? index}`}
	                            label={`Candidate ${index + 1}`}
	                            value={[
	                              `id ${valueOrDash(candidate.id)}`,
	                              `uuid ${valueOrDash(candidate.uuid ?? candidate.uuId)}`,
	                              `salesInvoiceId ${valueOrDash(candidate.salesInvoiceId)}`,
	                              `invoiceId ${valueOrDash(candidate.invoiceId)}`,
	                              `date ${formatDate(candidate.date ?? candidate.issueDate)}`,
	                              `amount ${candidate.amount === null && candidate.total === null ? '—' : formatCurrency(String(candidate.amount ?? candidate.total), candidate.currency ?? 'TRY')}`,
	                              `status ${valueOrDash(candidate.status)}`,
	                              `id match ${candidate.matchSignals.providerInvoiceIdEqualsId ? 'yes' : 'no'}`,
	                              `sales id match ${candidate.matchSignals.salesInvoiceIdEqualsProviderInvoiceId ? 'yes' : 'no'}`,
	                              `invoice id match ${candidate.matchSignals.invoiceIdEqualsProviderInvoiceId ? 'yes' : 'no'}`,
	                              `uuid match ${candidate.matchSignals.providerUuidEqualsUuid || candidate.matchSignals.providerUuidEqualsUuId ? 'yes' : 'no'}`,
	                              candidate.invoiceNumber ? `invoiceNumber ${candidate.invoiceNumber}` : null,
	                              candidate.invoiceNo ? `invoiceNo ${candidate.invoiceNo}` : null,
	                              candidate.documentNumber ? `documentNumber ${candidate.documentNumber}` : null,
	                              candidate.number ? `number ${candidate.number}` : null,
	                            ].filter(Boolean).join(' · ')}
	                          />
                        ))}
                      </MetadataGroup>
                    ) : null}
                  </Fragment>
                ))}
              </details>
            ) : null}
          </article>
        ) : null}

        {activeTab === 'history' ? (
          <article className="settlement-tab-panel" role="tabpanel">
            <h3>History</h3>
            <p className="settlement-compact-empty">Settlement review history is shown in the queue above.</p>
          </article>
        ) : null}
      </section>

      <details className="settlement-details-drawer">
        <summary>Advanced Details</summary>
        <section className="settlement-db-banner">
          <div>
            <span className="eyebrow">Database source</span>
            <strong>{valueOrDash(getDatabaseSourceLabel(health))}</strong>
            <small>
              Host {valueOrDash(health?.financeAuditMetadata?.databaseHost ?? health?.databaseSource?.databaseHost)}
              {' · '}
              DB {valueOrDash(health?.financeAuditMetadata?.databaseName ?? health?.databaseSource?.databaseName)}
              {' · '}
              Schema {health?.financeAuditMetadata?.schemaReady === false ? 'not ready' : 'ready/unknown'}
            </small>
          </div>
          {health?.databaseSource?.duplicateDatabaseUrlDefinitionsDetected ? (
            <StatusBadge tone="warning">Multiple DATABASE_URL definitions detected</StatusBadge>
          ) : (
            <StatusBadge tone="success">Secret-safe diagnostics</StatusBadge>
          )}
        </section>
        <div className="op-toolbar settlement-toolbar" aria-label="Advanced settlement approval controls">
          <label>
            <span>Approval id</span>
            <input value={approvalId} onChange={(event) => setApprovalId(event.target.value)} placeholder="SettlementApproval id" />
          </label>
          <button type="button" className="button button-secondary" onClick={handleFetchApproval} disabled={busyAction !== null || !approvalId.trim()}>
            Fetch approval detail (read-only)
          </button>
          <button type="button" className="button button-danger" onClick={handleCancel} disabled={busyAction !== null || !selectedApprovalId}>
            Cancel DRAFT/APPROVED (writes local DB)
          </button>
        </div>
        {approval ? (
          <MetadataGroup title="Approval detail">
            <MetadataRow label="Approval id" value={approval.id} />
            <MetadataRow label="Created at" value={formatDate(approval.createdAt)} />
            <MetadataRow label="Approved at" value={formatDate(approval.approvedAt)} />
            <MetadataRow label="Approved by" value={valueOrDash(approval.approvedBy)} />
            <MetadataRow label="Cancelled at" value={formatDate(approval.cancelledAt)} />
            <MetadataRow label="Cancelled by" value={valueOrDash(approval.cancelledBy)} />
            <MetadataRow label="Notes" value={valueOrDash(approval.notes)} />
          </MetadataGroup>
        ) : null}
        {preview ? (
          <>
            <CandidateSelectionSummary preview={preview} />
            <MetadataGroup title="Snapshot identifiers">
              <MetadataRow label="Financial profile snapshot groups" value={formatStringList(preview.summary.detectedFinancialProfileSnapshotIds)} />
              <MetadataRow label="Selected orders / allocations" value={selectedOrdersOrAllocations} />
              <MetadataRow label="Active candidate filter" value={activeFilterSummary} />
              <MetadataRow label="Excluded active approval rows" value={formatNumber(preview.summary.excludedActiveApprovalRowCount)} />
            </MetadataGroup>
            <section className="op-panel-section">
              <h3>Sample eligible lines</h3>
              <LineSamples lines={preview.lines} currency={preview.summary.currency} />
            </section>
          </>
        ) : null}
      </details>
        </>
      ) : null}
    </section>
  );
}
