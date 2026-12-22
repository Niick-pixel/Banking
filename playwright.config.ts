import { defineConfig, devices } from '@playwright/test';

// Click-through tests: the real app in a real browser, filled with fictional data (e2e/fixtures).
// Most run against the dev server, because the fixtures write through the app's own modules. offline.spec.ts
// runs against the production build (`vite build` first), because only that has the service worker.
const PORT = 5199;
export const PREVIEW_PORT = 5198;
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure', ...devices['Desktop Chrome'], viewport: { width: 1400, height: 860 } },
  webServer: [
    { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 120_000 },
    { command: `npx vite preview --port ${PREVIEW_PORT} --strictPort`, url: `http://localhost:${PREVIEW_PORT}`, reuseExistingServer: !process.env.CI, timeout: 60_000 },
  ],
});
