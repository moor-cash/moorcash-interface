import { newCrossing } from '@moor/shielded';
import type { NotedCrossing, PreparedTransaction } from '@moor/shielded';
import type { Address, Hex } from 'viem';

/** What a swap to another chain takes out of the private balance, and what for. */
export type Withdrawn = {
  token: Address;
  amount: bigint;
  toChain: number;
  take: Hex;
  /** In 32 bytes; left out for the user's own private balance there. */
  receiver?: Hex;
};
type Withdrawal = { token: Address; amount: bigint; crossing: NotedCrossing };

export interface CrossingAheadOptions {
  contract: Address;
  /** The pool's one place for a proof made before the press. `take` gives null for one that is of no use any more. */
  early: {
    start: (key: string, make: (signal: AbortSignal) => Promise<PreparedTransaction>) => void;
    take: (key: string) => Promise<PreparedTransaction | null>;
    drop: () => void;
  };
  prove: (withdrawal: Withdrawal, signal?: AbortSignal) => Promise<PreparedTransaction>;
}

const termsOf = ({ token, amount, toChain, take, receiver }: Withdrawn) =>
  [token, amount, toChain, take, receiver].join();
const keyOf = ({ token, amount, crossing }: Withdrawal) =>
  ['crossing', token, amount, crossing.salt].join();

/**
 * The withdrawal a swap to another chain begins with, proved while its form waits for the press. Neither the price nor
 * the relayer's fee is in the proof: the account it pays signs for those, in no time.
 */
export function crossingAhead({ contract, early, prove }: CrossingAheadOptions) {
  let begun: { terms: string; crossing: NotedCrossing } | null = null;
  const fresh = ({ toChain, take, receiver }: Withdrawn) =>
    newCrossing({ contract, toChain, takeToken: take, ...(receiver && { receiver }) });

  return {
    start: (leaving: Withdrawn) => {
      const { token, amount } = leaving;
      const withdrawal = { token, amount, crossing: fresh(leaving) };
      begun = { terms: termsOf(leaving), crossing: withdrawal.crossing };
      early.start(keyOf(withdrawal), (signal) => prove(withdrawal, signal));
    },
    drop: () => {
      begun = null;
      early.drop();
    },
    /** The one that is proved already, or a new one. Each is for one swap only: its account is used once. */
    crossingFor: (leaving: Withdrawn): NotedCrossing => {
      const mine = begun?.terms === termsOf(leaving) ? begun.crossing : fresh(leaving);
      begun = null;
      return mine;
    },
    withdraw: async (withdrawal: Withdrawal): Promise<PreparedTransaction> =>
      (await early.take(keyOf(withdrawal))) ?? prove(withdrawal),
  };
}
