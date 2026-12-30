import {
  FEE_OUTPUT_SLOT,
  assetIdOf,
  nativeAssetId,
  nullifier as noteNullifier,
  outputRho,
} from '@moor/circuits';
import { getAddress, hexToBytes, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';

import { encodeAddress } from './address';
import { bytesEqual } from './bytes';
import { decryptNote, decryptOutgoing } from './encryption';
import { parseFollowUpMemo } from './follow-up-memo';
import { parseWithdrawalMemos } from './withdrawal-memo';
import type { OpenWithdrawal } from './withdrawal-memo';
import { isOwnAddress } from './keys';
import type { ViewingKeys } from './keys';
import { FIELD_BYTES, fieldAt } from './field-bytes';
import { noteFinder } from './note-finder';
import type { FoundPage, NoteFinder, OthersTransactions } from './note-finder';
import { NoteTree } from './note-tree';
import type { PackedPart } from './packed';
import { packEvents } from './pool-page';
import type { ReadAheadSource } from './read-ahead';
import { StoreConflictError } from './store-idb';
import type {
  OwnedNote,
  PublicTransfer,
  ScanUpdate,
  SentPayment,
  ShieldedStore,
  SpentNote,
  SwapRecord,
} from './store';

/**
 * Pool.transact and Pool.swap both log, in this order: NullifierSpent x3 (main inputs, fee input), then (swap only)
 * SwapExecuted, then NoteCommitted x5 (main outputs 0 to 3, the fee output), then (swap with a surplus only)
 * SurplusNoteCommitted, the sixth leaf of the transaction.
 */
export const OUTPUTS_PER_TRANSACTION = 5;
/** Output index of a swap's surplus note: its rho is outputRho(nullifiers, 5) (proposal 5.2). */
export const SURPLUS_OUTPUT_INDEX = 5;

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

type ReserveEvent = Extract<PoolEvent, { type: 'reserve' }>;

type SwapEvent = Extract<PoolEvent, { type: 'swap' }>;

/** One transaction being read from the log: its nullifiers fix the rho of each output. */
interface TransactionScan {
  nullifiers: [bigint, bigint, bigint];
  nextOutput: number;
  firstPosition: number;
  firstCommitment: bigint;
  blockNumber: bigint;
  blockTimestamp?: bigint;
  transactionHash?: Hex;
  swap?: SwapEvent;
  /** Some output opened with this account's outgoing key: the account built the transaction. */
  mine: boolean;
  /** For a swap: the value that came back to this account's own notes in the output asset. */
  kept: bigint;
  /** Set by an own output whose memo carries the follow-up tag (follow-up-memo.ts). */
  followUpOf?: number;
  /** Memos of the outputs this account made for itself: a withdrawal's terms are spread over them. */
  ownMemos: Uint8Array[];
  payments: SentPayment[];
  /** What the reserves logged after the outputs: a transfer in or out, its fee, then what the relayer was paid. */
  reserve: ReserveEvent[];
  /** One-time addresses paid out while this was the latest transaction. */
  released: Address[];
  /** This account's notes among the outputs, marked `received` at the end when someone else built the transaction. */
  owned: OwnedNote[];
}

/** The scanner's view of the chain; `rpcEventSource` in rpc.ts reads it over JSON-RPC. */
export interface PoolEventSource {
  /** The chain's head. `from` is the first block still to read, when a scan is about to read up to it. */
  latestBlock(from?: bigint): Promise<bigint>;
  /**
   * The pool's NullifierSpent, SwapExecuted, NoteCommitted and SurplusNoteCommitted events in [fromBlock, toBlock],
   * with the FeeForwarder's Released and Claimed ones where there is a forwarder and what the pool's reserves logged.
   */
  events(fromBlock: bigint, toBlock: bigint): Promise<PoolEvent[]>;
  /** When present, the scanner checks its mirror's root against the pool before saving each page. */
  isKnownRoot?(root: bigint): Promise<boolean>;
  /** Leaves in the pool's tree after `block`. When present, blocks from before the first payment are not read. */
  leafCount?(block: bigint): Promise<number>;
  /** Blocks this source serves in one answer, when it knows better than {@link ScannerOptions.pageSize}. */
  readonly pageSize?: bigint;
  /**
   * When present, asks other nodes again about what went out of the blocks before `next` without their word. False when
   * one of them tells it otherwise: what the scan made of it has to go.
   */
  recheck?(next: bigint): Promise<boolean>;
  /** The first block with something in it that no other node has confirmed yet. It counts, and is not saved. */
  readonly unconfirmedFrom?: bigint | undefined;
}

/** A source that can say everything one node knows. */
export type FullSource = Required<Omit<PoolEventSource, 'recheck' | 'unconfirmedFrom'>>;
/** One whose events other nodes confirm (witness.ts). */
export interface WitnessedSource extends FullSource {
  recheck(next: bigint): Promise<boolean>;
  readonly unconfirmedFrom: bigint | undefined;
}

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
  ahead?: Pick<ReadAheadSource, 'firstPaid' | 'packed' | 'forget' | 'forgetRead'>;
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

export class ScanIntegrityError extends Error {
  override name = 'ScanIntegrityError';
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

/** Scans in a row that lose to another tab's save, or to blocks being undone, before giving up until the next call. */
const SCAN_TRIES = 3;

/** Scans in a row that two nodes keep from getting on before the figures are said to be in doubt. */
const DISPUTED_SCANS = 2;

/** Pause before blocks that did not fit are read again, for the node to catch up with the chain. */
const UNDONE_PAUSE_MS = 500;

/** Pages asked of the source at the same time. They are taken in one after another. */
export const PAGES_AT_ONCE = 4;

/** A page with more events than this is taken in and saved in parts, so the thread is never held for long. */
const EVENTS_AT_ONCE = 1_000;

/** Packed parts on their way in or being searched at the same time, a megabyte each. */
const PARTS_AT_ONCE = 12;

/** Whole blocks with the account's transactions in them. */
interface Page extends FoundPage {
  toBlock: bigint;
  /** What the tree has to be after it, for a page that came with the app. */
  expected?: Pick<PackedPart, 'leaves' | 'root'>;
  /** Another part of the same answer follows. The check after the last one speaks for all of them. */
  more?: boolean;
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
 * The deposit or withdrawal in a transaction this account built. The pool settles the main lane first and its MOOR fee
 * right after, so a payout with no fee behind it is only what a merge or a private send paid its relayer. A withdrawal
 * too small to be charged a fee looks the same and is left out.
 */
function transferOf(txn: TransactionScan): PublicTransfer | undefined {
  const [main, fee] = txn.reserve;
  if (main === undefined || main.move === 'fee') return undefined;
  const charged = fee?.move === 'fee' && fee.token === main.token ? fee.amount : 0n;
  const terms = parseWithdrawalMemos(txn.ownMemos);
  const passedOn = main.move === 'paid' && terms?.account === main.account;
  if (main.move === 'paid') {
    if (charged === 0n || txn.payments.length > 0) return undefined;
    // A merge can pay its relayer out of the amount, through a one-time address that is for nobody else.
    if (!passedOn && txn.released.includes(main.account)) return undefined;
  }
  return {
    kind: main.move === 'paid' ? 'withdrawal' : 'deposit',
    position: txn.firstPosition,
    token: main.token,
    amount: main.move === 'paid' ? main.amount + charged : main.amount - charged,
    fee: charged,
    account: passedOn ? terms.terms.recipient : main.account,
    ...(passedOn && { via: main.account }),
    blockNumber: txn.blockNumber,
    ...(txn.blockTimestamp !== undefined && { time: txn.blockTimestamp }),
    ...(txn.transactionHash !== undefined && { transactionHash: txn.transactionHash }),
  };
}

const inLogOrder = (events: PoolEvent[]): PoolEvent[] =>
  [...events].sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? a.logIndex - b.logIndex
      : a.blockNumber < b.blockNumber
        ? -1
        : 1,
  );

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
 * Cuts the events up to `toBlock` into parts of about `EVENTS_AT_ONCE`, never inside a block, and before the block
 * `unconfirmed`, so that what comes earlier can be saved.
 */
function inParts(events: PoolEvent[], toBlock: bigint, unconfirmed: bigint | undefined) {
  const parts: { events: PoolEvent[]; toBlock: bigint }[] = [];
  let start = 0;
  for (let i = 1; i < events.length; i++) {
    const { blockNumber } = events[i - 1]!;
    const after = events[i]!.blockNumber;
    if (after === blockNumber) continue;
    const parted = unconfirmed !== undefined && blockNumber < unconfirmed && after >= unconfirmed;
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
  private owned: OwnedNote[] = [];
  private readonly byNullifier = new Map<bigint, OwnedNote>();
  /** The low 32 bits of those nullifiers: enough to pass over nearly all of other people's. */
  private readonly nullifierWords = new Set<number>();
  private sentPayments: SentPayment[] = [];
  private swapRecords: SwapRecord[] = [];
  private publicTransfers: PublicTransfer[] = [];
  private nextBlock: bigint;
  /** Where the store's scan ends; it can be behind `nextBlock` by blocks with nothing in them. */
  private savedBlock: bigint;
  /** Pages taken in since then that the chain may still undo, oldest first. */
  private held: HeldPage[] = [];
  private changed = 0;
  /** By one-time address; see openWithdrawals. */
  private readonly open = new Map<Address, OpenWithdrawal>();
  private readonly paid = new Set<Address>();
  /** Set once a page fails: the in-memory tree and notes may hold that page, the store does not. Cleared by a reload. */
  private failed = false;
  private disputes = 0;
  /** Whether a scan resumed from the store has been matched against the chain once. */
  private storeChecked = false;
  /** The scan under way, settled or not; the next one starts when it ends. */
  private last: Promise<unknown> = Promise.resolve();

  private readonly findNotes: NoteFinder;

  private constructor(
    private readonly options: ScannerOptions,
    nextBlock: bigint,
  ) {
    this.findNotes = options.findNotes ?? noteFinder(options.keys);
    this.nextBlock = nextBlock;
    this.savedBlock = nextBlock;
  }

  static async open(options: ScannerOptions): Promise<Scanner> {
    const scanner = new Scanner(options, options.startBlock ?? 0n);
    await scanner.reload();
    return scanner;
  }

  /** Takes over what the store holds. The swap at the end is one step, so nobody reads a half-loaded account. */
  private async reload(): Promise<void> {
    const state = await this.options.store.load();
    const mirror = new NoteTree();
    for (const part of state?.tree ?? []) mirror.restore(part);
    this.mirror = mirror;
    this.nextBlock = state?.nextBlock ?? this.options.startBlock ?? 0n;
    this.savedBlock = this.nextBlock;
    this.held = [];
    this.owned = [];
    this.byNullifier.clear();
    this.nullifierWords.clear();
    for (const note of state?.notes ?? []) this.track({ ...note });
    this.sentPayments = (state?.sent ?? []).map((payment) => ({ ...payment }));
    this.swapRecords = (state?.swaps ?? []).map((swap) => ({ ...swap }));
    this.publicTransfers = (state?.transfers ?? []).map((transfer) => ({ ...transfer }));
    this.open.clear();
    for (const w of state?.withdrawals ?? []) this.open.set(w.account, w);
    this.failed = false;
    this.changed++;
  }

  /**
   * Goes up whenever something of this account's may have changed, also in a scan that fails later on or takes back
   * pages that counted already, where no `SyncResult` says so.
   */
  get changes(): number {
    return this.changed;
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
    const known = new Set(this.owned.map((n) => n.nullifier));
    let taken = false;
    let usePacked = true;
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.scan(toBlock, usePacked);
        return { ...result, found: this.owned.filter((n) => !known.has(n.nullifier)) };
      } catch (error) {
        if (this.failed) await this.reload().catch(() => undefined);
        const packed = error instanceof PackedHistoryError;
        // One that did not load may do so the next time.
        if (packed && !error.wrong) usePacked = false;
        else if (error instanceof ScanIntegrityError) this.options.ahead?.forget();
        const refused = error instanceof NodesDisagreeError && error.taken;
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
    const events = inLogOrder(await source.events(from, toBlock));
    return Promise.all(
      inParts(events, toBlock, source.unconfirmedFrom).map(async (part, i, { length }) =>
        part.events.length === 0
          ? emptyPage(part.toBlock)
          : {
              toBlock: part.toBlock,
              more: i < length - 1,
              ...(await this.findNotes(packEvents(part.events))),
            },
      ),
    );
  }

  /** The parts of the history that came with the app and hold blocks this scan has yet to read. */
  private packedParts(settled: bigint): readonly PackedPart[] {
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

  private async scan(toBlock: bigint | undefined, usePacked: boolean): Promise<SyncResult> {
    const { source } = this.options;
    if (!this.storeChecked) {
      await this.checkResumedScan();
      this.storeChecked = true;
    }
    if ((await source.recheck?.(this.nextBlock)) === false) {
      this.failed = true;
      throw new NodesDisagreeError(true);
    }
    const head = toBlock ?? (await source.latestBlock(this.nextBlock)) - this.confirmations;
    const last = head < this.nextBlock - 1n ? this.nextBlock - 1n : head;
    const settled = last - this.unsettled;
    const result: SyncResult = {
      fromBlock: this.nextBlock,
      toBlock: last,
      found: [],
      spent: [],
      sent: [],
      swaps: [],
      transfers: [],
    };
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
      result.found.push(...update.notes);
      result.spent.push(...update.spent.map((s) => this.byNullifier.get(s.nullifier)!));
      result.sent.push(...update.sent);
      result.swaps.push(...update.swaps);
      result.transfers.push(...update.transfers);
      this.sentPayments.push(...update.sent);
      this.swapRecords.push(...update.swaps);
      this.publicTransfers.push(...update.transfers);
      const { notes, spent, sent, swaps, transfers } = update;
      if ([notes, spent, sent, swaps, transfers].some((list) => list.length > 0)) this.changed++;
      this.nextBlock = next;
      if (expected === undefined && !checked) continue;
      await this.keep(waiting, settled);
      waiting = [];
    }
    if ((this.holdsPages || waiting.length > 0) && !checked) await this.checkMirror(last, inTheEnd);
    await this.keep(waiting, settled);
    await this.saveSettled(settled);
    return result;
  }

  /** Saves pages that agree with the pool, as far as they are old enough and confirmed. The rest is held. */
  private async keep(pages: readonly HeldPage[], settled: bigint): Promise<void> {
    for (const page of pages) {
      const end = page.update.nextBlock - 1n;
      const lasts = end <= settled && this.isConfirmed(end);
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
      if (update.nextBlock > settled + 1n || !this.isConfirmed(update.nextBlock - 1n)) return;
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
    await this.options.store.apply(update).catch((error: unknown) => {
      this.failed = true;
      throw error;
    });
    this.savedBlock = update.nextBlock;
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
    if (this.nextBlock <= startBlock) return;
    const stale =
      this.nextBlock - 1n > (await source.latestBlock()) ||
      (this.tree.size > 0 && source.isKnownRoot && !(await source.isKnownRoot(this.tree.root)));
    if (stale) {
      throw new StaleStoreError(
        'the saved scan does not match this chain; delete it and scan again',
      );
    }
  }

  notes(options: { includeSpent?: boolean } = {}): OwnedNote[] {
    return this.owned.filter((n) => options.includeSpent || !n.spent);
  }

  /** Payments this account sent to other addresses, oldest first. */
  sent(): SentPayment[] {
    return this.sentPayments.map((p) => ({ ...p }));
  }

  /** Notes this account paid to the address it gives out itself, oldest first. Neither `sent` nor `received`. */
  paidToSelf(): OwnedNote[] {
    return this.owned.filter((n) => !n.received && this.isMain(n.diversifier));
  }

  private isMain(diversifier: Uint8Array): boolean {
    const { mainDiversifier } = this.options;
    return mainDiversifier !== undefined && bytesEqual(mainDiversifier, diversifier);
  }

  /** This account's Private Swaps, oldest first. */
  swaps(): SwapRecord[] {
    return this.swapRecords.map((s) => ({ ...s }));
  }

  /** This account's deposits and withdrawals, oldest first. */
  transfers(): PublicTransfer[] {
    return this.publicTransfers.map((t) => ({ ...t }));
  }

  /**
   * This account's withdrawals that were paid to a one-time address and have not been passed on. Read from the chain
   * alone, so they are found again with nothing but the account's keys.
   */
  openWithdrawals(): OpenWithdrawal[] {
    return [...this.open.values()];
  }

  /** One-time addresses of this account's withdrawals the scan has seen passed on since it was opened. */
  passedOn(): Address[] {
    return [...this.paid];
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

  private applyPage({ log, received, leaves, nodes, toBlock }: Page): ScanUpdate {
    const toUs = new Set(received.map((i) => log[i]));
    const firstLeaf = this.tree.size;
    let leafCount = 0;
    const notes: OwnedNote[] = [];
    const spent: SpentNote[] = [];
    const sent: SentPayment[] = [];
    const swaps: SwapRecord[] = [];
    const transfers: PublicTransfer[] = [];
    const opened = new Map<Address, OpenWithdrawal>();
    const settled: Address[] = [];
    let pending: bigint[] = [];
    let pendingSwap: SwapEvent | undefined;
    let current: TransactionScan | undefined;

    const finish = () => {
      if (current === undefined) return;
      const txn = current;
      current = undefined;
      if (!txn.mine) {
        for (const note of txn.owned) {
          note.received = true;
        }
      }
      const swapPosition = txn.swap && txn.mine ? txn.firstPosition : undefined;
      for (const payment of txn.payments) {
        if (swapPosition !== undefined) payment.swap = swapPosition;
        else if (txn.followUpOf !== undefined) {
          payment.swap = txn.followUpOf;
          payment.followUp = true;
        }
        sent.push(payment);
      }
      if (!txn.mine) return;
      if (txn.swap === undefined) {
        const transfer = transferOf(txn);
        if (transfer) transfers.push(transfer);
        return;
      }
      const { tokenIn, tokenOut, amountIn, amountOut, minOut, swapFee } = txn.swap;
      swaps.push({
        position: txn.firstPosition,
        commitment: txn.firstCommitment,
        tokenIn,
        tokenOut,
        amountIn,
        swapFee,
        amountOut,
        minOut,
        kept: txn.kept,
        blockNumber: txn.blockNumber,
        ...(txn.blockTimestamp !== undefined && { time: txn.blockTimestamp }),
        ...(txn.transactionHash !== undefined && { transactionHash: txn.transactionHash }),
      });
    };

    const insertLeaves = (leafIndex: number, count = 1): number => {
      const expected = firstLeaf + leafCount;
      if (leafIndex !== expected) {
        throw new ScanIntegrityError(
          `expected leaf ${expected}, the pool logged leaf ${leafIndex}`,
        );
      }
      leafCount += count;
      return leafIndex;
    };

    const spend = (nullifier: bigint, time: bigint | undefined) => {
      const mine = this.byNullifier.get(nullifier);
      if (mine === undefined || mine.spent) return;
      mine.spent = true;
      if (time !== undefined) mine.spentTime = time;
      spent.push({ nullifier, ...(time !== undefined && { time }) });
    };

    for (const event of log) {
      if (event.type === 'others') {
        if (
          pending.length !== 0 ||
          (current !== undefined && current.nextOutput < OUTPUTS_PER_TRANSACTION)
        ) {
          throw new ScanIntegrityError('a transaction was logged inside another one');
        }
        finish();
        insertLeaves(event.leafIndex, event.outputs);
        this.spendAmong(event, spend);
        continue;
      }
      if (event.type === 'settled') {
        current?.released.push(event.account);
        // Read in log order: a release from before the pool paid the address leaves the withdrawal open.
        if (!this.open.delete(event.account)) continue;
        this.paid.add(event.account);
        if (!opened.delete(event.account)) settled.push(event.account);
        continue;
      }
      if (event.type === 'reserve') {
        // A swap's reserves log before its outputs, while its nullifiers are pending; those are not kept.
        if (pending.length === 0 && current?.nextOutput === OUTPUTS_PER_TRANSACTION) {
          current.reserve.push(event);
        }
        continue;
      }
      if (event.type === 'nullifier') {
        if (current !== undefined && current.nextOutput < OUTPUTS_PER_TRANSACTION) {
          throw new ScanIntegrityError('a nullifier was logged among the outputs of a transaction');
        }
        finish();
        if (pendingSwap !== undefined) {
          throw new ScanIntegrityError('a swap was logged without its outputs');
        }
        pending.push(event.nullifier);
        spend(event.nullifier, event.blockTimestamp);
        continue;
      }
      if (event.type === 'swap') {
        if (pending.length !== 3 || pendingSwap !== undefined) {
          throw new ScanIntegrityError('a swap was logged without its three nullifiers');
        }
        pendingSwap = event;
        continue;
      }
      if (event.type === 'surplus') {
        if (
          current?.swap === undefined ||
          pending.length !== 0 ||
          current.nextOutput !== OUTPUTS_PER_TRANSACTION
        ) {
          throw new ScanIntegrityError(
            `surplus leaf ${event.leafIndex} does not follow a swap's five outputs`,
          );
        }
        if (event.assetId !== this.assetOfToken(current.swap.tokenOut)) {
          throw new ScanIntegrityError(
            'a surplus note in another asset than the output of its swap',
          );
        }
        current.nextOutput = SURPLUS_OUTPUT_INDEX + 1;
        const position = insertLeaves(event.leafIndex);
        const rho = outputRho(current.nullifiers, SURPLUS_OUTPUT_INDEX);
        const opened = toUs.has(event)
          ? decryptNote(event.ciphertext, this.options.keys, {
              domain: this.options.domain,
              rho,
              commitment: event.commitment,
              value: event.value,
            })
          : undefined;
        if (opened !== undefined) {
          current.mine = true;
          current.kept += opened.note.value;
          notes.push(this.own(opened, rho, position, event));
          current.owned.push(notes[notes.length - 1]!);
        }
        finish();
        continue;
      }

      if (pending.length === 3) {
        finish();
        current = {
          nullifiers: pending as [bigint, bigint, bigint],
          nextOutput: 0,
          firstPosition: event.leafIndex,
          firstCommitment: event.commitment,
          blockNumber: event.blockNumber,
          ...(event.blockTimestamp !== undefined && { blockTimestamp: event.blockTimestamp }),
          ...(event.transactionHash !== undefined && { transactionHash: event.transactionHash }),
          ...(pendingSwap !== undefined && { swap: pendingSwap }),
          mine: false,
          kept: 0n,
          ownMemos: [],
          payments: [],
          reserve: [],
          released: [],
          owned: [],
        };
        pending = [];
        pendingSwap = undefined;
      } else if (
        pending.length !== 0 ||
        current === undefined ||
        current.nextOutput >= OUTPUTS_PER_TRANSACTION
      ) {
        throw new ScanIntegrityError(
          `leaf ${event.leafIndex} does not follow its transaction's three nullifiers`,
        );
      }
      const outputIndex = current.nextOutput++;
      const position = insertLeaves(event.leafIndex);
      const { nullifiers } = current;
      let rho: bigint | undefined;
      const context = {
        domain: this.options.domain,
        commitment: event.commitment,
        // Hashed only for an output that opens: nearly all are other people's.
        get rho() {
          return (rho ??= outputRho(nullifiers, outputIndex));
        },
      };
      this.readOwnOutput(current, event, context, position, outputIndex);
      if (current.nextOutput === OUTPUTS_PER_TRANSACTION) {
        const withdrawal = parseWithdrawalMemos(current.ownMemos);
        if (withdrawal !== undefined) {
          this.open.set(withdrawal.account, withdrawal);
          opened.set(withdrawal.account, withdrawal);
        }
      }
      const mine = toUs.has(event)
        ? decryptNote(event.ciphertext, this.options.keys, context)
        : undefined;
      // Zero-value outputs are the change slots and dummies every proof carries; they cannot pay for anything.
      if (mine === undefined || mine.note.value === 0n) continue;
      const owned = this.own(mine, context.rho, position, event);
      notes.push(owned);
      current.owned.push(owned);
    }
    if (pending.length !== 0 || pendingSwap !== undefined) {
      throw new ScanIntegrityError('a page ended with nullifiers that no commitment followed');
    }
    if (current !== undefined && current.nextOutput < OUTPUTS_PER_TRANSACTION) {
      throw new ScanIntegrityError('a page ended inside a transaction');
    }
    finish();
    if (leaves.length !== leafCount * FIELD_BYTES) {
      throw new ScanIntegrityError('a page has other leaves than its transactions');
    }
    return {
      nextBlock: toBlock + 1n,
      leaves,
      nodes: this.tree.append({ leaves, nodes }),
      notes,
      spent,
      sent,
      swaps,
      transfers,
      withdrawals: [...opened.values()],
      settled,
    };
  }

  /** Notes of this account that were spent in transactions with nothing else of it in them. */
  private spendAmong(
    { nullifiers, times }: OthersTransactions,
    spend: (nullifier: bigint, time: bigint | undefined) => void,
  ): void {
    if (this.nullifierWords.size === 0) return;
    const words = new DataView(nullifiers.buffer, nullifiers.byteOffset, nullifiers.byteLength);
    for (let i = 0; i < nullifiers.length / FIELD_BYTES; i++) {
      if (!this.nullifierWords.has(words.getUint32(i * FIELD_BYTES, true))) continue;
      spend(fieldAt(nullifiers, i), times[Math.floor(i / 3)]);
    }
  }

  private own(
    opened: NonNullable<ReturnType<typeof decryptNote>>,
    rho: bigint,
    position: number,
    event: {
      commitment: bigint;
      blockNumber: bigint;
      blockTimestamp?: bigint;
      transactionHash?: Hex;
    },
  ): OwnedNote {
    const owned: OwnedNote = {
      note: opened.note,
      diversifier: opened.diversifier,
      position,
      commitment: event.commitment,
      nullifier: noteNullifier(this.options.domain, this.options.keys.nk, rho, BigInt(position)),
      memo: opened.memo,
      blockNumber: event.blockNumber,
      ...(event.blockTimestamp !== undefined && { time: event.blockTimestamp }),
      ...(event.transactionHash !== undefined && { transactionHash: event.transactionHash }),
      spent: false,
    };
    this.track(owned);
    return owned;
  }

  /**
   * Opens an output with the outgoing viewing key. One that opens was made by this account: a payment to another
   * address, or its own change, whose memo may carry the follow-up tag or part of a withdrawal's terms. Zero-value slots carry nothing to list.
   */
  private readOwnOutput(
    txn: TransactionScan,
    event: {
      ciphertext: Uint8Array;
      blockNumber: bigint;
      blockTimestamp?: bigint;
      transactionHash?: Hex;
    },
    context: { domain: bigint; rho: bigint; commitment: bigint },
    position: number,
    outputIndex: number,
  ): void {
    const { keys } = this.options;
    const out = decryptOutgoing(event.ciphertext, keys, context);
    if (out === undefined) return;
    txn.mine = true;
    if (isOwnAddress(keys, out.recipient)) {
      // The fee-lane change is always native and always ours, so it would count as proceeds of a swap into the native coin.
      if (
        txn.swap &&
        outputIndex !== FEE_OUTPUT_SLOT &&
        out.note.assetId === this.assetOfToken(txn.swap.tokenOut)
      ) {
        txn.kept += out.note.value;
      }
      txn.ownMemos.push(out.memo);
      const followUpOf = parseFollowUpMemo(out.memo);
      if (followUpOf !== undefined) txn.followUpOf ??= followUpOf;
      return;
    }
    if (out.note.value === 0n) return;
    txn.payments.push({
      position,
      commitment: context.commitment,
      recipient: encodeAddress(out.recipient),
      value: out.note.value,
      assetId: out.note.assetId,
      memo: out.memo,
      blockNumber: event.blockNumber,
      // Never a per-payment block lookup: which blocks a wallet asks about would tell the RPC which sends are its own.
      ...(event.blockTimestamp !== undefined && { time: event.blockTimestamp }),
      ...(event.transactionHash !== undefined && { transactionHash: event.transactionHash }),
    });
  }

  private assetOfToken(token: Address): bigint {
    const { chainFamily, chainId } = this.options.keys.chain;
    return getAddress(token) === zeroAddress
      ? nativeAssetId(chainFamily, chainId)
      : assetIdOf(chainFamily, chainId, hexToBytes(getAddress(token)));
  }

  private track(note: OwnedNote): void {
    this.owned.push(note);
    this.byNullifier.set(note.nullifier, note);
    this.nullifierWords.add(Number(note.nullifier & 0xffff_ffffn));
  }
}
