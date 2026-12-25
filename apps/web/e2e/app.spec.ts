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
  await page.keyboard.press('Tab');
  await expect(skip).toBeInViewport();
});
