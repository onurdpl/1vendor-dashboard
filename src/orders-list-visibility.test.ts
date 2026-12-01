import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  vendorAllocation: {
    findMany: vi.fn(),
    count: vi.fn(),
  },
}));

vi.mock('../backend/src/db/prisma.js', () => ({
  prisma: prismaMock,
}));

const { getVendorOrdersWorkflowSummary, listVendorOrders } = await import('../backend/src/modules/orders/orders.service.js');
const { buildVendorOrdersWorkflowWhere } = await import('../backend/src/modules/orders/vendor-orders-workflow.js');

function buildAllocation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'alloc-sporjinal-1038',
    assignedVendorId: 'sporjinal',
    originalVendorId: 'sporjinal',
    allocationStatus: 'ACTIVE',
    fullRefundTerminalFact: null,
    fulfillmentStatus: 'Processing',
    shippingStatus: 'label_created',
    trackingNumber: 'OTO-TRACK-1038',
    carrier: 'try_oto',
    createdAt: new Date('2026-05-18T08:00:00.000Z'),
    updatedAt: new Date('2026-05-18T12:00:00.000Z'),
    order: {
      sourceShopifyOrderId: 'gid://shopify/Order/1038',
      sourceShopifyOrderNumber: '#1038',
    },
    fulfillment: {
      trackingUrl: 'https://track.tryoto.example/OTO-TRACK-1038',
      fulfilledAt: null,
      shipmentCreatedAt: new Date('2026-05-18T11:55:00.000Z'),
      shipmentUpdatedAt: new Date('2026-05-18T12:00:00.000Z'),
    },
    lineItems: [
      {
        lineAmount: 1299.9,
      },
    ],
    ...overrides,
  };
}

function installWorkflowAwareFixture(rows: Array<ReturnType<typeof buildAllocation>>) {
  prismaMock.vendorAllocation.findMany.mockImplementation(async (args: {
    where: Record<string, unknown>;
    skip?: number;
    take?: number;
  }) => {
    let filtered = rows.filter((row) => row.assignedVendorId === args.where.assignedVendorId);
    if (args.where.fullRefundTerminalFact === null) {
      filtered = filtered.filter((row) => row.fullRefundTerminalFact === null);
    }
    if (args.where.order) {
      filtered = filtered.filter((row) => !(row.order as { cancelledAt?: Date | null }).cancelledAt);
    }
    if (args.where.NOT) {
      const excludedStatuses = new Set([
        'delivered',
        'in transit',
        'in_transit',
        'shipped',
        'partially_shipped',
        'label created',
        'label_created',
      ]);
      filtered = filtered.filter((row) => !excludedStatuses.has(row.shippingStatus.trim().toLowerCase()));
    }
    if (args.where.AND) {
      filtered = filtered.filter((row) => !row.trackingNumber && !row.carrier);
    }
    const offset = args.skip ?? 0;
    return filtered.slice(offset, offset + (args.take ?? 100));
  });
}

