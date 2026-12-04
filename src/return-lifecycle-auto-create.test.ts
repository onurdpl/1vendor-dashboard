import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../backend/src/modules/returns/return-closure-evidence.js', () => ({
  observeCanonicalReturnClosures: (load: () => Promise<unknown>) => load(),
  observeReturnDetailClosure: (load: () => Promise<unknown>) => load(),
  persistReturnClosure: vi.fn(),
}));

const prismaMock = vi.hoisted(() => ({
  webhookEvent: {
    update: vi.fn(),
  },
  returnRecord: {
    updateMany: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  returnItemEvidence: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  shopifyOrder: {
    findUnique: vi.fn(),
  },
  vendor: {
    findMany: vi.fn(),
  },
  shopifyOrderLineItem: {
    findMany: vi.fn(),
  },
  vendorAllocationLineItem: {
    findMany: vi.fn(),
  },
  vendorAllocation: {
    findUnique: vi.fn(),
  },
  $transaction: vi.fn(),
}));

const shopifyAdminMock = vi.hoisted(() => ({
  fetchReturnDetails: vi.fn(),
  fetchOrderSellerInfo: vi.fn(),
}));

const autoCreateKargonomiReturnShipmentForApprovedReturnMock = vi.hoisted(() => vi.fn());
const autoCreateNavlungoReturnPickupForApprovedReturnMock = vi.hoisted(() => vi.fn());

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../backend/src/modules/shopify/shopify-admin.service.js', () => ({
  createShopifyAdminService: () => shopifyAdminMock,
}));

vi.mock('../backend/src/modules/returns/returns.service.js', () => ({
  autoCreateKargonomiReturnShipmentForApprovedReturn: autoCreateKargonomiReturnShipmentForApprovedReturnMock,
  autoCreateNavlungoReturnPickupForApprovedReturn: autoCreateNavlungoReturnPickupForApprovedReturnMock,
}));

const {
  applyReturnLifecycleStatusWebhook,
  ingestReturnRequestWebhook,
} = await import('../backend/src/modules/shopify/return-lifecycle-ingestion.service.js');

const env = {
  NODE_ENV: 'test' as const,
  PORT: 4000,
  DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/vendor_dashboard_dev',
  CORS_ORIGIN: ['http://localhost:5173'],
  JWT_SECRET: 'test',
  JWT_EXPIRES_IN: '12h',
  SHOPIFY_WEBHOOK_SECRET: 'test',
  SHOPIFY_API_VERSION: '2026-01',
  SHOPIFY_SELLER_INFO_RETRY_DELAY_MS: 25,
  SCHEDULED_RECONCILIATION_ENABLED: false,
  SCHEDULED_RECONCILIATION_EXECUTE_DUE: false,
  SCHEDULED_RECONCILIATION_INTERVAL_MS: 1800000,
  SCHEDULED_RECONCILIATION_COOLDOWN_MS: 1800000,
  SCHEDULED_RECONCILIATION_CANDIDATE_LIMIT: 25,
  EMAIL_NOTIFICATIONS_ENABLED: false,
  EMAIL_PROVIDER: 'noop' as const,
  EMAIL_ADMIN_RECIPIENTS: [],
  SHIPPING_EXECUTION_ENABLED: true,
  SHIPPING_SANDBOX_MODE: false,
  SHIPPING_PROVIDER: 'kargonomi' as const,
};

