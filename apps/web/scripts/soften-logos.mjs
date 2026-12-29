// Blurs the hero's logos ahead of time: public/logos/<name>.webp becomes public/logos/soft/<name>-<level>.webp, one
// picture per blur level. Run it after adding or changing a logo: node scripts/soften-logos.mjs
/* global document, Image */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const NAMES =
  'eth aapl usdc tsla wbtc nvda usdt usdg uni dai link grt aave yfi bnb pepe crv shib matic'.split(
    ' ',
  );
// Keep both in step with SOFT_LEVELS and SOFT_PAD in src/home/FloatingCoins.tsx.
const LEVELS = [0.035, 0.075, 0.14, 0.25];
const PAD = 0.75;
const LOGO = 48;

const logos = new URL('../public/logos/', import.meta.url);
await mkdir(new URL('soft/', logos), { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const name of NAMES) {
  const src = `data:image/webp;base64,${(await readFile(new URL(`${name}.webp`, logos))).toString('base64')}`;
  const pictures = await page.evaluate(
    async ({ src, levels, pad, logo }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return levels.map((level) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = logo * (1 + 2 * pad);
        const ctx = canvas.getContext('2d');
        ctx.filter = `blur(${level * logo}px)`;
        ctx.drawImage(img, logo * pad, logo * pad, logo, logo);
        return canvas.toDataURL('image/webp', 0.85).split(',')[1];
      });
    },
    { src, levels: LEVELS, pad: PAD, logo: LOGO },
  );
  for (const [level, picture] of pictures.entries())
    await writeFile(new URL(`soft/${name}-${level}.webp`, logos), Buffer.from(picture, 'base64'));
}
await browser.close();
