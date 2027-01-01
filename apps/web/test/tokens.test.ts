import { describe, expect, it, vi } from 'vitest';
import {
  decodeAbiParameters,
  decodeFunctionData,
  parseAbi,
  zeroAddress,
  type Hex,
  type PublicClient,
} from 'viem';

import { isListed, tokenInfo, tokensFor } from '../src/lib/market';
import { ponsCalls } from '../src/private/launchpads';
import { bestRoute, hopLabel } from '../src/private/route';
import {
  addCustomToken,
  cleanSymbol,
  customToken,
  customTokens,
  removeCustomToken,
  tokenLabel,
  describeSolanaToken,
  describeToken,
} from '../src/lib/tokens';
import { tokenAddressText } from '../src/lib/addressText';

const AAPL = '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9';
const WETH = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73';
const PONS = '0x39dBED3a2bd333467115dE45665cC57F813C4571';

describe('tokens added by address', () => {
  it('labels them so no contract can pass for a listed token', () => {
    expect(tokenLabel('AAPL', AAPL)).toBe('AAPL·aF3D');
    expect(tokenLabel('USDG', AAPL)).toBe('USDG·aF3D');
    expect(isListed(tokenLabel('USDG', AAPL))).toBe(false);
    expect(cleanSymbol('U S D C​')).toBe('USDC');
    expect(cleanSymbol('🚀🚀')).toBe('TOKEN');
    // Letters that look like Latin ones are read as those, so the copy can be told by its symbol.
    expect(cleanSymbol('USD\u0421')).toBe('USDC');
    expect(cleanSymbol('\u0440ump')).toBe('pump');
    expect(cleanSymbol('AVERYLONGSYMBOLNAME')).toBe('AVERYLONGS');
  });

  it('keeps what another tab added meanwhile', () => {
    const entry = (label: string, address: `0x${string}`) => ({
      ...{ label, symbol: label.split('·')[0]!, name: label, address, decimals: 18 },
    });
    addCustomToken('robinhood', entry('AAPL·aF3D', AAPL));
    const stored = JSON.parse(localStorage.getItem('moor:custom-tokens:v1')!) as object;
    const theirs = JSON.stringify({ ...stored, robinhood: [entry('PONS·39dB', PONS)] });
    localStorage.setItem('moor:custom-tokens:v1', theirs);
    addCustomToken('robinhood', entry('WETH·0Bd7', WETH));
    const labels = () => customTokens('robinhood').map((t) => t.label);
    expect(labels().sort()).toEqual(['AAPL·aF3D', 'PONS·39dB', 'WETH·0Bd7']);

    localStorage.setItem('moor:custom-tokens:v1', theirs.replaceAll('PONS', 'PONZ'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'moor:custom-tokens:v1' }));
    expect(labels()).toHaveLength(3);
    [AAPL, PONS, WETH].forEach((address) => removeCustomToken('robinhood', address));
    expect(customTokens('robinhood')).toEqual([]);
  });

  it('keeps one entry per address and looks it up by label', () => {
    const token = {
      label: 'AAPL·aF3D',
      symbol: 'AAPL',
      name: 'Apple',
      address: AAPL,
      decimals: 18,
    } as const;
    expect(addCustomToken('local', token)).toEqual(token);
    expect(addCustomToken('local', { ...token, label: 'OTHER·aF3D' }).label).toBe('AAPL·aF3D');
    expect(customTokens('local')).toHaveLength(1);
    expect(customToken('AAPL·aF3D')?.address).toBe(AAPL);
    expect(tokenInfo('AAPL·aF3D')).toMatchObject({
      symbol: 'AAPL·aF3D',
      name: 'Apple',
      decimals: 6,
    });
    expect(tokenInfo('AAPL·aF3D').custom?.decimals).toBe(18);
    removeCustomToken('local', AAPL);
    expect(customTokens('local')).toHaveLength(0);
  });

  it('names one on Solana by its address as people write it there', async () => {
    const POPCAT = '0x5d28b0b5b5c06f0d8e2b5e8b7e6b2c5f0c4c6f0d9a1e7a0f3b7c8d9eaf102233';
    const TOKENS_PROGRAM = `0x${'06'.repeat(32)}` as const;
    const token = describeSolanaToken({
      ...{ address: POPCAT, symbol: 'POP CAT\u200b', name: 'POPCAT', decimals: 9 },
      program: TOKENS_PROGRAM,
    });
    const written = tokenAddressText(POPCAT);
    expect(token).toEqual({
      ...{ label: `POPCAT·${written.slice(0, 4)}`, symbol: 'POPCAT', name: 'POPCAT' },
      ...{ address: POPCAT, decimals: 9, program: TOKENS_PROGRAM },
    });
    addCustomToken('solana', token);
    vi.resetModules();
    const fresh = await import('../src/lib/tokens');
    expect(fresh.customTokens('solana')).toEqual([token]);
    localStorage.setItem(
      'moor:custom-tokens:v1',
      JSON.stringify({
        solana: [
          { ...token, address: AAPL },
          { ...token, program: undefined },
        ],
        base: [token],
      }),
    );
    vi.resetModules();
    const none = await import('../src/lib/tokens');
    expect([none.customTokens('solana'), none.customTokens('base')]).toEqual([[], []]);
    removeCustomToken('solana', POPCAT);
    localStorage.clear();
  });

  it('tells two of the same symbol apart whose addresses begin alike', () => {
    const twin = `${AAPL.slice(0, 10)}${'0'.repeat(32)}`;
    const token = (address: string) =>
      describeToken({ address, symbol: 'AAPL', name: 'Apple', decimals: 18 });
    const real = addCustomToken('base', token(AAPL));
    const copy = addCustomToken('base', token(twin));
    expect(real.label).toBe('AAPL·aF3D');
    expect(copy.label).not.toBe(real.label);
    expect(copy.label.startsWith('AAPL·')).toBe(true);
    expect(customToken(copy.label)?.address.toLowerCase()).toBe(twin.toLowerCase());
    // One on another network is found by the same key.
    expect(addCustomToken('ethereum', token(twin)).label).not.toBe(real.label);
    removeCustomToken('base', AAPL);
    removeCustomToken('base', twin);
    removeCustomToken('ethereum', twin);
  });

  it('forgets the ones added on a chain Moor has left', async () => {
    const token = { label: 'X·aF3D', symbol: 'X', name: 'X', address: AAPL, decimals: 6 };
    localStorage.setItem(
      'moor:custom-tokens:v1',
      JSON.stringify({ optimism: [token], base: [{ ...token, label: 'Y·aF3D' }] }),
    );
    vi.resetModules();
    const fresh = await import('../src/lib/tokens');
    expect(fresh.customToken('X·aF3D')).toBeNull();
    expect(fresh.customToken('Y·aF3D')?.address).toBe(AAPL);
    localStorage.clear();
  });

  it('lists added tokens on a chain whose pool is not live yet', () => {
    addCustomToken('base', { label: 'X·aF3D', symbol: 'X', name: 'X', address: AAPL, decimals: 6 });
    expect(tokensFor('base').some((t) => t.symbol === 'X·aF3D')).toBe(true);
    removeCustomToken('base', AAPL);
  });
});

