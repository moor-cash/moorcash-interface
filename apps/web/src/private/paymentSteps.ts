import {
  FeeNoteError,
  FollowUpError,
  PAYMENTS_PER_SEND,
  encodeAddress,
  payFollowUps,
  waitUntilSeen,
  type FeeLaneTerms,
  type PlannedPayment,
  type PreparedTransaction,
  type Scanner,
  type SpendPlan,
  type TransactionBuilder,
} from '@moor/shielded';
import { waitText } from '../lib/catchUp';
import { countDown } from '../lib/countdown';
import { silentLine, untilAnswered } from '../lib/keepAsking';
import type { ChainId } from '../lib/market';
import {
  FollowUpsUnpaidError,
  type Done,
  type LocalRelay,
  type LocalToken,
  type Progress,
  type SwapStep,
} from './localPool';
import { NotPossibleError } from './refusals';

/** How long to wait for the scanner to see a transaction: normally seconds (poolChains.ts), longer when blocks are late. */
const SEEN_TIMEOUT_MS = 300_000;

/** A transaction that went through, with the version of it that did: each relayer may be handed another. */
export type Sent = Done & { tx: PreparedTransaction };

/**
 * How the transactions of one action get to the chain: through the relayers, or from a wallet. The wallet is taken at the
 * press, so another one connected before the last step does not pay for it, nor show as its public sender.
 */
export type Way<Wallet> = { relay: LocalRelay } | { relay: null; wallet: Wallet };

export type RunOne<Wallet> = (
  progress: Progress,
  build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
  way: Way<Wallet>,
) => Promise<Sent>;

/**
 * Actions that take more than one transaction: a payment whose notes are combined first, and a swap that pays more
 * recipients than its proof has room for. How one transaction gets to the chain is the engine's own (`runOne`).
 */
