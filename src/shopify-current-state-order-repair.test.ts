import { describe, expect, it, vi } from 'vitest';
vi.mock('../backend/src/modules/finance/financial-vendor-coordination.service.js',()=>({coordinateOrderFinancialVendors:vi.fn(async()=>{}),coordinateAllocationFinancialVendors:vi.fn(async()=>{})}));

vi.mock('../backend/src/modules/returns/return-closure-evidence.js', () => ({
  observeCanonicalReturnClosures: (load: () => Promise<unknown>) => load(),
  observeReturnDetailClosure: (load: () => Promise<unknown>) => load(),
  persistReturnClosure: vi.fn(),
}));
import type { AppEnv } from '../backend/src/config/env.js';
import type {
  CanonicalShopifyOrderSnapshot,
  CanonicalShopifyRefundSnapshot,
  CanonicalShopifyReturnSnapshot,
  FetchCanonicalShopifyRefundsForOrderResult,
} from '../backend/src/modules/shopify/shopify-admin.types.js';
import { CanonicalShopifySnapshotParseError } from '../backend/src/modules/shopify/shopify-admin.service.js';
vi.mock('../backend/src/modules/finance/sale-ledger.service.js', () => ({
  upsertSaleLedgerForAllocation: vi.fn(async () => ({})),
}));
import {
  createCurrentStateOrderRepairService,
  CurrentStateOrderRepairError,
  __currentStateOrderRepairTesting,
  type CurrentStateOrderRepairDependencies,
  type CurrentStateOrderRepairSummary,
} from '../backend/src/modules/shopify/current-state-order-repair.service.js';

const actor = { userId: 'admin-1', email: 'admin@example.com' };

function canonicalOrder(overrides: Partial<CanonicalShopifyOrderSnapshot> = {}): CanonicalShopifyOrderSnapshot {
  return {
    orderGid: 'gid://shopify/Order/7856043819345',
    sourceShopifyOrderId: '7856043819345',
    sourceShopifyOrderNumber: '#1105',
    shopifyCreatedAt: '2026-07-11T16:00:00.000Z',
    currency: 'TRY',
    financialStatus: 'paid',
    cancelledAt: null,
    cancelReason: null,
    paymentGatewayName: 'shopify_payments',
    taxesIncluded: true,
    orderTaxAmount: '16.67',
    shippingAmount: '0.00',
    discountAmount: '0.00',
    totalPrice: '100.00',
    orderNote: null,
    orderTags: [],
    customerName: 'Test Customer',
    customerEmail: 'customer@example.com',
    customerPhone: '+905551112233',
    billingFullName: 'Test Customer',
    billingCompany: null,
    billingPhone: '+905551112233',
    billingCity: 'Istanbul',
    billingDistrict: 'Kadikoy',
    billingAddress1: 'Test street',
    billingAddress2: null,
    billingPostcode: '34000',
    shippingCountry: 'TR',
    shippingPostcode: '34000',
    shippingCity: 'Istanbul',
    shippingDistrict: 'Kadikoy',
    shippingAddress: 'Test street',
    sellerInfo: { 'SKU-1': 'yalispor' },
    lineItems: [
      {
        lineItemGid: 'gid://shopify/LineItem/1001',
        sourceLineItemId: '1001',
        shopifyProductId: '2001',
        sourceVariantId: '3001',
        sku: 'SKU-1',
        title: 'Test product',
        imageUrl: null,
        quantity: 1,
        currentQuantity: 1,
        refundableQuantity: 1,
        unitPrice: '100.00',
        unitPriceVatIncluded: '100.00',
        lineTotalVatIncluded: '100.00',
        lineTaxAmount: '16.67',
        vatRate: '20.00',
      },
    ],
    fulfillmentOrders: [
      {
        id: 'gid://shopify/FulfillmentOrder/4001',
        status: 'OPEN',
        requestStatus: 'UNSUBMITTED',
        lineItems: [
          {
            id: 'gid://shopify/FulfillmentOrderLineItem/5001',
            lineItemId: 'gid://shopify/LineItem/1001',
            remainingQuantity: 1,
            totalQuantity: 1,
          },
        ],
      },
    ],
    source: 'mock',
    ...overrides,
  };
}

