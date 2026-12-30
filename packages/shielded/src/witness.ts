import { sha256 } from '@noble/hashes/sha2';
import { utf8ToBytes } from '@noble/hashes/utils';
import {
  BaseError,
  RpcRequestError,
  TransactionReceiptNotFoundError,
  bytesToHex,
  getAddress,
  parseEventLogs,
} from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { inTurns } from './pace';
import { POOL_LOGS, RESERVE_LOGS, poolReader } from './rpc';
import { NodesDisagreeError } from './scanner';
import type {
  FullSource,
  ListedEvents,
  PoolEvent,
  PoolEventSource,
  WitnessedSource,
} from './scanner';
import { keyOf } from './store';
import type { Unconfirmed } from './store';
import type { PoolList } from './transaction-list';

/**
 * What another node tells of some transactions: every event of the pool in each. One it does not have, too old or too
 * new for it, is left out. It fails when the node does not answer.
 */
export type Witness = (transactions: Hex[]) => Promise<ReadonlyMap<Hex, PoolEvent[]>>;

/** Transactions a witness is asked for in one go, some 12 kB each, and how many times over at once. */
const ASKED_AT_ONCE = 50;
const TURNS_AT_ONCE = 3;
/** The same for what nobody is waiting for. */
const LATER_AT_ONCE = 2;

/** What one witness gets to answer, and all of them together: a scan waits for this, and its owner for the scan. */
const PATIENCE_MS = 3_000;
const PATIENCE_IN_ALL_MS = 5_000;

/** How long a node that did not answer is left alone: doubled each time in a row, up to the most. */
const REST_MS = 30_000;
const LONGEST_REST_MS = 5 * 60_000;
/** The same for one that answered just before: a busy node lets a question drop now and then. */
const SLIP_MS = 3_000;

/** How often the source is read before two nodes are taken to disagree, and the pause between: a slip passes. */
const READINGS = 3;
const PAUSE_MS = 1_000;

/** Pause before a transaction that another node did not have is asked for again: doubled each time, up to the most. */
const ASK_AGAIN_MS = 6_000;
const LONGEST_PAUSE_MS = 2 * 60_000;
/**
 * A node that still lacks a transaction after this long is taken to have dropped it, not to be behind. Nothing waits for
 * its word any more. It is no word either, so whether another node tells the same stays open.
 */
const BEHIND_MS = 10 * 60_000;

const isMissing = (e: unknown) =>
  e instanceof BaseError && e.walk((c) => c instanceof TransactionReceiptNotFoundError) !== null;
/** The node answered, and refused this one: it dropped old blocks, say. */
const isRefusal = (e: unknown): e is BaseError =>
  e instanceof BaseError && e.walk((c) => c instanceof RpcRequestError) !== null;

/** A node asked for receipts, which it still has where it no longer searches old logs. */
export function receiptWitness(client: PublicClient, pool: Address, forwarder?: Address): Witness {
  const read = poolReader(client, pool);
  const own = [pool, ...(forwarder ? [forwarder] : [])].map((a) => getAddress(a));

  return async (transactions) => {
    const refusals: Error[] = [];
    const [reserves, receipts] = await Promise.all([
      read.reserves(),
      Promise.all(
        transactions.map((hash) =>
          client.getTransactionReceipt({ hash }).catch((e: unknown) => {
            if (isMissing(e)) return null;
            if (!isRefusal(e)) throw e;
            refusals.push(e);
            return null;
          }),
        ),
      ),
    ]);
    // One that turns everything down has not answered; one that does so now and then only lacks some.
    const [refusal] = refusals;
    if (refusal && receipts.every((r) => r === null)) throw refusal;
    const told = new Map<Hex, PoolEvent[]>();
    receipts.forEach((receipt, i) => {
      if (receipt === null) return;
      const from = (contracts: readonly Address[]) =>
        receipt.logs.filter((log) => contracts.includes(getAddress(log.address)));
      told.set(transactions[i]!, [
        ...read.poolEvents(parseEventLogs({ abi: POOL_LOGS, logs: from(own), strict: true })),
        ...read.reserveEvents(
          parseEventLogs({ abi: RESERVE_LOGS, logs: from(reserves), strict: true }),
        ),
      ]);
    });
    return told;
  };
}

