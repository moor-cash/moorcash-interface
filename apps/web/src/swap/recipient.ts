import { useEffect, useState } from 'react';
import { localToken } from '../lib/localAction';
import { untilAnswered } from '../lib/keepAsking';
import type { Symbol } from '../lib/market';
import type { LocalPool } from '../private/localPool';

/**
 * What the chain says about a withdrawal's recipient before the form can be sent: a problem with the address, and on
 * Solana whether it still needs an account for the token, which `planWithdraw` then counts. `to` is empty until it reads
 * as an address.
 */
export function useRecipient(pool: LocalPool | null, to: string, token: Symbol) {
  const asks = pool?.chain === 'solana' && to !== '';
  const key = asks ? `${to}:${token}` : '';
  const [read, setRead] = useState<{ key: string; problem: string | null }>({
    key: '',
    problem: null,
  });
  useEffect(() => {
    if (!pool || !key) return;
    let live = true;
    untilAnswered(() => pool.readRecipient(to, localToken(token)), { wanted: () => live }).then(
      (problem) => live && setRead({ key, problem }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [pool, to, token, key]);
  const known = read.key === key;
  return { reading: asks && !known, problem: asks && known ? read.problem : null };
}
