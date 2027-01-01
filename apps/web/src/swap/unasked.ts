import type { RegistryStatus } from '../lib/registry';
import type { LocalUnpaid } from '../private/localPool';
import type { Relay } from './privacy';

/** How often the app tries to pay the rest of a swap by itself before it asks. */
const TRIES = 3;

const failed = new Map<string, number>();

export const failsOf = (id: string) => failed.get(id) ?? 0;
/** Counts a try that failed; true when it was the last one. */
export function noteFail(id: string): boolean {
  failed.set(id, failsOf(id) + 1);
  return failsOf(id) >= TRIES;
}

/**
 * Who pays the rest of a swap. A relayer sends for the fee that was agreed to with the swap, so the app does it without
 * a press: `app soon` while the relayers are being read, `app later` when none can send right now. What the wallet has
 * to sign, or costs more by now, is the user's to decide.
 */
export function payerOf(
  { id, unaskedFee }: Pick<LocalUnpaid, 'id' | 'unaskedFee'>,
  relay: Pick<Relay, 'relay' | 'fee' | 'fallback' | 'noPool'>,
  relayers: RegistryStatus,
): 'app' | 'app soon' | 'app later' | 'user' {
  if (unaskedFee === null || failsOf(id) >= TRIES) return 'user';
  if (relay.relay === 'network' && !relay.noPool) return relay.fee <= unaskedFee ? 'app' : 'user';
  if (relay.fallback !== 'no-relayer') return 'user';
  return relayers === 'loading' ? 'app soon' : 'app later';
}
