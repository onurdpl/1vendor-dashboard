import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  settlementApproval: {findMany: vi.fn()},
  payoutBatch: {
    findFirst: vi.fn(),
  },
  financeLedgerEntry: {
    findMany: vi.fn(),
  },
  vendorFinancialProfile: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  vendorProfileAuditLog: {
    createMany: vi.fn(),
  },
  vendorBalanceEvent: {
    findMany: vi.fn(),
  },
  financialCorrectionCreditSettlementLine: {
    findMany: vi.fn(),
  },
}));

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../backend/src/modules/finance/settlement-payment.service.js',()=>({
  readSettlementPaymentRestrictionInTransaction:vi.fn(async()=>({restricted:false,reason:null})),
}));

const { getVendorFinanceDashboard, getVendorFinanceSummary, getVendorFinancialProfile, getAdminVendorFinancialProfile, upsertVendorFinancialProfile } = await import(
  '../backend/src/modules/finance/finance.service.js'
);

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

type SplitEventFixture = {
  id: string;
  sourceAllocationId: string;
  childAllocationId: string;
  reason: string;
  createdAt: Date;
  sourceFinanceLedgerEntryId: string | null;
  remainingFinanceLedgerEntryId: string | null;
  childFinanceLedgerEntryId: string | null;
};

type LedgerFixture = {
  id: string;
  entryType: string;
  amount: number;
  payoutStatus: string;
  description: string;
  createdAt: Date;
  commissionPercentSnapshot: number | null;
  commissionVatPercentSnapshot: number | null;
  deductShippingEnabledSnapshot: boolean | null;
  shippingModeSnapshot: string | null;
  fixedShippingFeeSnapshot: number | null;
  shippingCostSnapshot?: number | null;
  shippingVatAmountSnapshot?: number | null;
  shippingCostSourceSnapshot?: string | null;
  shippingCostProviderSnapshot?: string | null;
  settlementDelayDaysSnapshot: number;
  settlementStatus: string;
  settlementEligibleAt: Date | null;
  accruedAt: Date | null;
  payableAt: Date | null;
  settledAt: Date | null;
  settlementHoldReason: string | null;
  voidedAt?: Date | null;
  voidReason?: string | null;
  supersededByLedgerId?: string | null;
  sourceAllocationSplitEvents?: SplitEventFixture[];
  remainingAllocationSplitEvents?: SplitEventFixture[];
  childAllocationSplitEvents?: SplitEventFixture[];
  settlementApprovalLines?: Array<{
    settlementApproval: {
      id: string;
      status: string;
      commissionInvoices?: Array<{
        id: string;
        status: string;
        invoiceNo?: string | null;
        providerUuid?: string | null;
      }>;
    };
  }>;
  payoutBatchLines?: Array<unknown>;
  vendorAllocation: {
    id: string;
    outboundMethodSnapshot: string | null;
    outboundIntegrationProviderSnapshot: string | null;
    deliveredObservation: {
      vendorAllocationId: string;
      outboundMethod: string;
      outboundIntegrationProvider: string | null;
      firstObservedDeliveredAt: Date;
    } | null;
    allocationStatus: string;
    fulfillmentStatus: string;
    shippingStatus: string;
    fulfillment: { fulfilledAt: Date | null; shipmentUpdatedAt: Date | null };
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber: string;
    returnRecords: Array<{ id: string }>;
    refundRecords: Array<{ id: string; sourceShopifyRefundId: string; amount?: number }>;
    financeEntries?: Array<Record<string, unknown>>;
  } | null;
};

