import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  vendorFinancialProfile: {
    findMany: vi.fn(),
  },
  settlementApproval: {
    findFirst: vi.fn(),
  },
}));

const previewApprovalMock = vi.hoisted(() => vi.fn());
const createDraftApprovalMock = vi.hoisted(() => vi.fn());

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../backend/src/modules/finance/settlement-approval.service.js', () => ({
  previewMonetaryDraft: previewApprovalMock,
  previewApproval: previewApprovalMock,
  createDraftApproval: createDraftApprovalMock,
}));

const {
  createSettlementScheduleDrafts,
  evaluateSettlementScheduleDue,
  getSettlementScheduleDryRun,
  toSettlementRunDate,
} = await import('../backend/src/modules/finance/settlement-schedule.service.js');

function profileRow(overrides: Record<string, unknown> = {}) {
  return {
    vendorId: 'yalispor',
    settlementDelayDays: 21,
    settlementFrequencyType: 'WEEKLY',
    weeklySettlementDay: 'WEDNESDAY',
    autoSettlementDraftEnabled: true,
    autoSettlementApproveEnabled: false,
    autoSettlementInvoiceEnabled: false,
    vendor: {
      name: 'Yali Spor',
    },
    ...overrides,
  };
}

function preview(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    writesPerformed: false,
    vendorId: 'yalispor',
    periodStart: null,
    periodEnd: '2026-01-21T23:59:59.999Z',
    candidateScope: 'date_range',
    candidateSelectionSummary: {
      requestedOrders: [],
      matchedOrders: [],
      unmatchedOrders: [],
      requestedAllocations: [],
      matchedAllocations: [],
      unmatchedAllocations: [],
      candidateRowCount: 2,
    },
    selectedOrderDiagnostics: [],
    summary: {
      grossSalesMinor: 100000,
      refundTotalMinor: 0,
      commissionMinor: 10000,
      commissionVatMinor: 2000,
      netPayableMinor: 88000,
      currency: 'TRY',
      eligibleRowCount: 2,
      excludedActiveApprovalRowCount: 0,
      detectedCommissionRates: [10],
      detectedCommissionVatRates: [20],
      detectedShippingModes: ['DISABLED'],
      detectedFinancialProfileSnapshotIds: ['profile-1'],
      mixedCommissionRate: false,
      mixedCommissionVatRate: false,
      mixedShippingMode: false,
      candidateQualityWarnings: [],
      outstandingVendorDebtMinor: 0,
      debtOffsetPreviewMinor: 0,
      netPayableAfterDebtOffsetMinor: 88000,
      remainingVendorDebtMinor: 0,
      pendingRefundAdjustmentCount: 0,
      pendingRefundAdjustmentTotalMinor: 0,
      netAfterPendingRefundAdjustmentsMinor: 88000,
    },
    pendingRefundAdjustments: {
      ok: true,
      writesPerformed: false,
      vendorId: 'yalispor',
      pendingAdjustmentCount: 0,
      pendingAdjustmentTotalMinor: 0,
      currencyCode: 'TRY',
      currentCandidateNetPayableMinor: 88000,
      netAfterPendingRefundAdjustmentsMinor: 88000,
      records: [],
      notes: [],
    },
    lines: [{ financeLedgerEntryId: 'ledger-1' }, { financeLedgerEntryId: 'ledger-2' }],
    ...overrides,
  };
}

