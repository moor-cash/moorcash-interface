import { PAGES_AT_ONCE, firstPaidBlock, isOutput } from './scanner';
import type { PackedHistory } from './packed';
import type { FullSource, PoolEvent, WitnessedSource } from './scanner';

/** Leaves of a pool worth holding for a scan that may never come: some 10,000 transactions. */
const KEPT_LEAVES = 30_000;

export interface ReadAheadOptions {
  /** The pool's deployment block. */
  startBlock: bigint;
  /** How near to the pool's first payment the reading starts (`ScannerOptions.saveEvery`). */
  saveEvery: bigint;
  /** Blocks behind the head the chain can still change (`ScannerOptions.settledAfter`). They are left to the scan. */
  settledAfter: bigint;
  /** The most leaves of a pool to read ahead. A larger one is left to the scan. */
  keep?: number;
  /** The start of the history, when it is at hand without a node. It stands only if the pool agrees with it. */
  packed?: PackedHistory;
}

export interface ReadAheadSource extends WitnessedSource {
  /** Reads what has settled by now. When it fails, or its logs do not add up, the scan reads everything itself. */
  readAhead(): Promise<void>;
  /** Lets go of what was read ahead: from then on the node answers. */
  forget(): void;
  /** Lets go of what a node told, and keeps the packed start of the history. */
  forgetRead(): void;
  /** Where the pool's first payment is, or a little before it, while one is held. */
  readonly firstPaid: bigint | undefined;
}

/**
 * A pool's events, read before anyone has said whose notes to look for. They are the same for every wallet, so most of
 * the wait for a first scan can pass while its owner still reads what to sign, and the node learns nothing from it.
 * What was read is held in memory and handed to the scan, which asks the node for what came after.
 */
export function readAheadSource(
  source: FullSource & Partial<WitnessedSource>,
  { startBlock, saveEvery, settledAfter, keep = KEPT_LEAVES, packed }: ReadAheadOptions,
): ReadAheadSource {
  const nothing = { from: startBlock, to: startBlock - 1n, events: [] as PoolEvent[] };
  let kept = nothing;
  let fromPacked = nothing;
  /** A source may tie its node to the last head it was asked for, so the scan waits for this to be over. */
  let reading: Promise<unknown> = Promise.resolve();
  /** The packed events on their way in, once asked for; false when they were of no use. */
  let unpacking: Promise<boolean> | undefined;

  const leavesBy = (block: bigint, events: readonly PoolEvent[]) =>
    events.filter((event) => isOutput(event) && event.blockNumber <= block).length;

  /** Has the packed events at hand, if a reading from `from` on can do with them. */
  function unpacked(from: bigint): Promise<boolean> {
    if (packed === undefined || from > packed.to) return Promise.resolve(false);
    const { to, leaves } = packed;
    unpacking ??= packed.load(startBlock).then(
      (events) => {
        const first = events[0];
        const fits = first !== undefined && leavesBy(to, events) === leaves;
        if (!fits) return false;
        fromPacked = { from: first.blockNumber, to, events };
        if (kept.to < to) kept = fromPacked;
        return true;
      },
      () => false,
    );
    return unpacking;
  }

  /** The head for a reading from `from` on. What is at hand already leaves the node less to serve. */
  async function headFor(from: bigint) {
    if (packed === undefined || from > packed.to) return source.latestBlock(from);
    const [fits, head] = await Promise.all([unpacked(from), source.latestBlock(packed.to + 1n)]);
    return fits ? head : source.latestBlock(from);
  }

  /** In requests the node takes, some at a time. */
  async function fromNode(from: bigint, to: bigint) {
    const events: PoolEvent[] = [];
    for (let next = from; next <= to;) {
      const pages: Promise<PoolEvent[]>[] = [];
      for (; next <= to && pages.length < PAGES_AT_ONCE; next += source.pageSize) {
        const end = next + source.pageSize - 1n;
        pages.push(source.events(next, end < to ? end : to));
      }
      for (const page of await Promise.all(pages)) for (const event of page) events.push(event);
    }
    return events;
  }

  async function read() {
    if (packed !== undefined && packed.leaves > keep) return;
    const settled = (await headFor(startBlock)) - settledAfter;
    const leafCount = (block: bigint) => source.leafCount(block).catch(() => undefined);
    // Asked first: the scan's own count of these blocks is answered from what is read here, so without this one
    // nothing would tell that a log is missing.
    const leaves = await leafCount(settled);
    if (leaves === undefined || leaves > keep) return;
    const { from: first, to: end, events: held } = kept;
    if (settled <= end) return;
    const from =
      held.length > 0
        ? end + 1n
        : await firstPaidBlock(
            async (block) => (block === settled ? leaves : leafCount(block)),
            startBlock,
            settled,
            saveEvery,
          );
    const events = [...held, ...(await fromNode(from, settled))];
    if (leavesBy(settled, events) !== leaves) return;
    kept = { from: held.length > 0 ? first : from, to: settled, events };
  }

  return {
    readAhead() {
      const run = read();
      reading = run.catch(() => undefined);
      return run;
    },
    forget() {
      kept = fromPacked = nothing;
      packed = undefined;
    },
    forgetRead() {
      kept = fromPacked;
    },
    get firstPaid() {
      return kept.events.length > 0 ? kept.from : undefined;
    },
    async latestBlock(from) {
      await reading;
      if (from === undefined) return source.latestBlock();
      return from <= kept.to ? source.latestBlock(kept.to + 1n) : headFor(from);
    },
    async events(from, to) {
      await reading;
      const { to: end, events } = kept;
      const held =
        from > end ? [] : events.filter((e) => e.blockNumber >= from && e.blockNumber <= to);
      if (to <= end) return held;
      return [...held, ...(await fromNode(from > end ? from : end + 1n, to))];
    },
    recheck: async (next) => (await source.recheck?.(next)) ?? true,
    get unconfirmedFrom() {
      return source.unconfirmedFrom;
    },
    isKnownRoot: (root) => source.isKnownRoot(root),
    async leafCount(block) {
      await reading;
      return block <= kept.to ? leavesBy(block, kept.events) : source.leafCount(block);
    },
    /** What is held is one page, so the scan checks it against the pool once. */
    get pageSize() {
      const held = kept.to - startBlock + 1n;
      return held > source.pageSize ? held : source.pageSize;
    },
  };
}
