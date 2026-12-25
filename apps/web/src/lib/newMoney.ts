import { useEffect, useSyncExternalStore } from 'react';

import type { Activity, ChainId } from './market';

/**
 * The block of the newest payment each wallet has seen in History, per chain. Blocks rather than times: a chain's clock
 * and this device's need not agree.
 */
const KEY = 'moor.history.seen';
type Seen = Readonly<Record<string, number>>;
type Payment = Pick<Activity, 'kind' | 'chain' | 'block'>;

const placeOf = (wallet: string, chain: ChainId) => `${wallet.toLowerCase()} ${chain}`;

function read(): Seen {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (typeof saved !== 'object' || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter((e): e is [string, number] => typeof e[1] === 'number'),
    );
  } catch {
    return {};
  }
}

let seen = read();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => seen;
const tell = () => listeners.forEach((l) => l());
// History opened in another tab counts here too.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  seen = read();
  tell();
});

function mark(marks: Seen) {
  const moved = Object.entries(marks).filter(([place, block]) => block > (seen[place] ?? -1));
  if (moved.length === 0) return;
  seen = { ...seen, ...Object.fromEntries(moved) };
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // Storage can be blocked; the dot then lasts for this visit.
  }
  tell();
}

/** What a wallet received before this browser first opened its balance on a chain is not news. */
export function startSeeing(wallet: string, chain: ChainId, received: { block: number }[]) {
  const place = placeOf(wallet, chain);
  if (seen[place] === undefined) mark({ [place]: Math.max(0, ...received.map((r) => r.block)) });
}

const isNew = (marks: Seen, wallet: string, a: Payment) => {
  if (a.kind !== 'Receive' || a.block === undefined) return false;
  const last = marks[placeOf(wallet, a.chain)];
  return last !== undefined && a.block > last;
};

/** Whether money came in since the wallet's History was last open. */
export function useNewMoney(wallet: string, activity: readonly Payment[]): boolean {
  const marks = useSyncExternalStore(subscribe, snapshot, snapshot);
  return activity.some((a) => isNew(marks, wallet, a));
}

/** Counts every payment in History as seen for as long as it is open. */
export function useSeeHistory(wallet: string, activity: readonly Payment[]) {
  useEffect(() => {
    const marks: Record<string, number> = {};
    for (const a of activity) {
      if (!isNew(seen, wallet, a)) continue;
      const place = placeOf(wallet, a.chain);
      marks[place] = Math.max(marks[place] ?? 0, a.block!);
    }
    mark(marks);
  }, [wallet, activity]);
}