function buildSaleFixture(input: {
  id: string;
  amount: number;
  orderId: string;
  orderNumber: string;
  commissionPercentSnapshot: number;
  commissionVatPercentSnapshot: number;
  createdAt: string;
	  fulfilled?: boolean;
	  deliveredAt?: string | null;
	  settlementDelayDaysSnapshot?: number;
	  refundRecords?: Array<{ id: string; sourceShopifyRefundId: string; amount?: number }>;
	  allocationStatus?: string;
	  voidedAt?: Date | null;
	  voidReason?: string | null;
	  supersededByLedgerId?: string | null;
	  sourceAllocationSplitEvents?: SplitEventFixture[];
	  remainingAllocationSplitEvents?: SplitEventFixture[];
	  childAllocationSplitEvents?: SplitEventFixture[];
	}): LedgerFixture {
  const createdAt = new Date(input.createdAt);
  const fulfilled = input.fulfilled ?? true;
  const deliveredAt =
    input.deliveredAt === undefined
      ? fulfilled
        ? new Date('2026-05-10T10:00:00.000Z')
        : null
      : input.deliveredAt
        ? new Date(input.deliveredAt)
        : null;
  const settlementDelayDaysSnapshot = input.settlementDelayDaysSnapshot ?? 21;
  const eligibleAt = fulfilled && deliveredAt ? addDays(deliveredAt, settlementDelayDaysSnapshot) : null;
  const allocationId = `alloc-${input.orderId}`;
  const refundRecords = input.refundRecords ?? [];
  const financeEntries = [
    { id: input.id, vendorId: 'sporjinal', entryType: 'sale', payoutStatus: 'PENDING',
      settlementStatus: 'PAYABLE', settlementApprovalLines: [], payoutBatchLines: [] },
    ...refundRecords.map((record, index) => {
      const refundLedgerId = `refund-ledger-${input.id}-${index}`;
      return {
        id: refundLedgerId, vendorId: 'sporjinal', entryType: 'refund', payoutStatus: 'PENDING',
        settlementStatus: 'PARTIALLY_REFUNDED', settlementApprovalLines: [], payoutBatchLines: [],
        refundAdjustments: [],
        refundEvidenceSnapshot: {
          refundFinanceLedgerEntryId: refundLedgerId,
          refundRecordId: record.id,
          sourceShopifyRefundId: record.sourceShopifyRefundId,
          vendorAllocationId: allocationId,
          historicalEconomicVendorId: 'sporjinal',
          historicalSaleFinanceLedgerEntryId: input.id,
        },
      };
    }),
  ];
  return {
    id: input.id,
    entryType: 'sale',
    amount: input.amount,
    payoutStatus: 'PENDING',
    description: `Shopify order sale recorded ${input.orderNumber}`,
    createdAt,
    commissionPercentSnapshot: input.commissionPercentSnapshot,
    commissionVatPercentSnapshot: input.commissionVatPercentSnapshot,
    deductShippingEnabledSnapshot: true,
    shippingModeSnapshot: 'EXTERNAL_PROVIDER',
    fixedShippingFeeSnapshot: 88,
    shippingCostSnapshot: null,
    shippingVatAmountSnapshot: null,
    shippingCostSourceSnapshot: null,
    shippingCostProviderSnapshot: null,
    settlementDelayDaysSnapshot,
    settlementStatus: fulfilled ? 'PAYABLE' : 'ACCRUING',
    settlementEligibleAt: eligibleAt,
    accruedAt: createdAt,
    payableAt: eligibleAt,
    settledAt: null,
    settlementHoldReason: null,
    voidedAt: input.voidedAt ?? null,
    voidReason: input.voidReason ?? null,
    supersededByLedgerId: input.supersededByLedgerId ?? null,
    sourceAllocationSplitEvents: input.sourceAllocationSplitEvents ?? [],
    remainingAllocationSplitEvents: input.remainingAllocationSplitEvents ?? [],
    childAllocationSplitEvents: input.childAllocationSplitEvents ?? [],
	    vendorAllocation: {
	      id: allocationId,
	      outboundMethodSnapshot: 'KARGONOMI',
	      outboundIntegrationProviderSnapshot: null,
	      deliveredObservation: deliveredAt ? {
	        vendorAllocationId: allocationId,
	        outboundMethod: 'KARGONOMI',
	        outboundIntegrationProvider: null,
	        firstObservedDeliveredAt: deliveredAt,
	      } : null,
	      allocationStatus: input.allocationStatus ?? 'ACTIVE',
      fulfillmentStatus: fulfilled ? 'Fulfilled' : 'Pending',
      shippingStatus: fulfilled ? 'Delivered' : 'Awaiting Shipment',
      fulfillment: {
        fulfilledAt: fulfilled ? createdAt : null,
        shipmentUpdatedAt: deliveredAt,
      },
      sourceShopifyOrderId: input.orderId,
      sourceShopifyOrderNumber: input.orderNumber,
      returnRecords: [],
      refundRecords,
      financeEntries,
    },
  };
}

