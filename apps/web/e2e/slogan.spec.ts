import { expect, test, type Locator, type Page } from '@playwright/test';

const slogan = (page: Page) =>
  page.getByRole('heading', { name: 'Money Onchain, Origin Redacted' });

/** A machine without a graphics card needs seconds for the page's first frames. */
const toDraw = { timeout: 15_000 };

/** Whether the words themselves are painted, rather than left to the canvas over them. */
const painted = (heading: Locator) =>
  heading
    .locator('.slogan__word')
    .evaluateAll((words) => words.every((w) => getComputedStyle(w).color !== 'rgba(0, 0, 0, 0)'));

test('the home page opens its globe with the slogan, inside the screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  const heading = slogan(page);
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toHaveAttribute('data-drawn', '', toDraw);
  expect(await page.evaluate(() => document.fonts.check('16px Michroma', 'Money'))).toBe(true);

  const { width } = page.viewportSize()!;
  for (const word of await heading.locator('.slogan__word').all()) {
    const box = (await word.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('the slogan stays readable where the browser cannot draw it', async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = HTMLCanvasElement.prototype;
    const getContext = Reflect.get(canvas, 'getContext') as (kind: string) => unknown;
    Reflect.set(
      canvas,
      'getContext',
      new Proxy(getContext, {
        apply: (get, on, args: [string]) =>
          args[0] === 'webgl2' ? null : Reflect.apply(get, on, args),
      }),
    );
  });
  await page.goto('/');
  const heading = slogan(page);
  await expect(heading).toHaveAttribute('data-placed', '');
  await expect(heading).not.toHaveAttribute('data-drawn');
  expect(await painted(heading)).toBe(true);
});

test('the slogan survives the phone taking its graphics away', async ({ page }) => {
  await page.goto('/');
  const heading = slogan(page);
  await expect(heading).toHaveAttribute('data-drawn', '', toDraw);
  const lose = await heading.locator('canvas').evaluateHandle((canvas: HTMLCanvasElement) => {
    const control = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    control.loseContext();
    return control;
  });
  await expect(heading).not.toHaveAttribute('data-drawn');
  expect(await painted(heading)).toBe(true);
  await lose.evaluate((control) => control.restoreContext());
  await expect(heading).toHaveAttribute('data-drawn', '', toDraw);
});
