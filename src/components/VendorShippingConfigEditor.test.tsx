import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VendorShippingConfigEditor } from './VendorShippingConfigEditor';
import type { VendorShippingConfig } from '../lib/api/contracts';
import { ApiError } from '../lib/api/errors';

const mocks = vi.hoisted(() => ({ save: vi.fn(), diagnostics: vi.fn(), sync: vi.fn() }));
vi.mock('../features/orders/api', () => ({ updateVendorShippingConfig: mocks.save,
  getShippingProviderDiagnostics: mocks.diagnostics, syncKargonomiWarehouseDetails: mocks.sync }));
function config(provider: VendorShippingConfig['preferredProvider'] = null, vendorId = 'vendor-a'): VendorShippingConfig {
  return { vendorId, preferredProvider: provider, providerSelectionContract: 'explicit-v1', source: 'configured',
    shopifyLocationGid: null, outboundMethod: null, selectedIntegrationProvider: null, shippingEnabled: true,
    defaultDesi: '3.00', cargoIntegrationId: '2547', defaultWarehouseId: '112668', shippingVatPercent: '18.00',
    providerMetadata: { historical: 'preserve' }, warehouses: provider ? [{ id: 'warehouse-' + vendorId, vendorId,
      provider, warehouseId: '112668', name: 'Stored warehouse', address: 'Synthetic address', isDefault: true }] : [] };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function mount(initial = config(), onSaved = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = (c: VendorShippingConfig | null, vendorId: string) => <QueryClientProvider client={client}>
    <VendorShippingConfigEditor vendorId={vendorId} shippingConfig={c} onSaved={onSaved} />
  </QueryClientProvider>;
  const result = render(view(initial, initial.vendorId));
  return { ...result, client, switch: (c: VendorShippingConfig | null, vendorId: string) => result.rerender(view(c, vendorId)) };
}
beforeEach(() => {
  mocks.save.mockReset().mockImplementation(async (id, payload) => ({ ...config(null, id), ...payload }));
  mocks.diagnostics.mockReset().mockResolvedValue({ provider: 'kargonomi', providerSelected: false });
  mocks.sync.mockReset().mockImplementation(async (id) => ({ vendorId: id, syncedConfig: config('kargonomi', id) }));
});
afterEach(cleanup);

describe('I05-B shared configuration workflow', () => {
  it('shows Not configured without automatic provider selection or null clearing payload', async () => {
    mount(); expect(await screen.findByLabelText('Provider')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProvider');
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProviderSelection');
  });
  it('adds the selection marker only after explicit Kargonomi selection', async () => {
    mount(); await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'kargonomi');
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('vendor-a', expect.objectContaining({ preferredProvider: 'kargonomi', preferredProviderSelection: 'explicit' })));
  });
  it('keeps an unsaved explicit provider selection when the same Vendor configuration refreshes', async () => {
    const view = mount();
    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'kargonomi');
    expect(screen.getByLabelText('Warehouse ID')).toBeInTheDocument();

    view.switch({ ...config(), defaultDesi: '4.00' }, 'vendor-a');

    expect(await screen.findByLabelText('Provider')).toHaveValue('kargonomi');
    expect(screen.getByLabelText('Warehouse ID')).toBeInTheDocument();
  });
  it('keeps an explicit provider edit made while an outbound selection save is pending', async () => {
    const pendingSave = deferred<VendorShippingConfig>();
    mocks.save.mockReturnValueOnce(pendingSave.promise);
    mount();
    await userEvent.selectOptions(await screen.findByLabelText('Outbound method'), 'VENDOR_INTEGRATION');
    await userEvent.selectOptions(screen.getByLabelText('Integration Provider'), 'SOPYO');
    await userEvent.type(screen.getByRole('textbox', { name: /Shopify Location GID/ }), 'gid://shopify/Location/101');
    await userEvent.click(screen.getByRole('button', { name: 'Save outbound selection' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProvider');

    await userEvent.selectOptions(screen.getByLabelText('Provider'), 'kargonomi');
    expect(screen.getByLabelText('Warehouse ID')).toBeInTheDocument();
    await act(async () => pendingSave.resolve({ ...config(), outboundMethod: 'VENDOR_INTEGRATION',
      selectedIntegrationProvider: 'SOPYO', shopifyLocationGid: 'gid://shopify/Location/101' }));

    expect(screen.getByLabelText('Provider')).toHaveValue('kargonomi');
    expect(screen.getByLabelText('Warehouse ID')).toBeInTheDocument();
  });
  it('preserves configured Kargonomi without a new marker or clearing option', async () => {
    mount(config('kargonomi')); const provider = await screen.findByLabelText('Provider');
    expect(provider).toHaveValue('kargonomi'); expect(screen.getAllByRole('option', { name: 'Not configured' }).some(x => x.hasAttribute('disabled'))).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled()); expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProviderSelection');
  });
  it.each(['try_oto', 'navlungo', 'hepsijet'] as const)('preserves I03 historical %s identity, warehouse and metadata', async provider => {
    const c = config(provider); mount(c); expect(await screen.findByText(`Historical provider: ${provider}`)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled()); const p = mocks.save.mock.calls[0][1];
    expect(p).not.toHaveProperty('preferredProvider'); expect(p).not.toHaveProperty('preferredProviderSelection');
    expect(p).toMatchObject({ cargoIntegrationId: c.cargoIntegrationId, defaultWarehouseId: c.defaultWarehouseId,
      providerMetadata: c.providerMetadata, warehouses: [expect.objectContaining({ provider, warehouseId: '112668' })] });
  });
  it('keeps independent outbound configuration available without diagnostics', async () => {
    mocks.diagnostics.mockResolvedValue(null); mount();
    await userEvent.selectOptions(await screen.findByLabelText('Outbound method'), 'KARGONOMI');
    await userEvent.click(screen.getByRole('button', { name: 'Save outbound selection' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('vendor-a', expect.objectContaining({ outboundMethod: 'KARGONOMI' })));
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProvider');
  });
  it('blocks both controls and direct form submission without the response capability', async () => {
    const c = config(); delete (c as Partial<VendorShippingConfig>).providerSelectionContract; mount(c);
    expect(await screen.findByRole('button', { name: 'Save shipping config' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save outbound selection' })).toBeDisabled();
    fireEvent.submit(screen.getByRole('form', { name: 'Shipping provider configuration editor' }));
    await waitFor(() => expect(screen.getAllByText('Shipping configuration update unavailable. Reload after the backend update.').length).toBeGreaterThan(0));
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([
    ['shipping_provider_selection_confirmation_required', 'Reload shipping configuration and explicitly select the provider before saving.'],
    ['shipping_configuration_activation_pending', 'Unconfigured shipping setup is not active yet. Retry after the compatibility migration.'],
  ])('shows %s without retries, fallback or false success', async (code, message) => {
    mocks.save.mockRejectedValue(new ApiError(message, 'server', { status: 409, details: { code, message } })); mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Save shipping config' }));
    expect(await screen.findByText(message)).toBeInTheDocument(); expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Shipping provider configuration saved.')).not.toBeInTheDocument();
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProviderSelection');
  });
  it('waits for the current Vendor draft and ignores a delayed previous configuration', async () => {
    const view = mount(config()); await screen.findByLabelText('Provider');
    await userEvent.selectOptions(screen.getByLabelText('Provider'), 'kargonomi');
    view.switch(config(), 'vendor-b'); expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument();
    view.switch(config(null, 'vendor-b'), 'vendor-b'); expect(await screen.findByLabelText('Provider')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled()); expect(mocks.save.mock.calls[0][0]).toBe('vendor-b');
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('preferredProviderSelection');
  });
  it('ignores late save success after switching Vendor', async () => {
    const pending = deferred<VendorShippingConfig>(); const onSaved = vi.fn(); mocks.save.mockReturnValue(pending.promise);
    const view = mount(config(), onSaved); await userEvent.click(await screen.findByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1)); view.switch(config(null, 'vendor-b'), 'vendor-b');
    await act(async () => pending.resolve(config('kargonomi')));
    expect(onSaved).not.toHaveBeenCalled(); expect(await screen.findByLabelText('Provider')).toHaveValue('');
    expect(screen.queryByText('Shipping provider configuration saved.')).not.toBeInTheDocument();
  });
  it('does not let delayed previous diagnostics select a provider after Vendor switching', async () => {
    const pending = deferred<unknown>(); mocks.diagnostics.mockImplementation(({ vendorId }) => vendorId === 'vendor-a' ? pending.promise : Promise.resolve({ provider: 'kargonomi', providerSelected: false }));
    const view = mount(config()); await waitFor(() => expect(mocks.diagnostics).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'vendor-a' })));
    expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument();
    view.switch(config(null, 'vendor-b'), 'vendor-b');
    await act(async () => pending.resolve({ provider: 'kargonomi', providerSelected: true }));
    expect(await screen.findByLabelText('Provider')).toHaveValue('');
  });
  it('resets deliberate selection when the editor reopens', async () => {
    const view = mount(); await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'kargonomi'); view.unmount();
    mount(); expect(await screen.findByLabelText('Provider')).toHaveValue('');
  });
  it('retains existing warehouse save and sync controls', async () => {
    mount(config('kargonomi')); await userEvent.click(await screen.findByRole('button', { name: /Sync Kargonomi warehouse details/i }));
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledWith('vendor-a', '112668'));
    await userEvent.click(screen.getByRole('button', { name: 'Save shipping config' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('vendor-a', expect.objectContaining({ warehouses: [expect.objectContaining({ warehouseId: '112668', provider: 'kargonomi' })] })));
  });
});
