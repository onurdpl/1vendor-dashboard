import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../backend/src/modules/finance/financial-vendor-coordination.service.js',()=>({coordinateOrderFinancialVendors:vi.fn(async()=>{}),coordinateAllocationFinancialVendors:vi.fn(async()=>{})}));

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  vendor: {
    findMany: vi.fn(),
  },
  vendorIdentityCutover: { findMany: vi.fn() },
  webhookEvent: {
    update: vi.fn(),
  },
  shopifyOrder: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
  },
  shopifyOrderLineItem: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  vendorAllocation: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  sopyoOrderPush: {
    createMany: vi.fn(),
  },
  vendorShippingConfig: {
    findUnique: vi.fn(),
  },
  vendorAllocationLineItem: {
    upsert: vi.fn(),
  },
  allocationAssignmentHistory: {
    upsert: vi.fn(),
  },
}));

const upsertSaleLedgerForAllocationMock = vi.hoisted(() => vi.fn());

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../backend/src/modules/finance/sale-ledger.service.js', () => ({
  upsertSaleLedgerForAllocation: upsertSaleLedgerForAllocationMock,
}));

const {
  classifyOrderIngestionException,
  ingestShopifyOrderWebhook,
  isSopyoOrderPushSnapshot,
  syncShopifyOrderPaidSnapshotFromWebhook,
  updateShopifyOrderContactAddressSnapshotFromWebhook,
} = await import('../backend/src/modules/shopify/order-ingestion.service.js');
const { OrdersCreateLostFenceError } = await import(
  '../backend/src/modules/shopify/orders-create-ownership.service.js'
);

function buildSimpleOrderPayload(orderId = 2001, sku = 'SKU-1') {
  return {
    id: orderId,
    name: `#${orderId}`,
    total_price: '100.00',
    line_items: [
      {
        id: orderId + 1000,
        sku,
        title: 'Sports Shoe',
        quantity: 1,
        price: '100.00',
      },
    ],
  };
}

function mockSuccessfulDbWrites() {
  prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }]);
  prismaMock.vendorIdentityCutover.findMany.mockResolvedValue([]);
  prismaMock.webhookEvent.update.mockResolvedValue({});
  prismaMock.shopifyOrder.upsert.mockResolvedValue({ id: 'shopify-order-db-1' });
  prismaMock.shopifyOrder.findFirst.mockResolvedValue(null);
  prismaMock.shopifyOrder.findUnique.mockResolvedValue(null);
  prismaMock.shopifyOrder.create.mockResolvedValue({ id: 'shopify-order-db-1' });
  prismaMock.shopifyOrder.update.mockResolvedValue({});
  prismaMock.shopifyOrderLineItem.upsert.mockResolvedValue({ id: 'shopify-line-db-1' });
  prismaMock.shopifyOrderLineItem.findMany.mockResolvedValue([]);
  prismaMock.vendorAllocation.upsert.mockResolvedValue({ id: 'alloc-sporjinal-2001' });
  prismaMock.vendorAllocation.findUnique.mockResolvedValue(null);
  prismaMock.vendorAllocation.findMany.mockResolvedValue([]);
  prismaMock.sopyoOrderPush.createMany.mockResolvedValue({ count: 1 });
  prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(null);
  prismaMock.vendorAllocationLineItem.upsert.mockResolvedValue({});
  prismaMock.allocationAssignmentHistory.upsert.mockResolvedValue({});
  prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
  upsertSaleLedgerForAllocationMock.mockResolvedValue({});
}

