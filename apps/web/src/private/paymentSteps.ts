import {
  FeeNoteError,
  FollowUpError,
  decodeAddress,
  encodeAddress,
  payFollowUps,
  payOwed,
  waitUntilSeen,
  type FeeLaneTerms,
  type PlannedPayment,
  type PreparedTransaction,
  type Scanner,
  type SpendPlan,
  type TransactionBuilder,
  type UnpaidSwap,
  type UnpaidSwaps,
} from '@moor/shielded';
import type { Address } from 'viem';

import { waitText } from '../lib/catchUp';
import { countDown } from '../lib/countdown';
import { silentLine, untilAnswered } from '../lib/keepAsking';
import type { ChainId } from '../lib/market';
import { isTaken, take } from '../lib/soleUse';
import { fromUnits } from '../lib/units';
import {
  FollowUpsUnpaidError,
  type Done,
  type LocalRelay,
  type LocalToken,
  type LocalUnpaid,
  type Progress,
  type SwapStep,
} from './localPool';
import { NotPossibleError } from './refusals';

/** How long to wait for the scanner to see a transaction: normally seconds (poolChains.ts), longer when blocks are late. */
const SEEN_TIMEOUT_MS = 300_000;
/** How far the clocks of this device and the chain may be apart. */
const CLOCKS_SECONDS = 60n;
const DAY = 86_400n;
/** How long after its deadline a swap that is nowhere on chain is let go of. Nothing waits for it meanwhile. */
const GONE_SECONDS = DAY;
/** How long the press that started a swap also counts as a yes to the sends after it. */
const UNASKED_SECONDS = DAY;
/** Gas moves between the press and a later visit. A fee above this part of the one seen then needs a new yes. */
const UNASKED_FEE = 1.2;

/** A transaction that went through, with the version of it that did: each relayer may be handed another. */
/** `job` is what the relayer calls it, when one sent it. */
export type Sent = Done & { tx: PreparedTransaction; job?: string };

/**
 * How the transactions of one action get to the chain: through the relayers, or from a wallet. The wallet is taken at the
 * press, so another one connected before the last step does not pay for it, nor show as its public sender.
 */
export type Way<Wallet> = { relay: LocalRelay } | { relay: null; wallet: Wallet };

export type RunOne<Wallet> = (
  progress: Progress,
  /** `relayer` is the one about to be asked, whom the order of a one-time account names. */
  build: (relay?: FeeLaneTerms, relayer?: { address: Address }) => Promise<PreparedTransaction>,
  way: Way<Wallet>,
  /** Gas of a transaction that relayers are paid for by its size, and not by their one published fee. */
  gas?: bigint,
) => Promise<Sent>;

/** Two pages must not pay the same people, and one that is at it does not need another to offer it. */
const lockOf = (commitment: bigint) => `moor-unpaid-${commitment}`;

const seconds = () => BigInt(Math.floor(Date.now() / 1000));

/** Who a swap still has to pay once it is on chain; null when its proof pays everyone. */
const owedAfter = (tx: PreparedTransaction, relay: LocalRelay | null): UnpaidSwap | null =>
  tx.swap && tx.swap.followUps.length > 0
    ? {
        commitment: tx.commitments[0],
        token: tx.swap.tokenOut,
        owed: tx.swap.followUps.map((p) => ({ to: encodeAddress(p.to), amount: p.amount })),
        deadline: tx.extData.deadline,
        ...(relay?.fee !== undefined && { fee: relay.fee }),
      }
    : null;

