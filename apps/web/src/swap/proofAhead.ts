import { useEffect, useEffectEvent, useRef } from 'react';

import { localToken, type useLocalAction } from '../lib/localAction';
import type { Symbol } from '../lib/market';
import type { CrossingLeaving } from '../private/crossings';
import type { Deposits } from '../private/localPool';
import { drawRelay, type Relay } from './privacy';

/** A form untouched for this long counts as filled in. */
const SETTLED_MS = 400;

/** Starts the proof of a filled-in form once `key`, all it says, has settled. An empty key is a form that cannot be sent. */
function useSettled(
  pool: Pick<Deposits, 'dropAhead'> | null,
  key: string,
  running: boolean,
  prove: () => void,
) {
  const start = useEffectEvent(prove);
  useEffect(() => {
    // The run has taken the proof by now, or makes its own.
    if (running) return;
    pool?.dropAhead();
    if (!key) return;
    const timer = window.setTimeout(start, SETTLED_MS);
    return () => window.clearTimeout(timer);
  }, [pool, key, running]);
  useEffect(() => () => pool?.dropAhead(), [pool]);
}

/** Has the deposit proved as soon as its form is filled in. `deposit` is null while the form cannot be sent. */
export function useDepositAhead(
  deposits: Pick<Deposits, 'proveDepositAhead' | 'dropAhead'> | null,
  deposit: { token: Symbol; amount: string } | null,
  running: boolean,
) {
  useSettled(deposits, deposit ? JSON.stringify(deposit) : '', running, () => {
    if (deposit) deposits?.proveDepositAhead(localToken(deposit.token), deposit.amount);
  });
}

/** Has the withdrawal of a swap to another network proved as soon as its form is filled in, whatever the price will be. */
export function useCrossingAhead(
  swaps: {
    proveAhead: (leaving: CrossingLeaving) => void;
    dropAhead: () => void;
  } | null,
  leaving: CrossingLeaving | null,
  running: boolean,
) {
  const key = leaving ? JSON.stringify({ ...leaving, amount: String(leaving.amount) }) : '';
  useSettled(swaps, key, running, () => {
    if (leaving) swaps?.proveAhead(leaving);
  });
}

export type AheadPayment = { kind: 'send' | 'withdraw'; to: string; token: Symbol; amount: string };

/**
 * Has the payment proved as soon as its form is filled in, so the press sends it without that wait. `payment` is null
 * while the form cannot be sent. Returns the draw for the press: the one the proof pays, or a fresh one without a proof.
 */
export function useProofAhead(
  { pool, relayFor }: Pick<ReturnType<typeof useLocalAction>, 'pool' | 'relayFor'>,
  relay: Relay,
  payment: AheadPayment | null,
  running: boolean,
): () => Relay {
  const drawn = useRef<{ key: string; relay: Relay } | null>(null);
  const terms = [relay.relay, relay.relayerId, relay.fee, relay.feeFrom];
  const key = payment ? JSON.stringify([payment, terms]) : '';

  useSettled(pool, key, running, () => {
    if (!pool || !payment) return;
    const first = drawRelay(relay);
    drawn.current = { key, relay: first };
    try {
      const { kind, to, token, amount } = payment;
      pool.proveAhead(kind, to, localToken(token), amount, relayFor(first));
    } catch {
      // No relayer is left to pay: the press says so.
    }
  });

  return () => {
    const ahead = drawn.current;
    drawn.current = null;
    return ahead?.key === key ? ahead.relay : drawRelay(relay);
  };
}