describe('vendor orders list visibility', () => {
  beforeEach(() => {
    prismaMock.$queryRaw.mockReset();
    prismaMock.$queryRaw.mockResolvedValue([]);
    prismaMock.vendorAllocation.findMany.mockReset();
    prismaMock.vendorAllocation.count.mockReset();
  });

  it('I08 enriches only the returned page and preserves current-Vendor identity', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([
      buildAllocation({ id: 'alloc-current', outboundMethodSnapshot: 'KARGONOMI', carrier: null, trackingNumber: null, fulfillment: null }),
      buildAllocation({ id: 'alloc-previous', outboundMethodSnapshot: 'KARGONOMI', carrier: null, trackingNumber: null, fulfillment: null }),
      buildAllocation({ id: 'alloc-absent', outboundMethodSnapshot: 'KARGONOMI', carrier: null, trackingNumber: null, fulfillment: null }),
    ]);
    prismaMock.$queryRaw.mockResolvedValue([
      { allocationId: 'alloc-current', executionId: 'current-execution', provider: 'kargonomi', shipmentStatus: 'created', hasLabel: true },
      { allocationId: 'alloc-previous', executionId: null, provider: null, shipmentStatus: null, hasLabel: null },
    ]);
    const orders = await listVendorOrders('sporjinal');
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(orders.map((order) => order.id)).toEqual(['alloc-current', 'alloc-previous', 'alloc-absent']);
    expect(orders[0].shipmentActionEvidence).toMatchObject({
      allocationExecutionEvidence: 'present',
      currentVendorExecution: { id: 'current-execution', provider: 'kargonomi', shipmentStatus: 'created', hasLabel: true },
      newOutboundEligibility: { assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY' },
    });
    expect(orders[1].shipmentActionEvidence).toMatchObject({ allocationExecutionEvidence: 'present', currentVendorExecution: null });
    expect(orders[2].shipmentActionEvidence).toMatchObject({
      allocationExecutionEvidence: 'absent', currentVendorExecution: null,
      newOutboundEligibility: { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE' },
    });
    expect(JSON.stringify(orders)).not.toContain('previous-execution');
  });

  it('I08 skips execution enrichment for an empty returned page', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([]);
    expect(await listVendorOrders('sporjinal')).toEqual([]);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['A: no tracking', 'KARGONOMI', null, null, null, 'available', 'NO_TRACKING_EVIDENCE'],
    ['B: carrier and number', 'KARGONOMI', 'Carrier', 'NUMBER', null, 'unavailable', 'TRACKING_PAIR_PRESENT'],
    ['B: carrier and number with URL', 'KARGONOMI', 'Carrier', 'NUMBER', 'https://track.example/a', 'unavailable', 'TRACKING_PAIR_PRESENT'],
    ['C: carrier only', 'KARGONOMI', 'Carrier', null, null, 'available', 'CARRIER_ONLY'],
    ['legacy snapshot', null, null, null, null, 'not_evaluated', 'OUTSIDE_APPROVED_POLICY'],
    ['integration snapshot', 'VENDOR_INTEGRATION', null, null, null, 'not_evaluated', 'OUTSIDE_APPROVED_POLICY'],
    ['URL only', 'KARGONOMI', null, null, 'https://track.example/a', 'not_evaluated', 'OUTSIDE_APPROVED_POLICY'],
  ] as const)('I08 reuses I07 assessment for %s', async (_name, method, carrier, number, url, assessment, reasonCode) => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([buildAllocation({
      id: 'alloc-policy', outboundMethodSnapshot: method, carrier, trackingNumber: number,
      fulfillment: url ? { trackingUrl: url, fulfilledAt: null, shipmentCreatedAt: null, shipmentUpdatedAt: null } : null,
    })]);
    expect((await listVendorOrders('sporjinal'))[0].shipmentActionEvidence?.newOutboundEligibility)
      .toMatchObject({ assessment, reasonCode });
  });

  it('U6 selects and returns persisted frozen outbound fields', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([buildAllocation({ outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' })]);
    const result = await listVendorOrders('sporjinal');
    expect(result[0]).toMatchObject({ outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' });
    expect(prismaMock.vendorAllocation.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ outboundMethodSnapshot: true, outboundIntegrationProviderSnapshot: true }) }));
  });

  it('orders vendor allocations by operational update time so shipment updates stay visible', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([buildAllocation()]);

    await listVendorOrders('sporjinal', { limit: 100, offset: 0 });

    expect(prismaMock.vendorAllocation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assignedVendorId: 'sporjinal',
        },
        select: expect.objectContaining({
          order: {
            select: expect.objectContaining({
              sourceShopifyOrderId: true,
              sourceShopifyOrderNumber: true,
              cancelledAt: true,
              cancelReason: true,
            }),
          },
          fulfillment: {
            select: {
              trackingUrl: true,
              fulfilledAt: true,
              shipmentCreatedAt: true,
              shipmentUpdatedAt: true,
            },
          },
          fullRefundTerminalFact: {
            select: {
              id: true,
            },
          },
          lineItems: {
            select: {
              quantity: true,
              lineAmount: true,
            },
          },
        }),
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 100,
        skip: 0,
      }),
    );
  });

  it('searches within assigned Vendor ownership before paging a 150-order dataset', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => buildAllocation({
      id: `allocation-${index + 1001}`,
      sourceShopifyOrderNumber: `#${index + 1001}`,
      order: {
        sourceShopifyOrderId: `gid://shopify/Order/${index + 1001}`,
        sourceShopifyOrderNumber: `#${index + 1001}`,
        customerName: `Customer ${index + 1001}`,
      },
    }));
    rows.push(buildAllocation({ id: 'other-vendor-1150', assignedVendorId: 'vendor-b',
      order: { sourceShopifyOrderId: 'gid://shopify/Order/1150', sourceShopifyOrderNumber: '#1150' } }));
    prismaMock.vendorAllocation.findMany.mockImplementation(async (args: {
      where: { assignedVendorId?: string; AND?: Array<Record<string, unknown>> };
      skip: number;
      take: number;
    }) => {
      const scopedVendor = args.where.assignedVendorId ?? args.where.AND?.[0]?.assignedVendorId;
      const query = args.where.AND?.[1]?.OR
        ? String((args.where.AND[1].OR as Array<{ sourceShopifyOrderNumber?: { contains?: string } }>)[2]?.sourceShopifyOrderNumber?.contains ?? '')
        : '';
      return rows.filter((row) => row.assignedVendorId === scopedVendor &&
        (!query || String(row.order.sourceShopifyOrderNumber).includes(query)))
        .slice(args.skip, args.skip + args.take);
    });

    const first = await listVendorOrders('sporjinal', { limit: 100, offset: 0 });
    const second = await listVendorOrders('sporjinal', { limit: 100, offset: 100 });
    const searched = await listVendorOrders('sporjinal', { limit: 100, offset: 0, search: '#1150' });

    expect(first).toHaveLength(100);
    expect(second).toHaveLength(50);
    expect(searched.map((row) => row.id)).toEqual(['allocation-1150']);
    expect(prismaMock.vendorAllocation.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { AND: [{ assignedVendorId: 'sporjinal' }, expect.objectContaining({ OR: expect.any(Array) })] },
      take: 100,
      skip: 0,
    }));
  });

  it('keeps orders with created shipments and pending fulfillment in the Orders list summary', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([buildAllocation()]);

    const result = await listVendorOrders('sporjinal', { limit: 100, offset: 0 });

    expect(result).toEqual([
      expect.objectContaining({
        id: 'alloc-sporjinal-1038',
        sourceShopifyOrderNumber: '#1038',
        allocationStatus: 'ACTIVE',
        operationalActionability: {
          actionable: true,
          reason: null,
        },
        fulfillmentStatus: 'Processing',
        shippingStatus: 'label_created',
        carrier: 'try_oto',
        trackingNumber: 'OTO-TRACK-1038',
        trackingUrl: 'https://track.tryoto.example/OTO-TRACK-1038',
        lineItemCount: 1,
        fulfilledAt: null,
        shipmentCreatedAt: '2026-05-18T11:55:00.000Z',
        shipmentUpdatedAt: '2026-05-18T12:00:00.000Z',
      }),
    ]);
  });

  it('keeps a terminal allocation visible with unchanged raw state and projects it as non-actionable', async () => {
    prismaMock.vendorAllocation.findMany.mockResolvedValue([
      buildAllocation({
        allocationStatus: 'ACTIVE',
        fulfillmentStatus: 'Pending',
        shippingStatus: 'Awaiting Shipment',
        carrier: null,
        trackingNumber: null,
        fullRefundTerminalFact: { id: 'terminal-fact-1' },
      }),
    ]);

    const result = await listVendorOrders('sporjinal', { limit: 100, offset: 0 });

    expect(result).toEqual([
      expect.objectContaining({
        id: 'alloc-sporjinal-1038',
        allocationStatus: 'ACTIVE',
        fulfillmentStatus: 'Pending',
        shippingStatus: 'Awaiting Shipment',
        carrier: null,
        trackingNumber: null,
        operationalActionability: {
          actionable: false,
          reason: 'ALLOCATION_REFUND_TERMINAL',
        },
      }),
    ]);
  });

  it('derives actionability independently for allocations belonging to the same Shopify order', async () => {
    const sharedOrder = {
      sourceShopifyOrderId: 'gid://shopify/Order/2001',
      sourceShopifyOrderNumber: '#2001',
    };
    prismaMock.vendorAllocation.findMany.mockResolvedValue([
      buildAllocation({
        id: 'allocation-a',
        order: sharedOrder,
        fullRefundTerminalFact: { id: 'terminal-fact-a' },
      }),
      buildAllocation({
        id: 'allocation-b',
        order: sharedOrder,
        fullRefundTerminalFact: null,
      }),
    ]);

    const result = await listVendorOrders('sporjinal');

    expect(result.map(({ id, operationalActionability }) => ({ id, operationalActionability }))).toEqual([
      {
        id: 'allocation-a',
        operationalActionability: {
          actionable: false,
          reason: 'ALLOCATION_REFUND_TERMINAL',
        },
      },
      {
        id: 'allocation-b',
        operationalActionability: {
          actionable: true,
          reason: null,
        },
      },
    ]);
  });

  it('does not infer terminality from refund evidence when the terminal fact is absent', async () => {
    installWorkflowAwareFixture([
      buildAllocation({
        fulfillmentStatus: 'Pending',
        shippingStatus: 'Awaiting Shipment',
        carrier: null,
        trackingNumber: null,
        refundRecords: [{ id: 'partial-refund-1' }],
        fullRefundTerminalFact: null,
      }),
    ]);

    const result = await listVendorOrders('sporjinal', { workflow: 'awaitingShipment' });

    expect(result[0]).toMatchObject({
      refundRecordCount: 1,
      operationalActionability: {
        actionable: true,
        reason: null,
      },
    });
  });

  it.each(['awaitingShipment', 'shipmentReview', 'trackingMissing'] as const)(
    'applies the terminal-aware %s predicate before pagination',
    async (workflow) => {
      installWorkflowAwareFixture([
        buildAllocation({
          id: 'terminal',
          fulfillmentStatus: 'Pending',
          shippingStatus: 'Awaiting Shipment',
          trackingNumber: null,
          carrier: null,
          fullRefundTerminalFact: { id: 'terminal-fact-1' },
        }),
        buildAllocation({
          id: 'actionable-a',
          fulfillmentStatus: 'Pending',
          shippingStatus: 'Awaiting Shipment',
          trackingNumber: null,
          carrier: null,
        }),
        buildAllocation({
          id: 'actionable-b',
          fulfillmentStatus: 'Pending',
          shippingStatus: 'Awaiting Shipment',
          trackingNumber: null,
          carrier: null,
        }),
      ]);

      const result = await listVendorOrders('sporjinal', { workflow, limit: 2, offset: 0 });

      expect(result.map((order) => order.id)).toEqual(['actionable-a', 'actionable-b']);
      expect(prismaMock.vendorAllocation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: buildVendorOrdersWorkflowWhere('sporjinal', workflow),
          skip: 0,
          take: 2,
        }),
      );
    },
  );

  it('applies offset to the terminal-filtered result set', async () => {
    installWorkflowAwareFixture([
      buildAllocation({ id: 'terminal', shippingStatus: 'Awaiting Shipment', fullRefundTerminalFact: { id: 'terminal-fact-1' } }),
      buildAllocation({ id: 'actionable-a', shippingStatus: 'Awaiting Shipment', fullRefundTerminalFact: null }),
      buildAllocation({ id: 'actionable-b', shippingStatus: 'Awaiting Shipment', fullRefundTerminalFact: null }),
    ]);

    const result = await listVendorOrders('sporjinal', {
      workflow: 'awaitingShipment',
      limit: 1,
      offset: 1,
    });

    expect(result.map((order) => order.id)).toEqual(['actionable-b']);
  });

  it('keeps terminal filtering scoped to each vendor allocation', async () => {
    installWorkflowAwareFixture([
      buildAllocation({
        id: 'vendor-a-terminal',
        assignedVendorId: 'vendor-a',
        shippingStatus: 'Awaiting Shipment',
        fullRefundTerminalFact: { id: 'terminal-fact-a' },
      }),
      buildAllocation({
        id: 'vendor-b-actionable',
        assignedVendorId: 'vendor-b',
        shippingStatus: 'Awaiting Shipment',
        fullRefundTerminalFact: null,
      }),
    ]);

    const [vendorAForward, vendorAAll, vendorBForward, vendorBAll] = await Promise.all([
      listVendorOrders('vendor-a', { workflow: 'awaitingShipment' }),
      listVendorOrders('vendor-a'),
      listVendorOrders('vendor-b', { workflow: 'awaitingShipment' }),
      listVendorOrders('vendor-b'),
    ]);

    expect(vendorAForward).toEqual([]);
    expect(vendorAAll.map((order) => order.id)).toEqual(['vendor-a-terminal']);
    expect(vendorBForward.map((order) => order.id)).toEqual(['vendor-b-actionable']);
    expect(vendorBAll.map((order) => order.id)).toEqual(['vendor-b-actionable']);
  });

  it('uses the shared workflow predicates for authoritative counts', async () => {
    prismaMock.vendorAllocation.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);

    await expect(getVendorOrdersWorkflowSummary('sporjinal')).resolves.toEqual({
      all: 3,
      awaitingShipment: 2,
      shipmentReview: 2,
      trackingMissing: 1,
    });
    expect(prismaMock.vendorAllocation.count.mock.calls.map(([args]) => args)).toEqual([
      { where: buildVendorOrdersWorkflowWhere('sporjinal', 'all') },
      { where: buildVendorOrdersWorkflowWhere('sporjinal', 'awaitingShipment') },
      { where: buildVendorOrdersWorkflowWhere('sporjinal', 'shipmentReview') },
      { where: buildVendorOrdersWorkflowWhere('sporjinal', 'trackingMissing') },
    ]);
  });
});
