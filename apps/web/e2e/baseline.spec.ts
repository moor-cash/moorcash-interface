/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { expect, test, type Page } from '@playwright/test';

/**
 * Figures and words on one line must stand on one baseline. The pages are measured with the app's own font and with
 * the system font a visitor sees when it does not load, since each font has its own metrics.
 */
const PAGES: { path: string; tab?: string; shows: string }[] = [
  { path: '/portfolio', shows: '.pfd__pnl' },
  { path: '/portfolio', tab: 'Tokens', shows: '.pfd__table--full .pfd__row' },
  { path: '/portfolio', tab: 'Activity', shows: '.pfd__table--acts .pfd__row' },
  { path: '/swap', shows: '#panel' },
  { path: '/vote', shows: '.vhead__title' },
  { path: '/relayers', shows: '.vhead__title' },
  { path: '/docs/sdk', shows: '.md-code' },
  { path: '/docs/run-a-relayer', shows: '.md-code' },
];

/** Two texts this far apart were meant to share a line and miss it; further apart, they sit on lines of their own. */
const DRIFT = { from: 0.6, to: 2.5 };

const driftOn = (page: Page) =>
  page.evaluate(({ from, to }) => {
    type Text = {
      el: Element;
      text: string;
      size: number;
      base: number;
      left: number;
      right: number;
    };
    const ctx = document.createElement('canvas').getContext('2d')!;
    // A line's baseline from its box: the font's own height sits in the middle of it.
    const baseline = (style: CSSStyleDeclaration, box: DOMRect) => {
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('0');
      return box.top + (box.height - up - down) / 2 + up;
    };
    const add = (into: Text[], el: Element, text: string, box: DOMRect) => {
      const style = getComputedStyle(el);
      const { left, right } = box;
      into.push({
        el,
        text,
        size: parseFloat(style.fontSize),
        base: baseline(style, box),
        left,
        right,
      });
    };

    const texts: Text[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement!;
      const text = node.textContent!.trim();
      if (!text || el.closest('[class*="sr-only"], script, style, svg')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 1);
      if (lines.length === 1) add(texts, el, text.slice(0, 24), lines[0]!);
    }
    // A rolling figure draws its glyphs from attributes, so each one is measured by its box.
    for (const glyph of document.querySelectorAll('.roll__col, .roll__sym'))
      if (glyph.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        add(texts, glyph, glyph.getAttribute('data-c')!, glyph.getBoundingClientRect());

    const off = new Set<string>();
    texts.forEach((a, i) => {
      for (const b of texts.slice(i + 1)) {
        const drift = Math.abs(a.base - b.base);
        if (drift < from || drift > to || Math.abs(a.size - b.size) > 0.6) continue;
        if (Math.min(a.right, b.right) > Math.max(a.left, b.left)) continue;
        let row: Element | null = a.el;
        while (row && !row.contains(b.el)) row = row.parentElement;
        if (!row || row.getBoundingClientRect().height > 90) continue;
        off.add(`"${a.text}" and "${b.text}" are ${drift.toFixed(1)}px apart in .${row.className}`);
      }
    });
    return [...off].slice(0, 10);
  }, DRIFT);

for (const font of ['the app font', 'the system font'] as const) {
  test(`text on one line shares one baseline, with ${font}`, async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
    if (font === 'the system font') await page.route(/\.woff2/, (route) => route.abort());
    for (const { path, tab, shows } of PAGES) {
      await page.goto(path);
      if (tab) await page.getByRole('tab', { name: tab, exact: true }).click();
      // The page's own code and fonts come after the load event; until then there is nothing to measure.
      await expect(page.locator(shows).first()).toBeVisible();
      await expect(page.locator('html')).not.toHaveClass(/fonts-pending/);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('.roll[data-rolling]')).toHaveCount(0);
      await expect.poll(() => driftOn(page), { message: `${path} ${tab ?? ''}` }).toEqual([]);
    }
  });
}

test('a figure at rest shows its own glyphs, not the strips it rolls on', async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.goto('/portfolio');
  await page.getByRole('tab', { name: 'Tokens', exact: true }).click();
  await expect(page.locator('.roll__col').first()).toBeAttached();
  await expect(page.locator('.roll[data-rolling]')).toHaveCount(0);
  const shown = await page.evaluate(() => ({
    strips: [...document.querySelectorAll('.roll__clip')].filter(
      (el) => getComputedStyle(el).visibility !== 'hidden',
    ).length,
    missing: [...document.querySelectorAll('.roll__col')].filter(
      (el) => getComputedStyle(el, '::before').visibility !== 'visible',
    ).length,
  }));
  expect(shown).toEqual({ strips: 0, missing: 0 });
});

test('the value chart takes the colour of the change at the point under the pointer', async ({
  page,
}) => {
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.goto('/portfolio');
  const chart = page.locator('.pfd__chart');
  const change = page.locator('.pfd__pnl').first();
  await expect(chart).toHaveClass(/vchart--(up|down)/);
  // The chart moves until the fonts are in and the figures have stopped, and the pointer would miss it.
  await expect(page.locator('html')).not.toHaveClass(/fonts-pending/);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.roll[data-rolling]')).toHaveCount(0);
  const whole = (await chart.getAttribute('class'))!;
  const plot = (await chart.locator('.vchart__plot').boundingBox())!;

  const seen = new Set<string>();
  for (let at = 0.05; at < 1; at += 0.1) {
    await page.mouse.move(plot.x + plot.width * at, plot.y + plot.height / 2);
    const arrow = change.locator('.pfd__delta');
    const tone = (await arrow.getAttribute('class'))!.includes('--down') ? 'down' : 'up';
    await expect(chart).toHaveClass(new RegExp(`vchart--${tone}`));
    seen.add(tone);
  }
  expect([...seen].sort()).toEqual(['down', 'up']);

  await page.mouse.move(2, 2);
  await expect(chart).toHaveClass(whole);
});
