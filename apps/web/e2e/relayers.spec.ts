import { expect, test } from '@playwright/test';

// The production build sets no registry address: the relayer pages keep their layout and say plainly that nothing is live yet.
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort());
});

test('the relayer pages keep their layout before launch, list no relayer and fit the screen', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });

  await page.goto('/relayers');
  await expect(page.getByRole('heading', { level: 1, name: 'Relayer Agent' })).toBeVisible();
  await expect(page.getByText(/The relayer registry isn’t deployed yet/)).toBeVisible();
  await expect(page.getByText('No relayers registered yet')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How it will work' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Read how relayers work/ })).toBeVisible();
  // Only the labelled example, never a real-looking row.
  await expect(page.locator('.rl-rows .rl-row')).toHaveCount(0);
  await expect(page.locator('.rl-row--example')).toHaveCount(1);

  await page.goto('/relayers/0x0000000000000000000000000000000000000001');
  await expect(page.getByText(/can’t be looked up until the registry is live/)).toBeVisible();

  // An element too wide for a phone stretches main past the viewport.
  const main = await page.locator('main').boundingBox();
  expect(main!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(errors).toEqual([]);
});