describe('persisted vendor finance calculations', () => {
  let activeProfile: {
    id: string;
    vendorId: string;
    commissionPercent: number;
    commissionVatPercent: number;
    deductShippingEnabled: boolean;
    shippingMode: string;
    fixedShippingFee: number | null;
    settlementDelayDays: number;
    active: boolean;
  } | null;
  let ledgerRows: LedgerFixture[];

  beforeEach(() => {
    activeProfile = null;
    ledgerRows = [
      buildSaleFixture({
        id: 'fin-sporjinal-sale-7616676626769',
        amount: 3399,
        orderId: '7616676626769',
        orderNumber: '#1023',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 0,
        createdAt: '2026-05-13T10:30:00.000Z',
      }),
      {
        id: 'fin-sporjinal-refund-1074189959505',
        entryType: 'refund',
        amount: 100,
        payoutStatus: 'RECORDED',
        description: 'Shopify refund recorded',
        createdAt: new Date('2026-05-13T11:00:00.000Z'),
        commissionPercentSnapshot: null,
        commissionVatPercentSnapshot: null,
        deductShippingEnabledSnapshot: null,
        shippingModeSnapshot: null,
        fixedShippingFeeSnapshot: null,
        shippingCostSnapshot: null,
        shippingVatAmountSnapshot: null,
        shippingCostSourceSnapshot: null,
        shippingCostProviderSnapshot: null,
        settlementDelayDaysSnapshot: 21,
        settlementStatus: 'PARTIALLY_REFUNDED',
        settlementEligibleAt: null,
        accruedAt: null,
        payableAt: null,
        settledAt: null,
        settlementHoldReason: null,
        vendorAllocation: {
          id: 'alloc-refund',
          outboundMethodSnapshot: null,
          outboundIntegrationProviderSnapshot: null,
          deliveredObservation: null,
          allocationStatus: 'ACTIVE',
          fulfillmentStatus: 'Fulfilled',
          shippingStatus: 'Delivered',
          fulfillment: {
            fulfilledAt: new Date('2026-05-13T10:00:00.000Z'),
            shipmentUpdatedAt: new Date('2026-05-10T10:00:00.000Z'),
          },
          sourceShopifyOrderId: 'refund-order',
          sourceShopifyOrderNumber: '#1018',
          returnRecords: [],
          refundRecords: [{ id: 'refund-record-1018', sourceShopifyRefundId: 'refund-1018', amount: 100 }],
          financeEntries: [
            { id: 'historical-sale-1018', vendorId: 'sporjinal', entryType: 'sale',
              payoutStatus: 'PENDING', settlementStatus: 'PAYABLE', settlementApprovalLines: [], payoutBatchLines: [] },
            { id: 'fin-sporjinal-refund-1074189959505', vendorId: 'sporjinal', entryType: 'refund',
              payoutStatus: 'RECORDED', settlementStatus: 'PARTIALLY_REFUNDED',
              settlementApprovalLines: [], payoutBatchLines: [], refundAdjustments: [],
              refundEvidenceSnapshot: {
                refundFinanceLedgerEntryId: 'fin-sporjinal-refund-1074189959505',
                refundRecordId: 'refund-record-1018', sourceShopifyRefundId: 'refund-1018',
                vendorAllocationId: 'alloc-refund', historicalEconomicVendorId: 'sporjinal',
                historicalSaleFinanceLedgerEntryId: 'historical-sale-1018',
              } },
          ],
        },
      },
    ];
    prismaMock.settlementApproval.findMany.mockReset();
    prismaMock.settlementApproval.findMany.mockResolvedValue([]);
    prismaMock.financeLedgerEntry.findMany.mockReset();
    prismaMock.payoutBatch.findFirst.mockReset();
    prismaMock.vendorFinancialProfile.findFirst.mockReset();
    prismaMock.vendorFinancialProfile.findUnique.mockReset();
    prismaMock.vendorFinancialProfile.upsert.mockReset();
    prismaMock.vendorProfileAuditLog.createMany.mockReset();
    prismaMock.vendorProfileAuditLog.createMany.mockResolvedValue({ count: 0 });
    prismaMock.vendorBalanceEvent.findMany.mockReset();
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionCreditSettlementLine.findMany.mockReset();
    prismaMock.financialCorrectionCreditSettlementLine.findMany.mockResolvedValue([]);

    prismaMock.payoutBatch.findFirst.mockResolvedValue(null);
    prismaMock.vendorFinancialProfile.findFirst.mockImplementation(async (args?: { where?: { active?: boolean } }) =>
      args?.where?.active && !activeProfile?.active ? null : activeProfile);
    prismaMock.vendorFinancialProfile.findUnique.mockImplementation(async () => activeProfile);
    prismaMock.vendorFinancialProfile.upsert.mockImplementation(async ({ create, update }) => {
      const next = activeProfile ? update : create;
      activeProfile = {
        id: activeProfile?.id ?? 'profile-sporjinal',
        vendorId: next.vendorId ?? 'sporjinal',
        commissionPercent: Number(next.commissionPercent),
        commissionVatPercent: Number(next.commissionVatPercent),
        deductShippingEnabled: Boolean(next.deductShippingEnabled),
        shippingMode: String(next.shippingMode),
        fixedShippingFee: next.fixedShippingFee === null ? null : Number(next.fixedShippingFee),
        settlementDelayDays:
          next.settlementDelayDays === undefined ? activeProfile?.settlementDelayDays ?? 21 : Number(next.settlementDelayDays),
        active: next.active === undefined ? activeProfile?.active ?? true : Boolean(next.active),
      };
      return activeProfile;
    });
    prismaMock.financeLedgerEntry.findMany.mockImplementation(async (args: { select?: unknown; where?: { voidedAt?: Date | null } }) => {
      const matchingRows =
        args.where && 'voidedAt' in args.where && args.where.voidedAt === null
          ? ledgerRows.filter((row) => row.voidedAt === null || row.voidedAt === undefined)
          : ledgerRows;
      if (args.select) {
        return matchingRows.map((row) => ({
          id: row.id,
          entryType: row.entryType,
          amount: row.amount,
          payoutStatus: row.payoutStatus,
          description: row.description,
          commissionPercentSnapshot: row.commissionPercentSnapshot,
          commissionVatPercentSnapshot: row.commissionVatPercentSnapshot,
          deductShippingEnabledSnapshot: row.deductShippingEnabledSnapshot,
          shippingModeSnapshot: row.shippingModeSnapshot,
          fixedShippingFeeSnapshot: row.fixedShippingFeeSnapshot,
          shippingCostSnapshot: row.shippingCostSnapshot,
          shippingVatAmountSnapshot: row.shippingVatAmountSnapshot,
          shippingCostSourceSnapshot: row.shippingCostSourceSnapshot,
          shippingCostProviderSnapshot: row.shippingCostProviderSnapshot,
          settlementDelayDaysSnapshot: row.settlementDelayDaysSnapshot,
          settlementStatus: row.settlementStatus,
          settlementEligibleAt: row.settlementEligibleAt,
          accruedAt: row.accruedAt,
          payableAt: row.payableAt,
          settledAt: row.settledAt,
          settlementHoldReason: row.settlementHoldReason,
          createdAt: row.createdAt,
          vendorAllocation: row.vendorAllocation
            ? {
                sourceShopifyOrderId: row.vendorAllocation.sourceShopifyOrderId,
                sourceShopifyOrderNumber: row.vendorAllocation.sourceShopifyOrderNumber,
                id: row.vendorAllocation.id,
                allocationStatus: row.vendorAllocation.allocationStatus,
                fulfillmentStatus: row.vendorAllocation.fulfillmentStatus,
                shippingStatus: row.vendorAllocation.shippingStatus,
                outboundMethodSnapshot: row.vendorAllocation.outboundMethodSnapshot,
                outboundIntegrationProviderSnapshot: row.vendorAllocation.outboundIntegrationProviderSnapshot,
                deliveredObservation: row.vendorAllocation.deliveredObservation,
                fulfillment: row.vendorAllocation.fulfillment,
                returnRecords: row.vendorAllocation.returnRecords,
                refundRecords: row.vendorAllocation.refundRecords,
                financeEntries: row.vendorAllocation.financeEntries,
              }
            : null,
          payoutBatchLines: row.payoutBatchLines ?? [],
          settlementApprovalLines: row.settlementApprovalLines ?? [],
          sourceAllocationSplitEvents: row.sourceAllocationSplitEvents ?? [],
          remainingAllocationSplitEvents: row.remainingAllocationSplitEvents ?? [],
          childAllocationSplitEvents: row.childAllocationSplitEvents ?? [],
        }));
      }

      return matchingRows;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('separates inactive Admin reads from the vendor default view and preserves inactive ordinary saves', async () => {
    activeProfile = {
      id: 'profile-sporjinal', vendorId: 'sporjinal', commissionPercent: 17,
      commissionVatPercent: 8, deductShippingEnabled: false, shippingMode: 'DISABLED',
      fixedShippingFee: null, settlementDelayDays: 35, active: false,
    };

    expect(await getVendorFinancialProfile('sporjinal')).toMatchObject({ active: true, source: 'default' });
    expect(await getAdminVendorFinancialProfile('sporjinal')).toMatchObject({
      active: false, source: 'configured', commissionPercent: '17.00', settlementDelayDays: 35,
    });

    await upsertVendorFinancialProfile('sporjinal', { settlementDelayDays: 28 });
    expect(activeProfile).toMatchObject({ active: false, commissionPercent: 17, settlementDelayDays: 28 });
    expect(prismaMock.vendorFinancialProfile.upsert.mock.lastCall?.[0].update).not.toHaveProperty('active');

    await upsertVendorFinancialProfile('sporjinal', {});
    expect(activeProfile).toMatchObject({ active: false, commissionPercent: 17, settlementDelayDays: 28 });
  });

  it('preserves active updates, new-profile defaults and explicit Admin active input', async () => {
    const created = await upsertVendorFinancialProfile('sporjinal', { commissionPercent: 12 });
    expect(created).toMatchObject({ active: true, source: 'configured' });
    expect(prismaMock.vendorFinancialProfile.upsert.mock.lastCall?.[0].create.active).toBe(true);

    await upsertVendorFinancialProfile('sporjinal', { settlementDelayDays: 14 });
    expect(activeProfile?.active).toBe(true);
    expect(prismaMock.vendorFinancialProfile.upsert.mock.lastCall?.[0].update).not.toHaveProperty('active');

    await upsertVendorFinancialProfile('sporjinal', { active: false });
    expect(activeProfile?.active).toBe(false);
    await upsertVendorFinancialProfile('sporjinal', { active: true });
    expect(activeProfile?.active).toBe(true);
  });

  it('keeps existing sale rows on their profile snapshot after admin profile updates', async () => {
    await upsertVendorFinancialProfile('sporjinal', {
      commissionPercent: 15,
      commissionVatPercent: 18,
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: 88,
    });

    expect(prismaMock.vendorProfileAuditLog.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          vendorId: 'sporjinal',
          section: 'finance_policy',
          fieldName: 'commissionPercent',
          snapshotImpact: 'FUTURE_LEDGER_ROWS_ONLY',
        }),
        expect.objectContaining({
          vendorId: 'sporjinal',
          section: 'finance_policy',
          fieldName: 'fixedShippingFee',
          snapshotImpact: 'FUTURE_LEDGER_ROWS_ONLY',
        }),
      ]),
    });

    const dashboard = await getVendorFinanceDashboard('sporjinal');
    const historicalSale = dashboard.records.find((record) => record.id === 'fin-sporjinal-sale-7616676626769');

    expect(dashboard.profile).toMatchObject({
      commissionPercent: '15.00',
      commissionVatPercent: '18.00',
      source: 'configured',
    });
    expect(historicalSale?.payoutCalculation).toMatchObject({
      grossAmount: '3399.00',
      commission: '339.90',
      commissionVat: '0.00',
      shippingDeduction: '0.00',
      estimatedPayout: '3059.10',
      profileSource: 'snapshot',
      commissionPercent: '10.00',
      commissionVatPercent: '0.00',
    });
    expect(historicalSale?.settlement).toMatchObject({
      status: 'payable',
      payoutReady: true,
    });
  });

  it('projects refund-aware payout readiness deterministically before, at and after the frozen cutoff', async () => {
    ledgerRows = [buildSaleFixture({
      id: 'fin-refund-aware-delay-pending', amount: 1000,
      orderId: 'refund-aware-delay-pending', orderNumber: '#2020',
      commissionPercentSnapshot: 10, commissionVatPercentSnapshot: 20,
      createdAt: '2026-09-01T00:00:00.000Z',
      deliveredAt: '2026-09-01T00:00:00.000Z', settlementDelayDaysSnapshot: 21,
      refundRecords: [{ id: 'refund-aware', sourceShopifyRefundId: 'refund-aware', amount: 100 }],
    })];
    vi.useFakeTimers({ toFake: ['Date'] });

    vi.setSystemTime(new Date('2026-09-21T23:59:59.999Z'));
    const beforeCutoff = await getVendorFinanceDashboard('sporjinal');
    expect(beforeCutoff.records[0].settlement).toMatchObject({
      status: 'accruing',
      payoutReady: false,
      note: 'Accruing until delivery evidence and settlement delay are satisfied.',
    });

    vi.setSystemTime(new Date('2026-09-22T00:00:00.000Z'));
    const atCutoff = await getVendorFinanceDashboard('sporjinal');
    expect(atCutoff.records[0].settlement).toMatchObject({
      status: 'partially_refunded',
      payoutReady: true,
    });

    vi.setSystemTime(new Date('2026-09-22T00:00:00.001Z'));
    const afterCutoff = await getVendorFinanceDashboard('sporjinal');
    expect(afterCutoff.records[0].settlement).toMatchObject({
      status: 'partially_refunded',
      payoutReady: true,
    });
  });

	  it('excludes approved and invoiced settlement rows from settlement review while preserving payout eligibility', async () => {
    ledgerRows = [
      {
        ...buildSaleFixture({
          id: 'fin-yalispor-sale-1087',
          amount: 7598,
          orderId: 'gid://shopify/Order/1087',
          orderNumber: '#1087',
          commissionPercentSnapshot: 10,
          commissionVatPercentSnapshot: 20,
          createdAt: '2026-06-18T10:30:00.000Z',
          settlementDelayDaysSnapshot: 0,
          deliveredAt: '2026-06-18T10:45:00.000Z',
        }),
        settlementApprovalLines: [
          {
            settlementApproval: {
              id: 'approval-1087',
              status: 'APPROVED',
              commissionInvoices: [
                {
                  id: 'commission-invoice-1087',
                  status: 'CREATED',
                  invoiceNo: 'REE2026000000068',
                  providerUuid: '82691C7B-28D6-4E30-95C9-C0658E90F090',
                },
              ],
            },
          },
        ],
      },
    ];

    prismaMock.settlementApproval.findMany.mockResolvedValue([{
      id:'approval-1087',netPayableMinor:668624,monetaryCalculation:null,lines:[],correctionCreditLines:[],
    }]);
    const dashboard = await getVendorFinanceDashboard('yalispor');
    const record = dashboard.records[0];

    expect(record.settlement).toMatchObject({
      status: 'payable',
      payoutReady: false,
      review: {
        approvalId: 'approval-1087',
        approvalStatus: 'approved',
        commissionInvoiceId: 'commission-invoice-1087',
        commissionInvoiceStatus: 'created',
        invoiceNo: 'REE2026000000068',
        providerUuid: '82691C7B-28D6-4E30-95C9-C0658E90F090',
      },
    });
    expect(record.settlement.note).toContain('Logo commission invoice has been created');
    expect(dashboard.summary.pendingReviewBalance).toBe('0.00');
    expect(dashboard.payoutBatchSummary).toMatchObject({
      eligibleRowCount: 1,
      eligibleNetAmount: '6686.24',
      blockedRowCount: 0,
    });
  });

  it('holds vendor-blocked sale rows out of payout eligibility while preserving estimate visibility', async () => {
    ledgerRows = [
      buildSaleFixture({
        id: 'fin-yalispor-sale-1095',
        amount: 7598,
        orderId: 'gid://shopify/Order/1095',
        orderNumber: '#1095',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 20,
        createdAt: '2026-06-18T10:30:00.000Z',
        settlementDelayDaysSnapshot: 0,
        deliveredAt: '2026-06-18T10:45:00.000Z',
        allocationStatus: 'VENDOR_BLOCKED',
      }),
    ];

    const dashboard = await getVendorFinanceDashboard('yalispor');
    const record = dashboard.records[0];

    expect(record.settlement).toMatchObject({
      status: 'held',
      payoutReady: false,
      holdReason: 'Vendor allocation is blocked and awaiting admin resolution.',
    });
    expect(dashboard.summary.payoutEstimate).toBe('6686.24');
    expect(dashboard.summary.heldBalance).toBe('6686.24');
    expect(dashboard.payoutBatchSummary).toMatchObject({
      eligibleRowCount: 0,
      eligibleNetAmount: '0.00',
      blockedRowCount: 1,
    });
  });

  it('excludes voided split source ledgers from finance dashboard rows and summary totals', async () => {
    const splitEvent = {
      id: 'split-1097',
      sourceAllocationId: 'alloc-source-1097',
      childAllocationId: 'alloc-child-1097',
      reason: 'OUT_OF_STOCK',
      createdAt: new Date('2026-06-20T08:55:00.000Z'),
      sourceFinanceLedgerEntryId: 'ledger-split-source-original',
      remainingFinanceLedgerEntryId: 'ledger-split-source-remaining',
      childFinanceLedgerEntryId: 'ledger-split-child',
    };
    ledgerRows = [
      buildSaleFixture({
        id: 'ledger-split-source-original',
        amount: 7152.5,
        orderId: 'gid://shopify/Order/1097',
        orderNumber: '#1097',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 20,
        createdAt: '2026-06-20T08:50:00.000Z',
        settlementDelayDaysSnapshot: 0,
        deliveredAt: '2026-06-20T08:50:00.000Z',
        voidedAt: new Date('2026-06-20T08:55:00.000Z'),
        voidReason: 'allocation_split:split-1097',
        supersededByLedgerId: 'ledger-split-source-remaining',
        sourceAllocationSplitEvents: [splitEvent],
      }),
      buildSaleFixture({
        id: 'ledger-split-source-remaining',
        amount: 2939,
        orderId: 'gid://shopify/Order/1097',
        orderNumber: '#1097',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 20,
        createdAt: '2026-06-20T08:55:00.000Z',
        settlementDelayDaysSnapshot: 0,
        deliveredAt: '2026-06-20T08:55:00.000Z',
        remainingAllocationSplitEvents: [splitEvent],
      }),
      buildSaleFixture({
        id: 'ledger-split-child',
        amount: 4213.5,
        orderId: 'gid://shopify/Order/1097',
        orderNumber: '#1097',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 20,
        createdAt: '2026-06-20T08:55:00.000Z',
        settlementDelayDaysSnapshot: 0,
        deliveredAt: '2026-06-20T08:55:00.000Z',
        allocationStatus: 'VENDOR_BLOCKED',
        childAllocationSplitEvents: [splitEvent],
      }),
    ];

    const dashboard = await getVendorFinanceDashboard('yalispor');
    const summary = await getVendorFinanceSummary('yalispor');

    expect(dashboard.records.map((record) => record.id)).toEqual([
      'ledger-split-source-remaining',
      'ledger-split-child',
    ]);
    expect(dashboard.summary.grossSales).toBe('7152.50');
    expect(summary.summary.grossSales).toBe('7152.50');
    expect(dashboard.summary.grossSales).not.toBe('14305.00');
    expect(dashboard.records[0]?.splitFinanceSummary).toMatchObject({
      sourceFinanceLedgerEntryId: 'ledger-split-source-original',
      remainingFinanceLedgerEntryId: 'ledger-split-source-remaining',
      childFinanceLedgerEntryId: 'ledger-split-child',
      lineageRole: 'source',
    });
    expect(dashboard.records[1]?.splitFinanceSummary).toMatchObject({
      sourceFinanceLedgerEntryId: 'ledger-split-source-original',
      remainingFinanceLedgerEntryId: 'ledger-split-source-remaining',
      childFinanceLedgerEntryId: 'ledger-split-child',
      lineageRole: 'child',
    });
    expect(prismaMock.financeLedgerEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          vendorId: 'yalispor',
          voidedAt: null,
        }),
      }),
    );
  });

  it('uses the new active profile only for new sale ledger snapshots and aggregates mixed rates', async () => {
    await upsertVendorFinancialProfile('sporjinal', {
      commissionPercent: 15,
      commissionVatPercent: 18,
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: 88,
    });
    ledgerRows.unshift(
      buildSaleFixture({
        id: 'fin-sporjinal-sale-new',
        amount: 1000,
        orderId: 'new-order',
        orderNumber: '#1024',
        commissionPercentSnapshot: activeProfile?.commissionPercent ?? 15,
        commissionVatPercentSnapshot: activeProfile?.commissionVatPercent ?? 18,
        createdAt: '2026-05-13T12:00:00.000Z',
      }),
      buildSaleFixture({
        id: 'fin-sporjinal-sale-accruing',
        amount: 500,
        orderId: 'unfulfilled-order',
        orderNumber: '#1025',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 0,
        createdAt: '2026-05-13T12:30:00.000Z',
        fulfilled: false,
      }),
    );

    const dashboard = await getVendorFinanceDashboard('sporjinal');
    const historicalSale = dashboard.records.find((record) => record.id === 'fin-sporjinal-sale-7616676626769');
    const newSale = dashboard.records.find((record) => record.id === 'fin-sporjinal-sale-new');
    const accruingSale = dashboard.records.find((record) => record.id === 'fin-sporjinal-sale-accruing');
    const refund = dashboard.records.find((record) => record.id === 'fin-sporjinal-refund-1074189959505');

    expect(historicalSale?.payoutCalculation).toMatchObject({
      commission: '339.90',
      commissionVat: '0.00',
      commissionPercent: '10.00',
      commissionVatPercent: '0.00',
    });
    expect(newSale?.payoutCalculation).toMatchObject({
      grossAmount: '1000.00',
      commission: '150.00',
      commissionVat: '27.00',
      estimatedPayout: '823.00',
      profileSource: 'snapshot',
      commissionPercent: '15.00',
      commissionVatPercent: '18.00',
    });
    expect(accruingSale?.payoutCalculation).toMatchObject({
      grossAmount: '500.00',
      commission: '50.00',
      estimatedPayout: '450.00',
    });
    expect(accruingSale?.settlement).toMatchObject({
      status: 'accruing',
      payoutReady: false,
    });
    expect(refund?.payoutCalculation).toMatchObject({
      grossAmount: '0.00',
      refundImpact: '100.00',
      estimatedPayout: '-100.00',
    });
    expect(refund?.settlement).toMatchObject({
      status: 'partially_refunded',
    });
    expect(dashboard.summary).toMatchObject({
      grossSales: '4899.00',
      refunds: '100.00',
      platformFee: '539.90',
      commissionVat: '27.00',
      payoutEstimate: '4232.10',
      payableBalance: '3782.10',
      accruedBalance: '450.00',
      refundedBalance: '100.00',
      pendingSettlement: '450.00',
    });
  });

  it('builds dashboard finance summary without fetching records, profile, or unsafe latest payout batch', async () => {
    await upsertVendorFinancialProfile('sporjinal', {
      commissionPercent: 15,
      commissionVatPercent: 18,
      deductShippingEnabled: true,
      shippingMode: 'external_provider',
      fixedShippingFee: 88,
    });
    ledgerRows.unshift(
      buildSaleFixture({
        id: 'fin-sporjinal-sale-new',
        amount: 1000,
        orderId: 'new-order',
        orderNumber: '#1024',
        commissionPercentSnapshot: activeProfile?.commissionPercent ?? 15,
        commissionVatPercentSnapshot: activeProfile?.commissionVatPercent ?? 18,
        createdAt: '2026-05-13T12:00:00.000Z',
      }),
      buildSaleFixture({
        id: 'fin-sporjinal-sale-accruing',
        amount: 500,
        orderId: 'unfulfilled-order',
        orderNumber: '#1025',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 0,
        createdAt: '2026-05-13T12:30:00.000Z',
        fulfilled: false,
      }),
    );
    prismaMock.financeLedgerEntry.findMany.mockClear();
    prismaMock.vendorFinancialProfile.findFirst.mockClear();
    prismaMock.payoutBatch.findFirst.mockClear();

    const summary = await getVendorFinanceSummary('sporjinal');

    expect(summary).toEqual({
      summary: {
        grossSales: '4899.00',
        refunds: '100.00',
        netRevenue: '4799.00',
        payoutEstimate: '4232.10',
      },
      latestCompletedPayment: null,
    });
    expect(prismaMock.financeLedgerEntry.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.vendorFinancialProfile.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.payoutBatch.findFirst).toHaveBeenCalledWith({
      where: {
        vendorId: 'sporjinal',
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
    });
    expect(prismaMock.financeLedgerEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({
          description: true,
          payoutBatchLines: expect.anything(),
        }),
      }),
    );
  });

  it('exposes an approved standalone correction credit as payout-ready without a ledger row', async () => {
    ledgerRows = [];
    prismaMock.settlementApproval.findMany.mockResolvedValue([{
      id:'credit-approval',netPayableMinor:10000,monetaryCalculation:null,lines:[],correctionCreditLines:[{creditId:'credit-1'}],
    }]);
    prismaMock.financialCorrectionCreditSettlementLine.findMany.mockResolvedValue([{
      creditId:'credit-1', amountMinor: 10000,
      credit: { vendorId: 'sporjinal', currency: 'TRY', amountMinor: 10000,
        authority: { vendorId: 'sporjinal', currency: 'TRY', economicDirection: 'VENDOR_CREDIT',
          applicationRoute: 'PAID_VENDOR_CREDIT', vendorPayableDifferenceMinor: -10000,
          historicalPayoutBatchId: 'paid-batch-1', historicalPayoutPaidAt: new Date('2026-08-31T12:00:00Z'),
          appliedAt: new Date('2026-09-01T12:00:00Z') } },
    }]);
    const dashboard = await getVendorFinanceDashboard('sporjinal');
    expect(dashboard.payoutBatchSummary).toMatchObject({
      eligibleRowCount: 0,
      eligibleCreditCount: 1,
      eligibleCreditAmount: '100.00',
      eligibleNetAmount: '100.00',
      netEligibleAfterDebtOffset: '100.00',
    });
    expect(dashboard.records).toHaveLength(0);
  });
});
