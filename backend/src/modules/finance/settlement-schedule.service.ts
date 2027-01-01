import { SettlementApprovalStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import {
  createDraftApproval,
  createAutonomousScheduledDraftApproval,
  createAdminScheduledDraftApproval,
  previewMonetaryDraft,
  previewApproval,
  type SettlementApprovalDto,
  type SettlementApprovalPreviewDto,
} from './settlement-approval.service.js';
import { assertScheduledDraftDayComplete, scheduledDraftAvailableAt } from './settlement-schedule-utc-boundary.js';

export type SettlementFrequencyTypeDto = 'WEEKLY' | 'BIWEEKLY';
export type SettlementWeekdayDto = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY';

export type SettlementScheduleProfileDto = {
  settlementDelayDays: number;
  settlementFrequencyType: SettlementFrequencyTypeDto;
  weeklySettlementDay: SettlementWeekdayDto;
  autoSettlementDraftEnabled: boolean;
  autoSettlementApproveEnabled: boolean;
  autoSettlementInvoiceEnabled: boolean;
};

export type SettlementScheduleStateDto =
  | 'READY'
  | 'DRAFT_EXISTS'
  | 'SETTLEMENT_EXISTS'
  | 'NOT_DUE'
  | 'AUTO_DRAFT_DISABLED'
  | 'NO_ELIGIBLE_ROWS'
  | 'BLOCKED'
  | 'CONFIG_MISSING';

export type SettlementScheduleDryRunVendorDto = {
  vendorId: string;
  vendorName: string | null;
  due: boolean;
  dueReason: string;
  schedule: SettlementScheduleProfileDto;
  state: SettlementScheduleStateDto;
  scheduledCycleKey: string;
  existingSettlementApprovalId: string | null;
  existingSettlementApprovalStatus: 'draft' | 'approved' | 'cancelled' | null;
  preview: SettlementApprovalPreviewDto | null;
  eligibleLineCount: number;
  excludedActiveApprovalRowCount: number;
  netPayableMinor: number;
  pendingRefundAdjustmentCount: number;
  pendingRefundAdjustmentTotalMinor: number;
  netAfterPendingRefundAdjustmentsMinor: number;
  canCreateDraft: boolean;
  blockedReason: string | null;
  warnings: string[];
};

export type SettlementScheduleDryRunResponseDto = {
  ok: true;
  writesPerformed: false;
  runDate: string;
  periodEnd: string;
  scheduledDraftCreationAllowed: boolean;
  scheduledDraftAvailableAt: string;
  summary: {
    vendorsChecked: number;
    dueVendors: number;
    autoDraftEligibleVendors: number;
    totalEligibleLineCount: number;
    totalNetPayableMinor: number;
  };
  vendors: SettlementScheduleDryRunVendorDto[];
  notes: string[];
};

export type SettlementScheduleCreateDraftsResponseDto = {
  ok: true;
  writesPerformed: boolean;
  runDate: string;
  periodEnd: string;
  summary: {
    vendorsChecked: number;
    dueVendors: number;
    created: number;
    skipped: number;
    failed: number;
  };
  createdDrafts: Array<{
    vendorId: string;
    settlementApprovalId: string;
    status: SettlementApprovalDto['status'];
    lineCount: number;
    netPayableMinor: number;
  }>;
  skipped: Array<{
    vendorId: string;
    reason: string;
  }>;
  failed: Array<{
    vendorId: string;
    reason: string;
  }>;
  dryRun: SettlementScheduleDryRunResponseDto;
};

type SettlementScheduleProfileRow = {
  vendorId: string;
  settlementDelayDays: number;
  settlementFrequencyType: string;
  weeklySettlementDay: string;
  autoSettlementDraftEnabled: boolean;
  autoSettlementApproveEnabled: boolean;
  autoSettlementInvoiceEnabled: boolean;
  vendor: {
    name: string | null;
  } | null;
};

type ExistingScheduledApproval = {
  id: string;
  status: SettlementApprovalStatus;
  replacementSettlementApproval: {
    id: string;
    status: SettlementApprovalStatus;
  } | null;
} | null;

type SettlementScheduleRequestInput = {
  runDate?: string | Date | null;
  vendorId?: string | null;
  limit?: number | null;
};

type SettlementScheduleCreateDraftsInput = SettlementScheduleRequestInput & {
  confirmAutoSettlementDrafts?: boolean;
  createdBy?: string | null;
};

const WEEKDAYS: SettlementWeekdayDto[] = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
const VENDOR_DEDUCTION_SCOPE_REASON = 'A pending Financial Correction deduction requires a vendor-wide settlement draft.';

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

export function toSettlementRunDate(value?: string | Date | null) {
  if (!value) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error('runDate must be a valid date.');
    }
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }

  const trimmed = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const monthIndex = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    const parsed = new Date(Date.UTC(year, monthIndex, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== monthIndex ||
      parsed.getUTCDate() !== day
    ) {
      throw new Error('runDate must be a valid date.');
    }
    return parsed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('runDate must be a valid date.');
  }
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