describe('swap routes', () => {
  it('names each hop the way the review shows it', () => {
    expect(hopLabel({ version: 2 })).toBe('v2');
    expect(hopLabel({ version: 3, fee: 500 })).toBe('v3 0.05%');
    expect(hopLabel({ version: 3, fee: 3000 })).toBe('v3 0.3%');
    expect(hopLabel({ version: 4, fee: 10_000, tickSpacing: 200 })).toBe('v4 1%');
    expect(hopLabel({ version: 3, fee: 100 })).toBe('v3 0.01%');
  });

  type Pool = { from: string; to: string; kind: string };
  /** A client whose pools answer through `quote`; undefined means no pool, which the quoter reverts on. */
  const fakeClient = (quote: (p: Pool) => bigint | undefined) => {
    const NATIVE = '0x0000000000000000000000000000000000000000';
    const pool = (functionName: string, address: string, args: readonly unknown[]): Pool => {
      if (functionName === 'getAmountsOut') {
        const [from, to] = args[1] as [string, string];
        return { from, to, kind: 'v2' };
      }
      const p = args[0] as Record<string, unknown>;
      if (address === 'v3')
        return { from: p.tokenIn as string, to: p.tokenOut as string, kind: `v3:${String(p.fee)}` };
      const key = p.poolKey as { currency0: string; currency1: string; fee: number };
      const [from, to] = p.zeroForOne
        ? [key.currency0, key.currency1]
        : [key.currency1, key.currency0];
      const native = from === NATIVE || to === NATIVE;
      return {
        from: from === NATIVE ? WETH : from,
        to: to === NATIVE ? WETH : to,
        kind: `v4:${key.fee}:${native ? 'native' : 'erc20'}`,
      };
    };
    const answer = (p: Pool) => {
      const out = quote(p);
      if (out === undefined) throw new Error('no pool');
      return out;
    };
    type Call = { functionName: string; address: string; args: readonly unknown[] };
    return {
      // A quoter with no pool rejects; the executor turns answer's throw into that rejection.
      readContract: (c: Call) =>
        new Promise((resolve) => resolve([0n, answer(pool(c.functionName, c.address, c.args))])),
      simulateContract: (c: Call) =>
        new Promise((resolve) =>
          resolve({ result: [answer(pool(c.functionName, c.address, c.args))] }),
        ),
    } as unknown as PublicClient;
  };
  const venue = { weth: WETH, quoter: 'v3', v2Router: 'v2', v4Quoter: 'v4' } as never;

  it('takes the single pool that pays most, across versions', async () => {
    const outputs: Record<string, bigint> = {
      v2: 90n,
      'v3:500': 100n,
      'v3:3000': 99n,
      'v4:3000:native': 101n,
    };
    const route = await bestRoute(
      fakeClient((p) => outputs[p.kind]),
      venue,
      WETH,
      PONS,
      10n,
    );
    expect(route?.amountOut).toBe(101n);
    expect(route?.hops).toEqual([{ version: 4, fee: 3000, tickSpacing: 60, native: true }]);
    expect(route?.via).toEqual([]);
    expect(route?.label).toBe('Uniswap v4 0.3%');
  });

  it('goes through WETH when that pays more than any direct pool', async () => {
    const client = fakeClient((p) => {
      if (p.from === AAPL && p.to === PONS) return p.kind === 'v3:500' ? 5n : undefined;
      if (p.from === AAPL && p.to === WETH) return p.kind === 'v2' ? 40n : undefined;
      if (p.from === WETH && p.to === PONS) return p.kind === 'v3:10000' ? 50n : undefined;
      return undefined;
    });
    const route = await bestRoute(client, venue, AAPL, PONS, 10n);
    expect(route).toMatchObject({ amountOut: 50n, via: [WETH] });
    expect(route?.hops).toEqual([{ version: 2 }, { version: 3, fee: 10_000 }]);
    expect(route?.label).toBe('Uniswap v2, then v3 1% through WETH');
  });

  it('asks for the direct pools and for the way to WETH at the same time', async () => {
    const asked = new Set<string>();
    void bestRoute(
      fakeClient((p) => void asked.add(`${p.from}>${p.to}`)),
      venue,
      AAPL,
      PONS,
      10n,
    );
    await Promise.resolve();
    expect([...asked]).toEqual([`${AAPL}>${PONS}`, `${AAPL}>${WETH}`]);
  });

  it('finds nothing when no pool answers', async () => {
    expect(
      await bestRoute(
        fakeClient(() => undefined),
        venue,
        AAPL,
        PONS,
        10n,
      ),
    ).toBeNull();
  });
});

