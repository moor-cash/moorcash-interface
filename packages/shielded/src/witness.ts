import {
  BaseError,
  TransactionReceiptNotFoundError,
  bytesToHex,
  getAddress,
  parseEventLogs,
} from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { inTurns } from './pace';
import { POOL_LOGS, RESERVE_LOGS, poolReader } from './rpc';
import type { PoolEvent, PoolEventSource } from './scanner';

type FullSource = Required<PoolEventSource>;

/**
 * What another node tells of some transactions: every event of the pool in each. One it does not have, too old or too
 * new for it, is left out. It fails when the node does not answer.
 */
export type Witness = (transactions: Hex[]) => Promise<ReadonlyMap<Hex, PoolEvent[]>>;

/** Transactions a witness is asked for in one go, some 12 kB each, and how many times over at once. */
const ASKED_AT_ONCE = 50;
const TURNS_AT_ONCE = 3;

/** How long a node that did not answer is left alone, so that a long scan does not wait for it again and again. */
const REST_MS = 30_000;

/** How often the source is read before two nodes are taken to disagree, and the pause between: a slip passes. */
const READINGS = 3;
const PAUSE_MS = 1_000;

/** Scans after which a transaction that no other node has is no longer asked for. */
const LOOKS = 3;

/** Two nodes tell different things about a transaction, and no third one sides with the node that was read. */
export class NodesDisagreeError extends Error {
  override name = 'NodesDisagreeError';
  constructor(
    /** The events went out before another node could be asked, so what was made of them has to go. */
    readonly taken = false,
  ) {
    super('Two nodes tell different things about the pool.');
  }
}

const isMissing = (e: unknown) =>
  e instanceof BaseError && e.walk((c) => c instanceof TransactionReceiptNotFoundError) !== null;

/** A node asked for receipts, which it still has where it no longer searches old logs. */
export function receiptWitness(client: PublicClient, pool: Address, forwarder?: Address): Witness {
  const read = poolReader(client, pool);
  const own = [pool, ...(forwarder ? [forwarder] : [])].map((a) => getAddress(a));

  return async (transactions) => {
    const [reserves, receipts] = await Promise.all([
      read.reserves(),
      Promise.all(
        transactions.map((hash) =>
          client.getTransactionReceipt({ hash }).catch((e: unknown) => {
            if (isMissing(e)) return null;
            throw e;
          }),
        ),
      ),
    ]);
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
const story = (events: readonly PoolEvent[]) => events.map(wording).sort().join('\n');

function byTransaction(events: readonly PoolEvent[]) {
  const transactions = new Map<Hex, PoolEvent[]>();
  for (const event of events) {
    const own = transactions.get(event.transactionHash!);
    if (own) own.push(event);
    else transactions.set(event.transactionHash!, [event]);
  }
  return transactions;
}

/**
 * A source whose events count only once another node tells the same. The pool can confirm how many payments there were
 * and which, but not what their ciphertexts say, and a wrong one would leave a payment out of a balance without a
 * word. Every transaction is asked for, whoever is scanning, so the other node learns nothing about the account.
 *
 * One node siding with the source is enough. While none answers the events pass, since nobody can wait for a node that
 * is down, and the scans after that ask again: what turns out to be told otherwise fails them with an error that says
 * it was `taken`.
 */
export function witnessedSource(
  source: FullSource,
  /** The other nodes in the order to ask them. It can change with the one the source reads from. */
  witnesses: () => readonly Witness[],
  { onDispute }: { onDispute?: () => void } = {},
): FullSource {
  const turn = inTurns(TURNS_AT_ONCE);
  const restingUntil = new Map<Witness, number>();
  /** Transactions that went out unconfirmed, and in how many looks nobody had them. */
  const open = new Map<Hex, { events: PoolEvent[]; looks: number }>();

  /** The transactions no other node has confirmed: those one tells otherwise, and those that nobody could speak to. */
  async function unconfirmed(transactions: ReadonlyMap<Hex, PoolEvent[]>) {
    const left = new Map(transactions);
    const disputed = new Set<Hex>();
    let silent = false;
    for (const witness of witnesses()) {
      if (left.size === 0) break;
      if (performance.now() < (restingUntil.get(witness) ?? 0)) {
        silent = true;
        continue;
      }
      const told = await witness([...left.keys()]).catch(() => undefined);
      if (told === undefined) {
        restingUntil.set(witness, performance.now() + REST_MS);
        silent = true;
        continue;
      }
      for (const [hash, events] of left) {
        const theirs = told.get(hash);
        if (theirs === undefined) continue;
        if (story(theirs) === story(events)) {
          left.delete(hash);
          disputed.delete(hash);
        } else disputed.add(hash);
      }
    }
    return { left, disputed: disputed.size > 0, silent };
  }

  /** Some at a time. False when another node tells one of them otherwise. */
  async function confirm(transactions: ReadonlyMap<Hex, PoolEvent[]>) {
    if (witnesses().length === 0) return true;
    const all = [...transactions];
    const parts: [Hex, PoolEvent[]][][] = [];
    for (let i = 0; i < all.length; i += ASKED_AT_ONCE) parts.push(all.slice(i, i + ASKED_AT_ONCE));
    const results = await Promise.all(parts.map((part) => turn(() => unconfirmed(new Map(part)))));
    if (results.some((r) => r.disputed)) return false;
    for (const [hash] of all) {
      if (!results.some((r) => r.left.has(hash))) open.delete(hash);
    }
    for (const { left, silent } of results) {
      for (const [hash, events] of left) {
        const looks = (open.get(hash)?.looks ?? 0) + (silent ? 0 : 1);
        if (looks < LOOKS) open.set(hash, { events, looks });
        else open.delete(hash);
      }
    }
    return true;
  }

  return {
    async latestBlock(from) {
      if (open.size > 0) {
        const waiting = new Map([...open].map(([hash, { events }]) => [hash, events] as const));
        if (!(await confirm(waiting))) {
          open.clear();
          onDispute?.();
          throw new NodesDisagreeError(true);
        }
      }
      return source.latestBlock(from);
    },
    async events(fromBlock, toBlock) {
      for (let readings = 1; ; readings++) {
        const events = await source.events(fromBlock, toBlock);
        if (await confirm(byTransaction(events))) return events;
        onDispute?.();
        if (readings === READINGS) throw new NodesDisagreeError();
        await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      }
    },
    isKnownRoot: (root) => source.isKnownRoot(root),
    leafCount: (block) => source.leafCount(block),
    get pageSize() {
      return source.pageSize;
    },
  };
}
