import {
  TOKEN_ACCOUNT_BYTES,
  keptTransaction,
  payersCost,
  sponsoredTransaction,
  type Instruction,
  type Nonce,
  type SolanaAddress,
  type SolanaRpc,
} from '@moor/shielded/solana';

import type { SolanaRelayer } from '../lib/solanaRelayers';
import { NotPossibleError } from './refusals';
import { SolanaRelayError, type SolanaJob, type SolanaSponsor, type WaitsFor } from './solanaRelay';

/**
 * A one-time key has no SOL. A relayer pays the network for it and takes its fee out of the same transaction, so what the
 * fee has to be is known before anything is signed.
 */
export type Payer = SolanaRelayer & { sponsor: SolanaSponsor };
export type Limits = { units: number; loadedBytes?: number };
/** What the network has somebody leave with an account, in lamports: an empty one, a token account, one of any size. */
export type Rents = { empty: bigint; account: bigint; of: (bytes: number) => bigint };

const LAMPORTS = 10n ** 9n;
/** A blockhash is good for about a minute. */
const LANDED_MS = 75_000;
/** For a node to show what the relayer already knows. */
const SETTLE_MS = 6_000;
const POLL_MS = 400;
/** While the relayer is still sending, the chain is asked less often. */
const LOOK_EVERY = 3;
const TRIES = 3;
/** Fees are agreed to with the price. One that has risen by more than this since is not paid without a word. */
const MOST_FEE_RISE = 2n;

export function solanaSponsorship({
  rpc,
  payers,
  pollMs = POLL_MS,
  landedMs = LANDED_MS,
  settleMs = SETTLE_MS,
}: {
  rpc: Pick<SolanaRpc, 'rent' | 'blockhash'>;
  /** The relayers as they are now, the one to ask first at the front. */
  payers: () => Promise<readonly SolanaRelayer[]>;
  pollMs?: number;
  landedMs?: number;
  settleMs?: number;
}) {
  const wait = () => new Promise((resolve) => setTimeout(resolve, pollMs));
  /** Those that pay for keys, the one to ask first at the front. */
  const all = async (): Promise<Payer[]> => {
    const found = (await payers()).filter((r): r is Payer => r.sponsor !== null);
    if (found.length === 0)
      throw new NotPossibleError('No relayer on Solana carries this right now.');
    return found;
  };

  return {
    wait,
    landedMs,
    all,
    payer: async (): Promise<Payer> => (await all())[0]!,
    rents: async (): Promise<Rents> => {
      const [empty, account] = await Promise.all([rpc.rent(0), rpc.rent(TOKEN_ACCOUNT_BYTES)]);
      const each = (account - empty) / BigInt(TOKEN_ACCOUNT_BYTES);
      return { empty, account, of: (bytes: number) => empty + each * BigInt(bytes) };
    },
    /**
     * What the relayer asks for paying these, in the coin the key has at the end. `leastFee` is what it said when it
     * turned down the one before.
     */
    feeFor: (
      { address, sponsor: { perSol, priorityFee } }: Payer,
      mint: SolanaAddress,
      rents: Rents,
      instructions: readonly Instruction[],
      leastFee = 0n,
    ): bigint => {
      const asked = perSol.get(mint);
      if (asked === undefined)
        throw new NotPossibleError('No relayer takes its fee in this coin right now.');
      const cost = payersCost({
        ...{ instructions, payer: address, rent: rents.account, priorityFee },
      });
      const fee = cost > 0n ? (cost * asked + LAMPORTS - 1n) / LAMPORTS : 0n;
      if (leastFee > fee * MOST_FEE_RISE)
        throw new NotPossibleError('The relayer asks for more than it said.');
      return leastFee > fee ? leastFee : fee;
    },
    /**
     * Has the relayer send a key's transaction, and waits for the chain to show that it is through. What the relayer says
     * only tells when to stop waiting. Returns the relayer's name for it.
     */
    send: async (
      { relay, address, sponsor: { priorityFee } }: Payer,
      secret: Uint8Array,
      instructions: readonly Instruction[],
      limits: Limits,
      isThrough: () => Promise<boolean>,
    ): Promise<string | null> => {
      const { blockhash } = await rpc.blockhash();
      const transaction = sponsoredTransaction({
        ...{ secret, payer: address, instructions, blockhash, limits: { ...limits, priorityFee } },
      });
      // A lost answer says nothing. The same transaction has the same job, so it is posted again.
      const ask = (job: SolanaJob | null): Promise<SolanaJob | null> =>
        (job ? relay.job(job.id) : relay.sponsor(transaction)).catch((e: unknown) => {
          if (!job && e instanceof SolanaRelayError) throw e;
          return job;
        });
      let job = await ask(null);
      let until = Date.now() + landedMs;
      for (let round = 1; ; round++) {
        const isOver = job?.status === 'landed' || job?.status === 'failed';
        if (isOver) until = Math.min(until, Date.now() + settleMs);
        do {
          const isLooking = job?.status !== 'sending' || round % LOOK_EVERY === 0;
          if (isLooking && (await isThrough().catch(() => false))) return job?.id ?? null;
          if (Date.now() >= until)
            throw new SolanaRelayError('not_landed', 'it is not on chain', job?.reason);
          await wait();
        } while (isOver);
        job = await ask(job);
      }
    },
    /** Leaves a key's transaction with the relayer that lent the nonce, until its money is there. */
    keep: (
      { relay, address, sponsor: { priorityFee } }: Payer,
      secret: Uint8Array,
      instructions: readonly Instruction[],
      limits: Limits,
      nonce: Nonce,
      waitsFor: WaitsFor,
    ): Promise<string> =>
      relay.keep(
        keptTransaction({
          ...{ secret, nonce, payer: address, instructions, limits: { ...limits, priorityFee } },
        }),
        ...([nonce.nonce, waitsFor] as const),
      ),
    /** Tries again with what the relayer now asks, or as the world is a moment later. */
    again: async <T>(attempt: (leastFee: bigint) => Promise<T>): Promise<T> => {
      let leastFee = 0n;
      for (let tries = 1; ; tries++) {
        try {
          return await attempt(leastFee);
        } catch (e) {
          if (!(e instanceof SolanaRelayError) || tries === TRIES) throw e;
          leastFee = e.requiredFee ?? leastFee;
        }
      }
    },
  };
}
