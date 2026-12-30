import type { PackedPart } from './packed';
import { eventsBetween } from './pool-events';
import { isOutput } from './pool-page';
import { firstPaidBlock } from './scanner';
import type { FullSource, PoolEvent, WitnessedSource } from './scanner';
import type { PoolList } from './transaction-list';

/** Leaves of a pool worth reading from a node for a scan that may never come: some 6,000 transactions. */
export const KEPT_LEAVES = 30_000;

/** Packed parts loaded for the same scan, a megabyte each. The rest of a long history comes in while it is read. */
const PARTS_AHEAD = 32;

export interface ReadAheadOptions {
  /** The pool's deployment block. */
  startBlock: bigint;
  /** How near to the pool's first payment the reading starts (`ScannerOptions.saveEvery`). */
  saveEvery: bigint;
  /** Blocks behind the head the chain can still change (`ScannerOptions.settledAfter`). They are left to the scan. */
  settledAfter: bigint;
  /** The most leaves to read ahead from the node, by how many the pool has. A longer stretch is left to the scan. */
  keep?: (leaves: number) => number;
  /** The start of the history, when it is at hand without a node. It stands only if the pool agrees with it. */
  packed?: readonly PackedPart[];
}

export interface ReadAheadSource extends WitnessedSource {
  /** Reads what has settled by now. When it fails, or its logs do not add up, the scan reads everything itself. */
  readAhead(): Promise<void>;
  /** Lets go of what was read ahead and of the packed history: from then on the node answers. */
  forget(): void;
  /** Lets go of what a node told, and keeps the packed start of the history. */
  forgetRead(): void;
  /** Where the pool's first payment is, or a little before it, while one is held. */
  readonly firstPaid: bigint | undefined;
  /** The start of the history that came with the app. The blocks after it are this source's to tell. */
  readonly packed: readonly PackedPart[];
  /** Leaves the pool had when it was read ahead; undefined when it was not, or no longer counts. */
  readonly leaves: number | undefined;
  /** How many of the first of them need no node. */
  readonly held: number;
}

/** What a node told of the blocks after the packed ones. */
interface Kept {
  from: bigint;
  to: bigint;
  /** Leaves the pool had before them. */
  before: number;
  events: PoolEvent[];
  firstPaid?: bigint | undefined;
}

/**
 * A pool's events, read before anyone has said whose notes to look for. They are the same for every wallet, so most of
 * the wait for a first scan can pass while its owner still reads what to sign, and the node learns nothing from it.
 * What was read is held in memory and handed to the scan, which asks the node for what came after.
 */
export function readAheadSource(
  source: FullSource & Partial<WitnessedSource>,
  {
    startBlock,
    saveEvery,
    settledAfter,
    keep = () => KEPT_LEAVES,
    packed: parts = [],
  }: ReadAheadOptions,
): ReadAheadSource {
  let packed = parts;
  const loading = new Map<PackedPart, Promise<Uint8Array>>();
  const packedEnd = () => packed.at(-1)?.to ?? startBlock - 1n;
  const nothing = (): Kept => ({
    from: packedEnd() + 1n,
    to: packedEnd(),
    before: packed.at(-1)?.leaves ?? 0,
    events: [],
  });
  let kept = nothing();
  let counted: number | undefined;
  /** A source may tie its node to the last head it was asked for, so the scan waits for this to be over. */
  let reading: Promise<unknown> = Promise.resolve();

  const leavesBy = (block: bigint, { before, events } = kept) =>
    before + events.filter((event) => isOutput(event) && event.blockNumber <= block).length;

  /** The first block from `from` on that is not at hand. */
  const missingFrom = (from: bigint) => {
    const next = from <= packedEnd() ? packedEnd() + 1n : from;
    return next >= kept.from && next <= kept.to ? kept.to + 1n : next;
  };

  /** Each is given out once, so that it does not stay in memory. */
  const load = (part: PackedPart) => {
    const loaded = loading.get(part);
    loading.delete(part);
    return loaded?.catch(() => part.load()) ?? part.load();
  };

  const fromNode = (from: bigint, to: bigint) => eventsBetween(source, from, to, source.pageSize);

  async function read() {
    for (const part of packed.slice(0, PARTS_AHEAD)) {
      if (loading.has(part)) continue;
      const loaded = part.load();
      loaded.catch(() => undefined);
      loading.set(part, loaded);
    }
    const settled = (await source.latestBlock(missingFrom(startBlock))) - settledAfter;
    const leafCount = (block: bigint) => source.leafCount(block).catch(() => undefined);
    // Asked first: the scan's own count of these blocks is answered from what is read here, so without this one
    // nothing would tell that a log is missing.
    const leaves = await leafCount(settled);
    counted = leaves;
    const held = kept;
    if (leaves === undefined || leaves - held.before > keep(leaves) || settled <= held.to) return;
    // Nothing needs reading before the pool's first payment.
    const firstPaid =
      held.before > 0 || held.events.length > 0
        ? undefined
        : await firstPaidBlock(
            async (block) => (block === settled ? leaves : leafCount(block)),
            startBlock,
            settled,
            saveEvery,
          );
    const events = await fromNode(firstPaid ?? held.to + 1n, settled);
    const read = { firstPaid, ...held, to: settled, events: [...held.events, ...events] };
    if (leavesBy(settled, read) === leaves) kept = read;
  }

  return {
    readAhead() {
      const run = read();
      reading = run.catch(() => undefined);
      return run;
    },
    forget() {
      packed = [];
      loading.clear();
      kept = nothing();
      counted = undefined;
    },
    forgetRead() {
      kept = nothing();
    },
    get packed() {
      return packed.map((part) => ({ ...part, load: () => load(part) }));
    },
    get leaves() {
      return counted;
    },
    get held() {
      return leavesBy(kept.to);
    },
    get firstPaid() {
      return kept.events.length > 0 ? kept.firstPaid : undefined;
    },
    async latestBlock(from) {
      await reading;
      return from === undefined ? source.latestBlock() : source.latestBlock(missingFrom(from));
    },
    async events(from, to) {
      await reading;
      const { from: first, to: end, events } = kept;
      if (from > end || to < first) return fromNode(from, to);
      const held = events.filter((e) => e.blockNumber >= from && e.blockNumber <= to);
      const [before, after] = await Promise.all([
        fromNode(from, first - 1n),
        fromNode(end + 1n, to),
      ]);
      return [...before, ...held, ...after];
    },
    async listed(from, to, names) {
      if (source.listed) return source.listed(from, to, names);
      return { events: await source.events(from, to, names), askLater: () => undefined };
    },
    ...(source.nameTransactions && {
      nameTransactions: (list: PoolList) => source.nameTransactions!(list),
    }),
    recheck: async (next) => (await source.recheck?.(next)) ?? true,
    get unconfirmedFrom() {
      return source.unconfirmedFrom;
    },
    unconfirmed: () => source.unconfirmed?.() ?? [],
    askAbout: (written, onRefused) => source.askAbout?.(written, onRefused),
    told: (written) => source.told?.(written) ?? [],
    refused: () => source.refused?.() ?? [],
    heeded: (refused) => source.heeded?.(refused),
    isKnownRoot: (root) => source.isKnownRoot(root),
    leavesNow: async () => source.leavesNow?.(),
    async leafCount(block) {
      await reading;
      return block >= kept.from && block <= kept.to ? leavesBy(block) : source.leafCount(block);
    },
    /** What is held is one page, so the scan checks it against the pool once. */
    get pageSize() {
      const held = kept.to - kept.from + 1n;
      return held > source.pageSize ? held : source.pageSize;
    },
  };
}
