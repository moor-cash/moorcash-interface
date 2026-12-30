import { moorPoolAbi } from '@moor/contracts';
import { TransactionReceiptNotFoundError, getAddress, numberToHex, parseEventLogs } from 'viem';
import type { Address, PublicClient, TransactionReceipt } from 'viem';

import { inTurns } from './pace';
import { listTransactions } from './transaction-list';
import type { ListedTransaction, PoolList, RawLog } from './transaction-list';
import { POOL_LOGS, RESERVE_LOGS, poolReader } from './rpc';
import type { FullSource, PoolEvent } from './scanner';

/** Transactions asked of a node at once; a client that batches sends them as one request. */
const PER_REQUEST = 20;
const REQUESTS_AT_ONCE = 12;
/** Old leaf counts asked for at once. Few free nodes know them, and those few turn away an address that asks too fast. */
const COUNTS_AT_ONCE = 16;
/** Blocks in a page of the scan. Reading one with nothing in it asks nobody anything. */
const PAGE = 1_000_000n;

/** The pool's old transactions could not be read just now. It says nothing about the scan so far. */
export class HistoryError extends Error {
  override name = 'HistoryError';
}

const isMissing = (error: unknown) => error instanceof TransactionReceiptNotFoundError;

export interface ListedSourceOptions {
  /** Serves the newest blocks: the head, the pool's logs, its roots and its count of leaves. */
  recent: Omit<FullSource, 'pageSize'>;
  /** Blocks up to the head that `recent` serves. */
  recentBlocks: bigint;
  /** The most of them in one request. */
  recentPage: bigint;
  /** The pool's transactions, as someone who follows the chain wrote them down. Null where nobody does. */
  list: (() => Promise<PoolList>) | null;
  /** Nodes that return any transaction they are named, however old. */
  nodes: PublicClient[];
  /** Knows how many leaves the pool had at any block. */
  past: PublicClient;
  /** Any client of the chain, for what the pool says now. */
  client: PublicClient;
  pool: Address;
  forwarder?: Address | undefined;
  /** The pool's deployment block. */
  startBlock: bigint;
}

export interface ListedEventSource extends FullSource {
  /** The pool's transactions up to a block, for others to read as their `list`. */
  poolList(to: bigint): Promise<PoolList>;
}

/** The leaves the pool had after a block. */
interface Counted {
  block: bigint;
  leaves: number;
}

interface Named {
  /** The leaves the pool had before the first; undefined when nobody said. */
  before: number | undefined;
  transactions: readonly ListedTransaction[];
  /** Whose word it is, along with what was found since: the list's, or that of `nameTransactions`. */
  by?: 'list' | 'others';
}

/** All of the pool's transactions from `from` to `to`. */
interface Past extends Named {
  from: bigint;
  to: bigint;
}

/**
 * The pool's events on a chain whose free nodes do not search old logs. The transactions are searched: halving the
 * blocks between two counts of leaves finds each block that added some, and the chain's own nodes return what is in it.
 * The newest blocks come from a node that searches those. That takes about ten requests for each transaction, and it
 * cannot see a payout made on its own, which adds no leaf.
 *
 * A list that names the transactions saves the search. Nobody has to trust it: it must end on as many leaves as the pool
 * counts, and each transaction must hold exactly the leaves between the one before it and itself, so one that is
 * missing, made up or in the wrong place is noticed before anything is saved. Every wallet asks for the same list, and
 * for every transaction in it. What comes after its end is searched, unless someone else names those
 * (`nameTransactions`), which is checked in the same way.
 */
