/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test('a notice stands at the bottom on the web and at the top on a phone', async ({ page }) => {
  // A wallet on another network than the page, so there is a switch to press and a notice to say how it went.
  await page.addInitScript(() => {
    const request = ({ method }: { method: string }) =>
      Promise.resolve(method === 'eth_chainId' ? '0x1' : [`0x${'a1'.repeat(20)}`]);
    Object.assign(window, {
      ethereum: { isMetaMask: true, request, on() {}, removeListener() {} },
    });
  });
  await page.goto('/swap');
  await page
    .getByRole('button', { name: /^Connect/ })
    .first()
    .click();
  await page.getByRole('dialog').getByText('MetaMask').first().click();
  await page.getByRole('button', { name: /^Switch/ }).click();

  const notice = page.locator('.toast').filter({ hasText: /switch/i });
  await expect(notice).toBeVisible();
  // The body, since the scrollbar takes its own width on the web.
  const { width, height } = await page.evaluate(() => ({
    width: document.body.getBoundingClientRect().width,
    height: innerHeight,
  }));
  const edges = async () => {
    const { x, y, width: w, height: h } = (await notice.boundingBox())!;
    return width > 860
      ? { right: Math.round(width - x - w), bottom: Math.round(height - y - h) }
      : { left: Math.round(x), top: Math.round(y) };
  };
  await expect.poll(edges).toEqual(width > 860 ? { right: 16, bottom: 56 } : { left: 12, top: 12 });
});
