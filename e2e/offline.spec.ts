import { expect, test } from '@playwright/test';

// The installed web app (iPhone Home Screen) against the real production build, with its service worker.
test.use({ baseURL: 'http://localhost:5198', ...{ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });

test('once installed, every page opens with no connection, even ones never visited', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem('aufwind.tourDone', '1'));
  await page.goto('/');
  // Wait until the service worker has stored the app and controls the page.
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready) && !!navigator.serviceWorker.controller, null, { timeout: 30_000 }).catch(async () => { await page.reload(); });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
  const stored = await page.evaluate(async () => { const keys = await caches.keys(); const c = await caches.open(keys.find((k) => k.startsWith('aufwind-'))!); return { name: keys.join(','), count: (await c.keys()).length }; });
  expect(stored.name).toMatch(/aufwind-\d+\.\d+\.\d+/);
  expect(stored.count).toBeGreaterThan(40);

  await context.setOffline(true);
  // Pages whose code is loaded on demand and weren't opened before going offline.
  for (const path of ['/weak-spots', '/coach', '/reports/spending', '/settings', '/transactions']) {
    await page.goto(path);
    await expect(page.locator('h1').first(), path).toBeVisible();
  }
  expect(errors.filter((e) => !/fetch|network|Failed to load/i.test(e))).toEqual([]);
  await context.setOffline(false);
});
