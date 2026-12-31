import { expect, test } from '@playwright/test';
import { openSeeded } from './helpers';

test('every page opens without an error', async ({ page }) => {
  const errors = await openSeeded(page);
  const paths: string[] = await page.evaluate((mod) => import(mod).then((m) => m.ALL_PAGES.map((p: { to: string }) => p.to)), '/src/app/nav.ts');
  expect(paths.length).toBeGreaterThan(30);
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator('h1').first(), path).toBeVisible();
    await expect(page.getByText(/Something went wrong/i), path).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('Quick add saves a purchase and every screen sees it', async ({ page }) => {
  const errors = await openSeeded(page);
  const before: number = await page.evaluate((mod) => import(mod).then(({ db }) => db.transactions.count()), '/src/db/db.ts');
  await page.getByRole('button', { name: /Add a movement/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('radio', { name: /^Spent/ }).click(); // the date opens once you've said what kind of movement it is
  // The date is a question you always answer; its chips pulse until you do, so don't wait for them to stand still.
  await dlg.getByRole('radio', { name: /^Today/ }).click({ force: true });
  await dlg.locator('#qa-amount').fill('12,500');
  await dlg.locator('#qa-desc').fill('Test café purchase');
  await dlg.getByRole('radio', { name: /^Food \/ Dining out/ }).first().click();
  await dlg.getByRole('radio', { name: /^Everyday/ }).click();
  await expect(dlg.getByRole('status')).not.toContainText('Still to answer');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dlg).toBeHidden();

  const saved = await page.evaluate((mod) => import(mod).then(async ({ db }) => ({ count: await db.transactions.count(), t: (await db.transactions.toArray()).find((x: { description: string }) => x.description === 'Test café purchase') })), '/src/db/db.ts');
  expect(saved.count).toBe(before + 1);
  expect(saved.t).toMatchObject({ kind: 'expense', amount: 1_250_000, categoryId: 'food', from: { accountId: 'chk' }, date: '2026-12-20' });

  await page.goto('/transactions');
  await page.getByRole('searchbox').fill('café purchase');
  await expect(page.locator('.tx-row')).toHaveCount(1);
  await expect(page.locator('.tx-row').first()).toContainText('12,500');
  expect(errors).toEqual([]);
});

test('the Coach answers from the background worker and follows its switch', async ({ page }) => {
  const errors = await openSeeded(page);
  await page.goto('/coach');
  await expect(page.locator('.insight').first()).toBeVisible();
  // The inbox is a deck (v0.60): one alert at a time, with "1 of N" above it.
  await expect(page.locator('.coach-deck .insight')).toHaveCount(1);
  const total = async () => Number((await page.locator('.coach-deck-bar').innerText()).match(/of (\d+)/)?.[1] ?? 0);
  const shown = await total();
  expect(shown).toBeGreaterThan(3);
  // ‹ › look ahead without dismissing; dismissing brings the next one in.
  const first = await page.locator('.coach-deck .insight-title').innerText();
  await page.getByRole('button', { name: 'Next alert (keeps this one)' }).click();
  await expect(page.locator('.coach-deck .insight-title')).not.toHaveText(first);
  await page.getByRole('button', { name: 'Previous alert' }).click();
  await expect(page.locator('.coach-deck .insight-title')).toHaveText(first);
  const setEnabled = (on: boolean) => page.evaluate(async ({ on, dbMod, prefsMod }) => {
    const { db } = await import(dbMod); const { PREF_DEFAULTS } = await import(prefsMod);
    const r = await db.prefs.get('coach');
    await db.prefs.put({ id: 'coach', value: { ...(r?.value ?? PREF_DEFAULTS.coach), enabled: on }, updatedAt: Date.now() });
  }, { on, dbMod: '/src/db/db.ts', prefsMod: '/src/domain/prefs.ts' });
  await setEnabled(false);
  await expect(page.locator('.insight')).toHaveCount(0);
  await expect(page.getByText(/Coach is off/i)).toBeVisible();
  await setEnabled(true);
  await expect(page.locator('.coach-deck .insight')).toHaveCount(1);
  await expect.poll(total).toBe(shown);
  expect(errors).toEqual([]);
});

test('ten years of history: Transactions draws months as you scroll', async ({ page }) => {
  const errors = await openSeeded(page, { history: true });
  await page.goto('/transactions');
  const months = page.locator('.scroll-box > section.glass');
  // About 150 rows first, counted in rows: busy months mean fewer months (never more than six).
  await expect.poll(() => months.count()).toBeGreaterThanOrEqual(1);
  const first = await months.count();
  expect(first).toBeLessThanOrEqual(6);
  await expect(page.locator('.more-on-scroll button')).toContainText(/Show \d+ more month/);
  const box = page.locator('.scroll-box');
  // Scroll to the end a few times: each time about as many again are drawn.
  for (let i = 0; i < 24 && (await months.count()) < 16; i++) { await box.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(400); }
  await expect.poll(() => months.count()).toBeGreaterThanOrEqual(16);
  const deep = await months.count();
  // A new search draws from the newest months again. (Short results may fill the screen, so a few more can be drawn at once.)
  await page.getByRole('searchbox').fill('SHOP 7');
  await expect.poll(() => months.count()).toBeLessThanOrEqual(12);
  expect(await months.count()).toBeLessThan(deep);
  expect(errors).toEqual([]);
});
