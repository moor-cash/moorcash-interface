import { nativeAssetId } from '@moor/circuits';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deriveShieldedKeys, evmChain, tokenAssetId } from '@moor/shielded';
import type * as Shielded from '@moor/shielded';
import type { ScanState } from '@moor/shielded';
import type { PoolChain } from '../src/lib/poolChains';
import { balancesIn, heldHere, lastSeen, newestSeen } from '../src/private/lastSeen';

const { kept, opened, close } = vi.hoisted(() => {
  const kept: { state?: unknown } = {};
  const opened: unknown[] = [];
  return { kept, opened, close: vi.fn() };
});
vi.mock('@moor/shielded', async (original) => ({
  ...(await original<typeof Shielded>()),
  IndexedDbStore: {
    open: (options: unknown) => {
      opened.push(options);
      const peek = () =>
        kept.state instanceof Error ? Promise.reject(kept.state) : Promise.resolve(kept.state);
      return Promise.resolve({ peek, close });
    },
  },
}));

const root = new Uint8Array(64).fill(1);
const sealed = vi.hoisted(() => ({ for: '' }));
vi.mock('../src/private/keyRootSession', () => ({
  loadKeyRoot: (_: number, account: string) =>
    Promise.resolve(account === sealed.for ? new Uint8Array(64).fill(1) : null),
}));

const POOL = `0x${'11'.repeat(20)}` as const;
const USDG = `0x${'33'.repeat(20)}` as const;
const chain = {
  ...{ id: 'robinhood', chainId: 4_663, pool: POOL, native: 'ETH' },
  tokens: [{ symbol: 'USDG', address: USDG, decimals: 6 }],
} as unknown as PoolChain;
const here = evmChain(4_663);
const eth = nativeAssetId(here.chainFamily, here.chainId);
const usdg = tokenAssetId(here, USDG);
const options = { keys: deriveShieldedKeys(root, here), pool: POOL };

const holding = (...notes: [value: bigint, assetId: bigint, spent?: boolean][]) =>
  ({
    notes: notes.map(([value, assetId, spent = false]) => ({ note: { value, assetId }, spent })),
  }) as unknown as ScanState;

beforeEach(() => {
  opened.length = 0;
  close.mockClear();
});

describe('what the last visit left of a private balance', () => {
  it('is what the store of this account has, which is closed again', async () => {
    kept.state = holding([1n, eth]);
    expect(await lastSeen(options)).toBe(kept.state);
    expect(opened).toEqual([options]);
    expect(close).toHaveBeenCalledTimes(1);
    kept.state = new Error('damaged');
    await expect(lastSeen(options)).rejects.toThrow('damaged');
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('is what was not spent then, by token', () => {
    const notes = [
      [10n ** 18n, eth],
      [5n * 10n ** 17n, eth],
      [7n, eth, true],
      [2_500_000n, usdg],
    ];
    const state = holding(...(notes as Parameters<typeof holding>));
    expect(balancesIn(state, chain)).toEqual({ ETH: 1.5, USDG: 2.5 });
    expect(balancesIn(holding(), chain)).toEqual({ ETH: 0, USDG: 0 });
  });

  it('is read for an account whose root is sealed here, without its wallet', async () => {
    const account = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
    kept.state = holding([10n ** 18n, eth]);
    expect(await heldHere(chain, account)).toBeUndefined();
    expect(opened).toEqual([]);
    sealed.for = account;
    expect(await heldHere(chain, account.toLowerCase())).toEqual({ ETH: 1, USDG: 0 });
    expect(opened).toEqual([options]);
    kept.state = undefined;
    expect(await heldHere(chain, account)).toBeUndefined();
  });

  it('is read for a wallet with only a Solana account too, which writes its address another way', async () => {
    sealed.for = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
    kept.state = holding([10n ** 18n, eth]);
    expect(await heldHere(chain, sealed.for)).toEqual({ ETH: 1, USDG: 0 });
    expect(opened).toEqual([options]);
  });

  it('is told as each reading comes in, unless one before it knew more', () => {
    const onSeen = vi.fn();
    const show = newestSeen(chain, onSeen);
    const at = (nextBlock: bigint, ...notes: Parameters<typeof holding>) => ({
      ...holding(...notes),
      nextBlock,
    });
    show(undefined);
    show(at(50n, [10n ** 18n, eth]));
    show(at(40n, [3n * 10n ** 18n, eth]));
    // That of another device, with a token which this one cannot name.
    show(at(60n, [1n, 99n]));
    expect(onSeen.mock.calls).toEqual([[{ ETH: 1, USDG: 0 }]]);
    show(at(60n, [2n * 10n ** 18n, eth]));
    expect(onSeen).toHaveBeenLastCalledWith({ ETH: 2, USDG: 0 });
  });

  it('is that of a whole scan before one that was not through with the older part', () => {
    const at = (nextBlock: bigint, eths: bigint, unread?: number) => ({
      ...holding([eths * 10n ** 18n, eth]),
      nextBlock,
      ...(unread !== undefined && { unread }),
    });
    const onSeen = vi.fn();
    const show = newestSeen(chain, onSeen);
    show(at(50n, 1n, 1_024));
    // Kept by another device, which did look through all of it.
    show(at(40n, 3n));
    show(at(60n, 2n, 1_024));
    expect(onSeen.mock.calls).toEqual([[{ ETH: 1, USDG: 0 }], [{ ETH: 3, USDG: 0 }]]);
    show(at(45n, 4n));
    expect(onSeen).toHaveBeenLastCalledWith({ ETH: 4, USDG: 0 });
  });

  it('is not told in part when one of its tokens has no name here', () => {
    expect(balancesIn(holding([1n, eth], [1n, 99n]), chain)).toBeUndefined();
    // One that is spent is of no matter.
    const spent = holding([10n ** 18n, eth], [1n, 99n, true]);
    expect(balancesIn(spent, chain)).toEqual({ ETH: 1, USDG: 0 });
  });
});
