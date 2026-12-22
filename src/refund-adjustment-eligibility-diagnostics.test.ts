import { describe, expect, it, vi } from 'vitest';
import {
  backfillPendingRefundAdjustments,
  backfillExactRefundAdjustment,
  discoverRefundAdjustmentEligibility,
  classifyRefundAdjustmentEligibility,
  previewPendingRefundAdjustmentApplication,
  previewRefundAdjustmentEligibility,
} from '../backend/src/modules/finance/settlement-refund-adjustment-eligibility-diagnostics.service.js';
import { createSettlementRefundAdjustmentForRefundLedger } from '../backend/src/modules/finance/settlement-refund-adjustment.service.js';

function refundLedgerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fin-yalispor-refund-1001',
    vendorId: 'yalispor',
    entryType: 'refund',
    amount: 1000,
    createdAt: new Date('2026-06-19T10:00:00.000Z'),
    commissionPercentSnapshot: 10,
    commissionVatPercentSnapshot: 20,
    refundAdjustments: [],
    refundEvidenceSnapshot: {
      refundRecordId: 'refund-record-1001',
      vendorAllocationId: 'allocation-1',
      historicalEconomicVendorId: 'yalispor',
      sourceShopifyRefundId: '1001',
    },
    vendorBalanceEvents: [],
    vendorAllocation: {
      id: 'allocation-1',
      sourceShopifyOrderId: '1086',
      sourceShopifyOrderNumber: '#1086',
      order: {
        id: 'order-1086',
        currency: 'TRY',
      },
      refundRecords: [
        {
          id: 'refund-record-1001',
          sourceShopifyRefundId: '1001',
        },
      ],
      financeEntries: [
        {
          id: 'sale-ledger-1',
          vendorId: 'yalispor',
          entryType: 'sale',
          voidedAt: null,
          payoutStatus: 'PENDING',
          settlementStatus: 'PAYABLE',
          commissionPercentSnapshot: 10,
          commissionVatPercentSnapshot: 20,
          settlementApprovalLines: [
            {
              id: 'settlement-line-1',
              settlementApproval: {
                id: 'settlement-approval-1',
                status: 'APPROVED',
                approvedAt: new Date('2026-06-18T10:00:00.000Z'),
                commissionInvoices: [
                  {
                    id: 'commission-invoice-1',
                    status: 'CREATED',
                    createdAt: new Date('2026-06-18T11:00:00.000Z'),
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    ...overrides,
  } as any;
}

describe('refund adjustment eligibility diagnostics', () => {
  it('excludes legacy refund finance without accepted snapshot authority from backfill preview', async () => {
    const row = refundLedgerRow({ refundEvidenceSnapshot: null });
    const db = {
      financeLedgerEntry: { findMany: vi.fn().mockResolvedValue([row]) },
      refundEvidenceSnapshot: { create: vi.fn() },
      settlementRefundAdjustment: { upsert: vi.fn() },
      $transaction: vi.fn(),
    };

    const preview = await previewRefundAdjustmentEligibility({ db: db as never });
    const result = await backfillPendingRefundAdjustments({ db: db as never });

    expect(preview.records[0].recommendedAction).toBe('UNKNOWN');
    expect(preview.records[0].blockerReason).toContain('no accepted evidence snapshot');
    expect(preview.summary.createPendingAdjustment).toBe(0);
    expect(result.writesPerformed).toBe(false);
    expect(result.summary.eligible).toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.settlementRefundAdjustment.upsert).not.toHaveBeenCalled();
    expect(db.refundEvidenceSnapshot.create).not.toHaveBeenCalled();
    expect(row.refundEvidenceSnapshot).toBeNull();
  });

  it('does not accept a snapshot linked to another refund record', () => {
    const result = classifyRefundAdjustmentEligibility(refundLedgerRow({
      refundEvidenceSnapshot: { refundRecordId: 'another-refund-record' },
    }));

    expect(result.recommendedAction).toBe('UNKNOWN');
    expect(result.refundRecordId).toBeNull();
  });

  it('uses only the snapshot-linked sibling refund record', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.refundRecords.push({ id: 'refund-record-1002', sourceShopifyRefundId: '1002' });
    row.refundEvidenceSnapshot = { ...row.refundEvidenceSnapshot,
      refundRecordId: 'refund-record-1002', sourceShopifyRefundId: '1002' };

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.refundRecordId).toBe('refund-record-1002');
    expect(result.recommendedAction).toBe('CREATE_PENDING_ADJUSTMENT');
  });

  it.each([
    { mismatch: { vendorAllocationId: 'other-allocation' }, reason: 'allocation does not match' },
    { mismatch: { historicalEconomicVendorId: 'other-vendor' }, reason: 'vendor does not match' },
    { mismatch: { sourceShopifyRefundId: 'other-refund' }, reason: 'record and source' },
  ])('fails closed when accepted evidence contradicts ownership or source: %o', ({ mismatch, reason }) => {
    const row = refundLedgerRow();
    row.refundEvidenceSnapshot = { ...row.refundEvidenceSnapshot, ...mismatch };

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.refundRecordId).toBeNull();
    expect(result.recommendedAction).toBe('UNKNOWN');
    expect(result.blockerReason).toContain(reason);
  });

  it('marks eligible refund after approved settlement as CREATE_PENDING_ADJUSTMENT', () => {
    const result = classifyRefundAdjustmentEligibility(refundLedgerRow());

    expect(result.recommendedAction).toBe('CREATE_PENDING_ADJUSTMENT');
    expect(result.refundFinanceLedgerEntryId).toBe('fin-yalispor-refund-1001');
    expect(result.refundRecordId).toBe('refund-record-1001');
    expect(result.amountMinor).toBe(100000);
    expect(result.evidence).toEqual(expect.objectContaining({
      relatedSaleFinanceLedgerEntryId: 'sale-ledger-1',
      activeSaleLedgerSelectionStatus: 'resolved',
      voidedSaleLedgerIgnored: false,
      voidedSaleLedgerIds: [],
      settlementApprovalLineId: 'settlement-line-1',
      settlementApprovalId: 'settlement-approval-1',
      settlementApprovalStatus: 'APPROVED',
      settlementCommissionInvoiceId: 'commission-invoice-1',
      settlementCommissionInvoiceStatus: 'CREATED',
    }));
  });

  it('returns ALREADY_HAS_ADJUSTMENT when one already exists', () => {
    const result = classifyRefundAdjustmentEligibility(refundLedgerRow({
      refundAdjustments: [{ id: 'adjustment-1', status: 'PENDING' }],
    }));

    expect(result.recommendedAction).toBe('ALREADY_HAS_ADJUSTMENT');
    expect(result.existingAdjustmentId).toBe('adjustment-1');
  });

  it('returns VENDOR_DEBT_REQUIRED after paid sale', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries[0].payoutStatus = 'PAID';
    row.vendorBalanceEvents = [{
      id: 'vendor-debt-event-1',
      type: 'VENDOR_DEBT_CREATED',
      createdAt: new Date('2026-06-19T11:00:00.000Z'),
    }];

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('VENDOR_DEBT_REQUIRED');
    expect(result.evidence.vendorDebtEventId).toBe('vendor-debt-event-1');
  });

  it('returns VENDOR_DEBT_REQUIRED after settled sale', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries[0].settlementStatus = 'SETTLED';

    expect(classifyRefundAdjustmentEligibility(row).recommendedAction).toBe('VENDOR_DEBT_REQUIRED');
  });

  it('returns ZERO_OR_INVALID_AMOUNT for zero, negative, or invalid refund adjustment amounts', () => {
    expect(classifyRefundAdjustmentEligibility(refundLedgerRow({ amount: 0 })).recommendedAction)
      .toBe('ZERO_OR_INVALID_AMOUNT');
    expect(classifyRefundAdjustmentEligibility(refundLedgerRow({ amount: -10 })).recommendedAction)
      .toBe('ZERO_OR_INVALID_AMOUNT');
    expect(classifyRefundAdjustmentEligibility(refundLedgerRow({ amount: 'not-a-number' })).recommendedAction)
      .toBe('ZERO_OR_INVALID_AMOUNT');
  });

  it('returns NO_ACTIVE_SALE_LEDGER when allocation has no sale ledger', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries = [];

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('NO_ACTIVE_SALE_LEDGER');
    expect(result.blockerReason).toContain('no active sale ledger');
    expect(result.evidence.activeSaleLedgerSelectionStatus).toBe('no_active_sale_ledger');
  });

  it('uses active non-voided sale ledger and reports ignored voided sale ledger diagnostics', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries = [
      {
        id: 'voided-sale-ledger-1',
        vendorId: 'old-vendor',
        entryType: 'sale',
        voidedAt: new Date('2026-06-21T10:00:00.000Z'),
        payoutStatus: 'PENDING',
        settlementStatus: 'PAYABLE',
        commissionPercentSnapshot: 99,
        commissionVatPercentSnapshot: 99,
        settlementApprovalLines: [],
      },
      row.vendorAllocation.financeEntries[0],
    ];

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('CREATE_PENDING_ADJUSTMENT');
    expect(result.evidence).toEqual(expect.objectContaining({
      relatedSaleFinanceLedgerEntryId: 'sale-ledger-1',
      activeSaleLedgerSelectionStatus: 'resolved',
      voidedSaleLedgerIgnored: true,
      voidedSaleLedgerIds: ['voided-sale-ledger-1'],
    }));
  });

  it('returns NO_ACTIVE_SALE_LEDGER when only voided sale ledgers exist', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries[0].voidedAt = new Date('2026-06-21T10:00:00.000Z');

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('NO_ACTIVE_SALE_LEDGER');
    expect(result.blockerReason).toContain('voided sale ledger rows were ignored');
    expect(result.evidence).toEqual(expect.objectContaining({
      activeSaleLedgerSelectionStatus: 'no_active_sale_ledger',
      voidedSaleLedgerIgnored: true,
      voidedSaleLedgerIds: ['sale-ledger-1'],
    }));
  });

  it('returns MULTIPLE_ACTIVE_SALE_LEDGERS when more than one active sale ledger exists', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries.push({
      ...row.vendorAllocation.financeEntries[0],
      id: 'sale-ledger-2',
    });

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('MULTIPLE_ACTIVE_SALE_LEDGERS');
    expect(result.blockerReason).toContain('multiple active sale ledger rows');
    expect(result.evidence.activeSaleLedgerSelectionStatus).toBe('multiple_active_sale_ledgers');
  });

  it('returns ECONOMIC_OWNER_MISMATCH when refund ledger vendor differs from active sale ledger owner', () => {
    const row = refundLedgerRow({ vendorId: 'sporjinal' });

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('ECONOMIC_OWNER_MISMATCH');
    expect(result.blockerReason).toContain('does not match the active sale ledger economic owner');
    expect(result.evidence.activeSaleLedgerSelectionStatus).toBe('economic_owner_mismatch');
  });

  it('returns MISSING_APPROVED_SETTLEMENT_LINE when sale is not approved in settlement', () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries[0].settlementApprovalLines = [];

    const result = classifyRefundAdjustmentEligibility(row);

    expect(result.recommendedAction).toBe('MISSING_APPROVED_SETTLEMENT_LINE');
    expect(result.blockerReason).toContain('no approved settlement approval line');
  });

  it('returns write-free preview with summary counts and safe evidence only', async () => {
    const rows = [
      refundLedgerRow(),
      refundLedgerRow({
        id: 'fin-yalispor-refund-1002',
        refundAdjustments: [{ id: 'adjustment-2', status: 'PENDING' }],
      }),
      (() => {
        const row = refundLedgerRow({ id: 'fin-yalispor-refund-1003' });
        row.vendorAllocation.financeEntries[0].payoutStatus = 'PAID';
        return row;
      })(),
    ];
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };

    const result = await previewRefundAdjustmentEligibility({ db: db as never });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary).toEqual(expect.objectContaining({
      totalRefundLedgers: 3,
      createPendingAdjustment: 1,
      alreadyHasAdjustment: 1,
      vendorDebtRequired: 1,
      voidedSaleLedgerIgnored: 0,
    }));
    expect(db.financeLedgerEntry.findMany).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain('rawPayload');
    expect(JSON.stringify(result)).not.toContain('requestSnapshotJson');
    expect(JSON.stringify(result)).not.toContain('responseSnapshotJson');
  });

  it('filters by recommended action after classification', async () => {
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue([
          refundLedgerRow(),
          refundLedgerRow({
            id: 'fin-yalispor-refund-1002',
            refundAdjustments: [{ id: 'adjustment-2', status: 'PENDING' }],
          }),
        ]),
      },
    };

    const result = await previewRefundAdjustmentEligibility({
      db: db as never,
      recommendedAction: 'CREATE_PENDING_ADJUSTMENT',
    });

    expect(result.records).toHaveLength(1);
    expect(result.records[0].recommendedAction).toBe('CREATE_PENDING_ADJUSTMENT');
    expect(result.summary.createPendingAdjustment).toBe(1);
    expect(result.summary.alreadyHasAdjustment).toBe(0);
  });

  it('keeps multiple refunds for the same order separate by refund ledger id', async () => {
    const first = refundLedgerRow({
      id: 'fin-yalispor-refund-1001',
      amount: 1000,
    });
    const second = refundLedgerRow({
      id: 'fin-yalispor-refund-1002',
      amount: 500,
      refundEvidenceSnapshot: {
        refundRecordId: 'refund-record-1002',
        vendorAllocationId: 'allocation-1',
        historicalEconomicVendorId: 'yalispor',
        sourceShopifyRefundId: '1002',
      },
      vendorAllocation: {
        ...refundLedgerRow().vendorAllocation,
        refundRecords: [
          {
            id: 'refund-record-1002',
            sourceShopifyRefundId: '1002',
          },
        ],
      },
    });
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue([first, second]),
      },
    };

    const result = await previewRefundAdjustmentEligibility({ db: db as never });

    expect(result.summary.createPendingAdjustment).toBe(2);
    expect(result.records.map((record) => record.refundFinanceLedgerEntryId)).toEqual([
      'fin-yalispor-refund-1001',
      'fin-yalispor-refund-1002',
    ]);
    expect(result.records.map((record) => record.refundRecordId)).toEqual([
      'refund-record-1001',
      'refund-record-1002',
    ]);
  });

  it('backfills only CREATE_PENDING_ADJUSTMENT rows with pending adjustment records', async () => {
    const findManyRows = [
      refundLedgerRow(),
      (() => {
        const row = refundLedgerRow({ id: 'fin-yalispor-refund-1002' });
        row.vendorAllocation.financeEntries[0].payoutStatus = 'PAID';
        return row;
      })(),
    ];
    const adjustmentRow = {
      id: 'adjustment-1',
      refundRecordId: 'refund-record-1001',
      refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
      vendorId: 'yalispor',
      originalOrderId: 'order-1086',
      originalSettlementApprovalId: 'settlement-approval-1',
      originalSettlementApprovalLineId: 'settlement-line-1',
      originalSettlementCommissionInvoiceId: 'commission-invoice-1',
      status: 'PENDING',
      amountMinor: 88000,
      currencyCode: 'TRY',
      reason: 'Refund after invoiced settlement requires future settlement adjustment.',
      createdAt: new Date('2026-06-19T12:00:00.000Z'),
      updatedAt: new Date('2026-06-19T12:00:00.000Z'),
      appliedSettlementApprovalId: null,
      appliedSettlementApprovalLineId: null,
      blockedReason: null,
      createdBy: 'admin-user',
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{id:'yalispor'}]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      financeLedgerEntry: {
        findUnique: vi.fn().mockResolvedValue(refundLedgerRow()),
      },
      refundEvidenceSnapshot: {
        findUnique: vi.fn().mockResolvedValue({ refundRecordId: 'refund-record-1001' }),
      },
      settlementRefundAdjustment: {
        upsert: vi.fn().mockResolvedValue(adjustmentRow),
      },
    };
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue(findManyRows),
      },
      settlementRefundAdjustment: tx.settlementRefundAdjustment,
      $transaction: vi.fn((callback) => callback(tx)),
    };

    const result = await backfillPendingRefundAdjustments({
      db: db as never,
      createdBy: 'admin-user',
    });

    expect(result.writesPerformed).toBe(true);
    expect(result.summary).toEqual({
      eligible: 1,
      created: 1,
      alreadyExisting: 0,
      skipped: 1,
      failed: 0,
    });
    expect(result.createdRecords).toEqual([
      {
        id: 'adjustment-1',
        refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
        refundRecordId: 'refund-record-1001',
        vendorId: 'yalispor',
        status: 'pending',
      },
    ]);
    expect(tx.settlementRefundAdjustment.upsert).toHaveBeenCalledTimes(1);
    expect(tx.refundEvidenceSnapshot.findUnique).toHaveBeenCalledWith({
      where: { refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001' },
      select: { refundRecordId: true },
    });
    expect(tx.settlementRefundAdjustment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        status: 'PENDING',
        refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
      }),
    }));
  });

  it('rechecks snapshot authority inside confirmed backfill and fails closed when it disappears', async () => {
    const row = refundLedgerRow();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{id:'yalispor'}]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      financeLedgerEntry: { findUnique: vi.fn().mockResolvedValue({vendorId:'yalispor'}) },
      refundEvidenceSnapshot: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      settlementRefundAdjustment: { upsert: vi.fn() },
      vendorBalanceEvent: { create: vi.fn() },
    };
    const db = {
      financeLedgerEntry: { findMany: vi.fn().mockResolvedValue([row]) },
      refundEvidenceSnapshot: tx.refundEvidenceSnapshot,
      settlementRefundAdjustment: tx.settlementRefundAdjustment,
      $transaction: vi.fn((callback) => callback(tx)),
    };

    const result = await backfillPendingRefundAdjustments({ db: db as never });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary).toEqual({ eligible: 1, created: 0, alreadyExisting: 0, skipped: 1, failed: 1 });
    expect(result.skippedRecords[0].reason).toContain('no accepted evidence snapshot');
    expect(tx.refundEvidenceSnapshot.findUnique).toHaveBeenCalledTimes(1);
    expect(tx.financeLedgerEntry.findUnique).toHaveBeenCalledWith({where:{id:row.id},select:{vendorId:true}});
    expect(tx.settlementRefundAdjustment.upsert).not.toHaveBeenCalled();
    expect(tx.refundEvidenceSnapshot.create).not.toHaveBeenCalled();
    expect(tx.vendorBalanceEvent.create).not.toHaveBeenCalled();
    expect(row.refundEvidenceSnapshot).toEqual({
      refundRecordId: 'refund-record-1001',
      vendorAllocationId: 'allocation-1',
      historicalEconomicVendorId: 'yalispor',
      sourceShopifyRefundId: '1001',
    });
  });

  it('creates adjustment using active sale ledger while ignoring voided sale ledger rows', async () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries = [
      {
        ...row.vendorAllocation.financeEntries[0],
        id: 'voided-sale-ledger-1',
        vendorId: 'old-vendor',
        voidedAt: new Date('2026-06-21T10:00:00.000Z'),
        commissionPercentSnapshot: 99,
        commissionVatPercentSnapshot: 99,
        settlementApprovalLines: [],
      },
      row.vendorAllocation.financeEntries[0],
    ];
    const tx = {
      financeLedgerEntry: {
        findUnique: vi.fn().mockResolvedValue(row),
      },
      settlementRefundAdjustment: {
        upsert: vi.fn().mockResolvedValue({
          id: 'adjustment-1',
          refundRecordId: 'refund-record-1001',
          refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
          vendorId: 'yalispor',
          originalOrderId: 'order-1086',
          originalSettlementApprovalId: 'settlement-approval-1',
          originalSettlementApprovalLineId: 'settlement-line-1',
          originalSettlementCommissionInvoiceId: 'commission-invoice-1',
          status: 'PENDING',
          amountMinor: 88000,
          originalAmountMinor: 88000,
          appliedAmountMinor: 0,
          remainingAmountMinor: 88000,
          currencyCode: 'TRY',
          reason: 'Refund after invoiced settlement requires future settlement adjustment.',
          createdAt: new Date('2026-06-19T12:00:00.000Z'),
          updatedAt: new Date('2026-06-19T12:00:00.000Z'),
          appliedSettlementApprovalId: null,
          appliedSettlementApprovalLineId: null,
          blockedReason: null,
          createdBy: 'admin-user',
        }),
      },
    };

    const result = await createSettlementRefundAdjustmentForRefundLedger(tx as never, {
      refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
      refundRecordId: 'refund-record-1001',
      createdBy: 'admin-user',
    });

    expect(result?.id).toBe('adjustment-1');
    expect(tx.settlementRefundAdjustment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        amountMinor: 88000,
        originalSettlementApprovalLineId: 'settlement-line-1',
      }),
    }));
  });

  it('does not create adjustment when active sale ledger ownership is ambiguous or mismatched', async () => {
    const multipleActive = refundLedgerRow();
    multipleActive.vendorAllocation.financeEntries.push({
      ...multipleActive.vendorAllocation.financeEntries[0],
      id: 'sale-ledger-2',
    });
    const mismatch = refundLedgerRow({ vendorId: 'sporjinal' });
    const noActive = refundLedgerRow();
    noActive.vendorAllocation.financeEntries[0].voidedAt = new Date('2026-06-21T10:00:00.000Z');
    const tx = {
      financeLedgerEntry: {
        findUnique: vi.fn()
          .mockResolvedValueOnce(multipleActive)
          .mockResolvedValueOnce(mismatch)
          .mockResolvedValueOnce(noActive),
      },
      settlementRefundAdjustment: {
        upsert: vi.fn(),
      },
    };

    await expect(createSettlementRefundAdjustmentForRefundLedger(tx as never, {
      refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
      refundRecordId: 'refund-record-1001',
    })).resolves.toBeNull();
    await expect(createSettlementRefundAdjustmentForRefundLedger(tx as never, {
      refundFinanceLedgerEntryId: 'fin-sporjinal-refund-1001',
      refundRecordId: 'refund-record-1001',
    })).resolves.toBeNull();
    await expect(createSettlementRefundAdjustmentForRefundLedger(tx as never, {
      refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
      refundRecordId: 'refund-record-1001',
    })).resolves.toBeNull();

    expect(tx.settlementRefundAdjustment.upsert).not.toHaveBeenCalled();
  });

  it('reports already existing adjustments without creating new rows', async () => {
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue([
          refundLedgerRow({
            refundEvidenceSnapshot: null,
            refundAdjustments: [{ id: 'adjustment-2', status: 'PENDING' }],
          }),
        ]),
      },
      settlementRefundAdjustment: {
        upsert: vi.fn(),
      },
      $transaction: vi.fn(),
    };

    const result = await backfillPendingRefundAdjustments({ db: db as never });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary).toEqual({
      eligible: 0,
      created: 0,
      alreadyExisting: 1,
      skipped: 1,
      failed: 0,
    });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.settlementRefundAdjustment.upsert).not.toHaveBeenCalled();
  });

  it('returns writesPerformed false when no eligible records exist', async () => {
    const row = refundLedgerRow();
    row.vendorAllocation.financeEntries = [];
    const db = {
      financeLedgerEntry: {
        findMany: vi.fn().mockResolvedValue([row]),
      },
      settlementRefundAdjustment: {
        upsert: vi.fn(),
      },
      $transaction: vi.fn(),
    };

    const result = await backfillPendingRefundAdjustments({ db: db as never });

    expect(result.writesPerformed).toBe(false);
    expect(result.summary.created).toBe(0);
    expect(result.summary.skipped).toBe(1);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('previews pending adjustment application without writing or changing settlement totals', async () => {
    const db = {
      settlementRefundAdjustment: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'adjustment-1',
            originalOrderId: 'order-1086',
            refundRecordId: 'refund-record-1001',
            refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
            originalSettlementApprovalId: 'settlement-approval-1',
            originalSettlementCommissionInvoiceId: 'commission-invoice-1',
            amountMinor: 88000,
            originalAmountMinor: 88000,
            appliedAmountMinor: 0,
            remainingAmountMinor: 88000,
            status: 'PENDING',
            currencyCode: 'TRY',
            reason: 'Refund after invoiced settlement requires future settlement adjustment.',
          },
          {
            id: 'adjustment-2',
            originalOrderId: 'order-1087',
            refundRecordId: 'refund-record-1002',
            refundFinanceLedgerEntryId: 'fin-yalispor-refund-1002',
            originalSettlementApprovalId: null,
            originalSettlementCommissionInvoiceId: null,
            amountMinor: 12000,
            originalAmountMinor: 20000,
            appliedAmountMinor: 8000,
            remainingAmountMinor: 12000,
            status: 'PARTIALLY_APPLIED',
            currencyCode: 'TRY',
            reason: 'Refund after approved settlement requires future settlement adjustment.',
          },
        ]),
      },
    };

    const result = await previewPendingRefundAdjustmentApplication({
      db: db as never,
      vendorId: 'yalispor',
      currencyCode: 'TRY',
      currentCandidateNetPayableMinor: 150000,
    });

    expect(result.writesPerformed).toBe(false);
    expect(result.pendingAdjustmentCount).toBe(2);
    expect(result.pendingAdjustmentTotalMinor).toBe(100000);
    expect(result.netAfterPendingRefundAdjustmentsMinor).toBe(50000);
    expect(result.records[0]).toEqual(expect.objectContaining({
      adjustmentId: 'adjustment-1',
      previewImpactMinor: 88000,
      originalSettlementCommissionInvoiceId: 'commission-invoice-1',
    }));
    expect(db.settlementRefundAdjustment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        vendorId: 'yalispor',
        status: {
          in: ['PENDING', 'PARTIALLY_APPLIED'],
        },
        remainingAmountMinor: { gt: 0 },
        currencyCode: 'TRY',
      }),
    }));
    expect(JSON.stringify(result)).not.toContain('requestSnapshotJson');
    expect(JSON.stringify(result)).not.toContain('responseSnapshotJson');
  });

  it('reports application preview exclusions for currency mismatch and terminal statuses', async () => {
    const db = {
      settlementRefundAdjustment: {
        findMany: vi.fn()
          .mockResolvedValueOnce([
            {
              id: 'adjustment-try',
              originalOrderId: 'order-1086',
              refundRecordId: 'refund-record-1001',
              refundFinanceLedgerEntryId: 'fin-yalispor-refund-1001',
              originalSettlementApprovalId: null,
              originalSettlementCommissionInvoiceId: null,
              amountMinor: 10000,
              originalAmountMinor: 10000,
              appliedAmountMinor: 0,
              remainingAmountMinor: 10000,
              status: 'PENDING',
              currencyCode: 'TRY',
              reason: 'Eligible adjustment.',
            },
          ])
          .mockResolvedValueOnce([
            { status: 'PENDING', amountMinor: 10000, remainingAmountMinor: 10000, currencyCode: 'TRY' },
            { status: 'PENDING', amountMinor: 10000, remainingAmountMinor: 10000, currencyCode: 'USD' },
            { status: 'PENDING', amountMinor: 0, remainingAmountMinor: 0, currencyCode: 'TRY' },
            { status: 'APPLIED', amountMinor: 10000, remainingAmountMinor: 0, currencyCode: 'TRY' },
            { status: 'BLOCKED', amountMinor: 10000, remainingAmountMinor: 10000, currencyCode: 'TRY' },
            { status: 'CANCELLED', amountMinor: 10000, remainingAmountMinor: 10000, currencyCode: 'TRY' },
            { status: 'PARTIALLY_APPLIED', amountMinor: 20000, remainingAmountMinor: 5000, currencyCode: 'TRY' },
          ]),
      },
    };

    const result = await previewPendingRefundAdjustmentApplication({
      db: db as never,
      vendorId: 'yalispor',
      currencyCode: 'TRY',
    });

    expect(result.diagnosticExclusions).toEqual({
      eligiblePending: 1,
      partiallyApplied: 1,
      currencyMismatch: 1,
      zeroOrInvalidAmount: 1,
      alreadyApplied: 1,
      blocked: 1,
      cancelled: 1,
    });
    expect(result.notes).toEqual(expect.arrayContaining([
      'Currency mismatches are excluded; Sporgym does not convert adjustment currencies.',
      'Already applied, blocked, cancelled, and zero-remaining adjustments are excluded from settlement draft application.',
    ]));
  });

  it('uses pending-positive vendor and currency filters for adjustment application preview', async () => {
    const db = {
      settlementRefundAdjustment: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const result = await previewPendingRefundAdjustmentApplication({
      db: db as never,
      vendorId: 'sporjinal',
      currencyCode: 'TRY',
      currentCandidateNetPayableMinor: 0,
      limit: 25,
    });

    expect(result.pendingAdjustmentCount).toBe(0);
    expect(result.pendingAdjustmentTotalMinor).toBe(0);
    expect(result.netAfterPendingRefundAdjustmentsMinor).toBe(0);
    const [financialQuery, diagnosticQuery] = db.settlementRefundAdjustment.findMany.mock.calls.map(([query]) => query);
    expect(financialQuery).not.toHaveProperty('take');
    expect(financialQuery).not.toHaveProperty('skip');
    expect(financialQuery).toEqual(expect.objectContaining({
      orderBy: { createdAt: 'asc' },
      where: {
        vendorId: 'sporjinal',
        status: {
          in: ['PENDING', 'PARTIALLY_APPLIED'],
        },
        remainingAmountMinor: { gt: 0 },
        currencyCode: 'TRY',
      },
    }));
    expect(diagnosticQuery).toEqual(expect.objectContaining({ take: 25, where: { vendorId: 'sporjinal' } }));
  });

  it('R01A keeps complete financial aggregates even when the diagnostic sample limit is one', async () => {
    const records = Array.from({ length: 151 }, (_, index) => ({
      id: `authority-${index}`, originalOrderId: `order-${index}`,
      refundRecordId: `refund-${index}`, refundFinanceLedgerEntryId: `ledger-${index}`,
      originalSettlementApprovalId: null, originalSettlementCommissionInvoiceId: null,
      amountMinor: 10000, originalAmountMinor: 10000, appliedAmountMinor: 0,
      remainingAmountMinor: 10000, status: 'PENDING', currencyCode: 'TRY', reason: 'Existing pending authority',
    }));
    const findMany = vi.fn().mockResolvedValueOnce(records).mockResolvedValueOnce(records.slice(0, 1));
    const result = await previewPendingRefundAdjustmentApplication({
      vendorId: 'own', currencyCode: 'TRY', currentCandidateNetPayableMinor: 2000000,
      limit: 1, db: { settlementRefundAdjustment: { findMany } } as never,
    });
    expect(result.pendingAdjustmentCount).toBe(151);
    expect(result.pendingAdjustmentTotalMinor).toBe(1510000);
    expect(result.netAfterPendingRefundAdjustmentsMinor).toBe(490000);
    expect(result.records.map(record => record.adjustmentId)).toEqual(records.map(record => record.id));
    expect(findMany.mock.calls[0][0]).not.toHaveProperty('take');
    expect(findMany.mock.calls[1][0]).toMatchObject({ take: 1 });
    expect(result.diagnosticExclusions.eligiblePending).toBe(1);
    expect(result.writesPerformed).toBe(false);
  });
});