export function paymentSteps<Wallet>({
  chain,
  scanSeconds,
  pollMs,
  scanner,
  builder,
  runOne,
  planned,
  fromAmount,
  payingNow,
  isClosed,
  onFollowUpPrepared,
  onFollowUpsDone,
  canRetryUncertain,
}: {
  chain: { id: ChainId; name: string };
  /** How far the scan stays behind the chain's head. */
  scanSeconds: number;
  pollMs: number;
  scanner: Scanner;
  builder: TransactionBuilder;
  runOne: RunOne<Wallet>;
  /** Runs a plan, with its refusals put in the user's words. */
  planned: <T>(plan: () => T) => T;
  /** The same terms, paid out of `token`'s own amount. */
  fromAmount: (
    token: LocalToken,
    terms: FeeLaneTerms | undefined,
    way: Way<Wallet>,
  ) => Promise<FeeLaneTerms | undefined>;
  /** The wallet connected now, for a press of its own. */
  payingNow: () => Wallet;
  isClosed: () => boolean;
  onFollowUpPrepared?: (
    tx: PreparedTransaction,
    recipients: readonly PlannedPayment[],
  ) => Promise<void>;
  onFollowUpsDone?: () => Promise<void>;
  canRetryUncertain?: (tx: PreparedTransaction) => Promise<boolean>;
}) {
  /** Reads the balance back. What was sent is mined by now, so failing here is not a failure to send. */
  const readBack = async (progress: Progress) => {
    progress('Syncing your balance');
    await scanner.sync().catch(() => undefined);
  };

  /** Waits until the note a merge made can be spent. The scanner stays behind the head, so it is not there at once. */
  const settled = async (progress: Progress, tx: PreparedTransaction, fromWallet: boolean) => {
    await readBack(progress);
    const spends = new Set(tx.spends.map((n) => n.nullifier));
    if (!scanner.notes().some((n) => spends.has(n.nullifier))) return;
    // Said here, since the wallet asking a second time would otherwise look like a mistake.
    const next = fromWallet ? ', then confirm once more' : '';
    const stop = countDown(scanSeconds, (left) => progress(`${left}${next}`));
    try {
      await waitUntilSeen({ scanner, pollMs, timeoutMs: SEEN_TIMEOUT_MS }, tx);
    } catch (e) {
      throw new NotPossibleError(
        `Your notes were combined, but Moor can’t see the new one yet. Try again in ${waitText(chain.id)}.`,
        { cause: e },
      );
    } finally {
      stop();
    }
  };

  /**
   * Merges first when the payment needs more than two notes (each merge a full transaction the scanner must see
   * before the next), then the payment itself. Every step is sent the same way as the payment.
   */
  const pay = async <P extends Pick<SpendPlan, 'merges' | 'needs'>>(
    progress: Progress,
    plan: () => P,
    merge: (plan: P, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (plan: P, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<Wallet>,
    onStep?: (step: SwapStep) => void,
  ): Promise<Sent> => {
    let seconds = 0;
    let step = 0;
    let left = planned(plan);
    while (left.merges > 0) {
      step++;
      const [index, total, now] = [step, step + left.merges - 1, left];
      onStep?.({ phase: 'merge', index, total });
      const note = (text: string) =>
        progress(`Combining your balance (${index} of ${total}): ${text}`);
      const merged = await runOne(note, (terms) => merge(now, terms), way);
      seconds += merged.proofSeconds;
      await settled(note, merged.tx, !way.relay);
      // Planned again before each step: a merge that paid its own relayer leaves less to cover, and prices move.
      left = planned(plan);
    }
    const last = left;
    const done = await runOne(progress, (terms) => build(last, terms), way);
    return { ...done, proofSeconds: done.proofSeconds + seconds, proofs: step + 1 };
  };

  /**
   * Pays the swap's recipients that did not fit in its proof, one follow-up private send per three, each sent the
   * same way as the swap. A failure leaves the swap done and hands back a retry for the recipients still unpaid.
   *
   * Provisional: ADR-0030 leaves open how follow-up sends are ordered and retried. Here they go in the order entered,
   * share the swap's relayer draw, wait up to five minutes each to be seen, and are retried only when the user asks.
   * A retry first syncs and crosses off every recipient a follow-up of this swap already paid, and waits while an
   * earlier send may still land (its notes held), so nobody is paid twice.
   */
  const followUp = async (
    swapTx: PreparedTransaction,
    /** The token bought, which is what these sends move. */
    token: LocalToken,
    swapDone: Done,
    progress: Progress,
    way: Way<Wallet>,
    onStep?: (step: SwapStep) => void,
    resume = false,
    previousFlight?: PreparedTransaction,
    wayOnRetry?: () => Way<Wallet>,
  ): Promise<Done> => {
    const owed = swapTx.swap?.followUps ?? [];
    if (owed.length === 0) return swapDone;
    await readBack(progress);
    const total = Math.ceil(owed.length / PAYMENTS_PER_SEND);
    let done = swapDone;
    let sent = 0;
    // A follow-up send that failed but may still land: no retry while its notes are held and unspent.
    let inFlight: PreparedTransaction | undefined = previousFlight;

    /** The owed recipients no follow-up of this swap has paid yet, read from the outgoing payments the scanner found. */
    const notPaidYet = (): PlannedPayment[] => {
      const record = scanner.swaps().find((s) => s.commitment === swapTx.commitments[0]);
      if (!record) return [...owed];
      const paid = new Map<string, number>();
      for (const p of scanner.sent()) {
        if (!p.followUp || p.swap !== record.position) continue;
        const key = `${p.recipient}:${p.value}`;
        paid.set(key, (paid.get(key) ?? 0) + 1);
      }
      return owed.filter((p) => {
        const key = `${encodeAddress(p.to)}:${p.amount}`;
        const count = paid.get(key) ?? 0;
        if (count > 0) paid.set(key, count - 1);
        return count === 0;
      });
    };

    const mayStillLand = (tx: PreparedTransaction) => {
      const unspent = new Set(scanner.notes().map((n) => n.nullifier));
      const now = BigInt(Math.floor(Date.now() / 1000));
      const holds = builder.holds;
      return tx.spends.some(
        (n) => unspent.has(n.nullifier) && (holds.get(n.nullifier) ?? 0n) >= now,
      );
    };

    const attempt = async (
      pending: readonly PlannedPayment[],
      progressNow: Progress,
      by: Way<Wallet>,
    ): Promise<Done> => {
      const first = total - Math.ceil(pending.length / PAYMENTS_PER_SEND);
      try {
        await payFollowUps({
          builder,
          scanner,
          swap: { ...swapTx, swap: { ...swapTx.swap!, followUps: pending } },
          pollMs,
          timeoutMs: SEEN_TIMEOUT_MS,
          submit: async (prepareSend) => {
            const batch = pending.slice(sent * PAYMENTS_PER_SEND, (sent + 1) * PAYMENTS_PER_SEND);
            const index = first + sent + 1;
            onStep?.({ phase: 'followUp', index, total });
            // The review's step list names the send; the button keeps the short note so it fits a phone.
            const step = await runOne(
              progressNow,
              async (terms) => {
                try {
                  const tx = await prepareSend(terms);
                  await onFollowUpPrepared?.(tx, batch);
                  return tx;
                } catch (e) {
                  if (!(e instanceof FeeNoteError)) throw e;
                  const tx = await prepareSend(await fromAmount(token, terms, by));
                  await onFollowUpPrepared?.(tx, batch);
                  return tx;
                }
              },
              by,
            );
            await readBack(progressNow);
            done = {
              ...done,
              proofSeconds: done.proofSeconds + step.proofSeconds,
              proofs: done.proofs + 1,
              txHash: step.txHash,
            };
          },
          onSent: () => {
            sent++;
          },
        });
        await onFollowUpsDone?.();
        return done;
      } catch (e) {
        if (!(e instanceof FollowUpError)) throw e;
        sent = 0;
        inFlight = e.prepared;
        throw new FollowUpsUnpaidError(done, e.remaining.length, retry, inFlight !== undefined, {
          cause: e.cause ?? e,
        });
      }
    };

    const retry = async (progressNow: Progress): Promise<Done> => {
      progressNow('Checking who is already paid');
      await untilAnswered(() => scanner.sync(), {
        wanted: () => !isClosed(),
        onMiss: () => progressNow(silentLine(chain.name)),
      });
      const pending = notPaidYet();
      if (pending.length === 0) {
        await onFollowUpsDone?.();
        return done;
      }
      if (
        inFlight &&
        (canRetryUncertain ? !(await canRetryUncertain(inFlight)) : mayStillLand(inFlight))
      )
        throw new FollowUpsUnpaidError(done, pending.length, retry, true);
      inFlight = undefined;
      const again = wayOnRetry
        ? wayOnRetry()
        : way.relay
          ? way
          : { relay: null, wallet: payingNow() };
      return attempt(pending, progressNow, again);
    };

    if (resume) {
      await scanner.sync();
      const pending = notPaidYet();
      if (pending.length === 0) {
        await onFollowUpsDone?.();
        return done;
      }
      throw new FollowUpsUnpaidError(done, pending.length, retry, !!inFlight);
    }
    return attempt(owed, progress, way);
  };

  return { pay, followUp };
}
