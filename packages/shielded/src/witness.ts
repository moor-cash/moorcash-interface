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
import type { FullSource, ListedEvents, PoolEvent, WitnessedSource } from './scanner';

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
/** A node that still lacks a transaction after this long is taken to have dropped it, not to be behind. */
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
interface Told {
  block: bigint;
  story: Hex;
}

function byTransaction(events: readonly PoolEvent[]): Map<Hex, Told> {
  const transactions = new Map<Hex, PoolEvent[]>();
  for (const event of events) {
    const own = transactions.get(event.transactionHash!);
    if (own) own.push(event);
    else transactions.set(event.transactionHash!, [event]);
  }
  return new Map(
    [...transactions].map(([hash, own]) => [
      hash,
      { block: own[0]!.blockNumber, story: storyOf(own) },
    ]),
  );
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A transaction that went out without the word of another node. */
interface Open extends Told {
  /** A list answers for it, so no scan waits while it is asked about. */
  listed: boolean;
  /** The nodes that can speak to it: all but the one that told it. */
  witnesses: readonly Witness[];
  since: number;
  askAt: number;
  looks: number;
}

/**
 * A source whose events count only once another node tells the same. The pool can confirm how many payments there were
 * and which, but not what their ciphertexts say, and a wrong one would leave a payment out of a balance without a
 * word. Every transaction is asked for, whoever is scanning, so the other node learns nothing about the account.
 *
 * One node siding with the source is enough. While none answers the events pass, since nobody can wait for a node that
 * is down, and the scan asks again later (`recheck`) and saves none of it before (`unconfirmedFrom`). What a list
 * answers for is saved right away, together with what is left to ask (`unconfirmed`), and the next session goes on with
 * that (`askAbout`). Once a node has told a transaction otherwise, silence does not let it pass any more.
 */
export function witnessedSource(
  source: FullSource,
  /** The nodes that can speak to these events, in the order to ask them: all but the one that told them. */
  witnesses: (told: readonly PoolEvent[]) => readonly Witness[],
  {
    onDispute,
    disputed = new Set(),
  }: {
    onDispute?: () => void;
    /**
     * Transactions that another node told otherwise, and none the same way since. Give the same set to a later source
     * of the same pool, or it starts out trusting what this one found to be in doubt.
     */
    disputed?: Set<Hex>;
  } = {},
): WitnessedSource {
  const turn = inTurns(TURNS_AT_ONCE);
  const laterTurn = inTurns(LATER_AT_ONCE);
  /** Until when a node is left alone, and for how long after the next time it does not answer. */
  const resting = new Map<Witness, { until: number; next: number }>();
  const open = new Map<Hex, Open>();
  /** What a list answers for and was told otherwise, until the scan has heard of it. */
  const refusedLater = new Map<Hex, Told>();

  const isResting = (witness: Witness) => performance.now() < (resting.get(witness)?.until ?? 0);

  /** What no other node confirms, whether one tells it otherwise, and whether any of them answered. */
  async function ask(told: ReadonlyMap<Hex, Told>, others: readonly Witness[]) {
    const left = new Map(told);
    const against = new Set<Hex>();
    let answered = false;
    const end = performance.now() + PATIENCE_IN_ALL_MS;
    for (const witness of others) {
      const patience = Math.min(PATIENCE_MS, end - performance.now());
      if (left.size === 0 || patience <= 0) break;
      if (isResting(witness)) continue;
      const theirs = await within(witness([...left.keys()]), patience).catch(() => undefined);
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
      for (const [hash, { story }] of left) {
        const other = theirs.get(hash);
        if (other === undefined) continue;
        if (storyOf(other) === story) left.delete(hash);
        else against.add(hash);
      }
    }
    return { left, against, answered };
  }

  /** Some at a time. Returns those that cannot count; the rest is confirmed, or open until someone can speak to it. */
  async function confirm(told: ReadonlyMap<Hex, Told>, others: readonly Witness[], inTurn = turn) {
    if (others.length === 0) return [];
    const all = [...told];
    const parts: [Hex, Told][][] = [];
    for (let i = 0; i < all.length; i += ASKED_AT_ONCE) parts.push(all.slice(i, i + ASKED_AT_ONCE));
    const refused: Hex[] = [];
    await Promise.all(
      parts.map(async (part) => {
        const { left, against, answered } = await inTurn(() => ask(new Map(part), others));
        const now = performance.now();
        for (const [hash, { block, story }] of part) {
          if (!left.has(hash)) {
            open.delete(hash);
            disputed.delete(hash);
            continue;
          }
          if (against.has(hash)) disputed.add(hash);
          if (disputed.has(hash)) {
            if (open.get(hash)?.listed) refusedLater.set(hash, { block, story });
            open.delete(hash);
            refused.push(hash);
            continue;
          }
          const before = open.get(hash);
          const since = before?.since ?? now;
          if (answered && now - since >= BEHIND_MS) {
            open.delete(hash);
            continue;
          }
          const looks = (before?.looks ?? 0) + (answered ? 1 : 0);
          const listed = before?.listed ?? false;
          const pause = answered
            ? Math.min(ASK_AGAIN_MS * 2 ** (looks - 1), LONGEST_PAUSE_MS)
            : ASK_AGAIN_MS;
          const asked = { witnesses: others, since, askAt: now + pause, looks };
          open.set(hash, { block, story, listed, ...asked });
        }
      }),
    );
    return refused;
  }

  /** The same for what a list answers for, behind the scan's back. `recheck` says how it went. */
  function confirmLater(told: ReadonlyMap<Hex, Told>, others: readonly Witness[]) {
    const now = performance.now();
    for (const [hash, one] of told) {
      const { since = now, looks = 0 } = open.get(hash) ?? {};
      const asked = { witnesses: others, since, askAt: Infinity, looks };
      open.set(hash, { ...one, listed: true, ...asked });
    }
    void confirm(told, others, laterTurn);
  }

  async function readConfirmed(fromBlock: bigint, toBlock: bigint): Promise<PoolEvent[]> {
    for (let readings = 1; ; readings++) {
      const events = await source.events(fromBlock, toBlock);
      const refused = await confirm(byTransaction(events), witnesses(events));
      if (refused.length === 0) return events;
      onDispute?.();
      if (readings === READINGS) throw new NodesDisagreeError();
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }

  return {
    latestBlock: (from) => source.latestBlock(from),
    events: readConfirmed,
    async listed(fromBlock, toBlock): Promise<ListedEvents> {
      const events = await source.events(fromBlock, toBlock);
      if (events.some((event) => disputed.has(event.transactionHash!)))
        return { events: await readConfirmed(fromBlock, toBlock), askLater: () => undefined };
      const askLater = () => {
        const others = witnesses(events);
        if (others.length > 0) confirmLater(byTransaction(events), others);
      };
      return { events, askLater };
    },
    unconfirmed: () =>
      [...refusedLater, ...[...open].filter(([, { listed }]) => listed)].map(
        ([transaction, { block, story }]) => ({ transaction, block, story }),
      ),
    askAbout(unconfirmed) {
      const others = witnesses([]);
      if (others.length === 0) return;
      const now = performance.now();
      for (const { transaction, block, story } of unconfirmed) {
        if (open.has(transaction) || refusedLater.has(transaction)) continue;
        const asked = { witnesses: others, since: now, askAt: now, looks: 0 };
        open.set(transaction, { block, story, listed: true, ...asked });
      }
    },
    async recheck(next) {
      const now = performance.now();
      const [due, later] = [0, 1].map(() => new Map<readonly Witness[], Map<Hex, Told>>());
      for (const [hash, one] of open) {
        if (one.askAt > now || one.block >= next) continue;
        const those = one.listed ? later! : due!;
        const group = those.get(one.witnesses) ?? new Map<Hex, Told>();
        those.set(one.witnesses, group.set(hash, one));
      }
      for (const [others, told] of later!) confirmLater(told, others);
      const refused = await Promise.all([...due!].map(([others, told]) => confirm(told, others)));
      if (refused.flat().length === 0 && refusedLater.size === 0) return true;
      refusedLater.clear();
      onDispute?.();
      return false;
    },
    get unconfirmedFrom() {
      const waiting = [...open.values()].filter(({ listed }) => !listed);
      let first: bigint | undefined;
      for (const { block } of [...refusedLater.values(), ...waiting]) {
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
