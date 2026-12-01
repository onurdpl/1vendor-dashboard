import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./config/runtime', () => ({ runtimeConfig: { apiMode: 'mock' } }));
import type { VendorShippingConfig } from './lib/api/contracts';
import { runtimeServices } from './services/runtime-services';
import { getMatchingOrderListShipmentLabel } from './lib/shipmentLabelOpening';
const orders = runtimeServices.orders;
let sequence = 0;
const id = () => `i05b-mock-${++sequence}`;
describe('I05-B mock configuration contract (expanded state)', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it('reads missing state without an automatic provider', async () => {
    expect(await orders.vendorShippingConfig(id())).toMatchObject({ preferredProvider: null, source: 'default', providerSelectionContract: 'explicit-v1', warehouses: [] });
  });
  it('creates omitted preference and preserves it on partial saves', async () => {
    const vendor = id(); expect(await orders.updateVendorShippingConfig(vendor, { defaultDesi: 4 })).toMatchObject({ preferredProvider: null, source: 'configured' });
    expect(await orders.updateVendorShippingConfig(vendor, { shippingEnabled: false })).toMatchObject({ preferredProvider: null, defaultDesi: '4.00', shippingEnabled: false });
  });
  it('rejects ambiguous selection but permits explicit and later same-provider saves', async () => {
    const vendor = id(); await expect(orders.updateVendorShippingConfig(vendor, { preferredProvider: 'kargonomi' })).rejects.toMatchObject({ status: 409, details: { code: 'shipping_provider_selection_confirmation_required' } });
    expect((await orders.vendorShippingConfig(vendor)).source).toBe('default');
    await orders.updateVendorShippingConfig(vendor, { preferredProvider: 'kargonomi', preferredProviderSelection: 'explicit' });
    expect(await orders.updateVendorShippingConfig(vendor, { preferredProvider: 'kargonomi', defaultDesi: 5 })).toMatchObject({ preferredProvider: 'kargonomi', defaultDesi: '5.00' });
  });
  it.each([null, 'hepsijet', 'navlungo', 'try_oto', '', 'unknown'])('rejects prohibited provider %s without persistence', async provider => {
    const vendor = id(); await expect(orders.updateVendorShippingConfig(vendor, { preferredProvider: provider } as never)).rejects.toMatchObject({ status: 400 });
    expect((await orders.vendorShippingConfig(vendor)).source).toBe('default');
  });
  it('keeps Vendor Integration and independent warehouse synchronization provider-neutral', async () => {
    const vendor = id(); await orders.updateVendorShippingConfig(vendor, { outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO', shopifyLocationGid: 'gid://shopify/Location/101', warehouses: [{ warehouseId: '112668', provider: 'kargonomi', isDefault: true }] });
    const before = await orders.vendorShippingConfig(vendor);
    const synced = await orders.syncKargonomiWarehouseDetails(vendor, '112668');
    expect(synced.syncedConfig).toMatchObject({ preferredProvider: null, outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO' });
    expect(synced.syncedConfig.warehouses[0].id).toBe(before.warehouses[0].id);
  });
  it.each(['hepsijet', 'try_oto', 'navlungo'] as const)('preserves historical %s configuration through omitted-provider saves', async provider => {
    const vendor = id(); const historical: VendorShippingConfig = { ...(await orders.vendorShippingConfig(vendor)),
      preferredProvider: provider, source: 'configured', cargoIntegrationId: '2547', providerMetadata: { historical: 'preserve' },
      warehouses: [{ id: 'stored-history', vendorId: vendor, provider, warehouseId: '112668', name: 'Stored', address: null, isDefault: true }] };
    const read = vi.spyOn(orders, 'vendorShippingConfig').mockResolvedValueOnce(historical);
    const saved = await orders.updateVendorShippingConfig(vendor, { defaultDesi: 4, warehouses: [{ warehouseId: '112668', provider, isDefault: true }] });
    read.mockRestore(); expect(saved).toMatchObject({ preferredProvider: provider, cargoIntegrationId: '2547', providerMetadata: historical.providerMetadata });
    expect(saved.warehouses[0].id).toBe('stored-history');
  });
  it('does not mix configuration between Vendors', async () => {
    const a = id(), b = id(); await orders.updateVendorShippingConfig(a, { preferredProvider: 'kargonomi', preferredProviderSelection: 'explicit' });
    expect((await orders.vendorShippingConfig(b)).preferredProvider).toBeNull();
  });
});

describe('I08 mock Orders-list evidence', () => {
  it('does not turn fixture-only shipment data into confirmed allocation-wide absence', async () => {
    const rows = await orders.list('demo-vendor-a', { limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].shipmentActionEvidence).toMatchObject({
      allocationExecutionEvidence: 'not_loaded', currentVendorExecution: null,
    });
    expect(rows[0].shipmentActionEvidence?.newOutboundEligibility.assessment).toBe('not_evaluated');
  });
  it('projects only a known current-Vendor mock execution and its stored-label availability', async () => {
    const vendorId = 'demo-vendor-a';
    const order = (await orders.list(vendorId, { limit: 1 }))[0];
    const created = await orders.createShipmentExecution(order.id, vendorId);
    const afterCreate = (await orders.list(vendorId, { limit: 1 }))[0].shipmentActionEvidence;
    expect(afterCreate).toMatchObject({ allocationExecutionEvidence: 'present',
      currentVendorExecution: { id: created.id, provider: 'kargonomi', shipmentStatus: 'created', hasLabel: false } });
    await orders.refreshShipmentProviderData(created.id, vendorId);
    expect((await orders.list(vendorId, { limit: 1 }))[0].shipmentActionEvidence?.currentVendorExecution)
      .toMatchObject({ id: created.id, hasLabel: true });
    const freshDetail = await orders.detail(order.id, vendorId);
    expect(getMatchingOrderListShipmentLabel(
      { allocationId: order.id, vendorId, executionId: created.id },
      { allocationId: order.id, vendorId, sameSession: true }, freshDetail,
    )).toBe('data:application/pdf;base64,JVBERi0xLjQ=');
  });
});

describe('I06-D1 mock shipment identity', () => {
  it('uses a stored execution association and rejects an unknown ID', async () => {
    const created = await orders.createShipmentExecution(id());
    const retried = await orders.retryShipmentExecution(created.id);
    expect(retried.allocationId).toBe(created.allocationId);
    expect((await orders.retryFailedShipmentExecution(created.id, created.vendorId)).allocationId).toBe(created.allocationId);
    expect((await orders.refreshShipmentProviderData(created.id, created.vendorId)).allocationId).toBe(created.allocationId);
    await expect(orders.retryShipmentExecution('unrecognized-execution-id')).rejects.toMatchObject({ status: 404 });
  });

  it('does not reassign a mock execution to a different Vendor', async () => {
    const allocationId = id();
    await orders.createShipmentExecution(allocationId, 'vendor-a');
    await expect(orders.createShipmentExecution(allocationId, 'vendor-b')).rejects.toMatchObject({ status: 409 });
  });
});
