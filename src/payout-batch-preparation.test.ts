import { Prisma } from '../backend/node_modules/@prisma/client/index.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Unit-only contract stub; real provenance is exercised by actual PostgreSQL suites.
const driverEvidence = vi.hoisted(() => new WeakMap<object, any>());
vi.mock('../backend/src/db/postgres-operation.js', async (original) => ({
  ...await original<typeof import('../backend/src/db/postgres-operation.js')>(),
  confirmedPostgresAbort: (error: unknown) => error && typeof error === 'object' ? driverEvidence.get(error) ?? null : null,
}));

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  vendorFinancialProfile: {
    findFirst: vi.fn(),
  },
  financeLedgerEntry: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  payoutBatch: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  settlementPaymentAllocation: {updateMany:vi.fn(),findFirst:vi.fn()},
  payoutBatchLine: {
    findFirst: vi.fn(),
  },
  payoutOffsetClaim: {
    count: vi.fn(),
    findMany: vi.fn(),
  },
  settlementMonetaryApplication: {findMany: vi.fn()},
  settlementApprovalLine: {
    findMany: vi.fn(),
  },
  financialCorrectionCredit: {
    findFirst: vi.fn(),
  },
  financialCorrectionCreditSettlementLine: {
    findMany: vi.fn(),
  },
  financialCorrectionCreditPayoutLine: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  financialCorrectionDeductionSettlementLine: {
    findMany: vi.fn(),
  },
  financialCorrectionDeductionPayoutLine: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  financialCorrectionApprovedDeductionCoverage: {
    findMany: vi.fn(),
  },
  financialCorrectionApprovedDeductionPayoutLine: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  vendorBalanceEvent: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  financeIntegrityAlert: {
    findMany: vi.fn(),
  },
  financeEvent: {
    createMany: vi.fn(),
  },
}));

// Historical-only unit fixture: no target calculation/application rows exist.
// Real target ownership and compatibility guards are verified in PostgreSQL.
vi.mock('../backend/src/modules/finance/settlement-monetary-application.service.js', async original => ({
  ...await original<typeof import('../backend/src/modules/finance/settlement-monetary-application.service.js')>(),
  assertHistoricalMonetaryPreparation: async()=>{},
  readMonetaryCalculation: async()=>null,
  validateSettlementMonetaryApplications: async()=>null,
  finalizeSettlementMonetaryApplications: async()=>{},
  releaseSettlementMonetaryApplications: async()=>{},
}));

// Historical-only unit fixtures have no target-selected membership. Actual SQL
// target rejection and historical continuation are covered by PostgreSQL.
vi.mock('../backend/src/modules/finance/settlement-financial-contract.service.js', async original => ({
  ...await original<typeof import('../backend/src/modules/finance/settlement-financial-contract.service.js')>(),
  assertHistoricalPayoutFinancialContract: async()=>{},
}));

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

const {
  cancelDraftPayoutBatchWithClient,
  cancelReviewPayoutBatchWithClient,
  cancelPayoutBatch,
  getVendorFinanceSummary,
  PayoutBatchTransitionRevalidationError,
  markPayoutBatchPaid,
  markPayoutBatchReview,
  preparePayoutBatch,
} = await import('../backend/src/modules/finance/finance.service.js');

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function buildEntry(input: {
  id: string;
  entryType: 'sale' | 'refund';
  amount: number;
  fulfilled?: boolean;
  deliveredAt?: Date | null;
  settlementDelayDaysSnapshot?: number;
  batched?: boolean;
  payoutStatus?: 'PENDING' | 'PAID' | 'HOLD';
  settlementHoldReason?: string | null;
  relatedSalePaid?: boolean;
  relatedSaleActiveApproval?: boolean;
  relatedSaleActivePayoutBatch?: boolean;
  activeSettlementApproval?: boolean;
  settlementApprovalStatus?: 'DRAFT' | 'APPROVED' | 'CANCELLED' | null;
  settlementLineType?: 'SALE' | 'REFUND' | 'REFUND_ADJUSTMENT';
  settlementPayableImpactMinor?: number;
  approvedRefundOffsetRepresented?: boolean;
  voidedAt?: Date | null;
  allocationStatus?: string | null;
  cancelRefundReviewStatus?: string | null;
  customerCancellationRequestStatus?: 'PENDING' | 'PARTIALLY_RESOLVED' | 'APPROVED_FOR_REFUND' | 'APPROVED' | 'DECLINED' | 'TOO_LATE' | 'CONFLICTED';
  customerCancellationItemStatus?: 'PENDING' | 'APPROVED_FOR_REFUND' | 'APPROVED' | 'DECLINED' | 'TOO_LATE' | 'CONFLICTED';
  cancelledAt?: Date | null;
  refundRecords?: Array<{ id: string; sourceShopifyRefundId: string; amount: number; createdAt?: Date }>;
  returnRecords?: Array<{
    id: string;
    status: string;
    returnLifecycleStatus: string | null;
    sourceShopifyRefundId?: string | null;
  }>;
}) {
  const fulfilled = input.fulfilled ?? true;
  const deliveredAt =
    input.deliveredAt === undefined
      ? fulfilled
        ? new Date('2026-05-10T10:00:00Z')
        : null
      : input.deliveredAt;
  const settlementDelayDaysSnapshot = input.settlementDelayDaysSnapshot ?? 21;
  const eligibleAt = fulfilled && deliveredAt ? addDays(deliveredAt, settlementDelayDaysSnapshot) : null;
  const settlementApprovalStatus =
    input.settlementApprovalStatus ?? (input.activeSettlementApproval ? 'APPROVED' : null);
  const settlementLineType = input.settlementLineType ?? (input.entryType === 'sale' ? 'SALE' : 'REFUND');
  const amountMinor = Math.round(input.amount * 100);
  const commissionMinor = settlementLineType === 'SALE'
    ? Math.round(amountMinor * 0.1)
    : settlementLineType === 'REFUND'
      ? -Math.round(amountMinor * 0.1)
      : 0;
  const payableImpactMinor = input.settlementPayableImpactMinor ?? (
    settlementLineType === 'SALE'
      ? amountMinor - commissionMinor
      : settlementLineType === 'REFUND'
        ? -(amountMinor + commissionMinor)
        : -amountMinor
  );
  const allocationId = `alloc-${input.id}`;
  const saleLedgerId = input.entryType === 'sale' ? input.id : `sale-for-${input.id}`;
  const refundRecords = input.refundRecords ?? (
    input.entryType === 'refund'
      ? [{ id: `refund-record-${input.id}`, sourceShopifyRefundId: `refund-${input.id}`, amount: input.amount }]
      : []
  );
  const relatedSale = {
    id: saleLedgerId,
    vendorId: 'demo-vendor-a',
    entryType: 'sale',
    payoutStatus: input.relatedSalePaid ? 'PAID' : 'PENDING',
    settlementStatus: input.relatedSalePaid ? 'SETTLED' : 'PAYABLE',
    commissionPercentSnapshot: 10,
    commissionVatPercentSnapshot: 0,
    payoutBatchLines: input.relatedSaleActivePayoutBatch
      ? [{ payoutBatch: { status: 'DRAFT' } }]
      : [],
    settlementApprovalLines: input.relatedSaleActiveApproval ||
      (input.entryType === 'sale' && settlementApprovalStatus === 'APPROVED')
      ? [{ settlementApproval: { id: input.entryType === 'sale' ? `approval-${input.id}` : `approval-sale-for-${input.id}`, status: 'APPROVED' } }]
      : [],
  };
  const relatedRefunds = refundRecords.map((refund, index) => {
    const refundLedgerId = input.entryType === 'refund' ? input.id : `refund-for-${input.id}-${index}`;
    return {
      id: refundLedgerId,
      vendorId: 'demo-vendor-a',
      entryType: 'refund',
      payoutStatus: 'PENDING',
      settlementStatus: 'PARTIALLY_REFUNDED',
      commissionPercentSnapshot: 10,
      commissionVatPercentSnapshot: 0,
      payoutBatchLines: [],
      settlementApprovalLines: input.entryType === 'refund' && settlementApprovalStatus === 'APPROVED'
        ? [{ settlementApproval: { id: `approval-${input.id}`, status: 'APPROVED' } }]
        : input.approvedRefundOffsetRepresented
          ? [{ settlementApproval: { id: `approval-refund-for-${input.id}`, status: 'APPROVED' } }]
          : [],
      refundEvidenceSnapshot: {
        refundFinanceLedgerEntryId: refundLedgerId,
        refundRecordId: refund.id,
        sourceShopifyRefundId: refund.sourceShopifyRefundId,
        vendorAllocationId: allocationId,
        historicalEconomicVendorId: 'demo-vendor-a',
        historicalSaleFinanceLedgerEntryId: saleLedgerId,
      },
      refundAdjustments: [],
    };
  });
  return {
    id: input.id,
    vendorId: 'demo-vendor-a',
    entryType: input.entryType,
    amount: input.amount,
    payoutStatus: input.payoutStatus ?? 'PENDING',
    commissionPercentSnapshot: input.entryType === 'sale' ? 10 : null,
    commissionVatPercentSnapshot: input.entryType === 'sale' ? 0 : null,
    deductShippingEnabledSnapshot: false,
    shippingModeSnapshot: 'DISABLED',
    fixedShippingFeeSnapshot: null,
    settlementDelayDaysSnapshot,
    settlementStatus: input.entryType === 'sale' && !fulfilled ? 'ACCRUING' : input.entryType === 'refund' ? 'PARTIALLY_REFUNDED' : 'PAYABLE',
    settlementEligibleAt: eligibleAt,
    accruedAt: new Date('2026-05-13T09:00:00Z'),
    payableAt: eligibleAt,
    settledAt: null,
    settlementHoldReason: input.settlementHoldReason ?? null,
    voidedAt: input.voidedAt ?? null,
    voidReason: input.voidedAt ? 'economic transfer superseded source ledger' : null,
    supersededByLedgerId: input.voidedAt ? `replacement-${input.id}` : null,
    createdAt: new Date('2026-05-13T09:00:00Z'),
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
      cancelRefundReviewStatus: input.cancelRefundReviewStatus ?? null,
      customerCancellationRequestItems: input.customerCancellationRequestStatus
        ? [{
            status: input.customerCancellationItemStatus ?? 'PENDING',
            request: { status: input.customerCancellationRequestStatus },
          }]
        : [],
      fulfillmentStatus: fulfilled ? 'Fulfilled' : 'Pending',
      shippingStatus: fulfilled ? 'Delivered' : 'Awaiting Shipment',
      order: {
        cancelledAt: input.cancelledAt ?? null,
      },
      fulfillment: {
        fulfilledAt: fulfilled ? new Date('2026-05-13T10:00:00Z') : null,
        shipmentUpdatedAt: deliveredAt,
      },
      refundRecords,
      financeEntries: [relatedSale, ...relatedRefunds],
      returnRecords: (input.returnRecords ?? []).map((record) => ({
        ...record,
        sourceShopifyRefundId: record.sourceShopifyRefundId ?? null,
      })),
    },
    payoutBatchLines: input.batched
      ? [{ id: `line-${input.id}`, payoutBatch: { id: 'batch-review', status: 'DRAFT' } }]
      : [],
    settlementApprovalLines: settlementApprovalStatus
      ? [{
          id: `approval-line-${input.id}`,
          financeLedgerEntryId: input.id,
          lineType: settlementLineType,
          amountMinor,
          commissionMinor,
          commissionVatMinor: 0,
          payableImpactMinor,
          settlementApproval: {
            id: `approval-${input.id}`,
            vendorId: 'demo-vendor-a',
            status: settlementApprovalStatus,
            currency: 'TRY',
          },
          payoutBatchLines: input.batched
            ? [{ payoutBatch: { id: 'batch-review', status: 'DRAFT' } }]
            : [],
        }]
      : [],
  };
}

