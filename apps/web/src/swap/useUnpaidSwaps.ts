import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { useSession } from '../lib/session';
import type { LocalPool, LocalUnpaid } from '../private/localPool';

/** How often a send that can still arrive is asked about. */
const POLL_MS = 15_000;

/** Counts the payments that ended, so that whoever shows the list asks for it again. */
let ended = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** This account's swaps that still owe someone while nothing pays them; `refresh` asks again, wherever they are shown. */
export function useUnpaidSwaps() {
  const { localPool, privateByChain } = useSession();
  // New after every scan, which is what shows that a swap arrived or that someone was paid.
  const scanned = localPool && privateByChain[localPool.chain];
  const count = useSyncExternalStore(subscribe, () => ended);
  const [found, setFound] = useState<{ pool: LocalPool; list: LocalUnpaid[] } | null>(null);
  const list = found && found.pool === localPool ? found.list : [];
  const waits = list.some((s) => s.pending);

  const ask = useCallback(async () => {
    if (localPool) setFound({ pool: localPool, list: await localPool.unpaidSwaps() });
  }, [localPool]);
  const refresh = useCallback(async () => {
    await ask();
    ended += 1;
    listeners.forEach((listener) => listener());
  }, [ask]);
  useEffect(() => {
    void ask();
    if (!waits) return;
    const timer = window.setInterval(() => void ask(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [ask, scanned, waits, count]);
  return { list, refresh };
}
