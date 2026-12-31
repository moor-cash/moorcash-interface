import { describe, expect, it } from 'vitest';

import { arcsOf, segmentsOf, tokenTone } from '../src/lib/tokenTone';

describe('token colours', () => {
  it('gives a token Moor does not list the colour of its disc, the same each time', () => {
    expect(tokenTone('WOOF·aF3D')).toMatch(/^var\(--hue-\w+\)$/);
    expect(tokenTone('WOOF·aF3D')).toBe(tokenTone('WOOF·01b2'));
  });

  it('gathers everything past the eighth token into one arc, so the ring still adds up', () => {
    const listed = ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC', 'USDG', 'BNB', 'AAPL'];
    const parts = [...listed, 'TSLA', 'NVDA'].map((symbol, i) => ({ symbol, v: 100 - i * 10 }));
    const ring = segmentsOf(parts);
    expect(ring.map((x) => x.key)).toEqual([...listed, 'rest']);
    expect(ring.reduce((sum, x) => sum + x.v, 0)).toBe(parts.reduce((sum, x) => sum + x.v, 0));
    expect(segmentsOf(parts.slice(0, 8)).map((x) => x.key)).toEqual(listed);
    expect(segmentsOf([])).toEqual([]);
  });

  it('keeps two arcs side by side apart when their tokens share a colour', () => {
    const ring = segmentsOf([
      { symbol: 'cbBTC', v: 5 },
      { symbol: 'COIN', v: 4 },
      { symbol: 'ETH', v: 3 },
    ]);
    expect(new Set(ring.map((x) => x.tone)).size).toBe(3);
    expect(ring[0]!.tone).toBe(tokenTone('cbBTC'));
    // The last arc meets the first one at the top of the ring.
    const [first, , last] = segmentsOf([
      { symbol: 'cbBTC', v: 5 },
      { symbol: 'ETH', v: 4 },
      { symbol: 'COIN', v: 3 },
    ]);
    expect(last!.tone).not.toBe(first!.tone);
  });

  it('closes the ring, and keeps the smallest arc wide enough to see', () => {
    const arcs = arcsOf([9_000, 990, 10]);
    expect(arcs.reduce((sum, x) => sum + x.length, 0)).toBeCloseTo(100, 6);
    arcs.forEach((x, i) =>
      expect(x.start).toBeCloseTo(
        arcs.slice(0, i).reduce((sum, y) => sum + y.length, 0),
        6,
      ),
    );
    expect(arcs[2]!.length).toBeGreaterThanOrEqual(2);
    expect(arcsOf([5])).toEqual([{ start: 0, length: 100 }]);
  });
});