function buildTransitionLine(input: {
  id?: string;
  entry: ReturnType<typeof buildEntry> | null;
  amountSnapshot?: number;
  financeLedgerEntryId?: string;
}) {
  const settlementApprovalLine = input.entry?.settlementApprovalLines[0] ?? null;
  return {
    id: input.id ?? `batch-line-${input.financeLedgerEntryId ?? input.entry?.id ?? 'missing'}`,
    financeLedgerEntryId: input.financeLedgerEntryId ?? input.entry?.id ?? 'missing-ledger',
    settlementApprovalLineId: settlementApprovalLine?.id ?? null,
    amountSnapshot: input.amountSnapshot ?? (settlementApprovalLine?.payableImpactMinor ?? 90000) / 100,
    createdAt: new Date('2026-05-13T11:00:00Z'),
    financeLedgerEntry: input.entry,
    settlementApprovalLine,
  };
}

function buildTransitionBatch(lines: ReturnType<typeof buildTransitionLine>[], status = 'DRAFT') {
  return {
    id: 'batch-review',
    vendorId: 'demo-vendor-a',
    status,
    grossAmount: 1000,
    commissionAmount: 100,
    commissionVatAmount: 0,
    shippingDeductionAmount: 0,
    refundAmount: 0,
    correctionCreditAmount: 0,
    correctionDeductionAmount: 0,
    netAmount: lines.reduce((sum, line) => sum + Number(line.amountSnapshot ?? 0), 0),
    currency: 'TRY',
    createdByUserId: 'admin-user',
    paidAt: null,
    paidByUserId: null,
    paymentReference: null,
    internalNote: null,
    createdAt: new Date('2026-05-13T11:00:00Z'),
    updatedAt: new Date('2026-05-13T11:00:00Z'),
    lines,
    correctionCreditLines: [],
    correctionDeductionLines: [],
    approvedDeductionLines: [],
  };
}

function mockTransitionBatch(batch: ReturnType<typeof buildTransitionBatch>) {
  prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(batch).mockResolvedValue({
    ...batch,
    status: 'REVIEW',
    updatedAt: new Date('2026-05-13T11:05:00Z'),
  });
  prismaMock.payoutBatch.updateMany.mockResolvedValue({ count: 1 });
}

function mockPreparedBatchResponse(id = 'batch-approved-source') {
  prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
    id,
    vendorId: data.vendorId,
    status: data.status,
    grossAmount: data.grossAmount,
    commissionAmount: data.commissionAmount,
    commissionVatAmount: data.commissionVatAmount,
    shippingDeductionAmount: data.shippingDeductionAmount,
    refundAmount: data.refundAmount,
    correctionCreditAmount: data.correctionCreditAmount,
    correctionDeductionAmount: data.correctionDeductionAmount,
    netAmount: data.netAmount,
    currency: data.currency,
    createdByUserId: data.createdByUserId,
    createdAt: new Date('2026-05-13T11:00:00Z'),
    updatedAt: new Date('2026-05-13T11:00:00Z'),
    vendorBalanceEvents: [],
    lines: data.lines.create.map((line: {
      financeLedgerEntryId: string;
      settlementApprovalLineId: string;
      amountSnapshot: number;
    }, index: number) => ({
      id: `batch-line-approved-${index}`,
      ...line,
      createdAt: new Date('2026-05-13T11:00:00Z'),
    })),
    correctionCreditLines: [],
    correctionDeductionLines: [],
    approvedDeductionLines: [],
  }));
}

function mockMarkPaidBatch(
  batch: ReturnType<typeof buildTransitionBatch>,
  paidBatch: ReturnType<typeof buildTransitionBatch>,
) {
  prismaMock.payoutBatch.findUnique
    .mockResolvedValueOnce(batch)
    .mockResolvedValueOnce(batch)
    .mockResolvedValueOnce(paidBatch);
  prismaMock.payoutBatch.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.financeLedgerEntry.updateMany.mockResolvedValue({
    count: new Set(batch.lines.map((line) => line.financeLedgerEntryId)).size,
  });
  prismaMock.financeEvent.createMany.mockResolvedValue({ count: batch.lines.length });
}