describe('launchpad routes', () => {
  const venue = {
    weth: WETH,
    pons: {
      factory: '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e',
      hook: '0xe5e702641ea86f4ae6cc3cdaed2b886f976be044',
    },
    universalRouter: '0x8876789976decbfcbbbe364623c63652db8c0904',
    permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  } as const;
  const curve = '0x4ee248f645077d47d14c588f806619ad91d7f96a';
  const NONE = 2n ** 256n - 1n;

  it('buys on a Pons curve with the unwrapped amount, paying the clone', () => {
    const [unwrap, buy] = ponsCalls(venue, PONS, { curve, graduated: false, quote: WETH }, true);
    expect(unwrap).toMatchObject({
      target: WETH,
      amountOffset: 4n,
      selfOffset: NONE,
      valueIsAmount: false,
    });
    // buy(quoteIn, minOut, recipient): the amount at byte 4, the clone's address at byte 68, the amount as value.
    expect(buy).toMatchObject({
      target: curve,
      amountOffset: 4n,
      selfOffset: 68n,
      valueIsAmount: true,
    });
    expect(buy!.data.slice(0, 10)).toBe('0x59a87bc1');
  });

  it('sells on a Pons curve after approving exactly the amount', () => {
    const [approve, sell] = ponsCalls(venue, PONS, { curve, graduated: false, quote: WETH }, false);
    expect(approve).toMatchObject({ target: PONS, amountOffset: 36n });
    expect(sell).toMatchObject({
      target: curve,
      amountOffset: 4n,
      selfOffset: 68n,
      valueIsAmount: false,
    });
    expect(sell!.data.slice(0, 10)).toBe('0xd04c6983');
  });

  it('reaches a graduated token through the Universal Router, its amount found inside the nested call', () => {
    const calls = ponsCalls(venue, PONS, { curve, graduated: true, quote: WETH }, true);
    expect(calls).toHaveLength(3);
    const router = calls[2]!;
    expect(router.target).toBe(venue.universalRouter);
    expect(router.valueIsAmount).toBe(true);
    expect(router.amountOffset).not.toBe(NONE);
    const word = router.data.slice(
      2 + Number(router.amountOffset) * 2,
      2 + Number(router.amountOffset) * 2 + 64,
    );
    expect(BigInt(`0x${word}`)).toBe(BigInt(`0x${'a1'.repeat(15)}`));
    // Selling a graduated token goes through Permit2 first.
    expect(ponsCalls(venue, PONS, { curve, graduated: true, quote: WETH }, false)).toHaveLength(3);
  });

  it('empties the Universal Router before its own coin arrives, so a wei left there cannot block the swap', () => {
    const [clear, unwrap, buy] = ponsCalls(
      venue,
      PONS,
      { curve, graduated: true, quote: WETH },
      true,
    );
    const sweeps = (c: typeof clear) => {
      const { args } = decodeFunctionData({
        abi: parseAbi([
          'function execute(bytes commands, bytes[] inputs, uint256 deadline) payable',
        ]),
        data: c!.data,
      });
      return { commands: args[0], last: args[1].at(-1)! };
    };
    const to = (input: Hex) =>
      decodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], input);

    expect(clear).toMatchObject({
      target: venue.universalRouter,
      amountOffset: NONE,
      valueIsAmount: false,
      value: 0n,
    });
    expect(sweeps(clear).commands).toBe('0x04');
    expect(to(sweeps(clear).last)).toEqual([
      zeroAddress,
      '0x000000000000000000000000000000000000dEaD',
      0n,
    ]);
    expect(unwrap!.target).toBe(WETH);
    // What the pool leaves of the swap's own coin still comes back to the clone.
    expect(sweeps(buy).commands).toBe('0x1004');
    expect(to(sweeps(buy).last)).toEqual([
      zeroAddress,
      '0x0000000000000000000000000000000000000001',
      0n,
    ]);
  });
});
