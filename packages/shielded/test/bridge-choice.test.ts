import { describe, expect, it } from 'vitest';

import { BridgeRefusal, cheapestFirst, offerFor, scaledOffer, takeCheapest } from '../src/bridges';
import type { BridgeName, BridgeOffer } from '../src/bridges';

const offer = (
  bridge: BridgeName,
  arrives: bigint,
  more: Partial<BridgeOffer> = {},
): BridgeOffer => ({
  bridge,
  arrives,
  least: arrives,
  fixed: 0n,
  seconds: 5,
  until: null,
  ...more,
});
/** One wei is worth one of the token that arrives; gas costs nothing unless a test says so. */
const costs = { gasPrice: 0n, worth: (wei: bigint) => wei };
const now = 1_800_000_000;
const order = (offers: BridgeOffer[], more = {}) =>
  cheapestFirst(offers, { now, ...costs, ...more }).map((o) => o.bridge);

describe('the cheapest offer', () => {
  it('is the one that leaves the most, not the one that promises the most', () => {
    const offers = [
      offer('debridge', 9_988n, { fixed: 160n }),
      offer('lifi', 9_973n),
      offer('mayan', 9_994n),
    ];
    expect(order(offers)).toEqual(['mayan', 'lifi', 'debridge']);
    const [first, , last] = cheapestFirst(offers, { now, ...costs });
    expect([first!.left, last!.left]).toEqual([9_994n, 9_828n]);
  });

  it('is deBridge once the amount makes its fixed part small', () => {
    expect(order([offer('debridge', 998_800n, { fixed: 160n }), offer('lifi', 997_300n)])).toEqual([
      'debridge',
      'lifi',
    ]);
  });

  it('counts the gas of its order', () => {
    const offers = [offer('lifi', 10_000_000n), offer('relay', 9_900_000n)];
    expect(order(offers)).toEqual(['lifi', 'relay']);
    expect(order(offers, { gasPrice: 1n })).toEqual(['relay', 'lifi']);
  });

  it('is the faster one of two that leave the same', () => {
    expect(
      order([offer('mayan', 100n, { seconds: null }), offer('relay', 100n, { seconds: 2 })]),
    ).toEqual(['relay', 'mayan']);
  });

  it('is never one that may pay out much less than it says', () => {
    expect(order([offer('relay', 10_000n, { least: 9_949n })])).toEqual([]);
    expect(order([offer('relay', 10_000n, { least: 9_950n })])).toEqual(['relay']);
  });

  it('is never one that is over, nor one that leaves nothing', () => {
    expect(order([offer('mayan', 100n, { until: now })])).toEqual([]);
    expect(order([offer('mayan', 100n, { until: now + 1 })])).toEqual(['mayan']);
    expect(order([offer('debridge', 100n, { fixed: 100n })])).toEqual([]);
  });

  it('is not LI.FI when a sale comes first', () => {
    const sale = { given: 995n, expected: 1_000n };
    expect(order([offer('lifi', 100n), offer('mayan', 90n)], { sale })).toEqual(['mayan']);
  });

  it('counts for Relay only what its order says, which a sale before it may go beyond', () => {
    const sale = { given: 995n, expected: 1_000n };
    const offers = [offer('relay', 10_000n, { least: 9_970n }), offer('mayan', 9_960n)];
    expect(order(offers)).toEqual(['relay', 'mayan']);
    expect(order(offers, { sale })).toEqual(['mayan', 'relay']);
    const of = (bridge: BridgeName) => offerFor(offer(bridge, 20_000n), 2_000n, sale);
    expect(of('relay')).toMatchObject({ arrives: 9_950n, least: 9_950n });
    expect(of('mayan')).toMatchObject({ arrives: 10_000n, least: 9_950n });
  });
});

it('a price for a rounded amount is brought to the real one', () => {
  expect(scaledOffer(offer('relay', 99n, { least: 98n, fixed: 7n }), 150n, 100n)).toMatchObject({
    arrives: 148n,
    least: 147n,
    fixed: 7n,
  });
});

describe('taking the cheapest', () => {
  const ranked = [
    { ...offer('relay', 100n), left: 100n },
    { ...offer('mayan', 99n), left: 99n },
    { ...offer('lifi', 98n), left: 98n },
  ];
  const real = (left: Partial<Record<BridgeName, bigint>>) => {
    const asked: BridgeName[] = [];
    const ask = (bridge: BridgeName) => {
      asked.push(bridge);
      const amount = left[bridge];
      return amount === undefined
        ? Promise.reject(new BridgeRefusal('no'))
        : Promise.resolve({ ...offer(bridge, amount), left: amount });
    };
    return { asked, ask };
  };

  it('asks nobody else when the real order is as good as the next price', async () => {
    const { asked, ask } = real({ relay: 99n });
    expect((await takeCheapest(ranked, ask)).bridge).toBe('relay');
    expect(asked).toEqual(['relay']);
  });

  it('asks the next one when the real order is worse than its price', async () => {
    const { asked, ask } = real({ relay: 90n, mayan: 99n });
    expect((await takeCheapest(ranked, ask)).bridge).toBe('mayan');
    expect(asked).toEqual(['relay', 'mayan']);
  });

  it('goes back to the first when the others turned out worse still', async () => {
    const { ask } = real({ relay: 90n, mayan: 80n, lifi: 70n });
    expect((await takeCheapest(ranked, ask)).bridge).toBe('relay');
  });

  it('passes over a bridge that refuses or is silent', async () => {
    const { ask } = real({ lifi: 98n });
    expect((await takeCheapest(ranked, ask)).bridge).toBe('lifi');
    await expect(takeCheapest(ranked, real({}).ask)).rejects.toThrow(BridgeRefusal);
    await expect(takeCheapest([], real({}).ask)).rejects.toThrow(BridgeRefusal);
  });
});
