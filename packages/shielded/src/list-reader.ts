import { TREE_DEPTH } from '@moor/circuits';
import { blake2b } from '@noble/hashes/blake2';

import { bytesEqual } from './bytes';
import { FIELD_BYTES, fieldAt, fieldBytes } from './field-bytes';
import type { ViewingKeys } from './keys';
import type { FoundPage, NoteFinder } from './note-finder';
import { GROUP_HEIGHT, GROUP_LEAVES, NoteTree, nodesOver } from './note-tree';
import { eventsBetween, inLogOrder, inOrder } from './pool-events';
import {
  GroupBuilder,
  LIST_VERSION,
  PIECE_GROUPS,
  listDigest,
  piecesOf,
  readGroup,
  waysOf,
} from './pool-list';
import type { ListSearch, ListedGroup, SearchedGroup } from './pool-list';
import { isOutput, packEvents } from './pool-page';
import { AccountRecords } from './records';
import type { ScanKernel } from './scan-kernel';
import type { ListedEvents, PoolEventSource } from './scanner';
import type { OwnedNote, ScanState } from './store';
import type { ListedTransaction, PoolList } from './transaction-list';

/** The short list as far as both of its builders stand behind it. */
export interface ListHead {
  groups: number;
  /** The hash of each sixteen groups (pool-list.ts), and the digest of them all. */
  pieces: readonly Uint8Array[];
  digest: Uint8Array;
}

/** Where the short list comes from. It answers for the head; the reader checks the rest against that and the chain. */
export interface ListSource {
  /** Undefined while there is none to be had. */
  head(): Promise<ListHead | undefined>;
  /** Groups in a row that lie in one file of `FILE_GROUPS`. */
  groups(first: number, count: number): Promise<readonly Uint8Array[]>;
  /** The roots of groups in a row, 32 bytes little-endian each. */
  roots(first: number, count: number): Promise<Uint8Array>;
  /**
   * The transactions of groups in a row that make up a file of `NAME_GROUPS`, or its beginning, in the chain's order.
   * Nobody signs for these: they only save a source with `nameTransactions` the search.
   */
  names(first: number, count: number): Promise<readonly ListedTransaction[]>;
  /** Those from the last group on, and up to which block that is all of them. Undefined when it does not say. */
  newest(): Promise<PoolList | undefined>;
}

/** Groups are fetched so many at a time, from a multiple of it on. */
export const FILE_GROUPS = 4 * PIECE_GROUPS;
export const NAME_GROUPS = PIECE_GROUPS;
/** More than there are workers to search them, so that none of those waits for the server. */
const FILES_AT_ONCE = 12;
/** Groups on their way from the chain at the same time. */
const GROUPS_AT_ONCE = 6;
/** Groups read beside those with something of the account's in them. */
const LEAST_EXTRA = 2;
/** Of these the search keeps what it had of the server. An account needs more only with twice as many groups of its own. */
const LIKELY_EXTRA = 1_000;
/** How often a group is read that is not what the list says, before the list is taken to be wrong: a slip passes. */
const READINGS = 3;
const PAUSE_MS = 500;

