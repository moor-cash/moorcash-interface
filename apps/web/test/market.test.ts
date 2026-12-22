import { afterEach, describe, expect, it } from 'vitest';

import {
  CHAINS,
  COMING_SOON,
  NETWORK_CHOICES,
  drawRelayers,
  feePct,
  floorTo,
  fmt,
  nativeNudge,
  poolAction,
  poolLive,
  priceOf,
  relayerBand,
  shownByTwin,
  relayerChoices,
  relayerOf,
  setPrices,
  setStakedRelayers,
  stableFor,
  depositable,
  allText,
  startChain,
  tokensFor,
  shareText,
  toInput,
  usdOf,
  usdText,
  type ChainId,
  type StakedRelayer,
} from '../src/lib/market';
import { ROBINHOOD_TOKENS } from '../src/lib/robinhoodTokens';
import { toUnits } from '../src/lib/units';

const relayer = (address: string, fee: number, staked: bigint): StakedRelayer => ({
  address,
  short: address.slice(0, 6),
  url: `https://${address}.test`,
  host: `${address}.test`,
  staked,
  fees: { robinhood: { ETH: fee } },
});

afterEach(() => setStakedRelayers([]));

describe('formatting', () => {
  it('formats amounts with grouping and a cap on decimals', () => {
    expect(fmt(1234.5678912)).toBe('1,234.567891');
    expect(fmt(0.123456789, 4)).toBe('0.1235');
    expect(fmt(0)).toBe('0');
    expect(fmt(Number.NaN)).toBe('0');
  });

  it('writes input text without exponents or trailing zeros', () => {
    expect(toInput(0.0000001, 8)).toBe('0.0000001');
    expect(toInput(1.5, 6)).toBe('1.5');
    expect(toInput(2, 6)).toBe('2');
    expect(toInput(0, 6)).toBe('');
    expect(toInput(100, 0)).toBe('100');
    expect(toInput(10.5, 2)).toBe('10.5');
    expect(toInput(1, 2)).toBe('1');
    expect(toInput(Number.NaN, 2)).toBe('');
  });

  it('writes all of a private balance so it reads back as the same number', () => {
    // 0.007349 ETH less the deposit fee: eight places rounded it up past the balance.
    expect(allText(0.0073379765)).toBe('0.0073379765');
    for (const wei of [7337976500000000n, 20192030303032080n, 123456789012345678901n, 3n]) {
      const balance = Number(wei) / 1e18;
      const text = allText(balance);
      expect(text).toMatch(/^\d+(\.\d+)?$/);
      expect(Number(text)).toBe(balance);
    }
    expect(allText(14.748466)).toBe('14.748466');
    expect(allText(0)).toBe('');
  });

  it('writes a share of a balance without going over it', () => {
    for (const wei of [
      7349000000000000n,
      20192030303032080n,
      1234567890123456789n,
      123456789012345678901n,
      1n,
    ]) {
      const text = shareText(Number(wei) / 1e18, 18);
      expect(toUnits(text, 18)).toBeLessThanOrEqual(wei);
      expect(text.replace(/^0?\.?0*/, '').replace('.', '').length).toBeLessThanOrEqual(12);
    }
    expect(shareText(0.00733797650000001, 18)).toBe('0.0073379765');
    expect(shareText(1.5, 6)).toBe('1.5');
  });

  it('keeps gas back when all the native coin is deposited', () => {
    expect(depositable('ETH', 0.01, 'ETH')).toBeCloseTo(0.0099);
    expect(depositable('ETH', 0.00005, 'ETH')).toBe(0);
    expect(depositable('USDG', 5, 'ETH')).toBe(5);
  });

  it('floors to the given decimals, never rounding up', () => {
    expect(floorTo(1.239, 2)).toBe(1.23);
    expect(floorTo(0.99999, 4)).toBe(0.9999);
  });

  it('shows fee rates as percentages with two decimals', () => {
    expect(feePct(0.001)).toBe('0.10%');
    expect(feePct(0.002)).toBe('0.20%');
  });
});

describe('prices', () => {
  it('has no dollar value until the feed has priced a token', () => {
    expect(priceOf('WBTC')).toBeNull();
    expect(usdOf(1, 'WBTC')).toBeNull();
    expect(usdText(null)).toBe('$ —');
    setPrices({ WBTC: 100_000 });
    expect(usdOf(0.5, 'WBTC')).toBe(50_000);
    expect(usdText(50_000)).toBe('$50,000.00');
  });
});

describe('tokens per chain', () => {
  it('starts on USDC, or USDG where USDC is not listed', () => {
    expect(stableFor('ethereum')).toBe('USDC');
    expect(stableFor('robinhood')).toBe('USDG');
  });

  it('leads with the native coin and the stablecoin, then the listed tokens', () => {
    expect(tokensFor('robinhood').map((t) => t.symbol)).toEqual([
      'ETH',
      'USDG',
      ...ROBINHOOD_TOKENS.map((t) => t.symbol),
    ]);
    expect(tokensFor('bnb').map((t) => t.symbol)).toContain('BNB');
  });
});

describe('a chain and its local fork', () => {
  const fork: ChainId[] = ['robinhood', 'local'];

  it('lists a token both have once, on the current one', () => {
    expect(shownByTwin('robinhood', 'ETH', 'local', fork)).toBe(true);
    expect(shownByTwin('local', 'ETH', 'local', fork)).toBe(false);
    expect(shownByTwin('local', 'ETH', 'robinhood', fork)).toBe(true);
  });

  it('keeps a token only one of them has, and every other chain', () => {
    expect(shownByTwin('robinhood', 'USDG', 'local', fork)).toBe(false);
    expect(shownByTwin('base', 'ETH', 'local', fork)).toBe(false);
    expect(shownByTwin('robinhood', 'ETH', 'base', fork)).toBe(false);
  });

  it('changes nothing with no fork', () => {
    expect(shownByTwin('robinhood', 'ETH', 'local')).toBe(false);
  });
});

