/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

// Chain reads and the price feed are blocked, so the test needs no network and shows how the app behaves offline.
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort());
});

test('a chain without a pool shows every screen, each leading to Connect wallet, with no errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  await page.goto('/swap');

  await expect(page.getByText('Not available on this chain yet')).toHaveCount(0);
  for (const name of ['Swap', 'Send', 'Withdraw']) {
    await page.getByRole('tab', { name }).click();
    const connect = page.getByRole('tabpanel').getByRole('button', { name: 'Connect wallet' });
    // The outgoing panel stays in the DOM while it animates out.
    await expect(connect).toHaveCount(1);
    await expect(connect).toBeEnabled();
  }
  const support = page.getByRole('contentinfo').getByRole('link', { name: /Support/ });
  // A phone keeps nothing below the trade card; the footer links move to the menu sheet there.
  if ((page.viewportSize()?.width ?? 0) > 520) await expect(support).toBeVisible();
  else await expect(support).toBeHidden();
  await expect(page.getByRole('switch', { name: /mode/i })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Limit' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('the home page says what Moor is in two lines and ends under one rule from edge to edge', async ({
  page,
}) => {
  await page.goto('/');
  const foot = page.locator('.home-footer');
  const line = foot.getByText('Hold, trade and swap assets');
  await line.scrollIntoViewIfNeeded();
  const lines = await line.evaluate(
    (p) => p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight),
  );
  expect(Math.round(lines)).toBe(2);
  const bar = foot.locator('.home-footer__bar');
  await expect(bar).toHaveCSS('border-top-width', '1px');
  await expect(bar).toHaveCSS('border-bottom-width', '0px');
  const [ruled, whole] = await bar.evaluate((el) => [
    el.getBoundingClientRect().width,
    document.body.getBoundingClientRect().width,
  ]);
  expect(ruled).toBe(whole);
  await expect(bar.getByRole('link', { name: 'support@moor.cash' })).toHaveAttribute(
    'href',
    'mailto:support@moor.cash',
  );
  // One row on a phone too, from one edge of the text to the other.
  const [copyright, mail, wrap] = await bar.evaluate((el) =>
    [el.querySelector('span')!, el.querySelector('a')!, el.firstElementChild!].map((part) => {
      const { top, right } = part.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(part).paddingRight);
      return { top: Math.round(top), right: Math.round(right - pad) };
    }),
  );
  expect(mail!.top).toBe(copyright!.top);
  expect(mail!.right).toBe(wrap!.right);
  // The bar at the top hides what scrolls under it.
  const under = await page
    .locator('header.top')
    .evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
  expect(under).toMatch(/^rgb\(/);
  await expect(foot.getByRole('link', { name: /^Network/ })).toHaveCount(0);
});

test('the local test chain is not offered in a production build', async ({ page }) => {
  await page.goto('/swap');
  await page.getByRole('tab', { name: 'Swap' }).click();
  await page.getByRole('button', { name: /^Sell token:/ }).click();
  await page.getByRole('button', { name: /^Network:/ }).click();
  const networks = page.getByRole('group', { name: 'Network' });
  await expect(networks.getByRole('button', { name: 'Ethereum' })).toBeVisible();
  await expect(networks.getByRole('button', { name: /Avalanche/ })).toHaveCount(0);
  await expect(page.getByText('Local test chain')).toHaveCount(0);
});

test('a sheet opened by a tap that focused nothing, as in Safari, leaves the skip link hidden', async ({
  page,
}, { project }) => {
  test.skip(project.name !== 'phone');
  await page.goto('/swap');
  const more = page.getByRole('button', { name: 'More', exact: true });
  await expect(more).toBeVisible();
  await more.evaluate((button: HTMLElement) => button.click());
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: 'Private Swap' }).click();
  await expect(menu).toBeHidden();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).not.toBeFocused();
  await expect(skip).not.toBeInViewport();
  // Safari shows what waits above the page when it is pulled down.
  await expect(skip).toHaveCSS('opacity', '0');
  await page.keyboard.press('Tab');
  await expect(skip).toBeInViewport();
  await expect(skip).toHaveCSS('opacity', '1');
});

test('the portfolio boxes stand on two columns and end level in each row', async ({ page }, {
  project,
}) => {
  test.skip(project.name === 'phone');
  // A card below the window waits 12px lower until it is scrolled to; without motion they all stand in place.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.goto('/portfolio');
  await expect(page.locator('.pfd__tokens .pfd__row').first()).toBeVisible();
  const box = async (name: string) => {
    const { x, y, width, height } = (await page.locator(name).boundingBox())!;
    return { left: Math.round(x), right: Math.round(x + width), end: Math.round(y + height) };
  };
  const [sides, perf, tokens, recent] = await Promise.all(
    ['.pfd__sides', '.pfd__perf', '.pfd__tokens', '.pfd__recent'].map(box),
  );
  expect([tokens!.left, tokens!.right]).toEqual([sides!.left, sides!.right]);
  expect([recent!.left, recent!.right]).toEqual([perf!.left, perf!.right]);
  expect([perf!.end, recent!.end]).toEqual([sides!.end, tokens!.end]);
});
