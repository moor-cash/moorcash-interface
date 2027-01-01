import type { Note } from '@moor/circuits';
import type { Address, Hex } from 'viem';

import type { TreePart } from './note-tree';
import type { NotedCrossing } from './crossings';
import type { NotedOrder } from './solana-orders';
import type { OpenWithdrawal } from './withdrawal-memo';

/** A note this account can spend, as found by the scanner. */
export interface OwnedNote {
  note: Note;
  /** Diversifier of the address it was sent to; the circuit needs it to recompute owner_d. */
  diversifier: Uint8Array;
  /** Leaf index in the pool's tree. */
  position: number;
  commitment: bigint;
  /** The nullifier a spend will publish; seeing it on chain marks the note spent. */
  nullifier: bigint;
  memo: Uint8Array;
  blockNumber: bigint;
  spent: boolean;
  /**
   * Set when someone else built the transaction that made this note: a payment to this account, not its own change,
   * deposit or swap output.
   */
  received?: boolean;
  /** Timestamp in seconds of the block that made the note, when the event source reads it. */
  time?: bigint;
  /** The same for the block that spent it; missing while the note is unspent. */
  spentTime?: bigint;
  /** The transaction that made the note. Missing from notes saved before it was kept. */
  transactionHash?: Hex;
  /** The way up to the root of its group, 32 bytes a step, where the tree has only that root (note-tree.ts). */
  siblings?: Uint8Array;
}

/**
 * A payment this account sent to someone else, recovered from the output's outgoing ciphertext with the ovk. Change,
 * merges and deposits go to the account's own addresses and are not listed.
 */
export interface SentPayment {
  /** Leaf index of the recipient's note. */
  position: number;
  commitment: bigint;
  /** The recipient's MOOR address, encoded. */
  recipient: string;
  value: bigint;
  assetId: bigint;
  memo: Uint8Array;
  blockNumber: bigint;
  /** Block timestamp in seconds, when the event source can read it. */
  time?: bigint;
  /** The transaction that made the payment; missing from payments saved before it was kept. */
  transactionHash?: Hex;
  /**
   * Set when the payment belongs to one of this account's Private Swaps: the swap's `position` (SwapRecord). The
   * recipients that fit in the swap's proof are paid in the swap itself; the rest by follow-up sends right after it
   * (ADR-0030 P4), which carry `followUp: true`.
   */
  swap?: number;
  followUp?: boolean;
}

/**
 * A Private Swap this account made, from the pool's SwapExecuted event (all public) and the account's own outputs.
 * Payments it made are SentPayments with `swap` set to this `position`.
 */
export interface SwapRecord {
  /** Leaf index of the swap's first proof output; identifies the swap. */
  position: number;
  /** Commitment of that first output, so a wallet can match the swap it prepared. */
  commitment: bigint;
  /** `address(0)` is the native coin. */
  tokenIn: Address;
  tokenOut: Address;
  /** What the router received, in tokenIn; the amount entered is amountIn + swapFee. */
  amountIn: bigint;
  swapFee: bigint;
  /** What the router paid, in tokenOut; at least minOut. */
  amountOut: bigint;
  /** The total of the proof's output-asset notes, public; amountOut - minOut became the surplus note. */
  minOut: bigint;
  /** What came back to this account's own notes in tokenOut: its in-proof note plus the surplus note. */
  kept: bigint;
  blockNumber: bigint;
  time?: bigint;
  /** The swap's transaction; missing from swaps saved before it was kept. */
  transactionHash?: Hex;
}

/**
 * A deposit or withdrawal this account made, from what the token's reserve logged beside the account's own outputs. The
 * reserve's side is public; that it was this account's is not.
 */
export interface PublicTransfer {
  kind: 'deposit' | 'withdrawal';
  /** Leaf index of the transaction's first output; identifies the transfer. */
  position: number;
  /** `address(0)` is the native coin. */
  token: Address;
  /** A deposit: what reached the private balance. A withdrawal: what left it, the MOOR fee included. */
  amount: bigint;
  /** The MOOR fee, in the same token. */
  fee: bigint;
  /** Who paid the deposit in, or where the withdrawal was sent. */
  account: Address;
  /** Set when the reserve paid a one-time address that passes the withdrawal on to `account` (ADR-0049). */
  via?: Address;
  /** Set when `account` is the one-time address of an order for a token on Solana (ADR-0058). */
  order?: NotedOrder;
  /** Set when `account` is the one-time account of a swap to another chain (ADR-0072). */
  crossing?: NotedCrossing;
  blockNumber: bigint;
  time?: bigint;
  transactionHash?: Hex;
}

