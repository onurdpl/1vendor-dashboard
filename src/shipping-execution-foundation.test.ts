import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  vendor: {
    findUnique: vi.fn(),
  },
  userVendorAccess: {
    findMany: vi.fn(),
  },
  vendorAllocation: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  vendorShippingConfig: {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
  },
  vendorShippingWarehouse: {
    upsert: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  shipmentExecution: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  shipmentShippingCost: {
    findFirst: vi.fn(),
    upsert: vi.fn(),
  },
  fulfillment: {
    upsert: vi.fn(),
  },
  sopyoShipmentIntent: {
    findUnique: vi.fn(),
  },
  customerCancellationRequestItem: {
    findFirst: vi.fn(),
  },
  returnRecord: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

const shopifyAdminMock = vi.hoisted(() => ({
  fetchFulfillmentOrders: vi.fn(),
  createFulfillmentTracking: vi.fn(),
  probeReturnLabelUpload: vi.fn(),
}));

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../backend/src/modules/shopify/shopify-admin.service.js', () => ({
  createShopifyAdminService: () => shopifyAdminMock,
}));

const {
  createShipmentExecution,
  buildVendorScopedShipmentExecutionId,
  getShippingProviderGateDiagnostics,
  getVendorShippingConfig,
  getShipmentExecutionById,
  getShippingProviderReadinessDiagnostics,
  inferShipmentDesi,
  previewShipmentExecution,
  refreshKargonomiShipmentProviderData,
  refreshShipmentExecutionStatus,
  retryDryRunShipmentExecution,
  retryFailedShipmentExecution,
  syncKargonomiWarehouseDetails,
  upsertVendorShippingConfig,
} = await import(
  '../backend/src/modules/shipping/shipping-execution.service.js'
);
const { ShippingProviderExecutionError, createShippingProviderAdapter } = await import('../backend/src/modules/shipping/shipping-provider.adapter.js');
const { registerShippingExecutionRoutes } = await import('../backend/src/modules/shipping/shipping-execution.routes.js');
const { clearKargonomiLocationLookupCache } = await import('../backend/src/modules/shipping/kargonomi-provider.adapter.js');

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
  SHIPPING_PROVIDER: 'hepsijet' as const,
};

function buildNavlungoProviderMetadata(overrides: Record<string, unknown> = {}) {
  return {
    navlungoSenderAddressId: '55574',
    navlungoReturnRecipientAddressId: '55574',
    navlungoSenderName: 'Sporjinal Warehouse',
    navlungoSenderPhone: '+90 532 123 45 67',
    navlungoSenderEmail: 'warehouse@example.test',
    navlungoSenderAddress: 'Sporjinal Depo Sokak No: 1',
    navlungoSenderCountry: 'tr',
    navlungoSenderCity: 'Istanbul',
    navlungoSenderDistrict: 'Kadikoy',
    navlungoSenderPostCode: '',
    navlungoBarcodeFormat: 'pdf-A6',
    navlungoCarrierId: '9',
    ...overrides,
  };
}

function buildKargonomiShippingConfig(overrides: Record<string, unknown> = {}) {
  return {
    vendorId: 'sporjinal',
    preferredProvider: 'KARGONOMI',
    shippingEnabled: true,
    defaultDesi: 3,
    cargoIntegrationId: null,
    defaultWarehouseId: '112668',
    shippingVatPercent: 18,
    warehouses: [
      {
        id: 'warehouse-sporjinal-112668',
        configId: 'shipping-config-sporjinal',
        vendorId: 'sporjinal',
        provider: 'KARGONOMI',
        warehouseId: '112668',
        name: 'Sporjinal Kargonomi warehouse',
        address: null,
        isDefault: true,
        metadata: null,
        createdAt: new Date('2026-05-15T10:00:00.000Z'),
        updatedAt: new Date('2026-05-15T10:00:00.000Z'),
      },
    ],
    providerMetadata: null,
    ...overrides,
  };
}

function buildNavlungoReturnRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'return-request-1',
    vendorAllocationId: 'alloc-1',
    sourceShopifyOrderId: 'order-1',
    sourceShopifyOrderNumber: '1054',
    sourceShopifyRefundId: null,
    sourceShopifyReturnId: '23165600081',
    sourceShopifyReturnGid: 'gid://shopify/Return/23165600081',
    sourceShopifyLineItemId: 'line-1',
    returnLifecycleStatus: 'approved',
    returnRequestSource: 'shopify_return_request',
    requestCreatedAt: new Date('2026-05-22T08:00:00.000Z'),
    requestUpdatedAt: null,
    status: 'approved',
    reason: 'Size issue',
    returnReasonNote: null,
    returnProvider: null,
    returnProviderShipmentId: null,
    returnLabel: null,
    returnReferenceId: null,
    navlungoReturnCreatedAt: null,
    returnProviderSnapshot: null,
    returnCarrierName: null,
    returnTrackingNumber: null,
    returnTrackingUrl: null,
    vendorReceivedAt: null,
    vendorReviewedAt: null,
    vendorDecision: null,
    vendorDecisionReason: null,
    createdAt: new Date('2026-05-22T08:00:00.000Z'),
    updatedAt: new Date('2026-05-22T08:00:00.000Z'),
    vendorAllocation: {
      id: 'alloc-1',
      assignedVendorId: 'sporjinal',
      originalVendorId: 'sporjinal',
      sourceShopifyOrderId: 'order-1',
      sourceShopifyOrderNumber: '1054',
      order: {
        customerName: 'Test Customer',
        customerEmail: 'customer@example.com',
        customerPhone: '+90 532 123 45 67',
        shippingAddress: 'Test Mah. No: 1',
        shippingCity: 'Istanbul',
        shippingDistrict: 'Kadikoy',
        shippingCountry: 'tr',
        shippingPostcode: '',
      },
      lineItems: [
        {
          id: 'alloc-line-1',
          quantity: 1,
          lineAmount: 0,
          shopifyOrderLineItem: {
            sourceLineItemId: 'line-1',
            sourceVariantId: null,
            sku: 'SKU-1',
            title: 'Return item',
          },
        },
      ],
      refundRecords: [],
    },
    ...overrides,
  };
}

function buildNavlungoForwardShipmentExecution(overrides: Record<string, unknown> = {}) {
  return {
    id: 'shipment-execution-1',
    provider: 'NAVLUNGO',
    shipmentStatus: 'CREATED',
    providerShipmentId: 'NAV-POST-1',
    trackingNumber: 'TRK-1',
    trackingUrl: 'https://tracking.example/TRK-1',
    labelUrl: 'barcode-string',
    warehouseId: '55574',
    requestSnapshot: {
      platform: 'shopify',
      posts: [
        {
          reference_id: 'SP-1054-ABC123',
          carrier_id: 9,
          post_type: 2,
          sender: { addressId: 55574 },
          recipient: { name: 'redacted' },
          post: { desi: 3, package_count: 1, price: '', note: '' },
          barcode_format: 'pdf-A6',
          custom_data_4: '55574',
        },
      ],
    },
    responseSnapshot: {
      senderMode: 'addressId',
      providerShipmentId: 'NAV-POST-1',
    },
    updatedAt: new Date('2026-05-22T09:00:00.000Z'),
    ...overrides,
  };
}

function buildNavlungoReturnRecordWithShipmentExecutions(
  shipmentExecutions: Array<Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
) {
  const base = buildNavlungoReturnRecord(overrides);
  return {
    ...base,
    vendorAllocation: {
      ...base.vendorAllocation,
      shipmentExecutions,
    },
  };
}

function buildAllocation(overrides: Record<string, unknown> = {}) {
  const base = {
    id: 'alloc-1',
    assignedVendorId: 'sporjinal',
    sourceShopifyOrderId: '7616544244049',
    sourceShopifyOrderNumber: '1027',
    allocationStatus: 'ACTIVE',
    cancellationReason: null,
    fulfillmentStatus: 'Pending',
    shippingStatus: 'Awaiting Shipment',
    fulfillment: null,
    order: {
      id: 'order-1',
      sourceShopifyOrderId: '7616544244049',
      customerName: 'Test Customer',
      customerEmail: 'customer@example.com',
    },
    lineItems: [
      {
        quantity: 1,
        lineAmount: 4999,
        shopifyOrderLineItem: {
          title: 'Nike Air Max Alpha Trainer 6',
          sku: 'FQ1833-200-41',
        },
      },
    ],
  };
  return {
    ...base,
    ...overrides,
    order: {
      ...base.order,
      ...((overrides.order as Record<string, unknown> | undefined) ?? {}),
    },
  };
}

function buildAllocationWithShopifyFulfillmentData(overrides: Record<string, unknown> = {}) {
  return buildAllocation({
    sourceShopifyOrderId: 'gid://shopify/Order/1055',
    order: {
      id: 'order-1',
      sourceShopifyOrderId: 'gid://shopify/Order/1055',
      customerName: 'Test Customer',
      customerEmail: 'customer@example.com',
      customerPhone: '+90 555 111 22 33',
      shippingCountry: 'tr',
      shippingCity: 'Istanbul',
      shippingDistrict: 'Kartal',
      shippingAddress: 'Test Mahallesi 1. Sokak No: 1',
      shippingAddress1: 'Test Mahallesi 1. Sokak No: 1',
      shippingStateId: '34',
      shippingCityId: '828',
    },
    lineItems: [
      {
        quantity: 1,
        lineAmount: 4999,
        shopifyOrderLineItem: {
          title: 'Nike Air Max Alpha Trainer 6',
          sku: 'FQ1833-200-41',
          sourceLineItemId: 'gid://shopify/LineItem/line-1055',
        },
      },
    ],
    ...overrides,
  });
}

function buildShipmentExecution(overrides: Record<string, unknown> = {}) {
  return {
    id: 'shipment-hepsijet-alloc-1',
    allocationId: 'alloc-1',
    vendorId: 'sporjinal',
    sourceShopifyOrderId: '7616544244049',
    sourceShopifyOrderNumber: '1027',
    sourceShopifyFulfillmentId: null,
    provider: 'HEPSIJET',
    providerShipmentId: null,
    trackingNumber: null,
    trackingUrl: null,
    labelUrl: null,
    shipmentStatus: 'PENDING',
    desi: 3,
    cargoIntegrationId: null,
    warehouseId: null,
    shippingCost: null,
    shippingVat: null,
    currency: 'TRY',
    requestSnapshot: {},
    responseSnapshot: null,
    createdAt: new Date('2026-05-15T10:00:00.000Z'),
    updatedAt: new Date('2026-05-15T10:00:00.000Z'),
    ...overrides,
  };
}

function buildAdapter(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'HEPSIJET' as const,
    createShipment: vi.fn(),
    getShipmentStatus: vi.fn(),
    getTrackingInfo: vi.fn(),
    cancelShipment: vi.fn(),
    ...overrides,
  };
}

function mockProviderResponse(body: string, options: { status?: number; contentType?: string } = {}) {
  const status = options.status ?? 200;
  const contentType = options.contentType ?? 'application/json';
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    text: async () => body,
  } as Response;
}