function canonicalRefund(
  overrides: Partial<CanonicalShopifyRefundSnapshot> = {},
): CanonicalShopifyRefundSnapshot {
  return {
    refundGid: 'gid://shopify/Refund/6001',
    sourceShopifyRefundId: '6001',
    createdAt: '2026-07-11T17:00:00.000Z',
    updatedAt: '2026-07-11T17:00:01.000Z',
    note: 'Refunded',
    observedTotalRefundedAmount: '100.00',
    totalRefundedAmount: '100.00',
    totalRefundedCurrencyCode: 'TRY',
    transactionPaginationComplete: true,
    lineItemPaginationComplete: true,
    transactions: [
      {
        transactionGid: 'gid://shopify/OrderTransaction/6001',
        kind: 'REFUND',
        status: 'SUCCESS',
        amount: '100.00',
        currencyCode: 'TRY',
        parentTransactionGid: 'gid://shopify/OrderTransaction/parent-6001',
        createdAt: '2026-07-11T17:00:00.000Z',
        processedAt: '2026-07-11T17:00:01.000Z',
      },
    ],
    refundLineItems: [
      {
        refundLineItemGid: 'gid://shopify/RefundLineItem/7001',
        sourceRefundLineItemId: '7001',
        lineItemGid: 'gid://shopify/LineItem/1001',
        sourceLineItemId: '1001',
        sku: 'SKU-1',
        title: 'Test product',
        name: 'Test product',
        variantTitle: null,
        observedQuantity: 1,
        quantity: 1,
        observedSubtotalAmount: '100.00',
        subtotalAmount: '100.00',
        currencyCode: 'TRY',
      },
    ],
    ...overrides,
  };
}

function canonicalRefundCollection(
  refunds: CanonicalShopifyRefundSnapshot[],
): NonNullable<FetchCanonicalShopifyRefundsForOrderResult> {
  const orderTotal = refunds.reduce((total, refund) =>
    total + Number(refund.totalRefundedAmount ?? 0), 0).toFixed(2);
  return {
    orderGid: 'gid://shopify/Order/7856043819345',
    sourceShopifyOrderId: '7856043819345',
    orderTotalRefundedAmount: orderTotal,
    orderTotalRefundedCurrencyCode: 'TRY',
    refundsListComplete: true,
    refunds,
    source: 'mock',
  };
}

function canonicalReturn(): CanonicalShopifyReturnSnapshot {
  return {
    returnGid: 'gid://shopify/Return/8001',
    sourceShopifyReturnId: '8001',
    status: 'REQUESTED',
    createdAt: '2026-07-11T17:30:00.000Z',
    requestApprovedAt: null,
    closedAt: null,
    returnLineItems: [
      {
        returnLineItemGid: 'gid://shopify/ReturnLineItem/9001',
        fulfillmentLineItemGid: 'gid://shopify/FulfillmentLineItem/9101',
        lineItemGid: 'gid://shopify/LineItem/1001',
        sourceLineItemId: '1001',
        sku: 'SKU-1',
        returnReason: 'OTHER',
        returnReasonNote: null,
        customerNote: null,
      },
    ],
  };
}

function summary(overrides: Partial<CurrentStateOrderRepairSummary> = {}): CurrentStateOrderRepairSummary {
  return {
    shopifyOrder: 'Created',
    allocation: 'Created',
    finance: 'Created',
    cancellationApplied: false,
    refundApplied: false,
    returnApplied: false,
    refundEvidence: null,
    executionBlocked: false,
    warnings: [],
    skipped: false,
    ...overrides,
  };
}