describe('vendor order snapshot ingestion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSuccessfulDbWrites();
  });

  const cutover = {
    externalSellerSlug: 'sporjinal', previousVendorId: 'sporjinal', replacementVendorId: 'demo-sporjinal',
    approvedCutoverAt: new Date('2026-11-01T12:00:00.000Z'), active: true,
    activatedAt: new Date('2026-10-31T12:00:00.000Z'),
  };

  it('routes canonical pre/post-cutover orders without changing seller_info or another vendor', async () => {
    prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }, { id: 'demo-sporjinal' }, { id: 'yalispor' }]);
    prismaMock.vendorIdentityCutover.findMany.mockResolvedValue([cutover]);
    for (const [orderId, createdAtUtc, expectedVendor] of [
      [2301, '2026-10-31T12:00:00Z', 'sporjinal'],
      [2302, '2026-11-01T12:00:00.000Z', 'demo-sporjinal'],
    ] as const) {
      prismaMock.vendorAllocation.upsert.mockClear();
      const result = await ingestShopifyOrderWebhook({
        event: { id: `event-${orderId}` } as never,
        sellerInfo: { 'SKU-1': 'sporjinal', 'SKU-2': 'yalispor' },
        payload: { ...buildSimpleOrderPayload(orderId), line_items: [
          { id: orderId + 1000, sku: 'SKU-1', title: 'A', quantity: 1, price: '100.00' },
          { id: orderId + 2000, sku: 'SKU-2', title: 'B', quantity: 1, price: '20.00' },
        ] },
        canonicalOrder: { orderGid: `gid://shopify/Order/${orderId}`, createdAtUtc, source: 'SHOPIFY_ADMIN_GRAPHQL' },
      });
      expect(result.ok).toBe(true);
      expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: `alloc-${expectedVendor}-${orderId}` },
      }));
      expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: `alloc-yalispor-${orderId}` },
      }));
    }
  });

  it('rejects ambiguous canonical time and contradictory order identity before any order write', async () => {
    prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }, { id: 'demo-sporjinal' }]);
    prismaMock.vendorIdentityCutover.findMany.mockResolvedValue([cutover]);
    for (const canonicalOrder of [
      { orderGid: 'gid://shopify/Order/999', createdAtUtc: '2026-11-02T00:00:00Z', source: 'SHOPIFY_ADMIN_GRAPHQL' as const },
      { orderGid: 'gid://shopify/Order/2303', createdAtUtc: '2026-11-01T12:00:00Z', source: 'SHOPIFY_ADMIN_GRAPHQL' as const },
      { orderGid: 'gid://shopify/Order/2303', createdAtUtc: null, source: 'SHOPIFY_ADMIN_GRAPHQL' as const },
    ]) {
      const result = await ingestShopifyOrderWebhook({
        event: { id: 'event-2303' } as never, sellerInfo: { 'SKU-1': 'sporjinal' },
        payload: buildSimpleOrderPayload(2303), canonicalOrder,
      });
      expect(result).toMatchObject({ ok: false, failureCode: 'vendor_identity_unverified' });
      expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
      expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    }
  });

  it('preserves an existing historical line owner after cutover instead of creating a new allocation', async () => {
    prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }, { id: 'demo-sporjinal' }]);
    prismaMock.vendorIdentityCutover.findMany.mockResolvedValue([cutover]);
    prismaMock.shopifyOrderLineItem.findMany.mockResolvedValue([{ sourceLineItemId: '3304', originalVendorId: 'sporjinal' }]);
    const result = await ingestShopifyOrderWebhook({
      event: { id: 'event-2304' } as never, sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2304),
      canonicalOrder: { orderGid: 'gid://shopify/Order/2304', createdAtUtc: '2026-11-02T00:00:00Z', source: 'SHOPIFY_ADMIN_GRAPHQL' },
    });
    expect(result).toMatchObject({ ok: false, failureCode: 'vendor_ownership_conflict' });
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('persists vendor integration order snapshot fields from the Shopify payload', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-1' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: {
        id: 2001,
        name: '#2001',
        created_at: '2026-06-02T09:00:00.000Z',
        currency: 'TRY',
        financial_status: 'paid',
        payment_gateway_names: ['PayTR Marketplace'],
        total_price: '245.40',
        total_discounts: '15.50',
        total_shipping_price_set: {
          shop_money: {
            amount: '29.90',
            currency_code: 'TRY',
          },
        },
        note: 'Provider import note',
        tags: 'entegrasyon, priority',
        customer: {
          first_name: 'Test',
          last_name: 'Customer',
          email: 'customer@example.test',
        },
        shipping_address: {
          phone: '+90 555 111 22 33',
          country_code: 'TR',
          zip: '34000',
          city: 'Istanbul',
          district: 'Kadikoy',
          address1: 'Shipping address 1',
        },
        billing_address: {
          first_name: 'Billing',
          last_name: 'Customer',
          company: 'Billing Co',
          phone: '0555 222 33 44',
          city: 'Istanbul',
          county: 'Besiktas',
          address1: 'Billing address 1',
          address2: 'Floor 2',
          zip: '34330',
        },
        line_items: [
          {
            id: 3001,
            product_id: 4001,
            variant_id: 5001,
            sku: 'SKU-1',
            title: 'Sports Shoe',
            variant_title: '43',
            quantity: 2,
            price: '100.25',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shopifyCreatedAt: new Date('2026-06-02T09:00:00.000Z'),
          currency: 'TRY',
          financialStatus: 'paid',
          paymentGatewayName: 'PayTR Marketplace',
          taxesIncluded: null,
          orderTaxAmount: null,
          shippingAmount: '29.90',
          discountAmount: '15.50',
          orderNote: 'Provider import note',
          orderTags: ['entegrasyon', 'priority'],
          billingFullName: 'Billing Customer',
          billingCompany: 'Billing Co',
          billingPhone: '05552223344',
          billingCity: 'Istanbul',
          billingDistrict: 'Besiktas',
          billingAddress1: 'Billing address 1',
          billingAddress2: 'Floor 2',
          billingPostcode: '34330',
        }),
      }),
    );
    expect(prismaMock.shopifyOrderLineItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shopifyProductId: '4001',
          unitPriceVatIncluded: '100.25',
          lineTotalVatIncluded: '200.50',
          lineTaxAmount: null,
          vatRate: '10',
        }),
      }),
    );
  });

  it('persists pending financial status from orders/create until a paid webhook arrives', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-pending-financial-status' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: {
        ...buildSimpleOrderPayload(2005),
        financial_status: 'pending',
        payment_gateway_names: ['Credit Card Gateway'],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          financialStatus: 'pending',
          paymentGatewayName: 'Credit Card Gateway',
        }),
        update: expect.objectContaining({
          financialStatus: 'pending',
          paymentGatewayName: 'Credit Card Gateway',
        }),
      }),
    );
  });

  it('updates only safe payment snapshot fields from orders/paid webhook', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce({
      id: 'shopify-order-db-2005',
      sourceShopifyOrderId: '2005',
      financialStatus: 'pending',
      paymentGatewayName: null,
    });

    const result = await syncShopifyOrderPaidSnapshotFromWebhook({
      id: 2005,
      name: '#2005',
      financial_status: 'paid',
      payment_gateway_names: ['Credit Card Gateway'],
      line_items: [
        {
          id: 3005,
          sku: 'SKU-1',
          title: 'Sports Shoe',
          quantity: 1,
          price: '100.00',
        },
      ],
    });

    expect(result).toEqual({
      matched: true,
      updated: true,
      orderId: 'shopify-order-db-2005',
      sourceShopifyOrderId: '2005',
      changedFields: ['financialStatus', 'paymentGatewayName'],
      financialStatus: 'paid',
      paymentGatewayName: 'Credit Card Gateway',
    });
    expect(prismaMock.shopifyOrder.update).toHaveBeenCalledWith({
      where: { id: 'shopify-order-db-2005' },
      data: {
        financialStatus: 'paid',
        paymentGatewayName: 'Credit Card Gateway',
      },
    });
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocationLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('falls back to paid when orders/paid payload omits financial_status', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce({
      id: 'shopify-order-db-2006',
      sourceShopifyOrderId: '2006',
      financialStatus: 'pending',
      paymentGatewayName: 'Existing Gateway',
    });

    const result = await syncShopifyOrderPaidSnapshotFromWebhook({
      id: 2006,
      name: '#2006',
    });

    expect(result).toMatchObject({
      matched: true,
      updated: true,
      changedFields: ['financialStatus'],
      financialStatus: 'paid',
      paymentGatewayName: null,
    });
    expect(prismaMock.shopifyOrder.update).toHaveBeenCalledWith({
      where: { id: 'shopify-order-db-2006' },
      data: {
        financialStatus: 'paid',
      },
    });
  });

  it('ignores orders/paid for an unknown order without creating partial order state', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce(null);

    const result = await syncShopifyOrderPaidSnapshotFromWebhook({
      id: 9999,
      name: '#9999',
      financial_status: 'paid',
    });

    expect(result).toEqual({
      matched: false,
      updated: false,
      orderId: null,
      sourceShopifyOrderId: '9999',
      changedFields: [],
      financialStatus: null,
      paymentGatewayName: null,
    });
    expect(prismaMock.shopifyOrder.update).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('keeps repeated orders/paid sync idempotent when the snapshot is already current', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce({
      id: 'shopify-order-db-2007',
      sourceShopifyOrderId: '2007',
      financialStatus: 'paid',
      paymentGatewayName: 'Credit Card Gateway',
    });

    const result = await syncShopifyOrderPaidSnapshotFromWebhook({
      id: 2007,
      name: '#2007',
      financial_status: 'paid',
      payment_gateway_names: ['Credit Card Gateway'],
    });

    expect(result).toEqual({
      matched: true,
      updated: false,
      orderId: 'shopify-order-db-2007',
      sourceShopifyOrderId: '2007',
      changedFields: [],
      financialStatus: 'paid',
      paymentGatewayName: 'Credit Card Gateway',
    });
    expect(prismaMock.shopifyOrder.update).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
  });

  it('preserves existing allocation operational and ownership state when Shopify order ingestion is replayed', async () => {
    const existingAllocation = {
      id: 'alloc-sporjinal-2001',
      sourceShopifyOrderId: 'shopify-order-db-1',
      sourceShopifyOrderNumber: '#old-2001',
      originalVendorId: 'sporjinal',
      assignedVendorId: 'yalispor',
      fulfillmentStatus: 'fulfillment_submitted',
      shippingStatus: 'shipped',
      carrier: 'Test Carrier',
      trackingNumber: 'TRACK-123',
      outboundMethodSnapshot: 'VENDOR_INTEGRATION',
      outboundIntegrationProviderSnapshot: 'SOPYO',
    };
    prismaMock.vendorAllocation.findUnique.mockResolvedValueOnce({ id: existingAllocation.id });
    prismaMock.vendorAllocation.upsert.mockImplementationOnce(
      async ({ update }: { update: Record<string, unknown> }) => {
        Object.assign(existingAllocation, update);
        return existingAllocation;
      },
    );

    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-replay-preserve-blocked-state' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: buildSimpleOrderPayload(),
    });

    expect(result).toMatchObject({
      ok: true,
      action: 'accepted',
      processingStatus: 'processed',
      shopifyOrderId: '2001',
      allocationCount: 1,
    });
    expect(existingAllocation).toMatchObject({
      sourceShopifyOrderNumber: '#2001',
      originalVendorId: 'sporjinal',
      assignedVendorId: 'yalispor',
      fulfillmentStatus: 'fulfillment_submitted',
      shippingStatus: 'shipped',
      carrier: 'Test Carrier',
      trackingNumber: 'TRACK-123',
      outboundMethodSnapshot: 'VENDOR_INTEGRATION',
      outboundIntegrationProviderSnapshot: 'SOPYO',
    });
    expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.not.objectContaining({
          allocationStatus: expect.anything(),
          cancellationReason: expect.anything(),
          reassignmentRequired: expect.anything(),
          originalVendorId: expect.anything(),
          assignedVendorId: expect.anything(),
          fulfillmentStatus: expect.anything(),
          shippingStatus: expect.anything(),
          carrier: expect.anything(),
          trackingNumber: expect.anything(),
          outboundMethodSnapshot: expect.anything(),
          outboundIntegrationProviderSnapshot: expect.anything(),
        }),
      }),
    );
    const replayUpdate = prismaMock.vendorAllocation.upsert.mock.calls[0]?.[0]?.update;
    expect(replayUpdate).not.toHaveProperty('outboundMethodSnapshot');
    expect(replayUpdate).not.toHaveProperty('outboundIntegrationProviderSnapshot');
    expect(prismaMock.sopyoOrderPush.createMany).not.toHaveBeenCalled();
  });

  it('preserves existing pending reassignment state during Shopify order ingestion replay', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-replay-preserve-pending-reassignment' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: buildSimpleOrderPayload(2003),
    });

    const allocationUpsert = prismaMock.vendorAllocation.upsert.mock.calls[0]?.[0];
    expect(allocationUpsert.update).not.toHaveProperty('allocationStatus');
    expect(allocationUpsert.update).not.toHaveProperty('cancellationReason');
    expect(allocationUpsert.update).not.toHaveProperty('reassignmentRequired');
    expect(allocationUpsert.update).not.toHaveProperty('originalVendorId');
  });

  it('creates a missing local order in retained-snapshot mode without using upsert', async () => {
    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-retained-missing-order' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: buildSimpleOrderPayload(2010),
      mode: 'missing_order_only',
    });

    expect(result).toMatchObject({
      ok: true,
      shopifyOrderId: '2010',
    });
    expect(prismaMock.shopifyOrder.findUnique).toHaveBeenCalledWith({
      where: { sourceShopifyOrderId: '2010' },
      select: { id: true },
    });
    expect(prismaMock.shopifyOrder.create).toHaveBeenCalledOnce();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
  });

  it('commits fenced ingestion only for the current generation and clears lease availability', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ pg_advisory_xact_lock: null }])
      .mockResolvedValueOnce([{ id: 'event-fenced-current' }]);
    prismaMock.$executeRaw.mockResolvedValueOnce(1);
    const executionContext = {
      webhookEventId: 'event-fenced-current',
      processingGeneration: 4,
      sourceShopifyOrderId: '2013',
      signal: new AbortController().signal,
    };

    const result = await ingestShopifyOrderWebhook({
      event: { id: 'event-fenced-current' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2013),
      executionContext,
    });

    expect(result).toMatchObject({ ok: true, shopifyOrderId: '2013' });
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaMock.$executeRaw).toHaveBeenCalledOnce();
    const advisorySql = prismaMock.$queryRaw.mock.calls[0]?.[0] as { strings?: string[] };
    const fenceSql = prismaMock.$queryRaw.mock.calls[1]?.[0] as { strings?: string[] };
    expect(advisorySql.strings?.join('?')).toContain('pg_advisory_xact_lock(hashtextextended(');
    expect(fenceSql.strings?.join('?')).toContain('FOR UPDATE');
    expect(fenceSql.strings?.join('?')).toContain('"processingLeaseExpiresAt" > clock_timestamp()');
    const finalSql = prismaMock.$executeRaw.mock.calls[0]?.[0] as { strings?: string[] };
    const finalSqlText = finalSql.strings?.join('?') ?? '';
    const finalSetClause = finalSqlText.split('WHERE')[0] ?? '';
    expect(finalSqlText).toContain('"processingGeneration" =');
    expect(finalSqlText).toContain('"processingLeaseExpiresAt" = NULL');
    expect(finalSqlText).toContain('"executionAvailableAt" = NULL');
    expect(finalSetClause).not.toContain('"processingGeneration" =');
    expect(finalSetClause).not.toContain('"executionAttemptCount" =');
    expect(prismaMock.webhookEvent.update).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong generation'],
    ['expired lease'],
  ])('rejects fenced ingestion for %s before any commerce or finance mutation', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ pg_advisory_xact_lock: null }])
      .mockResolvedValueOnce([]);
    const executionContext = {
      webhookEventId: 'event-fenced-stale',
      processingGeneration: 3,
      sourceShopifyOrderId: '2014',
      signal: new AbortController().signal,
    };

    await expect(ingestShopifyOrderWebhook({
      event: { id: 'event-fenced-stale' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2014),
      executionContext,
    })).rejects.toBeInstanceOf(OrdersCreateLostFenceError);

    expect(prismaMock.shopifyOrder.create).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
    expect(prismaMock.webhookEvent.update).not.toHaveBeenCalled();
  });

  it('rolls back fenced success when the final generation-conditional transition loses ownership', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ pg_advisory_xact_lock: null }])
      .mockResolvedValueOnce([{ id: 'event-fenced-finalize-lost' }]);
    prismaMock.$executeRaw.mockResolvedValueOnce(0);

    await expect(ingestShopifyOrderWebhook({
      event: { id: 'event-fenced-finalize-lost' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2015),
      executionContext: {
        webhookEventId: 'event-fenced-finalize-lost',
        processingGeneration: 7,
        sourceShopifyOrderId: '2015',
        signal: new AbortController().signal,
      },
    })).rejects.toBeInstanceOf(OrdersCreateLostFenceError);

    expect(prismaMock.$executeRaw).toHaveBeenCalledOnce();
    expect(prismaMock.webhookEvent.update).not.toHaveBeenCalled();
  });

  it('refuses a retained snapshot when the local order already exists', async () => {
    prismaMock.shopifyOrder.findUnique.mockResolvedValue({ id: 'existing-order' });

    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-retained-existing-order' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: buildSimpleOrderPayload(2011),
      mode: 'missing_order_only',
    });

    expect(result).toMatchObject({
      ok: false,
      failureCode: 'existing_local_order_requires_current_state_repair',
      failureDisposition: 'NON_RETRYABLE',
      retryable: false,
    });
    expect(prismaMock.shopifyOrder.create).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('maps a concurrent retained-order create conflict to Current-State Repair', async () => {
    prismaMock.shopifyOrder.create.mockRejectedValueOnce(
      { code: 'P2002', message: 'Unique constraint failed.' },
    );

    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-retained-order-race' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2012),
      mode: 'missing_order_only',
    });

    expect(result).toMatchObject({
      ok: false,
      failureCode: 'existing_local_order_requires_current_state_repair',
      failureDisposition: 'NON_RETRYABLE',
      retryable: false,
    });
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('classifies only allowlisted infrastructure errors as retryable', () => {
    expect(classifyOrderIngestionException({ code: 'P2034', message: 'transaction conflict' })).toMatchObject({
      failureCode: 'transaction_contention',
      failureDisposition: 'RETRYABLE',
      retryable: true,
    });
    expect(classifyOrderIngestionException({ code: 'P1001', message: 'database unavailable' })).toMatchObject({
      failureCode: 'transient_database_or_network',
      failureDisposition: 'RETRYABLE',
      retryable: true,
    });
    expect(classifyOrderIngestionException(new Error('generic internal error'))).toMatchObject({
      failureCode: 'unknown_internal_error',
      failureDisposition: 'UNKNOWN',
      retryable: false,
    });
  });

  it('defaults new allocations to active workflow state during Shopify order ingestion', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-new-allocation-defaults' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: buildSimpleOrderPayload(2004),
    });

    expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          allocationStatus: 'ACTIVE',
          cancellationReason: null,
          reassignmentRequired: false,
          fulfillmentStatus: 'Pending',
          shippingStatus: 'Awaiting Shipment',
          carrier: null,
          trackingNumber: null,
          outboundMethodSnapshot: null,
          outboundIntegrationProviderSnapshot: null,
        }),
      }),
    );
  });

  it('snapshots explicit Vendor Integration authority only on allocation creation', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValueOnce({
      outboundMethod: 'VENDOR_INTEGRATION',
      selectedIntegrationProvider: 'SOPYO',
      shopifyLocationGid: 'gid://shopify/Location/101',
    });

    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-integration-snapshot' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2006),
    });

    expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          outboundMethodSnapshot: 'VENDOR_INTEGRATION',
          outboundIntegrationProviderSnapshot: 'SOPYO',
          shopifyLocationGidSnapshot: 'gid://shopify/Location/101',
        }),
        update: expect.not.objectContaining({
          outboundMethodSnapshot: expect.anything(),
          outboundIntegrationProviderSnapshot: expect.anything(),
          shopifyLocationGidSnapshot: expect.anything(),
        }),
      }),
    );
    const update = prismaMock.vendorAllocation.upsert.mock.calls[0]?.[0]?.update;
    expect(update).not.toHaveProperty('outboundMethodSnapshot');
    expect(update).not.toHaveProperty('outboundIntegrationProviderSnapshot');
    expect(update).not.toHaveProperty('shopifyLocationGidSnapshot');
    expect(prismaMock.vendorShippingConfig.findUnique).toHaveBeenCalledWith({
      where: { vendorId: 'sporjinal' },
      select: { outboundMethod: true, selectedIntegrationProvider: true, shopifyLocationGid: true },
    });
  });

  it('creates an allocation with a null location when vendor configuration is missing', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-no-location' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2010),
    });
    expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ shopifyLocationGidSnapshot: null }),
      update: expect.not.objectContaining({ shopifyLocationGidSnapshot: expect.anything() }),
    }));
  });

  it('retains a failed order event for attention when a new Sopyo allocation lacks location', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO', shopifyLocationGid: null,
    });
    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-sopyo-missing-location', rawPayload: '{"id":2210}' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' }, payload: buildSimpleOrderPayload(2210),
    });
    expect(result).toMatchObject({ ok: false, action: 'received_needs_attention',
      processingStatus: 'needs_attention' });
    expect(prismaMock.webhookEvent.update).toHaveBeenCalledWith({
      where: { id: 'webhook-sopyo-missing-location' },
      data: expect.objectContaining({ status: 'FAILED',
        errorMessage: expect.stringContaining('Shopify Location GID is required') }),
    });
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.sopyoOrderPush.createMany).not.toHaveBeenCalled();
  });

  it('creates one Sopyo intent after all new allocation lines, with only allocation-scoped identity', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
      shopifyLocationGid: 'gid://shopify/Location/101',
    });
    prismaMock.vendorAllocation.upsert.mockImplementation(async ({ create }) => create);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No external request allowed'));
    try {
      const result = await ingestShopifyOrderWebhook({
        event: { id: 'webhook-sopyo-intent' } as never,
        sellerInfo: { 'SKU-1': 'sporjinal', 'SKU-2': 'sporjinal' },
        payload: { ...buildSimpleOrderPayload(2201), line_items: [
          { id: 3201, sku: 'SKU-1', title: 'First', quantity: 1, price: '40.00' },
          { id: 3202, sku: 'SKU-2', title: 'Second', quantity: 1, price: '60.00' },
        ] },
      });
      expect(result).toMatchObject({ ok: true, allocationCount: 1 });
      expect(prismaMock.vendorAllocationLineItem.upsert).toHaveBeenCalledTimes(2);
      expect(prismaMock.sopyoOrderPush.createMany).toHaveBeenCalledExactlyOnceWith({
        data: [{ vendorAllocationId: 'alloc-sporjinal-2201', assignedVendorId: 'sporjinal',
          orderCode: 'alloc-sporjinal-2201' }],
        skipDuplicates: true,
      });
      expect(prismaMock.vendorAllocationLineItem.upsert.mock.invocationCallOrder.at(-1))
        .toBeLessThan(prismaMock.sopyoOrderPush.createMany.mock.invocationCallOrder[0]!);
      expect(JSON.stringify(prismaMock.sopyoOrderPush.createMany.mock.calls))
        .not.toMatch(/customer|email|phone|address|credential|token/i);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('does not duplicate a Sopyo intent when the same allocation is replayed', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
      shopifyLocationGid: 'gid://shopify/Location/101',
    });
    prismaMock.vendorAllocation.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'alloc-sporjinal-2202' });
    prismaMock.vendorAllocation.upsert.mockImplementation(async ({ create }) => create);
    for (const eventId of ['first', 'replay']) {
      expect(await ingestShopifyOrderWebhook({
        event: { id: `webhook-sopyo-${eventId}` } as never,
        sellerInfo: { 'SKU-1': 'sporjinal' },
        payload: buildSimpleOrderPayload(2202),
      })).toMatchObject({ ok: true });
    }
    expect(prismaMock.sopyoOrderPush.createMany).toHaveBeenCalledTimes(1);
  });

  it('creates separate Sopyo intents for two eligible vendors in one Shopify order', async () => {
    prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }, { id: 'yalispor' }]);
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
      shopifyLocationGid: 'gid://shopify/Location/101',
    });
    prismaMock.vendorAllocation.upsert.mockImplementation(async ({ create }) => create);
    const result = await ingestShopifyOrderWebhook({
      event: { id: 'webhook-sopyo-two-vendors' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal', 'SKU-2': 'yalispor' },
      payload: { ...buildSimpleOrderPayload(2203), line_items: [
        { id: 3203, sku: 'SKU-1', title: 'A', quantity: 1, price: '40.00' },
        { id: 3204, sku: 'SKU-2', title: 'B', quantity: 1, price: '60.00' },
      ] },
    });
    expect(result).toMatchObject({ ok: true, allocationCount: 2 });
    expect(prismaMock.sopyoOrderPush.createMany).toHaveBeenCalledExactlyOnceWith({
      data: [
        { vendorAllocationId: 'alloc-sporjinal-2203', assignedVendorId: 'sporjinal', orderCode: 'alloc-sporjinal-2203' },
        { vendorAllocationId: 'alloc-yalispor-2203', assignedVendorId: 'yalispor', orderCode: 'alloc-yalispor-2203' },
      ],
      skipDuplicates: true,
    });
  });

  it('excludes unconfigured, Kargonomi, and other-provider snapshots from Sopyo intent eligibility', () => {
    expect(isSopyoOrderPushSnapshot({ outboundMethodSnapshot: null,
      outboundIntegrationProviderSnapshot: null })).toBe(false);
    expect(isSopyoOrderPushSnapshot({ outboundMethodSnapshot: 'KARGONOMI',
      outboundIntegrationProviderSnapshot: null })).toBe(false);
    expect(isSopyoOrderPushSnapshot({ outboundMethodSnapshot: 'VENDOR_INTEGRATION',
      outboundIntegrationProviderSnapshot: 'OTHER' as 'SOPYO' })).toBe(false);
    expect(isSopyoOrderPushSnapshot({ outboundMethodSnapshot: 'VENDOR_INTEGRATION',
      outboundIntegrationProviderSnapshot: 'SOPYO' })).toBe(true);
  });

  it.each([
    ['unconfigured', null],
    ['Kargonomi', { outboundMethod: 'KARGONOMI', selectedIntegrationProvider: null }],
  ])('creates no Sopyo intent for a new %s allocation', async (_label, config) => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config);
    prismaMock.vendorAllocation.upsert.mockImplementation(async ({ create }) => create);
    expect(await ingestShopifyOrderWebhook({
      event: { id: 'webhook-non-sopyo' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal' },
      payload: buildSimpleOrderPayload(2204),
    })).toMatchObject({ ok: true });
    expect(prismaMock.sopyoOrderPush.createMany).not.toHaveBeenCalled();
  });

  it('keeps another vendor in the same order out of the Sopyo intent', async () => {
    prismaMock.vendor.findMany.mockResolvedValue([{ id: 'sporjinal' }, { id: 'yalispor' }]);
    prismaMock.vendorShippingConfig.findUnique.mockImplementation(async ({ where }) =>
      where.vendorId === 'sporjinal'
        ? { outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
          shopifyLocationGid: 'gid://shopify/Location/101' }
        : { outboundMethod: 'KARGONOMI', selectedIntegrationProvider: null });
    prismaMock.vendorAllocation.upsert.mockImplementation(async ({ create }) => create);
    expect(await ingestShopifyOrderWebhook({
      event: { id: 'webhook-mixed-providers' } as never,
      sellerInfo: { 'SKU-1': 'sporjinal', 'SKU-2': 'yalispor' },
      payload: { ...buildSimpleOrderPayload(2205), line_items: [
        { id: 3205, sku: 'SKU-1', title: 'A', quantity: 1, price: '40.00' },
        { id: 3206, sku: 'SKU-2', title: 'B', quantity: 1, price: '60.00' },
      ] },
    })).toMatchObject({ ok: true, allocationCount: 2 });
    expect(prismaMock.sopyoOrderPush.createMany).toHaveBeenCalledExactlyOnceWith({
      data: [{ vendorAllocationId: 'alloc-sporjinal-2205', assignedVendorId: 'sporjinal',
        orderCode: 'alloc-sporjinal-2205' }],
      skipDuplicates: true,
    });
  });

  it('accepts a newly provisioned vendor id from Shopify seller_info when the vendor exists', async () => {
    prismaMock.vendor.findMany.mockResolvedValueOnce([{ id: 'newvendor' }]);
    prismaMock.vendorAllocation.upsert.mockResolvedValueOnce({ id: 'alloc-newvendor-2005' });

    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-new-provisioned-vendor' } as never,
      sellerInfo: {
        'SKU-1': 'newvendor',
      },
      payload: buildSimpleOrderPayload(2005),
    });

    expect(prismaMock.vendorAllocation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          originalVendorId: 'newvendor',
          assignedVendorId: 'newvendor',
        }),
      }),
    );
    expect(upsertSaleLedgerForAllocationMock).toHaveBeenCalledWith(prismaMock, 'alloc-newvendor-2005', 'ORDER_INGESTION');
  });

  it('updates persisted order contact and shipping address fields from orders/updated payload', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce({
      id: 'shopify-order-db-1080',
      sourceShopifyOrderId: '1080-shopify',
      sourceShopifyOrderNumber: '#1080',
      customerName: 'Old Customer',
      customerEmail: 'old@example.test',
      customerPhone: null,
      shippingAddress: 'NA, NA NA',
      shippingCity: 'NA',
      shippingDistrict: 'NA NA',
      shippingPostcode: null,
      shippingCountry: 'TR',
      billingFullName: null,
      billingCompany: null,
      billingPhone: null,
      billingCity: null,
      billingDistrict: null,
      billingAddress1: null,
      billingAddress2: null,
      billingPostcode: null,
    });

    const result = await updateShopifyOrderContactAddressSnapshotFromWebhook({
      id: '1080-shopify',
      name: '#1080',
      financial_status: 'paid',
      payment_gateway_names: ['Credit Card Gateway'],
      customer: {
        first_name: 'Orhan',
        last_name: 'Customer',
        email: 'orhan@example.test',
        phone: '+90 555 111 22 33',
      },
      shipping_address: {
        phone: '+90 555 444 55 66',
        country_code: 'TR',
        zip: '34160',
        city: 'istanbul',
        province: 'istanbul',
        address1: 'Orhan Sokak',
        address2: 'Gungoren',
      },
      billing_address: {
        name: 'Orhan Billing',
        company: 'Billing Co',
        phone: '+90 555 777 88 99',
        country_code: 'TR',
        city: 'istanbul',
        province: 'istanbul',
        address1: 'Billing Sokak',
        address2: 'Kat 2',
        zip: '34160',
      },
    });

    expect(result).toMatchObject({
      matched: true,
      updated: true,
      orderId: 'shopify-order-db-1080',
      changedFields: expect.arrayContaining([
        'customerName',
        'customerEmail',
        'customerPhone',
        'shippingAddress',
        'shippingCity',
        'shippingDistrict',
        'shippingPostcode',
        'billingFullName',
        'billingCompany',
        'billingPhone',
        'billingCity',
        'billingDistrict',
        'billingAddress1',
        'billingAddress2',
        'billingPostcode',
      ]),
    });
    expect(prismaMock.shopifyOrder.update).toHaveBeenCalledWith({
      where: { id: 'shopify-order-db-1080' },
      data: expect.objectContaining({
        customerName: 'Orhan Customer',
        customerEmail: 'orhan@example.test',
        customerPhone: '+905554445566',
        shippingAddress: 'Orhan Sokak, Gungoren',
        shippingCity: 'istanbul',
        shippingDistrict: 'Gungoren',
        shippingPostcode: '34160',
        billingFullName: 'Orhan Billing',
        billingCompany: 'Billing Co',
        billingPhone: '+905557778899',
        billingCity: 'istanbul',
        billingDistrict: 'Kat 2',
        billingAddress1: 'Billing Sokak',
        billingAddress2: 'Kat 2',
        billingPostcode: '34160',
      }),
    });
    const addressUpdateData = prismaMock.shopifyOrder.update.mock.calls[0]?.[0]?.data;
    expect(addressUpdateData).not.toHaveProperty('financialStatus');
    expect(addressUpdateData).not.toHaveProperty('paymentGatewayName');
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocationLineItem.upsert).not.toHaveBeenCalled();
    expect(upsertSaleLedgerForAllocationMock).not.toHaveBeenCalled();
  });

  it('does not create a ShopifyOrder when orders/updated has no matching existing order', async () => {
    prismaMock.shopifyOrder.findFirst.mockResolvedValueOnce(null);

    const result = await updateShopifyOrderContactAddressSnapshotFromWebhook({
      id: 'missing-shopify-order',
      name: '#9999',
      shipping_address: {
        address1: 'Corrected address',
        city: 'Istanbul',
      },
    });

    expect(result).toEqual({
      matched: false,
      updated: false,
      orderId: null,
      sourceShopifyOrderId: 'missing-shopify-order',
      changedFields: [],
    });
    expect(prismaMock.shopifyOrder.update).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrder.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.shopifyOrderLineItem.upsert).not.toHaveBeenCalled();
  });

  it('maps Shopify Turkey shipping address2 to shippingDistrict when explicit district fields are absent', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-tr-address2' } as never,
      sellerInfo: {
        'SKU-TR': 'sporjinal',
      },
      payload: {
        id: 2101,
        name: '#2101',
        total_price: '100.00',
        shipping_address: {
          country_code: 'TR',
          city: 'Istanbul',
          address1: 'Street line',
          address2: 'Kartal',
        },
        line_items: [
          {
            id: 3101,
            sku: 'SKU-TR',
            title: 'Shoe',
            quantity: 1,
            price: '100.00',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shippingDistrict: 'Kartal',
        }),
      }),
    );
  });

  it('maps Shopify Turkey billing address2 to billingDistrict when explicit district fields are absent', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-tr-billing-address2' } as never,
      sellerInfo: {
        'SKU-TR': 'sporjinal',
      },
      payload: {
        id: 2102,
        name: '#2102',
        total_price: '100.00',
        billing_address: {
          country: 'Türkiye',
          city: 'Istanbul',
          address1: 'Billing street',
          address2: 'Kartal',
        },
        line_items: [
          {
            id: 3102,
            sku: 'SKU-TR',
            title: 'Shoe',
            quantity: 1,
            price: '100.00',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          billingDistrict: 'Kartal',
        }),
      }),
    );
  });

  it('keeps explicit Shopify district ahead of Turkey address2', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-tr-explicit-district' } as never,
      sellerInfo: {
        'SKU-TR': 'sporjinal',
      },
      payload: {
        id: 2103,
        name: '#2103',
        total_price: '100.00',
        shipping_address: {
          country_code: 'TR',
          city: 'Istanbul',
          district: 'Kadikoy',
          address1: 'Street line',
          address2: 'Kartal',
        },
        line_items: [
          {
            id: 3103,
            sku: 'SKU-TR',
            title: 'Shoe',
            quantity: 1,
            price: '100.00',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shippingDistrict: 'Kadikoy',
        }),
      }),
    );
  });

  it('does not map non-Turkey address2 to shippingDistrict', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-non-tr-address2' } as never,
      sellerInfo: {
        'SKU-US': 'sporjinal',
      },
      payload: {
        id: 2104,
        name: '#2104',
        total_price: '100.00',
        shipping_address: {
          country_code: 'US',
          city: 'New York',
          province: 'NY',
          address1: 'Street line',
          address2: 'Apartment 4',
        },
        line_items: [
          {
            id: 3104,
            sku: 'SKU-US',
            title: 'Shoe',
            quantity: 1,
            price: '100.00',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shippingDistrict: 'NY',
        }),
      }),
    );
  });

  it('uses Shopify GraphQL tax snapshot data before the VAT fallback', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-1069' } as never,
      sellerInfo: {
        'JZ4960-L': 'sporjinal',
      },
      taxSnapshot: {
        orderGid: 'gid://shopify/Order/7693738639697',
        sourceShopifyOrderId: '7693738639697',
        taxesIncluded: true,
        orderTaxAmount: {
          amount: '1172.36',
          currencyCode: 'TRY',
        },
        currentTaxLines: [
          {
            title: 'KDV',
            rate: 0.1,
            ratePercentage: 10,
            price: {
              amount: '1172.36',
              currencyCode: 'TRY',
            },
          },
        ],
        lineItems: [
          {
            lineItemGid: 'gid://shopify/LineItem/20477973659985',
            sourceLineItemId: '20477973659985',
            sku: 'JZ4960-L',
            quantity: 1,
            originalUnitPrice: {
              amount: '2999.0',
              currencyCode: 'TRY',
            },
            discountedTotal: {
              amount: '2999.0',
              currencyCode: 'TRY',
            },
            taxLines: [
              {
                title: 'KDV',
                rate: 0.1,
                ratePercentage: 10,
                price: {
                  amount: '272.64',
                  currencyCode: 'TRY',
                },
              },
            ],
          },
        ],
        source: 'shopify_admin',
      },
      payload: {
        id: 7693738639697,
        name: '#1069',
        currency: 'TRY',
        line_items: [
          {
            id: 20477973659985,
            sku: 'JZ4960-L',
            title: 'Adidas All Me RIB LS Kadın Mor Büstiyer',
            quantity: 1,
            price: '2999.00',
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          taxesIncluded: true,
          orderTaxAmount: '1172.36',
        }),
        update: expect.objectContaining({
          taxesIncluded: true,
          orderTaxAmount: '1172.36',
        }),
      }),
    );
    expect(prismaMock.shopifyOrderLineItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          unitPriceVatIncluded: '2999.00',
          lineTotalVatIncluded: '2999.00',
          lineTaxAmount: '272.64',
          vatRate: '10.00',
        }),
        update: expect.objectContaining({
          unitPriceVatIncluded: '2999.00',
          lineTotalVatIncluded: '2999.00',
          lineTaxAmount: '272.64',
          vatRate: '10.00',
        }),
      }),
    );
  });

  it('persists optional missing snapshot fields as null and defaults VAT rate to 10', async () => {
    await ingestShopifyOrderWebhook({
      event: { id: 'webhook-2' } as never,
      sellerInfo: {
        'SKU-1': 'sporjinal',
      },
      payload: {
        id: 2002,
        name: '#2002',
        line_items: [
          {
            id: 3002,
            sku: 'SKU-1',
            quantity: 1,
          },
        ],
      },
    });

    expect(prismaMock.shopifyOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shopifyCreatedAt: null,
          currency: null,
          financialStatus: null,
          paymentGatewayName: null,
          taxesIncluded: null,
          orderTaxAmount: null,
          shippingAmount: null,
          discountAmount: null,
          orderNote: null,
          orderTags: [],
          billingFullName: null,
          billingCompany: null,
          billingPhone: null,
          billingCity: null,
          billingDistrict: null,
          billingAddress1: null,
          billingAddress2: null,
          billingPostcode: null,
        }),
      }),
    );
    expect(prismaMock.shopifyOrderLineItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shopifyProductId: null,
          unitPriceVatIncluded: null,
          lineTotalVatIncluded: null,
          lineTaxAmount: null,
          vatRate: '10',
        }),
      }),
    );
  });
});
