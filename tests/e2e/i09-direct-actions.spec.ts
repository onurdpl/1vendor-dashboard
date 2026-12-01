import { expect, test, type Page } from './fixtures/browser-egress-guard';

async function loginVendor(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('vendor-b@demo.com');
  await page.getByLabel('Password').fill('demo123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('VendorOps')).toBeVisible();
}

async function installListFixture(page: Page, mode: 'create' | 'open' | 'missing') {
  await page.evaluate(async (mode) => {
    const services = (await import('/src/services/runtime-services.ts')).runtimeServices as any;
    const originalList = services.orders.list.bind(services.orders);
    const originalDetail = services.orders.detail.bind(services.orders);
    const originalCreate = services.orders.createShipmentExecution.bind(services.orders);
    const available = { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' };
    services.orders.list = async (...args: unknown[]) => (await originalList(...args)).map((row: any) => {
      if (String(row.sourceShopifyOrderNumber).replace('#', '') !== '2001') return row;
      const current = mode === 'open' ? { id: 'browser-execution-2001', provider: 'kargonomi', shipmentStatus: 'created', hasLabel: true } : null;
      return { ...row, outboundMethodSnapshot: 'KARGONOMI',
        shipmentActionEvidence: row.shipmentActionEvidence?.allocationExecutionEvidence === 'present'
          ? row.shipmentActionEvidence : {
            allocationExecutionEvidence: current ? 'present' : 'absent', currentVendorExecution: current,
            newOutboundEligibility: current ? { assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY',
              coverage: 'outside_approved_policy', evidence: 'complete' } : available,
          } };
    });
    services.orders.detail = async (...args: unknown[]) => {
      const detail = await originalDetail(...args);
      if (String(detail.sourceShopifyOrderNumber).replace('#', '') !== '2001') return detail;
      return { ...detail, outboundMethodSnapshot: 'KARGONOMI', newOutboundEligibility: available,
        ...(mode === 'open' ? { shipmentExecution: { id: 'browser-execution-2001', allocationId: detail.id,
          vendorId: detail.assignedVendorId, provider: 'kargonomi', shipmentStatus: 'created', labelUrl: '/404.html' } } : {}),
      };
    };
    if (mode === 'missing') {
      let first = true;
      services.orders.createShipmentExecution = async (...args: unknown[]) => {
        if (first) {
          first = false;
          throw new Error('Missing required shipment customer fields: customer.phone');
        }
        return originalCreate(...args);
      };
    }
  }, mode);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
}

test.describe('I09 direct Orders actions with isolated browser fixtures', () => {
  test('creates directly in the panel-free list and shows equal stacked actions', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await loginVendor(page);
    await installListFixture(page, 'create');
    const create = page.getByRole('button', { name: 'Create Label for #2001', exact: true });
    await expect(create).toBeVisible();
    const actions = create.locator('..');
    await expect(actions.getByRole('link', { name: 'Open detail' })).toBeVisible();
    await expect(page.locator('.orders-control-center .op-side-panel')).toHaveCount(0);
    const first = await create.boundingBox();
    const second = await actions.getByRole('link', { name: 'Open detail' }).boundingBox();
    expect(first?.width).toBe(second?.width);
    expect((first?.y ?? 0) < (second?.y ?? 0)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('create-panel-free.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await create.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('narrow-create.png'), fullPage: true });
    await page.setViewportSize({ width: 1680, height: 1000 });
    await create.click();
    await expect(page.getByText('Shipment was created. Label is still processing.')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('created-no-label.png'), fullPage: true });
  });

  test('opens the exact existing label after an asynchronous Detail read', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await loginVendor(page);
    await installListFixture(page, 'open');
    const open = page.getByRole('button', { name: 'Open Label for #2001', exact: true });
    await expect(open).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('open-label.png'), fullPage: true });
    const popupPromise = page.waitForEvent('popup');
    await open.click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(/\/404\.html$/);
    await popup.close();
  });

  test('opens a label returned by asynchronous creation', async ({ page }) => {
    await loginVendor(page);
    await installListFixture(page, 'create');
    await page.evaluate(async () => {
      const services = (await import('/src/services/runtime-services.ts')).runtimeServices as any;
      services.orders.createShipmentExecution = async (allocationId: string, vendorId: string) => {
        await fetch('/404.html');
        return { id: 'browser-created-label', allocationId, vendorId, provider: 'kargonomi',
          shipmentStatus: 'created', labelUrl: '/404.html' };
      };
    });
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Create Label for #2001', exact: true }).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(/\/404\.html$/);
    await expect(page.getByText('Shipment label created and opened.')).toBeVisible();
    await popup.close();
  });

  test('reports a technical popup failure without creating another shipment', async ({ page }) => {
    await loginVendor(page);
    await installListFixture(page, 'open');
    await page.evaluate(async () => {
      const services = (await import('/src/services/runtime-services.ts')).runtimeServices as any;
      (window as any).open = () => { throw new Error('simulated popup failure'); };
      (window as any).__i09CreateCount = 0;
      services.orders.createShipmentExecution = async () => {
        (window as any).__i09CreateCount += 1;
        throw new Error('Unexpected create');
      };
    });
    await page.getByRole('button', { name: 'Open Label for #2001', exact: true }).click();
    await expect(page.getByText('Shipment label could not be opened.')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__i09CreateCount)).toBe(0);
  });

  test('deduplicates a pending create and ignores its result after the row is filtered out', async ({ page }) => {
    await loginVendor(page);
    await installListFixture(page, 'create');
    await page.evaluate(async () => {
      const services = (await import('/src/services/runtime-services.ts')).runtimeServices as any;
      (window as any).__i09CreateCount = 0;
      services.orders.createShipmentExecution = async (allocationId: string, vendorId: string) => {
        (window as any).__i09CreateCount += 1;
        return new Promise((resolve) => {
          (window as any).__i09ReleaseCreate = () => resolve({ id: 'late-execution', allocationId, vendorId,
            provider: 'kargonomi', shipmentStatus: 'created', labelUrl: '/404.html' });
        });
      };
    });
    let popupCount = 0;
    page.on('popup', () => { popupCount += 1; });
    const create = page.getByRole('button', { name: 'Create Label for #2001', exact: true });
    await create.click();
    await expect(create).toBeDisabled();
    expect(await page.evaluate(() => (window as any).__i09CreateCount)).toBe(1);
    await page.getByPlaceholder('Search order, customer, tracking, carrier...').fill('does not match any order');
    await expect(create).toHaveCount(0);
    await page.evaluate(() => (window as any).__i09ReleaseCreate());
    await page.getByPlaceholder('Search order, customer, tracking, carrier...').fill('');
    await expect(create).toBeVisible();
    expect(await page.evaluate(() => (window as any).__i09CreateCount)).toBe(1);
    expect(popupCount).toBe(0);
    await expect(page.getByText('Shipment label opened.')).toHaveCount(0);
  });

  test('continues missing fields in Detail and submits only after explicit correction', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await loginVendor(page);
    await installListFixture(page, 'missing');
    await page.getByRole('button', { name: 'Create Label for #2001', exact: true }).click();
    const complete = page.getByRole('link', { name: 'Complete Details' });
    await expect(complete).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('complete-details.png'), fullPage: true });
    await page.evaluate(async () => {
      const services = (await import('/src/services/runtime-services.ts')).runtimeServices as any;
      const config = (await import('/src/config/runtime.ts')).runtimeConfig as any;
      const [returns, finance, tickets] = await Promise.all([
        services.returns.list(), services.finance.dashboard(), services.support.listVendor(),
      ]);
      services.returns.list = async () => returns;
      services.finance.dashboard = async () => finance;
      services.support.listVendor = async () => tickets;
      (window as any).__i09DetailSubmissions = [];
      services.orders.createShipmentExecution = async (allocationId: string, vendorId: string, options: any) => {
        (window as any).__i09DetailSubmissions.push({ allocationId, vendorId, overrides: options?.customerOverrides });
        return { id: 'browser-created-2001', allocationId, vendorId, provider: 'kargonomi', shipmentStatus: 'created', labelUrl: null };
      };
      // The old panel primed this Detail cache. A panel-free route needs its own
      // authorized mock Detail read while the fixture enables the real-only form.
      const detail = await services.orders.detail('ORD-B-2001', 'demo-vendor-b');
      services.orders.detail = async () => detail;
      config.apiMode = 'real';
    });
    await complete.click();
    await expect(page).toHaveURL(/\/orders\//);
    await expect(page.getByRole('heading', { name: 'Order #2001' })).toBeVisible();
    await expect(page.getByText('Complete shipment-only fields', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__i09DetailSubmissions)).toEqual([]);
    await page.getByRole('textbox', { name: 'Phone *' }).fill('5551234567');
    await page.getByRole('button', { name: 'Create shipment with completed fields' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__i09DetailSubmissions)).toHaveLength(1);
  });

  test('keeps older-backend evidence at Open detail and fits narrow overflow', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await loginVendor(page);
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Create Label for/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open detail' }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('open-detail-only.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Open detail' }).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('narrow.png'), fullPage: true });
  });
});
