import { afterEach, describe, expect, it } from 'vitest';

import { fromUnits } from '../src/lib/units';
import {
  CHAINS,
  COMING_SOON,
  countedChains,
  NETWORK_CHOICES,
  drawRelayers,
  feePct,
  floorTo,
  fmt,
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
  heldAmount,
  movedAmount,
  listAmount,
  shortAmount,
  toInput,
  usdOf,
  usdText,
  type ChainId,
  type StakedRelayer,
} from '../src/lib/market';
import { ROBINHOOD_TOKENS } from '../src/lib/robinhoodTokens';
import { resultAmount } from '../src/swap/inlineRun';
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
    expect(shareText(5123.375, 2, 6)).toBe('5123.37');
  });

  it('keeps a share of a small balance from rounding down to nothing', () => {
    expect(shareText(0.00001382, 6, 18)).toBe('0.00001382');
    expect(shareText(0.00001382 / 4, 6, 18)).toBe('0.000003455');
    expect(shareText(0.005, 2, 6)).toBe('0.005');
    expect(shareText(0.0000004, 2, 6)).toBe('');
  });

  it('keeps gas back when all the native coin is deposited', () => {
    expect(depositable('robinhood', 'ETH', 0.01)).toBeCloseTo(0.00985, 10);
    expect(depositable('robinhood', 'ETH', 0.0001)).toBe(0);
    expect(depositable('robinhood', 'USDG', 5)).toBe(5);
    expect(depositable('bnb', 'BNB', 0.01)).toBeCloseTo(0.0095);
    expect(depositable('bnb', 'USDT', 5)).toBe(5);
  });

  it('floors to the given decimals, never rounding up', () => {
    expect(floorTo(1.239, 2)).toBe(1.23);
    expect(floorTo(0.99999, 4)).toBe(0.9999);
    // 0.018 times 100,000 is a hair under 1,800 in a computer's numbers.
    expect(floorTo(0.018, 5)).toBe(0.018);
    expect(floorTo(4.35, 2)).toBe(4.35);
    // 0.071 × 100,000 is 7,099.999… to a computer.
    for (let i = 1; i < 20_000; i++) {
      expect(floorTo(i / 1e5, 5)).toBe(i / 1e5);
      expect(floorTo(fromUnits(BigInt(i), 18), 18)).toBe(fromUnits(BigInt(i), 18));
    }
    expect(shortAmount(0.071)).toBe('0.071');
    // One lamport and one wei are something, so they never read as nothing.
    expect([1e-9, 1e-18].map(shortAmount)).toEqual(['<0.00000001', '<0.00000001']);
    expect(shortAmount(0.000009985)).toBe('0.00000998');
    // 12,345.67 ETH and the like, as the chain keeps them.
    for (let i = 100; i < 9_000_000; i += 997) {
      const wei = BigInt(i) * 10n ** 16n;
      expect(floorTo(fromUnits(wei, 18), 2)).toBe(i / 100);
    }
  });

  it('writes a holding in more digits, and never as more than there is', () => {
    const held = [0.0499256, 1234.5678909, 0.00012345678, 0.0000009, 2_000_000_000.5, 0.07, 0];
    expect(held.map(heldAmount)).toEqual([
      ...['0.049925', '1,234.56789', '0.0001234', '0.0000009', '2,000,000,000.5', '0.07', '0'],
    ]);
  });

  it('writes what was moved to nine places, and never more', () => {
    expect([1e-9, 0.0499256, 1_603.99059, 0.1234567899].map(movedAmount)).toEqual([
      ...['0.000000001', '0.0499256', '1,603.99059', '0.123456789'],
    ]);
  });

  it('shortens an amount of the history, and never to more than was moved', () => {
    // 0.03 less the fee reads 0.02995 in the form and in the notice.
    expect(
      ['+0.029955 ETH', '−0.394175 ETH', '+1,603.999 USDC', '−2.00009 SOL'].map(listAmount),
    ).toEqual(['+0.02995 ETH', '−0.3941 ETH', '+1,603.99 USDC', '−2 SOL']);
    expect(['+0.000000001 SOL', '+0 ETH', 'Vote'].map(listAmount)).toEqual([
      ...['+0.000000001 SOL', '+0 ETH', 'Vote'],
    ]);
  });

  it('writes the result of a payment as the form and the balance write it, never more', () => {
    // 0.05 less the fee, a swap of 10.009 and a withdrawal of 0.00123456.
    expect([0.049925, 10.009, 0.00123456].map(resultAmount)).toEqual(['0.04992', '10', '0.001234']);
    for (const n of [0.049925, 10.009, 1.999, 0.99999, 0])
      expect(resultAmount(n)).toBe(shortAmount(n));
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
  it('are these four, Robinhood Chain first', () => {
    expect(CHAINS.map((c) => c.id)).toEqual(['robinhood', 'base', 'ethereum', 'bnb']);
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

  /** How often each relayer came first over `runs` draws. */
  const firsts = (runs: number) => {
    const count = new Map<string, number>();
    for (let i = 0; i < runs; i++) {
      const id = drawRelayers('robinhood', 'ETH')[0]!.id;
      count.set(id, (count.get(id) ?? 0) + 1);
    }
    return count;
  };

  it('draws evenly whatever is staked, and never starts with one that asks for more', () => {
    setStakedRelayers(
      [
        relayer('0xaaa', 0.001, 1n),
        relayer('0xbbb', 0.001, 500n),
        relayer('0xccc', 0.001, 0n),
        relayer('0xddd', 0.0011, 9_000n),
      ],
      ['robinhood'],
    );
    const count = firsts(6_000);
    expect([...count.keys()].sort()).toEqual(['0xaaa', '0xbbb', '0xccc']);
    // Expected 2000 each with a standard deviation of about 37; 230 is more than 6 of them.
    for (const n of count.values()) expect(Math.abs(n - 2_000)).toBeLessThan(230);
  });

  it('tries the ones that ask for more last, from the lowest fee up', () => {
    setStakedRelayers(
      [relayer('0xddd', 0.005, 1n), relayer('0xccc', 0.0011, 1n), relayer('0xaaa', 0.001, 1n)],
      ['robinhood'],
    );
    for (let i = 0; i < 20; i++) {
      const order = drawRelayers('robinhood', 'ETH').map((r) => r.id);
      expect(order).toEqual(['0xaaa', '0xccc', '0xddd']);
    }
  });

  it('draws from everyone within 1.2 times the lowest fee where no common price is known', () => {
    setStakedRelayers(
      [relayer('0xaaa', 0.001, 1n), relayer('0xbbb', 0.0012, 1n), relayer('0xccc', 0.005, 1n)],
      ['base'],
    );
    const count = firsts(400);
    expect([...count.keys()].sort()).toEqual(['0xaaa', '0xbbb']);
    expect(drawRelayers('robinhood', 'ETH').at(-1)!.id).toBe('0xccc');
  });
});

describe('the networks that add up on one page', () => {
  const ids = (...args: Parameters<typeof countedChains>) =>
    countedChains(...args).map((c) => c.id);
  const four = CHAINS.map((c) => c.id);
  const solana = (chainId: number) => ({ chainId }) as Parameters<typeof countedChains>[1];
  const local = { chainId: 31337 } as Parameters<typeof countedChains>[2];

  it('are the four of Moor, and Solana once it has a pool there', () => {
    expect(ids('base', null, null)).toEqual(four);
    expect(ids('base', solana(101), null)).toEqual([...four, 'solana']);
    expect(ids('solana', solana(101), local)).toEqual([...four, 'solana']);
  });

  it('count Solana beside the others wherever the app is, so a Solana wallet next to an EVM one is never left out', () => {
    expect(ids('robinhood', solana(103), null)).toEqual([...four, 'solana']);
  });

  it('take the local test chain in only while the app is on play money', () => {
    expect(ids('robinhood', solana(104), local)).toEqual([...four, 'solana']);
    expect(ids('local', solana(104), local)).toEqual(['local', ...four, 'solana']);
    expect(ids('solana', solana(104), local)).toEqual(['local', ...four, 'solana']);
    expect(ids('local', null, local)).toEqual(['local', ...four]);
  });
});
