import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  vendorAllocation: {
    findFirst: vi.fn(),
  },
  shipmentExecution: {
    findFirst: vi.fn(),
  },
  webhookEvent: {
    findMany: vi.fn(),
  },
  shopifyOrderLineItem: {
    updateMany: vi.fn(),
  },
}));

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

const { getVendorOrderById, getVendorOrderByIdForUser } = await import('../backend/src/modules/orders/orders.service.js');

function buildAllocation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'alloc-sporjinal-1001',
    assignedVendorId: 'sporjinal',
    originalVendorId: 'sporjinal',
    allocationStatus: 'ACTIVE',
    fullRefundTerminalFact: null,
    fulfillmentStatus: 'Pending',
    shippingStatus: 'Awaiting Shipment',
    carrier: null,
    trackingNumber: null,
    vendorIntegrationTrackingUrl: 'https://tracking.example/SKU-1001',
    vendorIntegrationShippedAt: new Date('2026-06-02T12:00:00.000Z'),
    reassignmentRequired: false,
    cancellationReason: null,
    vendorIntegrationStatus: 'acknowledged',
    vendorIntegrationStatusMessage: 'Order imported into Entegra',
    vendorIntegrationStatusUpdatedAt: new Date('2026-06-01T10:06:00.000Z'),
    vendorIntegrationProvider: 'Provider A',
    vendorInvoiceNumber: 'ABC202600001',
    vendorInvoiceDate: new Date('2026-06-02T00:00:00.000Z'),
    vendorInvoiceUrl: 'https://example.com/invoices/ABC202600001.pdf',
    vendorInvoiceAmount: '1200.00',
    vendorInvoiceReceivedAt: new Date('2026-06-02T12:30:00.000Z'),
    createdAt: new Date('2026-06-01T10:00:00.000Z'),
    updatedAt: new Date('2026-06-01T10:05:00.000Z'),
    order: {
      id: 'shopify-order-db-1',
      sourceShopifyOrderId: 'gid://shopify/Order/1001',
      sourceShopifyOrderNumber: '#1001',
      customerName: 'Snapshot Customer',
      shopifyCreatedAt: new Date('2026-06-01T09:55:00.000Z'),
      currency: 'TRY',
      financialStatus: 'paid',
      paymentGatewayName: 'PayTR Marketplace',
      taxesIncluded: true,
      orderTaxAmount: '109.09',
      shippingAmount: '49.90',
      discountAmount: '10.00',
      orderNote: 'Leave at desk',
      orderTags: ['entegrasyon', 'priority'],
      billingFullName: 'Billing Customer',
      billingCompany: 'Billing Co',
      billingPhone: '+900000000001',
      billingCity: 'Istanbul',
      billingDistrict: 'Besiktas',
      billingAddress1: 'Billing street 1',
      billingAddress2: 'Floor 2',
      billingPostcode: '34330',
      customerPhone: '+905551112233',
      shippingAddress: 'Shipping street 9',
      shippingCity: 'Istanbul',
      shippingDistrict: 'Kadikoy',
      shippingPostcode: '34710',
      shippingCountry: 'TR',
    },
    fulfillment: null,
    shipmentExecutions: [],
    sourceAllocationSplitEvents: [],
    childAllocationSplitEvents: [],
    lineItems: [
      {
        id: 'allocation-line-1',
        quantity: 2,
        lineAmount: '1200.00',
        shopifyOrderLineItem: {
          id: 'shopify-line-db-1',
          sourceLineItemId: 'gid://shopify/LineItem/1',
          sourceVariantId: 'gid://shopify/ProductVariant/1',
          sku: 'SKU-1001',
          title: 'Snapshot Shoe',
          imageUrl: 'https://cdn.example.com/snapshot-shoe.png',
          shopifyProductId: 'gid://shopify/Product/1',
          unitPriceVatIncluded: '600.00',
          lineTotalVatIncluded: '1200.00',
          lineTaxAmount: '109.09',
          vatRate: '10.00',
        },
      },
    ],
    assignmentHistory: [],
    ...overrides,
  };
}

