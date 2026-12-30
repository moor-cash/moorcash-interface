import { TREE_DEPTH, outputRho } from '@moor/circuits';
import type { Address, Hex } from 'viem';

import { bytesEqual } from './bytes';
import { decryptNote, decryptOutgoing } from './encryption';
import { FIELD_BYTES } from './field-bytes';
import type { ViewingKeys } from './keys';
import { noteFinder } from './note-finder';
import type { FoundPage, NoteFinder } from './note-finder';
import {
  ListError,
  StartError,
  fieldsOf,
  fromTheEnd,
  knownLeaves,
  readByList,
} from './list-reader';
import type { ListHead, ListSource } from './list-reader';
import { GROUP_LEAVES, NoteTree, nodesOver } from './note-tree';
import type { PackedPart } from './packed';
import { PAGES_AT_ONCE, inLogOrder } from './pool-events';
import { packEvents } from './pool-page';
import type { ReadAheadSource } from './read-ahead';
import type { ListSearch } from './pool-list';
import { AccountRecords, ScanIntegrityError } from './records';
import { slowKernel } from './scan-kernel';
import type { ScanKernel } from './scan-kernel';
import { MemoryStore, without } from './store';
import { StoreConflictError } from './store-idb';
import type {
  OwnedNote,
  PublicTransfer,
  ScanState,
  ScanUpdate,
  SentPayment,
  MarkStore,
  ShieldedStore,
  SwapRecord,
  Unconfirmed,
} from './store';
import type { ListedTransaction, PoolList } from './transaction-list';
import type { OpenWithdrawal } from './withdrawal-memo';

export { OUTPUTS_PER_TRANSACTION, SURPLUS_OUTPUT_INDEX, ScanIntegrityError } from './records';

interface EventPosition {
  blockNumber: bigint;
  logIndex: number;
  /** Seconds; nodes that return it in eth_getLogs (geth, reth, anvil) let sent payments carry their time. */
  blockTimestamp?: bigint;
  /** The transaction that logged the event, read from the same eth_getLogs answer: no lookup per transaction. */
  transactionHash?: Hex;
}

export type PoolEvent =
  | (EventPosition & { type: 'nullifier'; nullifier: bigint })
  | (EventPosition & {
      type: 'commitment';
      leafIndex: number;
      commitment: bigint;
      ciphertext: Uint8Array;
    })
  | (EventPosition & {
      type: 'swap';
      tokenIn: Address;
      tokenOut: Address;
      amountIn: bigint;
      amountOut: bigint;
      minOut: bigint;
      swapFee: bigint;
    })
  | (EventPosition & {
      type: 'surplus';
      leafIndex: number;
      commitment: bigint;
      value: bigint;
      assetId: bigint;
      ciphertext: Uint8Array;
    })
  /** The FeeForwarder paid out a one-time address, by a release or a claim. */
  | (EventPosition & { type: 'settled'; account: Address })
  /** A token's reserve taking a deposit in, paying out, or keeping a MOOR fee; `address(0)` is the native coin. */
  | (EventPosition & { type: 'reserve'; token: Address; amount: bigint } & ReserveMove);

type ReserveMove = { move: 'deposited' | 'paid'; account: Address } | { move: 'fee' };

/** The scanner's view of the chain; `rpcEventSource` in rpc.ts reads it over JSON-RPC. */
export interface PoolEventSource {
  /** The chain's head. `from` is the first block still to read, when a scan is about to read up to it. */
  latestBlock(from?: bigint): Promise<bigint>;
  /**
   * The pool's NullifierSpent, SwapExecuted, NoteCommitted and SurplusNoteCommitted events in [fromBlock, toBlock],
   * with the FeeForwarder's Released and Claimed ones where there is a forwarder and what the pool's reserves logged.
   * `names` are the transactions of these blocks as someone lists them, for a source with `nameTransactions`.
   */
  events(
    fromBlock: bigint,
    toBlock: bigint,
    names?: readonly ListedTransaction[],
  ): Promise<PoolEvent[]>;
  /**
   * Set where no node searches old logs, and a source without `names` has to search for the transactions first. It
   * takes those of the newest blocks that someone lists, and drops them when the pool does not agree.
   */
  nameTransactions?(list: PoolList): void;
  /**
   * When present, the same as `events` for blocks whose contents a signed list answers for, so that nobody has to wait
   * for the word of another node.
   */
  listed?(
    fromBlock: bigint,
    toBlock: bigint,
    names?: readonly ListedTransaction[],
  ): Promise<ListedEvents>;
  /** When present, the scanner checks its mirror's root against the pool before saving each page. */
  isKnownRoot?(root: bigint): Promise<boolean>;
  /** Leaves in the pool's tree after `block`. When present, blocks from before the first payment are not read. */
  leafCount?(block: bigint): Promise<number>;
  /** The same by now, for whoever does not know the newest block yet. It says how much there is to read, no more. */
  leavesNow?(): Promise<number | undefined>;
  /** Blocks this source serves in one answer, when it knows better than {@link ScannerOptions.pageSize}. */
  readonly pageSize?: bigint;
  /**
   * When present, asks other nodes again about what went out of the blocks before `next` without their word. False when
   * one of them tells it otherwise: what the scan made of it has to go.
   */
  recheck?(next: bigint): Promise<boolean>;
  /**
   * The first block with something in it that no other node has confirmed yet, and that is not written down either
   * (`askAbout`). It counts, and is not saved.
   */
  readonly unconfirmedFrom?: bigint | undefined;
  /** Everything that no other node has confirmed yet: it may be saved together with what was found in it. */
  unconfirmed?(): readonly Unconfirmed[];
  /**
   * These are what the store says is still waiting: goes on asking about them, also those of an earlier session.
   * `onRefused` hears as soon as something that counted is told otherwise, and `recheck` says so as well.
   */
  askAbout?(written: readonly Unconfirmed[], onRefused?: () => void): void;
  /** Those of them that another node has confirmed since. */
  told?(written: readonly Unconfirmed[]): readonly Unconfirmed[];
  /** What counted and is told otherwise. `recheck` goes on saying so until it is `heeded`. */
  refused?(): readonly Unconfirmed[];
  heeded?(refused: readonly Unconfirmed[]): void;
  /**
   * Hears that everything before `nextBlock` is in the store, when a scan takes over what is there and whenever more of
   * it is saved. The source can keep in the same store where its own reading goes on (solana/source.ts).
   */
  onSaved?(nextBlock: bigint, store: MarkStore): void;
}

export interface ListedEvents {
  events: PoolEvent[];
  /** Has another node asked about them, once they are what the list says. Nothing waits for its answer but the saving. */
  askLater: () => void;
}

/** A source that can say everything one node knows. */
export type FullSource = Required<Omit<PoolEventSource, OfOthers | OfSome | OfLists>> &
  Pick<PoolEventSource, OfSome>;
type OfSome = 'leavesNow' | 'nameTransactions';
/** What it takes other nodes to say. */
type OfOthers =
  | 'listed'
  | 'recheck'
  | 'unconfirmedFrom'
  | 'unconfirmed'
  | 'askAbout'
  | 'told'
  | 'refused'
  | 'heeded';
