import { defineConfig, devices } from '@playwright/test';

// The original 63 cases contain two different frontend transport contracts.
// Each server is owned by this invocation; neither mode may reuse another app.
export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: '**/*.real.spec.ts',
  timeout: 45_000,
  expect: { timeout: 7_500 },
  fullyParallel: false,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    serviceWorkers: 'block',
    ...(process.env.BROWSER_SMOKE_DOCKER_MOCK === '1' ? { launchOptions: { chromiumSandbox: true } } : {}),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'VITE_API_MODE=mock npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'VITE_API_MODE=real VITE_API_BASE_URL=/api npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    {
      name: 'mock',
      testIgnore: ['**/*.real.spec.ts', '**/finance-overview.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5173' },
    },
    {
      name: 'guarded-http',
      testMatch: '**/finance-overview.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5174' },
    },
  ],
});