describe('payout batch preparation', () => {
  beforeEach(() => {
    prismaMock.settlementPaymentAllocation.findFirst.mockReset().mockResolvedValue(null);
    prismaMock.settlementPaymentAllocation.updateMany.mockReset().mockResolvedValue({count:0});
    prismaMock.$transaction.mockReset();
    prismaMock.$executeRaw.mockReset();
    prismaMock.$executeRaw.mockResolvedValue(1);
    prismaMock.$queryRaw.mockReset();
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'batch-review', vendorId: 'demo-vendor-a', status: 'DRAFT' }]);
    prismaMock.vendorFinancialProfile.findFirst.mockReset();
    prismaMock.financeLedgerEntry.findMany.mockReset();
    prismaMock.financeLedgerEntry.updateMany.mockReset();
    prismaMock.payoutBatch.create.mockReset();
    prismaMock.payoutBatch.findFirst.mockReset();
    prismaMock.payoutBatch.findUnique.mockReset();
    prismaMock.payoutBatch.update.mockReset();
    prismaMock.payoutBatch.updateMany.mockReset();
    prismaMock.payoutBatchLine.findFirst.mockReset();
    prismaMock.payoutBatchLine.findFirst.mockResolvedValue(null);
    prismaMock.payoutOffsetClaim.count.mockReset();
    prismaMock.payoutOffsetClaim.count.mockResolvedValue(0);
    prismaMock.payoutOffsetClaim.findMany.mockReset();
    prismaMock.payoutOffsetClaim.findMany.mockResolvedValue([]);
    prismaMock.settlementApprovalLine.findMany.mockReset();
    prismaMock.settlementMonetaryApplication.findMany.mockResolvedValue([]);
    prismaMock.settlementApprovalLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionCredit.findFirst.mockReset();
    prismaMock.financialCorrectionCredit.findFirst.mockResolvedValue(null);
    prismaMock.financialCorrectionCreditSettlementLine.findMany.mockReset();
    prismaMock.financialCorrectionCreditSettlementLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionCreditPayoutLine.findMany.mockReset();
    prismaMock.financialCorrectionCreditPayoutLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionCreditPayoutLine.updateMany.mockReset();
    prismaMock.financialCorrectionCreditPayoutLine.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.financialCorrectionDeductionSettlementLine.findMany.mockReset();
    prismaMock.financialCorrectionDeductionSettlementLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionDeductionPayoutLine.findMany.mockReset();
    prismaMock.financialCorrectionDeductionPayoutLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionDeductionPayoutLine.updateMany.mockReset();
    prismaMock.financialCorrectionDeductionPayoutLine.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.financialCorrectionApprovedDeductionCoverage.findMany.mockReset();
    prismaMock.financialCorrectionApprovedDeductionCoverage.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionApprovedDeductionPayoutLine.findMany.mockReset();
    prismaMock.financialCorrectionApprovedDeductionPayoutLine.findMany.mockResolvedValue([]);
    prismaMock.financialCorrectionApprovedDeductionPayoutLine.updateMany.mockReset();
    prismaMock.financialCorrectionApprovedDeductionPayoutLine.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.vendorBalanceEvent.findMany.mockReset();
    prismaMock.vendorBalanceEvent.upsert.mockReset();
    prismaMock.financeIntegrityAlert.findMany.mockReset();
    prismaMock.financeEvent.createMany.mockReset();

    prismaMock.$transaction.mockImplementation(async (callback) => callback(prismaMock));
    prismaMock.financeIntegrityAlert.findMany.mockResolvedValue([]);
    prismaMock.payoutBatch.findFirst.mockResolvedValue(null);
    prismaMock.financeLedgerEntry.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.payoutBatch.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.financeEvent.createMany.mockResolvedValue({ count: 0 });
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([]);
    prismaMock.vendorBalanceEvent.upsert.mockImplementation(async ({ create }) => ({
      id: 'vendor-balance-event-offset',
      createdAt: new Date('2026-05-13T11:00:00Z'),
      ...create,
    }));
    prismaMock.vendorFinancialProfile.findFirst.mockResolvedValue({
      id: 'profile-demo-vendor-a',
      vendorId: 'demo-vendor-a',
      commissionPercent: 10,
      commissionVatPercent: 0,
      deductShippingEnabled: false,
      shippingMode: 'DISABLED',
      fixedShippingFee: null,
      settlementDelayDays: 21,
      active: true,
    });
  });

  function prismaFailure(code: string, sqlState?: string) {
    const error = new Prisma.PrismaClientKnownRequestError('Transaction error', {
      code, clientVersion: '7.10.1', meta: sqlState ? { code: sqlState } : undefined,
    });
    if(code==='P2034'||code==='P2010'&&sqlState==='40001')driverEvidence.set(error,{sqlState:sqlState??'40001',closure:'ROLLED_BACK'});
    return error;
  }

  it('returns the committed first attempt without retrying', async () => {
    const payout = { id: 'committed-draft' };
    prismaMock.$transaction.mockResolvedValueOnce(payout);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).resolves.toBe(payout);
    expect(prismaMock.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), { isolationLevel: 'ReadCommitted' });
  });

  it.each([prismaFailure('P2034'), prismaFailure('P2010', '40001')])(
    'retries a confirmed Prisma rollback with a fresh C3 Read Committed transaction',
    async (error) => {
      const payout = { id: 'committed-draft' };
      prismaMock.$transaction.mockRejectedValueOnce(error).mockResolvedValueOnce(payout);

      await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).resolves.toBe(payout);
      expect(prismaMock.$transaction.mock.calls).toEqual([
        [expect.any(Function), { isolationLevel: 'ReadCommitted' }],
        [expect.any(Function), { isolationLevel: 'ReadCommitted' }],
      ]);
    },
  );

  it('stops after two confirmed rollbacks and reports a safe exhaustion message', async () => {
    prismaMock.$transaction.mockRejectedValueOnce(prismaFailure('P2034'))
      .mockRejectedValueOnce(prismaFailure('P2010', '40001'));

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'Payout preparation stopped because financial state changed concurrently. Refresh payment preparation and try again.',
    );
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
  });

  it('captures only the Vendor actually returned by the original transaction lock', async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'demo-vendor-a' }]);
    prismaMock.payoutOffsetClaim.findMany.mockRejectedValue(prismaFailure('P2034'));
    const error = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user').catch((value) => value);
    expect(error).toMatchObject({ name: 'PayoutPreparationExhaustedError', verifiedVendorId: 'demo-vendor-a' });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
  });

  it.each([{ rows: [] }, { rows: [{ id: 'foreign-vendor' }] }])('does not attribute unverified lock evidence %#', async ({ rows }) => {
    prismaMock.$queryRaw.mockResolvedValue(rows);
    prismaMock.payoutOffsetClaim.findMany.mockRejectedValue(prismaFailure('P2034'));
    const error = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user').catch((value) => value);
    expect(error).toMatchObject({ name: 'PayoutPreparationExhaustedError', verifiedVendorId: null });
  });

  it.each([
    ['business rule', new Error('INSUFFICIENT_PAYABLE_FOR_FULL_DEDUCTION')],
    ['unknown outcome', new Error('Connection lost during commit')],
    ['transaction timeout', prismaFailure('P2028')],
    ['uniqueness violation', prismaFailure('P2002')],
    ['unverified raw SQL state', prismaFailure('P2010', '40P01')],
    ['missing raw SQL state', prismaFailure('P2010')],
    ['plain object imitating Prisma', { code: 'P2034' }],
    ['message imitating rollback', new Error('40001: write conflict')],
    ['Prisma7 P2034 without observed driver provenance', new Prisma.PrismaClientKnownRequestError('No observed provenance', {code:'P2034',clientVersion:'7.10.1'})],
    ['Native6-stamped object cannot produce native6 evidence under installed7', new Prisma.PrismaClientKnownRequestError('Wrong runtime', {code:'P2034',clientVersion:'6.19.3'})],
    ['Prisma7 invented native raw metadata', new Prisma.PrismaClientKnownRequestError('No observed provenance', {code:'P2010',clientVersion:'7.10.1',meta:{code:'40001'}})],
  ])('does not retry %s', async (_label, error) => {
    prismaMock.$transaction.mockRejectedValueOnce(error);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toBe(error);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });

  it('propagates a business rejection on the second attempt unchanged', async () => {
    const error = new Error('No eligible payable ledger rows are available for payout batch preparation.');
    prismaMock.$transaction.mockRejectedValueOnce(prismaFailure('P2034')).mockRejectedValueOnce(error);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toBe(error);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
  });

  it('blocks first payout while an approved-settlement correction credit lacks approved settlement', async () => {
    prismaMock.financialCorrectionCredit.findFirst.mockResolvedValue({ id: 'pending-credit' });
    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user'))
      .rejects.toThrow('FINANCIAL_CORRECTION_CREDIT_AWAITING_SETTLEMENT_APPROVAL');
    expect(prismaMock.financeLedgerEntry.findMany).not.toHaveBeenCalled();
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('reads latest completed vendor payment from paid payout batches only', async () => {
    const paidAt = new Date('2026-07-14T11:25:00.000Z');
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([]);
    prismaMock.payoutBatch.findFirst.mockResolvedValue({
      id: 'payout-paid-1',
      netAmount: 9875.5,
      currency: 'TRY',
      paidAt,
    });

    const summary = await getVendorFinanceSummary('demo-vendor-a');

    expect(prismaMock.payoutBatch.findFirst).toHaveBeenCalledWith({
      where: {
        vendorId: 'demo-vendor-a',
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
    expect(summary).toEqual({
      summary: {
        grossSales: '0.00',
        refunds: '0.00',
        netRevenue: '0.00',
        payoutEstimate: '0.00',
      },
      latestCompletedPayment: {
        id: 'payout-paid-1',
        netAmount: '9875.50',
        currency: 'TRY',
        paidAt: paidAt.toISOString(),
      },
    });
  });

  it('does not return a completed payment when no paid payout batch with paidAt exists', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([]);
    prismaMock.payoutBatch.findFirst.mockResolvedValue(null);

    const summary = await getVendorFinanceSummary('demo-vendor-a');

    expect(summary.latestCompletedPayment).toBeNull();
    expect(prismaMock.payoutBatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        vendorId: 'demo-vendor-a',
        status: 'PAID',
        paidAt: {
          not: null,
        },
      },
    }));
  });

  it('prepares a draft batch from payable rows and refund reductions backed by approved settlement snapshots only', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'sale-payable', entryType: 'sale', amount: 1000, activeSettlementApproval: true }),
      buildEntry({ id: 'sale-accruing', entryType: 'sale', amount: 500, fulfilled: false }),
      buildEntry({ id: 'refund-payable', entryType: 'refund', amount: 100, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-1',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: {
        financeLedgerEntryId: string;
        settlementApprovalLineId: string;
        amountSnapshot: number;
      }, index: number) => ({
        id: `batch-line-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        settlementApprovalLineId: line.settlementApprovalLineId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vendorId: 'demo-vendor-a',
          grossAmount: 1000,
          commissionAmount: 90,
          refundAmount: 100,
          netAmount: 810,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'sale-payable',
                settlementApprovalLineId: 'approval-line-sale-payable',
                amountSnapshot: 900,
              },
              {
                financeLedgerEntryId: 'refund-payable',
                settlementApprovalLineId: 'approval-line-refund-payable',
                amountSnapshot: -90,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-1',
      status: 'draft',
      grossAmount: '1000.00',
      refundAmount: '100.00',
      netAmount: '810.00',
      lineCount: 2,
    });
    expect(prismaMock.financeLedgerEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          vendorId: 'demo-vendor-a',
          voidedAt: null,
          entryType: {
            in: ['sale', 'refund'],
          },
        }),
      }),
    );
  });

  it('propagates a full approved refund adjustment without reconstructing the refund ledger amount', async () => {
    const sale = buildEntry({
      id: 'sale-full-adjustment',
      entryType: 'sale',
      amount: 1000,
      activeSettlementApproval: true,
      settlementPayableImpactMinor: 88000,
    });
    const adjustment = buildEntry({
      id: 'refund-full-adjustment',
      entryType: 'refund',
      amount: 1000,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -40000,
    });
    adjustment.settlementApprovalLines[0].amountMinor = 40000;
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale, adjustment]);
    mockPreparedBatchResponse('batch-full-adjustment');

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(batch.netAmount).toBe('480.00');
    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        netAmount: 480,
        lines: {
          create: expect.arrayContaining([
            expect.objectContaining({
              settlementApprovalLineId: 'approval-line-sale-full-adjustment',
              amountSnapshot: 880,
            }),
            expect.objectContaining({
              settlementApprovalLineId: 'approval-line-refund-full-adjustment',
              amountSnapshot: -400,
            }),
          ]),
        },
      }),
    }));
  });

  it('uses the exact partial approved adjustment slice so an approved zero remains a zero payout base', async () => {
    const sale = buildEntry({
      id: 'sale-partial-adjustment',
      entryType: 'sale',
      amount: 100,
      activeSettlementApproval: true,
      settlementPayableImpactMinor: 8800,
    });
    const adjustment = buildEntry({
      id: 'refund-partial-adjustment',
      entryType: 'refund',
      amount: 100,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -8800,
    });
    adjustment.settlementApprovalLines[0].amountMinor = 8800;
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale, adjustment]);
    mockPreparedBatchResponse('batch-partial-adjustment');

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(batch.netAmount).toBe('0.00');
    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        netAmount: 0,
        lines: {
          create: expect.arrayContaining([
            expect.objectContaining({ amountSnapshot: 88 }),
            expect.objectContaining({ amountSnapshot: -88 }),
          ]),
        },
      }),
    }));
  });

  it('preserves multiple exact approved adjustment lines instead of paying the ledger-derived 1500', async () => {
    const sale = buildEntry({
      id: 'sale-multiple-adjustments',
      entryType: 'sale',
      amount: 1500,
      activeSettlementApproval: true,
      settlementPayableImpactMinor: 150000,
    });
    sale.settlementApprovalLines[0].commissionMinor = 0;
    const adjustmentA = buildEntry({
      id: 'refund-adjustment-a',
      entryType: 'refund',
      amount: 400,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -40000,
    });
    const adjustmentB = buildEntry({
      id: 'refund-adjustment-b',
      entryType: 'refund',
      amount: 600,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -60000,
    });
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale, adjustmentA, adjustmentB]);
    mockPreparedBatchResponse('batch-multiple-adjustments');

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(batch.netAmount).toBe('500.00');
    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        netAmount: 500,
        lines: {
          create: expect.arrayContaining([
            expect.objectContaining({ amountSnapshot: 1500 }),
            expect.objectContaining({ amountSnapshot: -400 }),
            expect.objectContaining({ amountSnapshot: -600 }),
          ]),
        },
      }),
    }));
  });

  it('keeps carried adjustment slices independently traceable even when they share one refund ledger', async () => {
    const adjustment = buildEntry({
      id: 'refund-carried-remainder',
      entryType: 'refund',
      amount: 100,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -8800,
    });
    const firstSlice = adjustment.settlementApprovalLines[0];
    firstSlice.id = 'approval-line-carried-88';
    firstSlice.amountMinor = 8800;
    firstSlice.payableImpactMinor = -8800;
    const remainderSlice = {
      ...firstSlice,
      id: 'approval-line-carried-12',
      amountMinor: 1200,
      payableImpactMinor: -1200,
      settlementApproval: {
        ...firstSlice.settlementApproval,
        id: 'approval-carried-remainder-b',
      },
      payoutBatchLines: [],
    };
    adjustment.settlementApprovalLines = [firstSlice, remainderSlice];
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([adjustment]);
    mockPreparedBatchResponse('batch-carried-remainder');

    await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        netAmount: -100,
        lines: {
          create: [
            {
              financeLedgerEntryId: 'refund-carried-remainder',
              settlementApprovalLineId: 'approval-line-carried-88',
              amountSnapshot: -88,
            },
            {
              financeLedgerEntryId: 'refund-carried-remainder',
              settlementApprovalLineId: 'approval-line-carried-12',
              amountSnapshot: -12,
            },
          ],
        },
      }),
    }));
  });

  it('applies vendor debt only after summing the exact approved payout base', async () => {
    const sale = buildEntry({
      id: 'sale-approved-925',
      entryType: 'sale',
      amount: 1000,
      activeSettlementApproval: true,
      settlementPayableImpactMinor: 92500,
    });
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale]);
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([{ amountMinor: -10000 }]);
    mockPreparedBatchResponse('batch-approved-base-with-debt');

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(batch.payableBeforeDebtOffset).toBe('925.00');
    expect(batch.debtOffsetAmount).toBe('100.00');
    expect(batch.netAmount).toBe('825.00');
  });

  it('excludes an exact approved settlement line already owned by another active payout batch', async () => {
    const sale = buildEntry({
      id: 'sale-active-membership',
      entryType: 'sale',
      amount: 1000,
      activeSettlementApproval: true,
    });
    sale.settlementApprovalLines[0].payoutBatchLines = [{
      payoutBatch: { id: 'other-active-batch', status: 'REVIEW' },
    }];
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'No eligible payable ledger rows are available for payout batch preparation.',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('allows an approved settlement line from a cancelled payout to be prepared again', async () => {
    const sale = buildEntry({
      id: 'sale-cancelled-membership',
      entryType: 'sale',
      amount: 1000,
      activeSettlementApproval: true,
    });
    sale.settlementApprovalLines[0].payoutBatchLines = [{
      payoutBatch: { id: 'cancelled-batch', status: 'CANCELLED' },
    }];
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([sale]);
    mockPreparedBatchResponse('batch-reprepared');

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(batch.netAmount).toBe('900.00');
    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        lines: {
          create: [expect.objectContaining({
            settlementApprovalLineId: 'approval-line-sale-cancelled-membership',
          })],
        },
      }),
    }));
  });

  it('rejects payout preparation for a conflict-cancelled non-voided row', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-cancelled-conflict-prepare',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
        voidedAt: null,
      }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user'))
      .rejects.toThrow('Full Shopify order cancellation blocks this operation.');
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it.each([
    ['sale row with draft settlement', buildEntry({
      id: 'sale-draft-settlement',
      entryType: 'sale',
      amount: 1000,
      settlementApprovalStatus: 'DRAFT',
    })],
    ['sale row with cancelled settlement', buildEntry({
      id: 'sale-cancelled-settlement',
      entryType: 'sale',
      amount: 1000,
      settlementApprovalStatus: 'CANCELLED',
    })],
    ['sale row without settlement approval', buildEntry({
      id: 'sale-no-settlement',
      entryType: 'sale',
      amount: 1000,
    })],
    ['refund row with draft settlement', buildEntry({
      id: 'refund-draft-settlement',
      entryType: 'refund',
      amount: 100,
      settlementApprovalStatus: 'DRAFT',
    })],
    ['refund row with cancelled settlement', buildEntry({
      id: 'refund-cancelled-settlement',
      entryType: 'refund',
      amount: 100,
      settlementApprovalStatus: 'CANCELLED',
    })],
    ['refund row without settlement approval', buildEntry({
      id: 'refund-no-settlement',
      entryType: 'refund',
      amount: 100,
    })],
  ])('rejects payout preparation for %s', async (_label, entry) => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([entry]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow();
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('prevents duplicate active batch inclusion', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'sale-already-batched', entryType: 'sale', amount: 1000, batched: true }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'No eligible payable ledger rows',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

	  it('excludes cancel/refund review allocations from payout preparation', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-cancel-refund-review',
        entryType: 'sale',
        amount: 1000,
        cancelRefundReviewStatus: 'PENDING_REVIEW',
      }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'No eligible payable ledger rows',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
	  });

	  it('excludes vendor-blocked allocations from payout preparation', async () => {
	    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
	      buildEntry({
	        id: 'sale-vendor-blocked',
	        entryType: 'sale',
	        amount: 1000,
	        allocationStatus: 'VENDOR_BLOCKED',
	      }),
	    ]);

	    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
	      'No eligible payable ledger rows',
	    );
	    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
	  });

  it('excludes pending customer cancellation allocations while paying an unaffected allocation', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-cancellation-pending',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        customerCancellationRequestStatus: 'PENDING',
      }),
      buildEntry({ id: 'sale-unaffected', entryType: 'sale', amount: 500, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-unaffected',
      ...data,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: Record<string, unknown>, index: number) => ({
        id: `line-${index}`,
        ...line,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
      correctionCreditLines: [],
      correctionDeductionLines: [],
      approvedDeductionLines: [],
    }));

    await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        lines: { create: [expect.objectContaining({ financeLedgerEntryId: 'sale-unaffected' })] },
      }),
    }));
  });

  it('returns the stable customer cancellation hold reason when no unaffected payout row remains', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-cancellation-only',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        customerCancellationRequestStatus: 'PENDING',
      }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'CUSTOMER_CANCELLATION_PENDING',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('keeps an approved-for-refund allocation out of payout preparation', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-approved-for-refund',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        customerCancellationRequestStatus: 'APPROVED_FOR_REFUND',
        customerCancellationItemStatus: 'APPROVED_FOR_REFUND',
      }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'CUSTOMER_CANCELLATION_PENDING',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('does not offset refund rows when the related sale is already paid', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'refund-after-paid-sale', entryType: 'refund', amount: 100, relatedSalePaid: true }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'No eligible payable ledger rows',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('fails closed when an individual refund snapshot names another economic vendor', async () => {
    const refund = buildEntry({ id: 'refund-owner-conflict', entryType: 'refund', amount: 100,
      activeSettlementApproval: true });
    const exactLedger = refund.vendorAllocation.financeEntries.find((entry) => entry.id === refund.id)!;
    exactLedger.refundEvidenceSnapshot.historicalEconomicVendorId = 'another-vendor';
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([refund]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'Accepted refund evidence cannot be verified for this finance ledger.',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('blocks payout preparation when refund arrives after settlement approval and no unaffected rows remain', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'approved-sale-with-late-refund',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        refundRecords: [{ id: 'refund-late', sourceShopifyRefundId: 'refund-late', amount: 100 }],
      }),
    ]);

    await expect(preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user')).rejects.toThrow(
      'Refund after settlement approval requires adjustment before payout',
    );
    expect(prismaMock.payoutBatch.create).not.toHaveBeenCalled();
  });

  it('excludes post-approval refund risk rows while preparing unaffected payout rows', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'approved-sale-with-late-refund',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        refundRecords: [{ id: 'refund-late', sourceShopifyRefundId: 'refund-late', amount: 100 }],
      }),
      buildEntry({ id: 'unaffected-sale', entryType: 'sale', amount: 500, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-unaffected',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-unaffected-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmount: 500,
          commissionAmount: 50,
          refundAmount: 0,
          netAmount: 450,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'unaffected-sale',
                settlementApprovalLineId: 'approval-line-unaffected-sale',
                amountSnapshot: 450,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-unaffected',
      lineCount: 1,
      netAmount: '450.00',
    });
  });

  it('keeps approved refund offset lines eligible when the refund was already represented in settlement approval', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'approved-sale-with-approved-refund',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        approvedRefundOffsetRepresented: true,
        refundRecords: [{ id: 'refund-approved', sourceShopifyRefundId: 'refund-approved', amount: 100 }],
      }),
      buildEntry({
        id: 'approved-refund-offset',
        entryType: 'refund',
        amount: 100,
        activeSettlementApproval: true,
        relatedSaleActiveApproval: true,
      }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-approved-offset',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-approved-offset-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmount: 1000,
          commissionAmount: 90,
          refundAmount: 100,
          netAmount: 810,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'approved-sale-with-approved-refund',
                settlementApprovalLineId: 'approval-line-approved-sale-with-approved-refund',
                amountSnapshot: 900,
              },
              {
                financeLedgerEntryId: 'approved-refund-offset',
                settlementApprovalLineId: 'approval-line-approved-refund-offset',
                amountSnapshot: -90,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-approved-offset',
      lineCount: 2,
      netAmount: '810.00',
    });
  });

  it('excludes sales from payout batch preparation before the settlement delay passes', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-delay-pending',
        entryType: 'sale',
        amount: 1000,
        deliveredAt: new Date('2999-01-01T00:00:00Z'),
      }),
      buildEntry({
        id: 'sale-14-day-delay',
        entryType: 'sale',
        amount: 500,
        deliveredAt: new Date('2026-06-01T00:00:00Z'),
        settlementDelayDaysSnapshot: 14,
        activeSettlementApproval: true,
      }),
      buildEntry({ id: 'refund-payable', entryType: 'refund', amount: 100, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-delay',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-06-15T11:00:00Z'),
      updatedAt: new Date('2026-06-15T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-delay-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-06-15T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmount: 500,
          commissionAmount: 40,
          refundAmount: 100,
          netAmount: 360,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'sale-14-day-delay',
                settlementApprovalLineId: 'approval-line-sale-14-day-delay',
                amountSnapshot: 450,
              },
              {
                financeLedgerEntryId: 'refund-payable',
                settlementApprovalLineId: 'approval-line-refund-payable',
                amountSnapshot: -90,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-delay',
      lineCount: 2,
      netAmount: '360.00',
    });
  });

  it('excludes Shopify-approved open return sales from payout batch preparation', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-approved-return',
        entryType: 'sale',
        amount: 1000,
        returnRecords: [{
          id: 'return-approved',
          status: 'requested',
          returnLifecycleStatus: 'approved',
        }],
      }),
      buildEntry({
        id: 'sale-legacy-approved-return',
        entryType: 'sale',
        amount: 600,
        returnRecords: [{
          id: 'return-legacy-approved',
          status: 'approved',
          returnLifecycleStatus: null,
        }],
      }),
      buildEntry({
        id: 'sale-requested-return',
        entryType: 'sale',
        amount: 500,
        activeSettlementApproval: true,
        returnRecords: [{
          id: 'return-requested',
          status: 'requested',
          returnLifecycleStatus: 'requested',
        }],
      }),
      buildEntry({ id: 'refund-row', entryType: 'refund', amount: 100, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-open-return',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-open-return-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmount: 500,
          commissionAmount: 40,
          refundAmount: 100,
          netAmount: 360,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'sale-requested-return',
                settlementApprovalLineId: 'approval-line-sale-requested-return',
                amountSnapshot: 450,
              },
              {
                financeLedgerEntryId: 'refund-row',
                settlementApprovalLineId: 'approval-line-refund-row',
                amountSnapshot: -90,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-open-return',
      lineCount: 2,
      netAmount: '360.00',
    });
  });

  it('keeps processed refund impact eligible instead of applying open-return hold', async () => {
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({
        id: 'sale-refund-processed',
        entryType: 'sale',
        amount: 1000,
        activeSettlementApproval: true,
        approvedRefundOffsetRepresented: true,
        refundRecords: [{ id: 'refund-processed', sourceShopifyRefundId: 'refund-1', amount: 100 }],
        returnRecords: [{
          id: 'return-approved-processed',
          status: 'processed',
          returnLifecycleStatus: 'approved',
          sourceShopifyRefundId: 'refund-1',
        }],
      }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-processed-refund',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-processed-refund-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lines: {
            create: [
              {
                financeLedgerEntryId: 'sale-refund-processed',
                settlementApprovalLineId: 'approval-line-sale-refund-processed',
                amountSnapshot: 900,
              },
            ],
          },
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-processed-refund',
      lineCount: 1,
    });
  });

  it('offsets future payout against outstanding vendor debt and carries remaining debt', async () => {
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([
      {
        type: 'VENDOR_DEBT_CREATED',
        amountMinor: -100000,
        payoutBatch: null,
      },
    ]);
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'sale-payable-with-debt', entryType: 'sale', amount: 1000, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-debt-carry',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-debt-carry-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmount: 1000,
          commissionAmount: 100,
          netAmount: 0,
          lines: {
            create: [
              {
                financeLedgerEntryId: 'sale-payable-with-debt',
                settlementApprovalLineId: 'approval-line-sale-payable-with-debt',
                amountSnapshot: 900,
              },
            ],
          },
        }),
      }),
    );
    expect(prismaMock.vendorBalanceEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'batch-debt-carry:VENDOR_DEBT_OFFSET' },
        create: expect.objectContaining({
          vendorId: 'demo-vendor-a',
          type: 'VENDOR_DEBT_OFFSET',
          amountMinor: 90000,
          payoutBatchId: 'batch-debt-carry',
          metadataJson: expect.objectContaining({
            grossPayableMinor: 90000,
            outstandingDebtMinor: 100000,
            remainingDebtMinor: 10000,
          }),
        }),
      }),
    );
    expect(batch).toMatchObject({
      id: 'batch-debt-carry',
      netAmount: '0.00',
      payableBeforeDebtOffset: '900.00',
      outstandingDebtAmount: '1000.00',
      debtOffsetAmount: '900.00',
      remainingDebtAmount: '100.00',
      warning: 'Vendor debt remains after this payout draft.',
    });
  });

  it('consumes correction debt through existing payout preparation without merging its source event', async () => {
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([
      { type: 'VENDOR_DEBT_CREATED', amountMinor: -15000, sourceType: 'financial_correction', sourceId: 'correction-1', payoutBatch: null },
    ]);
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'sale-after-correction', entryType: 'sale', amount: 444.44, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-after-correction', ...data,
      createdAt: new Date('2026-09-25T12:00:00Z'), updatedAt: new Date('2026-09-25T12:00:00Z'),
      lines: data.lines.create.map((line: Record<string, unknown>, index: number) => ({ id: `line-${index}`, ...line, createdAt: new Date('2026-09-25T12:00:00Z') })),
      correctionCreditLines: [],
      correctionDeductionLines: [],
      approvedDeductionLines: [],
    }));
    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');
    expect(batch).toMatchObject({ payableBeforeDebtOffset: '400.00', outstandingDebtAmount: '150.00',
      debtOffsetAmount: '150.00', netAmount: '250.00', remainingDebtAmount: '0.00' });
    expect(prismaMock.vendorBalanceEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ type: 'VENDOR_DEBT_OFFSET', amountMinor: 15000, payoutBatchId: 'batch-after-correction' }),
    }));
    expect(prismaMock.vendorBalanceEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { vendorId: 'demo-vendor-a', currency: 'TRY' },
    }));
  });

  it('offsets debt and clears it when payable is larger than outstanding debt', async () => {
    prismaMock.vendorBalanceEvent.findMany.mockResolvedValue([
      {
        type: 'VENDOR_DEBT_CREATED',
        amountMinor: -10000,
        payoutBatch: null,
      },
    ]);
    prismaMock.financeLedgerEntry.findMany.mockResolvedValue([
      buildEntry({ id: 'sale-clears-debt', entryType: 'sale', amount: 1000, activeSettlementApproval: true }),
    ]);
    prismaMock.payoutBatch.create.mockImplementation(async ({ data }) => ({
      id: 'batch-debt-cleared',
      vendorId: data.vendorId,
      status: data.status,
      grossAmount: data.grossAmount,
      commissionAmount: data.commissionAmount,
      commissionVatAmount: data.commissionVatAmount,
      shippingDeductionAmount: data.shippingDeductionAmount,
      refundAmount: data.refundAmount,
      netAmount: data.netAmount,
      currency: data.currency,
      createdByUserId: data.createdByUserId,
      createdAt: new Date('2026-05-13T11:00:00Z'),
      updatedAt: new Date('2026-05-13T11:00:00Z'),
      lines: data.lines.create.map((line: { financeLedgerEntryId: string; amountSnapshot: number }, index: number) => ({
        id: `batch-line-debt-cleared-${index}`,
        financeLedgerEntryId: line.financeLedgerEntryId,
        amountSnapshot: line.amountSnapshot,
        createdAt: new Date('2026-05-13T11:00:00Z'),
      })),
    }));

    const batch = await preparePayoutBatch({ vendorId: 'demo-vendor-a' }, 'admin-user');

    expect(prismaMock.payoutBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          netAmount: 800,
        }),
      }),
    );
    expect(prismaMock.vendorBalanceEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          amountMinor: 10000,
          metadataJson: expect.objectContaining({
            grossPayableMinor: 90000,
            outstandingDebtMinor: 10000,
            remainingDebtMinor: 0,
          }),
        }),
      }),
    );
    expect(batch).toMatchObject({
      netAmount: '800.00',
      payableBeforeDebtOffset: '900.00',
      outstandingDebtAmount: '100.00',
      debtOffsetAmount: '100.00',
      remainingDebtAmount: '0.00',
      warning: null,
    });
  });

  it('moves a clean draft payout batch to review', async () => {
    const sale = buildEntry({ id: 'sale-clean-review', entryType: 'sale', amount: 1000, batched: true, activeSettlementApproval: true });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    const reviewed = await markPayoutBatchReview('batch-review');

    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'batch-review', vendorId: 'demo-vendor-a', status: 'DRAFT', paidAt: null },
        data: { status: 'REVIEW' },
      }),
    );
    expect(reviewed).toMatchObject({
      id: 'batch-review',
      status: 'review',
      lineCount: 1,
    });
  });

  it('blocks review when canonical full-order cancellation appears after preparation', async () => {
    const sale = buildEntry({
      id: 'sale-cancelled-conflict-review',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'full_order_cancelled',
          reason: 'Full Shopify order cancellation blocks this operation.',
          financeLedgerEntryId: 'sale-cancelled-conflict-review',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks Mark Paid revalidation for a conflict-cancelled review batch', async () => {
    const sale = buildEntry({
      id: 'sale-cancelled-conflict-paid',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ], 'REVIEW');
    prismaMock.payoutBatch.findUnique.mockResolvedValue(batch);

    await expect(markPayoutBatchPaid(
      'batch-review',
      { paidAt: '2026-07-12T08:30:00.000Z' },
      'admin-user',
    )).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'full_order_cancelled',
          financeLedgerEntryId: 'sale-cancelled-conflict-paid',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
  });

  it('blocks review when a payout batch line is missing approved settlement backing', async () => {
    const sale = buildEntry({ id: 'sale-no-approved-review', entryType: 'sale', amount: 1000, batched: true });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: [
        expect.objectContaining({
          code: 'settlement_approval_line_missing',
          reason: 'Payout line is not linked to an exact approved settlement line.',
          financeLedgerEntryId: 'sale-no-approved-review',
        }),
      ],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('reviews a legacy line only when its ledger has one exact approved settlement line', async () => {
    const sale = buildEntry({ id: 'legacy-sale', entryType: 'sale', amount: 1000, batched: true,
      activeSettlementApproval: true });
    const line = { ...buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      settlementApprovalLineId: null, settlementApprovalLine: null };
    mockTransitionBatch(buildTransitionBatch([line]));
    prismaMock.settlementApprovalLine.findMany.mockResolvedValue([sale.settlementApprovalLines[0]]);

    await expect(markPayoutBatchReview('batch-review')).resolves.toMatchObject({ status: 'review' });
    expect(prismaMock.settlementApprovalLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { financeLedgerEntryId: sale.id }, take: 2,
    }));
    expect(prismaMock.payoutBatchLine.findFirst).toHaveBeenCalled();
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-review', vendorId: 'demo-vendor-a', status: 'DRAFT', paidAt: null },
      data: { status: 'REVIEW' },
    }));
  });

  it('rejects ambiguous legacy lineage even when only one settlement is approved', async () => {
    const sale = buildEntry({ id: 'legacy-ambiguous', entryType: 'sale', amount: 1000, batched: true,
      activeSettlementApproval: true });
    const cancelled = { ...sale.settlementApprovalLines[0], id: 'cancelled-line',
      settlementApproval: { ...sale.settlementApprovalLines[0].settlementApproval, status: 'CANCELLED' } };
    const line = { ...buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      settlementApprovalLineId: null, settlementApprovalLine: null };
    mockTransitionBatch(buildTransitionBatch([line]));
    prismaMock.settlementApprovalLine.findMany.mockResolvedValue([
      sale.settlementApprovalLines[0], cancelled,
    ]);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([expect.objectContaining({ code: 'settlement_approval_line_ambiguous' })]),
    });
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
  });

  it('never replaces a present but invalid direct link with ledger-derived lineage', async () => {
    const sale = buildEntry({ id: 'modern-invalid', entryType: 'sale', amount: 1000, batched: true,
      activeSettlementApproval: true });
    const line = { ...buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      settlementApprovalLineId: 'broken-direct-line', settlementApprovalLine: null };
    mockTransitionBatch(buildTransitionBatch([line]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([expect.objectContaining({ code: 'settlement_approval_line_missing' })]),
    });
    expect(prismaMock.settlementApprovalLine.findMany).not.toHaveBeenCalled();
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a unique legacy line whose settlement is cancelled', async () => {
    const sale = buildEntry({ id: 'legacy-cancelled', entryType: 'sale', amount: 1000, batched: true,
      settlementApprovalStatus: 'CANCELLED' });
    const line = { ...buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      settlementApprovalLineId: null, settlementApprovalLine: null };
    mockTransitionBatch(buildTransitionBatch([line]));
    prismaMock.settlementApprovalLine.findMany.mockResolvedValue([sale.settlementApprovalLines[0]]);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([expect.objectContaining({ code: 'settlement_approval_not_approved' })]),
    });
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
  });

  it('resolves each legacy line of a pooled payout independently', async () => {
    const first = buildEntry({ id: 'legacy-pooled-a', entryType: 'sale', amount: 1000, batched: true,
      activeSettlementApproval: true });
    const second = buildEntry({ id: 'legacy-pooled-b', entryType: 'sale', amount: 2000, batched: true,
      activeSettlementApproval: true });
    const lines = [first, second].map((entry) => ({
      ...buildTransitionLine({ entry, amountSnapshot: entry === first ? 900 : 1800 }),
      settlementApprovalLineId: null, settlementApprovalLine: null,
    }));
    mockTransitionBatch(buildTransitionBatch(lines));
    prismaMock.settlementApprovalLine.findMany.mockImplementation(async ({ where }) =>
      [first, second].filter((entry) => entry.id === where.financeLedgerEntryId)
        .map((entry) => entry.settlementApprovalLines[0]));

    await expect(markPayoutBatchReview('batch-review')).resolves.toMatchObject({ status: 'review' });
    expect(prismaMock.settlementApprovalLine.findMany).toHaveBeenCalledTimes(2);
  });

  it('uses the proven legacy settlement-line identity for Mark Paid events without backfilling', async () => {
    const paidAt = '2026-06-02T08:30:00.000Z';
    const sale = buildEntry({ id: 'legacy-paid', entryType: 'sale', amount: 1000, batched: true,
      activeSettlementApproval: true });
    const line = { ...buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      settlementApprovalLineId: null, settlementApprovalLine: null };
    const batch = buildTransitionBatch([line], 'REVIEW');
    mockMarkPaidBatch(batch, { ...batch, status: 'PAID', paidAt: new Date(paidAt) });
    prismaMock.settlementApprovalLine.findMany.mockResolvedValue([sale.settlementApprovalLines[0]]);

    await expect(markPayoutBatchPaid('batch-review', { paidAt }, 'admin-user'))
      .resolves.toMatchObject({ status: 'paid' });
    expect(prismaMock.financeEvent.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({
        idempotencyKey: 'payout-batch:batch-review:mark-paid:approval-line-legacy-paid',
        metadataJson: expect.objectContaining({ settlementApprovalLineId: 'approval-line-legacy-paid' }),
      })], skipDuplicates: true,
    });
  });

  it('blocks review when allocation enters cancel/refund review', async () => {
    const sale = buildEntry({
      id: 'sale-cancel-refund-review-transition',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      cancelRefundReviewStatus: 'SHOPIFY_ACTION_PENDING',
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'cancel_refund_review_active',
          reason: 'Allocation is under cancel/refund review and cannot move through settlement or payout.',
          financeLedgerEntryId: 'sale-cancel-refund-review-transition',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks payout transition when customer cancellation becomes pending after batch creation', async () => {
    const sale = buildEntry({
      id: 'sale-cancellation-race',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      customerCancellationRequestStatus: 'PENDING',
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'customer_cancellation_pending',
          reason: expect.stringContaining('CUSTOMER_CANCELLATION_PENDING'),
          financeLedgerEntryId: 'sale-cancellation-race',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks payout transition while an approved refund is not yet executed', async () => {
    const sale = buildEntry({
      id: 'sale-approved-for-refund-transition',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      customerCancellationRequestStatus: 'APPROVED_FOR_REFUND',
      customerCancellationItemStatus: 'APPROVED_FOR_REFUND',
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'customer_cancellation_pending',
          financeLedgerEntryId: 'sale-approved-for-refund-transition',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when allocation becomes vendor-blocked', async () => {
    const sale = buildEntry({
      id: 'sale-vendor-blocked-transition',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      allocationStatus: 'VENDOR_BLOCKED',
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([
        expect.objectContaining({
          code: 'vendor_blocked_finance_hold_active',
          reason: 'Vendor allocation is blocked and awaiting admin resolution.',
          financeLedgerEntryId: 'sale-vendor-blocked-transition',
        }),
      ]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('does not apply vendor-blocked transition hold after refund resolution', async () => {
    const sale = buildEntry({
      id: 'sale-vendor-blocked-refunded-transition',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      approvedRefundOffsetRepresented: true,
      allocationStatus: 'VENDOR_BLOCKED',
      cancelRefundReviewStatus: 'RESOLVED',
      refundRecords: [{
        id: 'refund-resolved',
        sourceShopifyRefundId: 'refund-resolved',
        amount: 100,
        createdAt: new Date('2026-05-13T10:00:00Z'),
      }],
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).resolves.toMatchObject({
      status: 'review',
    });
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-review', vendorId: 'demo-vendor-a', status: 'DRAFT', paidAt: null },
      data: expect.objectContaining({ status: 'REVIEW' }),
    }));
  });

  it('blocks review when a refund arrived after batch creation', async () => {
    const sale = buildEntry({
      id: 'sale-late-refund',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      approvedRefundOffsetRepresented: true,
      refundRecords: [{
        id: 'refund-late',
        sourceShopifyRefundId: 'refund-late',
        amount: 100,
        createdAt: new Date('2026-05-14T11:00:00Z'),
      }],
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      message: 'Payout batch requires revision because financial facts changed after batch creation.',
      blockers: [expect.objectContaining({ code: 'refund_arrived_after_batch_creation' })],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when a related refund row is held for payout offset', async () => {
    const sale = buildEntry({
      id: 'sale-refund-hold',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    }) as any;
    sale.vendorAllocation.refundRecords = [
      { id: 'refund-record-held', sourceShopifyRefundId: 'refund-source-held', amount: 100 },
    ];
    sale.vendorAllocation.financeEntries.push({
        id: 'refund-held',
        vendorId: 'demo-vendor-a',
        entryType: 'refund',
        payoutStatus: 'HOLD',
        settlementStatus: 'PARTIALLY_REFUNDED',
        settlementHoldReason: 'Refund offset required before payout.',
        commissionPercentSnapshot: 10,
        commissionVatPercentSnapshot: 0,
        payoutBatchLines: [],
        settlementApprovalLines: [],
        refundEvidenceSnapshot: {
          refundFinanceLedgerEntryId: 'refund-held',
          refundRecordId: 'refund-record-held',
          sourceShopifyRefundId: 'refund-source-held',
          vendorAllocationId: sale.vendorAllocation.id,
          historicalEconomicVendorId: 'demo-vendor-a',
          historicalSaleFinanceLedgerEntryId: sale.id,
        },
        refundAdjustments: [],
      });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    try {
      await markPayoutBatchReview('batch-review');
      throw new Error('Expected transition to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(PayoutBatchTransitionRevalidationError);
      expect(error).toMatchObject({
        blockers: expect.arrayContaining([
          expect.objectContaining({ code: 'refund_offset_required_before_payout' }),
          expect.objectContaining({ code: 'ledger_row_no_longer_eligible' }),
        ]),
      });
    }
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when the payout amount snapshot no longer matches current truth', async () => {
    const sale = buildEntry({
      id: 'sale-amount-changed',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 899 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: [expect.objectContaining({ code: 'payout_amount_changed_since_batch_creation' })],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('does not let reconstructed ledger economics override the approved payout amount', async () => {
    const sale = buildEntry({
      id: 'sale-ledger-economics-changed',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      settlementPayableImpactMinor: 88000,
    });
    sale.amount = 5000;
    sale.commissionPercentSnapshot = 35;
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 880 }),
    ]);
    mockTransitionBatch(batch);

    await expect(markPayoutBatchReview('batch-review')).resolves.toMatchObject({
      status: 'review',
    });
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalled();
  });

  it('blocks review when the exact settlement line is also linked to another active payout', async () => {
    const sale = buildEntry({
      id: 'sale-review-membership-conflict',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    sale.settlementApprovalLines[0].payoutBatchLines.push({
      payoutBatch: { id: 'other-review-batch', status: 'REVIEW' },
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: [expect.objectContaining({
        code: 'settlement_approval_line_membership_conflict',
      })],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks Mark Paid when the exact approved settlement amount no longer matches the payout line', async () => {
    const sale = buildEntry({
      id: 'sale-mark-paid-mismatch',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 899 }),
    ], 'REVIEW');
    prismaMock.payoutBatch.findUnique.mockResolvedValue(batch);

    await expect(markPayoutBatchPaid(
      'batch-review',
      { paidAt: '2026-07-12T08:30:00.000Z' },
      'admin-user',
    )).rejects.toMatchObject({
      blockers: [expect.objectContaining({ code: 'payout_amount_changed_since_batch_creation' })],
    });
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
  });

  it('blocks review when an approved return hold is active', async () => {
    const sale = buildEntry({
      id: 'sale-active-return-hold',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      returnRecords: [{
        id: 'return-approved',
        status: 'requested',
        returnLifecycleStatus: 'approved',
      }],
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    try {
      await markPayoutBatchReview('batch-review');
      throw new Error('Expected transition to fail.');
    } catch (error) {
      expect(error).toMatchObject({
        blockers: expect.arrayContaining([expect.objectContaining({ code: 'approved_return_hold_active' })]),
      });
    }
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when a ledger row is already paid', async () => {
    const sale = buildEntry({
      id: 'sale-paid-after-batch',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      payoutStatus: 'PAID',
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    try {
      await markPayoutBatchReview('batch-review');
      throw new Error('Expected transition to fail.');
    } catch (error) {
      expect(error).toMatchObject({
        blockers: expect.arrayContaining([expect.objectContaining({ code: 'ledger_row_paid' })]),
      });
    }
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when a ledger row is missing', async () => {
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: null, amountSnapshot: 900, financeLedgerEntryId: 'missing-ledger' }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: expect.arrayContaining([expect.objectContaining({
        code: 'ledger_row_missing',
        financeLedgerEntryId: 'missing-ledger',
      })]),
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when a ledger row has been voided', async () => {
    const sale = buildEntry({
      id: 'sale-voided-after-batch',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
      voidedAt: new Date('2026-06-21T10:00:00.000Z'),
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: [
        expect.objectContaining({
          code: 'ledger_row_voided',
          financeLedgerEntryId: 'sale-voided-after-batch',
        }),
      ],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('blocks review when an open finance integrity alert exists for the allocation', async () => {
    const sale = buildEntry({
      id: 'sale-integrity-alert',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    mockTransitionBatch(buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ]));
    prismaMock.financeIntegrityAlert.findMany.mockResolvedValueOnce([
      {
        id: 'alert-1',
        dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-sale-integrity-alert',
        severity: 'critical',
        category: 'multiple_active_sale_ledgers',
        reason: 'Multiple active sale ledgers exist for allocation.',
        vendorAllocationId: 'alloc-sale-integrity-alert',
        allocationEconomicTransferId: null,
      },
    ]);

    await expect(markPayoutBatchReview('batch-review')).rejects.toMatchObject({
      blockers: [
        expect.objectContaining({
          code: 'finance_integrity_alert_open',
          reason: 'Money movement blocked by blocking finance integrity alert: multiple_active_sale_ledgers.',
          financeLedgerEntryId: 'sale-integrity-alert',
          metadata: expect.objectContaining({
            alertCategory: 'multiple_active_sale_ledgers',
            alertSeverity: 'critical',
            dedupeKey: 'finance-integrity:multiple_active_sale_ledgers:allocation:alloc-sale-integrity-alert',
          }),
        }),
      ],
    });
    expect(prismaMock.payoutBatch.update).not.toHaveBeenCalled();
  });

  it('keeps an unchanged refund offset line valid during review transition', async () => {
    const refund = buildEntry({
      id: 'refund-offset-in-batch',
      entryType: 'refund',
      amount: 100,
      batched: true,
      activeSettlementApproval: true,
      refundRecords: [{
        id: 'refund-before-batch',
        sourceShopifyRefundId: 'refund-before-batch',
        amount: 100,
        createdAt: new Date('2026-05-12T11:00:00Z'),
      }],
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: refund, amountSnapshot: -90 }),
    ]);
    mockTransitionBatch(batch);

    const reviewed = await markPayoutBatchReview('batch-review');

    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalled();
    expect(reviewed).toMatchObject({
      status: 'review',
      lineCount: 1,
    });
  });

  it('marks a review payout batch paid with manual EFT evidence', async () => {
    const paidAt = '2026-06-02T08:30:00.000Z';
    const sale = buildEntry({
      id: 'sale-mark-paid',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    const refund = buildEntry({
      id: 'refund-mark-paid',
      entryType: 'refund',
      amount: 100,
      batched: true,
      activeSettlementApproval: true,
      refundRecords: [{
        id: 'refund-mark-paid-record',
        sourceShopifyRefundId: 'refund-mark-paid-record',
        amount: 100,
        createdAt: new Date('2026-05-12T11:00:00Z'),
      }],
    });
    const batch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
      buildTransitionLine({ entry: refund, amountSnapshot: -90 }),
    ], 'REVIEW');
    const paidBatch = {
      ...batch,
      status: 'PAID',
      paidAt: new Date(paidAt),
      paidByUserId: 'admin-user',
      paymentReference: 'EFT-123',
      internalNote: 'Paid from bank portal',
      updatedAt: new Date('2026-06-02T08:31:00.000Z'),
    };
    mockMarkPaidBatch(batch, paidBatch);

    const paid = await markPayoutBatchPaid(
      'batch-review',
      {
        paidAt,
        paymentReference: ' EFT-123 ',
        internalNote: ' Paid from bank portal ',
      },
      'admin-user',
    );

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(4);
    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0])
      .toBeLessThan(prismaMock.payoutBatch.findUnique.mock.invocationCallOrder[0]);
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'batch-review',
        status: 'REVIEW',
      },
      data: {
        status: 'PAID',
        paidAt: new Date(paidAt),
        paidByUserId: 'admin-user',
        paymentReference: 'EFT-123',
        internalNote: 'Paid from bank portal',
      },
    });
    expect(prismaMock.financeLedgerEntry.updateMany).toHaveBeenCalledWith({
      where: {
        id: {
          in: ['sale-mark-paid', 'refund-mark-paid'],
        },
      },
      data: {
        payoutStatus: 'PAID',
        settlementStatus: 'SETTLED',
        settledAt: new Date(paidAt),
      },
    });
    expect(prismaMock.financeEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          vendorId: 'demo-vendor-a',
          financeLedgerEntryId: 'sale-mark-paid',
          eventType: 'PAYOUT_PAID',
          amountMinor: 90000,
          currency: 'TRY',
          referenceType: 'payout_batch',
          referenceId: 'batch-review',
          createdBy: 'admin-user',
          idempotencyKey: 'payout-batch:batch-review:mark-paid:approval-line-sale-mark-paid',
          metadataJson: expect.objectContaining({
            paymentSource: 'manual_eft',
            payoutBatchId: 'batch-review',
            settlementApprovalLineId: 'approval-line-sale-mark-paid',
            paidAt,
            paidByUserId: 'admin-user',
            paymentReference: 'EFT-123',
            internalNote: 'Paid from bank portal',
          }),
        }),
        expect.objectContaining({
          financeLedgerEntryId: 'refund-mark-paid',
          eventType: 'PAYOUT_PAID',
          amountMinor: -9000,
          idempotencyKey: 'payout-batch:batch-review:mark-paid:approval-line-refund-mark-paid',
        }),
      ],
      skipDuplicates: true,
    });
    expect(paid).toMatchObject({
      id: 'batch-review',
      status: 'paid',
      paidAt,
      paidByUserId: 'admin-user',
      paymentReference: 'EFT-123',
      internalNote: 'Paid from bank portal',
      lineCount: 2,
    });
  });

  it('marks two approved slices of one refund ledger paid without losing exact line identity', async () => {
    const paidAt = '2026-06-02T08:30:00.000Z';
    const adjustment = buildEntry({
      id: 'refund-ledger-split-paid',
      entryType: 'refund',
      amount: 100,
      batched: true,
      activeSettlementApproval: true,
      settlementLineType: 'REFUND_ADJUSTMENT',
      settlementPayableImpactMinor: -8800,
    });
    const firstApprovedLine = adjustment.settlementApprovalLines[0];
    firstApprovedLine.id = 'approved-slice-88';
    firstApprovedLine.amountMinor = 8800;
    const remainderApprovedLine = {
      ...firstApprovedLine,
      id: 'approved-slice-12',
      amountMinor: 1200,
      payableImpactMinor: -1200,
      settlementApproval: {
        ...firstApprovedLine.settlementApproval,
        id: 'approval-slice-12',
      },
      payoutBatchLines: [{ payoutBatch: { id: 'batch-review', status: 'REVIEW' } }],
    };
    const firstLine = buildTransitionLine({ entry: adjustment, amountSnapshot: -88 });
    const remainderLine = {
      ...firstLine,
      id: 'batch-line-approved-slice-12',
      settlementApprovalLineId: remainderApprovedLine.id,
      amountSnapshot: -12,
      settlementApprovalLine: remainderApprovedLine,
    };
    const batch = buildTransitionBatch([firstLine, remainderLine], 'REVIEW');
    const paidBatch = {
      ...batch,
      status: 'PAID',
      paidAt: new Date(paidAt),
      paidByUserId: 'admin-user',
    };
    mockMarkPaidBatch(batch, paidBatch);

    await markPayoutBatchPaid('batch-review', { paidAt }, 'admin-user');

    expect(prismaMock.financeLedgerEntry.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['refund-ledger-split-paid'] } },
    }));
    expect(prismaMock.financeEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          amountMinor: -8800,
          idempotencyKey: 'payout-batch:batch-review:mark-paid:approved-slice-88',
        }),
        expect.objectContaining({
          amountMinor: -1200,
          idempotencyKey: 'payout-batch:batch-review:mark-paid:approved-slice-12',
        }),
      ]),
    }));
  });

  it('rejects cancellation of a paid payout batch without changing paid evidence', async () => {
    const paidAt = new Date('2026-06-02T08:30:00.000Z');
    const paidBatch = {
      ...buildTransitionBatch([], 'PAID'),
      paidAt,
      paidByUserId: 'admin-user',
      paymentReference: 'EFT-PAID-1',
    };
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce({
      status: paidBatch.status,
      paidAt: paidBatch.paidAt,
    });

    await expect(cancelPayoutBatch('batch-review'))
      .rejects.toThrow('Paid payout batches cannot be cancelled.');

    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'batch-review',
        vendorId: 'demo-vendor-a',
        status: { notIn: ['PAID', 'CASHLESS_COMPLETED', 'CANCELLED', 'REVIEW'] },
        paidAt: null,
      },
      data: { status: 'CANCELLED' },
    });
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeEvent.createMany).not.toHaveBeenCalled();
    expect(paidBatch).toMatchObject({
      status: 'PAID',
      paidAt,
      paidByUserId: 'admin-user',
      paymentReference: 'EFT-PAID-1',
    });
  });

  it('fails closed when paidAt evidence exists on a non-paid payout batch', async () => {
    const paidAt = new Date('2026-06-02T08:30:00.000Z');
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce({
      status: 'REVIEW',
      paidAt,
    });

    await expect(cancelPayoutBatch('batch-review'))
      .rejects.toThrow('Paid payout batches cannot be cancelled.');
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ paidAt: null }),
    }));
  });

  it('cancels a legitimately cancellable non-paid payout batch', async () => {
    const draftBatch = buildTransitionBatch([], 'DRAFT');
    const cancelledBatch = {
      ...draftBatch,
      status: 'CANCELLED',
      updatedAt: new Date('2026-06-02T08:31:00.000Z'),
    };
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(cancelledBatch);

    await expect(cancelPayoutBatch('batch-review')).resolves.toMatchObject({
      id: 'batch-review',
      status: 'cancelled',
    });
  });

  it('rejects ordinary REVIEW cancellation without releasing payout sources', async () => {
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce({ status: 'REVIEW', paidAt: null });
    await expect(cancelPayoutBatch('batch-review')).rejects.toThrow('REVIEW_GENERAL_CANCELLATION_FORBIDDEN');
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: { notIn: ['PAID', 'CASHLESS_COMPLETED', 'CANCELLED', 'REVIEW'] } }),
    }));
    expect(prismaMock.financialCorrectionCreditPayoutLine.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financialCorrectionDeductionPayoutLine.updateMany).not.toHaveBeenCalled();
  });

  it('releases every supported correction payout source in the DRAFT-only cancellation', async () => {
    const cancelledAt = new Date('2026-06-02T08:31:00.000Z');
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 1 });

    await cancelDraftPayoutBatchWithClient(prismaMock as never, 'batch-review', cancelledAt);

    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch-review', status: 'DRAFT', paidAt: null },
      data: { status: 'CANCELLED' },
    });
    for (const source of [prismaMock.financialCorrectionCreditPayoutLine,
      prismaMock.financialCorrectionDeductionPayoutLine,
      prismaMock.financialCorrectionApprovedDeductionPayoutLine]) {
      expect(source.updateMany).toHaveBeenCalledWith({
        where: { payoutBatchId: 'batch-review', status: 'ACTIVE' },
        data: { status: 'CANCELLED', cancelledAt },
      });
    }
  });

  it('releases every supported correction payout source in the REVIEW correction cancellation', async () => {
    const cancelledAt = new Date('2026-09-26T08:31:00.000Z');
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 1 });

    await cancelReviewPayoutBatchWithClient(prismaMock as never, 'batch-review', cancelledAt);

    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch-review', status: 'REVIEW', paidAt: null },
      data: { status: 'CANCELLED' },
    });
    for (const source of [prismaMock.financialCorrectionCreditPayoutLine,
      prismaMock.financialCorrectionDeductionPayoutLine,
      prismaMock.financialCorrectionApprovedDeductionPayoutLine]) {
      expect(source.updateMany).toHaveBeenCalledWith({
        where: { payoutBatchId: 'batch-review', status: 'ACTIVE' },
        data: { status: 'CANCELLED', cancelledAt },
      });
    }
  });

  it('keeps paid as the terminal winner when Mark Paid completes before Cancel', async () => {
    const paidAt = '2026-06-02T08:30:00.000Z';
    const sale = buildEntry({
      id: 'sale-paid-before-cancel',
      entryType: 'sale',
      amount: 1000,
      batched: true,
      activeSettlementApproval: true,
    });
    const reviewBatch = buildTransitionBatch([
      buildTransitionLine({ entry: sale, amountSnapshot: 900 }),
    ], 'REVIEW');
    const paidBatch = {
      ...reviewBatch,
      status: 'PAID',
      paidAt: new Date(paidAt),
      paidByUserId: 'admin-user',
    };
    mockMarkPaidBatch(reviewBatch, paidBatch);

    await markPayoutBatchPaid('batch-review', { paidAt }, 'admin-user');

    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce({
      status: 'PAID',
      paidAt: new Date(paidAt),
    });
    await expect(cancelPayoutBatch('batch-review'))
      .rejects.toThrow('Paid payout batches cannot be cancelled.');
  });

  it('keeps cancelled as the terminal winner when Cancel completes before Mark Paid', async () => {
    const cancelledBatch = {
      ...buildTransitionBatch([], 'DRAFT'),
      status: 'CANCELLED',
      updatedAt: new Date('2026-06-02T08:31:00.000Z'),
    };
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(cancelledBatch);

    await cancelPayoutBatch('batch-review');

    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(cancelledBatch);
    await expect(markPayoutBatchPaid(
      'batch-review',
      { paidAt: '2026-06-02T08:32:00.000Z' },
      'admin-user',
    )).rejects.toThrow('Cancelled payout batches cannot be marked paid.');
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeEvent.createMany).not.toHaveBeenCalled();
  });

  it('cannot overwrite a payout batch that becomes paid before the cancellation CAS', async () => {
    prismaMock.payoutBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce({
      status: 'PAID',
      paidAt: new Date('2026-06-02T08:30:00.000Z'),
    });

    await expect(cancelPayoutBatch('batch-review'))
      .rejects.toThrow('Paid payout batches cannot be cancelled.');
    expect(prismaMock.payoutBatch.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.payoutBatch.findUnique).toHaveBeenCalledTimes(1);
  });

  it('rejects a payout batch that is already paid', async () => {
    const batch = buildTransitionBatch([
      buildTransitionLine({
        entry: buildEntry({
          id: 'sale-already-paid-batch',
          entryType: 'sale',
          amount: 1000,
          batched: true,
          activeSettlementApproval: true,
          cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
        }),
        amountSnapshot: 900,
      }),
    ], 'PAID');
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(batch);

    await expect(markPayoutBatchPaid('batch-review', { paidAt: '2026-06-02T08:30:00.000Z' }, 'admin-user'))
      .rejects.toThrow('Payout batch is already paid.');
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeEvent.createMany).not.toHaveBeenCalled();
  });

  it('rejects a cancelled payout batch', async () => {
    const batch = buildTransitionBatch([
      buildTransitionLine({
        entry: buildEntry({ id: 'sale-cancelled-batch', entryType: 'sale', amount: 1000, batched: true, activeSettlementApproval: true }),
        amountSnapshot: 900,
      }),
    ], 'CANCELLED');
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(batch);

    await expect(markPayoutBatchPaid('batch-review', { paidAt: '2026-06-02T08:30:00.000Z' }, 'admin-user'))
      .rejects.toThrow('Cancelled payout batches cannot be marked paid.');
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeEvent.createMany).not.toHaveBeenCalled();
  });

  it('rejects a payout batch outside review state', async () => {
    const batch = buildTransitionBatch([
      buildTransitionLine({
        entry: buildEntry({ id: 'sale-draft-batch', entryType: 'sale', amount: 1000, batched: true, activeSettlementApproval: true }),
        amountSnapshot: 900,
      }),
    ], 'DRAFT');
    prismaMock.payoutBatch.findUnique.mockResolvedValueOnce(batch);

    await expect(markPayoutBatchPaid('batch-review', { paidAt: '2026-06-02T08:30:00.000Z' }, 'admin-user'))
      .rejects.toThrow('Only review payout batches can be marked paid.');
    expect(prismaMock.payoutBatch.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeLedgerEntry.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.financeEvent.createMany).not.toHaveBeenCalled();
  });
});
