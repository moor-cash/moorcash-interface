import { afterEach, describe, expect, it } from 'vitest';
import { PRICE, setPrices } from '../src/lib/market';
import { feeSummary } from '../src/swap/privacy';

afterEach(() => {
  for (const s of Object.keys(PRICE)) delete PRICE[s];
});

describe('feeSummary', () => {
  it('adds up the parts in dollars when every token has a price', () => {
    setPrices({ ETH: 1500, USDG: 1 });
    expect(
      feeSummary([
        { amount: 0.2, token: 'USDG' },
        { amount: 0.001, token: 'ETH' },
      ]),
    ).toBe('Fee $1.70');
  });

  it('names the part with no price beside the dollars, instead of leaving either out', () => {
    setPrices({ ETH: 1500 });
    expect(
      feeSummary([
        { amount: 0.2, token: 'PONS·39dB' },
        { amount: 0.002, token: 'ETH' },
      ]),
    ).toBe('Fee $3.00 + 0.2 PONS');
  });

  it('lists token amounts while no price is known', () => {
    expect(
      feeSummary([
        { amount: 0.2, token: 'USDG' },
        { amount: 0.002, token: 'ETH' },
      ]),
    ).toBe('Fee 0.2 USDG + 0.002 ETH');
    expect(
      feeSummary([
        { amount: 0.15, token: 'USDG·5fc5' },
        { amount: 0.076885, token: 'USDG·5fc5' },
      ]),
    ).toBe('Fee 0.2269 USDG');
    // Never less than is taken, and short enough for a phone beside what arrives.
    expect(feeSummary([{ amount: 10.972508, token: 'POPCAT·7GCi' }])).toBe('Fee 10.98 POPCAT');
    expect(feeSummary([{ amount: 0, token: 'ETH' }])).toBe('No fees');
  });
});
