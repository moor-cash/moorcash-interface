import { deriveShieldedKeys, evmChain, IndexedDbStore } from '@moor/shielded';
import type { IndexedDbStoreOptions, ScanState } from '@moor/shielded';
import { getAddress, isAddress } from 'viem';

import type { PoolChain, PoolToken } from '../lib/poolChains';
import { fromUnits } from '../lib/units';
import { keyRootChainId } from './keyRootChain';
import { loadKeyRoot } from './keyRootSession';
import type { LocalBalances } from './localPool';
import { assetsOf } from './poolTokens';

/** Tokens by the id their notes carry. */
type Named = ReadonlyMap<bigint, Pick<PoolToken, 'symbol' | 'decimals'>>;

/** What a kept scan holds. Undefined when it holds a token that has no name here: a part would pass for all of it. */
export function balancesOf(
  { notes }: Pick<ScanState, 'notes'>,
  assets: Named,
): LocalBalances | undefined {
  const totals = new Map([...assets.keys()].map((id) => [id, 0n]));
  for (const { note, spent } of notes) {
    if (spent) continue;
    const total = totals.get(note.assetId);
    if (total === undefined) return undefined;
    totals.set(note.assetId, total + note.value);
  }
  return Object.fromEntries(
    [...assets].map(([id, { symbol, decimals }]) => [symbol, fromUnits(totals.get(id)!, decimals)]),
  );
}

export const balancesIn = (state: Pick<ScanState, 'notes'>, chain: PoolChain) =>
  balancesOf(state, assetsOf(chain));

/**
 * Tells what each of an account's scans holds, as they come in. One that got less far than another before says nothing,
 * and neither does one that has yet to look through the older payments once there was one that did.
 */
export function newestOf(
  held: (state: ScanState) => LocalBalances | undefined,
  onSeen: (balances: LocalBalances) => void,
) {
  let seenTo = -1n;
  let isWhole = false;
  return (state: ScanState | undefined) => {
    if (!state) return;
    const isOfAll = state.unread === undefined;
    if (isOfAll === isWhole ? state.nextBlock <= seenTo : isWhole) return;
    const balances = held(state);
    if (!balances) return;
    seenTo = state.nextBlock;
    isWhole = isOfAll;
    onSeen(balances);
  };
}

export const newestSeen = (chain: PoolChain, onSeen: (balances: LocalBalances) => void) =>
  newestOf((state) => balancesIn(state, chain), onSeen);

/**
 * The scan as this browser last saved it. That asks no node, so it is there at once and can be out of date: something to
 * look at while the pool is read, and never to spend from.
 */
export async function lastSeen(
  options: Omit<IndexedDbStoreOptions, 'onLost'>,
): Promise<ScanState | undefined> {
  const store = await IndexedDbStore.open(options);
  try {
    return await store.peek();
  } finally {
    store.close();
  }
}

/** What an account held by that scan, on a chain that is not being opened yet. Undefined before it signed here. */
export async function heldHere(
  chain: PoolChain,
  owner: string,
): Promise<LocalBalances | undefined> {
  // A wallet with only a Solana account writes its address another way (ADR-0070).
  const account = isAddress(owner, { strict: false }) ? getAddress(owner) : owner;
  const root = await loadKeyRoot(keyRootChainId(chain), account);
  if (!root) return undefined;
  const keys = deriveShieldedKeys(root, evmChain(chain.chainId));
  const state = await lastSeen({ keys, pool: chain.pool });
  return state && balancesIn(state, chain);
}
