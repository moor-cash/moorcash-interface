import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useSession } from '../lib/session';
import type { LocalPool, LocalUnpaid } from '../private/localPool';
import { usePoolRead } from './usePoolRead';

/** How often a send that can still arrive is asked about. */
const POLL_MS = 15_000;

/** Counts the payments that ended, so that whoever shows the list asks for it again. */
let ended = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const read = (pool: LocalPool) => pool.unpaidSwaps();

/** This account's swaps that still owe someone while nothing pays them; `refresh` asks again, wherever they are shown. */
export function useUnpaidSwaps() {
  const { localPool } = useSession();
  const count = useSyncExternalStore(subscribe, () => ended);
  const [found, setFound] = useState<{ pool: LocalPool; list: LocalUnpaid[] } | null>(null);
  const list = found && found.pool === localPool ? found.list : [];
  const waits = list.some((s) => s.pending);

  const take = useCallback((pool: LocalPool, list: LocalUnpaid[]) => setFound({ pool, list }), []);
  const ask = usePoolRead(read, take, waits ? POLL_MS : 0);
  const refresh = useCallback(async () => {
    await ask();
    ended += 1;
    listeners.forEach((listener) => listener());
  }, [ask]);
  const told = useRef(count);
  useEffect(() => {
    if (told.current === count) return;
    told.current = count;
    void ask();
  }, [ask, count]);
  return { list, refresh };
}