/** A short list as far as it went. */
export interface ListStamp {
  version: number;
  groups: number;
  digest: Uint8Array;
}

/** A transaction that one node has told so far, and another one has yet to tell the same. */
export interface Unconfirmed {
  transaction: Hex;
  block: bigint;
  /** SHA-256 of all the first node told of it (witness.ts). */
  story: Hex;
  /** That node, whose own word confirms nothing. */
  teller?: string;
}

/** One transaction can have been told in two ways, and only the one that was used matters. */
export const keyOf = ({ transaction, story }: Pick<Unconfirmed, 'transaction' | 'story'>) =>
  transaction + story;

export interface ScanState {
  /** First block not yet scanned. */
  nextBlock: bigint;
  /**
   * Set while the tree is behind the rest, or has some of the next block's leaves already: everything is known of the
   * transactions that begin before this leaf.
   */
  known?: number;
  /**
   * Set while an account that was taken for a new one has yet to be looked for in the transactions that begin before
   * this leaf. What it has there is missing here, so it can have more than this says, never less.
   */
  unread?: number;
  /** The short list this was found with (pool-list.ts), when it was not all read from the chain. */
  list?: ListStamp;
  /** The pool's note tree in the parts it was saved in. */
  tree: readonly TreePart[];
  notes: readonly OwnedNote[];
  sent: readonly SentPayment[];
  swaps: readonly SwapRecord[];
  transfers: readonly PublicTransfer[];
  /** Withdrawals paid to a one-time address and not passed on since. */
  withdrawals: readonly OpenWithdrawal[];
  /** Once another node tells one of these otherwise, all of this has to go. Absent when there are none. */
  unconfirmed?: readonly Unconfirmed[];
}

/** A note of this account that a page saw spent. */
export interface SpentNote {
  nullifier: bigint;
  time?: bigint;
}

/** What one scanned page adds; a store applies it all or nothing. */
export interface ScanUpdate extends TreePart {
  nextBlock: bigint;
  known?: number;
  notes: readonly OwnedNote[];
  /** This account's notes that were spent in the page. */
  spent: readonly SpentNote[];
  sent: readonly SentPayment[];
  swaps: readonly SwapRecord[];
  transfers: readonly PublicTransfer[];
  withdrawals: readonly OpenWithdrawal[];
  /** One-time addresses of earlier withdrawals that were passed on in the page. */
  settled: readonly Address[];
  /** Transactions in the page that are saved without another node's word. They join those that wait for it. */
  unconfirmed?: readonly Unconfirmed[];
}

/** Nullifier -> ExtData.deadline of each note a built transaction holds until the scanner sees it spent. */
export type Holds = ReadonlyMap<bigint, bigint>;

/**
 * Where a scanner keeps its progress. Updates are append-only page by page, one atomic write each: MemoryStore for
 * tests and one-off sessions, IndexedDbStore (store-idb.ts) in the browser.
 */
export interface ShieldedStore {
  /** What it holds. The next save goes on top of that, and is refused when another tab has saved since. */
  load(): Promise<ScanState | undefined>;
  /** The same to look at only: the next save still goes on top of what `load` gave. */
  peek(): Promise<ScanState | undefined>;
  apply(update: ScanUpdate): Promise<void>;
  /** Puts a whole scan in place of what it has, holds excepted. */
  replace(state: ScanState): Promise<void>;
  /** Another node has told these the same (ScanState.unconfirmed). */
  confirm(told: readonly Unconfirmed[]): Promise<void>;
  /** Another node tells these otherwise. When it still waits for one of them all goes, holds excepted. */
  refuse(told: readonly Unconfirmed[]): Promise<void>;
  /** The notes held by transactions built before a reload (TransactionBuilder's `holds`). */
  loadHolds(): Promise<Holds>;
  saveHolds(holds: Holds): Promise<void>;
  loadMark?: MarkStore['loadMark'];
  saveMark?: MarkStore['saveMark'];
}

