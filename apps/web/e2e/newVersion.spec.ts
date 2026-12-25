/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

const NEXT = '/assets/next/index-next.js';

/** Opens a page, then puts a newer version on the server: its page names another entry script. */
async function openThenRelease(page: Page, path: string) {
  await page.addInitScript(() => localStorage.setItem('moor.intro.seen', '1'));
  await page.clock.install();
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.route('**/', (route) =>
    route.request().resourceType() === 'fetch'
      ? route.fulfill({
          contentType: 'text/html',
          body: `<script type="module" src="${NEXT}"></script>`,
        })
      : route.continue(),
  );
  await page.route(`**${NEXT}`, (route) => route.fulfill({ contentType: 'text/javascript' }));
  await page.goto(path);
  await expect(page.locator('#main')).toBeVisible();
  await page.evaluate(() => Object.assign(window, { older: true }));
}

/** Time passes with nobody at the page. */
async function leaveAlone(page: Page, minutes: number) {
  for (let i = 0; i < minutes; i++) {
    await page.clock.fastForward(60_000);
    await page.waitForTimeout(60);
  }
}
/** A page in the middle of its move cannot answer. */
const isOlder = (page: Page) => page.evaluate(() => 'older' in window).catch(() => true);

/** Leaves the page alone until it has moved over. A busy machine answers late, so it gets more minutes than it needs. */
const movesOver = (page: Page) =>
  expect
    .poll(
      async () => {
        await page.clock.fastForward(60_000);
        return isOlder(page);
      },
      { intervals: [60], timeout: 20_000 },
    )
    .toBe(false);

test('a tab left open moves to a new version by itself, once, and keeps its place', async ({
  page,
}) => {
  await openThenRelease(page, '/swap');
  await page.getByRole('tab', { name: 'Swap' }).click();
  await movesOver(page);
  await expect(page.getByRole('tab', { name: 'Swap' })).toHaveAttribute('aria-selected', 'true');

  // The server still names the other version, as one that is behind would. The tab stays where it is.
  await page.evaluate(() => Object.assign(window, { older: true }));
  await leaveAlone(page, 15);
  expect(await isOlder(page)).toBe(true);

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Deposit' })).toHaveAttribute('aria-selected', 'true');
});

test('a typed amount keeps the tab as it is until it is gone', async ({ page }) => {
  await openThenRelease(page, '/swap');
  await page.getByRole('tab', { name: 'Swap' }).click();
  await page.locator('#panel input').first().fill('12.5');
  await leaveAlone(page, 15);
  expect(await isOlder(page)).toBe(true);

  // Still typed, only out of sight.
  await page.getByRole('tab', { name: 'Deposit' }).click();
  await leaveAlone(page, 5);
  expect(await isOlder(page)).toBe(true);

  await page.getByRole('tab', { name: 'Swap' }).click();
  await page.locator('#panel input').first().fill('');
  await movesOver(page);
});

test('an open dialog keeps the tab as it is', async ({ page }) => {
  await openThenRelease(page, '/swap');
  await page
    .getByRole('button', { name: /^Connect/ })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await leaveAlone(page, 15);
  expect(await isOlder(page)).toBe(true);
});

for (const path of ['/', '/portfolio', '/docs/faq', '/vote', '/relayers'])
  test(`${path} has nothing on it that would hold a new version back`, async ({ page }) => {
    await openThenRelease(page, path);
    await movesOver(page);
  });