export function toSettlementRunDateKey(date: Date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function buildScheduledSettlementCycleKey(vendorId: string, runDate: Date) {
  return `scheduled-settlement:${vendorId}:${toSettlementRunDateKey(runDate)}`;
}

function endOfUtcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

function getSettlementWeekday(date: Date): SettlementWeekdayDto | null {
  return WEEKDAYS[date.getUTCDay() - 1] ?? null;
}

function getIsoWeekNumber(date: Date) {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil((((target.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

function normalizeProfile(row: SettlementScheduleProfileRow): SettlementScheduleProfileDto {
  return {
    settlementDelayDays: row.settlementDelayDays,
    settlementFrequencyType: row.settlementFrequencyType === 'BIWEEKLY' ? 'BIWEEKLY' : 'WEEKLY',
    weeklySettlementDay: WEEKDAYS.includes(row.weeklySettlementDay as SettlementWeekdayDto)
      ? row.weeklySettlementDay as SettlementWeekdayDto
      : 'WEDNESDAY',
    autoSettlementDraftEnabled: row.autoSettlementDraftEnabled,
    autoSettlementApproveEnabled: row.autoSettlementApproveEnabled,
    autoSettlementInvoiceEnabled: row.autoSettlementInvoiceEnabled,
  };
}

export function evaluateSettlementScheduleDue(profile: SettlementScheduleProfileDto, runDate: Date) {
  const runWeekday = getSettlementWeekday(runDate);
  if (!runWeekday || runWeekday !== profile.weeklySettlementDay) {
    return {
      due: false,
      reason: `Configured settlement weekday is ${profile.weeklySettlementDay}; run date is ${runWeekday ?? 'WEEKEND'}.`,
    };
  }

  if (profile.settlementFrequencyType === 'BIWEEKLY') {
    const isoWeek = getIsoWeekNumber(runDate);
    const due = isoWeek % 2 === 0;
    return {
      due,
      reason: due
        ? `Biweekly ${profile.weeklySettlementDay} run is due on ISO week ${isoWeek}.`
        : `Biweekly ${profile.weeklySettlementDay} run is skipped on ISO week ${isoWeek}.`,
    };
  }

  return {
    due: true,
    reason: `Weekly ${profile.weeklySettlementDay} run is due.`,
  };
}

function readLimit(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (!Number.isFinite(value) || value < 1 || value > 500) {
    throw new Error('limit must be between 1 and 500.');
  }
  return Math.round(value);
}

async function listScheduleProfiles(input: SettlementScheduleRequestInput): Promise<SettlementScheduleProfileRow[]> {
  return prisma.vendorFinancialProfile.findMany({
    where: {
      active: true,
      ...(input.vendorId ? { vendorId: input.vendorId } : {}),
    },
    orderBy: {
      vendorId: 'asc',
    },
    take: readLimit(input.limit),
    select: {
      vendorId: true,
      settlementDelayDays: true,
      settlementFrequencyType: true,
      weeklySettlementDay: true,
      autoSettlementDraftEnabled: true,
      autoSettlementApproveEnabled: true,
      autoSettlementInvoiceEnabled: true,
      vendor: {
        select: {
          name: true,
        },
      },
    },
  });
}

function buildAutomationWarnings(profile: SettlementScheduleProfileDto) {
  const warnings: string[] = [];
  if (profile.autoSettlementApproveEnabled) {
    warnings.push('autoSettlementApproveEnabled is configured, but Phase 4A does not auto approve settlements.');
  }
  if (profile.autoSettlementInvoiceEnabled) {
    warnings.push('autoSettlementInvoiceEnabled is configured, but Phase 4A does not auto create invoices.');
  }
  return warnings;
}

async function findExistingScheduledApproval(vendorId: string, scheduledCycleKey: string): Promise<ExistingScheduledApproval> {
  return prisma.settlementApproval.findFirst({
    where: {
      vendorId,
      scheduledCycleKey,
    },
    orderBy: {
      createdAt: 'desc',
    },
    select: {
      id: true,
      status: true,
      replacementSettlementApproval: {
        select: { id: true, status: true },
      },
    },
  });
}

function toApprovalStatusDto(status: SettlementApprovalStatus): 'draft' | 'approved' | 'cancelled' {
  return status.toLowerCase() as 'draft' | 'approved' | 'cancelled';
}

function getScheduleState(input: {
  due: boolean;
  schedule: SettlementScheduleProfileDto;
  eligibleLineCount: number;
  blockedReason: string | null;
  existingApproval: ExistingScheduledApproval;
}): SettlementScheduleStateDto {
  if (input.existingApproval?.status === SettlementApprovalStatus.DRAFT) {
    return 'DRAFT_EXISTS';
  }
  if (input.existingApproval?.status === SettlementApprovalStatus.APPROVED) {
    return 'SETTLEMENT_EXISTS';
  }
  if (input.existingApproval?.status === SettlementApprovalStatus.CANCELLED) {
    return 'BLOCKED';
  }
  if (!input.schedule.weeklySettlementDay || !input.schedule.settlementFrequencyType) {
    return 'CONFIG_MISSING';
  }
  if (!input.due) {
    return 'NOT_DUE';
  }
  if (!input.schedule.autoSettlementDraftEnabled) {
    return 'AUTO_DRAFT_DISABLED';
  }
  if (input.eligibleLineCount > 0) {
    return 'READY';
  }
  if (input.eligibleLineCount === 0 && /no eligible/i.test(input.blockedReason ?? '')) {
    return 'NO_ELIGIBLE_ROWS';
  }
  return 'BLOCKED';
}

function summarizeDryRunVendor(input: {
  row: SettlementScheduleProfileRow;
  runDate: Date;
  scheduledCycleKey: string;
  existingApproval: ExistingScheduledApproval;
  preview: SettlementApprovalPreviewDto | null;
  previewBlockedReason?: string;
}) {
  const schedule = normalizeProfile(input.row);
  const dueResult = evaluateSettlementScheduleDue(schedule, input.runDate);
  const eligibleLineCount = input.preview?.summary.eligibleRowCount ?? 0;
  const pendingRefundAdjustmentCount = input.preview?.summary.pendingRefundAdjustmentCount ?? 0;
  const replacement = input.existingApproval?.replacementSettlementApproval;
  const cycleBlocker = input.existingApproval?.status === SettlementApprovalStatus.CANCELLED
    ? replacement
      ? `Cancelled scheduled settlement cycle has linked replacement ${replacement.status} (${replacement.id}); ordinary scheduling cannot create another draft.`
      : 'Cancelled scheduled settlement cycle requires controlled replacement; ordinary scheduling cannot recreate it.'
    : input.existingApproval
      ? 'Scheduled settlement cycle already has an approval.'
      : null;
  const blockedReason = cycleBlocker ?? input.previewBlockedReason ?? (!dueResult.due
    ? dueResult.reason
    : !schedule.autoSettlementDraftEnabled
      ? 'Auto settlement draft is disabled for this vendor.'
      : eligibleLineCount === 0 && pendingRefundAdjustmentCount > 0
        ? 'Adjustment-only settlement drafts are not supported yet.'
        : eligibleLineCount === 0
          ? 'No eligible settlement rows are available for auto draft.'
          : null);
  const state = getScheduleState({
    due: dueResult.due,
    schedule,
    eligibleLineCount,
    blockedReason,
    existingApproval: input.existingApproval,
  });

  return {
    vendorId: input.row.vendorId,
    vendorName: input.row.vendor?.name ?? null,
    due: dueResult.due,
    dueReason: dueResult.reason,
    schedule,
    state,
    scheduledCycleKey: input.scheduledCycleKey,
    existingSettlementApprovalId: input.existingApproval?.id ?? null,
    existingSettlementApprovalStatus: input.existingApproval ? toApprovalStatusDto(input.existingApproval.status) : null,
    preview: input.preview,
    eligibleLineCount,
    excludedActiveApprovalRowCount: input.preview?.summary.excludedActiveApprovalRowCount ?? 0,
    netPayableMinor: input.preview?.monetaryEstimate?.netPayableMinor ?? input.preview?.summary.netPayableMinor ?? 0,
    pendingRefundAdjustmentCount,
    pendingRefundAdjustmentTotalMinor: input.preview?.summary.pendingRefundAdjustmentTotalMinor ?? 0,
    netAfterPendingRefundAdjustmentsMinor: input.preview?.monetaryEstimate?.netPayableMinor ?? input.preview?.summary.netAfterPendingRefundAdjustmentsMinor ?? 0,
    canCreateDraft: state === 'READY',
    blockedReason,
    warnings: buildAutomationWarnings(schedule),
  };
}

export async function getSettlementScheduleDryRun(
  input: SettlementScheduleRequestInput = {},
  previewCreator: typeof previewApproval = previewMonetaryDraft,
): Promise<SettlementScheduleDryRunResponseDto> {
  const runDate = toSettlementRunDate(input.runDate);
  const periodEnd = endOfUtcDay(runDate);
  const rows = await listScheduleProfiles(input);
  const vendors: SettlementScheduleDryRunVendorDto[] = [];

  for (const row of rows) {
    const schedule = normalizeProfile(row);
    const dueResult = evaluateSettlementScheduleDue(schedule, runDate);
    const scheduledCycleKey = buildScheduledSettlementCycleKey(row.vendorId, runDate);
    const existingApproval = await findExistingScheduledApproval(row.vendorId, scheduledCycleKey);
    let preview: SettlementApprovalPreviewDto | null = null;
    let previewBlockedReason: string | undefined;
    if (dueResult.due) {
      try {
        preview = await previewCreator(row.vendorId, null, periodEnd, {
          candidateScope: 'date_range',
          asOfDate: periodEnd,
        });
      } catch (error) {
        // Only known Vendor-specific restrictions may isolate a preview.
        if (!(error instanceof Error) || (error.message !== VENDOR_DEDUCTION_SCOPE_REASON &&
            error.message !== 'SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED')) {
          throw error;
        }
        previewBlockedReason = error.message;
      }
    }
    vendors.push(summarizeDryRunVendor({ row, runDate, scheduledCycleKey, existingApproval, preview, previewBlockedReason }));
  }

  return {
    ok: true,
    writesPerformed: false,
    runDate: toSettlementRunDateKey(runDate),
    periodEnd: periodEnd.toISOString(),
    scheduledDraftCreationAllowed: Date.now() >= scheduledDraftAvailableAt(runDate).getTime(),
    scheduledDraftAvailableAt: scheduledDraftAvailableAt(runDate).toISOString(),
    summary: {
      vendorsChecked: vendors.length,
      dueVendors: vendors.filter((vendor) => vendor.due).length,
      autoDraftEligibleVendors: vendors.filter((vendor) => vendor.canCreateDraft).length,
      totalEligibleLineCount: vendors.reduce((sum, vendor) => sum + vendor.eligibleLineCount, 0),
      totalNetPayableMinor: vendors.reduce((sum, vendor) => sum + vendor.netPayableMinor, 0),
    },
    vendors,
    notes: [
      'Dry run is read-only and reuses settlement approval preview eligibility.',
      'Scheduled previews use periodEnd at the end of runDate and asOfDate equal to that periodEnd.',
      'Candidate READY is not permission to create a scheduled DRAFT before the run date UTC day has ended.',
      'Scheduled cycle identity remains reserved after cancellation; controlled replacement is a separate path.',
      'Biweekly schedules use ISO week parity for the every-second-week rule until a dedicated business cycle field is introduced.',
      'Phase 4A creates drafts only; approval, Logo invoicing, and payout execution are not automated.',
    ],
  };
}

export async function createSettlementScheduleDrafts(
  input: SettlementScheduleCreateDraftsInput = {},
): Promise<SettlementScheduleCreateDraftsResponseDto> {
  return createSettlementScheduleDraftsWithCreator(input, createDraftApproval);
}

/** Authenticated Admin route only; not inferred from createdBy or request body. */
export async function createAdminSettlementScheduleDrafts(
  input: SettlementScheduleCreateDraftsInput = {},
): Promise<SettlementScheduleCreateDraftsResponseDto> {
  return createSettlementScheduleDraftsWithCreator(input, createAdminScheduledDraftApproval);
}

/** Called only by the internal autonomous job entry point. */
export async function createAutonomousSettlementScheduleDrafts(
  input: SettlementScheduleCreateDraftsInput = {},
): Promise<SettlementScheduleCreateDraftsResponseDto> {
  return createSettlementScheduleDraftsWithCreator(input, createAutonomousScheduledDraftApproval);
}

async function createSettlementScheduleDraftsWithCreator(
  input: SettlementScheduleCreateDraftsInput,
  createDraft: typeof createDraftApproval,
): Promise<SettlementScheduleCreateDraftsResponseDto> {
  if (input.confirmAutoSettlementDrafts !== true) {
    throw new Error('confirmAutoSettlementDrafts must be true to create scheduled settlement drafts.');
  }

  assertScheduledDraftDayComplete(toSettlementRunDate(input.runDate));

  const dryRun = await getSettlementScheduleDryRun(input, createDraft===createDraftApproval ? previewApproval : previewMonetaryDraft);
  const createdDrafts: SettlementScheduleCreateDraftsResponseDto['createdDrafts'] = [];
  const skipped: SettlementScheduleCreateDraftsResponseDto['skipped'] = [];
  const failed: SettlementScheduleCreateDraftsResponseDto['failed'] = [];

  for (const vendor of dryRun.vendors) {
    if (!vendor.canCreateDraft) {
      skipped.push({
        vendorId: vendor.vendorId,
        reason: vendor.state === 'DRAFT_EXISTS' || vendor.state === 'SETTLEMENT_EXISTS'
          ? 'Scheduled settlement cycle already has an approval.'
          : vendor.blockedReason ?? 'Vendor is not eligible for scheduled auto draft.',
      });
      continue;
    }

    try {
      const approval = await createDraft({
        vendorId: vendor.vendorId,
        periodEnd: new Date(dryRun.periodEnd),
        asOfDate: new Date(dryRun.periodEnd),
        scheduledRunDate: toSettlementRunDate(dryRun.runDate),
        scheduledPeriodEnd: new Date(dryRun.periodEnd),
        scheduledCycleKey: vendor.scheduledCycleKey,
        candidateScope: 'date_range',
        notes: `Auto settlement draft generated for ${dryRun.runDate}.`,
      });
      createdDrafts.push({
        vendorId: vendor.vendorId,
        settlementApprovalId: approval.id,
        status: approval.status,
        lineCount: approval.lines.length,
        netPayableMinor: approval.netPayableMinor,
      });
    } catch (error) {
      failed.push({
        vendorId: vendor.vendorId,
        reason: error instanceof Error ? error.message : 'Scheduled settlement draft could not be created.',
      });
    }
  }

  return {
    ok: true,
    writesPerformed: createdDrafts.length > 0,
    runDate: dryRun.runDate,
    periodEnd: dryRun.periodEnd,
    summary: {
      vendorsChecked: dryRun.summary.vendorsChecked,
      dueVendors: dryRun.summary.dueVendors,
      created: createdDrafts.length,
      skipped: skipped.length,
      failed: failed.length,
    },
    createdDrafts,
    skipped,
    failed,
    dryRun,
  };
}