/** What only a source that reads a list of transactions keeps. */
type OfLists = 'onSaved';
/** One whose events other nodes confirm (witness.ts). */
export type WitnessedSource = FullSource & Required<Pick<PoolEventSource, OfOthers>>;

/** Ten blocks is about 20 s on Base: balances lag slightly but a shallow reorg never reaches a saved page. */
export const DEFAULT_CONFIRMATIONS = 10n;

export interface ScannerOptions {
  keys: ViewingKeys;
  domain: bigint;
  source: PoolEventSource;
  store: ShieldedStore;
  /** The pool's deployment block; nothing before it needs reading. */
  startBlock?: bigint;
  /** What `source` already holds of the pool. It is let go of as soon as the events do not add up. */
  ahead?: Pick<
    ReadAheadSource,
    'firstPaid' | 'packed' | 'leaves' | 'held' | 'forget' | 'forgetRead'
  >;
  /** Blocks asked of the source at once; public RPCs often refuse more than a few thousand. */
  pageSize?: bigint;
  /** Blocks with nothing in them that may wait for the next save (default: a page). */
  saveEvery?: bigint;
  /** Finds the account's notes among the pool's outputs; by default on this thread (note-finder.ts). */
  findNotes?: NoteFinder;
  /**
   * Blocks to stay behind the head (default {@link DEFAULT_CONFIRMATIONS}). A saved page is never rewound, so a reorg
   * deeper than this, or than `settledAfter` when that is more, needs a rescan from a fresh store.
   */
  confirmations?: bigint;
  /**
   * Blocks behind the head from which a page is saved for good (default: `confirmations`). Newer pages count and can be
   * spent at once, but stay in memory: when the chain undoes one of their blocks, or a node left something out, the
   * scan goes back to the store and reads them again. It takes a source with `isKnownRoot` and `leafCount` to notice.
   */
  settledAfter?: bigint;
  /**
   * Diversifier of the address the account gives out. Change goes to a fresh one each time, so a note the account
   * makes at this one is a payment to itself, not change.
   */
  mainDiversifier?: Uint8Array;
  /** The short list of the pool, for when much of it is not read yet (list-reader.ts). */
  list?: {
    source: ListSource;
    search: ListSearch;
    kernel: () => Promise<Hasher>;
    /**
     * What another device or an earlier visit saved of this account (save.ts), asked for when it would be of use. Null
     * says that there is nothing, so the account is taken for a new one: it is open from the end of the list on, and
     * looked for in the rest behind the scans (`Scanner.unread`).
     */
    saved?: () => Promise<ScanState | null | undefined>;
    /** Leaves not at hand from which on it is used. A node learns which groups are read then (default: ten groups). */
    worthFrom?: number;
  };
  /**
   * The figures this account was given may be wrong, or are getting old: two nodes tell its history differently and a
   * scan could not settle it. A later one may.
   */
  onDoubt?: () => void;
}

/** A payment to this account in a block the scan still stays behind: it cannot be spent yet, and a reorg can undo it. */
export interface IncomingPayment {
  /** Its leaf in the note tree, the same once the scan gets there. */
  position: number;
  value: bigint;
  assetId: bigint;
  blockNumber: bigint;
  time?: bigint;
  transactionHash?: Hex;
}

export interface SyncResult {
  fromBlock: bigint;
  toBlock: bigint;
  found: OwnedNote[];
  spent: OwnedNote[];
  sent: SentPayment[];
  swaps: SwapRecord[];
  transfers: PublicTransfer[];
}

type Hasher = Pick<ScanKernel, 'parents'>;

/** Up to where a scan goes, and the last block of that which will not change any more. */
interface Reach {
  last: bigint;
  settled: bigint;
}

interface ScanEnd extends Pick<SyncResult, 'fromBlock' | 'toBlock'> {
  /** The pool was asked about the root and the leaves the scan ends with, and agrees. */
  isChecked: boolean;
  unfinished?: boolean;
}

/** The history that came with the app is `wrong`, or cannot be had right now. The nodes have it too. */
class PackedHistoryError extends ScanIntegrityError {
  override name = 'PackedHistoryError';