describe('chains', () => {
  it('has the six chains of ADR-0031, Robinhood Chain first, and no Avalanche', () => {
    expect(CHAINS.map((c) => c.id)).toEqual([
      'robinhood',
      'base',
      'ethereum',
      'arbitrum',
      'optimism',
      'bnb',
    ]);
    expect(CHAINS.some((c) => /avalanche/i.test(c.name))).toBe(false);
  });

  it('offers no local test chain outside a dev run with one', () => {
    expect(NETWORK_CHOICES.map((c) => c.id)).not.toContain('local');
  });
});

describe('chain availability', () => {
  it('marks a chain live only where a pool is configured', () => {
    // No pool address is set in the test build, so no chain is live.
    for (const c of CHAINS) expect(poolLive(c.id)).toBe(false);
    expect(poolLive('local')).toBe(false);
    const onlyRobinhood = (id: string) => id === 'robinhood';
    expect(poolLive('robinhood', onlyRobinhood)).toBe(true);
    expect(poolLive('base', onlyRobinhood)).toBe(false);
  });

  it('keeps the button on a live chain and turns it into a disabled Coming soon elsewhere', () => {
    expect(poolAction(true, 'Swap')).toEqual({ label: 'Swap', disabled: false });
    expect(poolAction(true, 'Enter an amount', true)).toEqual({
      label: 'Enter an amount',
      disabled: true,
    });
    expect(poolAction(false, 'Swap')).toEqual({ label: COMING_SOON, disabled: true });
    expect(COMING_SOON).toBe('Coming soon');
  });

  it('starts on Robinhood Chain, or on the local test chain while it runs', () => {
    expect(startChain(null)).toBe('robinhood');
    expect(startChain({ rpc: '', chainId: 31337 } as Parameters<typeof startChain>[0])).toBe(
      'local',
    );
  });
});

describe('native coin nudge on deposit', () => {
  const base = {
    depositing: 'USDC' as const,
    native: 'ETH' as const,
    relay: 'network' as const,
    feeFromAmount: false,
    privateNative: 0,
    walletNative: 1,
    price: 2500,
  };

  it('suggests about five dollars of the native coin', () => {
    expect(nativeNudge(base)).toBeCloseTo(0.002, 12);
  });

  it('never suggests more than the wallet holds', () => {
    expect(nativeNudge({ ...base, walletNative: 0.001 })).toBe(0.001);
  });

  it('stays quiet when it does not apply', () => {
    expect(nativeNudge({ ...base, depositing: 'ETH' })).toBeNull();
    expect(nativeNudge({ ...base, relay: 'self' })).toBeNull();
    expect(nativeNudge({ ...base, feeFromAmount: true })).toBeNull();
    expect(nativeNudge({ ...base, privateNative: 0.002 })).toBeNull();
    expect(nativeNudge({ ...base, walletNative: 0 })).toBeNull();
    expect(nativeNudge({ ...base, price: null })).toBeNull();
  });
});

describe('relayer selection', () => {
  it('offers no relayer while no registry has been read', () => {
    expect(relayerChoices('robinhood', 'ETH')).toEqual([]);
    expect(relayerOf('robinhood', 'auto', 'ETH')).toBeNull();
    expect(drawRelayers('robinhood', 'ETH')).toEqual([]);
  });

  it('lists relayers cheapest first and falls back to the cheapest for an unknown id', () => {
    setStakedRelayers([relayer('0xbbb', 0.002, 1n), relayer('0xaaa', 0.001, 1n)]);
    expect(relayerChoices('robinhood', 'ETH').map((r) => r.id)).toEqual(['0xaaa', '0xbbb']);
    expect(relayerOf('robinhood', '0xBBB', 'ETH')?.id).toBe('0xbbb');
    expect(relayerOf('robinhood', 'gone', 'ETH')?.id).toBe('0xaaa');
  });

  it('keeps relayers within 1.2 times the lowest fee in the band, bound included', () => {
    setStakedRelayers([
      relayer('0xaaa', 0.0003, 1n),
      relayer('0xbbb', 0.00036, 1n),
      relayer('0xccc', 0.000361, 1n),
    ]);
    expect(relayerBand('robinhood', 'ETH').map((r) => r.id)).toEqual(['0xaaa', '0xbbb']);
  });

  it('draws the band by stake, then appends the rest by fee', () => {
    setStakedRelayers([
      relayer('0xaaa', 0.001, 1n),
      relayer('0xbbb', 0.0011, 3n),
      relayer('0xccc', 0.005, 10n),
    ]);
    // A point of 1 falls past the first relayer's stake of 1, inside the second one's share.
    const order = drawRelayers('robinhood', 'ETH', () => 1n);
    expect(order.map((r) => r.id)).toEqual(['0xbbb', '0xaaa', '0xccc']);
    const other = drawRelayers('robinhood', 'ETH', () => 0n);
    expect(other.map((r) => r.id)).toEqual(['0xaaa', '0xbbb', '0xccc']);
  });

  it('draws uniformly when nobody in the band has stake', () => {
    setStakedRelayers([relayer('0xaaa', 0.001, 0n), relayer('0xbbb', 0.001, 0n)]);
    expect(drawRelayers('robinhood', 'ETH', () => 1n).map((r) => r.id)).toEqual(['0xbbb', '0xaaa']);
  });
});
