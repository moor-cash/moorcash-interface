import { deriveShieldedKeys, evmChain, IndexedDbStore } from '@moor/shielded';
import type { IndexedDbStoreOptions, ScanState } from '@moor/shielded';
import { getAddress } from 'viem';

import type { PoolChain } from '../lib/poolChains';
import { fromUnits } from '../lib/units';
import { keyRootChainId } from './keyRootChain';
import { loadKeyRoot } from './keyRootSession';
import type { LocalBalances } from './localPool';
import { assetsOf } from './poolTokens';

/** What a kept scan holds. Undefined when it holds a token that has no name here: a part would pass for all of it. */
export function balancesIn(
  { notes }: Pick<ScanState, 'notes'>,
  chain: PoolChain,
): LocalBalances | undefined {
  const assets = assetsOf(chain);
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

/**
 * Tells what each of an account's scans holds, as they come in. One that got less far than another before says nothing,
 * and neither does one that has yet to look through the older payments once there was one that did.
 */
export function newestSeen(chain: PoolChain, onSeen: (balances: LocalBalances) => void) {
  let seenTo = -1n;
  let isWhole = false;
  return (state: ScanState | undefined) => {
    if (!state) return;
    const isOfAll = state.unread === undefined;
    if (isOfAll === isWhole ? state.nextBlock <= seenTo : isWhole) return;
    const balances = balancesIn(state, chain);
    if (!balances) return;
    seenTo = state.nextBlock;
    isWhole = isOfAll;
    onSeen(balances);
  };
}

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
  const root = await loadKeyRoot(keyRootChainId(chain), getAddress(owner));
  if (!root) return undefined;
  const keys = deriveShieldedKeys(root, evmChain(chain.chainId));
  const state = await lastSeen({ keys, pool: chain.pool });
  return state && balancesIn(state, chain);
}