describe('shipping execution foundation', () => {
  let storedExecution: ReturnType<typeof buildShipmentExecution>;

  beforeEach(() => {
    clearKargonomiLocationLookupCache();
    prismaMock.vendor.findUnique.mockReset();
    prismaMock.userVendorAccess.findMany.mockReset();
    prismaMock.vendorAllocation.findUnique.mockReset();
    prismaMock.vendorAllocation.update.mockReset();
    prismaMock.vendorShippingConfig.findUnique.mockReset();
    prismaMock.vendorShippingConfig.findUniqueOrThrow.mockReset();
    prismaMock.vendorShippingConfig.update.mockReset();
    prismaMock.vendorShippingWarehouse.upsert.mockReset();
    prismaMock.vendorShippingWarehouse.update.mockReset();
    prismaMock.vendorShippingWarehouse.updateMany.mockReset();
    prismaMock.shipmentExecution.findUnique.mockReset();
    prismaMock.shipmentExecution.findFirst.mockReset();
    prismaMock.shipmentExecution.findMany.mockReset();
    prismaMock.shipmentExecution.create.mockReset();
    prismaMock.shipmentExecution.update.mockReset();
    prismaMock.shipmentShippingCost.findFirst.mockReset();
    prismaMock.shipmentShippingCost.upsert.mockReset();
    prismaMock.fulfillment.upsert.mockReset();
    prismaMock.sopyoShipmentIntent.findUnique.mockReset();
    prismaMock.sopyoShipmentIntent.findUnique.mockResolvedValue(null);
    prismaMock.customerCancellationRequestItem.findFirst.mockReset();
    prismaMock.customerCancellationRequestItem.findFirst.mockResolvedValue(null);
    prismaMock.returnRecord.findFirst.mockReset();
    prismaMock.returnRecord.findUnique.mockReset();
    prismaMock.returnRecord.update.mockReset();
    prismaMock.$transaction.mockReset();
    prismaMock.$queryRaw.mockReset();
    prismaMock.$queryRaw.mockResolvedValue([]);
    shopifyAdminMock.fetchFulfillmentOrders.mockReset();
    shopifyAdminMock.createFulfillmentTracking.mockReset();
    shopifyAdminMock.probeReturnLabelUpload.mockReset();

    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation());
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(null);
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(null);
    prismaMock.shipmentExecution.findFirst.mockResolvedValue(null);
    prismaMock.shipmentExecution.findMany.mockResolvedValue([]);
    storedExecution = buildShipmentExecution();
    prismaMock.shipmentExecution.create.mockImplementation(async ({ data }) => {
      storedExecution = buildShipmentExecution({
        ...data,
        allocationId: data.allocationId ?? data.allocation?.connect?.id,
        vendorId: data.vendorId ?? data.vendor?.connect?.id,
        createdAt: new Date('2026-05-15T10:00:00.000Z'),
        updatedAt: new Date('2026-05-15T10:00:00.000Z'),
      });
      return storedExecution;
    });
    prismaMock.shipmentExecution.update.mockImplementation(async ({ data }) => {
      storedExecution = buildShipmentExecution({
        ...storedExecution,
        ...data,
        updatedAt: new Date('2026-05-15T10:05:00.000Z'),
      });
      return storedExecution;
    });
    prismaMock.shipmentShippingCost.findFirst.mockResolvedValue(null);
    prismaMock.shipmentShippingCost.upsert.mockImplementation(async ({ create, update }) => ({
      ...create,
      ...update,
    }));
    prismaMock.returnRecord.findFirst.mockResolvedValue(null);
    prismaMock.$transaction.mockImplementation(async (callback) => callback(prismaMock));
    shopifyAdminMock.fetchFulfillmentOrders.mockResolvedValue({
      fulfillmentOrders: [
        {
          id: 'gid://shopify/FulfillmentOrder/fo-1055',
          status: 'OPEN',
          lineItems: [
            {
              id: 'gid://shopify/FulfillmentOrderLineItem/foli-1055',
              lineItemId: 'gid://shopify/LineItem/line-1055',
              quantity: 1,
            },
          ],
        },
      ],
    });
    shopifyAdminMock.createFulfillmentTracking.mockResolvedValue({
      fulfillmentId: 'gid://shopify/Fulfillment/fulfillment-1055',
      status: 'submitted',
      source: 'shopify_admin',
      fulfillmentCreated: true,
      skippedReason: null,
      fulfillmentOrderIdPresent: true,
      fulfillmentIdPresent: true,
    });
  });

  it('reserves collision-resistant IDs for future Vendor-scoped creation without changing legacy IDs', () => {
    const ids = new Set(Array.from({ length: 20 }, () => buildVendorScopedShipmentExecutionId()));
    expect(ids.size).toBe(20);
    expect([...ids].every((id) => /^shipment-[0-9a-f-]{36}$/.test(id))).toBe(true);
  });

  describe('U6 frozen outbound restriction', () => {
    const frozen = { outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' };
    beforeEach(() => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation(frozen));
    });
    it('rejects preview before destination lookup for a frozen integration allocation', async () => {
      await expect(previewShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env })).rejects.toThrow('Vendor Integration');
    });
    it('rejects direct new create and override without a claim or adapter call', async () => {
      const adapter = buildAdapter();
      await expect(createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env, adapter })).rejects.toThrow('Vendor Integration');
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
    it.each([
      { outboundMethodSnapshot: 'KARGONOMI', outboundIntegrationProviderSnapshot: null },
      { outboundMethodSnapshot: null, outboundIntegrationProviderSnapshot: null },
      { outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: null },
    ])('preserves new create for unresolved/Kargonomi snapshot $outboundMethodSnapshot/$outboundIntegrationProviderSnapshot', async (snapshot) => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData(snapshot));
      const adapter = buildAdapter({ createShipment: vi.fn().mockResolvedValue({ providerShipmentId: 'kg-new', trackingNumber: null,
        trackingUrl: null, labelUrl: null, shipmentStatus: 'created', shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: {} }) });
      await createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' }, { env, vendorId: 'sporjinal', adapter });
      expect(adapter.createShipment).toHaveBeenCalledTimes(1);
    });
    it('reuses an existing Kargonomi execution despite frozen integration selection', async () => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData(frozen));
      const existing = buildShipmentExecution({ provider: 'KARGONOMI', providerShipmentId: 'kg-existing', labelUrl: 'https://example.test/label', shipmentStatus: 'CREATED' });
      prismaMock.shipmentExecution.findFirst.mockResolvedValueOnce(existing).mockResolvedValueOnce(existing);
      prismaMock.shipmentExecution.findUnique.mockResolvedValue(existing);
      const adapter = buildAdapter();
      const result = await createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' }, { env, vendorId: 'sporjinal', adapter });
      expect(result.providerShipmentId).toBe('kg-existing');
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
    it('does not treat a previous Vendor execution as current frozen-allocation reuse', async () => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData(frozen));
      prismaMock.shipmentExecution.findFirst.mockResolvedValueOnce(null);
      await expect(previewShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' }, {
        vendorId: 'sporjinal', env,
      })).rejects.toThrow('Vendor Integration');
      expect(prismaMock.shipmentExecution.findFirst).toHaveBeenCalledWith({
        where: { allocationId: 'alloc-1', vendorId: 'sporjinal', provider: 'KARGONOMI' },
      });
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    });
    it.each(['admin', 'vendor'])('rejects direct create route override for %s', async (role) => {
      const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
      const app = { get: vi.fn(), put: vi.fn(), post: vi.fn((path: string, ...args: unknown[]) => handlers.set(path, args.at(-1) as never)) };
      registerShippingExecutionRoutes(app as never, env);
      const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() };
      await handlers.get('/shipments/create')!({ authUser: { role }, vendorContext: { vendorId: 'sporjinal' },
        body: { allocationId: 'alloc-1', provider: 'kargonomi' }, headers: {}, protocol: 'http', hostname: 'localhost' }, reply);
      expect(reply.code).toHaveBeenCalledWith(400);
      expect(reply.send).toHaveBeenCalledWith({ message: expect.stringContaining('Vendor Integration') });
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    });
    it('preserves ordinary failed retry on an existing frozen integration execution', async () => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData(frozen));
      const existing = buildShipmentExecution({ provider: 'KARGONOMI', shipmentStatus: 'FAILED' });
      prismaMock.shipmentExecution.findUnique.mockResolvedValue(existing);
      const adapter = buildAdapter({ createShipment: vi.fn().mockResolvedValue({ providerShipmentId: 'kg-retry', trackingNumber: null,
        trackingUrl: null, labelUrl: null, shipmentStatus: 'created', shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: {} }) });
      await retryFailedShipmentExecution(existing.id, { vendorId: 'sporjinal', env: { ...env, SHIPPING_PROVIDER: 'kargonomi',
        KARGONOMI_BASE_URL: 'https://example.test', KARGONOMI_API_TOKEN: 'synthetic' }, adapter });
      expect(adapter.createShipment).toHaveBeenCalledTimes(1);
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    });
    it('revalidates frozen evidence at the locked new create claim', async () => {
      let reads = 0;
      prismaMock.vendorAllocation.findUnique.mockImplementation(async () => buildAllocationWithShopifyFulfillmentData(++reads < 4 ? {} : frozen));
      const adapter = buildAdapter();
      await expect(createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env, adapter })).rejects.toThrow('Vendor Integration');
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
  });

  describe('I07 approved frozen Kargonomi tracking rule', () => {
    beforeEach(() => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    });

    it.each([null, 'https://example.test/track'])('blocks a tracking pair before preview or new claim, URL %s', async (trackingUrl) => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData({
        outboundMethodSnapshot: 'KARGONOMI', carrier: 'Kargonomi', trackingNumber: 'TRK-1',
        fulfillment: trackingUrl ? { trackingUrl } : null,
      }));
      const adapter = buildAdapter();
      await expect(previewShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env })).rejects.toThrow('carrier and tracking number');
      await expect(createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env, adapter })).rejects.toThrow('carrier and tracking number');
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });

    it('allows carrier-only evidence to reach the existing provider workflow', async () => {
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData({
        outboundMethodSnapshot: 'KARGONOMI', carrier: 'Kargonomi', trackingNumber: null,
      }));
      const adapter = buildAdapter({ createShipment: vi.fn().mockResolvedValue({ providerShipmentId: 'kg-carrier-only',
        trackingNumber: null, trackingUrl: null, labelUrl: null, shipmentStatus: 'created',
        shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: {} }) });
      await createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env, adapter });
      expect(adapter.createShipment).toHaveBeenCalledTimes(1);
    });

    it('re-reads a tracking pair under the creation claim after preview', async () => {
      let allocationReads = 0;
      prismaMock.vendorAllocation.findUnique.mockImplementation(async () => buildAllocationWithShopifyFulfillmentData({
        outboundMethodSnapshot: 'KARGONOMI',
        ...(++allocationReads >= 5 ? { carrier: 'Kargonomi', trackingNumber: 'TRK-2' } : {}),
      }));
      const adapter = buildAdapter();
      await expect(createShipmentExecution({ allocationId: 'alloc-1', provider: 'kargonomi' },
        { vendorId: 'sporjinal', env, adapter })).rejects.toThrow('carrier and tracking number');
      expect(prismaMock.$queryRaw).toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
  });

  // The original generic safety/cost fixtures used the now-retired Hepsijet execution path.
  // Keep their assertions while exercising the active provider with valid synthetic destination data.
  function prepareActiveKargonomiFixture() {
    const configImpl = prismaMock.vendorShippingConfig.findUnique.getMockImplementation();
    prismaMock.vendorShippingConfig.findUnique.mockImplementation(async (...args) => {
      const existing = await configImpl?.(...args);
      return { ...existing, preferredProvider: 'KARGONOMI', vendorId: 'sporjinal', shippingEnabled: true,
        defaultDesi: existing?.defaultDesi ?? 3, shippingVatPercent: 18, defaultWarehouseId: '112668', providerMetadata: {}, warehouses: [] };
    });
    const allocationImpl = prismaMock.vendorAllocation.findUnique.getMockImplementation();
    prismaMock.vendorAllocation.findUnique.mockImplementation(async (...args) => {
      const allocation = await allocationImpl?.(...args);
      return allocation ? { ...allocation, order: {
        customerPhone: '+905551112233', shippingAddress: 'Synthetic address', shippingCity: 'Istanbul',
        shippingCountry: 'TR', shippingDistrict: 'Kartal', shippingStateId: '34', shippingCityId: '828',
        ...allocation.order,
      } } : allocation;
    });
  }

  describe('I04 retired backend operations', () => {
    const retired = ['try_oto', 'navlungo', 'hepsijet'] as const;
    function config(provider = 'NAVLUNGO') {
      return { id: 'config-i04', vendorId: 'sporjinal', preferredProvider: provider,
        shippingEnabled: true, defaultDesi: 3, shippingVatPercent: 18,
        cargoIntegrationId: '2547', defaultWarehouseId: '112668', providerMetadata: { historical: 'preserved' },
        outboundMethod: null, selectedIntegrationProvider: null, shopifyLocationGid: null,
        warehouses: [{ id: 'warehouse-i04', configId: 'config-i04', vendorId: 'sporjinal', provider,
          warehouseId: '112668', name: 'Stored warehouse', address: 'Synthetic stored address', isDefault: true,
          createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') }] };
    }
    beforeEach(() => {
      prismaMock.vendorShippingConfig.findUniqueOrThrow.mockResolvedValue(config());
      prismaMock.vendorShippingConfig.update.mockResolvedValue(config());
    });
    it.each([0, -1, 'invalid'])('preserves the shared 1kg/desi fallback for default %s on active Kargonomi', async defaultDesi => {
      const allocation = buildAllocationWithShopifyFulfillmentData({ lineItems: [{ quantity: 7, lineAmount: 700,
        shopifyOrderLineItem: { title: 'Gift card', sku: 'GIFT' } }] });
      prismaMock.vendorAllocation.findUnique.mockResolvedValue(allocation);
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({ ...config('KARGONOMI'), defaultDesi });
      const adapter = buildAdapter({ provider: 'KARGONOMI', createShipment: vi.fn().mockResolvedValue({
        providerShipmentId: null, trackingNumber: null, trackingUrl: null, labelUrl: null, shipmentStatus: 'pending',
        shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: { ok: true, dryRun: true },
      }) });
      const preview = await previewShipmentExecution({ allocationId: 'alloc-1' }, { env, vendorId: 'sporjinal' });
      expect(preview.desi).toBe('1.00');
      expect(preview.payload.packages).toEqual([expect.objectContaining({ desi: 1 })]);
      const result = await createShipmentExecution({ allocationId: 'alloc-1' }, { env, vendorId: 'sporjinal', adapter });
      expect(result.desi).toBe('1.00');
      expect(adapter.createShipment.mock.calls[0][0].requestSnapshot.packages).toEqual(preview.payload.packages);
    });
    it.each(['vendor', 'support', 'finance'])('keeps shipping configuration writes forbidden to %s', async role => {
      const app = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
      registerShippingExecutionRoutes(app as never, env);
      const route = app.put.mock.calls.find(([path]) => path === '/admin/vendors/:vendorId/shipping-config');
      const reply = { code: vi.fn(), send: vi.fn() }; reply.code.mockReturnValue(reply);
      await route![2]({ authUser: { role }, params: { vendorId: 'another-vendor' }, body: { defaultDesi: 4 } }, reply);
      expect(reply.code).toHaveBeenCalledWith(403);
      expect(prismaMock.vendorShippingConfig.update).not.toHaveBeenCalled();
    });
    it('preserves the missing-config unconfigured read representation without authorizing execution', async () => {
      expect(await getVendorShippingConfig('sporjinal')).toMatchObject({ preferredProvider: null, source: 'default', providerSelectionContract: 'explicit-v1' });
      await expect(previewShipmentExecution({ allocationId: 'alloc-1' }, { env, vendorId: 'sporjinal' }))
        .rejects.toThrow('Shipping provider is not configured.');
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    });
    it.each(['preview', 'create'] as const)('rejects missing preference before %s destination/provider/claim work', async operation => {
      const adapter = buildAdapter({ provider: 'KARGONOMI' });
      const invoke = operation === 'preview' ? previewShipmentExecution : createShipmentExecution;
      await expect(invoke({ allocationId: 'alloc-1' }, { env, vendorId: 'sporjinal', adapter }))
        .rejects.toThrow('Shipping provider is not configured.');
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
    it('keeps configured-null provider readiness unselected', async () => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({ ...config('KARGONOMI'), preferredProvider: null });
      expect(await getShippingProviderReadinessDiagnostics(env, 'kargonomi', 'sporjinal'))
        .toMatchObject({ providerSelected: false, executionReady: false });
    });
    it.each(retired)('rejects direct %s preview before any provider/claim work', async provider => {
      await expect(previewShipmentExecution({ allocationId: 'alloc-1', provider }, { vendorId: 'sporjinal', env }))
        .rejects.toThrow(/passive|retired/i);
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    });
    it.each(retired)('rejects %s failed and dry-run retries without adapter execution', async provider => {
      const adapter = buildAdapter();
      prismaMock.shipmentExecution.findUnique.mockResolvedValue(buildShipmentExecution({
        provider: provider.toUpperCase(), shipmentStatus: 'FAILED',
      }));
      await expect(retryFailedShipmentExecution('shipment-retired', { env, vendorId: 'sporjinal', adapter }))
        .rejects.toThrow(/passive|retired/i);
      prismaMock.shipmentExecution.findUnique.mockResolvedValue(buildShipmentExecution({
        provider: provider.toUpperCase(), shipmentStatus: 'PENDING', responseSnapshot: { dryRun: true },
      }));
      await expect(retryDryRunShipmentExecution('shipment-retired', { env, actorRole: 'admin', adapter }))
        .rejects.toThrow(/passive|retired/i);
      expect(adapter.createShipment).not.toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    });
    it.each(retired)('keeps %s historical identity tracking label and cost readable', async provider => {
      const execution = buildShipmentExecution({ provider: provider.toUpperCase(), providerShipmentId: 'stored-id',
        trackingNumber: 'stored-track', trackingUrl: 'https://example.invalid/stored-track',
        labelUrl: 'https://example.invalid/stored-label', shippingCost: 15, shippingVat: 3 });
      prismaMock.shipmentExecution.findUnique.mockResolvedValue(execution);
      prismaMock.shipmentShippingCost.findFirst.mockResolvedValue({ id: 'stored-cost' });
      expect(await getShipmentExecutionById(execution.id, 'sporjinal')).toMatchObject({ provider,
        trackingNumber: 'stored-track', labelUrl: execution.labelUrl, shippingCost: '15.00', shippingVat: '3.00', shippingCostLinked: true });
      await expect(getShipmentExecutionById(execution.id, 'other-vendor')).resolves.toBeNull();
      expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    });
    it('does not authorize preservation from a stale pre-lock warehouse read', async () => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValueOnce(config()).mockResolvedValueOnce(null);
      await expect(upsertVendorShippingConfig('sporjinal', {
        warehouses: [{ warehouseId: '112668', provider: 'navlungo' }],
      })).rejects.toThrow(/passive|retired/i);
      expect(prismaMock.vendorShippingConfig.update).not.toHaveBeenCalled();
    });
    it('does not authorize a different Vendor warehouse as historical preservation', async () => {
      const other = config(); other.warehouses[0].vendorId = 'other-vendor';
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(other);
      await expect(upsertVendorShippingConfig('sporjinal', { warehouses: [{ warehouseId: '112668', provider: 'navlungo' }] }))
        .rejects.toThrow(/passive|retired/i);
      expect(prismaMock.vendorShippingWarehouse.upsert).not.toHaveBeenCalled();
    });
    it('rejects changing the same warehouse ID from Kargonomi to a retired provider', async () => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config('KARGONOMI'));
      await expect(upsertVendorShippingConfig('sporjinal', { warehouses: [{ warehouseId: '112668', provider: 'navlungo' }] }))
        .rejects.toThrow(/passive|retired/i);
    });
    it.each(retired)('preserves an omitted-provider historical %s default warehouse', async provider => {
      const existing = config(provider.toUpperCase());
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(existing);
      await upsertVendorShippingConfig('sporjinal', { defaultWarehouseId: '112668', warehouses: [{ warehouseId: '112668' }] });
      expect(prismaMock.vendorShippingWarehouse.upsert.mock.calls[0][0].where.vendorId_provider_warehouseId.provider)
        .toBe(provider.toUpperCase());
    });
    it('inherits an existing Kargonomi provider for a new omitted-provider warehouse', async () => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config('KARGONOMI'));
      await upsertVendorShippingConfig('sporjinal', { warehouses: [{ warehouseId: '999999' }] });
      expect(prismaMock.vendorShippingWarehouse.upsert.mock.calls[0][0].create).toMatchObject({ provider: 'KARGONOMI', warehouseId: '999999' });
    });
    it.each(retired)('rejects a new explicit %s configuration selection without writes', async provider => {
      await expect(upsertVendorShippingConfig('sporjinal', { preferredProvider: provider })).rejects.toThrow(/passive|retired/i);
      expect(prismaMock.vendorShippingConfig.update).not.toHaveBeenCalled();
    });
    it.each(retired)('rejects a new %s warehouse assignment without writes', async provider => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config('KARGONOMI'));
      await expect(upsertVendorShippingConfig('sporjinal', { warehouses: [{ warehouseId: '999999', provider }] })).rejects.toThrow(/passive|retired/i);
      expect(prismaMock.vendorShippingWarehouse.upsert).not.toHaveBeenCalled();
      expect(prismaMock.vendorShippingConfig.update).not.toHaveBeenCalled();
    });
    it.each(retired)('preserves the verified I03 %s config and warehouse on an unrelated save', async provider => {
      const existing = config(provider.toUpperCase());
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(existing);
      prismaMock.vendorShippingConfig.findUniqueOrThrow.mockResolvedValue(existing);
      prismaMock.vendorShippingConfig.update.mockResolvedValue(existing);
      const result = await upsertVendorShippingConfig('sporjinal', {
        defaultDesi: 4, cargoIntegrationId: existing.cargoIntegrationId,
        defaultWarehouseId: existing.defaultWarehouseId, providerMetadata: existing.providerMetadata,
        warehouses: [{ warehouseId: '112668', provider, name: existing.warehouses[0].name,
          address: existing.warehouses[0].address, isDefault: true }],
      });
      expect(result.preferredProvider).toBe(provider);
      expect(prismaMock.vendorShippingConfig.update.mock.calls[0][0].data).toMatchObject({
        preferredProvider: undefined, defaultDesi: 4, providerMetadata: existing.providerMetadata });
      expect(prismaMock.vendorShippingWarehouse.upsert.mock.calls[0][0].where.vendorId_provider_warehouseId)
        .toEqual({ vendorId: 'sporjinal', provider: provider.toUpperCase(), warehouseId: '112668' });
    });
    it('rejects inherited retired provider for a new warehouse', async () => {
      prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config());
      await expect(upsertVendorShippingConfig('sporjinal', { warehouses: [{ warehouseId: '999999' }] })).rejects.toThrow(/passive|retired/i);
      expect(prismaMock.vendorShippingWarehouse.upsert).not.toHaveBeenCalled();
    });
    it('rejects the factory fallback instead of constructing an implicit retired adapter', () => {
      expect(() => createShippingProviderAdapter(env)).toThrow();
    });
    it.each([false, true])('rejects Hepsijet adapter construction with execution enabled=%s', enabled => {
      expect(() => createShippingProviderAdapter({ ...env, SHIPPING_EXECUTION_ENABLED: enabled }, 'hepsijet')).toThrow(/Hepsijet.*retired/i);
    });
    it.each([false, true])('blocks Hepsijet new create before a claim or simulated/provider execution (enabled=%s)', async enabled => {
      const adapter = buildAdapter({ createShipment: vi.fn().mockResolvedValue({ providerShipmentId: null, trackingNumber: null, trackingUrl: null, labelUrl: null, shipmentStatus: 'pending', shippingCost: null, shippingVat: null, currency: 'TRY', responseSnapshot: { ok: true, dryRun: true } }) });
      await expect(createShipmentExecution({ allocationId: 'alloc-1', provider: 'hepsijet' }, {
        env: { ...env, SHIPPING_EXECUTION_ENABLED: enabled }, vendorId: 'sporjinal', adapter,
      })).rejects.toThrow(/Hepsijet.*passive|Hepsijet.*retired/i);
      expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
      expect(adapter.createShipment).not.toHaveBeenCalled();
    });
  });

  it('blocks shipment preview and create from canonical cancellation metadata alone', async () => {
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      allocationStatus: 'ACTIVE',
      cancellationReason: null,
      fulfillmentStatus: 'Pending',
      shippingStatus: 'Awaiting Shipment',
      order: {
        id: 'order-cancelled',
        cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
      },
    }));

    await expect(previewShipmentExecution(
      { allocationId: 'alloc-1', provider: 'hepsijet' },
      { vendorId: 'sporjinal', env: { ...env, SHIPPING_EXECUTION_ENABLED: true } },
    )).rejects.toThrow('Full Shopify order cancellation blocks this operation.');
    await expect(createShipmentExecution(
      { allocationId: 'alloc-1', provider: 'hepsijet' },
      { vendorId: 'sporjinal', env: { ...env, SHIPPING_EXECUTION_ENABLED: true } },
    )).rejects.toThrow('Full Shopify order cancellation blocks this operation.');
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
  });

  it('blocks terminal allocation preview before Kargonomi destination lookup and maps the route error to 409', async () => {
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      fullRefundTerminalFact: { id: 'terminal-fact-1' },
    }));
    const kargonomiDestinationClient = {
      listStates: vi.fn(),
      listCities: vi.fn(),
    };

    await expect(previewShipmentExecution(
      { allocationId: 'alloc-1', provider: 'kargonomi' },
      {
        vendorId: 'sporjinal',
        env: { ...env, SHIPPING_PROVIDER: 'kargonomi' },
        kargonomiDestinationClient,
      },
    )).rejects.toMatchObject({ code: 'ALLOCATION_REFUND_TERMINAL' });

    const posts = new Map<string, (request: unknown, reply: unknown) => unknown>();
    const app = {
      get: vi.fn(),
      put: vi.fn(),
      post: vi.fn((path: string, ...args: unknown[]) => posts.set(path, args.at(-1) as never)),
    };
    const reply = {
      code: vi.fn((status: number) => ({
        send: vi.fn((body: unknown) => ({ status, body })),
      })),
    };
    registerShippingExecutionRoutes(app as never, env);
    const routeResult = await posts.get('/shipments/preview')?.(
      {
        body: { allocationId: 'alloc-1', provider: 'kargonomi' },
        vendorContext: { vendorId: 'sporjinal' },
        headers: {},
        protocol: 'https',
        hostname: 'example.test',
      },
      reply,
    );

    expect(routeResult).toEqual({
      status: 409,
      body: {
        code: 'ALLOCATION_REFUND_TERMINAL',
        message: 'Allocation is operationally closed by a verified full refund.',
      },
    });
    expect(kargonomiDestinationClient.listStates).not.toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).not.toHaveBeenCalled();
  });

  it('blocks terminal allocation Kargonomi create before destination lookup, provider call, or durable claim', async () => {
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      fullRefundTerminalFact: { id: 'terminal-fact-1' },
    }));
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    const kargonomiDestinationClient = {
      listStates: vi.fn(),
      listCities: vi.fn(),
    };

    await expect(createShipmentExecution(
      { allocationId: 'alloc-1', provider: 'kargonomi' },
      {
        env: { ...env, SHIPPING_PROVIDER: 'kargonomi' },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    )).rejects.toMatchObject({ code: 'ALLOCATION_REFUND_TERMINAL' });

    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(kargonomiDestinationClient.listStates).not.toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('re-reads terminal state under the shared order lock before creating the shipment claim', async () => {
    let allocationReadCount = 0;
    prismaMock.vendorAllocation.findUnique.mockImplementation(async () => {
      allocationReadCount += 1;
      return buildAllocation({
        fullRefundTerminalFact: allocationReadCount >= 6 ? { id: 'terminal-fact-race-winner' } : null,
      });
    });
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    prepareActiveKargonomiFixture();
    await expect(createShipmentExecution(
      { allocationId: 'alloc-1' },
      { env, vendorId: 'sporjinal', adapter },
    )).rejects.toMatchObject({ code: 'ALLOCATION_REFUND_TERMINAL' });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('persists provider result and shipment history when a valid durable claim predates terminal closure', async () => {
    let terminalFactPresent = false;
    prismaMock.vendorAllocation.findUnique.mockImplementation(async () => buildAllocation({
      fullRefundTerminalFact: terminalFactPresent ? { id: 'terminal-fact-after-claim' } : null,
    }));
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockImplementation(async () => {
      terminalFactPresent = true;
      return {
        providerShipmentId: 'hpj-before-terminal',
        trackingNumber: 'TRK-BEFORE-TERMINAL',
        trackingUrl: 'https://tracking.example/TRK-BEFORE-TERMINAL',
        labelUrl: 'https://labels.example/TRK-BEFORE-TERMINAL.pdf',
        shipmentStatus: 'created',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        responseSnapshot: { ok: true },
      };
    });

    prepareActiveKargonomiFixture();
    const result = await createShipmentExecution(
      { allocationId: 'alloc-1' },
      { env, vendorId: 'sporjinal', adapter },
    );

    expect(prismaMock.shipmentExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          shipmentStatus: 'PENDING',
          vendor: { connect: { id: 'sporjinal' } },
        }),
      }),
    );
    expect(adapter.createShipment).toHaveBeenCalledTimes(1);
    expect(adapter.createShipment).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'sporjinal' }));
    expect(prismaMock.shipmentExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerShipmentId: 'hpj-before-terminal',
          trackingNumber: 'TRK-BEFORE-TERMINAL',
        }),
      }),
    );
    expect(result).toMatchObject({
      providerShipmentId: 'hpj-before-terminal',
      trackingNumber: 'TRK-BEFORE-TERMINAL',
      shipmentStatus: 'created',
    });
  });

  it('blocks terminal allocation shipment retry before provider call or retry claim', async () => {
    const failedExecution = buildShipmentExecution({ shipmentStatus: 'FAILED' });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(failedExecution);
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      fullRefundTerminalFact: { id: 'terminal-fact-1' },
    }));
    const adapter = buildAdapter();

    await expect(retryFailedShipmentExecution(failedExecution.id, {
      env,
      vendorId: 'sporjinal',
      adapter,
    })).rejects.toMatchObject({ code: 'ALLOCATION_REFUND_TERMINAL' });

    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks terminal allocation dry-run retry before provider call or retry claim', async () => {
    const dryRunExecution = buildShipmentExecution({
      shipmentStatus: 'PENDING',
      responseSnapshot: { dryRun: true, disabledGates: ['SHIPPING_EXECUTION_ENABLED'] },
    });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(dryRunExecution);
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      fullRefundTerminalFact: { id: 'terminal-fact-1' },
    }));
    const adapter = buildAdapter();

    await expect(retryDryRunShipmentExecution(dryRunExecution.id, {
      env,
      actorRole: 'admin',
      adapter,
    })).rejects.toMatchObject({ code: 'ALLOCATION_REFUND_TERMINAL' });

    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks shipment retry from canonical cancellation metadata alone', async () => {
    const failedExecution = buildShipmentExecution({ shipmentStatus: 'FAILED' });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(failedExecution);
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({
      cancellationReason: null,
      order: {
        id: 'order-cancelled-retry',
        cancelledAt: new Date('2026-07-11T20:23:00.000Z'),
      },
    }));

    await expect(retryFailedShipmentExecution(failedExecution.id, {
      env: { ...env, SHIPPING_EXECUTION_ENABLED: true },
      vendorId: 'sporjinal',
    })).rejects.toThrow('Full Shopify order cancellation blocks this operation.');
    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
  });

  it('blocks provider creation when a pending customer cancellation wins the canonical order lock', async () => {
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    prismaMock.customerCancellationRequestItem.findFirst.mockResolvedValue({ id: 'pending-cancellation-item' });

    prepareActiveKargonomiFixture();
    await expect(createShipmentExecution(
      { allocationId: 'alloc-1' },
      { env, vendorId: 'sporjinal', adapter },
    )).rejects.toMatchObject({
      code: 'CUSTOMER_CANCELLATION_PENDING',
      statusCode: 409,
    });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks a failed provider retry before provider call when customer cancellation is pending', async () => {
    const failedExecution = buildShipmentExecution({ shipmentStatus: 'FAILED' });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(failedExecution);
    prismaMock.customerCancellationRequestItem.findFirst.mockResolvedValue({ id: 'pending-cancellation-item' });
    const adapter = buildAdapter();

    await expect(retryFailedShipmentExecution(failedExecution.id, {
      env,
      vendorId: 'sporjinal',
      adapter,
    })).rejects.toMatchObject({
      code: 'CUSTOMER_CANCELLATION_PENDING',
      statusCode: 409,
    });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks a dry-run retry before provider readiness or provider call when customer cancellation is pending', async () => {
    const dryRunExecution = buildShipmentExecution({
      shipmentStatus: 'PENDING',
      responseSnapshot: { dryRun: true, disabledGates: ['SHIPPING_EXECUTION_ENABLED'] },
    });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(dryRunExecution);
    prismaMock.customerCancellationRequestItem.findFirst.mockResolvedValue({ id: 'pending-cancellation-item' });
    const adapter = buildAdapter();

    await expect(retryDryRunShipmentExecution(dryRunExecution.id, {
      env,
      actorRole: 'admin',
      adapter,
    })).rejects.toMatchObject({
      code: 'CUSTOMER_CANCELLATION_PENDING',
      statusCode: 409,
    });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('creates a shipment execution and links confirmed provider cost to finance shipping cost input', async () => {
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'hpj-1027',
      trackingNumber: 'TRK1027',
      trackingUrl: 'https://tracking.example/TRK1027',
      labelUrl: 'https://labels.example/TRK1027.pdf',
      shipmentStatus: 'created',
      shippingCost: 120,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true, bodyKeys: ['shipmentId', 'trackingNumber'] },
    });

    prepareActiveKargonomiFixture();
    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
      },
      {
        env,
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(result).toMatchObject({
      allocationId: 'alloc-1',
      vendorId: 'sporjinal',
      provider: 'kargonomi',
      providerShipmentId: 'hpj-1027',
      trackingNumber: 'TRK1027',
      shipmentStatus: 'created',
      desi: '3.00',
      shippingCost: '120.00',
      shippingVat: '21.60',
      shippingCostLinked: true,
    });
    expect(prismaMock.vendorAllocation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          carrier: 'kargonomi',
          shippingStatus: 'label_created',
          trackingNumber: 'TRK1027',
        }),
      }),
    );
    expect(prismaMock.shipmentShippingCost.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          vendorId: 'sporjinal',
          allocationId: 'alloc-1',
          providerName: 'kargonomi',
          providerReference: 'hpj-1027',
          shippingCost: 120,
          shippingVatAmount: 21.6,
          status: 'CONFIRMED',
          sourceType: 'EXTERNAL_PROVIDER',
        }),
      }),
    );
  });

  it('preserves and syncs existing Kargonomi provider evidence even when a cancellation hold appears later', async () => {
    const existing = buildShipmentExecution({
      id: 'shipment-kargonomi-alloc-1',
      provider: 'KARGONOMI',
      providerShipmentId: '2653543',
      shipmentStatus: 'CREATED',
      responseSnapshot: {
        provider: 'kargonomi',
        shipmentId: '2653543',
        createShipmentCalled: true,
        confirmShippingPriceCalled: true,
      },
      allocation: buildAllocationWithShopifyFulfillmentData({
        fulfillment: {
          shopifyFulfillmentId: null,
          shipmentCreatedAt: new Date('2026-05-15T10:00:00.000Z'),
        },
      }),
    });
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
      refreshProviderData: vi.fn().mockResolvedValue({
        providerShipmentId: '2653543',
        trackingNumber: 'KSUR2653543SKDXP',
        trackingUrl: null,
        labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
        shipmentStatus: 'created',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        responseSnapshot: {
          provider: 'kargonomi',
          flow: 'provider_data_refresh',
          providerShipmentId: '2653543',
          trackingNumberPresent: true,
          shippingProviderName: 'Sürat Kargo',
          barcode: 'data:application/pdf;base64,JVBERi0xLjQ=',
          labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
          barcodeFetchCalled: true,
          barcodeFetch: {
            ok: true,
            httpStatus: 200,
            topLevelKeys: ['data', 'format'],
            detectedFormat: 'pdf_like_value',
            pdfLikeValuePresent: true,
            labelUrlPresent: true,
          },
        },
      }),
    });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(existing);
    prismaMock.shipmentExecution.findFirst.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
    });
    prismaMock.customerCancellationRequestItem.findFirst.mockResolvedValue({ id: 'pending-cancellation-item' });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    storedExecution = existing as typeof storedExecution;

    const result = await refreshKargonomiShipmentProviderData(existing.id, {
      env: {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'test-token',
      },
      vendorId: 'sporjinal',
      adapter,
    });

    expect(adapter.refreshProviderData).toHaveBeenCalledWith('2653543');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'shipment-kargonomi-alloc-1',
      provider: 'kargonomi',
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      barcode: 'data:application/pdf;base64,JVBERi0xLjQ=',
    });
    expect(shopifyAdminMock.createFulfillmentTracking).toHaveBeenCalledWith(
      expect.objectContaining({
        allocationId: 'alloc-1',
        trackingNumber: 'KSUR2653543SKDXP',
        carrier: 'Sürat Kargo',
        trackingUrl: null,
        notifyCustomer: false,
      }),
    );
    expect(result.providerResponseSummary).toMatchObject({
      autoSyncAttempted: true,
      autoSyncSucceeded: true,
      shopifyFulfillmentSyncAttempted: true,
      shopifyFulfillmentSynced: true,
    });
    expect(prismaMock.shipmentExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'shipment-kargonomi-alloc-1' },
        data: expect.objectContaining({
          providerShipmentId: '2653543',
          trackingNumber: 'KSUR2653543SKDXP',
          labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
          responseSnapshot: expect.objectContaining({
            providerDataRefreshSucceeded: true,
            providerDataRefreshEndpointUsed: '/shipments/:id/refresh-provider-data',
            createShipmentCalled: false,
            confirmShippingPriceCalled: false,
            persistedBarcodePresent: true,
          }),
        }),
      }),
    );
    expect(prismaMock.vendorAllocation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'alloc-1' },
        data: expect.objectContaining({
          trackingNumber: 'KSUR2653543SKDXP',
          carrier: 'Sürat Kargo',
        }),
      }),
    );
    expect(prismaMock.fulfillment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorAllocationId: 'alloc-1' },
        update: expect.objectContaining({
          trackingNumber: 'KSUR2653543SKDXP',
          carrier: 'Sürat Kargo',
          syncStatus: 'carrier_refreshed',
        }),
      }),
    );
  });

  it('marks refreshed Kargonomi shipments cancelled while preserving tracking and label history', async () => {
    const existing = buildShipmentExecution({
      id: 'shipment-kargonomi-alloc-1',
      provider: 'KARGONOMI',
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: 'https://tracking.test/KSUR2653543SKDXP',
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'CREATED',
      responseSnapshot: {
        provider: 'kargonomi',
        shipmentId: '2653543',
      },
      allocation: buildAllocationWithShopifyFulfillmentData({
        fulfillment: {
          shopifyFulfillmentId: null,
          shipmentCreatedAt: new Date('2026-05-15T10:00:00.000Z'),
        },
      }),
    });
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
      refreshProviderData: vi.fn().mockResolvedValue({
        providerShipmentId: '2653543',
        trackingNumber: null,
        trackingUrl: null,
        labelUrl: null,
        shipmentStatus: 'cancelled',
        shippingCost: null,
        shippingVat: null,
        currency: 'TRY',
        responseSnapshot: {
          provider: 'kargonomi',
          flow: 'provider_data_refresh',
          providerShipmentId: '2653543',
          status: 'cancelled',
          statusLabel: 'İptal edildi',
          providerStatus: 'cancelled',
          providerStatusLabel: 'İptal edildi',
          kargonomiCancelled: true,
          shippingProviderName: 'Sürat Kargo',
        },
      }),
    });
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(existing);
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    storedExecution = existing as typeof storedExecution;

    const result = await refreshKargonomiShipmentProviderData(existing.id, {
      env: {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'test-token',
      },
      vendorId: 'sporjinal',
      adapter,
    });

    expect(result.shipmentStatus).toBe('cancelled');
    expect(result.trackingNumber).toBe('KSUR2653543SKDXP');
    expect(result.labelUrl).toBe('data:application/pdf;base64,JVBERi0xLjQ=');
    expect(result.providerResponseSummary).toMatchObject({
      kargonomiCancelled: true,
      providerStatus: 'cancelled',
      providerStatusLabel: 'İptal edildi',
      autoSyncSkippedReason: 'shipment_not_created',
    });
    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trackingNumber: 'KSUR2653543SKDXP',
          labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
          shipmentStatus: 'CANCELLED',
          responseSnapshot: expect.objectContaining({
            kargonomiCancelled: true,
            providerStatus: 'cancelled',
            providerStatusLabel: 'İptal edildi',
          }),
        }),
      }),
    );
  });

  it('uses vendor-specific shipping config and default desi when product heuristics do not match', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 5,
      cargoIntegrationId: null,
      defaultWarehouseId: null,
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        lineItems: [
          {
            quantity: 1,
            lineAmount: 999,
            shopifyOrderLineItem: {
              title: 'Gift card',
              sku: 'GIFT-1',
            },
          },
        ],
      }),
    );
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: null,
      trackingNumber: null,
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'pending',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true, dryRun: true },
    });

    prepareActiveKargonomiFixture();
    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
      },
      {
        env,
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(result).toMatchObject({
      provider: 'kargonomi',
      shipmentStatus: 'pending',
      desi: '5.00',
    });
    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'kargonomi',
        requestSnapshot: expect.objectContaining({
          packages: [expect.objectContaining({ desi: 5 })],
        }),
      }),
    );
  });

  it('builds Kargonomi payload with configured warehouse 112668 and automatic provider selection', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [
        {
          id: 'warehouse-sporjinal-112668',
          configId: 'shipping-config-sporjinal',
          vendorId: 'sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112668',
          name: 'Sporjinal Kargonomi warehouse',
          address: null,
          isDefault: true,
          metadata: null,
          createdAt: new Date('2026-05-15T10:00:00.000Z'),
          updatedAt: new Date('2026-05-15T10:00:00.000Z'),
        },
      ],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'Istanbul',
          shippingStateId: '34',
          shippingCityId: '828',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1027',
      trackingNumber: 'KG-TRACK-1027',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'kargonomi',
        requestSnapshot: expect.objectContaining({
          warehouseId: '112668',
          shippingProviderId: '-1',
          buyer: expect.objectContaining({
            buyer_name: 'Test Customer',
            buyer_phone: '5551112233',
            buyer_address: 'Test Mah. Test Sok. No:1',
            buyer_state_id: '34',
            buyer_city_id: '828',
          }),
          packages: [
            expect.objectContaining({
              desi: 3,
            }),
          ],
        }),
      }),
    );
  });

  it('syncs Kargonomi warehouse details and resolved location IDs', async () => {
    const originalConfig = buildKargonomiShippingConfig({
      vendorId: 'yalispor',
      defaultWarehouseId: '112666',
      warehouses: [
        {
          id: 'warehouse-yalispor-112666',
          configId: 'shipping-config-yalispor',
          vendorId: 'yalispor',
          provider: 'KARGONOMI',
          warehouseId: '112666',
          name: 'Yalispor Kargonomi warehouse',
          address: null,
          isDefault: true,
          metadata: { legacy: 'kept' },
          createdAt: new Date('2026-06-01T10:00:00.000Z'),
          updatedAt: new Date('2026-06-01T10:00:00.000Z'),
        },
      ],
    });
    const updatedConfig = buildKargonomiShippingConfig({
      vendorId: 'yalispor',
      defaultWarehouseId: '112666',
      warehouses: [
        {
          id: 'warehouse-yalispor-112666',
          configId: 'shipping-config-yalispor',
          vendorId: 'yalispor',
          provider: 'KARGONOMI',
          warehouseId: '112666',
          name: 'Yalispor Kargonomi warehouse',
          address: 'Synced warehouse address',
          isDefault: true,
          metadata: {
            legacy: 'kept',
            contactName: 'Yalispor Depo',
            phone: '+902121112233',
            stateName: 'İstanbul',
            cityName: 'Kadıköy',
            stateId: '34',
            cityId: '828',
            lookupStatus: 'resolved',
            lookupError: null,
            kargonomiWarehouseSyncedAt: '2026-06-01T10:05:00.000Z',
          },
          createdAt: new Date('2026-06-01T10:00:00.000Z'),
          updatedAt: new Date('2026-06-01T10:05:00.000Z'),
        },
      ],
    });
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValueOnce(originalConfig).mockResolvedValueOnce(updatedConfig);
    prismaMock.vendorShippingWarehouse.update.mockResolvedValue({});
    const client = {
      getWarehouse: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: {
          data: {
            contact_name: 'Yalispor Depo',
            contact_phone: '+902121112233',
            address: 'Synced warehouse address',
            state: 'ISTANBUL',
            city: 'KADIKOY',
          },
        },
      }),
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: '34', name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: '828', name: 'Kadıköy' }] },
      }),
    };

    const result = await syncKargonomiWarehouseDetails('yalispor', '112666', env, { client });

    expect(client.getWarehouse).toHaveBeenCalledWith('112666');
    expect(client.listStates).toHaveBeenCalled();
    expect(client.listCities).toHaveBeenCalledWith('34');
    expect(prismaMock.vendorShippingWarehouse.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vendorId_provider_warehouseId: {
            vendorId: 'yalispor',
            provider: 'KARGONOMI',
            warehouseId: '112666',
          },
        },
        data: expect.objectContaining({
          address: 'Synced warehouse address',
          metadata: expect.objectContaining({
            legacy: 'kept',
            contactName: 'Yalispor Depo',
            phone: '+902121112233',
            stateName: 'İstanbul',
            cityName: 'Kadıköy',
            stateId: '34',
            cityId: '828',
            lookupStatus: 'resolved',
            lookupError: null,
          }),
        }),
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      provider: 'KARGONOMI',
      warehouseId: '112666',
      warehouse: {
        contactNamePresent: true,
        phonePresent: true,
        addressPresent: true,
        stateName: 'İstanbul',
        cityName: 'Kadıköy',
        stateId: '34',
        cityId: '828',
      },
      syncedConfig: {
        warehouses: [
          expect.objectContaining({
            syncStatus: expect.objectContaining({
              phonePresent: true,
              addressPresent: true,
              stateIdPresent: true,
              cityIdPresent: true,
            }),
          }),
        ],
      },
    });
  });

  it('does not persist Kargonomi warehouse details when state/city lookup fails', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValueOnce(buildKargonomiShippingConfig());
    const client = {
      getWarehouse: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: {
          warehouse: {
            contact_name: 'Sporjinal Depo',
            contact_phone: '+902121112233',
            address: 'Synced warehouse address',
            state: 'Istanbul',
            city: 'Unknown District',
          },
        },
      }),
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: '34', name: 'Istanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: '828', name: 'Kadikoy' }] },
      }),
    };

    await expect(syncKargonomiWarehouseDetails('sporjinal', '112668', env, { client })).rejects.toThrow(
      'Kargonomi warehouse location could not be resolved',
    );
    expect(prismaMock.vendorShippingWarehouse.update).not.toHaveBeenCalled();
  });

  it('resolves Kargonomi destination IDs from order shipping address before shipment create', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'İstanbul',
          shippingDistrict: 'Kadıköy',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1027',
      trackingNumber: 'KG-TRACK-1027',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kadıköy' }] },
      }),
    };

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    );

    expect(kargonomiDestinationClient.listStates).toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).toHaveBeenCalledWith('34');
    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'kargonomi',
        requestSnapshot: expect.objectContaining({
          buyer: expect.objectContaining({
            buyer_state_id: '34',
            buyer_city_id: '828',
          }),
          destinationResolution: expect.objectContaining({
            source: 'order_shipping_address_lookup',
            resolved: true,
          }),
        }),
      }),
    );
  });

  it('uses Shopify Worldwide address2 split for Turkey Kargonomi destination without mutating persisted order fields', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    const order = {
      id: 'order-1081',
      customerName: 'Test Customer',
      customerEmail: 'customer@example.com',
      customerPhone: '+90 555 111 22 33',
      shippingAddress: 'İncirağacı Sokak no 6b, 6B ⁠Kartal',
      shippingCity: 'İstanbul',
      shippingDistrict: '6B ⁠Kartal',
      shippingCountry: 'TR',
      shippingPostcode: '34870',
      webhookEvents: [
        {
          rawPayload: JSON.stringify({
            shipping_address: {
              address1: 'İncirağacı Sokak no 6b',
              address2: '6B ⁠Kartal',
              city: 'İstanbul',
              country_code: 'TR',
              zip: '34870',
            },
          }),
        },
      ],
    };
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocation({ order }));
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1081',
      trackingNumber: 'KG-TRACK-1081',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kartal' }] },
      }),
    };

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    );

    expect(kargonomiDestinationClient.listCities).toHaveBeenCalledWith('34');
    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          buyer: expect.objectContaining({
            buyer_address: 'İncirağacı Sokak no 6b, 6B ⁠Kartal',
            buyer_state_id: '34',
            buyer_city_id: '828',
          }),
          destinationResolution: expect.objectContaining({
            source: 'order_shipping_address_lookup',
            resolved: true,
            districtRawValue: '6B ⁠Kartal',
            districtResolvedValue: 'Kartal',
            districtResolutionSource: 'shopify_worldwide_split',
          }),
        }),
      }),
    );
    expect(order.shippingDistrict).toBe('6B ⁠Kartal');
  });

  it('keeps clean Turkey address2 as exact Kargonomi district fallback', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-clean-address2',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'İncirağacı Sokak no 6b, Kartal',
          shippingCity: 'İstanbul',
          shippingDistrict: null,
          shippingCountry: 'TR',
          webhookEvents: [
            {
              rawPayload: JSON.stringify({
                shipping_address: {
                  address1: 'İncirağacı Sokak no 6b',
                  address2: 'Kartal',
                  city: 'İstanbul',
                  country_code: 'TR',
                },
              }),
            },
          ],
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-clean',
      trackingNumber: 'KG-TRACK-CLEAN',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kartal' }] },
      }),
    };

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    );

    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          destinationResolution: expect.objectContaining({
            districtRawValue: 'Kartal',
            districtResolvedValue: 'Kartal',
            districtResolutionSource: 'exact',
          }),
        }),
      }),
    );
  });

  it('does not guess malformed Turkey address2 district and blocks Kargonomi create when unresolved', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-malformed-address2',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'İncirağacı Sokak no 6b, 6B Kartal',
          shippingCity: 'İstanbul',
          shippingDistrict: null,
          shippingCountry: 'TR',
          webhookEvents: [
            {
              rawPayload: JSON.stringify({
                shipping_address: {
                  address1: 'İncirağacı Sokak no 6b',
                  address2: '6B Kartal',
                  city: 'İstanbul',
                  country_code: 'TR',
                },
              }),
            },
          ],
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kartal' }] },
      }),
    };

    await expect(createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    )).rejects.toThrow('Kargonomi destination could not be resolved from the order shipping address.');

    expect(kargonomiDestinationClient.listStates).toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).toHaveBeenCalledWith('34');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
  });

  it('uses corrected persisted shipping fields when stale orders/create webhook address is invalid', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1080',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'Çınar Mahallesi Orhan Sokak 1/3, Maltepe',
          shippingCity: 'İstanbul',
          shippingDistrict: 'Maltepe',
          shippingPostcode: '34841',
          shippingCountry: 'TR',
          webhookEvents: [
            {
              rawPayload: JSON.stringify({
                shipping_address: {
                  address1: 'NA',
                  address2: 'NA NA',
                  city: 'NA',
                  zip: null,
                  country: 'Türkiye',
                },
              }),
            },
          ],
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1080',
      trackingNumber: 'KG-TRACK-1080',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Maltepe' }] },
      }),
    };

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    );

    expect(kargonomiDestinationClient.listStates).toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).toHaveBeenCalledWith('34');
    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'kargonomi',
        requestSnapshot: expect.objectContaining({
          buyer: expect.objectContaining({
            buyer_address: 'Çınar Mahallesi Orhan Sokak 1/3, Maltepe',
            buyer_state_id: '34',
            buyer_city_id: '828',
          }),
          destinationResolution: expect.objectContaining({
            source: 'order_shipping_address_lookup',
            resolved: true,
          }),
        }),
      }),
    );
  });

  it('reports unresolved corrected Kargonomi destination lookup separately from invalid destination guard', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1080',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'Çınar Mahallesi Orhan Sokak 1/3, Maltepe',
          shippingCity: 'İstanbul',
          shippingDistrict: 'Maltepe',
          shippingPostcode: '34841',
          shippingCountry: 'TR',
          webhookEvents: [
            {
              rawPayload: JSON.stringify({
                shipping_address: {
                  address1: 'NA',
                  address2: 'NA NA',
                  city: 'NA',
                  zip: null,
                  country: 'Türkiye',
                },
              }),
            },
          ],
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    const unresolvedLookup = createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient: {
          listStates: vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            contentType: 'application/json',
            body: { data: [{ id: 34, name: 'İstanbul' }] },
          }),
          listCities: vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            contentType: 'application/json',
            body: { data: [{ id: 828, name: 'Kadıköy' }] },
          }),
        },
      },
    );

    let error: unknown;
    try {
      await unresolvedLookup;
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : '';
    expect(message).toContain('Kargonomi destination could not be resolved from the order shipping address.');
    expect(message).not.toContain('invalid_order_destination');
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('uses shipment-only district override for Kargonomi destination resolution', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'İstanbul',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1027',
      trackingNumber: 'KG-TRACK-1027',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 34, name: 'İstanbul' }] },
      }),
      listCities: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'application/json',
        body: { data: [{ id: 828, name: 'Kadıköy' }] },
      }),
    };

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
        customerOverrides: {
          district: 'Kadikoy',
        },
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient,
      },
    );

    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          buyer: expect.objectContaining({
            buyer_city_id: '828',
          }),
        }),
      }),
    );
  });

  it('passes shipment-only district override from the create route into Kargonomi resolution', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'İstanbul',
        },
      }),
    );
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init?.body;
      calls.push({ url: String(url), body });
      const responseBody = String(url).includes('/states')
        ? { data: [{ id: 34, name: 'İstanbul' }] }
        : String(url).includes('/cities/34')
          ? { data: [{ id: 829, name: 'Kartal' }] }
          : String(url).endsWith('/shipments')
            ? { shipment: { id: 123, status: 'draft' } }
            : String(url).includes('/shipment-price-comparison/')
              ? { shipping_provider_with_price: [{ id: '-1', name: 'Otomatik', slug: 'otomatik', price: null }] }
              : String(url).includes('/confirm-shipping-price')
                ? { ok: true }
                : String(url).includes('/barcode')
                  ? { barcode_pdf_base64: 'JVBERi0xLjQ=' }
                  : {
                      shipment: {
                        id: 123,
                        status: 'webservice_order_created',
                        shipping_provider_name: 'Yurtiçi Kargo',
                      },
                    };
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    const posts = new Map<string, (request: unknown, reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => unknown>();
    const app = {
      get: vi.fn(),
      put: vi.fn(),
      post: vi.fn((path: string, ...args: unknown[]) => {
        const handler = args.at(-1) as (request: unknown, reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => unknown;
        posts.set(path, handler);
      }),
    };
    const reply = {
      code: vi.fn((status: number) => ({
        send: vi.fn((body: unknown) => ({ status, body })),
      })),
    };

    try {
      registerShippingExecutionRoutes(app as never, {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        SHIPPING_EXECUTION_ENABLED: true,
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'test-token',
      });
      await posts.get('/shipments/create')?.(
        {
          body: {
            allocationId: 'alloc-1',
            provider: 'kargonomi',
            customerOverrides: {
              district: 'Kartal',
            },
          },
          vendorContext: { vendorId: 'sporjinal' },
          headers: {},
          protocol: 'https',
          hostname: 'example.test',
        },
        reply,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(fetchMock).toHaveBeenCalled();
    expect(calls.some((call) => call.url.endsWith('/cities/34'))).toBe(true);
    const createCall = calls.find((call) => call.url.endsWith('/shipments'));
    expect(createCall?.body).toMatchObject({
      shipment: expect.objectContaining({
        buyer_state_id: '34',
        buyer_city_id: '829',
      }),
    });
  });

  it('blocks Kargonomi before provider call when district override cannot be matched', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'İstanbul',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });

    await expect(
      createShipmentExecution(
        {
          allocationId: 'alloc-1',
          provider: 'kargonomi',
          customerOverrides: {
            district: 'Beşiktaş',
          },
        },
        {
          env: {
            ...env,
            SHIPPING_PROVIDER: 'kargonomi',
            SHIPPING_EXECUTION_ENABLED: true,
            KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
            KARGONOMI_API_TOKEN: 'test-token',
          },
          vendorId: 'sporjinal',
          adapter,
          kargonomiDestinationClient: {
            listStates: vi.fn().mockResolvedValue({
              ok: true,
              status: 200,
              contentType: 'application/json',
              body: { data: [{ id: 34, name: 'İstanbul' }] },
            }),
            listCities: vi.fn().mockResolvedValue({
              ok: true,
              status: 200,
              contentType: 'application/json',
              body: { data: [{ id: 828, name: 'Kadıköy' }] },
            }),
          },
        },
      ),
    ).rejects.toThrow('Kargonomi destination district could not be matched: Beşiktaş');
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks Kargonomi before provider call when warehouse ID is missing', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: null,
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingStateId: '34',
          shippingCityId: '828',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });

    await expect(
      createShipmentExecution(
        {
          allocationId: 'alloc-1',
          provider: 'kargonomi',
        },
        {
          env: {
            ...env,
            SHIPPING_PROVIDER: 'kargonomi',
            SHIPPING_EXECUTION_ENABLED: true,
            KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
            KARGONOMI_API_TOKEN: 'test-token',
            KARGONOMI_DEFAULT_WAREHOUSE_ID: undefined,
          },
          vendorId: 'sporjinal',
          adapter,
        },
      ),
    ).rejects.toThrow('Kargonomi warehouse ID is not configured for this vendor.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks Kargonomi before provider call when destination cannot resolve', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });

    await expect(
      createShipmentExecution(
        {
          allocationId: 'alloc-1',
          provider: 'kargonomi',
        },
        {
          env: {
            ...env,
            SHIPPING_PROVIDER: 'kargonomi',
            SHIPPING_EXECUTION_ENABLED: true,
            KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
            KARGONOMI_API_TOKEN: 'test-token',
          },
          vendorId: 'sporjinal',
          adapter,
          kargonomiDestinationClient: {
            listStates: vi.fn().mockResolvedValue({
              ok: true,
              status: 200,
              contentType: 'application/json',
              body: { data: [] },
            }),
            listCities: vi.fn(),
          },
        },
      ),
    ).rejects.toThrow('Order destination address is invalid or incomplete. Kargonomi shipment was blocked before provider call.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('uses Kargonomi fallback buyer IDs only when address lookup cannot resolve', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: {
        kargonomiBuyerStateId: '34',
        kargonomiBuyerCityId: '828',
      },
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        order: {
          id: 'order-1',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress1: 'Test Mah. Test Sok. No:1',
          shippingCity: 'Unknown',
          shippingDistrict: 'Unknown',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: 'kg-1027',
      trackingNumber: 'KG-TRACK-1027',
      trackingUrl: null,
      labelUrl: null,
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: { ok: true },
    });

    await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
        kargonomiDestinationClient: {
          listStates: vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            contentType: 'application/json',
            body: { data: [] },
          }),
          listCities: vi.fn(),
        },
      },
    );

    expect(adapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          buyer: expect.objectContaining({
            buyer_state_id: '34',
            buyer_city_id: '828',
          }),
          destinationResolution: expect.objectContaining({
            source: 'fallback_metadata_after_lookup_failure',
            resolved: false,
          }),
        }),
      }),
    );
  });

  it('blocks Kargonomi before fallback IDs are used when order destination contains NA placeholders', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'yalispor',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: {
        kargonomiBuyerStateId: '34',
        kargonomiBuyerCityId: '828',
      },
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        assignedVendorId: 'yalispor',
        order: {
          id: 'order-1080',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'NA, NA NA',
          shippingCity: 'NA',
          shippingDistrict: 'NA',
          shippingPostcode: null,
          webhookEvents: [
            {
              rawPayload: JSON.stringify({
                shipping_address: {
                  address1: 'NA',
                  address2: 'NA NA',
                  city: 'NA',
                  zip: null,
                  country: 'Türkiye',
                },
              }),
            },
          ],
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });
    const kargonomiDestinationClient = {
      listStates: vi.fn(),
      listCities: vi.fn(),
    };

    const blockedCreate = createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'yalispor',
        adapter,
        kargonomiDestinationClient,
      },
    );

    await expect(blockedCreate).rejects.toThrow('Order destination address is invalid or incomplete. Kargonomi shipment was blocked before provider call.');
    await expect(blockedCreate).rejects.toThrow('skippedReason: invalid_order_destination');
    expect(kargonomiDestinationClient.listStates).not.toHaveBeenCalled();
    expect(kargonomiDestinationClient.listCities).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('blocks Kargonomi stored destination IDs when the order destination address is invalid', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      vendorId: 'yalispor',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      warehouses: [],
      providerMetadata: null,
    });
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        assignedVendorId: 'yalispor',
        order: {
          id: 'order-1080',
          customerName: 'Test Customer',
          customerEmail: 'customer@example.com',
          customerPhone: '+90 555 111 22 33',
          shippingAddress: 'NA, NA NA',
          shippingCity: 'NA',
          shippingDistrict: 'NA',
          shippingStateId: '34',
          shippingCityId: '828',
        },
      }),
    );
    const adapter = buildAdapter({
      provider: 'KARGONOMI' as const,
    });

    await expect(
      createShipmentExecution(
        {
          allocationId: 'alloc-1',
          provider: 'kargonomi',
        },
        {
          env: {
            ...env,
            SHIPPING_PROVIDER: 'kargonomi',
            SHIPPING_EXECUTION_ENABLED: true,
            KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
            KARGONOMI_API_TOKEN: 'test-token',
          },
          vendorId: 'yalispor',
          adapter,
        },
      ),
    ).rejects.toThrow('invalidOrderDestination: true');
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('applies deterministic initial desi heuristics for shoes, bags, and apparel', () => {
    expect(inferShipmentDesi([{ title: 'Running shoes', sku: null }], 8)).toBe(3);
    expect(inferShipmentDesi([{ title: 'Leather bag', sku: null }], 8)).toBe(3);
    expect(inferShipmentDesi([{ title: 'Cotton apparel set', sku: null }], 8)).toBe(3);
    expect(inferShipmentDesi([{ title: 'Gift card', sku: 'GIFT-1' }], 8)).toBe(8);
  });

  it('returns the existing shipment execution without creating a duplicate', async () => {
    const existing = buildShipmentExecution({
      id: 'shipment-kargonomi-alloc-1',
      provider: 'KARGONOMI',
      providerShipmentId: 'hpj-existing',
      trackingNumber: 'TRK-EXISTING',
      shipmentStatus: 'CREATED',
    });
    prismaMock.shipmentExecution.findFirst.mockResolvedValueOnce({ id: existing.id, vendorId: existing.vendorId });
    prismaMock.shipmentExecution.findUnique.mockResolvedValueOnce(existing);
    prismaMock.shipmentShippingCost.findFirst.mockResolvedValueOnce({
      id: 'shipcost-existing',
    });
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    prepareActiveKargonomiFixture();
    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
      },
      {
        env,
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(result).toMatchObject({
      id: 'shipment-kargonomi-alloc-1',
      trackingNumber: 'TRK-EXISTING',
      shippingCostLinked: true,
    });
    expect(prismaMock.shipmentExecution.findFirst).toHaveBeenCalledWith({
      where: { allocationId: 'alloc-1', vendorId: 'sporjinal', provider: 'KARGONOMI' },
      select: { id: true, vendorId: true },
    });
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
  });

  it.each([
    ['claim marker only', { responseSnapshot: { providerCallClaimedAt: '2026-06-01T10:00:00Z' } }],
    ['snapshot-only provider draft', { responseSnapshot: { shipmentId: 'synthetic-draft' } }],
    ['top-level provider identity', { providerShipmentId: 'synthetic-provider-id' }],
    ['top-level tracking', { trackingNumber: 'synthetic-tracking' }],
  ])('rejects foreign historical execution reuse with %s without returning null or calling the provider', async (_evidence, evidence) => {
    const historical = buildShipmentExecution({
      id: 'shipment-kargonomi-alloc-1', provider: 'KARGONOMI', vendorId: 'previous-vendor',
      shipmentStatus: 'FAILED', ...evidence,
    });
    prismaMock.shipmentExecution.findMany.mockResolvedValueOnce([historical]);
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    prepareActiveKargonomiFixture();

    await expect(createShipmentExecution({ allocationId: 'alloc-1' }, {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Previous Vendor shipment execution requires external shipment absence verification.');

    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentShippingCost.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.update).not.toHaveBeenCalled();
    expect(prismaMock.fulfillment.upsert).not.toHaveBeenCalled();
    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
  });

  it('does not return null when a same-Vendor reused execution disappears before the response read', async () => {
    prismaMock.shipmentExecution.findFirst.mockResolvedValueOnce({ id: 'shipment-kargonomi-alloc-1', vendorId: 'sporjinal' });
    prismaMock.shipmentExecution.findUnique.mockResolvedValueOnce(null);
    prepareActiveKargonomiFixture();
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    await expect(createShipmentExecution({ allocationId: 'alloc-1' }, {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Shipment execution is no longer available for the selected vendor.');
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('rejects a foreign execution from a different provider before creating a new Kargonomi claim', async () => {
    prismaMock.shipmentExecution.findMany.mockResolvedValueOnce([buildShipmentExecution({
      id: 'historical-other-provider', provider: 'TRY_OTO', vendorId: 'previous-vendor',
    })]);
    prepareActiveKargonomiFixture();
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    await expect(createShipmentExecution({ allocationId: 'alloc-1' }, {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Previous Vendor shipment execution requires external shipment absence verification.');

    expect(prismaMock.shipmentExecution.findMany).toHaveBeenCalledWith({
      where: { allocationId: 'alloc-1', vendorId: { not: 'sporjinal' } },
    });
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('returns an explicit conflict for a previous Vendor execution through the create route', async () => {
    prepareActiveKargonomiFixture();
    prismaMock.shipmentExecution.findMany.mockResolvedValueOnce([buildShipmentExecution({
      id: 'shipment-kargonomi-alloc-1', provider: 'KARGONOMI', vendorId: 'previous-vendor',
      shipmentStatus: 'FAILED',
    })]);
    const app = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
    registerShippingExecutionRoutes(app as never, env);
    const handler = app.post.mock.calls.find(([path]) => path === '/shipments/create')?.at(-1);
    const reply = { code: vi.fn(), send: vi.fn() };
    reply.code.mockReturnValue(reply);

    await handler({ body: { allocationId: 'alloc-1' }, vendorContext: { vendorId: 'sporjinal' },
      headers: {}, protocol: 'https', hostname: 'example.test' }, reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith({
      message: 'Previous Vendor shipment execution requires external shipment absence verification.',
    });
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
  });

  it('rejects an obsolete Vendor after preview and before the allocation reload', async () => {
    prepareActiveKargonomiFixture();
    const readAllocation = prismaMock.vendorAllocation.findUnique.getMockImplementation();
    let reads = 0;
    prismaMock.vendorAllocation.findUnique.mockImplementation(async (...args) => {
      const allocation = await readAllocation?.(...args);
      reads += 1;
      return reads >= 4 ? { ...allocation, assignedVendorId: 'replacement-vendor' } : allocation;
    });
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    await expect(createShipmentExecution(
      { allocationId: 'alloc-1' },
      { env, vendorId: 'sporjinal', adapter },
    )).rejects.toThrow('Allocation could not be found for the selected vendor.');

    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentShippingCost.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.update).not.toHaveBeenCalled();
    expect(prismaMock.fulfillment.upsert).not.toHaveBeenCalled();
    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
  });

  it('rejects an obsolete Vendor at the locked claim after an unchanged reload', async () => {
    prepareActiveKargonomiFixture();
    const readAllocation = prismaMock.vendorAllocation.findUnique.getMockImplementation();
    let reads = 0;
    prismaMock.vendorAllocation.findUnique.mockImplementation(async (...args) => {
      const allocation = await readAllocation?.(...args);
      reads += 1;
      return reads >= 7 ? { ...allocation, assignedVendorId: 'replacement-vendor' } : allocation;
    });
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });

    await expect(createShipmentExecution(
      { allocationId: 'alloc-1' },
      { env, vendorId: 'sporjinal', adapter },
    )).rejects.toThrow('Allocation is no longer available for shipment execution.');

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentShippingCost.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vendorAllocation.update).not.toHaveBeenCalled();
    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
  });

  it('lifts nested Navlungo 422 validation diagnostics into the shipment DTO summary', async () => {
    const existing = buildShipmentExecution({
      id: 'shipment-navlungo-validation-alloc-1',
      provider: 'NAVLUNGO',
      shipmentStatus: 'FAILED',
      responseSnapshot: {
        provider: 'navlungo',
        createPostHttpStatus: 422,
        providerMessage: 'Validation Errors',
        createPost: {
          validationErrorKeys: ['posts.0.sender.phone', 'posts.0.recipient.email'],
          failedFieldNames: ['posts.0.sender.phone', 'posts.0.recipient.email'],
          validationErrorMessages: [
            'posts.0.sender.phone contains +90 532 123 45 67',
            'posts.0.recipient.email contains buyer@example.test',
          ],
          providerErrorCode: 'VALIDATION_ERROR',
          validationErrorKeysCount: 2,
          failedFieldNamesCount: 2,
          validationErrorMessagesCount: 2,
          providerValidationErrorsShape: 'array:2',
          topLevelErrorShape: 'missing',
          nestedCreatePostErrorShape: 'object:2',
          validationResponseShape: {
            kind: 'json:object',
            topLevelKeys: ['message', 'status', 'error'],
          },
        },
      },
    });
    prismaMock.shipmentExecution.findUnique.mockResolvedValueOnce(existing);
    prismaMock.shipmentShippingCost.findFirst.mockResolvedValueOnce(null);

    const result = await getShipmentExecutionById(existing.id, 'sporjinal');

    expect(result?.providerResponseSummary).toMatchObject({
      httpStatus: 422,
      validationErrorKeys: ['posts.0.sender.phone', 'posts.0.recipient.email'],
      failedFieldNames: ['posts.0.sender.phone', 'posts.0.recipient.email'],
      validationErrorMessages: [
        'posts.0.sender.phone contains [redacted-phone]',
        'posts.0.recipient.email contains [redacted-email]',
      ],
      providerValidationErrors: [
        'posts.0.sender.phone contains [redacted-phone]',
        'posts.0.recipient.email contains [redacted-email]',
      ],
      validationErrorKeysCount: 2,
      failedFieldNamesCount: 2,
      validationErrorMessagesCount: 2,
      providerValidationErrorsShape: 'array:2',
      topLevelErrorShape: 'missing',
      nestedCreatePostErrorShape: 'object:2',
      providerErrorCode: 'VALIDATION_ERROR',
      validationResponseShape: {
        kind: 'json:object',
        topLevelKeys: ['message', 'status', 'error'],
      },
    });
  });

  it('syncs successful Kargonomi shipment tracking to Shopify fulfillment automatically', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: {
        ok: true,
        provider: 'kargonomi',
        shippingProviderName: 'Sürat Kargo',
        barcode: 'data:application/pdf;base64,JVBERi0xLjQ=',
      },
    });

    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(shopifyAdminMock.createFulfillmentTracking).toHaveBeenCalledWith(
      expect.objectContaining({
        allocationId: 'alloc-1',
        shopifyOrderId: 'gid://shopify/Order/1055',
        trackingNumber: 'KSUR2653543SKDXP',
        carrier: 'Sürat Kargo',
        trackingUrl: null,
        notifyCustomer: false,
      }),
    );
    expect(result.providerResponseSummary).toMatchObject({
      shopifyFulfillmentSyncAttempted: true,
      shopifyFulfillmentSynced: true,
      autoSyncAttempted: true,
      autoSyncSucceeded: true,
      shopifyFulfillmentId: 'gid://shopify/Fulfillment/fulfillment-1055',
      shopifyFulfillmentOrderId: 'gid://shopify/FulfillmentOrder/fo-1055',
      fulfillmentTrackingNumberPresent: true,
    });
  });

  it('skips automatic Kargonomi Shopify sync when tracking is missing', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: null,
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: {
        ok: true,
        provider: 'kargonomi',
        shippingProviderName: 'Sürat Kargo',
      },
    });

    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
    expect(result.providerResponseSummary).toMatchObject({
      shopifyFulfillmentSyncAttempted: false,
      shopifyFulfillmentSynced: false,
      shopifyFulfillmentSyncSkippedReason: 'tracking_missing',
      autoSyncSkippedReason: 'tracking_missing',
    });
  });

  it('skips automatic Kargonomi Shopify sync when carrier is missing', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: {
        ok: true,
        provider: 'kargonomi',
      },
    });

    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
    expect(result.providerResponseSummary).toMatchObject({
      shopifyFulfillmentSyncAttempted: false,
      shopifyFulfillmentSynced: false,
      shopifyFulfillmentSyncSkippedReason: 'carrier_missing',
      autoSyncSkippedReason: 'carrier_missing',
    });
  });

  it('does not duplicate automatic Kargonomi Shopify sync when fulfillment already exists', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData({
      fulfillment: {
        shopifyFulfillmentId: 'gid://shopify/Fulfillment/existing-1055',
        shopifyFulfillmentOrderId: 'gid://shopify/FulfillmentOrder/fo-1055',
        shipmentCreatedAt: new Date('2026-05-18T09:55:00.000Z'),
      },
    }));
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: {
        ok: true,
        provider: 'kargonomi',
        shippingProviderName: 'Sürat Kargo',
      },
    });

    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(shopifyAdminMock.fetchFulfillmentOrders).not.toHaveBeenCalled();
    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
    expect(result.providerResponseSummary).toMatchObject({
      shopifyFulfillmentSyncAttempted: true,
      shopifyFulfillmentSynced: true,
      shopifyFulfillmentSyncSkippedReason: 'already_fulfilled',
      autoSyncSkippedReason: 'already_fulfilled',
      shopifyFulfillmentId: 'gid://shopify/Fulfillment/existing-1055',
      shopifyFulfillmentOrderId: 'gid://shopify/FulfillmentOrder/fo-1055',
    });
  });

  it('persists automatic Kargonomi Shopify sync errors safely', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(buildKargonomiShippingConfig());
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(buildAllocationWithShopifyFulfillmentData());
    shopifyAdminMock.fetchFulfillmentOrders.mockResolvedValueOnce({ fulfillmentOrders: [] });
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockResolvedValue({
      providerShipmentId: '2653543',
      trackingNumber: 'KSUR2653543SKDXP',
      trackingUrl: null,
      labelUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      shipmentStatus: 'created',
      shippingCost: null,
      shippingVat: null,
      currency: 'TRY',
      responseSnapshot: {
        ok: true,
        provider: 'kargonomi',
        shippingProviderName: 'Sürat Kargo',
      },
    });

    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
        provider: 'kargonomi',
      },
      {
        env: {
          ...env,
          SHIPPING_PROVIDER: 'kargonomi',
          SHIPPING_EXECUTION_ENABLED: true,
          KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
          KARGONOMI_API_TOKEN: 'test-token',
        },
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(shopifyAdminMock.createFulfillmentTracking).not.toHaveBeenCalled();
    expect(result.providerResponseSummary).toMatchObject({
      shopifyFulfillmentSyncAttempted: true,
      shopifyFulfillmentSynced: false,
      autoSyncAttempted: true,
      autoSyncSucceeded: false,
      autoSyncSkippedReason: 'Shopify fulfillment order data is missing; cannot sync tracking automatically.',
    });
  });

  it('preserves vendor isolation when creating shipments', async () => {
    prismaMock.vendorAllocation.findUnique.mockResolvedValue(
      buildAllocation({
        assignedVendorId: 'other-vendor',
      }),
    );
    const adapter = buildAdapter();

    await expect(
      createShipmentExecution(
        {
          allocationId: 'alloc-1',
        },
        {
          env,
          vendorId: 'sporjinal',
          adapter,
        },
      ),
    ).rejects.toThrow('Allocation could not be found for the selected vendor.');
    expect(prismaMock.shipmentExecution.create).not.toHaveBeenCalled();
    expect(adapter.createShipment).not.toHaveBeenCalled();
  });

  it('preserves vendor isolation before retrying a foreign shipment', async () => {
    prismaMock.shipmentExecution.findUnique.mockResolvedValue({
      id: 'foreign-shipment', vendorId: 'other-vendor', allocationId: 'alloc-1',
    });
    const adapter = buildAdapter();

    await expect(retryFailedShipmentExecution('foreign-shipment', {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Shipment execution not found.');
    expect(adapter.createShipment).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
  });

  it('marks provider failures safely without leaking provider internals', async () => {
    const adapter = buildAdapter({ provider: 'KARGONOMI' as const });
    adapter.createShipment.mockRejectedValue(new Error('Hepsijet shipment execution failed with HTTP 500.'));

    prepareActiveKargonomiFixture();
    const result = await createShipmentExecution(
      {
        allocationId: 'alloc-1',
      },
      {
        env,
        vendorId: 'sporjinal',
        adapter,
      },
    );

    expect(result.shipmentStatus).toBe('failed');
    expect(prismaMock.shipmentExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          shipmentStatus: 'FAILED',
          responseSnapshot: expect.objectContaining({
            error: 'Hepsijet shipment execution failed with HTTP 500.',
          }),
        }),
      }),
    );
  });

  it('passes Kargonomi provider override through the admin provider diagnostics route', async () => {
    const gets = new Map<string, (request: { authUser?: { role?: string }; query?: Record<string, string> }, reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => unknown>();
    const app = {
      get: vi.fn((path: string, ...args: unknown[]) => {
        const handler = args.at(-1) as (
          request: { authUser?: { role?: string }; query?: Record<string, string> },
          reply: { code: (status: number) => { send: (body: unknown) => unknown } },
        ) => unknown;
        gets.set(path, handler);
      }),
      put: vi.fn(),
      post: vi.fn(),
    };
    const reply = {
      code: vi.fn((status: number) => ({
        send: vi.fn((body: unknown) => ({ status, body })),
      })),
    };

    registerShippingExecutionRoutes(
      app as never,
      {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'configured-token',
        KARGONOMI_DEFAULT_WAREHOUSE_ID: '112668',
      },
    );
    const result = await gets.get('/admin/shipments/provider-config')?.(
      { authUser: { role: 'admin' }, query: { provider: 'kargonomi' } },
      reply,
    );

    expect(result).toMatchObject({
      provider: 'kargonomi',
      providerSelected: true,
      providerEnabled: true,
      baseUrlConfigured: true,
      apiKeyConfigured: true,
      supportedProviders: expect.arrayContaining(['kargonomi']),
    });
  });

  it('does not require Kargonomi fallback buyer IDs for provider readiness', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      id: 'ship-config-kargonomi',
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      providerMetadata: null,
      createdAt: new Date('2026-05-15T10:00:00.000Z'),
      updatedAt: new Date('2026-05-15T10:00:00.000Z'),
      warehouses: [
        {
          id: 'warehouse-sporjinal-112668',
          configId: 'shipping-config-sporjinal',
          vendorId: 'sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112668',
          name: 'Sporjinal Kargonomi warehouse',
          address: null,
          isDefault: true,
          metadata: null,
          createdAt: new Date('2026-05-15T10:00:00.000Z'),
          updatedAt: new Date('2026-05-15T10:00:00.000Z'),
        },
      ],
    });

    const diagnostics = await getShippingProviderReadinessDiagnostics(
      {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        SHIPPING_EXECUTION_ENABLED: true,
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'configured-token',
      },
      'kargonomi',
      'sporjinal',
    );

    expect(diagnostics).toMatchObject({
      provider: 'kargonomi',
      executionReady: true,
      providerSelected: true,
      warehouseIdConfigured: true,
      defaultDesiConfigured: true,
      missing: [],
    });
  });

  it('reports passive provider diagnostics for Navlungo and Try OTO', () => {
    const navlungoDiagnostics = getShippingProviderGateDiagnostics(env, 'navlungo');
    const tryOtoDiagnostics = getShippingProviderGateDiagnostics(env, 'try_oto');

    expect(navlungoDiagnostics).toMatchObject({
      provider: 'navlungo',
      supportedProviders: ['kargonomi'],
      executionReady: false,
      providerEnabled: false,
      missing: ['inactive_shipping_provider'],
      warnings: ['Navlungo is passive. Kargonomi is the only active shipping provider.'],
    });
    expect(tryOtoDiagnostics).toMatchObject({
      provider: 'try_oto',
      supportedProviders: ['kargonomi'],
      executionReady: false,
      providerEnabled: false,
      webhookIngestEnabled: false,
      missing: ['inactive_shipping_provider'],
      warnings: ['Try OTO is passive. Kargonomi is the only active shipping provider.'],
    });
  });

  it('keeps Kargonomi ready when PoC fallback buyer location ids are configured', async () => {
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue({
      id: 'ship-config-kargonomi',
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112668',
      shippingVatPercent: 18,
      providerMetadata: {
        kargonomiBuyerStateId: '34',
        kargonomiBuyerCityId: '828',
      },
      createdAt: new Date('2026-05-15T10:00:00.000Z'),
      updatedAt: new Date('2026-05-15T10:00:00.000Z'),
      warehouses: [
        {
          id: 'warehouse-sporjinal-112668',
          configId: 'shipping-config-sporjinal',
          vendorId: 'sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112668',
          name: 'Sporjinal Kargonomi warehouse',
          address: null,
          isDefault: true,
          metadata: null,
          createdAt: new Date('2026-05-15T10:00:00.000Z'),
          updatedAt: new Date('2026-05-15T10:00:00.000Z'),
        },
      ],
    });

    const diagnostics = await getShippingProviderReadinessDiagnostics(
      {
        ...env,
        SHIPPING_PROVIDER: 'kargonomi',
        SHIPPING_EXECUTION_ENABLED: true,
        KARGONOMI_BASE_URL: 'https://app.kargonomi.com.tr/api/v1',
        KARGONOMI_API_TOKEN: 'configured-token',
      },
      'kargonomi',
      'sporjinal',
    );

    expect(diagnostics).toMatchObject({
      provider: 'kargonomi',
      executionReady: true,
      providerSelected: true,
      warehouseIdConfigured: true,
      defaultDesiConfigured: true,
      missing: [],
    });
    expect(JSON.stringify(diagnostics)).not.toContain('configured-token');
    expect(JSON.stringify(diagnostics)).not.toContain('112668');
    expect(JSON.stringify(diagnostics)).not.toContain('828');
  });

	  it('preserves historical Navlungo metadata during an omitted-provider partial update', async () => {
    const existingConfig = {
      id: 'shipping-config-sporjinal',
      vendorId: 'sporjinal',
      preferredProvider: 'NAVLUNGO',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '55574',
      shippingVatPercent: 18,
      providerMetadata: buildNavlungoProviderMetadata({
        navlungoSenderAddressId: '55574',
        navlungoSenderName: 'Stored sender',
        navlungoSenderCity: 'Istanbul',
        navlungoReturnRecipientAddressId: '77701',
      }),
      warehouses: [],
      updatedAt: new Date('2026-05-22T09:00:00.000Z'),
    };
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(existingConfig);
    prismaMock.vendorShippingConfig.update.mockResolvedValue(existingConfig);
    prismaMock.vendorShippingConfig.findUniqueOrThrow.mockResolvedValue({
      ...existingConfig,
      providerMetadata: {
        ...existingConfig.providerMetadata,
        navlungoCarrierId: '10',
      },
      updatedAt: new Date('2026-05-22T09:05:00.000Z'),
    });

    const result = await upsertVendorShippingConfig('sporjinal', {
      defaultDesi: 3,
      providerMetadata: {
        navlungoCarrierId: '10',
      },
      warehouses: [],
    });

    expect(prismaMock.vendorShippingConfig.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        providerMetadata: expect.objectContaining({
          navlungoSenderAddressId: '55574',
          navlungoSenderName: 'Stored sender',
          navlungoSenderCity: 'Istanbul',
          navlungoReturnRecipientAddressId: '77701',
          navlungoCarrierId: '10',
        }),
      }),
    }));
    expect(result.providerMetadata).toMatchObject({
      navlungoSenderName: 'Stored sender',
      navlungoReturnRecipientAddressId: '77701',
      navlungoCarrierId: '10',
    });
  });

  it('preserves synced Kargonomi warehouse details when saving config without address metadata', async () => {
    const syncedMetadata = {
      legacy: 'kept',
      contactName: 'Sporjinal Depo',
      phone: '+902121112233',
      stateName: 'Konya',
      cityName: 'Selçuklu',
      stateId: '42',
      cityId: '796',
      lookupStatus: 'resolved',
      lookupError: null,
      kargonomiWarehouseSyncedAt: '2026-06-08T11:35:43.443Z',
    };
    const existingConfig = {
      id: 'shipping-config-sporjinal',
      vendorId: 'sporjinal',
      preferredProvider: 'KARGONOMI',
      shippingEnabled: true,
      defaultDesi: 3,
      cargoIntegrationId: null,
      defaultWarehouseId: '112666',
      shippingVatPercent: 18,
      providerMetadata: {},
      warehouses: [
        {
          id: 'warehouse-stale-default',
          vendorId: 'sporjinal',
          configId: 'shipping-config-sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112668',
          name: 'Old default warehouse',
          address: null,
          metadata: null,
          isDefault: true,
          createdAt: new Date('2026-06-08T11:00:00.000Z'),
          updatedAt: new Date('2026-06-08T11:00:00.000Z'),
        },
        {
          id: 'warehouse-synced-default',
          vendorId: 'sporjinal',
          configId: 'shipping-config-sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112666',
          name: 'Sporjinal',
          address: 'Synced warehouse address',
          metadata: syncedMetadata,
          isDefault: true,
          createdAt: new Date('2026-06-08T11:05:00.000Z'),
          updatedAt: new Date('2026-06-08T11:35:43.443Z'),
        },
      ],
      updatedAt: new Date('2026-06-08T11:35:54.540Z'),
    };
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(existingConfig);
    prismaMock.vendorShippingConfig.update.mockResolvedValue(existingConfig);
    prismaMock.vendorShippingConfig.findUniqueOrThrow.mockResolvedValue({
      ...existingConfig,
      warehouses: existingConfig.warehouses.map((warehouse) => ({
        ...warehouse,
        isDefault: warehouse.warehouseId === '112666',
      })),
    });

    await upsertVendorShippingConfig('sporjinal', {
      preferredProvider: 'kargonomi',
      defaultDesi: 3,
      defaultWarehouseId: '112666',
      warehouses: [
        {
          warehouseId: '112666',
          name: null,
          address: null,
          isDefault: true,
          provider: 'kargonomi',
        },
      ],
    });

    expect(prismaMock.vendorShippingWarehouse.updateMany).toHaveBeenCalledWith({
      where: {
        vendorId: 'sporjinal',
        provider: 'KARGONOMI',
      },
      data: {
        isDefault: false,
      },
    });
    expect(prismaMock.vendorShippingWarehouse.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        vendorId_provider_warehouseId: {
          vendorId: 'sporjinal',
          provider: 'KARGONOMI',
          warehouseId: '112666',
        },
      },
      update: expect.objectContaining({
        name: 'Sporjinal',
        address: 'Synced warehouse address',
        isDefault: true,
      }),
    }));
    const upsertCall = prismaMock.vendorShippingWarehouse.upsert.mock.calls.at(-1)?.[0];
    expect(upsertCall?.update).not.toHaveProperty('metadata');
  });

  it('rejects retired Try OTO status refresh before any provider call', async () => {
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(
      buildShipmentExecution({ id: 'shipment-try-oto-retired', provider: 'TRY_OTO' }),
    );
    const adapter = buildAdapter({ provider: 'TRY_OTO' as const });
    await expect(refreshShipmentExecutionStatus('shipment-try-oto-retired', {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Try OTO is retired');
    expect(adapter.getShipmentStatus).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
  });

  it('cannot construct a retired Try OTO client while preserving Kargonomi selection', () => {
    expect(() => createShippingProviderAdapter(env, 'try_oto')).toThrow('Try OTO is retired');
    expect(createShippingProviderAdapter(env, 'kargonomi').provider).toBe('KARGONOMI');
  });

  it('does not register retired provider webhooks or probes', () => {
    const app = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
    registerShippingExecutionRoutes(app as never, env);
    const paths = app.post.mock.calls.map(([path]) => path);
    expect(paths).not.toContain('/webhooks/try-oto');
    expect(paths.some((path) => /try-oto|lidio|odoo/.test(path))).toBe(false);
    expect(paths).not.toContain('/admin/shipments/:id/probe-shopify-return-label');
    expect(paths).toContain('/shipments/create');
    expect(paths).toContain('/shipments/:id/refresh-provider-data');
  });

  it.each(['/shipments/:id/refresh', '/shipments/:id/create-return', '/shipments/:id/cancel'])(
    'keeps %s as a rejection-only compatibility endpoint', async (path) => {
      const app = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
      registerShippingExecutionRoutes(app as never, env);
      const handler = app.post.mock.calls.find(([registered]) => registered === path)?.at(-1);
      expect(handler).toBeTypeOf('function');
      const reply = { code: vi.fn(), send: vi.fn() };
      reply.code.mockReturnValue(reply);
      await handler({ vendorContext: { vendorId: 'sporjinal' } }, reply);
      expect(reply.code).toHaveBeenCalledWith(409);
      expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({
        code: 'inactive_shipping_provider', activeProvider: 'kargonomi',
      }));
      expect(prismaMock.shipmentExecution.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
    },
  );

  it('rejects retired Navlungo status refresh before any provider call', async () => {
    prismaMock.shipmentExecution.findUnique.mockResolvedValue(
      buildShipmentExecution({ id: 'shipment-navlungo-alloc-1', provider: 'NAVLUNGO' }),
    );
    const adapter = buildAdapter({ provider: 'NAVLUNGO' as const });
    await expect(refreshShipmentExecutionStatus('shipment-navlungo-alloc-1', {
      env, vendorId: 'sporjinal', adapter,
    })).rejects.toThrow('Navlungo is retired');
    expect(adapter.getShipmentStatus).not.toHaveBeenCalled();
    expect(prismaMock.shipmentExecution.update).not.toHaveBeenCalled();
  });

  it('cannot construct a retired Navlungo client while preserving Kargonomi selection', () => {
    expect(() => createShippingProviderAdapter(env, 'navlungo')).toThrow('Navlungo is retired');
    expect(createShippingProviderAdapter(env, 'kargonomi').provider).toBe('KARGONOMI');
  });

  it('does not register a Navlungo shipment update route', () => {
    const app = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
    registerShippingExecutionRoutes(app as never, env);
    expect(app.post.mock.calls.map(([path]) => path)).not.toContain('/shipments/:id/update-navlungo');
  });

  it('keeps vendor shipping access scoped while Admin reads an existing linked or unlinked vendor', async () => {
    type Handler = (request: unknown, reply: unknown) => Promise<unknown>;
    const gets = new Map<string, { options: { preHandler: Array<Handler> }; handler: Handler }>();
    const app = {
      get: (path: string, options: { preHandler: Array<Handler> }, handler: Handler) => {
        gets.set(path, { options, handler });
      },
      put: vi.fn(),
      post: vi.fn(),
    };
    registerShippingExecutionRoutes(app as never, env);
    const admin = gets.get('/admin/vendors/:vendorId/shipping-config');
    const vendor = gets.get('/shipping/config');
    expect(admin?.options.preHandler).toHaveLength(1);
    expect(vendor?.options.preHandler).toHaveLength(2);

    const reply = () => {
      const result = { code: vi.fn(), send: vi.fn() };
      result.code.mockReturnValue(result);
      return result;
    };
    const unauthenticatedReply = reply();
    await admin!.options.preHandler[0](
      { method: 'GET', headers: {}, routeOptions: { url: '/admin/vendors/:vendorId/shipping-config' } },
      unauthenticatedReply,
    );
    expect(unauthenticatedReply.code).toHaveBeenCalledWith(401);

    prismaMock.userVendorAccess.findMany.mockResolvedValue([
      { vendorId: 'sporjinal-v2', vendor: { name: 'Sporjinal', status: 'inactive' } },
    ]);
    const ownRequest = { authUser: { id: 'vendor-user', role: 'vendor' }, headers: { 'x-vendor-id': 'sporjinal-v2' }, vendorContext: null as unknown };
    await vendor!.options.preHandler[1](ownRequest, reply());
    expect(ownRequest.vendorContext).toMatchObject({ vendorId: 'sporjinal-v2' });
    expect(await vendor!.handler(ownRequest, reply()))
      .toMatchObject({ vendorId: 'sporjinal-v2', source: 'default' });
    const otherDenied = reply();
    await vendor!.options.preHandler[1](
      { authUser: { id: 'vendor-user', role: 'vendor' }, headers: { 'x-vendor-id': 'other-vendor' } },
      otherDenied,
    );
    expect(otherDenied.code).toHaveBeenCalledWith(403);
    prismaMock.userVendorAccess.findMany.mockResolvedValue([]);
    const noAccess = reply();
    await vendor!.options.preHandler[1](ownRequest, noAccess);
    expect(noAccess.code).toHaveBeenCalledWith(403);

    for (const role of ['vendor', 'support', 'finance']) {
      const denied = reply();
      await admin!.handler({ authUser: { role }, params: { vendorId: 'sporjinal-v2' } }, denied);
      expect(denied.code).toHaveBeenCalledWith(403);
    }
    expect(prismaMock.vendor.findUnique).not.toHaveBeenCalled();

    prismaMock.vendor.findUnique
      .mockResolvedValueOnce({ id: 'sporjinal-v2', status: 'active' })
      .mockResolvedValueOnce({ id: 'sporjinal-v2', status: 'inactive' })
      .mockResolvedValue({ id: 'sporjinal-v2', status: 'inactive' });
    const config = {
      ...buildKargonomiShippingConfig(),
      vendorId: 'sporjinal-v2',
      shopifyLocationGid: 'gid://shopify/Location/101',
      providerMetadata: { kargonomiShippingProviderId: '15', returnReceiverName: 'Test receiver' },
      warehouses: [{
        id: 'warehouse-v2', configId: 'config-v2', vendorId: 'sporjinal-v2', provider: 'KARGONOMI',
        warehouseId: '112668', name: 'Test warehouse', address: 'Test address', isDefault: true,
        metadata: null, createdAt: new Date(), updatedAt: new Date(),
      }],
    };
    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(config);
    for (const linked of [true, false]) {
      const result = await admin!.handler({
        authUser: { role: 'admin' }, params: { vendorId: 'sporjinal-v2' },
        headers: { 'x-vendor-id': linked ? 'sporjinal-v2' : 'other-vendor' },
      }, reply());
      expect(result).toMatchObject({
        vendorId: 'sporjinal-v2', shopifyLocationGid: 'gid://shopify/Location/101',
        providerMetadata: config.providerMetadata,
        warehouses: [expect.objectContaining({ vendorId: 'sporjinal-v2', name: 'Test warehouse' })],
      });
    }
    expect(prismaMock.vendor.findUnique).toHaveBeenCalledWith({
      where: { id: 'sporjinal-v2' }, select: { id: true },
    });

    prismaMock.vendorShippingConfig.findUnique.mockResolvedValue(null);
    expect(await admin!.handler({ authUser: { role: 'admin' }, params: { vendorId: 'sporjinal-v2' } }, reply()))
      .toMatchObject({ vendorId: 'sporjinal-v2', source: 'default', warehouses: [] });
    prismaMock.vendor.findUnique.mockResolvedValue(null);
    const missing = reply();
    await admin!.handler({ authUser: { role: 'admin' }, params: { vendorId: 'missing' } }, missing);
    expect(missing.code).toHaveBeenCalledWith(404);
    expect(prismaMock.vendorShippingConfig.findUnique).toHaveBeenCalledTimes(4);
    expect(prismaMock.vendorShippingConfig.update).not.toHaveBeenCalled();
    expect(prismaMock.vendorShippingWarehouse.upsert).not.toHaveBeenCalled();
  });
});