function dependencies(input: {
  order?: CanonicalShopifyOrderSnapshot;
  refunds?: CanonicalShopifyRefundSnapshot[];
  returns?: CanonicalShopifyReturnSnapshot[];
  state?: Partial<Awaited<ReturnType<CurrentStateOrderRepairDependencies['inspectLocalState']>>>;
  executeResult?: CurrentStateOrderRepairSummary;
  executeError?: Error;
  activeIntake?: Record<string, unknown> | null;
} = {}) {
  const state = {
    orderExists: false,
    allocationExists: false,
    financeExists: false,
    cancelledAt: null,
    existingRefundIds: [],
    existingReturnIds: [],
    duplicateOrderIdsForNumber: [],
    vendorIds: ['yalispor'],
    activeFinancialProfileVendorIds: ['yalispor'],
    cutovers: [],
    ...input.state,
  };
  const executeRepair = vi.fn(async () => {
    if (input.executeError) {
      throw input.executeError;
    }
    return input.executeResult ?? summary({
      cancellationApplied: Boolean(input.order?.cancelledAt),
      refundApplied: Boolean(input.refunds?.length),
      returnApplied: Boolean(input.returns?.length),
    });
  });
  const recordFailure = vi.fn(async () => undefined);
  const refunds = input.refunds ?? [];
  const deps: CurrentStateOrderRepairDependencies = {
    fetchCanonicalBundle: vi.fn(async () => ({
      order: input.order ?? canonicalOrder(),
      refundCollection: canonicalRefundCollection(refunds),
      refunds,
      returns: input.returns ?? [],
    })),
    inspectLocalState: vi.fn(async () => state),
    inspectActiveIntake: vi.fn(async () => (input.activeIntake ?? null) as never),
    executeRepair,
    recordFailure,
  };
  return { deps, executeRepair, recordFailure, state };
}

const activeCutover = {
  externalSellerSlug: 'sporjinal', previousVendorId: 'sporjinal', replacementVendorId: 'demo-sporjinal',
  approvedCutoverAt: new Date('2026-07-11T16:00:00.000Z'), active: true,
  activatedAt: new Date('2026-07-10T16:00:00.000Z'),
};

function service(deps: CurrentStateOrderRepairDependencies) {
  return createCurrentStateOrderRepairService({ NODE_ENV: 'test' } as AppEnv, deps);
}

