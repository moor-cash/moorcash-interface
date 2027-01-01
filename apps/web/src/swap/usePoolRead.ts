import { useCallback, useEffect, useState } from 'react';

import { keepAsking } from '../lib/keepAsking';
import { useSession } from '../lib/session';
import type { LocalPool } from '../private/localPool';

/**
 * Reads something of the open private balance from its chain: at once, after every scan, which can find what this browser
 * never saved, and every `pollMs` when that is set. A read that fails is tried until a node answers, since an empty list
 * looks as if there were nothing to finish. Returns a way to ask now. `ask` and `onAnswer` must not change on a render.
 */
export function usePoolRead<T>(
  ask: (pool: LocalPool) => Promise<T>,
  onAnswer: (pool: LocalPool, answer: T) => void,
  pollMs = 0,
): () => Promise<void> {
  const { localPool, privateByChain } = useSession();
  const scanned = localPool && privateByChain[localPool.chain];
  const [missed, setMissed] = useState(0);

  useEffect(() => {
    if (!localPool) return;
    let live = true;
    let timer: number | undefined;
    const look = async () => {
      const answer = await keepAsking(() => ask(localPool), { wanted: () => live });
      if (answer === null || !live) return;
      onAnswer(localPool, answer);
      if (pollMs) timer = window.setTimeout(() => void look(), pollMs);
    };
    void look();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [ask, onAnswer, pollMs, localPool, scanned, missed]);

  return useCallback(async () => {
    if (!localPool) return;
    const answer = await ask(localPool).catch(() => null);
    // Whoever asked is not kept waiting for a node that is down.
    if (answer === null) setMissed((n) => n + 1);
    else onAnswer(localPool, answer);
  }, [ask, onAnswer, localPool]);
}