/** The list is not what it should be (`wrong`), or cannot be had right now. The chain has everything too. */
export class ListError extends Error {
  override name = 'ListError';
  constructor(
    message: string,
    readonly wrong: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** What the reading was to go on from does not belong to this list or this pool. */
export class StartError extends Error {
  override name = 'StartError';
}

/** The leaves up to which a scan knows everything but the tree. */
export const knownLeaves = ({ known, tree }: Pick<ScanState, 'known' | 'tree'>): number =>
  known ??
  tree.reduce(
    (sum, { leaves, groups }) =>
      sum + (groups ? groups.length * GROUP_LEAVES : leaves.length) / FIELD_BYTES,
    0,
  );

/** Where an account begins that has nothing before the end of the list. */
export function fromTheEnd({ groups }: ListHead): ScanState {
  const leaves = groups * GROUP_LEAVES;
  return {
    ...{ nextBlock: 0n, known: leaves, unread: leaves, tree: [] },
    ...{ notes: [], sent: [], swaps: [], transfers: [], withdrawals: [] },
  };
}

const encoder = new TextEncoder();
const EXTRA_PERSONALIZATION = encoder.encode('MOOR_v1_ListMore');

/** The groups in an order only the account can tell, and the same on each of its devices. */
function inLotOrder(first: number, end: number, ovk: Uint8Array): number[] {
  const lot = (group: number) =>
    new DataView(
      blake2b(encoder.encode(String(group)), {
        ...{ key: ovk, dkLen: 8, personalization: EXTRA_PERSONALIZATION },
      }).buffer,
    ).getBigUint64(0, true);
  return Array.from({ length: end - first }, (_, i) => first + i)
    .map((group) => ({ group, lot: lot(group) }))
    .sort((a, b) => (a.lot < b.lot ? -1 : 1))
    .map(({ group }) => group);
}

export interface ListReading {
  keys: ViewingKeys;
  domain: bigint;
  list: ListSource;
  head: ListHead;
  /** What the account has already, from this device or a save. */
  start: ScanState | undefined;
  /** The chain, for the groups that are read in full. */
  source: PoolEventSource;
  /** The last block of it that will not change any more. */
  settled: bigint;
  /** Blocks it takes in one request. */
  pageSize: bigint;
  findNotes: NoteFinder;
  search: ListSearch;
  kernel: Pick<ScanKernel, 'parents'>;
}

/**
 * Brings an account's scan to the end of the short list (ADR-0071): looks through the list for what is the account's, and
 * reads only those groups from the chain, with a few others. Each of them has to be on the chain what the list says.
 * What comes out still has to be read on to the head, where the pool says whether the tree is its own.
 */
export async function readByList(reading: ListReading): Promise<ScanState> {
  const { keys, domain, head, start, search, kernel } = reading;
  const parents = (level: number, row: Uint8Array) => kernel.parents(level, row);
  const files = filesOf(reading);
  if (start?.list && !(await beginsWith(start.list, files, head)))
    throw new StartError('it was made with another list');

  const known = start ? knownLeaves(start) : 0;
  const first = Math.min(Math.floor(known / GROUP_LEAVES), head.groups);
  const tree = new NoteTree();
  for (const part of start?.tree ?? []) tree.restore(part);
  tree.cut(Math.min(Math.floor(tree.size / GROUP_LEAVES), head.groups));
  const had = tree.size / GROUP_LEAVES;
  const rooting = asked(reading.list.roots(had, head.groups - had));
  rooting.catch(() => undefined);

  const searched = new Map<number, SearchedGroup>();
  const kept = new Map<number, Uint8Array>();
  const needed = new Set<number>();
  const byLot = inLotOrder(first, head.groups, keys.ovk);
  const likely = new Set(byLot.slice(0, LIKELY_EXTRA));
  const lastFile = first < head.groups ? Math.ceil(head.groups / FILE_GROUPS) : 0;
  const work = Array.from(
    { length: Math.max(0, lastFile - Math.floor(first / FILE_GROUPS)) },
    (_, i) => async () => {
      const file = Math.floor(first / FILE_GROUPS) + i;
      const blobs = await files.load(file);
      const from = Math.max(first, file * FILE_GROUPS);
      const groups = blobs.slice(from - file * FILE_GROUPS);
      const skip = Math.max(0, known - from * GROUP_LEAVES);
      return { from, groups, found: await looked(search(groups, skip)) };
    },
  );
  let end: { offset: number; block: bigint } | undefined;
  for await (const { from, groups, found } of inOrder(work, FILES_AT_ONCE)) {
    for (const [i, group] of found.entries()) {
      const { firstBlock, lastBlock, offset } = group;
      const follows = end === undefined || (offset === end.offset && firstBlock >= end.block);
      if (!follows || lastBlock < firstBlock) throw new ListError('it has a gap', true);
      end = { offset: group.end - GROUP_LEAVES, block: lastBlock };
      searched.set(from + i, group);
      const isOwn = group.ways.some((way) => way !== 0);
      if (isOwn || needed.has(from + i) || likely.has(from + i)) kept.set(from + i, groups[i]!);
      if (!isOwn) continue;
      needed.add(from + i);
      const { rows } = readGroup(groups[i]!);
      // The notes of a transaction that reaches into the next group need the leaves of that one.
      const reaches = group.ways[rows.length - 1] !== 0 && group.end > GROUP_LEAVES;
      if (reaches && from + i + 1 < head.groups) needed.add(from + i + 1);
    }
  }

  const lastBlock = end?.block ?? readGroup(await files.group(head.groups - 1)).lastBlock;
  if (lastBlock > reading.settled) throw new ListError('the node is behind it', false);

  const roots = await rooting;
  if (roots.length !== (head.groups - had) * FIELD_BYTES)
    throw new ListError('it has another number of roots', true);
  const nodes = await nodesOver(had, roots, TREE_DEPTH, parents, GROUP_HEIGHT);
  if (roots.length > 0) tree.append({ leaves: new Uint8Array(), groups: roots, nodes });

  const records = new AccountRecords(keys, domain);
  records.load(start);
  for (const note of records.owned) {
    const { position, commitment, siblings, spent } = note;
    // Past the list all leaves are read, and the way comes from them.
    if (position >= tree.size) delete note.siblings;
    if (spent || siblings === undefined || position >= tree.size) continue;
    try {
      tree.hold(position, commitment, fieldsOf(siblings));
    } catch (cause) {
      throw new StartError('it has a note that is not in the pool', { cause });
    }
  }
  const hasWay = ({ position, siblings }: OwnedNote) =>
    siblings !== undefined || position >= tree.size || tree.hasPath(position);
  for (const note of records.owned) {
    if (!note.spent && !hasWay(note)) needed.add(Math.floor(note.position / GROUP_LEAVES));
  }
  const extra = Math.max(LEAST_EXTRA, Math.ceil(needed.size / 2));
  const more = byLot.filter((group) => !needed.has(group)).slice(0, extra);
  const chosen = [...needed, ...more].sort((a, b) => a - b);
  // Before the node hears of any: one that still had to be fetched would come late, and the node could tell it apart.
  for (const group of chosen) {
    if (!kept.has(group)) kept.set(group, await files.group(group));
  }

  let next = first;
  const passOver = (until: number) => {
    for (; next < until; next++) records.passOn(searched.get(next)!.payouts);
  };
  const loads = chosen.map((group) => async () => {
    const blob = kept.get(group)!;
    const names = reading.source.nameTransactions && (await files.names(group));
    return loadGroup({ ...reading, group, blob, root: tree.groupRoot(group) }, names);
  });
  for await (const loaded of inOrder(loads, GROUPS_AT_ONCE)) {
    const { group, listed, page, firstLeaf, leaves } = loaded;
    if (group >= first) passOver(group);
    const start = group * GROUP_LEAVES;
    const { own, ...read } = records.read(page, firstLeaf, {
      from: Math.max(known, start),
      until: start + GROUP_LEAVES,
    });
    records.add(read);
    for (const leaf of own) {
      const at = listed.rows.findIndex((row) => row.outputs > 0 && row.firstLeaf === leaf - start);
      // A row can fail to show what it holds when its sender wrote it so. One that does show it has to be found.
      if (searched.get(group)!.ways[at] === 0 && waysOf(listed.rows[at]!, keys) !== 0)
        throw new ListError('the search passed over a transaction', true);
    }
    for (const note of records.owned) {
      if (Math.floor(note.position / GROUP_LEAVES) !== group || hasWay(note)) continue;
      note.siblings = fieldBytes(leaves.path(note.position - start).pathElements);
    }
    if (group >= first) next = group + 1;
  }
  passOver(head.groups);

  for (const note of records.owned) {
    if (note.spent) delete note.siblings;
    else if (!hasWay(note)) throw new ListError('a note has no path', true);
  }
  return {
    // The last transaction may have leaves after the last group, and others may share its block.
    nextBlock: lastBlock,
    known: Math.max(known, tree.size),
    ...(start?.unread !== undefined && { unread: start.unread }),
    list: { version: LIST_VERSION, groups: head.groups, digest: head.digest },
    tree: tree.parts(),
    notes: records.owned,
    sent: records.sent,
    swaps: records.swaps,
    transfers: records.transfers,
    withdrawals: [...records.open.values()],
  };
}

export const fieldsOf = (bytes: Uint8Array): bigint[] =>
  Array.from({ length: bytes.length / FIELD_BYTES }, (_, i) => fieldAt(bytes, i));

const asked = <T>(answer: Promise<T>): Promise<T> =>
  answer.catch((cause: unknown) => {
    if (cause instanceof ListError) throw cause;
    throw new ListError('a part of it did not come', false, { cause });
  });

const looked = <T>(answer: Promise<T>): Promise<T> =>
  answer.catch((cause: unknown) => {
    throw new ListError('it cannot be searched', cause instanceof RangeError, { cause });
  });

type Files = ReturnType<typeof filesOf>;

/** The groups of the list as the head says they are. */
function filesOf({ list, head }: Pick<ListReading, 'list' | 'head'>) {
  const load = async (file: number) => {
    const first = file * FILE_GROUPS;
    const count = Math.min(FILE_GROUPS, head.groups - first);
    const groups = await asked(list.groups(first, count));
    const pieces = await piecesOf(groups);
    const from = first / PIECE_GROUPS;
    const isRight =
      groups.length === count &&
      pieces.every((piece, i) => bytesEqual(piece, head.pieces[from + i] ?? new Uint8Array()));
    if (!isRight) throw new ListError('a part of it is not what its head says', true);
    return groups;
  };
  const group = async (index: number) =>
    (await load(Math.floor(index / FILE_GROUPS)))[index % FILE_GROUPS]!;
  /** Groups are read in their order, so the last file is the one that is asked for again. */
  let last: { first: number; names: ReturnType<ListSource['names']> } | undefined;
  const names = (index: number) => {
    const first = index - (index % NAME_GROUPS);
    if (last?.first !== first) {
      const count = Math.min(NAME_GROUPS, head.groups - first);
      last = { first, names: asked(list.names(first, count)) };
    }
    return last.names;
  };
  return { load, group, names };
}

/** Whether today's list still begins with what a scan was made from. */
async function beginsWith(
  { version, groups, digest }: NonNullable<ScanState['list']>,
  files: Files,
  head: ListHead,
): Promise<boolean> {
  if (version !== LIST_VERSION || groups > head.groups) return false;
  const pieces = head.pieces.slice(0, Math.floor(groups / PIECE_GROUPS));
  const rest = groups % PIECE_GROUPS;
  if (rest > 0) {
    const from = groups - rest;
    const file = await files.load(Math.floor(from / FILE_GROUPS));
    pieces.push(...(await piecesOf(file.slice(from % FILE_GROUPS, (from % FILE_GROUPS) + rest))));
  }
  return bytesEqual(await listDigest(pieces), digest);
}

interface LoadedGroup {
  group: number;
  listed: ListedGroup;
  page: FoundPage;
  /** The first leaf in those blocks, which can be one of the group before. */
  firstLeaf: number;
  leaves: NoteTree;
}

type ToLoad = ListReading & { group: number; blob: Uint8Array; root: bigint };

type Names = readonly ListedTransaction[];

async function loadGroup(wanted: ToLoad, names: Names | undefined): Promise<LoadedGroup> {
  for (let readings = 1; ; readings++) {
    // They may be what is wrong. The last time the source finds out by itself.
    const byName = readings < READINGS ? names : undefined;
    try {
      return await readFromChain(wanted, byName);
    } catch (error) {
      if (readings === READINGS || !(error instanceof ListError || byName)) throw error;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}

/**
 * Reads the blocks of a group from the chain. They have to give the same rows, the same contents and the same root: then
 * the builders of the list have seen the same, and one node is enough.
 */
async function readFromChain(
  { group, blob, root, source, pageSize, findNotes, kernel }: ToLoad,
  names: Names | undefined,
): Promise<LoadedGroup> {
  const listed = readGroup(blob);
  const { firstBlock, lastBlock } = listed;
  const answers: ListedEvents[] = [];
  const one = {
    async events(from: bigint, to: bigint) {
      if (!source.listed) return source.events(from, to, names);
      const answer = await source.listed(from, to, names);
      answers.push(answer);
      return answer.events;
    },
  };
  const events = inLogOrder(await eventsBetween(one, firstBlock, lastBlock, pageSize));
  const differs = (cause?: unknown) =>
    new ListError(`group ${group} is not on the chain what the list says`, true, { cause });
  const firstLeaf = events.find(isOutput)?.leafIndex;
  if (firstLeaf === undefined) throw differs();
  const builder = GroupBuilder.from(firstLeaf);
  const begun = builder.index;
  let again: Uint8Array | undefined;
  try {
    again = builder.add(events)[group - begun];
  } catch (error) {
    throw differs(error);
  }
  if (again === undefined || !bytesEqual(again, blob)) throw differs();
  const page = await findNotes(packEvents(events));
  const start = group * GROUP_LEAVES - firstLeaf;
  const inside = page.leaves.slice(start * FIELD_BYTES, (start + GROUP_LEAVES) * FIELD_BYTES);
  const leaves = new NoteTree(GROUP_HEIGHT);
  const nodes = await nodesOver(0, inside, GROUP_HEIGHT, (level, row) =>
    kernel.parents(level, row),
  );
  leaves.append({ leaves: inside, nodes });
  if (leaves.root !== root) throw differs();
  for (const { askLater } of answers) askLater();
  return { group, listed, page, firstLeaf, leaves };
}