/** What is left to do for a swap that is made. */
type Rest = {
  swap: UnpaidSwap;
  /** The swap itself, while the page that made it is still there. */
  tx?: PreparedTransaction;
  /** The token bought, which is what these sends move. */
  token: LocalToken;
  done: Done;
  onStep?: ((step: SwapStep) => void) | undefined;
};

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
  unpaid,
  tokenOf,
  decimalsOf,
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
  /** Where the browser keeps nothing it fails: what a swap still owes is then known to this page alone. */
  unpaid: Pick<UnpaidSwaps, 'all' | 'save' | 'remove'>;
  tokenOf: (address: Address) => LocalToken | null;
  decimalsOf: (token: LocalToken) => number;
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

  /** The swaps this page is busy with, each with the way to let go of it. */
  const busy = new Map<bigint, () => void>();
  const letGo = (commitment: bigint) => {
    busy.get(commitment)?.();
    busy.delete(commitment);
  };
  /** What the browser did not take. */
  const unkept = new Map<bigint, UnpaidSwap>();
  const write = async (swap: UnpaidSwap) => {
    const isKept = await unpaid.save(swap).then(
      () => true,
      () => false,
    );
    if (isKept) unkept.delete(swap.commitment);
    else unkept.set(swap.commitment, swap);
  };
  /** Writes down who the swap owes before anyone else has it: the page can be gone at any moment after that. */
  const keep = async (swap: UnpaidSwap) => {
    const free = await take(lockOf(swap.commitment));
    if (free) busy.set(swap.commitment, free);
    await write(swap);
  };
  const forget = async (commitment: bigint) => {
    unkept.delete(commitment);
    await unpaid.remove(commitment).catch(() => undefined);
  };
  const kept = async () => {
    const saved = await unpaid.all().catch(() => []);
    return [...saved.filter((s) => !unkept.has(s.commitment)), ...unkept.values()];
  };

  /**
   * Merges first when the payment needs more than two notes (each merge a full transaction the scanner must see
   * before the next), then the payment itself. Every step is sent the same way as the payment.
   */
  const pay = async <P extends Pick<SpendPlan, 'merges' | 'needs'>>(
    progress: Progress,
    plan: () => P,
    merge: (plan: P, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (
      plan: P,
      relay?: FeeLaneTerms,
      relayer?: { address: Address },
    ) => Promise<PreparedTransaction>,
    way: Way<Wallet>,
    onStep?: (step: SwapStep) => void,
    /** Of the payment itself; the merges cost what every other transaction does. */
    gas?: bigint,
  ): Promise<Sent> => {
    let spentSeconds = 0;
    let step = 0;
    let left = planned(plan);
    while (left.merges > 0) {
      step++;
      const [index, total, now] = [step, step + left.merges - 1, left];
      onStep?.({ phase: 'merge', index, total });
      const note = (text: string) =>
        progress(`Combining your balance (${index} of ${total}): ${text}`);
      const merged = await runOne(note, (terms) => merge(now, terms), way);
      spentSeconds += merged.proofSeconds;
      await settled(note, merged.tx, !way.relay);
      // Planned again before each step: a merge that paid its own relayer leaves less to cover, and prices move.
      left = planned(plan);
    }
    const last = left;
    const made = new Set<bigint>();
    try {
      const done = await runOne(
        progress,
        async (terms, relayer) => {
          const tx = await build(last, terms, relayer);
          const swap = owedAfter(tx, way.relay);
          if (swap) {
            made.add(swap.commitment);
            await keep(swap);
          }
          return tx;
        },
        way,
        gas,
      );
      // The follow-up sends come next, and let go of it themselves.
      made.delete(done.tx.commitments[0]);
      return { ...done, proofSeconds: done.proofSeconds + spentSeconds, proofs: step + 1 };
    } finally {
      made.forEach(letGo);
    }
  };

  const recordOf = (swap: UnpaidSwap) =>
    scanner.swaps().find((s) => s.commitment === swap.commitment);

  /** The owed recipients no follow-up of this swap has paid yet, read from the outgoing payments the scanner found. */
  const stillOwed = (swap: UnpaidSwap): UnpaidSwap['owed'] => {
    const record = recordOf(swap);
    if (!record) return swap.owed;
    const paid = new Map<string, number>();
    for (const p of scanner.sent()) {
      if (!p.followUp || p.swap !== record.position) continue;
      const key = `${p.recipient}:${p.value}`;
      paid.set(key, (paid.get(key) ?? 0) + 1);
    }
    return swap.owed.filter((p) => {
      const key = `${p.to}:${p.amount}`;
      const count = paid.get(key) ?? 0;
      if (count > 0) paid.set(key, count - 1);
      return count === 0;
    });
  };

  /**
   * Whether the last send handed over can still arrive. It cannot once one of its notes is spent: by itself, and then
   * the scanner has its payments too, or by something else. The scan is read with its usual delay.
   */
  const mayLand = ({ sending }: UnpaidSwap) => {
    if (!sending || sending.deadline + BigInt(scanSeconds) + CLOCKS_SECONDS < seconds())
      return false;
    const notes = scanner.notes({ includeSpent: true });
    const spent = new Set(notes.filter((n) => n.spent).map((n) => n.nullifier));
    return !sending.nullifiers.some((n) => spent.has(n));
  };

  const remember = async (rest: Rest, sending: UnpaidSwap['sending']) => {
    const { sending: _, ...swap } = rest.swap;
    rest.swap = { ...swap, ...(sending && { sending }) };
    await write(rest.swap);
  };

  const unpaidError = (
    rest: Rest,
    left: number,
    way: Way<Wallet>,
    pending: boolean,
    cause?: unknown,
  ) =>
    new FollowUpsUnpaidError(
      rest.done,
      left,
      async (progress) => {
        await payRest(rest, progress, way.relay ? way : { relay: null, wallet: payingNow() });
        return rest.done;
      },
      pending,
      { cause },
    );

  const send = async (
    rest: Rest,
    owed: UnpaidSwap['owed'],
    progress: Progress,
    way: Way<Wallet>,
  ): Promise<void> => {
    const total = Math.ceil(rest.swap.owed.length / 3);
    const first = total - Math.ceil(owed.length / 3);
    const payments = owed.map((p): PlannedPayment => ({ ...p, to: decodeAddress(p.to) }));
    let sent = 0;
    const handedOver = async (tx: PreparedTransaction) => {
      const nullifiers = tx.spends.map((n) => n.nullifier);
      await remember(rest, { nullifiers, deadline: tx.extData.deadline });
      return tx;
    };
    const options = {
      builder,
      scanner,
      pollMs,
      timeoutMs: SEEN_TIMEOUT_MS,
      submit: async (
        prepareSend: (terms?: FeeLaneTerms) => Promise<PreparedTransaction>,
      ): Promise<void> => {
        const index = first + sent + 1;
        rest.onStep?.({ phase: 'followUp', index, total });
        // The review's step list names the send; the button keeps the short note so it fits a phone.
        const step = await runOne(
          progress,
          async (terms) => {
            try {
              return await handedOver(await prepareSend(terms));
            } catch (e) {
              if (!(e instanceof FeeNoteError)) throw e;
              return handedOver(await prepareSend(await fromAmount(rest.token, terms, way)));
            }
          },
          way,
        );
        await readBack(progress);
        rest.done = {
          ...rest.done,
          proofSeconds: rest.done.proofSeconds + step.proofSeconds,
          proofs: rest.done.proofs + 1,
          txHash: step.txHash,
        };
      },
      onSent: () => {
        sent++;
      },
    };
    try {
      const record = recordOf(rest.swap);
      if (record) await payOwed({ ...options, swap: record, payments });
      else if (rest.tx)
        await payFollowUps({
          ...options,
          swap: { ...rest.tx, swap: { ...rest.tx.swap!, followUps: payments } },
        });
      else
        throw new NotPossibleError(
          `Moor can’t see this swap on ${chain.name} right now. Nothing was sent. Try again in a minute.`,
        );
      await forget(rest.swap.commitment);
    } catch (e) {
      if (!(e instanceof FollowUpError)) throw e;
      // Without it nothing that went out can still arrive, so the next try need not wait.
      if (!e.prepared) await remember(rest, undefined);
      throw unpaidError(rest, e.remaining.length, way, e.prepared !== undefined, e.cause ?? e);
    }
  };

  /**
   * Pays the swap's recipients that did not fit in its proof, one follow-up private send per three, each sent the
   * same way as the swap. A failure leaves the swap done and hands back a retry for the recipients still unpaid.
   *
   * Provisional: ADR-0030 leaves open how follow-up sends are ordered and retried. Here they go in the order entered,
   * share the swap's relayer draw and wait up to five minutes each to be seen. Through a relayer the app tries again by
   * itself (`unaskedFee`); from the wallet, which has to sign, only when the user asks.
   */
  const followUp = async (
    tx: PreparedTransaction,
    token: LocalToken,
    done: Done,
    progress: Progress,
    way: Way<Wallet>,
    onStep?: (step: SwapStep) => void,
  ): Promise<Done> => {
    const swap = owedAfter(tx, way.relay);
    if (!swap) return done;
    const rest: Rest = { swap, tx, token, done, onStep };
    try {
      await readBack(progress);
      await send(rest, swap.owed, progress, way);
      return rest.done;
    } finally {
      letGo(swap.commitment);
    }
  };

  /**
   * Pays whoever a swap still owes, and nobody twice: it first syncs and crosses off every recipient a follow-up of
   * this swap already paid, and waits while an earlier send may still arrive. Resolves to how many it paid.
   */
  const payRest = async (rest: Rest, progress: Progress, way: Way<Wallet>): Promise<number> => {
    const { commitment } = rest.swap;
    const free = await take(lockOf(commitment));
    if (!free)
      throw new NotPossibleError(
        'These payments are already on their way, maybe from another tab.',
      );
    try {
      progress('Checking who is already paid');
      await untilAnswered(() => scanner.sync(), {
        wanted: () => !isClosed(),
        onMiss: () => progress(silentLine(chain.name)),
      });
      const owed = stillOwed(rest.swap);
      if (owed.length === 0) {
        await forget(commitment);
        return 0;
      }
      // Another tab can have tried since.
      const elsewhere = (await kept()).find((s) => s.commitment === commitment);
      if (mayLand(rest.swap) || (elsewhere && mayLand(elsewhere)))
        throw unpaidError(rest, owed.length, way, true);
      await send(rest, owed, progress, way);
      return owed.length;
    } finally {
      free();
    }
  };

  /** See `LocalUnpaid`. Somebody who was paid by hand since the swap may be one the user meant to settle that way. */
  const unaskedFee = (swap: UnpaidSwap): number | null => {
    const record = recordOf(swap);
    if (!record || swap.fee === undefined || seconds() > swap.deadline + UNASKED_SECONDS)
      return null;
    const owed = new Set(swap.owed.map((p) => p.to));
    const isPaidByHand = scanner
      .sent()
      .some((p) => p.swap === undefined && p.position > record.position && owed.has(p.recipient));
    return isPaidByHand ? null : swap.fee * UNASKED_FEE;
  };

  /** True once no block can hold the swap any more, which a scan past its deadline shows. */
  const neverCame = async (swap: UnpaidSwap) => {
    if (scanner.unread > 0 || seconds() < swap.deadline + GONE_SECONDS) return false;
    return scanner.sync().then(
      () => !recordOf(swap),
      () => false,
    );
  };

  /**
   * The swaps on chain that still owe someone while nothing is paying them: the page went away halfway, or a send
   * failed. One that was refused, or has yet to arrive, is never among them, and none stands in the way of another swap.
   */
  const unpaidSwaps = async (): Promise<LocalUnpaid[]> => {
    const rows: LocalUnpaid[] = [];
    // A list that cannot be read is no empty one, so whoever asked has to ask again. What only this page knows shows
    // all the same.
    for (const swap of unkept.size > 0 ? await kept() : await unpaid.all()) {
      if (await isTaken(lockOf(swap.commitment))) continue;
      const owed = recordOf(swap) ? stillOwed(swap) : null;
      if (owed ? owed.length === 0 : await neverCame(swap)) await forget(swap.commitment);
      const token = tokenOf(swap.token);
      if (!owed?.length || !token) continue;
      const amountOf = (amount: bigint) => fromUnits(amount, decimalsOf(token));
      rows.push({
        id: String(swap.commitment),
        token,
        owed: owed.map((p) => ({ to: p.to, amount: amountOf(p.amount) })),
        pending: mayLand(swap),
        unaskedFee: unaskedFee(swap),
      });
    }
    return rows;
  };

  /** Pays what one of `unpaidSwaps` owes; resolves to how many that were, none when another tab was first. */
  const payUnpaid = async (id: string, progress: Progress, way: Way<Wallet>): Promise<number> => {
    const swap = (await kept()).find((s) => String(s.commitment) === id);
    const token = swap && tokenOf(swap.token);
    if (!swap || !token) return 0;
    const done: Done = { proofSeconds: 0, txHash: '', relayer: null, proofs: 0 };
    return payRest({ swap, token, done }, progress, way);
  };

  return {
    pay,
    followUp,
    unpaidSwaps,
    payUnpaid,
    /** Takes the swap off the list with nobody paid. What they would have got stays in the balance. */
    dropUnpaid: (id: string) => forget(BigInt(id)),
  };
}
