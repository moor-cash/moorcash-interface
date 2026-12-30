import type { PreparedTransaction } from '@moor/shielded';
import type { Address } from 'viem';

import type { ChainId } from '../lib/market';
import type { aheadSlot } from './ahead';
import type { Done, LocalToken, Progress } from './localPool';
import { NotPossibleError } from './refusals';

export interface DepositorOptions<Wallet> {
  chain: ChainId;
  /** The wallet connected now. Asked at the press, so another one connected meanwhile does not pay. */
  paying: () => Wallet;
  /** Shared with the other payments: the prover makes one proof at a time. */
  ahead: ReturnType<typeof aheadSlot>;
  build: (params: {
    token: Address;
    amount: bigint;
    root: bigint;
    ahead?: { signal: AbortSignal };
  }) => Promise<PreparedTransaction>;
  /** A root the pool has now: its own word before the scan is done, the scan's afterwards. */
  root: () => Promise<bigint>;
  addressOf: (token: LocalToken) => Address;
  units: (token: LocalToken, amount: string) => bigint;
  /** Why the reserve cannot take this much; null when it can. */
  limit: (token: LocalToken, amount: bigint) => Promise<string | null>;
  keysChecked: () => boolean;
  confirmKeys: () => Promise<void>;
  /** Times a proof and reports its steps. */
  prove: (
    progress: Progress,
    build: () => Promise<PreparedTransaction>,
  ) => Promise<{ tx: PreparedTransaction; proofSeconds: number }>;
  /** The proof made ahead is still on its way. */
  onStillProving?: () => void;
  submit: (
    tx: PreparedTransaction,
    from: Wallet,
    progress: Progress,
  ) => Promise<{ txHash: string; sender: string }>;
}

/**
 * Deposits into the private balance. A deposit spends no note, so it needs neither the scan nor the balance: with a
 * long history to read, the wallet can pay in while the rest is still being checked.
 */
export function depositor<Wallet>(options: DepositorOptions<Wallet>) {
  const { ahead, build, root } = options;
  type Payment = { token: Address; amount: bigint };
  const paymentOf = (token: LocalToken, amount: string): Payment => ({
    token: options.addressOf(token),
    amount: options.units(token, amount),
  });
  const keyOf = ({ token, amount }: Payment) => ['deposit', token, amount].join();
  const buildNow = async (payment: Payment, signal?: AbortSignal) => {
    const at = await root();
    signal?.throwIfAborted();
    return build({ ...payment, root: at, ...(signal && { ahead: { signal } }) });
  };
  const proved = async (payment: Payment) => {
    const early = ahead.take(keyOf(payment));
    if (early && !early.ready) options.onStillProving?.();
    return (await early?.tx.catch(() => null)) ?? buildNow(payment);
  };

  return {
    chain: options.chain,
    deposit: async (token: LocalToken, amount: string, progress: Progress): Promise<Done> => {
      const from = options.paying();
      const payment = paymentOf(token, amount);
      if (payment.amount === 0n) throw new NotPossibleError('That amount is too small to deposit.');
      // Checked before the proof, so an amount the reserve cannot take is refused at once.
      const tooMuch = await options.limit(token, payment.amount);
      if (tooMuch) throw new Error(tooMuch);
      if (!options.keysChecked()) {
        progress('Sign once more in your wallet');
        await options.confirmKeys();
      }
      const { tx, proofSeconds } = await options.prove(progress, () => proved(payment));
      const sent = await options.submit(tx, from, progress);
      return { proofSeconds, ...sent, relayer: null, proofs: 1 };
    },
    /** Proves a filled-in deposit before the press. The wallet's second signature can still be missing. */
    proveDepositAhead: (token: LocalToken, amount: string) => {
      ahead.drop();
      try {
        const payment = paymentOf(token, amount);
        ahead.start(keyOf(payment), (signal) => buildNow(payment, signal));
      } catch {
        // The form says what is wrong with it, and so does the press.
      }
    },
    dropAhead: () => ahead.drop(),
  };
}