/** Everything an event says but its time, which nodes may leave out. */
const wording = ({ blockTimestamp: _, ...event }: PoolEvent) =>
  JSON.stringify(
    Object.entries(event).sort(([a], [b]) => (a < b ? -1 : 1)),
    (_key, value: unknown) => {
      if (typeof value === 'bigint') return value.toString();
      return value instanceof Uint8Array ? bytesToHex(value) : value;
    },
  );
const storyOf = (events: readonly PoolEvent[]): Hex =>
  bytesToHex(sha256(utf8ToBytes(events.map(wording).sort().join('\n'))));

/** What one node told of a transaction: enough to compare, and small enough to keep. */
type Told = Omit<Unconfirmed, 'teller'>;

function byTransaction(events: readonly PoolEvent[]): Told[] {
  const transactions = new Map<Hex, PoolEvent[]>();
  for (const event of events) {
    const own = transactions.get(event.transactionHash!);
    if (own) own.push(event);
    else transactions.set(event.transactionHash!, [event]);
  }
  return [...transactions].map(([transaction, own]) => ({
    ...{ transaction, block: own[0]!.blockNumber, story: storyOf(own) },
  }));
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A transaction that went out without the word of another node. */
interface Open extends Unconfirmed {
  /** The store says that this is waiting, so what was made of it is no danger there. */
  written: boolean;
  /** No scan waits while it is asked about: a list answers for it, or it was written down before. */
  behind: boolean;
  /** Since when nodes answer that they do not have it, with no silence in between. */
  lackingSince?: number;
  /** They seem to have dropped it, so what was made of it may be saved. */
  dropped: boolean;
  askAt: number;
  looks: number;
}

/** What is said of it elsewhere, without what is only kept here. */
const plain = ({ transaction, block, story, teller }: Unconfirmed): Unconfirmed => ({
  ...{ transaction, block, story },
  ...(teller !== undefined && { teller }),
});

export interface WitnessOptions {
  onDispute?: () => void;
  /**
   * Transactions that another node told otherwise, and none the same way since. Give the same set to a later source of
   * the same pool, or it starts out trusting what this one found to be in doubt.
   */
  disputed?: Set<Hex>;
  /** Which node told these events, by a name that still means the same in a later session. */
  tellerOf?: (events: readonly PoolEvent[]) => string | undefined;
}

/**
 * A source whose events count only once another node tells the same. The pool can confirm how many payments there were
 * and which, but not what their ciphertexts say, and a wrong one would leave a payment out of a balance without a
 * word. Every transaction is asked for, whoever is scanning, so the other node learns nothing about the account.
 *
 * One node siding with the source is enough. While none answers the events pass, since nobody can wait for a node that
 * is down, and the scan asks again later (`recheck`). None of it is saved before (`unconfirmedFrom`), unless the store
 * says with it what is left to ask (`unconfirmed`); a later session goes on with that (`askAbout`). It is over only
 * once a node has told the very same (`told`), whoever asked and however often the transaction was read since. Once a
 * node has told a transaction otherwise, silence does not let it pass any more, and what was made of it has to go
 * (`refused`).
 */
export function witnessedSource(
  source: FullSource,
  /** The nodes that can speak to what `teller` told, in the order to ask them: all but that one. */
  witnesses: (teller: string | undefined) => readonly Witness[],
  { onDispute, disputed = new Set(), tellerOf = () => undefined }: WitnessOptions = {},
): WitnessedSource {
  const turn = inTurns(TURNS_AT_ONCE);
  const laterTurn = inTurns(LATER_AT_ONCE);
  /** Until when a node is left alone, and for how long after the next time it does not answer. */
  const resting = new Map<Witness, { until: number; next: number }>();
  /** All of these by transaction and story: read twice, one can have been told in two ways. */
  const open = new Map<string, Open>();
  const refused = new Map<string, Unconfirmed>();
  const confirmed = new Set<string>();
  let onRefused: (() => void) | undefined;

  const isResting = (witness: Witness) => performance.now() < (resting.get(witness)?.until ?? 0);

  /** What no other node confirms, whether one tells it otherwise, and whether any of them answered. */
  async function ask(told: readonly Told[], others: readonly Witness[]) {
    let left = told;
    const against = new Set<Told>();
    let answered = false;
    const end = performance.now() + PATIENCE_IN_ALL_MS;
    for (const witness of others) {
      const patience = Math.min(PATIENCE_MS, end - performance.now());
      if (left.length === 0 || patience <= 0) break;
      if (isResting(witness)) continue;
      const asked = [...new Set(left.map(({ transaction }) => transaction))];
      const theirs = await within(witness(asked), patience).catch(() => undefined);
      if (theirs === undefined) {
        // Asked about several parts at once, it fails them all together: that is one time.
        if (isResting(witness)) continue;
        const pause = resting.get(witness)?.next ?? REST_MS;
        const next = Math.min(Math.max(REST_MS, pause * 2), LONGEST_REST_MS);
        resting.set(witness, { until: performance.now() + pause, next });
        continue;
      }
      answered = true;
      resting.set(witness, { until: 0, next: SLIP_MS });
      left = left.filter((one) => {
        const other = theirs.get(one.transaction);
        if (other === undefined) return true;
        if (storyOf(other) === one.story) return false;
        against.add(one);
        return true;
      });
    }
    return { left: new Set(left), against, answered };
  }

  /** Puts down how it went with one, and says whether it cannot count. */
  function settle(
    one: Unconfirmed,
    { left, against, answered }: Awaited<ReturnType<typeof ask>>,
    behind: boolean,
  ): boolean {
    const { transaction } = one;
    const key = keyOf(one);
    const before = open.get(key);
    const now = performance.now();
    const pass = () => {
      if (before) confirmed.add(key);
      open.delete(key);
      return false;
    };
    if (!left.has(one)) {
      disputed.delete(transaction);
      return pass();
    }
    if (against.has(one)) disputed.add(transaction);
    if (disputed.has(transaction)) {
      // It has counted, so somebody has to hear of it.
      if (before) refused.set(key, one);
      open.delete(key);
      return true;
    }
    const lackingSince = answered ? (before?.lackingSince ?? now) : undefined;
    const dropped =
      before?.dropped === true || (lackingSince !== undefined && now - lackingSince >= BEHIND_MS);
    const looks = (before?.looks ?? 0) + (answered ? 1 : 0);
    const next = Math.min(ASK_AGAIN_MS * 2 ** (looks - 1), LONGEST_PAUSE_MS);
    const pause = answered ? (dropped ? BEHIND_MS : next) : ASK_AGAIN_MS;
    open.set(key, {
      ...{ ...one, written: before?.written ?? false, askAt: now + pause, looks, dropped },
      behind: behind || dropped,
      ...(lackingSince !== undefined && { lackingSince }),
    });
    return false;
  }

  /** Some at a time. Says whether one cannot count; the rest is confirmed, or open until someone can speak to it. */
  async function confirm(
    told: readonly Unconfirmed[],
    others: readonly Witness[],
    behind: boolean,
  ): Promise<boolean> {
    const parts: Unconfirmed[][] = [];
    for (let i = 0; i < told.length; i += ASKED_AT_ONCE)
      parts.push(told.slice(i, i + ASKED_AT_ONCE));
    const inTurn = behind ? laterTurn : turn;
    const outcomes = await Promise.all(
      parts.map(async (part) => {
        const answer = await inTurn(() => ask(part, others));
        return part.filter((one) => settle(one, answer, behind)).length > 0;
      }),
    );
    return outcomes.includes(true);
  }

  /** The same behind the scan's back. `recheck` says how it went. */
  function confirmLater(told: readonly Unconfirmed[], others: readonly Witness[]) {
    for (const one of told) {
      const before = open.get(keyOf(one)) ?? { ...one, written: false, dropped: false, looks: 0 };
      // Not again while the answer is on its way.
      open.set(keyOf(one), { ...before, behind: true, askAt: Infinity });
    }
    void confirm(told, others, true).then(() => {
      if (refused.size > 0) onRefused?.();
    });
  }

  const toldIn = (events: readonly PoolEvent[]): Unconfirmed[] => {
    const teller = tellerOf(events);
    return byTransaction(events).map((one) => ({
      ...one,
      ...(teller !== undefined && { teller }),
    }));
  };

  /** Whoever reads these now has not written them down. */
  const readAgain = (told: readonly Unconfirmed[]) => {
    for (const one of told) {
      const before = open.get(keyOf(one));
      if (before) before.written = false;
    }
  };

  async function readConfirmed(
    ...blocks: Parameters<PoolEventSource['events']>
  ): Promise<PoolEvent[]> {
    for (let readings = 1; ; readings++) {
      const events = await source.events(...blocks);
      const others = witnesses(tellerOf(events));
      if (others.length === 0) return events;
      const told = toldIn(events);
      readAgain(told);
      if (!(await confirm(told, others, false))) return events;
      onDispute?.();
      if (readings === READINGS) throw new NodesDisagreeError();
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }

  return {
    latestBlock: (from) => source.latestBlock(from),
    events: readConfirmed,
    async listed(...blocks): Promise<ListedEvents> {
      const events = await source.events(...blocks);
      if (events.some((event) => disputed.has(event.transactionHash!)))
        return { events: await readConfirmed(...blocks), askLater: () => undefined };
      const askLater = () => {
        const others = witnesses(tellerOf(events));
        if (others.length === 0) return;
        const told = toldIn(events);
        readAgain(told);
        confirmLater(told, others);
      };
      return { events, askLater };
    },
    ...(source.nameTransactions && {
      nameTransactions: (list: PoolList) => source.nameTransactions!(list),
    }),
    unconfirmed: () => [...refused.values(), ...open.values()].map(plain),
    askAbout(written, whenRefused) {
      onRefused = whenRefused;
      const keys = new Set(written.map(keyOf));
      for (const [key, one] of open) one.written = keys.has(key);
      const now = performance.now();
      for (const one of written) {
        const key = keyOf(one);
        if (open.has(key) || refused.has(key) || confirmed.has(key)) continue;
        // Told otherwise before, it may not count again unasked, not even while a scan goes on.
        const behind = !disputed.has(one.transaction);
        open.set(key, { ...one, behind, written: true, dropped: false, askAt: now, looks: 0 });
      }
    },
    told: (written) => written.filter((one) => confirmed.has(keyOf(one))),
    refused: () => [...refused.values()],
    heeded(them) {
      for (const one of them) refused.delete(keyOf(one));
    },
    async recheck(next) {
      const now = performance.now();
      const due = [...open.values()].filter(({ askAt, block }) => askAt <= now && block < next);
      const waitedFor: Promise<boolean>[] = [];
      for (const teller of new Set(due.map((one) => one.teller))) {
        const others = witnesses(teller);
        if (others.length === 0) continue;
        const [later, first] = [true, false].map((behind) =>
          due.filter((one) => one.teller === teller && one.behind === behind).map(plain),
        );
        confirmLater(later!, others);
        waitedFor.push(confirm(first!, others, false));
      }
      await Promise.all(waitedFor);
      if (refused.size === 0) return true;
      onDispute?.();
      return false;
    },
    get unconfirmedFrom() {
      const loose = [...open.values()].filter(({ written, dropped }) => !written && !dropped);
      let first: bigint | undefined;
      for (const { block } of [...refused.values(), ...loose]) {
        if (first === undefined || block < first) first = block;
      }
      return first;
    },
    isKnownRoot: (root) => source.isKnownRoot(root),
    leafCount: (block) => source.leafCount(block),
    leavesNow: async () => source.leavesNow?.(),
    get pageSize() {
      return source.pageSize;
    },
  };
}
