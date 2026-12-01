import { expect, test } from './fixtures/browser-egress-guard';

test.describe('I09 browser label opening', () => {
  test('opens a URL label after an asynchronous same-origin read', async ({ page }) => {
    await page.goto('/login');
    await page.evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'Open test URL label';
      button.onclick = async () => {
        await fetch('/404.html');
        const { openShipmentLabel } = await import('/src/lib/shipmentLabelOpening.ts');
        openShipmentLabel('/404.html');
      };
      document.body.append(button);
    });
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Open test URL label' }).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(/\/404\.html$/);
    await popup.close();
  });

  test('opens PDF data through an object URL after an asynchronous read', async ({ page }) => {
    await page.goto('/login');
    await page.evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'Open test PDF label';
      button.onclick = async () => {
        await fetch('/404.html');
        const { openShipmentLabel } = await import('/src/lib/shipmentLabelOpening.ts');
        openShipmentLabel(btoa('%PDF-1.4 synthetic browser fixture'));
      };
      document.body.append(button);
    });
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Open test PDF label' }).click();
    const popup = await popupPromise;
    // Headless Chromium opens the popup, but its built-in PDF viewer may retain about:blank.
    expect(await popup.evaluate(() => window.opener)).toBeNull();
    await popup.close();
  });
});
