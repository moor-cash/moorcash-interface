import { useEffect, useRef, useState } from 'react';
import { localToken } from '../lib/localAction';
import { untilAnswered } from '../lib/keepAsking';
import type { Symbol } from '../lib/market';
import type { LocalPool } from '../private/localPool';
import type { SolanaOrdering } from '../private/solanaOrders';

/** Asks the chain about an address, again and again until it answers; `key` is empty while there is nothing to ask. */
function useAsked(key: string, ask: () => Promise<string | null>) {
  const [read, setRead] = useState<{ key: string; problem: string | null }>({
    key: '',
    problem: null,
  });
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  useEffect(() => {
    if (!key) return;
    let live = true;
    untilAnswered(() => latest.current(), { wanted: () => live }).then(
      (problem) => live && setRead({ key, problem }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key]);
  const known = read.key === key;
  return { reading: key !== '' && !known, problem: key && known ? read.problem : null };
}

/**
 * What the chain says about a withdrawal's recipient before the form can be sent: a problem with the address, and on
 * Solana whether it still needs an account for the token, which `planWithdraw` then counts. `to` is empty until it reads
 * as an address.
 */
export const useRecipient = (pool: LocalPool | null, to: string, token: Symbol) =>
  useAsked(pool?.chain === 'solana' && to ? `${to}:${token}` : '', () =>
    pool!.readRecipient(to, localToken(token)),
  );

/** The same for the wallet on Solana that a swap from another network pays. */
export const useSolanaReceiver = (engine: SolanaOrdering | null, to: string) =>
  useAsked(engine && to ? to : '', () => engine!.readWallet(to));