describe('return lifecycle Kargonomi-only auto-create trigger', () => {
  beforeEach(() => {
    prismaMock.webhookEvent.update.mockReset();
    prismaMock.returnRecord.updateMany.mockReset();
    prismaMock.returnRecord.findMany.mockReset();
    prismaMock.returnRecord.upsert.mockReset();
    prismaMock.returnItemEvidence.findUnique.mockReset();
    prismaMock.returnItemEvidence.findMany.mockReset();
    prismaMock.returnItemEvidence.create.mockReset();
    prismaMock.returnItemEvidence.update.mockReset();
    prismaMock.shopifyOrder.findUnique.mockReset();
    prismaMock.vendor.findMany.mockReset();
    prismaMock.shopifyOrderLineItem.findMany.mockReset();
    prismaMock.vendorAllocationLineItem.findMany.mockReset();
    prismaMock.vendorAllocation.findUnique.mockReset();
    prismaMock.$transaction.mockReset();
    shopifyAdminMock.fetchReturnDetails.mockReset();
    shopifyAdminMock.fetchOrderSellerInfo.mockReset();
    autoCreateKargonomiReturnShipmentForApprovedReturnMock.mockReset();
    autoCreateNavlungoReturnPickupForApprovedReturnMock.mockReset();

    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
      callback(prismaMock),
    );
    prismaMock.webhookEvent.update.mockResolvedValue({});
    prismaMock.returnRecord.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.returnRecord.findMany.mockResolvedValue([{ id: 'return-request-1' }]);
    prismaMock.returnItemEvidence.findUnique.mockResolvedValue(null);
    prismaMock.returnItemEvidence.findMany.mockResolvedValue([]);
    prismaMock.returnItemEvidence.create.mockResolvedValue({});
    shopifyAdminMock.fetchReturnDetails.mockResolvedValue({ returnTracking: null });
    shopifyAdminMock.fetchOrderSellerInfo.mockResolvedValue({ sellerInfo: null, source: 'shopify_admin' });
    autoCreateKargonomiReturnShipmentForApprovedReturnMock.mockResolvedValue({
      attempted: false,
      skippedReason: 'provider_not_kargonomi',
    });
    autoCreateNavlungoReturnPickupForApprovedReturnMock.mockResolvedValue({ attempted: true, skippedReason: null });
  });

  function queueOwnershipResolution(input: {
    lineItem: {
      id: string;
      sourceLineItemId: string;
      sku?: string | null;
      originalVendorId?: string | null;
    };
    allocation: {
      id: string;
      originalVendorId: string;
      assignedVendorId: string;
      sourceShopifyOrderNumber: string;
    };
    allocationLineItemId?: string;
  }) {
    prismaMock.shopifyOrderLineItem.findMany.mockResolvedValueOnce([input.lineItem]);
    prismaMock.vendorAllocationLineItem.findMany.mockResolvedValueOnce([
      {
        id: input.allocationLineItemId ?? `allocation-line-${input.lineItem.sourceLineItemId}`,
        vendorAllocationId: input.allocation.id,
        shopifyLineItemId: input.lineItem.id,
        quantity: 1,
        lineAmount: '0.00',
        vendorAllocation: input.allocation,
        shopifyOrderLineItem: input.lineItem,
      },
    ]);
  }

  function queueOneLineRequest(returnLineItemGids: string[]) {
    const lineItem = { id: 'order-line-1', sourceLineItemId: 'line-1', sku: 'SKU-1', originalVendorId: 'vendor-1' };
    const allocation = {
      id: 'allocation-1', originalVendorId: 'vendor-1', assignedVendorId: 'vendor-1', sourceShopifyOrderNumber: '#1',
    };
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/order-1', source: 'shopify_admin',
      returnTracking: null, lineItemsComplete: true,
      lineItems: returnLineItemGids.map((returnLineItemGid) => ({
        returnLineItemGid, requestedQuantity: 2, lineItemGid: 'gid://shopify/LineItem/line-1',
        sku: 'SKU-1', returnReason: 'OTHER', returnReasonNote: null, customerNote: null,
      })),
    });
    prismaMock.shopifyOrder.findUnique.mockResolvedValueOnce({
      id: 'order-1', sourceShopifyOrderId: 'order-1', lineItems: [lineItem], allocations: [allocation],
    });
    for (const _ of returnLineItemGids) queueOwnershipResolution({ lineItem, allocation });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue({
      id: 'allocation-1',
      financeEntries: [{ id: 'sale-1', vendorId: 'vendor-1', entryType: 'sale', voidedAt: null }],
      economicTransfers: [],
    });
    prismaMock.returnRecord.upsert.mockResolvedValue({});
  }

  it('does not fall back to retired Navlungo when Kargonomi cannot auto-create an approved return', async () => {
    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/approve', {
      event: {
        id: 'webhook-1',
      } as never,
      payload: {
        id: 23165600081,
        admin_graphql_api_id: 'gid://shopify/Return/23165600081',
      },
    });

    expect(result).toMatchObject({
      ok: true,
      affectedRecordCount: 1,
      navlungoReturnAutoCreateAttemptedCount: 0,
      navlungoReturnAutoCreateSkippedCount: 1,
    });
    expect(autoCreateKargonomiReturnShipmentForApprovedReturnMock).toHaveBeenCalledWith('return-request-1', env);
    expect(autoCreateNavlungoReturnPickupForApprovedReturnMock).not.toHaveBeenCalled();
  });

  it('runs Kargonomi return shipment auto-create without falling through to Navlungo for Kargonomi records', async () => {
    autoCreateKargonomiReturnShipmentForApprovedReturnMock.mockResolvedValueOnce({
      attempted: true,
      skippedReason: null,
    });

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/approve', {
      event: {
        id: 'webhook-1',
      } as never,
      payload: {
        id: 23165600081,
        admin_graphql_api_id: 'gid://shopify/Return/23165600081',
      },
    });

    expect(result).toMatchObject({
      ok: true,
      affectedRecordCount: 1,
      navlungoReturnAutoCreateAttemptedCount: 1,
      navlungoReturnAutoCreateSkippedCount: 0,
    });
    expect(autoCreateKargonomiReturnShipmentForApprovedReturnMock).toHaveBeenCalledWith('return-request-1', env);
    expect(autoCreateNavlungoReturnPickupForApprovedReturnMock).not.toHaveBeenCalled();
  });

  it('does not auto-create Navlungo return pickup for non-approved lifecycle updates', async () => {
    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/close', {
      event: {
        id: 'webhook-1',
      } as never,
      payload: {
        id: 23165600081,
        admin_graphql_api_id: 'gid://shopify/Return/23165600081',
      },
    });

    expect(result).toMatchObject({
      ok: true,
      affectedRecordCount: 1,
      navlungoReturnAutoCreateAttemptedCount: 0,
      navlungoReturnAutoCreateSkippedCount: 1,
    });
    expect(autoCreateKargonomiReturnShipmentForApprovedReturnMock).not.toHaveBeenCalled();
    expect(autoCreateNavlungoReturnPickupForApprovedReturnMock).not.toHaveBeenCalled();
  });

  it('does not apply an obsolete approval topic when the fresh Shopify Return is closed', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      source: 'shopify_admin',
      returnGid: 'gid://shopify/Return/23165600081',
      orderGid: 'gid://shopify/Order/order-1',
      status: 'CLOSED',
      returnTracking: null,
    });

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/approve', {
      event: { id: 'obsolete-approval' } as never,
      payload: { id: 23165600081, admin_graphql_api_id: 'gid://shopify/Return/23165600081' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 0, navlungoReturnAutoCreateAttemptedCount: 0 });
    expect(prismaMock.returnRecord.updateMany).not.toHaveBeenCalled();
    expect(autoCreateKargonomiReturnShipmentForApprovedReturnMock).not.toHaveBeenCalled();
    expect(prismaMock.webhookEvent.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'obsolete-approval' }, data: expect.objectContaining({ status: 'PROCESSED' }),
    }));
  });

  it('does not apply an obsolete close topic when the fresh Shopify Return is open again', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      source: 'shopify_admin',
      returnGid: 'gid://shopify/Return/23165600081',
      orderGid: 'gid://shopify/Order/order-1',
      status: 'OPEN',
      returnTracking: null,
    });

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/close', {
      event: { id: 'obsolete-close' } as never,
      payload: { id: 23165600081, admin_graphql_api_id: 'gid://shopify/Return/23165600081' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 0 });
    expect(prismaMock.returnRecord.updateMany).not.toHaveBeenCalled();
  });

  it('does not erase stored provider tracking when a matching lifecycle read has no Shopify tracking', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      source: 'shopify_admin',
      returnGid: 'gid://shopify/Return/23165600081',
      orderGid: 'gid://shopify/Order/order-1',
      status: 'OPEN',
      returnTracking: null,
    });

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/approve', {
      event: { id: 'matching-approval' } as never,
      payload: { id: 23165600081, admin_graphql_api_id: 'gid://shopify/Return/23165600081' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 1 });
    const updateData = prismaMock.returnRecord.updateMany.mock.calls[0]?.[0]?.data;
    expect(updateData).not.toHaveProperty('returnCarrierName');
    expect(updateData).not.toHaveProperty('returnTrackingNumber');
    expect(updateData).not.toHaveProperty('returnTrackingUrl');
    expect(updateData).not.toHaveProperty('sourceShopifyRefundId');
  });

  it('retains the existing topic update when Shopify Return details are unavailable', async () => {
    shopifyAdminMock.fetchReturnDetails.mockRejectedValueOnce(new Error('Shopify read unavailable'));

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/close', {
      event: { id: 'unavailable-detail' } as never,
      payload: { id: 23165600081, admin_graphql_api_id: 'gid://shopify/Return/23165600081' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 1 });
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ returnLifecycleStatus: 'closed', status: 'closed' }),
    }));
  });

  it('retains non-null Shopify tracking updates for a matching lifecycle topic', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      source: 'shopify_admin',
      returnGid: 'gid://shopify/Return/23165600081',
      orderGid: 'gid://shopify/Order/order-1',
      status: 'OPEN',
      returnTracking: { carrierName: 'Carrier', trackingNumber: 'tracking-1', trackingUrl: 'https://example.test/track' },
    });

    const result = await applyReturnLifecycleStatusWebhook(env, 'returns/approve', {
      event: { id: 'matching-tracking' } as never,
      payload: { id: 23165600081, admin_graphql_api_id: 'gid://shopify/Return/23165600081' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 1 });
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        returnCarrierName: 'Carrier', returnTrackingNumber: 'tracking-1', returnTrackingUrl: 'https://example.test/track',
      }),
    }));
  });

  it('snapshots return owner from the active economic owner after transfer', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/7621834670417',
      returnTracking: null,
      lineItems: [
        {
          returnLineItemGid: 'gid://shopify/ReturnLineItem/1',
          lineItemGid: 'gid://shopify/LineItem/20346971095377',
          sku: 'DJ1196-002-42',
          returnReason: 'SIZE_TOO_LARGE',
          returnReasonNote: 'Beden büyük geldi.',
          customerNote: null,
        },
      ],
    });
    const lineItem = {
      id: 'order-line-db-1',
      sourceLineItemId: '20346971095377',
      sku: 'DJ1196-002-42',
      originalVendorId: 'yalispor',
    };
    const allocation = {
      id: 'alloc-1029-yalispor',
      originalVendorId: 'yalispor',
      assignedVendorId: 'sporjinal',
      sourceShopifyOrderNumber: '#1029',
    };
    prismaMock.shopifyOrder.findUnique.mockResolvedValueOnce({
      id: 'shopify-order-db-1029',
      sourceShopifyOrderId: '7621834670417',
      lineItems: [lineItem],
      allocations: [allocation],
    });
    queueOwnershipResolution({
      lineItem,
      allocation,
    });
    prismaMock.vendor.findMany.mockResolvedValueOnce([{ id: 'yalispor' }, { id: 'sporjinal' }]);
    prismaMock.vendorAllocation.findUnique.mockResolvedValueOnce({
      id: 'alloc-1029-yalispor',
      financeEntries: [
        {
          id: 'fin-yalispor-sale-7621834670417',
          vendorId: 'yalispor',
          entryType: 'sale',
          voidedAt: new Date('2026-06-21T10:00:00.000Z'),
          supersededByLedgerId: 'fin-sporjinal-sale-7621834670417',
          supersededBy: {
            id: 'fin-sporjinal-sale-7621834670417',
            vendorId: 'sporjinal',
            entryType: 'sale',
            voidedAt: null,
          },
        },
      ],
      economicTransfers: [{
        id: 'economic-transfer-1',
        status: 'completed',
        createdAt: new Date('2026-06-21T10:00:00.000Z'),
      }],
    });
    prismaMock.returnRecord.upsert.mockResolvedValueOnce({});

    const result = await ingestReturnRequestWebhook(env, {
      event: {
        id: 'webhook-return-request-1',
      } as never,
      payload: {
        id: 23229399377,
        admin_graphql_api_id: 'gid://shopify/Return/23229399377',
      },
    });

    expect(result).toMatchObject({
      ok: true,
      affectedRecordCount: 1,
    });
    expect(prismaMock.returnRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'return-request-23229399377-yalispor-20346971095377',
        },
        create: expect.objectContaining({
          vendorAllocationId: 'alloc-1029-yalispor',
          ownerVendorId: 'sporjinal',
          sourceShopifyRefundId: null,
          returnLifecycleStatus: 'requested',
          status: 'requested',
          requestCreatedAt: expect.any(Date),
          requestUpdatedAt: expect.any(Date),
        }),
      }),
    );
  });

  it.each(['approved', 'closed', 'processed'])('preserves later %s lifecycle, refund and request evidence on a delayed distinct request', async (laterStatus) => {
    const lineItem = {
      id: 'order-line-1', sourceLineItemId: 'line-1', sku: 'SKU-1', originalVendorId: 'vendor-1',
    };
    const allocation = {
      id: 'allocation-1', originalVendorId: 'vendor-1', assignedVendorId: 'vendor-1', sourceShopifyOrderNumber: '#1',
    };
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/order-1',
      source: 'shopify_admin',
      lineItemsComplete: laterStatus !== 'processed',
      returnTracking: null,
      lineItems: [{
        returnLineItemGid: 'gid://shopify/ReturnLineItem/return-line-1',
        requestedQuantity: 2,
        lineItemGid: 'gid://shopify/LineItem/line-1',
        sku: 'SKU-1', returnReason: 'OTHER', returnReasonNote: null, customerNote: null,
      }],
    });
    prismaMock.shopifyOrder.findUnique.mockResolvedValueOnce({
      id: 'order-1', sourceShopifyOrderId: 'order-1', lineItems: [lineItem], allocations: [allocation],
    });
    queueOwnershipResolution({ lineItem, allocation });
    prismaMock.vendor.findMany.mockResolvedValueOnce([{ id: 'vendor-1' }]);
    prismaMock.vendorAllocation.findUnique.mockResolvedValueOnce({
      id: 'allocation-1',
      financeEntries: [{ id: 'sale-1', vendorId: 'vendor-1', entryType: 'sale', voidedAt: null }],
      economicTransfers: [],
    });

    const originalRequestCreatedAt = new Date('2026-01-01T10:00:00.000Z');
    const originalRequestUpdatedAt = new Date('2026-01-02T10:00:00.000Z');
    const existing = {
      sourceShopifyRefundId: 'refund-1', status: laterStatus,
      returnLifecycleStatus: laterStatus === 'processed' ? 'closed' : laterStatus,
      requestCreatedAt: originalRequestCreatedAt, requestUpdatedAt: originalRequestUpdatedAt,
      vendorReceivedAt: new Date('2026-01-03T10:00:00.000Z'),
      vendorDecision: 'approved', vendorReviewedAt: new Date('2026-01-04T10:00:00.000Z'),
      returnProviderShipmentId: 'shipment-1', returnLabel: 'stored-label',
      returnTrackingNumber: 'existing-tracking',
    };
    let updated = { ...existing };
    prismaMock.returnRecord.upsert.mockImplementationOnce(async ({ update }: { update: Partial<typeof existing> }) => {
      updated = { ...existing, ...update };
      return updated;
    });

    const result = await ingestReturnRequestWebhook(env, {
      event: { id: `delayed-request-${laterStatus}` } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    });

    expect(result).toMatchObject({ ok: true, affectedRecordCount: 1, navlungoReturnAutoCreateAttemptedCount: 0 });
    expect(updated).toMatchObject(existing);
    const itemUpdate = prismaMock.returnRecord.upsert.mock.lastCall?.[0].update;
    if (laterStatus === 'processed') {
      expect(itemUpdate).not.toHaveProperty('sourceShopifyReturnLineItemGid');
      expect(itemUpdate).not.toHaveProperty('requestedReturnQuantity');
      expect(prismaMock.returnRecord.updateMany).not.toHaveBeenCalled();
    } else {
      expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/return-line-1',
          requestedReturnQuantity: 2,
        }),
      }));
    }
    expect(autoCreateKargonomiReturnShipmentForApprovedReturnMock).toHaveBeenCalledOnce();
  });

  it.each(['sporjinal', 'vendor-child'])(
    'attaches mixed return lines to their owning allocations with child Vendor %s', async (childVendorId) => {
    const sourceLineItem = {
      id: 'order-line-db-source',
      sourceLineItemId: 'line-source',
      sku: 'SKU-SOURCE',
      originalVendorId: 'sporjinal',
    };
    const childLineItem = {
      id: 'order-line-db-child',
      sourceLineItemId: 'line-child',
      sku: 'SKU-CHILD',
      originalVendorId: childVendorId,
    };
    const sourceAllocation = {
      id: 'alloc-source',
      originalVendorId: 'sporjinal',
      assignedVendorId: 'sporjinal',
      sourceShopifyOrderNumber: '#1096',
    };
    const childAllocation = {
      id: 'alloc-child',
      originalVendorId: childVendorId,
      assignedVendorId: childVendorId,
      sourceShopifyOrderNumber: '#1096',
    };

    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/split-order',
      source: 'shopify_admin',
      lineItemsComplete: true,
      returnTracking: null,
      lineItems: [
        {
          returnLineItemGid: 'gid://shopify/ReturnLineItem/source',
          requestedQuantity: 1,
          lineItemGid: 'gid://shopify/LineItem/line-source',
          sku: 'SKU-SOURCE',
          returnReason: 'OTHER',
          returnReasonNote: 'source item',
          customerNote: null,
        },
        {
          returnLineItemGid: 'gid://shopify/ReturnLineItem/child',
          requestedQuantity: 3,
          lineItemGid: 'gid://shopify/LineItem/line-child',
          sku: 'SKU-CHILD',
          returnReason: 'OTHER',
          returnReasonNote: 'child item',
          customerNote: null,
        },
      ],
    });
    prismaMock.shopifyOrder.findUnique.mockResolvedValueOnce({
      id: 'shopify-order-db-split',
      sourceShopifyOrderId: 'split-order',
      lineItems: [sourceLineItem, childLineItem],
      allocations: [sourceAllocation, childAllocation],
    });
    queueOwnershipResolution({
      lineItem: sourceLineItem,
      allocation: sourceAllocation,
      allocationLineItemId: 'allocation-line-source',
    });
    queueOwnershipResolution({
      lineItem: childLineItem,
      allocation: childAllocation,
      allocationLineItemId: 'allocation-line-child',
    });
    prismaMock.vendorAllocation.findUnique
      .mockResolvedValueOnce({
        id: 'alloc-source',
        financeEntries: [
          {
            id: 'fin-sporjinal-sale-split-order-alloc-source',
            vendorId: 'sporjinal',
            entryType: 'sale',
            voidedAt: null,
          },
        ],
        economicTransfers: [],
      })
      .mockResolvedValueOnce({
        id: 'alloc-child',
        financeEntries: [
          {
            id: 'fin-sporjinal-sale-split-order-alloc-child',
            vendorId: childVendorId,
            entryType: 'sale',
            voidedAt: null,
          },
        ],
        economicTransfers: [],
      });
    prismaMock.returnRecord.upsert.mockResolvedValue({});

    const result = await ingestReturnRequestWebhook(env, {
      event: {
        id: 'webhook-return-request-1',
      } as never,
      payload: {
        id: 23229399377,
        admin_graphql_api_id: 'gid://shopify/Return/23229399377',
      },
    });

    expect(result).toMatchObject({
      ok: true,
      affectedRecordCount: 2,
    });
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/source', requestedReturnQuantity: 1 },
    }));
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/child', requestedReturnQuantity: 3 },
    }));
    expect(prismaMock.returnRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'return-request-23229399377-sporjinal-line-source',
        },
        create: expect.objectContaining({
          vendorAllocationId: 'alloc-source',
          ownerVendorId: 'sporjinal',
          sourceShopifyLineItemId: 'line-source',
          sourceShopifyReturnLineItemGid: null,
          requestedReturnQuantity: null,
        }),
      }),
    );
    expect(prismaMock.returnRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: `return-request-23229399377-${childVendorId}-line-child`,
        },
        create: expect.objectContaining({
          vendorAllocationId: 'alloc-child',
          ownerVendorId: childVendorId,
          sourceShopifyLineItemId: 'line-child',
          sourceShopifyReturnLineItemGid: null,
          requestedReturnQuantity: null,
        }),
      }),
    );
  });

  it('does not assign one arbitrary ReturnLineItem identity when two items map to one local record', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/a', 'gid://shopify/ReturnLineItem/b']);
    const result = await ingestReturnRequestWebhook(env, {
      event: { id: 'ambiguous-items' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    });
    expect(result).toMatchObject({ ok: true, affectedRecordCount: 2 });
    expect(prismaMock.returnRecord.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.returnItemEvidence.create).toHaveBeenCalledTimes(2);
    expect(prismaMock.returnItemEvidence.create).toHaveBeenCalledWith({ data: {
      returnRecordId: 'return-request-1-vendor-1-line-1',
      sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/a',
      sourceShopifyLineItemId: 'line-1', requestedQuantity: 2,
    } });
    expect(prismaMock.returnItemEvidence.create).toHaveBeenCalledWith({ data: {
      returnRecordId: 'return-request-1-vendor-1-line-1',
      sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/b',
      sourceShopifyLineItemId: 'line-1', requestedQuantity: 2,
    } });
    for (const [call] of prismaMock.returnRecord.upsert.mock.calls) {
      expect(call.update).not.toHaveProperty('sourceShopifyReturnLineItemGid');
      expect(call.update).not.toHaveProperty('requestedReturnQuantity');
      expect(call.create).toMatchObject({ sourceShopifyReturnLineItemGid: null, requestedReturnQuantity: null });
    }
  });

  it('keeps distinct Return identities for two Returns on the same original order line', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'first-return' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: true });

    queueOneLineRequest(['gid://shopify/ReturnLineItem/second']);
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'second-return' } as never,
      payload: { id: 2, admin_graphql_api_id: 'gid://shopify/Return/2' },
    })).toMatchObject({ ok: true });

    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'return-request-1-vendor-1-line-1' }),
      data: { sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/first', requestedReturnQuantity: 2 },
    }));
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'return-request-2-vendor-1-line-1' }),
      data: { sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/second', requestedReturnQuantity: 2 },
    }));
  });

  it('rejects a conflicting persisted ReturnLineItem identity without replacing it', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/new']);
    prismaMock.returnRecord.updateMany.mockResolvedValueOnce({ count: 0 });
    const result = await ingestReturnRequestWebhook(env, {
      event: { id: 'conflicting-item' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    });
    expect(result).toMatchObject({ ok: false, processingStatus: 'needs_attention' });
    expect(prismaMock.returnRecord.upsert).toHaveBeenCalledOnce();
    expect(prismaMock.returnRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'return-request-1-vendor-1-line-1' }),
    }));
  });

  it('does not store decision item evidence from an incomplete canonical page', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    shopifyAdminMock.fetchReturnDetails.mockReset();
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/order-1', source: 'shopify_admin', lineItemsComplete: false,
      returnTracking: null,
      lineItems: [{ returnLineItemGid: 'gid://shopify/ReturnLineItem/first', requestedQuantity: 2,
        lineItemGid: 'gid://shopify/LineItem/line-1', sku: 'SKU-1', returnReason: 'OTHER',
        returnReasonNote: null, customerNote: null }],
    });
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'incomplete-page' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: true });
    expect(prismaMock.returnItemEvidence.create).not.toHaveBeenCalled();
  });

  it('does not store decision item evidence without an authoritative requested quantity', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    shopifyAdminMock.fetchReturnDetails.mockReset();
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/order-1', source: 'shopify_admin', lineItemsComplete: true,
      returnTracking: null,
      lineItems: [{ returnLineItemGid: 'gid://shopify/ReturnLineItem/first', requestedQuantity: null,
        lineItemGid: 'gid://shopify/LineItem/line-1', sku: 'SKU-1', returnReason: 'OTHER',
        returnReasonNote: null, customerNote: null }],
    });
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'missing-quantity' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: true });
    expect(prismaMock.returnItemEvidence.create).not.toHaveBeenCalled();
  });

  it('fails a conflicting canonical item quantity instead of replacing decided evidence', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    prismaMock.returnItemEvidence.findUnique.mockResolvedValueOnce({ id: 'stored-item',
      returnRecordId: 'return-request-1-vendor-1-line-1',
      sourceShopifyLineItemId: 'line-1', requestedQuantity: 1 });
    prismaMock.returnItemEvidence.update.mockRejectedValueOnce(new Error('Decided Return item quantity is immutable'));
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'conflicting-quantity' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: false, processingStatus: 'needs_attention' });
    expect(prismaMock.returnItemEvidence.update).toHaveBeenCalledWith({
      where: { id: 'stored-item' }, data: { requestedQuantity: 2 },
    });
  });

  it('fails when a complete canonical page omits an already recorded Return item', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    prismaMock.returnItemEvidence.findMany.mockResolvedValueOnce([
      { sourceShopifyReturnLineItemGid: 'gid://shopify/ReturnLineItem/prior' },
    ]);
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'missing-prior-item' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: false, processingStatus: 'needs_attention' });
  });

  it('fails when an exact ReturnLineItem GID belongs to a different local Return', async () => {
    queueOneLineRequest(['gid://shopify/ReturnLineItem/first']);
    prismaMock.returnItemEvidence.findUnique.mockResolvedValueOnce({ id: 'other-item',
      returnRecordId: 'another-return', sourceShopifyLineItemId: 'line-1', requestedQuantity: 2 });
    expect(await ingestReturnRequestWebhook(env, {
      event: { id: 'conflicting-owner' } as never,
      payload: { id: 1, admin_graphql_api_id: 'gid://shopify/Return/1' },
    })).toMatchObject({ ok: false, processingStatus: 'needs_attention' });
    expect(prismaMock.returnItemEvidence.update).not.toHaveBeenCalled();
  });

  it('fails return creation safely when economic owner cannot be resolved', async () => {
    shopifyAdminMock.fetchReturnDetails.mockResolvedValueOnce({
      orderGid: 'gid://shopify/Order/7621834670417',
      returnTracking: null,
      lineItems: [
        {
          returnLineItemGid: 'gid://shopify/ReturnLineItem/1',
          lineItemGid: 'gid://shopify/LineItem/20346971095377',
          sku: 'DJ1196-002-42',
          returnReason: 'SIZE_TOO_LARGE',
          returnReasonNote: null,
          customerNote: null,
        },
      ],
    });
    const lineItem = {
      id: 'order-line-db-1',
      sourceLineItemId: '20346971095377',
      sku: 'DJ1196-002-42',
      originalVendorId: 'sporjinal',
    };
    const allocation = {
      id: 'alloc-1029-sporjinal',
      originalVendorId: 'sporjinal',
      assignedVendorId: 'sporjinal',
      sourceShopifyOrderNumber: '#1029',
    };
    prismaMock.shopifyOrder.findUnique.mockResolvedValueOnce({
      id: 'shopify-order-db-1029',
      sourceShopifyOrderId: '7621834670417',
      lineItems: [lineItem],
      allocations: [allocation],
    });
    queueOwnershipResolution({
      lineItem,
      allocation,
    });
    prismaMock.vendor.findMany.mockResolvedValueOnce([{ id: 'sporjinal' }]);
    prismaMock.vendorAllocation.findUnique.mockResolvedValueOnce({
      id: 'alloc-1029-sporjinal',
      financeEntries: [],
      economicTransfers: [],
    });

    const result = await ingestReturnRequestWebhook(env, {
      event: {
        id: 'webhook-return-request-1',
      } as never,
      payload: {
        id: 23229399377,
        admin_graphql_api_id: 'gid://shopify/Return/23229399377',
      },
    });

    expect(result).toMatchObject({
      ok: false,
      processingStatus: 'needs_attention',
      error: 'No active sale ledger found for allocation.',
    });
    expect(prismaMock.returnRecord.upsert).not.toHaveBeenCalled();
  });
});