/** Up to where a saved scan has everything, for a source that reads a list of transactions. */
export interface HistoryMark {
  /** The last transaction looked at, one that only names the pool included. */
  newest?: string;
  slot: bigint;
  leaves: number;
  /** The pool's running hash there. */
  history: bigint;
}

/** Goes with the scan: when that is thrown away, so is the mark. */
export interface MarkStore {
  loadMark(): Promise<HistoryMark | undefined>;
  saveMark(mark: HistoryMark): Promise<void>;
}

const copyOf = (state: ScanState) => ({
  nextBlock: state.nextBlock,
  ...(state.known !== undefined && { known: state.known }),
  ...(state.unread !== undefined && { unread: state.unread }),
  ...(state.list && { list: state.list }),
  tree: [...state.tree],
  notes: state.notes.map((n) => ({ ...n })),
  sent: state.sent.map((p) => ({ ...p })),
  swaps: state.swaps.map((s) => ({ ...s })),
  transfers: state.transfers.map((t) => ({ ...t })),
  withdrawals: [...state.withdrawals],
  ...(state.unconfirmed?.length && { unconfirmed: [...state.unconfirmed] }),
});

/** What is left of them, if anything. */
export function without(
  unconfirmed: readonly Unconfirmed[] = [],
  told: readonly Unconfirmed[],
): Unconfirmed[] | undefined {
  const keys = new Set(told.map(keyOf));
  const left = unconfirmed.filter((one) => !keys.has(keyOf(one)));
  return left.length > 0 ? left : undefined;
}

export class MemoryStore implements ShieldedStore {
  private state: ReturnType<typeof copyOf> | undefined;
  private holds = new Map<bigint, bigint>();
  private mark: HistoryMark | undefined;

  loadMark(): Promise<HistoryMark | undefined> {
    return Promise.resolve(this.mark);
  }

  saveMark(mark: HistoryMark): Promise<void> {
    this.mark = mark;
    return Promise.resolve();
  }

  load(): Promise<ScanState | undefined> {
    return this.peek();
  }

  peek(): Promise<ScanState | undefined> {
    return Promise.resolve(this.state && copyOf(this.state));
  }

  replace(state: ScanState): Promise<void> {
    this.state = copyOf(state);
    return Promise.resolve();
  }

  confirm(told: readonly Unconfirmed[]): Promise<void> {
    if (this.state) {
      const { unconfirmed, ...rest } = this.state;
      this.state = copyOf({ ...rest, unconfirmed: without(unconfirmed, told) ?? [] });
    }
    return Promise.resolve();
  }

  refuse(told: readonly Unconfirmed[]): Promise<void> {
    const { unconfirmed = [] } = this.state ?? {};
    if ((without(unconfirmed, told)?.length ?? 0) < unconfirmed.length) this.state = undefined;
    return Promise.resolve();
  }

  apply(update: ScanUpdate): Promise<void> {
    const state = (this.state ??= copyOf({
      nextBlock: 0n,
      tree: [],
      notes: [],
      sent: [],
      swaps: [],
      transfers: [],
      withdrawals: [],
    }));
    state.nextBlock = update.nextBlock;
    if (update.unconfirmed)
      state.unconfirmed = [...(state.unconfirmed ?? []), ...update.unconfirmed];
    if (update.known === undefined) delete state.known;
    else state.known = update.known;
    const { leaves, nodes, groups } = update;
    if (groups || leaves.length > 0) state.tree.push({ leaves, nodes, ...(groups && { groups }) });
    for (const note of update.notes) state.notes.push({ ...note });
    for (const payment of update.sent) state.sent.push({ ...payment });
    for (const swap of update.swaps) state.swaps.push({ ...swap });
    for (const transfer of update.transfers) state.transfers.push({ ...transfer });
    state.withdrawals = [
      ...state.withdrawals.filter((w) => !update.settled.includes(w.account)),
      ...update.withdrawals,
    ];
    const spent = new Map(update.spent.map((s) => [s.nullifier, s]));
    for (const note of state.notes) {
      const by = spent.get(note.nullifier);
      if (by === undefined) continue;
      note.spent = true;
      if (by.time !== undefined) note.spentTime = by.time;
    }
    return Promise.resolve();
  }

  loadHolds(): Promise<Holds> {
    return Promise.resolve(new Map(this.holds));
  }

  saveHolds(holds: Holds): Promise<void> {
    this.holds = new Map(holds);
    return Promise.resolve();
  }
}
