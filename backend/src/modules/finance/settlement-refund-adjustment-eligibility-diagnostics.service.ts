import { coordinateFinancialVendor } from './financial-vendor-coordination.service.js';
import { Prisma, SettlementRefundAdjustmentStatus, VendorBalanceEventType } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { isLedgerVoided } from './active-ledger-policy.service.js';
import { calculateRefundOffsetAmounts } from './refund-offset.service.js';
import { createSettlementRefundAdjustmentForRefundLedger } from './settlement-refund-adjustment.service.js';

const ACTIVE_COMMISSION_INVOICE_STATUSES = new Set(['PENDING', 'CREATED', 'FAILED', 'UNKNOWN']);

export type RefundAdjustmentRecommendedAction =
  | 'CREATE_PENDING_ADJUSTMENT'
  | 'ALREADY_HAS_ADJUSTMENT'
  | 'VENDOR_DEBT_REQUIRED'
  | 'NOT_AFTER_APPROVED_OR_INVOICED_SETTLEMENT'
  | 'MISSING_RELATED_SALE_LEDGER'
  | 'NO_ACTIVE_SALE_LEDGER'
  | 'MULTIPLE_ACTIVE_SALE_LEDGERS'
  | 'ECONOMIC_OWNER_MISMATCH'
  | 'MISSING_APPROVED_SETTLEMENT_LINE'
  | 'MISSING_VENDOR_ALLOCATION'
  | 'ZERO_OR_INVALID_AMOUNT'
  | 'UNKNOWN';

export type RefundAdjustmentEligibilityEvidence = {
  relatedSaleFinanceLedgerEntryId: string | null;
  activeSaleLedgerSelectionStatus:
    | 'resolved'
    | 'no_active_sale_ledger'
    | 'multiple_active_sale_ledgers'
    | 'economic_owner_mismatch';
  voidedSaleLedgerIds: string[];
  voidedSaleLedgerIgnored: boolean;
  salePayoutStatus: string | null;
  saleSettlementStatus: string | null;
  settlementApprovalLineId: string | null;
  settlementApprovalId: string | null;
  settlementApprovalStatus: string | null;
  settlementCommissionInvoiceId: string | null;
  settlementCommissionInvoiceStatus: string | null;
  vendorDebtEventId: string | null;
};

export type RefundAdjustmentEligibilityRecord = {
  refundFinanceLedgerEntryId: string;
  refundRecordId: string | null;
  vendorId: string;
  orderId: string | null;
  originalOrderId: string | null;
  amountMinor: number;
  currencyCode: string;
  createdAt: string;
  existingAdjustmentId: string | null;
  recommendedAction: RefundAdjustmentRecommendedAction;
  blockerReason: string | null;
  evidence: RefundAdjustmentEligibilityEvidence;
};

export type RefundAdjustmentEligibilityPreview = {
  ok: true;
  writesPerformed: false;
  summary: {
    totalRefundLedgers: number;
    createPendingAdjustment: number;
    alreadyHasAdjustment: number;
    vendorDebtRequired: number;
    missingApprovedSettlementLine: number;
    missingRelatedSaleLedger: number;
    noActiveSaleLedger: number;
    multipleActiveSaleLedgers: number;
    economicOwnerMismatch: number;
    voidedSaleLedgerIgnored: number;
    notAfterApprovedOrInvoicedSettlement: number;
    unknown: number;
  };
  records: RefundAdjustmentEligibilityRecord[];
  diagnosticCoverage?: { mode: 'SAMPLED'; complete: false; limit: number; returnedRecords: number; recommendedActionFilterAfterRetrieval: true };
};

type RefundAdjustmentEligibilityDbClient = Pick<Prisma.TransactionClient, 'financeLedgerEntry'>;
type RefundAdjustmentBackfillTransaction = Pick<
  Prisma.TransactionClient,
  'financeLedgerEntry' | 'refundEvidenceSnapshot' | 'settlementRefundAdjustment' | '$queryRaw' | '$executeRaw'
>;
type RefundAdjustmentBackfillDbClient = RefundAdjustmentBackfillTransaction & {
  $transaction<T>(callback: (tx: RefundAdjustmentBackfillTransaction) => Promise<T>): Promise<T>;
};
type RefundAdjustmentApplicationPreviewDbClient = Pick<Prisma.TransactionClient, 'settlementRefundAdjustment'>;

export type RefundAdjustmentBackfillResult = {
  ok: true;
  writesPerformed: boolean;
  summary: {
    eligible: number;
    created: number;
    alreadyExisting: number;
    skipped: number;
    failed: number;
  };
  createdRecords: Array<{
    id: string;
    refundFinanceLedgerEntryId: string;
    refundRecordId: string;
    vendorId: string;
    status: string;
  }>;
  skippedRecords: Array<{
    refundFinanceLedgerEntryId: string;
    refundRecordId: string | null;
    recommendedAction: RefundAdjustmentRecommendedAction;
    reason: string;
  }>;
};

export type PendingRefundAdjustmentApplicationPreviewRecord = {
  adjustmentId: string;
  originalOrderId: string;
  refundRecordId: string;
  refundFinanceLedgerEntryId: string;
  originalSettlementApprovalId: string | null;
  originalSettlementCommissionInvoiceId: string | null;
  orderLabel: string;
  refundLabel: string;
  originalCommissionInvoiceLabel: string | null;
  amountMinor: number;
  originalAmountMinor: number;
  appliedAmountMinor: number;
  remainingAmountMinor: number;
  status: 'pending' | 'partially_applied';
  currencyCode: string;
  reason: string;
  previewImpactMinor: number;
};