describe('R04E2 read-only query validation', () => {
  it('rejects malformed or out-of-scope opt-in input before querying', async () => {
    for (const query of [
      { pagination: 'cursor', limit: '0' }, { pagination: 'cursor', limit: '251' },
      { pagination: 'cursor', limit: '1.2' }, { pagination: 'cursor', offset: '250' },
      { pagination: 'cursor', cursor: 'bad!' }, { pagination: 'cursor', recommendedAction: 'INVENTED' },
      { pagination: 'cursor', refundFinanceLedgerEntryId: 'ledger', cursor: 'opaque' },
    ]) await expect(discoverRefundAdjustmentEligibility('actor', query)).rejects.toThrow('Invalid diagnostic');
  });
});


describe('R04E4 exact-ledger transactional selection', () => {
  it('coordinates the requested Vendor before exact unbounded lookup and skips current ineligible authority', async () => {
    let coordinated = false;
    const row = refundLedgerRow({ refundEvidenceSnapshot: null });
    const findMany = vi.fn(async (query: any) => {
      expect(coordinated).toBe(true);
      expect(query.where).toMatchObject({ id: row.id, vendorId: 'yalispor', entryType: 'refund' });
      expect(query).not.toHaveProperty('take');
      return [row];
    });
    const upsert = vi.fn();
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: 'yalispor' }]),
      $executeRaw: vi.fn(async () => { coordinated = true; return 1; }),
      financeLedgerEntry: { findMany }, settlementRefundAdjustment: { upsert } };
    const transaction = vi.fn(async (callback: any) => callback(tx));
    const result = await backfillExactRefundAdjustment({ vendorId: 'yalispor', refundFinanceLedgerEntryId: row.id,
      createdBy: 'admin', db: { $transaction: transaction } as never });
    expect(result.summary).toEqual({ eligible: 0, created: 0, alreadyExisting: 0, skipped: 1, failed: 0 });
    expect(result.exactTarget).toEqual({ vendorId: 'yalispor', refundFinanceLedgerEntryId: row.id, inspected: 1, writerAttempted: false });
    expect(result.skippedRecords[0].recommendedAction).toBe('UNKNOWN');expect(upsert).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);expect(transaction.mock.calls[0]).toHaveLength(1);
  });
  it('rejects absent targets without querying another window', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: 'own' }]), $executeRaw: vi.fn().mockResolvedValue(1), financeLedgerEntry: { findMany } };
    await expect(backfillExactRefundAdjustment({ vendorId: 'own', refundFinanceLedgerEntryId: 'absent', createdBy: 'admin',
      db: { $transaction: async (cb: any) => cb(tx) } as never })).rejects.toMatchObject({ statusCode: 404 });
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
