import { PAGES_AT_ONCE, firstPaidBlock, isOutput } from './scanner';
import type { PoolEvent, PoolEventSource } from './scanner';

type FullSource = Required<PoolEventSource>;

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
}

export interface ReadAheadSource extends FullSource {
  /** Reads what has settled by now. When it fails, or its logs do not add up, the scan reads everything itself. */
  readAhead(): Promise<void>;
  /** Lets go of what was read ahead: from then on the node answers. */
  forget(): void;
  /** Where the pool's first payment is, or a little before it, while one is held. */
  readonly firstPaid: bigint | undefined;
}

/**
 * A pool's events, read before anyone has said whose notes to look for. They are the same for every wallet, so most of
 * the wait for a first scan can pass while its owner still reads what to sign, and the node learns nothing from it.
 * What was read is held in memory and handed to the scan, which asks the node for what came after.
 */
export function readAheadSource(
  source: FullSource,
  { startBlock, saveEvery, settledAfter, keep = KEPT_LEAVES }: ReadAheadOptions,
): ReadAheadSource {
  const nothing = { from: startBlock, to: startBlock - 1n, events: [] as PoolEvent[] };
  let kept = nothing;
  /** A source may tie its node to the last head it was asked for, so the scan waits for this to be over. */
  let reading: Promise<unknown> = Promise.resolve();

  const leavesBy = (block: bigint, events: readonly PoolEvent[]) =>
    events.filter((event) => isOutput(event) && event.blockNumber <= block).length;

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
    const settled = (await source.latestBlock(startBlock)) - settledAfter;
    const leafCount = (block: bigint) => source.leafCount(block).catch(() => undefined);
    // Asked first: the scan's own count of these blocks is answered from what is read here, so without this one
    // nothing would tell that a log is missing.
    const leaves = await leafCount(settled);
    if (leaves === undefined || leaves > keep) return;
    const from = await firstPaidBlock(
      async (block) => (block === settled ? leaves : leafCount(block)),
      startBlock,
      settled,
      saveEvery,
    );
    const events = await fromNode(from, settled);
    if (leavesBy(settled, events) === leaves) kept = { from, to: settled, events };
  }

  return {
    readAhead() {
      const run = read();
      reading = run.catch(() => undefined);
      return run;
    },
    forget() {
      kept = nothing;
    },
    get firstPaid() {
      return kept.events.length > 0 ? kept.from : undefined;
    },
    async latestBlock(from) {
      await reading;
      return source.latestBlock(from !== undefined && from <= kept.to ? kept.to + 1n : from);
    },
    async events(from, to) {
      await reading;
      const { to: end, events } = kept;
      const held =
        from > end ? [] : events.filter((e) => e.blockNumber >= from && e.blockNumber <= to);
      if (to <= end) return held;
      return [...held, ...(await fromNode(from > end ? from : end + 1n, to))];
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