describe('settlement schedule service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([profileRow()]);
    prismaMock.settlementApproval.findFirst.mockResolvedValue(null);
    previewApprovalMock.mockResolvedValue(preview());
    createDraftApprovalMock.mockResolvedValue({
      ok: true,
      writesPerformed: true,
      id: 'approval-1',
      status: 'draft',
      lines: [{ id: 'line-1' }, { id: 'line-2' }],
      netPayableMinor: 88000,
    });
  });

  it('detects weekly schedule due only on configured weekday', () => {
    const schedule = {
      settlementDelayDays: 21,
      settlementFrequencyType: 'WEEKLY' as const,
      weeklySettlementDay: 'WEDNESDAY' as const,
      autoSettlementDraftEnabled: true,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
    };

    expect(evaluateSettlementScheduleDue(schedule, toSettlementRunDate('2026-01-21')).due).toBe(true);
    expect(evaluateSettlementScheduleDue(schedule, toSettlementRunDate('2026-01-22')).due).toBe(false);
  });

  it('detects biweekly schedule by configured weekday and deterministic ISO week parity', () => {
    const schedule = {
      settlementDelayDays: 14,
      settlementFrequencyType: 'BIWEEKLY' as const,
      weeklySettlementDay: 'WEDNESDAY' as const,
      autoSettlementDraftEnabled: true,
      autoSettlementApproveEnabled: false,
      autoSettlementInvoiceEnabled: false,
    };

    expect(evaluateSettlementScheduleDue(schedule, toSettlementRunDate('2026-01-21')).due).toBe(true);
    expect(evaluateSettlementScheduleDue(schedule, toSettlementRunDate('2026-01-28')).due).toBe(false);
  });

  it('dry-runs due vendors with date-range settlement preview as of the run date', async () => {
    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21', vendorId: 'yalispor' });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary).toEqual(expect.objectContaining({
      vendorsChecked: 1,
      dueVendors: 1,
      autoDraftEligibleVendors: 1,
      totalEligibleLineCount: 2,
    }));
    expect(result.vendors[0]).toEqual(expect.objectContaining({
      vendorId: 'yalispor',
      due: true,
      state: 'READY',
      scheduledCycleKey: 'scheduled-settlement:yalispor:2026-01-21',
      existingSettlementApprovalId: null,
      existingSettlementApprovalStatus: null,
      canCreateDraft: true,
      eligibleLineCount: 2,
      netPayableMinor: 88000,
    }));
    expect(previewApprovalMock).toHaveBeenCalledWith(
      'yalispor',
      null,
      new Date('2026-01-21T23:59:59.999Z'),
      {
        candidateScope: 'date_range',
        asOfDate: new Date('2026-01-21T23:59:59.999Z'),
      },
    );
  });

  it('dry-run detects existing DRAFT scheduled approval for the same vendor run date', async () => {
    prismaMock.settlementApproval.findFirst.mockResolvedValue({
      id: 'approval-existing-draft',
      status: 'DRAFT',
    });

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21', vendorId: 'yalispor' });

    expect(result.summary.autoDraftEligibleVendors).toBe(0);
    expect(result.vendors[0]).toEqual(expect.objectContaining({
      state: 'DRAFT_EXISTS',
      canCreateDraft: false,
      existingSettlementApprovalId: 'approval-existing-draft',
      existingSettlementApprovalStatus: 'draft',
      blockedReason: 'Scheduled settlement cycle already has an approval.',
    }));
  });

  it('dry-run detects existing APPROVED scheduled approval and blocks late rows for the same run date', async () => {
    prismaMock.settlementApproval.findFirst.mockResolvedValue({
      id: 'approval-existing-approved',
      status: 'APPROVED',
    });

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21', vendorId: 'yalispor' });

    expect(result.summary.autoDraftEligibleVendors).toBe(0);
    expect(result.vendors[0]).toEqual(expect.objectContaining({
      state: 'SETTLEMENT_EXISTS',
      canCreateDraft: false,
      eligibleLineCount: 2,
      existingSettlementApprovalId: 'approval-existing-approved',
      existingSettlementApprovalStatus: 'approved',
    }));
  });

  it('blocks ordinary creation when a cancelled approval still owns the scheduled cycle key', async () => {
    prismaMock.settlementApproval.findFirst.mockResolvedValue({
      id: 'approval-cancelled', status: 'CANCELLED', replacementSettlementApproval: null,
    });

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21', vendorId: 'yalispor' });

    expect(prismaMock.settlementApproval.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { vendorId: 'yalispor', scheduledCycleKey: 'scheduled-settlement:yalispor:2026-01-21' },
    }));
    expect(result.summary.autoDraftEligibleVendors).toBe(0);
    expect(result.vendors[0]).toMatchObject({ state: 'BLOCKED', canCreateDraft: false,
      existingSettlementApprovalId: 'approval-cancelled', existingSettlementApprovalStatus: 'cancelled',
      blockedReason: 'Cancelled scheduled settlement cycle requires controlled replacement; ordinary scheduling cannot recreate it.',
    });
    const creation = await createSettlementScheduleDrafts({ runDate: '2026-01-21', vendorId: 'yalispor',
      confirmAutoSettlementDrafts: true });
    expect(creation).toMatchObject({ writesPerformed: false,
      summary: { created: 0, skipped: 1, failed: 0 },
      skipped: [{ vendorId: 'yalispor', reason: result.vendors[0].blockedReason }],
    });
    expect(createDraftApprovalMock).not.toHaveBeenCalled();
  });

  it.each(['DRAFT', 'APPROVED'] as const)('shows a linked %s replacement without reopening ordinary creation', async (status) => {
    prismaMock.settlementApproval.findFirst.mockResolvedValue({
      id: 'approval-cancelled', status: 'CANCELLED',
      replacementSettlementApproval: { id: 'approval-replacement', status },
    });

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21', vendorId: 'yalispor' });

    expect(result.vendors[0]).toMatchObject({ state: 'BLOCKED', canCreateDraft: false,
      existingSettlementApprovalId: 'approval-cancelled', existingSettlementApprovalStatus: 'cancelled',
    });
    expect(result.vendors[0].blockedReason).toContain(`linked replacement ${status} (approval-replacement)`);
  });

  it('does not preview vendors that are not due', async () => {
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([profileRow({ weeklySettlementDay: 'FRIDAY' })]);

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21' });

    expect(result.summary.dueVendors).toBe(0);
    expect(result.vendors[0].canCreateDraft).toBe(false);
    expect(result.vendors[0].blockedReason).toContain('Configured settlement weekday is FRIDAY');
    expect(previewApprovalMock).not.toHaveBeenCalled();
  });

  it('isolates only the exact vendor-wide deduction scope blocker and continues vendors in order', async () => {
    const reason = 'A pending Financial Correction deduction requires a vendor-wide settlement draft.';
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([
      profileRow({ vendorId: 'a' }), profileRow({ vendorId: 'b' }), profileRow({ vendorId: 'c' }),
    ]);
    previewApprovalMock.mockRejectedValueOnce(new Error(reason))
      .mockResolvedValueOnce(preview({ vendorId: 'b' }))
      .mockResolvedValueOnce(preview({ vendorId: 'c' }));

    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21' });
    expect(result.writesPerformed).toBe(false);
    expect(result.vendors.map((vendor) => vendor.vendorId)).toEqual(['a', 'b', 'c']);
    expect(result.vendors[0]).toEqual(expect.objectContaining({
      state: 'BLOCKED', preview: null, canCreateDraft: false, blockedReason: reason,
    }));
    expect(result.vendors.slice(1).map((vendor) => vendor.state)).toEqual(['READY', 'READY']);
    expect(result.summary.autoDraftEligibleVendors).toBe(2);
    expect(previewApprovalMock.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c']);
  });

  it('skips only the blocked vendor during draft creation', async () => {
    const reason = 'A pending Financial Correction deduction requires a vendor-wide settlement draft.';
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([
      profileRow({ vendorId: 'a' }), profileRow({ vendorId: 'b' }), profileRow({ vendorId: 'c' }),
    ]);
    previewApprovalMock.mockRejectedValueOnce(new Error(reason))
      .mockResolvedValueOnce(preview({ vendorId: 'b' }))
      .mockResolvedValueOnce(preview({ vendorId: 'c' }));
    const result = await createSettlementScheduleDrafts({ runDate: '2026-01-21', confirmAutoSettlementDrafts: true });
    expect(result.summary).toEqual(expect.objectContaining({ created: 2, skipped: 1, failed: 0 }));
    expect(result.skipped).toEqual([{ vendorId: 'a', reason }]);
    expect(createDraftApprovalMock.mock.calls.map((call) => call[0].vendorId)).toEqual(['b', 'c']);
  });

  it('isolates an unresolved historical source without skipping eligible Vendors', async () => {
    const reason = 'SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED';
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([
      profileRow({ vendorId: 'a' }), profileRow({ vendorId: 'b' }),
    ]);
    previewApprovalMock.mockRejectedValueOnce(new Error(reason)).mockResolvedValueOnce(preview({vendorId:'b'}));
    const result = await getSettlementScheduleDryRun({ runDate: '2026-01-21' });
    expect(result.vendors[0]).toMatchObject({state:'BLOCKED',preview:null,blockedReason:reason,canCreateDraft:false});
    expect(result.vendors[1]).toMatchObject({state:'READY',canCreateDraft:true});
    expect(result.summary.autoDraftEligibleVendors).toBe(1);
  });

  it('does not swallow unrelated preview errors', async () => {
    previewApprovalMock.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(getSettlementScheduleDryRun({ runDate: '2026-01-21' })).rejects.toThrow('database unavailable');
    expect(createDraftApprovalMock).not.toHaveBeenCalled();
  });

  it('retains create-time failures as failed results while later vendors continue', async () => {
    prismaMock.vendorFinancialProfile.findMany.mockResolvedValue([
      profileRow({ vendorId: 'a' }), profileRow({ vendorId: 'b' }),
    ]);
    previewApprovalMock.mockResolvedValueOnce(preview({ vendorId: 'a' }))
      .mockResolvedValueOnce(preview({ vendorId: 'b' }));
    createDraftApprovalMock.mockRejectedValueOnce(new Error('database write failed'));
    const result = await createSettlementScheduleDrafts({ runDate: '2026-01-21', confirmAutoSettlementDrafts: true });
    expect(result.summary).toEqual(expect.objectContaining({ created: 1, skipped: 0, failed: 1 }));
    expect(result.failed).toEqual([{ vendorId: 'a', reason: 'database write failed' }]);
    expect(result.createdDrafts).toEqual([expect.objectContaining({ vendorId: 'b' })]);
  });

  it('requires confirmation before creating scheduled drafts', async () => {
    await expect(createSettlementScheduleDrafts({ runDate: '2026-01-21' })).rejects.toThrow(
      'confirmAutoSettlementDrafts must be true',
    );
    expect(createDraftApprovalMock).not.toHaveBeenCalled();
  });

  it('keeps a READY dry-run read-only but rejects an early scheduled write', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-21T23:59:59.999Z'));
    try {
      const previewResult = await getSettlementScheduleDryRun({ runDate: '2026-01-21' });
      expect(previewResult.vendors[0].state).toBe('READY');
      expect(previewResult.scheduledDraftCreationAllowed).toBe(false);
      expect(previewResult.scheduledDraftAvailableAt).toBe('2026-01-22T00:00:00.000Z');
      await expect(createSettlementScheduleDrafts({ runDate: '2026-01-21', confirmAutoSettlementDrafts: true }))
        .rejects.toThrow(/UTC day end/);
      expect(createDraftApprovalMock).not.toHaveBeenCalled();
      now.mockReturnValue(Date.parse('2026-01-22T00:00:00.000Z'));
      const created = await createSettlementScheduleDrafts({ runDate: '2026-01-21', confirmAutoSettlementDrafts: true });
      expect(created.summary.created).toBe(1);
    } finally {
      now.mockRestore();
    }
  });

  it('creates draft only for due auto-draft vendors with eligible rows', async () => {
    const result = await createSettlementScheduleDrafts({
      runDate: '2026-01-21',
      confirmAutoSettlementDrafts: true,
    });

    expect(result.writesPerformed).toBe(true);
    expect(result.summary.created).toBe(1);
    expect(result.createdDrafts[0]).toEqual(expect.objectContaining({
      vendorId: 'yalispor',
      settlementApprovalId: 'approval-1',
      lineCount: 2,
    }));
    expect(createDraftApprovalMock).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'yalispor',
      periodEnd: new Date('2026-01-21T23:59:59.999Z'),
      asOfDate: new Date('2026-01-21T23:59:59.999Z'),
      scheduledRunDate: new Date('2026-01-21T00:00:00.000Z'),
      scheduledPeriodEnd: new Date('2026-01-21T23:59:59.999Z'),
      scheduledCycleKey: 'scheduled-settlement:yalispor:2026-01-21',
      candidateScope: 'date_range',
    }));
  });

  it('skips create-drafts when the scheduled cycle already has an approved settlement', async () => {
    prismaMock.settlementApproval.findFirst.mockResolvedValue({
      id: 'approval-existing-approved',
      status: 'APPROVED',
    });

    const result = await createSettlementScheduleDrafts({
      runDate: '2026-01-21',
      confirmAutoSettlementDrafts: true,
    });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary.created).toBe(0);
    expect(result.skipped[0]).toEqual({
      vendorId: 'yalispor',
      reason: 'Scheduled settlement cycle already has an approval.',
    });
    expect(createDraftApprovalMock).not.toHaveBeenCalled();
  });

  it('skips adjustment-only previews and surfaces the existing settlement blocker', async () => {
    previewApprovalMock.mockResolvedValue(preview({
      summary: {
        ...preview().summary,
        eligibleRowCount: 0,
        netPayableMinor: 0,
        pendingRefundAdjustmentCount: 4,
        pendingRefundAdjustmentTotalMinor: 972654,
        netAfterPendingRefundAdjustmentsMinor: -972654,
      },
      lines: [],
    }));

    const result = await createSettlementScheduleDrafts({
      runDate: '2026-01-21',
      confirmAutoSettlementDrafts: true,
    });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary.created).toBe(0);
    expect(result.skipped[0]).toEqual({
      vendorId: 'yalispor',
      reason: 'Adjustment-only settlement drafts are not supported yet.',
    });
    expect(createDraftApprovalMock).not.toHaveBeenCalled();
  });
});
