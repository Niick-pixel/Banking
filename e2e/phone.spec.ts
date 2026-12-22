import { expect, test } from '@playwright/test';
import { openSeeded } from './helpers';

// iPhone-sized, touch: the Home Screen app.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('on a phone, Add a movement fills the screen edge to edge, with nothing showing through', async ({ page }) => {
  await openSeeded(page);
  await expect(page.locator('.tabbar')).toBeVisible();
  await expect(page.locator('.tabbar')).toContainText('Plan');
  await page.locator('.fab-mobile').click();
  const sheet = page.locator('.sheet').first();
  await expect(sheet).toBeAttached();
  // Layout box (offsetLeft/Width ignore the opening animation's transform, which the test's frozen clock holds).
  const box = await sheet.evaluate((e: HTMLElement) => ({ x: e.offsetLeft, width: e.offsetWidth }));
  expect(box).toEqual({ x: 0, width: 390 }); // the same on both sides
  // The bottom bar, the + and the bell stay underneath while it's open.
  for (const sel of ['.tabbar', '.fab-mobile', '.topbar-tools']) expect(await page.locator(sel).first().evaluate((e) => getComputedStyle(e).visibility), sel).toBe('hidden');
  // The three day choices fit, none cut short.
  for (const day of ['Today', 'Yesterday', '2 days ago']) {
    const chip = page.locator('.qa-strip').getByText(day, { exact: true });
    expect(await chip.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), day).toBe(true);
  }
  // What's still to answer is readable in full, not cut with "…".
  const status = page.locator('.sheet-foot .status');
  expect(await status.evaluate((e) => getComputedStyle(e).whiteSpace)).toBe('normal');
  await page.keyboard.press('Escape');
  await expect(page.locator('.tabbar')).toBeVisible();
});
