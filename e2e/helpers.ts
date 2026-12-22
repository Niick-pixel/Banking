import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

/** The fixtures are dated in 2026, so the browser's clock is too. */
export const TODAY = new Date('2026-12-20T10:00:00');

/** Open the app with an empty database, skip the tour, and fill it with the fictional fixtures. */
export async function openSeeded(page: Page, opts: { history?: boolean } = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.clock.install({ time: TODAY });
  await page.addInitScript(() => localStorage.setItem('aufwind.tourDone', '1'));
  await page.goto('/');
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount);
  await page.evaluate(`(${readFileSync(new URL('./fixtures/seed.js', import.meta.url), 'utf8')})()`);
  if (opts.history) await page.evaluate(readFileSync(new URL('./fixtures/history.js', import.meta.url), 'utf8'));
  await page.goto('/');
  await expect(page.locator('.page-head h1, h1').first()).toBeVisible();
  return errors;
}