export type PendingRefundAdjustmentApplicationPreview = {
  ok: true;
  writesPerformed: false;
  vendorId: string;
  pendingAdjustmentCount: number;
  pendingAdjustmentTotalMinor: number;
  currentCandidateNetPayableMinor: number | null;
  netAfterPendingRefundAdjustmentsMinor: number | null;
  currencyCode: string | null;
  records: PendingRefundAdjustmentApplicationPreviewRecord[];
  diagnosticExclusions: {
    eligiblePending: number;
    partiallyApplied: number;
    currencyMismatch: number;
    zeroOrInvalidAmount: number;
    alreadyApplied: number;
    blocked: number;
    cancelled: number;
  };
  notes: string[];
  diagnosticCoverage?: { mode: 'SAMPLED'; complete: false; limit: number; recordsExamined: number };
};

type RefundLedgerRow = Prisma.PromiseReturnType<typeof findRefundLedgerRows>[number];

function normalize(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function toNumber(value: unknown) {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function toMinorUnits(value: unknown) {
  return Math.round(toNumber(value) * 100);
}

function normalizeOrderNumber(value: string) {
  return value.trim().replace(/^#/, '');
}

function chooseRefundRecord(row: RefundLedgerRow) {
  const snapshot = row.refundEvidenceSnapshot;
  if (!snapshot) return { record: null, blockerReason: 'Refund ledger has no accepted evidence snapshot; adjustment backfill requires review.' };
  if (snapshot.vendorAllocationId !== row.vendorAllocation?.id) {
    return { record: null, blockerReason: 'Accepted refund evidence allocation does not match the refund ledger allocation.' };
  }
  if (snapshot.historicalEconomicVendorId !== row.vendorId) {
    return { record: null, blockerReason: 'Accepted refund evidence vendor does not match the refund ledger vendor.' };
  }
  const record = row.vendorAllocation.refundRecords.find((refund) => refund.id === snapshot.refundRecordId);
  if (!record || record.sourceShopifyRefundId !== snapshot.sourceShopifyRefundId) {
    return { record: null, blockerReason: 'Accepted refund evidence does not match a refund record and source on the ledger allocation.' };
  }
  return { record, blockerReason: null };
}

type SaleLedgerSelection = {
  status:
    | 'resolved'
    | 'no_active_sale_ledger'
    | 'multiple_active_sale_ledgers'
    | 'economic_owner_mismatch';
  saleLedger: NonNullable<RefundLedgerRow['vendorAllocation']>['financeEntries'][number] | null;
  voidedSaleLedgerIds: string[];
};

function chooseActiveSaleLedger(row: RefundLedgerRow): SaleLedgerSelection {
  const saleLedgers = row.vendorAllocation?.financeEntries
    .filter((entry) => normalize(entry.entryType) === 'SALE') ?? [];
  const voidedSaleLedgerIds = saleLedgers
    .filter((entry) => isLedgerVoided(entry))
    .map((entry) => entry.id);
  const activeSaleLedgers = saleLedgers.filter((entry) => !isLedgerVoided(entry));

  if (activeSaleLedgers.length === 0) {
    return {
      status: 'no_active_sale_ledger',
      saleLedger: null,
      voidedSaleLedgerIds,
    };
  }

  if (activeSaleLedgers.length > 1) {
    return {
      status: 'multiple_active_sale_ledgers',
      saleLedger: null,
      voidedSaleLedgerIds,
    };
  }

  const saleLedger = activeSaleLedgers[0];
  if (saleLedger.vendorId !== row.vendorId) {
    return {
      status: 'economic_owner_mismatch',
      saleLedger: null,
      voidedSaleLedgerIds,
    };
  }

  return {
    status: 'resolved',
    saleLedger,
    voidedSaleLedgerIds,
  };
}

function chooseApprovedSettlementLine(saleLedger: SaleLedgerSelection['saleLedger']) {
  return (saleLedger?.settlementApprovalLines ?? [])
    .filter((line) => normalize(line.settlementApproval.status) === 'APPROVED')
    .sort((left, right) => {
      const leftTime = left.settlementApproval.approvedAt?.getTime() ?? 0;
      const rightTime = right.settlementApproval.approvedAt?.getTime() ?? 0;
      return rightTime - leftTime;
    })[0] ?? null;
}

function chooseActiveCommissionInvoice(line: ReturnType<typeof chooseApprovedSettlementLine>) {
  return (line?.settlementApproval.commissionInvoices ?? [])
    .filter((invoice) => ACTIVE_COMMISSION_INVOICE_STATUSES.has(normalize(invoice.status)))
    .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())[0] ?? null;
}

function chooseVendorDebtEvent(row: RefundLedgerRow) {
  return row.vendorBalanceEvents
    .filter((event) => event.type === VendorBalanceEventType.VENDOR_DEBT_CREATED)
    .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())[0] ?? null;
}

function buildEvidence(input: {
  saleLedgerSelection: SaleLedgerSelection;
  approvedLine: ReturnType<typeof chooseApprovedSettlementLine>;
  commissionInvoice: ReturnType<typeof chooseActiveCommissionInvoice>;
  vendorDebtEvent: ReturnType<typeof chooseVendorDebtEvent>;
}): RefundAdjustmentEligibilityEvidence {
  const saleLedger = input.saleLedgerSelection.saleLedger;
  return {
    relatedSaleFinanceLedgerEntryId: saleLedger?.id ?? null,
    activeSaleLedgerSelectionStatus: input.saleLedgerSelection.status,
    voidedSaleLedgerIds: input.saleLedgerSelection.voidedSaleLedgerIds,
    voidedSaleLedgerIgnored: input.saleLedgerSelection.voidedSaleLedgerIds.length > 0,
    salePayoutStatus: saleLedger?.payoutStatus ?? null,
    saleSettlementStatus: saleLedger?.settlementStatus ?? null,
    settlementApprovalLineId: input.approvedLine?.id ?? null,
    settlementApprovalId: input.approvedLine?.settlementApproval.id ?? null,
    settlementApprovalStatus: input.approvedLine?.settlementApproval.status ?? null,
    settlementCommissionInvoiceId: input.commissionInvoice?.id ?? null,
    settlementCommissionInvoiceStatus: input.commissionInvoice?.status ?? null,
    vendorDebtEventId: input.vendorDebtEvent?.id ?? null,
  };
}

export function classifyRefundAdjustmentEligibility(row: RefundLedgerRow): RefundAdjustmentEligibilityRecord {
  const existingAdjustment = row.refundAdjustments[0] ?? null;
  const refundIdentity = chooseRefundRecord(row);
  const refundRecord = refundIdentity.record;
  const saleLedgerSelection = chooseActiveSaleLedger(row);
  const saleLedger = saleLedgerSelection.saleLedger;
  const activeSaleLedger = saleLedgerSelection.status === 'resolved' ? saleLedger : null;
  const approvedLine = chooseApprovedSettlementLine(saleLedger);
  const commissionInvoice = chooseActiveCommissionInvoice(approvedLine);
  const vendorDebtEvent = chooseVendorDebtEvent(row);
  const evidence = buildEvidence({
    saleLedgerSelection,
    approvedLine,
    commissionInvoice,
    vendorDebtEvent,
  });
  const currencyCode = row.vendorAllocation?.order?.currency ?? 'TRY';
  const orderId = row.vendorAllocation?.order?.id ?? null;
  const amountMinor = toMinorUnits(row.amount);

  let recommendedAction: RefundAdjustmentRecommendedAction = 'UNKNOWN';
  let blockerReason: string | null = null;

  if (existingAdjustment) {
    recommendedAction = 'ALREADY_HAS_ADJUSTMENT';
  } else if (row.directRefundApplications?.length || row.settlementApprovalLines?.length) {
    recommendedAction = 'NOT_AFTER_APPROVED_OR_INVOICED_SETTLEMENT';
    blockerReason = 'The original refund already has Settlement ownership.';
  } else if (!row.vendorAllocation) {
    recommendedAction = 'MISSING_VENDOR_ALLOCATION';
    blockerReason = 'Refund ledger is not linked to a vendor allocation.';
  } else if (saleLedgerSelection.status === 'no_active_sale_ledger') {
    recommendedAction = 'NO_ACTIVE_SALE_LEDGER';
    blockerReason = saleLedgerSelection.voidedSaleLedgerIds.length > 0
      ? 'Refund ledger allocation has no active sale ledger row; voided sale ledger rows were ignored.'
      : 'Refund ledger allocation has no active sale ledger row.';
  } else if (saleLedgerSelection.status === 'multiple_active_sale_ledgers') {
    recommendedAction = 'MULTIPLE_ACTIVE_SALE_LEDGERS';
    blockerReason = 'Refund ledger allocation has multiple active sale ledger rows.';
  } else if (saleLedgerSelection.status === 'economic_owner_mismatch') {
    recommendedAction = 'ECONOMIC_OWNER_MISMATCH';
    blockerReason = 'Refund ledger vendor does not match the active sale ledger economic owner.';
  } else if (!activeSaleLedger) {
    recommendedAction = 'UNKNOWN';
    blockerReason = 'Active sale ledger selection could not be resolved.';
  } else if (normalize(activeSaleLedger.payoutStatus) === 'PAID' || normalize(activeSaleLedger.settlementStatus) === 'SETTLED') {
    recommendedAction = 'VENDOR_DEBT_REQUIRED';
    blockerReason = 'Related sale ledger is already paid or settled; vendor debt path applies.';
  } else if (!approvedLine) {
    recommendedAction = 'MISSING_APPROVED_SETTLEMENT_LINE';
    blockerReason = 'Related sale ledger has no approved settlement approval line.';
  } else {
    const offset = calculateRefundOffsetAmounts({
      refundAmount: row.amount,
      commissionPercentSnapshot: row.commissionPercentSnapshot ?? activeSaleLedger.commissionPercentSnapshot,
      commissionVatPercentSnapshot: row.commissionVatPercentSnapshot ?? activeSaleLedger.commissionVatPercentSnapshot,
    });
    if (!refundRecord) {
      recommendedAction = 'UNKNOWN';
      blockerReason = refundIdentity.blockerReason;
    } else if (offset.vendorPayableReversalMinor <= 0 || amountMinor <= 0 || !orderId) {
      recommendedAction = 'ZERO_OR_INVALID_AMOUNT';
      blockerReason = !orderId
        ? 'Original order id is unavailable.'
        : 'Refund payable reversal amount is zero or invalid.';
    } else {
      recommendedAction = 'CREATE_PENDING_ADJUSTMENT';
    }
  }

  return {
    refundFinanceLedgerEntryId: row.id,
    refundRecordId: refundRecord?.id ?? null,
    vendorId: row.vendorId,
    orderId,
    originalOrderId: orderId,
    amountMinor,
    currencyCode,
    createdAt: row.createdAt.toISOString(),
    existingAdjustmentId: existingAdjustment?.id ?? null,
    recommendedAction,
    blockerReason,
    evidence,
  };
}

function summarize(records: RefundAdjustmentEligibilityRecord[]): RefundAdjustmentEligibilityPreview['summary'] {
  return records.reduce<RefundAdjustmentEligibilityPreview['summary']>((summary, record) => {
    summary.totalRefundLedgers += 1;
    if (record.recommendedAction === 'CREATE_PENDING_ADJUSTMENT') {
      summary.createPendingAdjustment += 1;
    } else if (record.recommendedAction === 'ALREADY_HAS_ADJUSTMENT') {
      summary.alreadyHasAdjustment += 1;
    } else if (record.recommendedAction === 'VENDOR_DEBT_REQUIRED') {
      summary.vendorDebtRequired += 1;
    } else if (record.recommendedAction === 'MISSING_APPROVED_SETTLEMENT_LINE') {
      summary.missingApprovedSettlementLine += 1;
    } else if (record.recommendedAction === 'MISSING_RELATED_SALE_LEDGER') {
      summary.missingRelatedSaleLedger += 1;
    } else if (record.recommendedAction === 'NO_ACTIVE_SALE_LEDGER') {
      summary.noActiveSaleLedger += 1;
    } else if (record.recommendedAction === 'MULTIPLE_ACTIVE_SALE_LEDGERS') {
      summary.multipleActiveSaleLedgers += 1;
    } else if (record.recommendedAction === 'ECONOMIC_OWNER_MISMATCH') {
      summary.economicOwnerMismatch += 1;
    } else if (record.recommendedAction === 'NOT_AFTER_APPROVED_OR_INVOICED_SETTLEMENT') {
      summary.notAfterApprovedOrInvoicedSettlement += 1;
    } else if (record.recommendedAction === 'UNKNOWN' || record.recommendedAction === 'MISSING_VENDOR_ALLOCATION' || record.recommendedAction === 'ZERO_OR_INVALID_AMOUNT') {
      summary.unknown += 1;
    }
    return summary;
  }, {
    totalRefundLedgers: 0,
    createPendingAdjustment: 0,
    alreadyHasAdjustment: 0,
    vendorDebtRequired: 0,
      missingApprovedSettlementLine: 0,
      missingRelatedSaleLedger: 0,
      noActiveSaleLedger: 0,
      multipleActiveSaleLedgers: 0,
      economicOwnerMismatch: 0,
      voidedSaleLedgerIgnored: records.filter((record) => record.evidence.voidedSaleLedgerIgnored).length,
      notAfterApprovedOrInvoicedSettlement: 0,
      unknown: 0,
    });
}

async function findRefundLedgerRows(
  db: RefundAdjustmentEligibilityDbClient,
  input: {
    vendorId?: string | null;
    orderNumber?: string | null;
    limit?: number;
  },
  discovery?: { complete: true; refundFinanceLedgerEntryId?: string },
) {
  const orderNumber = input.orderNumber?.trim();
  const normalizedOrderNumber = orderNumber ? normalizeOrderNumber(orderNumber) : null;

  return db.financeLedgerEntry.findMany({
    where: {
      entryType: 'refund',
      ...(discovery?.refundFinanceLedgerEntryId ? { id: discovery.refundFinanceLedgerEntryId } : {}),
      ...(input.vendorId ? { vendorId: input.vendorId } : {}),
      ...(normalizedOrderNumber
        ? {
            vendorAllocation: {
              is: {
                OR: [
                  { sourceShopifyOrderNumber: orderNumber },
                  { sourceShopifyOrderNumber: `#${normalizedOrderNumber}` },
                  { sourceShopifyOrderId: orderNumber },
                  { sourceShopifyOrderId: normalizedOrderNumber },
                ],
              },
            },
          }
        : {}),
    },
    select: {
      id: true,
      vendorId: true,
      amount: true,
      createdAt: true,
      commissionPercentSnapshot: true,
      commissionVatPercentSnapshot: true,
      directRefundApplications: { where: { status: { in: ['PROVISIONAL','FINALIZED'] } }, select: { id: true } },
      settlementApprovalLines: { where: { settlementApproval: { status: { in: ['DRAFT','APPROVED'] } } }, select: { id: true } },
      refundAdjustments: {
        select: {
          id: true,
          status: true,
        },
        take: 1,
      },
      refundEvidenceSnapshot: {
        select: {
          refundRecordId: true,
          vendorAllocationId: true,
          historicalEconomicVendorId: true,
          sourceShopifyRefundId: true,
        },
      },
      vendorBalanceEvents: {
        where: {
          type: VendorBalanceEventType.VENDOR_DEBT_CREATED,
        },
        select: {
          id: true,
          type: true,
          createdAt: true,
        },
      },
      vendorAllocation: {
        select: {
          id: true,
          sourceShopifyOrderId: true,
          sourceShopifyOrderNumber: true,
          order: {
            select: {
              id: true,
              currency: true,
            },
          },
          refundRecords: {
            select: {
              id: true,
              sourceShopifyRefundId: true,
            },
            orderBy: {
              createdAt: 'asc',
            },
          },
          financeEntries: {
            where: {
              entryType: 'sale',
            },
            select: {
              id: true,
              vendorId: true,
              entryType: true,
              voidedAt: true,
              payoutStatus: true,
              settlementStatus: true,
              commissionPercentSnapshot: true,
              commissionVatPercentSnapshot: true,
              settlementApprovalLines: {
                select: {
                  id: true,
                  settlementApproval: {
                    select: {
                      id: true,
                      status: true,
                      approvedAt: true,
                      commissionInvoices: {
                        select: {
                          id: true,
                          status: true,
                          createdAt: true,
                        },
                        orderBy: {
                          createdAt: 'desc',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
    ...(discovery?.complete ? {} : { take: input.limit ?? 100 }),
  });
}

export async function previewRefundAdjustmentEligibility(input: {
  vendorId?: string | null;
  orderNumber?: string | null;
  recommendedAction?: RefundAdjustmentRecommendedAction | null;
  limit?: number;
  db?: RefundAdjustmentEligibilityDbClient;
} = {}): Promise<RefundAdjustmentEligibilityPreview> {
  const rows = await findRefundLedgerRows(input.db ?? prisma, input);
  const classified = rows
    .map(classifyRefundAdjustmentEligibility)
    .filter((record) => !input.recommendedAction || record.recommendedAction === input.recommendedAction);

  return {
    ok: true,
    writesPerformed: false,
    summary: summarize(classified),
    records: classified,
    diagnosticCoverage: { mode: 'SAMPLED', complete: false, limit: input.limit ?? 100,
      returnedRecords: classified.length, recommendedActionFilterAfterRetrieval: true },
  };
}

export async function backfillPendingRefundAdjustments(input: {
  vendorId?: string | null;
  orderNumber?: string | null;
  limit?: number;
  createdBy?: string | null;
  db?: RefundAdjustmentBackfillDbClient;
} = {}): Promise<RefundAdjustmentBackfillResult> {
  const db = (input.db ?? prisma) as RefundAdjustmentBackfillDbClient;
  const preview = await previewRefundAdjustmentEligibility({
    vendorId: input.vendorId,
    orderNumber: input.orderNumber,
    limit: input.limit,
    db,
  });
  const eligibleRecords = preview.records.filter((record) =>
    record.recommendedAction === 'CREATE_PENDING_ADJUSTMENT'
  );
  const alreadyExistingRecords = preview.records.filter((record) =>
    record.recommendedAction === 'ALREADY_HAS_ADJUSTMENT'
  );
  const skippedRecords: RefundAdjustmentBackfillResult['skippedRecords'] = preview.records
    .filter((record) => record.recommendedAction !== 'CREATE_PENDING_ADJUSTMENT')
    .map((record) => ({
      refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId,
      refundRecordId: record.refundRecordId,
      recommendedAction: record.recommendedAction,
      reason: record.blockerReason
        ?? (record.recommendedAction === 'ALREADY_HAS_ADJUSTMENT'
          ? 'Settlement refund adjustment already exists.'
          : 'Refund ledger is not eligible for backfill.'),
    }));
  const createdRecords: RefundAdjustmentBackfillResult['createdRecords'] = [];
  let failed = 0;

  for (const record of eligibleRecords) {
    if (!record.refundRecordId) {
      failed += 1;
      skippedRecords.push({
        refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId,
        refundRecordId: record.refundRecordId,
        recommendedAction: record.recommendedAction,
        reason: 'Refund record id is unavailable.',
      });
      continue;
    }

    try {
      const result = await db.$transaction(async (tx: RefundAdjustmentBackfillTransaction) => {
        await coordinateFinancialVendor(tx, record.vendorId);
        const ledger = await tx.financeLedgerEntry.findUnique({
          where: { id: record.refundFinanceLedgerEntryId }, select: { vendorId: true },
        });
        if (!ledger || ledger.vendorId !== record.vendorId) throw new Error('Refund backfill economic owner changed.');
        const snapshot = await tx.refundEvidenceSnapshot.findUnique({
          where: { refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId },
          select: { refundRecordId: true },
        });
        if (!snapshot || snapshot.refundRecordId !== record.refundRecordId) {
          return { adjustment: null, authorityMissing: true };
        }
        const adjustment = await createSettlementRefundAdjustmentForRefundLedger(tx, {
          refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId,
          refundRecordId: record.refundRecordId as string,
          createdBy: input.createdBy ?? 'system:refund_adjustment_backfill',
        });
        return { adjustment, authorityMissing: false };
      });

      if (result.adjustment) {
        const adjustment = result.adjustment;
        createdRecords.push({
          id: adjustment.id,
          refundFinanceLedgerEntryId: adjustment.refundFinanceLedgerEntryId,
          refundRecordId: adjustment.refundRecordId,
          vendorId: adjustment.vendorId,
          status: adjustment.status,
        });
      } else {
        failed += 1;
        skippedRecords.push({
          refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId,
          refundRecordId: record.refundRecordId,
          recommendedAction: record.recommendedAction,
          reason: result.authorityMissing
            ? 'Refund ledger has no accepted evidence snapshot for its refund record; adjustment backfill requires review.'
            : 'Eligibility changed before adjustment could be created.',
        });
      }
    } catch (error) {
      failed += 1;
      skippedRecords.push({
        refundFinanceLedgerEntryId: record.refundFinanceLedgerEntryId,
        refundRecordId: record.refundRecordId,
        recommendedAction: record.recommendedAction,
        reason: error instanceof Error ? error.message : 'Adjustment creation failed.',
      });
    }
  }

  const created = createdRecords.length;

  return {
    ok: true,
    writesPerformed: created > 0,
    summary: {
      eligible: eligibleRecords.length,
      created,
      alreadyExisting: alreadyExistingRecords.length,
      skipped: skippedRecords.length,
      failed,
    },
    createdRecords,
    skippedRecords,
  };
}

export async function previewPendingRefundAdjustmentApplication(input: {
  vendorId: string;
  currencyCode?: string | null;
  currentCandidateNetPayableMinor?: number | null;
  /** Bounds only the diagnostic sample; financial authority is complete. */
  limit?: number;
  db?: RefundAdjustmentApplicationPreviewDbClient;
}): Promise<PendingRefundAdjustmentApplicationPreview> {
  const db = input.db ?? prisma;
  const currencyCode = input.currencyCode?.trim() || null;
  const rows = await db.settlementRefundAdjustment.findMany({
    where: {
      vendorId: input.vendorId,
      status: {
        in: [SettlementRefundAdjustmentStatus.PENDING, SettlementRefundAdjustmentStatus.PARTIALLY_APPLIED],
      },
      remainingAmountMinor: {
        gt: 0,
      },
      ...(currencyCode ? { currencyCode } : {}),
    },
    orderBy: {
      createdAt: 'asc',
    },
    // Financial selection and aggregates must include every matching source.
    select: {
      id: true,
      originalOrderId: true,
      refundRecordId: true,
      refundFinanceLedgerEntryId: true,
      originalSettlementApprovalId: true,
      originalSettlementCommissionInvoiceId: true,
      originalOrder: {
        select: { sourceShopifyOrderNumber: true },
      },
      refundRecord: {
        select: { sourceShopifyRefundId: true },
      },
      originalSettlementCommissionInvoice: {
        select: {
          invoiceNo: true,
          providerInvoiceId: true,
          providerUuid: true,
        },
      },
      amountMinor: true,
      originalAmountMinor: true,
      appliedAmountMinor: true,
      remainingAmountMinor: true,
      status: true,
      currencyCode: true,
      reason: true,
    },
  });
  const diagnosticRows = await db.settlementRefundAdjustment.findMany({
    where: {
      vendorId: input.vendorId,
    },
    take: input.limit ?? 100,
    select: {
      status: true,
      amountMinor: true,
      remainingAmountMinor: true,
      currencyCode: true,
    },
  });
  const records = rows.map((row) => ({
    adjustmentId: row.id,
    originalOrderId: row.originalOrderId,
    refundRecordId: row.refundRecordId,
    refundFinanceLedgerEntryId: row.refundFinanceLedgerEntryId,
    originalSettlementApprovalId: row.originalSettlementApprovalId,
    originalSettlementCommissionInvoiceId: row.originalSettlementCommissionInvoiceId,
    orderLabel: row.originalOrder?.sourceShopifyOrderNumber
      ? `Order #${row.originalOrder.sourceShopifyOrderNumber}`
      : `Order ${row.originalOrderId}`,
    refundLabel: row.refundRecord?.sourceShopifyRefundId
      ? `Refund #${row.refundRecord.sourceShopifyRefundId}`
      : `Refund ${row.refundRecordId}`,
    originalCommissionInvoiceLabel: row.originalSettlementCommissionInvoice?.invoiceNo
      ? `Invoice ${row.originalSettlementCommissionInvoice.invoiceNo}`
      : (row.originalSettlementCommissionInvoice?.providerInvoiceId
          ? `Invoice ${row.originalSettlementCommissionInvoice.providerInvoiceId}`
          : (row.originalSettlementCommissionInvoiceId ? `Invoice ${row.originalSettlementCommissionInvoiceId}` : null)),
    amountMinor: row.amountMinor,
    originalAmountMinor: row.originalAmountMinor ?? row.amountMinor,
    appliedAmountMinor: row.appliedAmountMinor ?? 0,
    remainingAmountMinor: row.remainingAmountMinor ?? row.amountMinor,
    status: (row.status ?? SettlementRefundAdjustmentStatus.PENDING).toLowerCase() as 'pending' | 'partially_applied',
    currencyCode: row.currencyCode,
    reason: row.reason,
    previewImpactMinor: row.remainingAmountMinor ?? row.amountMinor,
  }));
  const pendingAdjustmentTotalMinor = records.reduce((total, record) => total + record.previewImpactMinor, 0);
  const currentCandidateNetPayableMinor = Number.isFinite(input.currentCandidateNetPayableMinor)
    ? Number(input.currentCandidateNetPayableMinor)
    : null;
  const diagnosticExclusions = summarizeAdjustmentExclusions(diagnosticRows, currencyCode);

  return {
    ok: true,
    writesPerformed: false,
    vendorId: input.vendorId,
    pendingAdjustmentCount: records.length,
    pendingAdjustmentTotalMinor,
    currentCandidateNetPayableMinor,
    netAfterPendingRefundAdjustmentsMinor:
      currentCandidateNetPayableMinor === null ? null : currentCandidateNetPayableMinor - pendingAdjustmentTotalMinor,
    currencyCode: currencyCode ?? records[0]?.currencyCode ?? null,
    records,
    diagnosticExclusions,
    diagnosticCoverage: { mode: 'SAMPLED', complete: false, limit: input.limit ?? 100, recordsExamined: diagnosticRows.length },
    notes: [
      'Preview only — partial applications are created only when an admin creates a settlement draft.',
      'Existing settlement totals are unchanged by this read-only preview.',
      'Currency mismatches are excluded; Sporgym does not convert adjustment currencies.',
      'Already applied, blocked, cancelled, and zero-remaining adjustments are excluded from settlement draft application.',
    ],
  };
}


type AdjustmentDiagnosticRow = { status: string; amountMinor: number; remainingAmountMinor: number | null; currencyCode: string };
function summarizeAdjustmentExclusions(diagnosticRows: AdjustmentDiagnosticRow[], currencyCode: string | null) {
  return diagnosticRows.reduce<PendingRefundAdjustmentApplicationPreview['diagnosticExclusions']>(
    (summary, row) => {
      const remainingAmountMinor = row.remainingAmountMinor ?? row.amountMinor;
      const status = normalize(row.status);
      const isCandidateStatus = status === 'PENDING' || status === 'PARTIALLY_APPLIED';
      const hasCurrencyMismatch = Boolean(currencyCode && row.currencyCode !== currencyCode);
      if (isCandidateStatus && remainingAmountMinor > 0 && !hasCurrencyMismatch) {
        if (status === 'PARTIALLY_APPLIED') {
          summary.partiallyApplied += 1;
        } else {
          summary.eligiblePending += 1;
        }
      } else if (isCandidateStatus && hasCurrencyMismatch) {
        summary.currencyMismatch += 1;
      } else if (isCandidateStatus && remainingAmountMinor <= 0) {
        summary.zeroOrInvalidAmount += 1;
      } else if (status === 'APPLIED') {
        summary.alreadyApplied += 1;
      } else if (status === 'BLOCKED') {
        summary.blocked += 1;
      } else if (status === 'CANCELLED') {
        summary.cancelled += 1;
      }
      return summary;
    },
    {
      eligiblePending: 0,
      partiallyApplied: 0,
      currencyMismatch: 0,
      zeroOrInvalidAmount: 0,
      alreadyApplied: 0,
      blocked: 0,
      cancelled: 0,
    },
  );
}

export class RefundAdjustmentDiagnosticQueryError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}
const diagnosticActions = new Set<RefundAdjustmentRecommendedAction>([
  'CREATE_PENDING_ADJUSTMENT', 'ALREADY_HAS_ADJUSTMENT', 'VENDOR_DEBT_REQUIRED',
  'NOT_AFTER_APPROVED_OR_INVOICED_SETTLEMENT', 'MISSING_RELATED_SALE_LEDGER',
  'NO_ACTIVE_SALE_LEDGER', 'MULTIPLE_ACTIVE_SALE_LEDGERS', 'ECONOMIC_OWNER_MISMATCH',
  'MISSING_APPROVED_SETTLEMENT_LINE', 'MISSING_VENDOR_ALLOCATION', 'ZERO_OR_INVALID_AMOUNT', 'UNKNOWN',
]);

/** Opt-in Admin display contract only. Never called by backfill or a financial writer. */
export async function discoverRefundAdjustmentEligibility(actorId: string, query: Record<string, unknown>) {
  const invalid = (): never => { throw new RefundAdjustmentDiagnosticQueryError('Invalid diagnostic query or cursor context.'); };
  if (!actorId || query.pagination !== 'cursor' ||
    Object.keys(query).some(key => !['pagination', 'vendorId', 'orderNumber', 'recommendedAction', 'status', 'limit', 'cursor', 'refundFinanceLedgerEntryId'].includes(key)) ||
    Object.values(query).some(value => typeof value !== 'string')) return invalid();
  const text = (key: string) => {
    if (query[key] === undefined) return null;
    const value = (query[key] as string).trim();
    if (!value) return invalid();
    return value;
  };
  const vendorId = text('vendorId'), orderNumber = text('orderNumber');
  const action = text('recommendedAction')?.toUpperCase() ?? text('status')?.toUpperCase() ?? null;
  if (action && !diagnosticActions.has(action as RefundAdjustmentRecommendedAction)) return invalid();
  if (query.recommendedAction !== undefined && query.status !== undefined &&
    String(query.status).trim().toUpperCase() !== action) return invalid();
  const exactId = text('refundFinanceLedgerEntryId');
  if (exactId && (query.cursor !== undefined || action)) return invalid();
  const limit = query.limit === undefined ? 100 : typeof query.limit === 'string' && /^[1-9]\d*$/.test(query.limit) ? Number(query.limit) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > 250) return invalid();
  const binding = { actorId, vendorId, orderNumber, recommendedAction: action, refundFinanceLedgerEntryId: exactId, limit };
  let position: { createdAt: string; id: string } | null = null;
  const requestCursor = query.cursor === undefined ? null : query.cursor as string;
  if (requestCursor !== null) {
    try {
      if (!requestCursor || !/^[A-Za-z0-9_-]+$/.test(requestCursor)) return invalid();
      const raw = Buffer.from(requestCursor, 'base64url').toString('utf8');
      if (Buffer.from(raw).toString('base64url') !== requestCursor) return invalid();
      const token = JSON.parse(raw);
      if (Object.keys(token).sort().join(',') !== 'binding,kind,position,v' || token.v !== 1 || token.kind !== 'refund-eligibility' ||
        JSON.stringify(token.binding) !== JSON.stringify(binding) || !token.position ||
        Object.keys(token.position).sort().join(',') !== 'createdAt,id' || typeof token.position.id !== 'string' || !token.position.id ||
        typeof token.position.createdAt !== 'string' || !Number.isFinite(Date.parse(token.position.createdAt)) ||
        new Date(token.position.createdAt).toISOString() !== token.position.createdAt) return invalid();
      position = token.position;
    } catch { return invalid(); }
  }
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    // Complete classification and counts share this snapshot. No candidate-count ceiling.
    const rows = await findRefundLedgerRows(tx, { vendorId, orderNumber },
      { complete: true, ...(exactId ? { refundFinanceLedgerEntryId: exactId } : {}) });
    if (exactId && !rows.length) throw new RefundAdjustmentDiagnosticQueryError('Refund ledger diagnostic not found.', 404);
    const all = rows.map(classifyRefundAdjustmentEligibility).sort((a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.refundFinanceLedgerEntryId < b.refundFinanceLedgerEntryId ? 1 : a.refundFinanceLedgerEntryId > b.refundFinanceLedgerEntryId ? -1 : 0));
    const matching = all.filter(record => !action || record.recommendedAction === action);
    const remaining = position ? matching.filter(record => record.createdAt < position!.createdAt ||
      (record.createdAt === position!.createdAt && record.refundFinanceLedgerEntryId < position!.id)) : matching;
    const records = remaining.slice(0, limit), hasMore = remaining.length > records.length, last = records.at(-1);
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ v: 1, kind: 'refund-eligibility', binding,
      position: { createdAt: last.createdAt, id: last.refundFinanceLedgerEntryId } })).toString('base64url') : null;
    return { ok: true, writesPerformed: false, records, summary: summarize(records),
      page: { requestCursor, nextCursor, hasMore, limit, returnedRecords: records.length,
        totalRecords: all.length, matchingRecords: matching.length },
      evaluation: { complete: true, asOf: new Date().toISOString(), scope: { vendorId, orderNumber, recommendedAction: action, refundFinanceLedgerEntryId: exactId },
        populationSummary: summarize(all), matchingSummary: summarize(matching) } };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

/** Complete exclusion diagnostics are opt-in and never participate in financial selection. */
export async function previewCompleteRefundAdjustmentDiagnostics(input: { vendorId: string; currencyCode?: string | null; limit?: number }) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const preview = await previewPendingRefundAdjustmentApplication({ ...input, db: tx });
    const diagnosticRows = await tx.settlementRefundAdjustment.findMany({ where: { vendorId: input.vendorId },
      select: { status: true, amountMinor: true, remainingAmountMinor: true, currencyCode: true } });
    return { ...preview, completeDiagnosticExclusions: summarizeAdjustmentExclusions(diagnosticRows, input.currencyCode?.trim() || null),
      completeDiagnosticCoverage: { mode: 'COMPLETE' as const, complete: true, recordsExamined: diagnosticRows.length, asOf: new Date().toISOString() } };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export class ExactRefundAdjustmentBackfillError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

/** One owner-confirmed target; the caller authenticates the Admin. No legacy window or GET transaction. */
export async function backfillExactRefundAdjustment(input: {
  vendorId: string;
  refundFinanceLedgerEntryId: string;
  createdBy: string;
  db?: RefundAdjustmentBackfillDbClient;
}): Promise<RefundAdjustmentBackfillResult & {
  exactTarget: { vendorId: string; refundFinanceLedgerEntryId: string; inspected: 1; writerAttempted: boolean };
}> {
  if (![input.vendorId, input.refundFinanceLedgerEntryId, input.createdBy].every(value => typeof value === 'string' && value.trim())) {
    throw new ExactRefundAdjustmentBackfillError('Vendor, refund ledger and authenticated Admin identity are required.');
  }
  const vendorId = input.vendorId.trim(), refundFinanceLedgerEntryId = input.refundFinanceLedgerEntryId.trim();
  const db = (input.db ?? prisma) as RefundAdjustmentBackfillDbClient;
  return db.$transaction(async tx => {
    await coordinateFinancialVendor(tx, vendorId);
    const rows = await findRefundLedgerRows(tx, { vendorId }, { complete: true, refundFinanceLedgerEntryId });
    const row = rows[0];
    if (!row || row.id !== refundFinanceLedgerEntryId || row.vendorId !== vendorId) {
      throw new ExactRefundAdjustmentBackfillError('Refund ledger not found in the requested Vendor scope.', 404);
    }
    const record = classifyRefundAdjustmentEligibility(row);
    const result: RefundAdjustmentBackfillResult & {
      exactTarget: { vendorId: string; refundFinanceLedgerEntryId: string; inspected: 1; writerAttempted: boolean };
    } = {
      ok: true, writesPerformed: false,
      summary: { eligible: 0, created: 0, alreadyExisting: 0, skipped: 0, failed: 0 },
      createdRecords: [], skippedRecords: [],
      exactTarget: { vendorId, refundFinanceLedgerEntryId, inspected: 1, writerAttempted: false },
    };
    if (record.recommendedAction !== 'CREATE_PENDING_ADJUSTMENT') {
      result.summary.alreadyExisting = record.recommendedAction === 'ALREADY_HAS_ADJUSTMENT' ? 1 : 0;
      result.summary.skipped = 1;
      result.skippedRecords.push({ refundFinanceLedgerEntryId, refundRecordId: record.refundRecordId,
        recommendedAction: record.recommendedAction,
        reason: record.blockerReason ?? (record.recommendedAction === 'ALREADY_HAS_ADJUSTMENT'
          ? 'Settlement refund adjustment already exists.' : 'Refund ledger is not eligible for backfill.') });
      return result;
    }
    // Exact classification and accepted snapshot linkage were re-read after Vendor coordination.
    if (!record.refundRecordId) throw new ExactRefundAdjustmentBackfillError('Refund evidence changed before backfill.', 409);
    result.summary.eligible = 1;
    result.exactTarget.writerAttempted = true;
    const adjustment = await createSettlementRefundAdjustmentForRefundLedger(tx, {
      refundFinanceLedgerEntryId, refundRecordId: record.refundRecordId, createdBy: input.createdBy.trim(),
    });
    if (!adjustment) {
      result.summary.failed = 1; result.summary.skipped = 1;
      result.skippedRecords.push({ refundFinanceLedgerEntryId, refundRecordId: record.refundRecordId,
        recommendedAction: record.recommendedAction, reason: 'Eligibility changed before adjustment could be created.' });
      return result;
    }
    if (adjustment.vendorId !== vendorId || adjustment.refundFinanceLedgerEntryId !== refundFinanceLedgerEntryId ||
        adjustment.refundRecordId !== record.refundRecordId) {
      throw new ExactRefundAdjustmentBackfillError('Refund adjustment identity changed before backfill.', 409);
    }
    result.writesPerformed = true; result.summary.created = 1;
    result.createdRecords.push({ id: adjustment.id, refundFinanceLedgerEntryId: adjustment.refundFinanceLedgerEntryId,
      refundRecordId: adjustment.refundRecordId, vendorId: adjustment.vendorId, status: adjustment.status });
    return result;
  });
}