  constructor(
    message: string,
    readonly wrong: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Two nodes tell different things about a transaction, and no third one sides with the node that was read. */
export class NodesDisagreeError extends Error {
  override name = 'NodesDisagreeError';
  constructor(
    /** It had counted already, so figures given out before are to be taken back. */
    readonly taken = false,
    options?: ErrorOptions,
  ) {
    super('Two nodes tell different things about the pool.', options);
  }
}

/** The saved scan is not of this chain, e.g. a local node restarted with the pool redeployed at the same address. */
export class StaleStoreError extends Error {
  override name = 'StaleStoreError';
}

/** The scan of everything. */
interface Whole {
  scan?: Scanner;
  isRunning: boolean;
  isDone: boolean;
  /** The last thing it read did not fit. */
  wasWrong: boolean;
}

/** Scans in a row that lose to another tab's save, or to blocks being undone, before giving up until the next call. */
const SCAN_TRIES = 3;

/** Scans in a row that two nodes keep from getting on before the figures are said to be in doubt. */
const DISPUTED_SCANS = 2;

/** Pause before blocks that did not fit are read again, for the node to catch up with the chain. */
const UNDONE_PAUSE_MS = 500;

/** Leaves not at hand from which on the short list is worth telling a node which groups an account looks at. */
const WORTH_THE_LIST = 10 * GROUP_LEAVES;
/** A stretch of blocks too short to miss that much. */
const LONG_GAP = 1_000n;
/** Before a list that could not be had is asked for again, and one that did not fit. */
const LIST_PAUSE_MS = 30_000;
const WRONG_LIST_PAUSE_MS = 600_000;
/** How often the older part of an account waits for a list that does not come before it is read from the chain. */
const LIST_MISSES = 10;

/** A page with more events than this is taken in and saved in parts, so the thread is never held for long. */
const EVENTS_AT_ONCE = 1_000;

/** Packed parts on their way in or being searched at the same time, a megabyte each. */
const PARTS_AT_ONCE = 12;

/** Whole blocks with the account's transactions in them. */
interface Page extends FoundPage {
  toBlock: bigint;
  /** What the tree has to be after it, for a page that came with the app. */
  expected?: Pick<PackedPart, 'leaves' | 'root'>;
  /** Leaves of it that the tree has already. */
  had?: number;
  /** Another part of the same answer follows. The check after the last one speaks for all of them. */
  more?: boolean;
}

/** Tells records apart, also when a block is undone and something else takes the place. */
const byPlace = (record: { position: number; blockNumber: bigint; transactionHash?: Hex }) =>
  `${record.position} ${record.transactionHash ?? record.blockNumber}`;

/** Whether the list or what it leads to does not fit, and not just did not come. */
const isWrong = (error: unknown): boolean =>
  error instanceof ScanIntegrityError ||
  // Rows, roots or paths that do not fit one another.
  error instanceof RangeError ||
  (error instanceof ListError && error.wrong);

/** Goes on from the first of these that belongs to the list and the pool. */
async function readFrom(
  [start, ...others]: readonly (ScanState | undefined)[],
  read: (start: ScanState | undefined) => Promise<ScanState>,
): Promise<ScanState> {
  try {
    return await read(start);
  } catch (error) {
    if (others.length === 0 || !(error instanceof StartError)) throw error;
    return readFrom(others, read);
  }
}

const emptyPage = (toBlock: bigint): Page => ({
  toBlock,
  log: [],
  received: [],
  leaves: new Uint8Array(),
  nodes: new Uint8Array(),
});

/** A page that counts already but is too new to save, with the tree as it stood after it. */
interface HeldPage {
  update: ScanUpdate;
  root: bigint;
  leaves: number;
}

/**
 * Where to start reading a pool: less than `near` blocks before its first payment, or past `last` when there is none
 * yet. It asks the same of the node for every wallet.
 */
export async function firstPaidBlock(
  leavesAt: (block: bigint) => Promise<number | undefined>,
  start: bigint,
  last: bigint,
  near: bigint,
): Promise<bigint> {
  let from = start;
  if (from > last) return from;
  if ((await leavesAt(last)) === 0) return last + 1n;
  let paid = last;
  while (paid - from >= near) {
    const middle = from + (paid - from) / 2n;
    const leaves = await leavesAt(middle);
    if (leaves === undefined) break;
    if (leaves === 0) from = middle + 1n;
    else paid = middle;
  }
  return from;
}

/**
 * Cuts the events up to `toBlock` into parts of about `EVENTS_AT_ONCE`, never inside a block, and before each block of
 * `before`.
 */
function inParts(events: PoolEvent[], toBlock: bigint, before: readonly bigint[]) {
  const parts: { events: PoolEvent[]; toBlock: bigint }[] = [];
  let start = 0;
  for (let i = 1; i < events.length; i++) {
    const { blockNumber } = events[i - 1]!;
    const after = events[i]!.blockNumber;
    if (after === blockNumber) continue;
    const parted = before.some((block) => blockNumber < block && after >= block);
    if (i - start < EVENTS_AT_ONCE && !parted) continue;
    parts.push({ events: events.slice(start, i), toBlock: blockNumber });
    start = i;
  }
  return [...parts, { events: events.slice(start), toBlock }];
}

/**
 * Follows one pool: mirrors its note tree, trial-decrypts every output with the account's incoming viewing key
 * (one scalar multiplication each, no view tag), and marks notes spent when their nullifier appears. A wrong or
 * missing event makes the mirror disagree with the pool, so that scan fails instead of building on it. A page is
 * checked before it is saved, and with `settledAfter` it also has to be old enough, so the store never holds a bad one,
 * and the next scan starts over from the store. The same goes for a store another tab has moved on.
 */
export class Scanner {
  private mirror = new NoteTree();
  private records: AccountRecords;
  private nextBlock: bigint;
  /** Everything but the tree is known of the transactions that begin before this leaf (ScanState). */
  private known: number | undefined;
  /** The one of the options, or one in memory while what it holds cannot be saved for good. */
  private store: ShieldedStore;
  /** What the store of the options holds without the word of another node. */
  private waiting: readonly Unconfirmed[] = [];
  /** Leaves at the beginning that an account taken for a new one was not looked for in (ScanState.unread). */
  private passedOver: number | undefined;
  /** The scan of everything that takes the place of this one, under way until it is there. */
  private whole: Whole | undefined;
  private readWholeAt = 0;
  /** How often the list was not to be had for it. */
  private listMisses = 0;
  /** Waits for a list that does not come, where the chain would be the long way round. */
  private isPatient = false;
  /** When to try the short list again, after it did not fit or could not be had. */
  private tryListAt: number | undefined;
  /** What kept the scan from going by the list the last time it could have. */
  listError: Error | undefined;
  /** Where the store's scan ends; it can be behind `nextBlock` by blocks with nothing in them. */
  private savedBlock: bigint;
  /** Pages taken in since then that the chain may still undo, oldest first. */
  private held: HeldPage[] = [];
  private changed = 0;
  /** Set once a page fails: the in-memory tree and notes may hold that page, the store does not. Cleared by a reload. */
  private failed = false;
  /** For the few leaves that are hashed here and not where the notes are found. */
  private kernel: Hasher = slowKernel;
  private disputes = 0;
  /** Whether a scan resumed from the store has been matched against the chain once. */
  private storeChecked = false;
  /** The scan under way, settled or not; the next one starts when it ends. */
  private last: Promise<unknown> = Promise.resolve();

  private readonly findNotes: NoteFinder;

  private constructor(
    private readonly options: ScannerOptions,
    nextBlock: bigint,
    /** What it saves is in memory, and whoever opened it sees to it that it is confirmed before it is kept. */
    private readonly isDraft: boolean,
  ) {
    this.findNotes = options.findNotes ?? noteFinder(options.keys);
    this.records = new AccountRecords(options.keys, options.domain);
    this.store = options.store;
    this.nextBlock = nextBlock;
    this.savedBlock = nextBlock;
  }

  static open(options: ScannerOptions): Promise<Scanner> {
    return Scanner.create(options, false);
  }

  private static async create(options: ScannerOptions, isDraft: boolean): Promise<Scanner> {
    const scanner = new Scanner(options, options.startBlock ?? 0n, isDraft);
    await scanner.reload();
    return scanner;
  }

  /** Takes over what the store holds, once that is without what another node has contradicted. */
  private async reload(): Promise<void> {
    if (!this.savesForGood) return this.takeOver(await this.store.load());
    const { source } = this.options;
    const refused = source.refused?.() ?? [];
    if (refused.length > 0) {
      // It can have been read before that, and nobody will say so again.
      this.whole = undefined;
      await this.store.refuse(refused);
    }
    source.heeded?.(refused);
    const state = await this.store.load();
    this.takeUp(state?.unconfirmed);
    this.takeOver(state);
  }

  /** One step, so nobody reads a half-loaded account. */
  private takeOver(state: ScanState | undefined): void {
    const mirror = new NoteTree();
    for (const part of state?.tree ?? []) mirror.restore(part);
    for (const { position, commitment, siblings } of state?.notes ?? []) {
      if (siblings) mirror.hold(position, commitment, fieldsOf(siblings));
    }
    this.mirror = mirror;
    this.known = state?.known;
    this.passedOver = state?.unread;
    this.nextBlock = state?.nextBlock ?? this.options.startBlock ?? 0n;
    this.savedBlock = this.nextBlock;
    this.held = [];
    this.records.load(state);
    this.failed = false;
    this.changed++;
    this.tellSaved();
  }

  private tellSaved(): void {
    const { store } = this;
    if (this.savesForGood && store.loadMark && store.saveMark)
      this.options.source.onSaved?.(this.savedBlock, store as MarkStore);
  }

  /** Whether what this saves is there in a later session. */
  private get savesForGood(): boolean {
    return this.store === this.options.store && !this.isDraft;
  }

  /** Has the source go on with what the store is still waiting for. */
  private takeUp(waiting: readonly Unconfirmed[] = []): void {
    this.waiting = waiting;
    this.options.source.askAbout?.(waiting, () => this.hearOtherwise());
  }

  /** Another node has contradicted something that counts, and no scan was waiting for it. */
  private hearOtherwise(): void {
    const run = this.last.then(async () => {
      // The scan that was under way may have dealt with it.
      if (!this.options.source.refused?.().length) return;
      await this.takeBack();
      this.options.onDoubt?.();
    });
    this.last = run;
  }

  /** Lets the store know what another node has confirmed since. */
  private async settleWaiting(): Promise<void> {
    const told = this.options.source.told?.(this.waiting) ?? [];
    if (told.length === 0) return;
    await this.options.store.confirm(told);
    this.waiting = without(this.waiting, told) ?? [];
  }

  /**
   * Goes back to the store, without what another node has contradicted. Where that cannot be taken out of it nothing
   * counts any more: it can all have been made of the same.
   */
  private async takeBack(): Promise<void> {
    this.failed = true;
    // It can have been read before that.
    this.whole = undefined;
    this.store = this.options.store;
    await this.reload().catch(() => {
      this.takeOver(undefined);
      this.failed = true;
    });
  }

  /**
   * Goes up whenever something of this account's may have changed, also in a scan that fails later on or takes back
   * pages that counted already, where no `SyncResult` says so.
   */
  get changes(): number {
    return this.changed;
  }

  /**
   * Leaves at the beginning of the pool that this account has yet to be looked for in. Until it is zero there can be more
   * than its notes say, and never less: the scans see to it by and by, and what turns up then is no news in a result.
   */
  get unread(): number {
    return this.passedOver ?? 0;
  }

  /** The local copy of the pool's note tree. Read it anew for each use: a reload replaces it. */
  get tree(): NoteTree {
    return this.mirror;
  }

  get keys(): ViewingKeys {
    return this.options.keys;
  }

  get domain(): bigint {
    return this.options.domain;
  }

  /** The first block not scanned yet. */
  get next(): bigint {
    return this.nextBlock;
  }

  /**
   * Scans up to `latest - confirmations` (or `toBlock`), one page at a time, saving each page once it checks out. Calls
   * run one after another: two at once would each put the same page into the tree. Notes another tab saved first count
   * as found here too.
   */
  sync(toBlock?: bigint): Promise<SyncResult> {
    const run = this.last.then(() => this.scanFromStore(toBlock));
    this.last = run.then(
      () => (this.disputes = 0),
      (error: unknown) => {
        if (!(error instanceof NodesDisagreeError)) return;
        if (error.taken || ++this.disputes >= DISPUTED_SCANS) this.options.onDoubt?.();
      },
    );
    return run;
  }

  /**
   * Payments to this account between the scan and the chain's head, read without saving or spending anything, so new
   * money can be shown before it is settled. Asks for the same blocks whether or not one of them pays this account.
   */
  incoming(): Promise<IncomingPayment[]> {
    // In line with the scans: a source may tie the node it reads from to the last head it was asked for.
    const run = this.last.then(() => this.readAhead());
    this.last = run.catch(() => undefined);
    return run;
  }

  private async readAhead(): Promise<IncomingPayment[]> {
    const { source, keys, domain } = this.options;
    const from = this.nextBlock;
    const head = await source.latestBlock(from);
    // Further behind than this, the scan itself has not caught up yet.
    if (head < from || head - from >= this.saveEvery) return [];
    if (this.tree.size === 0 && (await this.leavesAt(head)) === 0) return [];
    const payments: IncomingPayment[] = [];
    let nullifiers: bigint[] = [];
    let output = 0;
    let mine = false;
    let paid: (IncomingPayment & { atMain: boolean })[] = [];
    const finish = () => {
      payments.push(...paid.filter((p) => !mine || p.atMain).map(({ atMain: _, ...p }) => p));
      mine = false;
      paid = [];
    };
    for (const event of inLogOrder(await source.events(from, head))) {
      if (event.type === 'nullifier') {
        if (output > 0) {
          finish();
          nullifiers = [];
          output = 0;
        }
        nullifiers.push(event.nullifier);
        continue;
      }
      if (event.type !== 'commitment' && event.type !== 'surplus') continue;
      if (nullifiers.length !== 3) continue;
      const rho = outputRho(nullifiers as [bigint, bigint, bigint], output++);
      const context = { domain, rho, commitment: event.commitment };
      if (event.type === 'surplus') {
        // The rest of a swap goes to whoever made it.
        mine ||=
          decryptNote(event.ciphertext, keys, { ...context, value: event.value }) !== undefined;
        continue;
      }
      mine ||= decryptOutgoing(event.ciphertext, keys, context) !== undefined;
      const opened = decryptNote(event.ciphertext, keys, context);
      if (opened === undefined || opened.note.value === 0n) continue;
      paid.push({
        atMain: this.isMain(opened.diversifier),
        position: event.leafIndex,
        value: opened.note.value,
        assetId: opened.note.assetId,
        blockNumber: event.blockNumber,
        ...(event.blockTimestamp !== undefined && { time: event.blockTimestamp }),
        ...(event.transactionHash !== undefined && { transactionHash: event.transactionHash }),
      });
    }
    finish();
    return payments;
  }

  private async scanFromStore(toBlock?: bigint): Promise<SyncResult> {
    if (this.failed) await this.reload();
    await this.takeWhole();
    const before = this.foundSoFar();
    let taken = false;
    let usePacked = true;
    for (let attempt = 1; ; attempt++) {
      try {
        let result = await this.scan(toBlock, usePacked);
        while (result.unfinished) result = await this.scan(toBlock, usePacked);
        // Another tab has read all of it: on from there.
        if (await this.saveForGood()) continue;
        const { fromBlock, toBlock: last } = result;
        this.readBehind(last);
        return { fromBlock, toBlock: last, ...this.foundSince(before) };
      } catch (error) {
        const refused = error instanceof NodesDisagreeError && error.taken;
        if (refused) await this.takeBack();
        else if (this.failed) await this.reload().catch(() => undefined);
        const packed = error instanceof PackedHistoryError;
        // One that did not load may do so the next time.
        if (packed && !error.wrong) usePacked = false;
        else if (error instanceof ScanIntegrityError) this.options.ahead?.forget();
        if (refused) this.options.ahead?.forgetRead();
        taken ||= refused;
        const end = taken && !refused ? new NodesDisagreeError(true, { cause: error }) : error;
        // Without the store's word, what this scan took in and may not keep would pass for good.
        if (this.failed || attempt === SCAN_TRIES) throw end;
        // Another tab saved first, something that counted is told otherwise, or the nodes have to tell what did not come
        // with the app. What the store holds is good either way, so carry on from that.
        if (refused || packed || error instanceof StoreConflictError) continue;
        // Blocks this new can change under the scan. What the store holds is older, so carry on from that.
        if (!(this.holdsPages && error instanceof ScanIntegrityError)) throw end;
        await new Promise((resolve) => setTimeout(resolve, UNDONE_PAUSE_MS));
      }
    }
  }

  private foundSoFar() {
    const { owned, sent, swaps, transfers } = this.records;
    return {
      found: new Set(owned.map(byPlace)),
      spent: new Set(owned.filter((n) => n.spent).map(byPlace)),
      sent: new Set(sent.map(byPlace)),
      swaps: new Set(swaps.map(byPlace)),
      transfers: new Set(transfers.map(byPlace)),
    };
  }

  private foundSince(before: ReturnType<Scanner['foundSoFar']>) {
    const { owned, sent, swaps, transfers } = this.records;
    return {
      found: owned.filter((n) => !before.found.has(byPlace(n))),
      spent: owned.filter((n) => n.spent && !before.spent.has(byPlace(n))),
      sent: sent.filter((s) => !before.sent.has(byPlace(s))),
      swaps: swaps.filter((s) => !before.swaps.has(byPlace(s))),
      transfers: transfers.filter((t) => !before.transfers.has(byPlace(t))),
    };
  }

  private get pageSize(): bigint {
    return this.options.source.pageSize ?? this.options.pageSize ?? 2_000n;
  }

  private get saveEvery(): bigint {
    return this.options.saveEvery ?? this.pageSize;
  }

  private get confirmations(): bigint {
    return this.options.confirmations ?? DEFAULT_CONFIRMATIONS;
  }

  /** Blocks between the end of a scan and the newest one it may save. */
  private get unsettled(): bigint {
    const after = this.options.settledAfter ?? 0n;
    return after > this.confirmations ? after - this.confirmations : 0n;
  }

  private get holdsPages(): boolean {
    return this.unsettled > 0n;
  }

  /** Whether everything up to `block` may be saved: nothing in it still waits for the word of another node. */
  private isConfirmed(block: bigint): boolean {
    const { unconfirmedFrom } = this.options.source;
    return unconfirmedFrom === undefined || block < unconfirmedFrom;
  }

  /** What is on its way to the store waits in memory for that word, and does not keep the scan waiting for it too. */
  private maySave(block: bigint): boolean {
    return this.isDraft || this.store !== this.options.store || this.isConfirmed(block);
  }

  /**
   * The blocks from `from` to `last` in order. The next pages are asked for while one is taken in, since most of a long
   * scan is waiting for the node. A page is a fixed range of blocks, so the node still sees the same from every wallet.
   * None reaches over `settled`, so all before it can be saved.
   */
  private async *pages(from: bigint, last: bigint, settled: bigint): AsyncGenerator<Page> {
    const asked: Promise<Page[]>[] = [];
    let next = from;
    for (;;) {
      while (asked.length < PAGES_AT_ONCE && next <= last) {
        const end = next + this.pageSize - 1n;
        const until = next <= settled ? settled : last;
        const page = this.readPage(next, end < until ? end : until);
        // It is awaited in its turn, or not at all when an earlier one fails first.
        page.catch(() => undefined);
        asked.push(page);
        next = (end < until ? end : until) + 1n;
      }
      const page = asked.shift();
      if (page === undefined) return;
      yield* await page;
    }
  }

  private async readPage(from: bigint, toBlock: bigint): Promise<Page[]> {
    const { source } = this.options;
    // The tree can have leaves of the first block when the records are ahead of it.
    const isPartial = this.known !== undefined && from === this.nextBlock;
    const events = inLogOrder(await source.events(from, toBlock));
    const { unconfirmedFrom } = source;
    const cuts = [unconfirmedFrom ?? [], isPartial ? from + 1n : []].flat();
    return Promise.all(
      inParts(events, toBlock, cuts).map(async (part, i, { length }) => {
        if (part.events.length === 0) return emptyPage(part.toBlock);
        const found = await this.findNotes(packEvents(part.events));
        const page = { toBlock: part.toBlock, more: i < length - 1, ...found };
        return isPartial && i === 0 ? this.withoutFirst(page) : page;
      }),
    );
  }

  /** A page short of the leaves the tree has. */
  private async withoutFirst(page: Page): Promise<Page> {
    const first = page.log.find(
      (entry): entry is Extract<Page['log'][number], { leafIndex: number }> => 'leafIndex' in entry,
    );
    const had = Math.min(
      this.tree.size - (first?.leafIndex ?? 0),
      page.leaves.length / FIELD_BYTES,
    );
    if (had <= 0) return page;
    const leaves = page.leaves.slice(had * FIELD_BYTES);
    const nodes = await nodesOver(this.tree.size, leaves, TREE_DEPTH, (level, row) =>
      this.kernel.parents(level, row),
    );
    return { ...page, leaves, nodes, had };
  }

  /** The parts of the history that came with the app and hold blocks this scan has yet to read. */
  private packedParts(settled: bigint): readonly PackedPart[] {
    // They cannot begin inside a block.
    if (this.known !== undefined) return [];
    const parts = this.options.ahead?.packed ?? [];
    const end = parts.at(-1)?.to;
    // A node that is behind them could not say whether they are the pool's.
    if (end === undefined || end > settled) return [];
    return parts.filter(({ to }) => to >= this.nextBlock);
  }

  private async *packedPages(parts: readonly PackedPart[]): AsyncGenerator<Page> {
    const last = parts.at(-1);
    if (last === undefined) return;
    const from = this.nextBlock;
    const read = async ({ to, leaves, root, load }: PackedPart): Promise<Page> => {
      const bytes = await load();
      return { toBlock: to, expected: { leaves, root }, ...(await this.findNotes(bytes, from)) };
    };
    const known = this.options.source.isKnownRoot?.(last.root);
    known?.catch(() => undefined);
    const asked: Promise<Page>[] = [];
    let next = 0;
    for (;;) {
      while (asked.length < PARTS_AT_ONCE && next < parts.length) {
        const page = read(parts[next++]!);
        page.catch(() => undefined);
        asked.push(page);
      }
      const page = asked.shift();
      if (page === undefined) return;
      // Every part leads to the root of the last one, so that one speaks for all of them.
      if ((await known) === false)
        throw new PackedHistoryError('the pool never had these notes', true);
      yield await page.catch((cause: unknown) => {
        throw new PackedHistoryError('a part of the packed history did not load', false, { cause });
      });
    }
  }

  /**
   * Goes to the end of the short list when much of the pool is missing. False when there is nothing to gain or the list
   * is of no use now: the chain has it all, and is read as ever.
   */
  private async readList(
    last: bigint,
    settled: bigint,
    leavesNow?: Promise<number | undefined>,
    isSecondTry = false,
  ): Promise<boolean> {
    const { list, source, ahead } = this.options;
    if (!list || !source.isKnownRoot) return false;
    if (!isSecondTry && this.tryListAt !== undefined && Date.now() < this.tryListAt) return false;
    this.tryListAt = undefined;
    this.listError = undefined;
    if (last - this.nextBlock < LONG_GAP) return false;
    // Only looked at: this scan goes on from where it is when the list is of no use.
    const start = await this.store.peek();
    // Another tab may have saved since, and this goes on from what that is waiting for.
    if (start?.unconfirmed && this.savesForGood) this.takeUp(start.unconfirmed);
    const atHand = Math.max(start ? knownLeaves(start) : 0, ahead?.held ?? 0);
    const isWorthIt = (known: number) => known - atHand > (list.worthFrom ?? WORTH_THE_LIST);
    // Asked of the pool first: the list's server need not hear of a device that does without it.
    const leaves = ahead?.leaves ?? (await leavesNow) ?? (await this.leavesAt(last));
    if (leaves !== undefined && !isWorthIt(leaves - (leaves % GROUP_LEAVES))) {
      if (leaves >= GROUP_LEAVES && isWorthIt(leaves)) await this.hearNewest();
      return false;
    }
    const head = await list.source.head().catch((cause: unknown) => {
      this.listError = new ListError('its head did not come', false, { cause });
      return undefined;
    });
    if (head === undefined) {
      if (this.isPatient) throw this.listError ?? new ListError('there is none', false);
      this.tryListAt = Date.now() + LIST_PAUSE_MS;
      return false;
    }
    if (!isWorthIt(head.groups * GROUP_LEAVES)) return false;
    const heard = this.hearNewest();
    try {
      const saved = await list.saved?.().catch(() => undefined);
      const starts: (ScanState | undefined)[] = [start, undefined];
      if (saved) {
        const has = start && start.unread === undefined ? knownLeaves(start) : 0;
        if (knownLeaves(saved) > has) starts.unshift(saved);
      } else if (saved === null && !start) starts.unshift(fromTheEnd(head));
      this.goOnFrom(await this.readFromList(list, head, starts, { last, settled }, heard));
    } catch (error) {
      const wrong = isWrong(error);
      if (!wrong && !(error instanceof ListError)) throw error;
      // A block the node left out looks the same, so it gets a second try.
      if (wrong && !isSecondTry) return this.readList(last, settled, leavesNow, true);
      this.listError = error as Error;
      if (this.isPatient && !wrong) throw error;
      this.tryListAt = Date.now() + (wrong ? WRONG_LIST_PAUSE_MS : LIST_PAUSE_MS);
      return false;
    }
    return true;
  }

  /** Reads the list from the first of `starts` that fits, and the blocks after it. */
  private async readFromList(
    list: NonNullable<ScannerOptions['list']>,
    head: ListHead,
    starts: readonly (ScanState | undefined)[],
    { last, settled }: Reach,
    heard?: Promise<void>,
  ): Promise<Scanner> {
    const { keys, domain, source } = this.options;
    const { findNotes, pageSize } = this;
    const about = { keys, domain, head, source, settled, pageSize };
    const reading = { ...about, list: list.source, findNotes, search: list.search };
    const kernel = await list.kernel().catch((cause: unknown) => {
      throw new ListError('its roots cannot be hashed', false, { cause });
    });
    const state = await readFrom(starts, (start) => readByList({ ...reading, start, kernel }));
    await heard;
    return this.readOn(state, last, kernel);
  }

  /**
   * Reads an account that was taken for a new one from the very beginning, while the scans go on. All of it again: what
   * it had before can have been spent since, and only a scan that knows of it sees that.
   */
  private readBehind(last: bigint): void {
    if (this.unread === 0 || this.isDraft || Date.now() < this.readWholeAt) return;
    if (this.whole?.isRunning || this.whole?.isDone) return;
    this.whole ??= { isRunning: false, isDone: false, wasWrong: false };
    void this.readWhole(this.whole, last);
  }

  private async readWhole(whole: Whole, last: bigint): Promise<void> {
    whole.isRunning = true;
    try {
      whole.scan ??= await this.draftOfAll();
      whole.scan.isPatient = this.listMisses < LIST_MISSES;
      await whole.scan.readTo(last);
      whole.isDone = true;
    } catch (error) {
      this.putOff(whole, error);
    } finally {
      whole.isRunning = false;
    }
  }

  /** What it has read stays good when a request fails, and is lost when two nodes disagree or it is wrong again. */
  private putOff(whole: Whole, error: unknown): void {
    this.readWholeAt = Date.now() + LIST_PAUSE_MS;
    if (error instanceof ListError) this.listMisses++;
    const isWrongAgain = isWrong(error) && whole.wasWrong;
    whole.wasWrong = isWrong(error);
    whole.isDone = false;
    const isLost = error instanceof NodesDisagreeError || isWrongAgain;
    if (isLost && this.whole === whole) this.whole = undefined;
  }

  /** Goes on from the scan of everything once it is there. */
  private async takeWhole(): Promise<void> {
    const { whole } = this;
    if (!whole?.isDone || !whole.scan) return;
    // Another tab can have done the same by now.
    if (this.unread > 0) {
      try {
        await whole.scan.readTo(this.nextBlock - 1n);
        this.goOnFrom(whole.scan);
      } catch (error) {
        this.putOff(whole, error);
        return;
      }
    }
    this.whole = undefined;
  }

  /** Reads up to `last` and saves nothing for good. */
  private async readTo(last: bigint): Promise<void> {
    if (this.failed) await this.reload();
    let usePacked = true;
    for (;;) {
      try {
        while ((await this.scan(last, usePacked)).unfinished);
        return;
      } catch (error) {
        if (!(error instanceof PackedHistoryError) || !usePacked) throw error;
        if (error.wrong) this.options.ahead?.forget();
        usePacked = false;
        await this.reload();
      }
    }
  }

  /** A scan of its own in memory that begins with the pool, also when there is no save to go on from. */
  private draftOfAll(): Promise<Scanner> {
    const { list, ...options } = this.options;
    const saved = async () => (await list?.saved?.()) ?? undefined;
    return Scanner.create(
      { ...options, ...(list && { list: { ...list, saved } }), store: new MemoryStore() },
      true,
    );
  }

  /** A scan of its own in memory. */
  private draft(store: MemoryStore): Promise<Scanner> {
    const { ahead: _, list: __, ...options } = this.options;
    return Scanner.create({ ...options, store }, true);
  }

  /** Where transactions have to be searched for, the newest ones by name. Without that it only takes longer. */
  private async hearNewest(): Promise<void> {
    const { list, source } = this.options;
    if (!list || !source.nameTransactions) return;
    const names = await list.source.newest().catch(() => undefined);
    if (names) source.nameTransactions(names);
  }

  /** Reads from the end of a list to `last`, where the pool has to agree with all of it, before anything of it counts. */
  private async readOn(state: ScanState, last: bigint, kernel: Hasher): Promise<Scanner> {
    const store = new MemoryStore();
    await store.replace({ ...state, unconfirmed: [] });
    const scanner = await this.draft(store);
    scanner.kernel = kernel;
    // The pool is asked about its root in the end, where that of the list's last block says nothing more.
    scanner.storeChecked = true;
    const { isChecked } = await scanner.scan(last, false);
    if (!isChecked) await scanner.checkAgainstPool(scanner.tree.root, scanner.tree.size, last);
    return scanner;
  }

  /** Takes over what another scan holds. One step, so nobody reads a half-loaded account. */
  private goOnFrom(other: Scanner): void {
    this.store = other.store;
    this.mirror = other.mirror;
    this.known = other.known;
    this.passedOver = other.passedOver;
    this.nextBlock = other.nextBlock;
    this.savedBlock = other.savedBlock;
    this.held = other.held;
    this.records = other.records;
    this.failed = false;
    this.changed++;
  }

  /**
   * Moves what the list gave into the store of the options, with what another node has yet to confirm of it. That takes a
   * minute or more, and a page that is closed before would have all of it to do again. True when the store has more by now
   * than this could give it, and is gone on from.
   */
  private async saveForGood(): Promise<boolean> {
    const { store } = this.options;
    if (this.store === store) return false;
    const state = await this.store.load();
    if (state === undefined) return false;
    const { source } = this.options;
    if ((await source.recheck?.(state.nextBlock)) === false) throw new NodesDisagreeError(true);
    if (!source.unconfirmed && !this.isConfirmed(state.nextBlock - 1n)) return false;
    try {
      // Another tab may have saved since. What is put in its place is as right as that, but for an account that is not
      // looked for in all of the pool yet.
      const saved = await store.load();
      if (saved && saved.unread === undefined && state.unread !== undefined) {
        this.store = store;
        await this.reload();
        return true;
      }
      const waiting = source.unconfirmed?.() ?? [];
      const unconfirmed = waiting.filter(({ block }) => block < state.nextBlock);
      await store.replace({ ...state, unconfirmed });
      this.store = store;
      this.takeUp(unconfirmed);
    } catch (error) {
      if (!(error instanceof StoreConflictError)) throw error;
    }
    return false;
  }

  /** What came with the app, then the blocks after it. Those are asked for right away: most of the wait is the node's. */
  private async *allPages(
    parts: readonly PackedPart[],
    from: bigint,
    last: bigint,
    settled: bigint,
  ): AsyncGenerator<Page> {
    const pages = this.pages(from, last, settled);
    const first = pages.next();
    first.catch(() => undefined);
    yield* this.packedPages(parts);
    for (let page = await first; !page.done; page = await pages.next()) yield page.value;
  }

  private async scan(toBlock: bigint | undefined, usePacked: boolean): Promise<ScanEnd> {
    const { source } = this.options;
    let leavesNow: Promise<number | undefined> | undefined;
    if (!this.storeChecked) {
      // The first scan mostly has much to read, and need not wait for the newest block to hear how much.
      if (this.options.list && this.options.ahead?.leaves === undefined)
        leavesNow = source.leavesNow?.().catch(() => undefined);
      await this.checkResumedScan();
      this.storeChecked = true;
    }
    if ((await source.recheck?.(this.nextBlock)) === false) throw new NodesDisagreeError(true);
    await this.settleWaiting();
    const head = toBlock ?? (await source.latestBlock(this.nextBlock)) - this.confirmations;
    const last = head < this.nextBlock - 1n ? this.nextBlock - 1n : head;
    const settled = last - this.unsettled;
    const result = { fromBlock: this.nextBlock, toBlock: last };
    if (await this.readList(last, settled, leavesNow)) return { ...result, isChecked: true };
    const parts = usePacked ? this.packedParts(settled) : [];
    const packedTo = parts.at(-1)?.to;
    const from = packedTo === undefined ? await this.firstPaidPage(last) : packedTo + 1n;
    const skipped = from <= settled ? from : settled + 1n;
    if (packedTo === undefined) {
      if (this.held.length === 0 && skipped - this.savedBlock >= this.saveEvery) {
        await this.save(this.applyPage(emptyPage(skipped - 1n)));
      }
      this.nextBlock = from;
    }
    let checked = from > last && packedTo === undefined;
    /** The last root the pool said it knows. */
    let knownRoot: bigint | undefined;
    // Asked along with the logs, not after them, when all of those are asked for at once. Both are about blocks that are
    // over, so a block undone in between sets them apart either way round.
    const short = last - from < this.pageSize * BigInt(PAGES_AT_ONCE);
    const inTheEnd = this.holdsPages && !checked && short ? this.leavesAt(last) : undefined;
    /**
     * What waits for the next check: parts of an answer, for the one after its last, and blocks without a payment, which
     * a node can say of blocks that have one.
     */
    let waiting: HeldPage[] = [];
    for await (const page of this.allPages(parts, from, last, settled)) {
      const next = page.toBlock + 1n;
      const { expected, more = false } = page;
      const paid = page.leaves.length > 0 || waiting.some((part) => part.update.leaves.length > 0);
      checked = expected === undefined && !more && (paid || waiting.length === PAGES_AT_ONCE);
      // A wallet left open reads a few empty blocks every few seconds. Saving each time would keep two open tabs
      // reloading after each other, so some of them wait for the next save.
      const kept = (waiting.at(-1) ?? this.held.at(-1))?.update.nextBlock ?? this.savedBlock;
      if (!paid && page.log.length === 0 && next - kept < this.saveEvery) {
        checked = false;
        this.nextBlock = next;
        continue;
      }
      let update: ScanUpdate;
      try {
        update = this.applyPage(page);
        // Every block ends on a whole transaction, so the root after a page is one the pool has had (it keeps them
        // all). Checking before saving keeps a short eth_getLogs answer out of the store; one cut between two
        // transactions still ends on a known root, and only the count of leaves tells.
        if (expected !== undefined) {
          if (this.tree.size !== expected.leaves || this.tree.root !== expected.root)
            throw new ScanIntegrityError('it does not lead to the tree it says');
        } else if (checked) {
          const [known, leaves] = await Promise.all([
            paid ? source.isKnownRoot?.(this.tree.root) : undefined,
            page.toBlock === last ? (inTheEnd ?? this.leavesAt(last)) : this.leavesAt(page.toBlock),
          ]);
          if (known === false)
            throw new ScanIntegrityError('the local tree root is not a root the pool has had');
          if (paid) knownRoot = this.tree.root;
          if (leaves !== undefined && leaves > this.tree.size)
            throw new ScanIntegrityError(
              `the pool had ${leaves} leaves by block ${page.toBlock}, the logs gave ${this.tree.size}`,
            );
        }
      } catch (error) {
        this.failed = true;
        if (expected === undefined || !(error instanceof ScanIntegrityError)) throw error;
        throw new PackedHistoryError('the packed history is wrong', true, { cause: error });
      }
      waiting.push(this.asItStands(update));
      this.records.add(update);
      const { notes, spent, sent, swaps, transfers } = update;
      if ([notes, spent, sent, swaps, transfers].some((list) => list.length > 0)) this.changed++;
      this.nextBlock = next;
      if (expected === undefined && !checked) continue;
      await this.keep(waiting, settled);
      waiting = [];
      // The rest may be a long read that the list saves.
      if (this.tryListAt !== undefined && Date.now() >= this.tryListAt)
        return { ...result, isChecked: true, unfinished: true };
    }
    const isLeft = (this.holdsPages || waiting.length > 0) && !checked;
    if (isLeft) {
      const isAsked = this.held.length > 0;
      await this.checkMirror(last, inTheEnd);
      if (isAsked) knownRoot = this.tree.root;
    }
    await this.keep(waiting, settled);
    await this.saveSettled(settled);
    return { ...result, isChecked: (checked || isLeft) && knownRoot === this.tree.root };
  }

  /** Saves pages that agree with the pool, as far as they are old enough and confirmed. The rest is held. */
  private async keep(pages: readonly HeldPage[], settled: bigint): Promise<void> {
    for (const page of pages) {
      const end = page.update.nextBlock - 1n;
      const lasts = end <= settled && this.maySave(end);
      if (lasts && this.held.length === 0) await this.save(page.update);
      else this.held.push(page);
    }
  }

  /** A page that is saved later. Those after it can still mark its notes spent, so it has copies. */
  private asItStands(update: ScanUpdate): HeldPage {
    return {
      update: { ...update, notes: update.notes.map((note) => ({ ...note })) },
      root: this.tree.root,
      leaves: this.tree.size,
    };
  }

  /**
   * Blocks with nothing in them are where an undone payment would go unseen: it lands again in one already read, or is
   * gone. So the count of leaves is compared even then, and the root too while there are pages that can be undone.
   */
  private checkMirror(last: bigint, counted?: Promise<number | undefined>): Promise<void> {
    return this.checkAgainstPool(
      this.held.length > 0 ? this.tree.root : undefined,
      this.tree.size,
      last,
      counted,
    );
  }

  /** Saves the held pages that are old enough and confirmed by now, each only if the pool still agrees with it. */
  private async saveSettled(settled: bigint): Promise<void> {
    for (let page = this.held[0]; page !== undefined; page = this.held[0]) {
      const { update, root, leaves } = page;
      if (update.nextBlock > settled + 1n || !this.maySave(update.nextBlock - 1n)) return;
      if (update.leaves.length > 0) {
        await this.checkAgainstPool(root, leaves, update.nextBlock - 1n);
      }
      await this.save(update);
      this.held.shift();
    }
  }

  private async checkAgainstPool(
    root: bigint | undefined,
    leaves: number,
    block: bigint,
    count = this.leavesAt(block),
  ): Promise<void> {
    const [known, counted] = await Promise.all([
      root === undefined ? undefined : this.options.source.isKnownRoot?.(root),
      count,
    ]);
    if (known !== false && (counted === undefined || counted === leaves)) return;
    this.failed = true;
    throw new ScanIntegrityError(
      `the pool had ${counted ?? 'other'} leaves by block ${block}, the scan has ${leaves}`,
    );
  }

  /** The mirror already holds this page; a store that refuses it (another tab saved first) leaves them apart. */
  private async save(update: ScanUpdate): Promise<void> {
    const unconfirmed = this.savesForGood ? this.notWrittenDown(update.nextBlock) : [];
    const page = unconfirmed.length > 0 ? { ...update, unconfirmed } : update;
    await this.store.apply(page).catch((error: unknown) => {
      this.failed = true;
      throw error;
    });
    this.savedBlock = update.nextBlock;
    this.tellSaved();
    if (unconfirmed.length > 0) this.takeUp([...this.waiting, ...unconfirmed]);
  }

  /** What may be saved without another node's word, and is not in the store as such. */
  private notWrittenDown(next: bigint): Unconfirmed[] {
    const all = this.options.source.unconfirmed?.().filter(({ block }) => block < next) ?? [];
    return without(all, this.waiting) ?? [];
  }

  /** Only an empty mirror can skip to the first payment, since later on a forwarder's payout adds no leaf. */
  private async firstPaidPage(last: bigint): Promise<bigint> {
    if (this.tree.size > 0) return this.nextBlock;
    const known = this.options.ahead?.firstPaid;
    if (known !== undefined && known <= last)
      return known > this.nextBlock ? known : this.nextBlock;
    return firstPaidBlock((block) => this.leavesAt(block), this.nextBlock, last, this.saveEvery);
  }

  /** Undefined from a node that cannot say, such as one that dropped the state of old blocks: the logs still can. */
  private async leavesAt(block: bigint): Promise<number | undefined> {
    return this.options.source.leafCount?.(block).catch(() => undefined);
  }

  /**
   * A saved scan past the chain's head, or a mirror root the pool never had, means the store belongs to another
   * chain. Asks only the head and one root, the same for every wallet, so nothing here depends on what decrypted.
   */
  private async checkResumedScan(): Promise<void> {
    const { source, startBlock = 0n } = this.options;
    const empty = this.tree.size === 0;
    if (empty && this.nextBlock <= startBlock) return;
    const stale =
      // Leaves from before the pool's first block are not this pool's.
      this.nextBlock <= startBlock ||
      this.nextBlock - 1n > (await source.latestBlock()) ||
      // With leaves of the next block in it the tree can stand inside a transaction. The next check says.
      (!empty &&
        this.known === undefined &&
        source.isKnownRoot &&
        !(await source.isKnownRoot(this.tree.root)));
    if (stale) {
      throw new StaleStoreError(
        'the saved scan does not match this chain; delete it and scan again',
      );
    }
  }

  notes(options: { includeSpent?: boolean } = {}): OwnedNote[] {
    return this.records.owned.filter((n) => options.includeSpent || !n.spent);
  }

  /** Payments this account sent to other addresses, oldest first. */
  sent(): SentPayment[] {
    return this.records.sent.map((p) => ({ ...p }));
  }

  /** Notes this account paid to the address it gives out itself, oldest first. Neither `sent` nor `received`. */
  paidToSelf(): OwnedNote[] {
    return this.records.owned.filter((n) => !n.received && this.isMain(n.diversifier));
  }

  private isMain(diversifier: Uint8Array): boolean {
    const { mainDiversifier } = this.options;
    return mainDiversifier !== undefined && bytesEqual(mainDiversifier, diversifier);
  }

  /** This account's Private Swaps, oldest first. */
  swaps(): SwapRecord[] {
    return this.records.swaps.map((s) => ({ ...s }));
  }

  /** This account's deposits and withdrawals, oldest first. */
  transfers(): PublicTransfer[] {
    return this.records.transfers.map((t) => ({ ...t }));
  }

  /**
   * This account's withdrawals that were paid to a one-time address and have not been passed on. Read from the chain
   * alone, so they are found again with nothing but the account's keys.
   */
  openWithdrawals(): OpenWithdrawal[] {
    return [...this.records.open.values()];
  }

  /** One-time addresses of this account's withdrawals the scan has seen passed on since it was opened. */
  passedOn(): Address[] {
    return [...this.records.paid];
  }

  /** Unspent value per asset id. */
  balances(): Map<bigint, bigint> {
    const totals = new Map<bigint, bigint>();
    for (const { note } of this.notes()) {
      totals.set(note.assetId, (totals.get(note.assetId) ?? 0n) + note.value);
    }
    return totals;
  }

  balance(assetId: bigint): bigint {
    return this.balances().get(assetId) ?? 0n;
  }

  private applyPage(page: Page): ScanUpdate {
    const { leaves, nodes, toBlock, had = 0 } = page;
    const window = { from: this.known ?? 0, until: Infinity };
    const { leafCount, own: _, ...reading } = this.records.read(page, this.tree.size - had, window);
    if (leaves.length !== (leafCount - had) * FIELD_BYTES) {
      throw new ScanIntegrityError('a page has other leaves than its transactions');
    }
    const completed = this.tree.append({ leaves, nodes });
    if (this.known !== undefined && this.known <= this.tree.size) this.known = undefined;
    return {
      nextBlock: toBlock + 1n,
      ...(this.known !== undefined && { known: this.known }),
      leaves,
      nodes: completed,
      ...reading,
    };
  }
}