export function listedEventSource({
  recent,
  recentBlocks,
  recentPage,
  list,
  nodes,
  past: counter,
  client,
  pool,
  forwarder,
  startBlock,
}: ListedSourceOptions): ListedEventSource {
  let head = 0n;
  /** What the list names, and what the last search found. */
  let listed: Past | undefined;
  let searched: Past | undefined;
  /** What others name of the newest blocks, once the pool counts as many leaves. */
  let heard: Promise<Past | undefined> | undefined;
  /** Until the list says something the chain does not. */
  let trusted = list !== null;
  let trustsOthers = true;
  /** The list did not come. The scan goes on without it, and the next one asks again. */
  let missing = false;
  const oneLoad = inTurns(1);
  const requestTurn = inTurns(REQUESTS_AT_ONCE);
  const countTurn = inTurns(COUNTS_AT_ONCE);
  const reader = poolReader(client, pool, inTurns(REQUESTS_AT_ONCE));
  const watched = new Set([pool, ...(forwarder ? [forwarder] : [])].map((a) => getAddress(a)));

  const oldestRecent = () => (head > recentBlocks ? head - recentBlocks : 0n);

  async function newest(from: bigint, to: bigint): Promise<PoolEvent[]> {
    // As it came: whoever told it can be looked up by that (WitnessOptions.tellerOf).
    if (to - from < recentPage) return recent.events(from, to);
    const pages: Promise<PoolEvent[]>[] = [];
    for (let start = from; start <= to; start += recentPage) {
      const end = start + recentPage - 1n;
      pages.push(recent.events(start, end < to ? end : to));
    }
    return (await Promise.all(pages)).flat();
  }

  /** Kept, so a search that is cut off goes on where it was. */
  const counts = new Map<bigint, number>();
  async function leavesAt(block: bigint): Promise<number> {
    if (block < startBlock) return 0;
    const known = counts.get(block);
    if (known !== undefined) return known;
    const leaves =
      block >= oldestRecent()
        ? await recent.leafCount(block)
        : Number(
            await countTurn(() =>
              counter.readContract({
                address: pool,
                abi: moorPoolAbi,
                functionName: 'nextLeafIndex',
                blockNumber: block,
              }),
            ),
          );
    counts.set(block, leaves);
    return leaves;
  }

  /** The blocks after `from` up to `to` that added leaves, in order. */
  async function blocksWithLeaves(from: Counted, to: Counted): Promise<bigint[]> {
    if (from.leaves === to.leaves) return [];
    if (to.block - from.block === 1n) return [to.block];
    const block = (from.block + to.block) / 2n;
    const middle = { block, leaves: await leavesAt(block) };
    const halves = [blocksWithLeaves(from, middle), blocksWithLeaves(middle, to)];
    return (await Promise.all(halves)).flat();
  }

  async function search(from: Counted, block: bigint): Promise<ListedTransaction[]> {
    const to = { block, leaves: await leavesAt(block) };
    const blocks = await blocksWithLeaves(from, to);
    const logs = await Promise.all(
      blocks.map((number, i) => requestTurn(() => logsOfBlock(number, i))),
    );
    const transactions = listTransactions(logs.flat(), from.leaves);
    if ((transactions.at(-1)?.leaves ?? from.leaves) !== to.leaves) {
      throw new HistoryError(`the search came to other leaves than the ${to.leaves} of the pool`);
    }
    return transactions;
  }

  /** What the pool and its forwarder logged in one block, from its receipts: these nodes search no logs at all. */
  const logsOfBlock = (block: bigint, turn: number) =>
    inTurn(turn, async (node) => {
      const request = node.request as (args: {
        method: string;
        params: unknown[];
      }) => Promise<{ logs: (RawLog & { address: string })[] }[] | null>;
      const receipts = await request({
        method: 'eth_getBlockReceipts',
        params: [numberToHex(block)],
      });
      if (!receipts) throw new HistoryError(`a node does not have block ${block}`);
      return receipts.flatMap(({ logs }) =>
        logs.filter(({ address }) => watched.has(getAddress(address))),
      );
    });

  const readList = () =>
    oneLoad(async () => {
      if (!list || !trusted || missing || listed) return;
      const answer = await list().catch(() => undefined);
      if (!answer) {
        missing = true;
        return;
      }
      const { transactions } = answer;
      const to = BigInt(answer.to);
      trusted = (await leavesAt(to)) === (transactions.at(-1)?.leaves ?? 0);
      if (trusted) listed = { from: startBlock, to, before: 0, transactions, by: 'list' };
    });

  async function agreed({ to, transactions }: PoolList): Promise<Past | undefined> {
    const [first] = transactions;
    if (first === undefined) return undefined;
    const end = BigInt(to);
    const leaves = await leavesAt(end).catch(() => undefined);
    if (leaves === undefined) return undefined;
    if (leaves !== transactions.at(-1)!.leaves) {
      trustsOthers = false;
      return undefined;
    }
    return { from: BigInt(first.block), to: end, before: undefined, transactions, by: 'others' };
  }

  /** The transactions from `from` at the latest up to `to` at least. */
  async function load(from: bigint, to: bigint): Promise<Past> {
    if (searched && searched.from <= from && searched.to >= to) return searched;
    await readList();
    if (listed && listed.to >= to) return listed;
    const others = await heard;
    const [known] = [listed, others]
      .filter((past): past is Past => !!past && past.from <= from && past.to >= from)
      .sort((a, b) => Number(b.to - a.to));
    if (known && known.to >= to) return known;
    const start = known
      ? { block: known.to, leaves: known.transactions.at(-1)?.leaves ?? 0 }
      : { block: from - 1n, leaves: await leavesAt(from - 1n) };
    const since = await search(start, to);
    searched = known
      ? { ...known, to, transactions: [...known.transactions, ...since] }
      : { from, to, before: start.leaves, transactions: since };
    return searched;
  }

  const pastOf = (from: bigint, to: bigint) =>
    load(from, to).catch((cause: unknown) => {
      throw cause instanceof HistoryError
        ? cause
        : new HistoryError('the old transactions could not be found', { cause });
    });

  /** The first answer of the nodes, starting with the `turn`-th so that all of them get some of the work. */
  async function inTurn<T>(turn: number, ask: (node: PublicClient) => Promise<T>): Promise<T> {
    const failed: unknown[] = [];
    for (let i = 0; i < nodes.length; i++) {
      try {
        return await ask(nodes[(turn + i) % nodes.length]!);
      } catch (error) {
        failed.push(error);
      }
    }
    // One of them being silent leaves open whether the others are right to miss it.
    const cause = failed.find((error) => !isMissing(error));
    throw new HistoryError('no node returned the old transactions', { cause: cause ?? failed[0] });
  }

  /** The next try searches for what these were wrong about. */
  function distrust({ by }: Named) {
    if (by === undefined) return;
    if (by === 'list') {
      trusted = false;
      listed = undefined;
    } else {
      trustsOthers = false;
      heard = undefined;
    }
    searched = undefined;
  }

  const receiptsOf = (hashes: ListedTransaction['hash'][], turn: number) =>
    inTurn(turn, (node) => Promise.all(hashes.map((hash) => node.getTransactionReceipt({ hash }))));

  async function read(named: Named, from: bigint, to: bigint) {
    const { before, transactions } = named;
    const first = transactions.findIndex(({ block }) => BigInt(block) >= from);
    if (first < 0) return [];
    const after = transactions.findIndex(({ block }) => BigInt(block) > to);
    const wanted = transactions.slice(first, after < 0 ? undefined : after);
    if (wanted.length === 0) return [];
    const parts = Array.from({ length: Math.ceil(wanted.length / PER_REQUEST) }, (_, i) =>
      wanted.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST).map(({ hash }) => hash),
    );
    const [reserves, ...receipts] = await Promise.all([
      reader.reserves(),
      ...parts.map((hashes, i) => requestTurn(() => receiptsOf(hashes, i))),
    ]).catch((error: unknown) => {
      // What names a transaction that no node has is wrong.
      if (error instanceof HistoryError && isMissing(error.cause)) distrust(named);
      throw error;
    });
    let leaves = first > 0 ? transactions[first - 1]!.leaves : before;
    return receipts.flat().flatMap((receipt, i) => {
      const events = eventsOf(receipt, reserves);
      for (const event of events) {
        if (event.type !== 'commitment' && event.type !== 'surplus') continue;
        leaves = event.leafIndex === (leaves ?? event.leafIndex) ? event.leafIndex + 1 : NaN;
      }
      const listed = wanted[i]!;
      leaves ??= listed.leaves;
      if (leaves !== listed.leaves || receipt.blockNumber !== BigInt(listed.block)) {
        distrust(named);
        throw new HistoryError(`the list is wrong about transaction ${listed.hash}`);
      }
      return events;
    });
  }

  function eventsOf(receipt: TransactionReceipt, reserves: readonly Address[]): PoolEvent[] {
    const from = (is: (address: Address) => boolean) =>
      receipt.logs.filter(({ address }) => is(getAddress(address)));
    const ours = from((address) => watched.has(address));
    const moves = from((address) => reserves.includes(address));
    return [
      ...reader.poolEvents(parseEventLogs({ abi: POOL_LOGS, logs: ours, strict: true })),
      ...reader.reserveEvents(parseEventLogs({ abi: RESERVE_LOGS, logs: moves, strict: true })),
    ];
  }

  return {
    async latestBlock() {
      // Not from where: old blocks are not read from the node that is asked here.
      head = await recent.latestBlock();
      missing = false;
      return head;
    },
    nameTransactions(list) {
      if (trustsOthers) heard = agreed(list);
    },
    async events(from, to, names) {
      if (names) return read({ before: undefined, transactions: names }, from, to);
      const oldest = oldestRecent();
      if (from >= oldest) return newest(from, to);
      const known = await pastOf(from, to < oldest ? to : oldest - 1n);
      const end = known.to < to ? known.to : to;
      const [old, fresh] = await Promise.all([
        read(known, from, end),
        end < to ? newest(end + 1n, to) : [],
      ]);
      return [...old, ...fresh];
    },
    async poolList(to) {
      const { transactions } = await pastOf(startBlock, to);
      return { to: Number(to), transactions: transactions.filter(({ block }) => block <= to) };
    },
    isKnownRoot: (root) => recent.isKnownRoot(root),
    leavesNow: async () => recent.leavesNow?.(),
    // The scan takes this as a node that dropped its old state. It does not need the count there: `read` checked it.
    leafCount: (block) =>
      block >= oldestRecent()
        ? recent.leafCount(block)
        : Promise.reject(new HistoryError(`block ${block} is too old to ask about`)),
    pageSize: PAGE,
  };
}
