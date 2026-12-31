/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

const word = (n: number | bigint) => n.toString(16).padStart(64, '0');

/** What the multicall contract answers to `calls` balance questions: the same small amount for each. */
function balances(calls: number) {
  const at = Array.from({ length: calls }, (_, i) => word(calls * 32 + i * 128));
  const each = word(1) + word(0x40) + word(32) + word(10n ** 15n);
  return `0x${word(0x20)}${word(calls)}${at.join('')}${each.repeat(calls)}`;
}

/** A lost connection used to end in an error notice that asked for a reload. The page has to come back by itself. */
test('the portfolio fills in by itself when the networks answer again', async ({ page }) => {
  await page.addInitScript(() => {
    const request = ({ method }: { method: string }) =>
      Promise.resolve(method === 'eth_chainId' ? '0x1237' : [`0x${'a1'.repeat(20)}`]);
    Object.assign(window, {
      ethereum: { isMetaMask: true, request, on() {}, removeListener() {} },
    });
  });
  let down = true;
  await page.route(/^https:\/\//, (route) => {
    const data = route.request().postData();
    if (down || !data) return route.abort();
    const { id, method, params } = JSON.parse(data) as {
      id: number;
      method: string;
      params: [{ data: string }];
    };
    if (method !== 'eth_call') return route.abort();
    const calls = parseInt(params[0].data.slice(10 + 64, 10 + 128), 16);
    return route.fulfill({ json: { jsonrpc: '2.0', id, result: balances(calls) } });
  });

  await page.goto('/portfolio');
  await page
    .getByRole('button', { name: /^Connect/ })
    .first()
    .click();
  await page.getByRole('dialog').getByText('MetaMask').first().click();

  const note = page.locator('.pfd__silent');
  await expect(note).toHaveText(/^No network is answering\./);
  await expect(page.getByText(/Reload the page|Could not read/)).toHaveCount(0);

  down = false;
  await expect(note).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.pfd__tokens .pfd__row').first()).toContainText('ETH');
});

/** A reload used to draw the page of a visitor without a wallet first, then the real one over it. */
test('a reload never shows the page of a visitor without a wallet', async ({ page }) => {
  await page.addInitScript(() => {
    const provider = {
      request: ({ method }: { method: string }) =>
        Promise.resolve(method === 'eth_chainId' ? '0x1237' : [`0x${'a1'.repeat(20)}`]),
      on() {},
      removeListener() {},
    };
    const info = { uuid: '1', name: 'Test wallet', icon: '', rdns: 'test.wallet' };
    const tell = () =>
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }),
      );
    window.addEventListener('eip6963:requestProvider', tell);
    const seen = new Set<string>();
    Object.assign(window, { guestSeen: seen });
    const look = () => {
      if (document.querySelector('.pfd__avatar--demo')) seen.add('sample wallet');
      for (const b of document.querySelectorAll('button'))
        if (/^Connect/.test(b.textContent ?? '')) seen.add(b.textContent);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.route(/^https:\/\//, (route) => route.abort());
  const guestSeen = () =>
    page.evaluate(() => [...(window as unknown as { guestSeen: Set<string> }).guestSeen]);

  await page.goto('/portfolio');
  await page
    .getByRole('button', { name: /^Connect/ })
    .first()
    .click();
  await page.getByRole('dialog').getByText('Test wallet').first().click();
  await expect(page.locator('.pfd__addr')).toHaveText('Show Moor address');
  expect(await guestSeen()).toContain('sample wallet');

  for (const path of ['/portfolio', '/swap']) {
    await page.goto(path);
    await expect(page.locator('.wface__addr')).toHaveText(/^0xa1a1/i);
    expect(await guestSeen()).toEqual([]);
  }
});
