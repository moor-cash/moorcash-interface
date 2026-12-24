import { describe, expect, it } from 'vitest';

import { segmentsOf, tokenTone } from '../src/lib/tokenTone';

describe('token colours', () => {
  it('gives a token Moor does not list the colour of its disc, the same each time', () => {
    expect(tokenTone('WOOF·aF3D')).toMatch(/^var\(--hue-\w+\)$/);
    expect(tokenTone('WOOF·aF3D')).toBe(tokenTone('WOOF·01b2'));
  });

  it('gathers everything past the sixth token into one stretch, so the bar still adds up', () => {
    const parts = ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC', 'USDG', 'BNB', 'AAPL'].map(
      (symbol, i) => ({ symbol, v: 80 - i * 10 }),
    );
    const bar = segmentsOf(parts);
    expect(bar.map((x) => x.key)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WBTC', 'USDG', 'rest']);
    expect(bar.reduce((sum, x) => sum + x.v, 0)).toBe(parts.reduce((sum, x) => sum + x.v, 0));
    expect(segmentsOf([])).toEqual([]);
  });
});