describe('order detail snapshot API mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.webhookEvent.findMany.mockResolvedValue([]);
  });

  it('U6 exposes only the persisted frozen outbound selection', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({ outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' }));
    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    expect(result).toMatchObject({ outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' });
  });

  it('I07 assesses approved tracking only after allocation-wide execution absence is confirmed', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      outboundMethodSnapshot: 'KARGONOMI', carrier: 'Kargonomi', trackingNumber: 'TRK-1',
      vendorIntegrationTrackingUrl: null, _count: { shipmentExecutions: 0 },
    }));
    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    expect(result?.newOutboundEligibility).toMatchObject({
      assessment: 'unavailable', reasonCode: 'TRACKING_PAIR_PRESENT', evidence: 'complete',
    });
    expect(prismaMock.vendorAllocation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'alloc-sporjinal-1001', assignedVendorId: 'sporjinal' },
      include: expect.objectContaining({ _count: { select: { shipmentExecutions: true } } }),
    }));
    expect(JSON.stringify(result)).not.toContain('foreign-execution-id');
  });

  it('I07 does not infer absence from the current Vendor projection', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      outboundMethodSnapshot: 'KARGONOMI', carrier: 'Kargonomi', trackingNumber: 'TRK-1',
      shipmentExecutions: [], _count: { shipmentExecutions: 1 },
    }));
    expect((await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001'))?.newOutboundEligibility)
      .toMatchObject({ assessment: 'not_evaluated', coverage: 'outside_approved_policy' });
  });

  it('returns persisted order snapshot and line item VAT fields without exposing raw Shopify payloads', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation());

    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');

    expect(result?.trackingUrl).toBe('https://tracking.example/SKU-1001');
    expect(result?.operationalActionability).toEqual({ actionable: true, reason: null });
    expect(result?.shipmentCreatedAt).toBe('2026-06-02T12:00:00.000Z');
    expect(result?.orderSnapshot).toEqual({
      shopifyCreatedAt: '2026-06-01T09:55:00.000Z',
      cancelledAt: null,
      cancelReason: undefined,
      currency: 'TRY',
      financialStatus: 'paid',
      paymentGatewayName: 'PayTR Marketplace',
      taxesIncluded: true,
      orderTaxAmount: '109.09',
      shippingAmount: '49.90',
      discountAmount: '10.00',
      orderNote: 'Leave at desk',
      orderTags: ['entegrasyon', 'priority'],
      vendorIntegrationStatus: 'acknowledged',
      vendorIntegrationStatusMessage: 'Order imported into Entegra',
      vendorIntegrationStatusUpdatedAt: '2026-06-01T10:06:00.000Z',
      vendorIntegrationProvider: 'Provider A',
      vendorIntegrationTrackingUrl: 'https://tracking.example/SKU-1001',
      vendorIntegrationShippedAt: '2026-06-02T12:00:00.000Z',
      vendorInvoiceNumber: 'ABC202600001',
      vendorInvoiceDate: '2026-06-02',
      vendorInvoiceUrl: 'https://example.com/invoices/ABC202600001.pdf',
      vendorInvoiceAmount: '1200.00',
      vendorInvoiceReceivedAt: '2026-06-02T12:30:00.000Z',
      shippingAddress: {
        address: 'Shipping street 9',
        city: 'Istanbul',
        district: 'Kadikoy',
        postcode: '34710',
        country: 'TR',
        customerPhonePresent: true,
      },
      billingAddress: {
        fullName: 'Billing Customer',
        company: 'Billing Co',
        phone: '+900000000001',
        city: 'Istanbul',
        district: 'Besiktas',
        address1: 'Billing street 1',
        address2: 'Floor 2',
        postcode: '34330',
      },
    });
    expect(result?.lineItems[0]).toEqual(
      expect.objectContaining({
        shopifyProductId: 'gid://shopify/Product/1',
        unitPriceVatIncluded: '600.00',
        lineTotalVatIncluded: '1200.00',
        lineTaxAmount: '109.09',
        vatRate: '10.00',
      }),
    );
    expect(JSON.stringify(result)).not.toContain('rawPayload');
    expect(prismaMock.vendorAllocation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          fullRefundTerminalFact: {
            select: {
              id: true,
            },
          },
        }),
      }),
    );
  });

  it('scopes current operational execution to the assigned Vendor for standard and Admin Detail', async () => {
    const historical = { id: 'old-execution', allocationId: 'alloc-sporjinal-1001', vendorId: 'previous-vendor',
      provider: 'KARGONOMI', shipmentStatus: 'FAILED', createdAt: new Date('2026-06-01T10:00:00Z'),
      updatedAt: new Date('2026-06-01T10:00:00Z'), responseSnapshot: null };
    prismaMock.vendorAllocation.findFirst.mockImplementation(async ({ include }) => buildAllocation({
      shipmentExecutions: include.shipmentExecutions.where?.vendorId === 'sporjinal' ? [] : [historical],
    }));
    prismaMock.shipmentExecution.findFirst.mockResolvedValue(null);

    const standard = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    const admin = await getVendorOrderByIdForUser('sporjinal', 'alloc-sporjinal-1001', {
      includeShipmentProviderResponseSummary: true,
    });

    expect(standard?.shipmentExecution).toBeNull();
    expect(admin?.shipmentExecution).toBeNull();
    expect(prismaMock.vendorAllocation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      include: expect.objectContaining({ shipmentExecutions: expect.objectContaining({ where: { vendorId: 'sporjinal' } }) }),
    }));
    expect(prismaMock.shipmentExecution.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { allocationId: 'alloc-sporjinal-1001', vendorId: 'sporjinal' },
    }));
  });

  it('keeps the current Vendor execution identity consistent in standard and Admin Detail', async () => {
    const current = { id: 'current-execution', allocationId: 'alloc-sporjinal-1001', vendorId: 'sporjinal',
      provider: 'KARGONOMI', shipmentStatus: 'CREATED', createdAt: new Date('2026-06-02T10:00:00Z'),
      updatedAt: new Date('2026-06-02T10:00:00Z'), responseSnapshot: null };
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({ shipmentExecutions: [current] }));
    prismaMock.shipmentExecution.findFirst.mockResolvedValue(current);

    const standard = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    const admin = await getVendorOrderByIdForUser('sporjinal', 'alloc-sporjinal-1001', {
      includeShipmentProviderResponseSummary: true,
    });

    expect(standard?.shipmentExecution?.id).toBe('current-execution');
    expect(admin?.shipmentExecution?.id).toBe('current-execution');
  });

  it('keeps terminal detail accessible with unchanged raw lifecycle fields', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      fullRefundTerminalFact: { id: 'terminal-fact-1' },
    }));

    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');

    expect(result).toMatchObject({
      id: 'alloc-sporjinal-1001',
      allocationStatus: 'ACTIVE',
      fulfillmentStatus: 'Pending',
      shippingStatus: 'Awaiting Shipment',
      carrier: null,
      trackingNumber: null,
      operationalActionability: {
        actionable: false,
        reason: 'ALLOCATION_REFUND_TERMINAL',
      },
    });
  });

  it('exposes only the source-aligned Sopyo Shopify delivery-sync state', async () => {
    const base = buildAllocation();
    const aligned = {
      outboundMethodSnapshot: 'VENDOR_INTEGRATION',
      outboundIntegrationProviderSnapshot: 'SOPYO',
      deliveredObservation: {
        vendorAllocationId: base.id,
        outboundMethod: 'VENDOR_INTEGRATION',
        outboundIntegrationProvider: 'SOPYO',
      },
      sopyoShipmentIntent: {
        assignedVendorId: base.assignedVendorId,
        status: 'CONFIRMED',
        shopifyFulfillmentId: 'gid://shopify/Fulfillment/1',
        deliveredSyncStatus: 'CONFIRMED',
      },
    };
    prismaMock.vendorAllocation.findFirst.mockResolvedValueOnce(buildAllocation(aligned));
    expect((await getVendorOrderById('sporjinal', base.id))?.shopifyDeliverySync).toEqual({ status: 'confirmed' });

    prismaMock.vendorAllocation.findFirst.mockResolvedValueOnce(buildAllocation({
      ...aligned,
      sopyoShipmentIntent: { ...aligned.sopyoShipmentIntent, deliveredSyncStatus: null },
    }));
    expect((await getVendorOrderById('sporjinal', base.id))?.shopifyDeliverySync).toEqual({ status: 'pending' });

    prismaMock.vendorAllocation.findFirst.mockResolvedValueOnce(buildAllocation({
      ...aligned,
      sopyoShipmentIntent: { ...aligned.sopyoShipmentIntent, deliveredSyncStatus: 'OUTCOME_UNKNOWN' },
    }));
    expect((await getVendorOrderById('sporjinal', base.id))?.shopifyDeliverySync).toEqual({ status: 'outcome_unknown' });

    prismaMock.vendorAllocation.findFirst.mockResolvedValueOnce(buildAllocation({
      ...aligned,
      deliveredObservation: null,
    }));
    expect((await getVendorOrderById('sporjinal', base.id))?.shopifyDeliverySync).toBeNull();
  });

  it('exposes only the matching allocation delivery observation time', async () => {
    const observedAt = new Date('2026-06-03T11:12:13.000Z');
    prismaMock.vendorAllocation.findFirst.mockResolvedValueOnce(buildAllocation({
      outboundMethodSnapshot: 'KARGONOMI',
      outboundIntegrationProviderSnapshot: null,
      deliveredObservation: {
        vendorAllocationId: 'alloc-sporjinal-1001', outboundMethod: 'KARGONOMI',
        outboundIntegrationProvider: null, firstObservedDeliveredAt: observedAt,
      },
    }));
    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    expect(result?.firstObservedDeliveredAt).toBe(observedAt.toISOString());
    expect(prismaMock.vendorAllocation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'alloc-sporjinal-1001', assignedVendorId: 'sporjinal' },
      include: expect.objectContaining({ deliveredObservation: { select: expect.objectContaining({ firstObservedDeliveredAt: true }) } }),
    }));
  });

  it.each([
    { name: 'Sopyo', method: 'VENDOR_INTEGRATION', provider: 'SOPYO' },
    { name: 'Kargonomi', method: 'KARGONOMI', provider: null },
  ])('returns the first verified $name observation without provider metadata', async ({ method, provider }) => {
    const firstObservedDeliveredAt = new Date('2026-06-03T11:12:13.000Z');
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      outboundMethodSnapshot: method, outboundIntegrationProviderSnapshot: provider,
      deliveredObservation: { vendorAllocationId: 'alloc-sporjinal-1001', outboundMethod: method,
        outboundIntegrationProvider: provider, firstObservedDeliveredAt, sourceReference: 'secret-provider-reference' },
    }));
    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');
    expect(result?.firstObservedDeliveredAt).toBe(firstObservedDeliveredAt.toISOString());
    expect(JSON.stringify(result)).not.toContain('secret-provider-reference');
  });

  it.each([
    { name: 'absent observation', observation: null },
    { name: 'other allocation', observation: { vendorAllocationId: 'other-allocation', outboundMethod: 'KARGONOMI', outboundIntegrationProvider: null, firstObservedDeliveredAt: new Date('2026-06-03T11:12:13.000Z') } },
    { name: 'wrong source', observation: { vendorAllocationId: 'alloc-sporjinal-1001', outboundMethod: 'VENDOR_INTEGRATION', outboundIntegrationProvider: 'SOPYO', firstObservedDeliveredAt: new Date('2026-06-03T11:12:13.000Z') } },
    { name: 'invalid time', observation: { vendorAllocationId: 'alloc-sporjinal-1001', outboundMethod: 'KARGONOMI', outboundIntegrationProvider: null, firstObservedDeliveredAt: new Date('invalid') } },
  ])('does not expose $name as verified delivery time', async ({ observation }) => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      outboundMethodSnapshot: 'KARGONOMI', outboundIntegrationProviderSnapshot: null,
      deliveredObservation: observation,
    }));
    expect((await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001'))?.firstObservedDeliveredAt).toBeNull();
  });

  it('does not read an observation from a different Vendor allocation', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(null);
    expect(await getVendorOrderById('other-vendor', 'alloc-sporjinal-1001')).toBeNull();
    expect(prismaMock.vendorAllocation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'alloc-sporjinal-1001', assignedVendorId: 'other-vendor' },
    }));
  });

  it('exposes a canonically converged refund status from the persisted order snapshot', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(buildAllocation({
      order: {
        ...buildAllocation().order,
        financialStatus: 'refunded',
      },
    }));

    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');

    expect(result?.orderSnapshot.financialStatus).toBe('refunded');
  });

  it('renders missing optional snapshot values as null in the API payload', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(
      buildAllocation({
        order: {
          ...buildAllocation().order,
          paymentGatewayName: null,
          taxesIncluded: null,
          orderTaxAmount: null,
          shippingAmount: null,
          discountAmount: null,
          orderNote: null,
          orderTags: [],
          billingCompany: null,
          billingAddress2: null,
        },
      }),
    );

    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');

    expect(result?.orderSnapshot.paymentGatewayName).toBeNull();
    expect(result?.orderSnapshot.taxesIncluded).toBeNull();
    expect(result?.orderSnapshot.orderTaxAmount).toBeNull();
    expect(result?.orderSnapshot.shippingAmount).toBeNull();
    expect(result?.orderSnapshot.discountAmount).toBeNull();
    expect(result?.orderSnapshot.billingAddress.company).toBeNull();
    expect(result?.lineItems[0].unitPriceVatIncluded).toBe('600.00');
  });

  it('returns order detail with missing stored image data without backfilling during the read', async () => {
    prismaMock.vendorAllocation.findFirst.mockResolvedValue(
      buildAllocation({
        lineItems: [
          {
            id: 'allocation-line-1',
            quantity: 2,
            lineAmount: '1200.00',
            shopifyOrderLineItem: {
              id: 'shopify-line-db-1',
              sourceLineItemId: 'gid://shopify/LineItem/1',
              sourceVariantId: 'gid://shopify/ProductVariant/1',
              sku: 'SKU-1001',
              title: 'Snapshot Shoe',
              imageUrl: null,
              shopifyProductId: 'gid://shopify/Product/1',
              unitPriceVatIncluded: '600.00',
              lineTotalVatIncluded: '1200.00',
              lineTaxAmount: '109.09',
              vatRate: '10.00',
            },
          },
        ],
      }),
    );

    const result = await getVendorOrderById('sporjinal', 'alloc-sporjinal-1001');

    expect(result?.lineItems[0]).toEqual(
      expect.objectContaining({
        title: 'Snapshot Shoe',
        imageUrl: null,
      }),
    );
    expect(prismaMock.shopifyOrderLineItem.updateMany).not.toHaveBeenCalled();
  });
});
