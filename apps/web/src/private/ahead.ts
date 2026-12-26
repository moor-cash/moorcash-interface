import type { PreparedTransaction } from '@moor/shielded';

/** How long a proof made ahead is worth sending: the fee it pays and its deadline were set when it was made. */
export const AHEAD_MS = 120_000;

/** `ready` is false while the proof is still being made. */
type Taken = { tx: Promise<PreparedTransaction>; ready: boolean };

/**
 * The one proof made while its form waits for the press. The prover takes proofs in turn, so a proof for terms that
 * have changed is stopped: the press must never wait behind it.
 */
export function aheadSlot(now: () => number = Date.now) {
  let slot: (Taken & { key: string; at: number; stop: AbortController }) | null = null;
  const drop = () => {
    slot?.stop.abort();
    slot = null;
  };
  return {
    drop,
    start(key: string, make: (signal: AbortSignal) => Promise<PreparedTransaction>) {
      drop();
      const stop = new AbortController();
      const mine = { key, at: now(), tx: make(stop.signal), stop, ready: false };
      slot = mine;
      mine.tx.then(
        () => {
          mine.ready = true;
        },
        // Nobody asked for this proof yet: the press makes its own and says what is wrong.
        () => {
          if (slot === mine) slot = null;
        },
      );
    },
    /** Hands over the proof for exactly these terms; null when there is none, and any other one is stopped. */
    take(key: string): Taken | null {
      const found = slot;
      if (!found || found.key !== key || now() - found.at >= AHEAD_MS) {
        drop();
        return null;
      }
      slot = null;
      return found;
    },
  };
}
