import { describe, expect, it } from 'vitest';
import { compactUsd, dayChange, priceText, sparkline } from '../src/lib/dayFigures';
import { copiesListed } from '../src/lib/market';

describe('the price card', () => {
  it('writes prices and totals the way a trader reads them', () => {
    expect(priceText(1503.4)).toBe('$1,503.40');
    expect(priceText(0.0561234)).toBe('$0.05612');
    expect(compactUsd(1_712_345)).toBe('$1.7M');
    expect(compactUsd(850)).toBe('$850');
  });

  it('measures the day from its first reading to the live price', () => {
    const path = [
      { t: 0, v: 100 },
      { t: 1, v: 120 },
    ];
    expect(dayChange(path, 96)).toBeCloseTo(-0.04);
    expect(dayChange(undefined, 96)).toBeNull();
    expect(dayChange(path, null)).toBeNull();
  });

  it('draws the high at the top, and a peg as a level line', () => {
    const rise = sparkline(
      [
        { t: 0, v: 1 },
        { t: 10, v: 2 },
      ],
      100,
      50,
    );
    expect(rise).toEqual({ line: 'M0.0 50.0L100.0 0.0', end: { x: 100, y: 0 } });
    const peg = sparkline(
      [
        { t: 0, v: 1 },
        { t: 10, v: 1.0002 },
      ],
      100,
      50,
    );
    expect(peg?.end.y).toBe(25);
    expect(sparkline([{ t: 0, v: 1 }], 100, 50)).toBeNull();
  });
});

describe('impersonators', () => {
  it('are unlisted tokens under a listed symbol or name, however it is dressed up', () => {
    expect(copiesListed({ symbol: 'AAPL', name: 'whatever' })).toBe(true);
    expect(copiesListed({ symbol: 'XYZ', name: 'Tether  USD' })).toBe(true);
    expect(copiesListed({ symbol: '$usdg', name: '' })).toBe(true);
    expect(copiesListed({ symbol: 'MOW', name: 'MowCat' })).toBe(false);
  });

  it('are seen through letters that only look the same', () => {
    // A Cyrillic С, Greek capitals, an accent, and digits for letters.
    expect(copiesListed({ symbol: 'USD\u0421', name: '' })).toBe(true);
    expect(copiesListed({ symbol: '\u0391\u0391PL', name: '' })).toBe(true);
    expect(copiesListed({ symbol: 'ÚSDC', name: '' })).toBe(true);
    expect(copiesListed({ symbol: 'G00GL', name: '' })).toBe(true);
    expect(copiesListed({ symbol: 'X', name: 'Gl\u043Eb\u0430l D\u043Ell\u0430r' })).toBe(true);
    expect(copiesListed({ symbol: 'ПРИВЕТ', name: 'Привет' })).toBe(false);
    expect(copiesListed({ symbol: '猫', name: '猫' })).toBe(false);
  });
});