describe('Shopify current-state order repair', () => {
  it('preflights a canonical replacement owner without treating seller slug as the Vendor.id', async () => {
    const fixture = dependencies({
      order: canonicalOrder({
        sellerInfo: { 'SKU-1': 'sporjinal' }, source: 'shopify_admin',
        shopifyCreatedAt: '2026-07-11T16:00:00.000Z',
      }),
      state: {
        vendorIds: ['sporjinal', 'demo-sporjinal'],
        activeFinancialProfileVendorIds: ['sporjinal', 'demo-sporjinal'],
        cutovers: [activeCutover],
      },
    });
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', actor });
    expect(result.ok).toBe(true);
    expect(result.executed).toBe(false);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('rejects ambiguous creation time at an active cutover before repair', async () => {
    const fixture = dependencies({
      order: canonicalOrder({ sellerInfo: { 'SKU-1': 'sporjinal' }, source: 'shopify_admin', shopifyCreatedAt: '2026-07-11T16:00:00Z' }),
      state: { vendorIds: ['sporjinal', 'demo-sporjinal'], activeFinancialProfileVendorIds: ['sporjinal', 'demo-sporjinal'], cutovers: [activeCutover] },
    });
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', actor }))
      .rejects.toThrow(/SHOPIFY_ORDER_TIME_MISSING_OR_INVALID/);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });
  it('builds verified refund ingestion input with canonical evidence separate from its compatibility payload', () => {
    const refund = canonicalRefund();
    const bundle = {
      order: canonicalOrder(),
      refundCollection: canonicalRefundCollection([refund]),
      refunds: [refund],
      returns: [],
    };
    const evidence = __currentStateOrderRepairTesting.classifyBundleRefunds(bundle);
    const monetaryRefund = __currentStateOrderRepairTesting.getMonetaryRefunds(bundle, evidence)[0]!;

    const input = __currentStateOrderRepairTesting.buildCurrentStateRefundIngestionInput({
      bundle,
      refund,
      itemEvidence: monetaryRefund.itemEvidence,
      transactionClient: {} as never,
    });

    expect(input.payload).toMatchObject({
      id: '6001',
      order_id: '7856043819345',
      refund_line_items: [expect.objectContaining({ subtotal: '100.00' })],
    });
    expect(input.canonicalEvidence).toEqual({
      evidenceSource: 'mock',
      sourceShopifyRefundId: '6001',
      sourceShopifyOrderId: '7856043819345',
      monetaryClassification: 'MONETARY_REFUND',
      refundTotalAmount: '100.00',
      refundCurrency: 'TRY',
      selectedTransactions: [{
        transactionGid: 'gid://shopify/OrderTransaction/6001',
        kind: 'REFUND',
        status: 'SUCCESS',
        amount: '100.00',
        currency: 'TRY',
      }],
      lines: [{
        sourceRefundLineItemId: '7001',
        sourceLineItemId: '1001',
        sku: 'SKU-1',
        quantity: 1,
        quantityProvenance: 'OBSERVED_VALID',
        subtotalAmount: '100.00',
        subtotalAmountProvenance: 'OBSERVED',
        subtotalCurrency: 'TRY',
      }],
    });
  });

  it('reports authoritative active intake as a safe dry-run execution block', async () => {
    const fixture = dependencies({
      activeIntake: {
        id: 'event-active',
        status: 'PROCESSING',
        sourceShopifyOrderId: '7856043819345',
        executionAvailableAt: null,
        executionAttemptCount: 1,
        executionMaxAttempts: 3,
        processingGeneration: 2,
        processingLeaseExpiresAt: new Date('2026-08-26T12:01:00.000Z'),
        leaseState: 'ACTIVE',
      },
    });

    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: false, actor });

    expect(result.summary).toMatchObject({
      executionBlocked: true,
      executionBlockedReason: 'active_shopify_order_intake',
    });
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('blocks execute for authoritative intake without recording a failed mutation', async () => {
    const fixture = dependencies({ activeIntake: { id: 'event-active' } });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toMatchObject({ code: 'active_shopify_order_intake', statusCode: 409 });
    expect(fixture.executeRepair).not.toHaveBeenCalled();
    expect(fixture.recordFailure).not.toHaveBeenCalled();
  });

  it('requires a fresh dry-run when local commerce changes behind the prepared plan', async () => {
    const tx = {
      shopifyOrder: {
        findUnique: vi.fn(async () => ({
          cancelledAt: null,
          allocations: [{ financeEntries: [{ id: 'ledger-1' }] }],
        })),
      },
    };
    const fixture = dependencies();

    await expect(__currentStateOrderRepairTesting.assertRepairLocalAssumptionsUnchanged(
      tx as never,
      '7856043819345',
      fixture.state,
    )).rejects.toMatchObject({ code: 'repair_plan_stale', statusCode: 409 });
  });
  it('repairs one open order from its canonical current state', async () => {
    const fixture = dependencies();
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor });

    expect(result).toMatchObject({ dryRun: false, executed: true, shopifyOrderId: '7856043819345' });
    expect(fixture.executeRepair).toHaveBeenCalledOnce();
  });

  it('repairs a cancelled order without using voided financial status as the signal', async () => {
    const order = canonicalOrder({
      financialStatus: 'voided',
      cancelledAt: '2026-07-11T18:00:00.000Z',
      cancelReason: 'customer',
    });
    const fixture = dependencies({ order, executeResult: summary({ cancellationApplied: true }) });
    const result = await service(fixture.deps).repair({ orderIdentifier: '7856043819345', execute: true, actor });

    expect(result.summary.cancellationApplied).toBe(true);
    expect(fixture.executeRepair.mock.calls[0][0].bundle.order.cancelledAt).toBe(order.cancelledAt);
  });

  it('fails closed for a missing cancelled order with historical fulfillment progress', async () => {
    const order = canonicalOrder({
      cancelledAt: '2026-07-11T18:00:00.000Z',
      fulfillmentOrders: [
        {
          id: 'gid://shopify/FulfillmentOrder/4001',
          status: 'CLOSED',
          requestStatus: 'SUBMITTED',
          lineItems: [
            {
              id: 'gid://shopify/FulfillmentOrderLineItem/5001',
              lineItemId: 'gid://shopify/LineItem/1001',
              remainingQuantity: 0,
              totalQuantity: 1,
            },
          ],
        },
      ],
    });
    const fixture = dependencies({ order });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toThrow(/fulfillment progress requires manual review/i);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('applies canonical refund state through the repair transaction', async () => {
    const fixture = dependencies({ refunds: [canonicalRefund()], executeResult: summary({ refundApplied: true }) });
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor });
    expect(result.summary.refundApplied).toBe(true);
  });

  it('blocks execution when canonical refund evidence is non-final', async () => {
    const refund = canonicalRefund({
      totalRefundedAmount: '0.00',
      transactions: [{
        ...canonicalRefund().transactions[0],
        status: 'PENDING',
        amount: '0.00',
      }],
    });
    const fixture = dependencies({ refunds: [refund] });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toMatchObject({ code: 'non_final_refund_transaction', statusCode: 409 });
    expect(fixture.executeRepair).not.toHaveBeenCalled();
    expect(fixture.recordFailure).not.toHaveBeenCalled();
  });

  it('applies canonical return state through the repair transaction', async () => {
    const fixture = dependencies({ returns: [canonicalReturn()], executeResult: summary({ returnApplied: true }) });
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor });
    expect(result.summary.returnApplied).toBe(true);
  });

  it('reports already repaired records as existing and skipped', async () => {
    const existing = summary({ shopifyOrder: 'Existing', allocation: 'Existing', finance: 'Existing', skipped: true });
    const fixture = dependencies({
      state: { orderExists: true, allocationExists: true, financeExists: true },
      executeResult: existing,
    });
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor });
    expect(result.summary).toEqual(existing);
  });

  it('remains idempotent across duplicate executions', async () => {
    let executed = false;
    const fixture = dependencies();
    fixture.deps.inspectLocalState = vi.fn(async () => ({
      ...fixture.state,
      orderExists: executed,
      allocationExists: executed,
      financeExists: executed,
    }));
    fixture.deps.executeRepair = vi.fn(async ({ inspectedState }) => {
      executed = true;
      return summary({
        shopifyOrder: inspectedState.orderExists ? 'Existing' : 'Created',
        allocation: inspectedState.allocationExists ? 'Existing' : 'Created',
        finance: inspectedState.financeExists ? 'Existing' : 'Created',
        skipped: inspectedState.orderExists,
      });
    });
    const repairService = service(fixture.deps);
    const first = await repairService.repair({ orderIdentifier: '#1105', execute: true, actor });
    const second = await repairService.repair({ orderIdentifier: '#1105', execute: true, actor });

    expect(first.summary.shopifyOrder).toBe('Created');
    expect(second.summary).toMatchObject({ shopifyOrder: 'Existing', allocation: 'Existing', finance: 'Existing', skipped: true });
  });

  it('preserves an existing voided sale ledger instead of reopening it on repeat repair', async () => {
    const order = canonicalOrder({
      cancelledAt: '2026-07-11T18:00:00.000Z',
      financialStatus: 'voided',
    });
    const tx = {
      shopifyOrder: {
        findUnique: vi.fn(async () => ({
          id: 'order-db-1',
          allocations: [
            {
              id: 'alloc-yalispor-7856043819345',
              originalVendorId: 'yalispor',
              financeEntries: [{ id: 'sale-ledger-voided' }],
            },
          ],
        })),
        update: vi.fn(async () => ({ id: 'order-db-1' })),
      },
    };

    const result = await __currentStateOrderRepairTesting.applyBaseOrderInTransaction(
      tx as never,
      { order, refundCollection: canonicalRefundCollection([]), refunds: [], returns: [] },
      new Map([['yalispor', 'yalispor']]),
    );

    expect(result.summary).toEqual({
      shopifyOrder: 'Existing',
      allocation: 'Existing',
      finance: 'Existing',
    });
    expect(tx.shopifyOrder.update).toHaveBeenCalledOnce();
  });

  it('snapshots explicit outbound authority in the create arm of a current-state repair', async () => {
    const tx = {
      shopifyOrder: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: 'order-db-new' })),
      },
      shopifyOrderLineItem: { upsert: vi.fn(async () => ({ id: 'line-db-new' })) },
      vendorShippingConfig: { findUnique: vi.fn(async () => ({
        outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
        shopifyLocationGid: 'gid://shopify/Location/202',
      })) },
      vendorAllocation: { upsert: vi.fn(async () => ({ id: 'alloc-yalispor-7856043819345' })) },
      vendorAllocationLineItem: { upsert: vi.fn(async () => ({})) },
      allocationAssignmentHistory: { upsert: vi.fn(async () => ({})) },
    };

    await __currentStateOrderRepairTesting.applyBaseOrderInTransaction(
      tx as never,
      { order: canonicalOrder(), refundCollection: canonicalRefundCollection([]), refunds: [], returns: [] },
      new Map([['yalispor', 'yalispor']]),
    );

    expect(tx.vendorShippingConfig.findUnique).toHaveBeenCalledWith({
      where: { vendorId: 'yalispor' },
      select: { outboundMethod: true, selectedIntegrationProvider: true, shopifyLocationGid: true },
    });
    expect(tx.vendorAllocation.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        outboundMethodSnapshot: 'VENDOR_INTEGRATION',
        outboundIntegrationProviderSnapshot: 'SOPYO',
        shopifyLocationGidSnapshot: 'gid://shopify/Location/202',
      }),
      update: expect.not.objectContaining({
        outboundMethodSnapshot: expect.anything(),
        outboundIntegrationProviderSnapshot: expect.anything(),
        shopifyLocationGidSnapshot: expect.anything(),
      }),
    }));
    const update = tx.vendorAllocation.upsert.mock.calls[0]?.[0]?.update;
    expect(update).not.toHaveProperty('outboundMethodSnapshot');
    expect(update).not.toHaveProperty('outboundIntegrationProviderSnapshot');
    expect(update).not.toHaveProperty('shopifyLocationGidSnapshot');
  });

  it('defaults to dry-run and performs no mutation or audit write', async () => {
    const fixture = dependencies();
    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', actor });

    expect(result).toMatchObject({ dryRun: true, executed: false });
    expect(fixture.executeRepair).not.toHaveBeenCalled();
    expect(fixture.recordFailure).not.toHaveBeenCalled();
  });

  it('returns a safe upstream error when canonical Shopify state cannot be fetched', async () => {
    const fixture = dependencies();
    fixture.deps.fetchCanonicalBundle = vi.fn(async () => {
      throw new Error('network details must not escape');
    });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', actor }))
      .rejects.toMatchObject({
        code: 'canonical_snapshot_parse_failed',
        message: 'Shopify canonical current-state response could not be parsed.',
        statusCode: 502,
      });
  });

  it.each([
    ['order', 'canonical_order_fetch_failed', 'Shopify canonical order state could not be fetched.'],
    ['refund', 'canonical_refund_fetch_failed', 'Shopify canonical refund state could not be fetched.'],
    ['return', 'canonical_return_fetch_failed', 'Shopify canonical return state could not be fetched.'],
  ] as const)('classifies a canonical %s fetch failure safely', async (failedSource, code, message) => {
    const source = {
      fetchCanonicalOrderSnapshot: vi.fn(async () => canonicalOrder()),
      fetchCanonicalRefundsForOrder: vi.fn(async () => ({
        orderGid: 'gid://shopify/Order/7856043819345',
        sourceShopifyOrderId: '7856043819345',
        orderTotalRefundedAmount: '0.00',
        orderTotalRefundedCurrencyCode: 'TRY',
        refundsListComplete: true,
        refunds: [],
        source: 'mock' as const,
      })),
      fetchCanonicalReturnsForOrder: vi.fn(async () => ({
        orderGid: 'gid://shopify/Order/7856043819345',
        sourceShopifyOrderId: '7856043819345',
        returns: [],
        source: 'mock' as const,
      })),
    };
    const method = failedSource === 'order'
      ? source.fetchCanonicalOrderSnapshot
      : failedSource === 'refund'
        ? source.fetchCanonicalRefundsForOrder
        : source.fetchCanonicalReturnsForOrder;
    method.mockRejectedValueOnce(new Error('upstream details must not escape') as never);

    await expect(__currentStateOrderRepairTesting.fetchCanonicalRepairBundle(source, '7856043819345'))
      .rejects.toMatchObject({ code, message, statusCode: 502 });
  });

  it('classifies malformed canonical responses separately from upstream fetch failures', async () => {
    const source = {
      fetchCanonicalOrderSnapshot: vi.fn(async () => canonicalOrder()),
      fetchCanonicalRefundsForOrder: vi.fn(async () => {
        throw new CanonicalShopifySnapshotParseError('malformed');
      }),
      fetchCanonicalReturnsForOrder: vi.fn(async () => ({
        orderGid: 'gid://shopify/Order/7856043819345',
        sourceShopifyOrderId: '7856043819345',
        returns: [],
        source: 'mock' as const,
      })),
    };

    await expect(__currentStateOrderRepairTesting.fetchCanonicalRepairBundle(source, '7856043819345'))
      .rejects.toMatchObject({
        code: 'canonical_snapshot_parse_failed',
        message: 'Shopify canonical current-state response could not be parsed.',
        statusCode: 502,
      });
  });

  it('builds a complete dry-run plan for the verified #1105 canonical shape', async () => {
    const secondLine = {
      ...canonicalOrder().lineItems[0],
      lineItemGid: 'gid://shopify/LineItem/20754005229905',
      sourceLineItemId: '20754005229905',
      sku: 'HJ5228-300-46',
    };
    const order = canonicalOrder({
      sourceShopifyOrderId: '7856043819345',
      sourceShopifyOrderNumber: '#1105',
      financialStatus: 'voided',
      cancelledAt: '2026-07-06T08:39:11Z',
      cancelReason: 'customer',
      sellerInfo: {
        'SKU-1': 'yalispor',
        'HJ5228-300-46': 'yalispor',
      },
      lineItems: [canonicalOrder().lineItems[0], secondLine],
      fulfillmentOrders: [
        {
          id: 'gid://shopify/FulfillmentOrder/9008143008081',
          status: 'CLOSED',
          requestStatus: 'UNSUBMITTED',
          lineItems: [
            {
              id: 'gid://shopify/FulfillmentOrderLineItem/1',
              lineItemId: 'gid://shopify/LineItem/1001',
              remainingQuantity: 0,
              totalQuantity: 0,
            },
            {
              id: 'gid://shopify/FulfillmentOrderLineItem/2',
              lineItemId: secondLine.lineItemGid,
              remainingQuantity: 0,
              totalQuantity: 0,
            },
          ],
        },
      ],
    });
    const refund = canonicalRefund({
      totalRefundedAmount: '0.00',
      transactions: [
        {
          transactionGid: 'gid://shopify/OrderTransaction/void-1105',
          kind: 'VOID',
          status: 'SUCCESS',
          amount: '0.00',
          currencyCode: 'TRY',
          parentTransactionGid: 'gid://shopify/OrderTransaction/parent-1105',
          createdAt: '2026-07-06T08:39:10Z',
          processedAt: '2026-07-06T08:39:11Z',
        },
      ],
      refundLineItems: [
        {
          ...canonicalRefund().refundLineItems[0],
          subtotalAmount: '2399.00',
        },
      ],
    });
    refund.refundLineItems.push({
      ...refund.refundLineItems[0],
      refundLineItemGid: 'gid://shopify/RefundLineItem/771211133265',
      sourceRefundLineItemId: '771211133265',
      lineItemGid: secondLine.lineItemGid,
      sourceLineItemId: secondLine.sourceLineItemId,
      sku: secondLine.sku,
      subtotalAmount: '2400.00',
    });
    const fixture = dependencies({ order, refunds: [refund], returns: [] });

    const result = await service(fixture.deps).repair({ orderIdentifier: '#1105', execute: false, actor });

    expect(result).toMatchObject({
      dryRun: true,
      executed: false,
      shopifyOrderId: '7856043819345',
      shopifyOrderNumber: '#1105',
      summary: {
        shopifyOrder: 'Created',
        allocation: 'Created',
        finance: 'Created',
        cancellationApplied: true,
        refundApplied: false,
        returnApplied: false,
        refundEvidence: {
          classification: 'ZERO_VALUE_VOID',
          monetaryRefundAmount: '0',
          successfulRefundTransactionCount: 0,
          successfulVoidTransactionCount: 1,
          reasonCode: 'zero_value_void_not_monetary_refund',
        },
        executionBlocked: false,
        skipped: false,
      },
    });
    expect(fixture.executeRepair).not.toHaveBeenCalled();
    expect(fixture.recordFailure).not.toHaveBeenCalled();
  });

  it('records a failed attempt after the repair transaction rolls back', async () => {
    const fixture = dependencies({ executeError: new Error('transaction rolled back') });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toMatchObject({ code: 'repair_transaction_failed', statusCode: 409 });
    expect(fixture.recordFailure).toHaveBeenCalledWith(expect.objectContaining({
      errorMessage: 'transaction rolled back',
    }));
  });

  it('rejects seller_info mappings to an unknown vendor before mutation', async () => {
    const fixture = dependencies({ state: { vendorIds: ['another-vendor'] } });
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toThrow(/UNKNOWN_VENDOR/);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('rejects missing seller_info before mutation', async () => {
    const fixture = dependencies({ order: canonicalOrder({ sellerInfo: null }) });
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toThrow(/seller_info is missing/i);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('rejects an unknown SKU mapping before mutation', async () => {
    const fixture = dependencies({ order: canonicalOrder({ sellerInfo: { 'OTHER-SKU': 'yalispor' } }) });
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toThrow(/No seller_info mapping exists for SKU SKU-1/i);
    expect(fixture.executeRepair).not.toHaveBeenCalled();
  });

  it('fails closed on a partial lifecycle application', async () => {
    const fixture = dependencies({
      refunds: [canonicalRefund()],
      returns: [canonicalReturn()],
      executeError: new Error('return mapping failed after refund stage'),
    });
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toBeInstanceOf(CurrentStateOrderRepairError);
    expect(fixture.recordFailure).toHaveBeenCalledOnce();
  });

  it('preserves rollback semantics when transaction execution throws', async () => {
    const persisted: string[] = [];
    const fixture = dependencies();
    fixture.deps.executeRepair = vi.fn(async () => {
      const staged = ['order', 'allocation', 'ledger'];
      persisted.push(...staged);
      try {
        throw new Error('forced failure');
      } catch (error) {
        persisted.splice(0, staged.length);
        throw error;
      }
    });

    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105', execute: true, actor }))
      .rejects.toMatchObject({ code: 'repair_transaction_failed' });
    expect(persisted).toEqual([]);
  });

  it('rejects ranges and bulk-like identifiers', async () => {
    const fixture = dependencies();
    await expect(service(fixture.deps).repair({ orderIdentifier: '#1105-#1106', actor }))
      .rejects.toMatchObject({ code: 'invalid_order_identifier' });
  });
});
