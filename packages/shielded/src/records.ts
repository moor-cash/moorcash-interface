import { FEE_OUTPUT_SLOT, nullifier as noteNullifier, outputRho } from '@moor/circuits';
import { bytesToHex } from 'viem';
import type { Address, Hex } from 'viem';

import { encodeAddress } from './address';
import { tokenAssetId } from './dialect';
import { decryptNote, decryptOutgoing } from './encryption';
import { FIELD_BYTES, fieldAt } from './field-bytes';
import { parseFollowUpMemo } from './follow-up-memo';
import { isOwnAddress } from './keys';
import type { ViewingKeys } from './keys';
import type { FoundPage, OthersTransactions } from './note-finder';
import { PAYOUT_BYTES } from './pool-list';
import type { PoolEvent } from './scanner';
import { parseCrossingMemos } from './crossings';
import { parseSolanaOrderMemos } from './solana-orders';
import type {
  OwnedNote,
  PublicTransfer,
  ScanState,
  ScanUpdate,
  SentPayment,
  SpentNote,
  SwapRecord,
} from './store';
import { parseWithdrawalMemos } from './withdrawal-memo';
import type { OpenWithdrawal } from './withdrawal-memo';

/**
 * Pool.transact and Pool.swap both log, in this order: NullifierSpent x3 (main inputs, fee input), then (swap only)
 * SwapExecuted, then NoteCommitted x5 (main outputs 0 to 3, the fee output), then (swap with a surplus only)
 * SurplusNoteCommitted, the sixth leaf of the transaction.
 */
export const OUTPUTS_PER_TRANSACTION = 5;
/** Output index of a swap's surplus note: its rho is outputRho(nullifiers, 5) (proposal 5.2). */
export const SURPLUS_OUTPUT_INDEX = 5;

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

export class ScanIntegrityError extends Error {
  override name = 'ScanIntegrityError';
}

/** Transactions that begin at one of these leaves. */
export interface LeafRange {
  from: number;
  until: number;
}

/** What an account did or was paid in some blocks, in which transactions, and how many leaves the blocks have. */
export type Reading = Omit<ScanUpdate, 'nextBlock' | 'known' | 'leaves' | 'nodes' | 'groups'> & {
  leafCount: number;
  /** The first leaf of each transaction with something of the account's in it. */
  own: readonly number[];
};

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
  const order = main.move === 'paid' ? parseSolanaOrderMemos(txn.ownMemos) : undefined;
  const crossing = main.move === 'paid' ? parseCrossingMemos(txn.ownMemos) : undefined;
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
    ...(order && { order }),
    ...(crossing && { crossing }),
    blockNumber: txn.blockNumber,
    ...(txn.blockTimestamp !== undefined && { time: txn.blockTimestamp }),
    ...(txn.transactionHash !== undefined && { transactionHash: txn.transactionHash }),
  };
}

/** All that one account has and did in a pool, as its log tells it. */
export class AccountRecords {
  owned: OwnedNote[] = [];
  readonly byNullifier = new Map<bigint, OwnedNote>();
  /** The low 32 bits of those nullifiers: enough to pass over nearly all of other people's. */
  private readonly nullifierWords = new Set<number>();
  sent: SentPayment[] = [];
  swaps: SwapRecord[] = [];
  transfers: PublicTransfer[] = [];
  /** Withdrawals not passed on yet, by one-time address. */
  readonly open = new Map<Address, OpenWithdrawal>();
  /** One-time addresses seen passed on. */
  readonly paid = new Set<Address>();

  constructor(
    private readonly keys: ViewingKeys,
    private readonly domain: bigint,
  ) {}

  /** Takes over what was saved, in place of all it had. */
  load(state?: ScanState): void {
    this.owned = [];
    this.byNullifier.clear();
    this.nullifierWords.clear();
    for (const note of state?.notes ?? []) this.track({ ...note });
    this.sent = (state?.sent ?? []).map((payment) => ({ ...payment }));
    this.swaps = (state?.swaps ?? []).map((swap) => ({ ...swap }));
    this.transfers = (state?.transfers ?? []).map((transfer) => ({ ...transfer }));
    this.open.clear();
    for (const w of state?.withdrawals ?? []) this.open.set(w.account, w);
  }

  /** Closes the withdrawals that the short list says were passed on: the first bytes of each one's address. */
  passOn(payouts: Uint8Array): void {
    if (this.open.size === 0) return;
    for (let at = 0; at < payouts.length; at += PAYOUT_BYTES) {
      const start = bytesToHex(payouts.subarray(at, at + PAYOUT_BYTES));
      for (const account of this.open.keys()) {
        if (!account.toLowerCase().startsWith(start)) continue;
        this.open.delete(account);
        this.paid.add(account);
      }
    }
  }

  /** Lists what was read, once it is known to be right. Its notes are there already. */
  add({ sent, swaps, transfers }: Pick<Reading, 'sent' | 'swaps' | 'transfers'>): void {
    this.sent.push(...sent);
    this.swaps.push(...swaps);
    this.transfers.push(...transfers);
  }

  /**
   * Reads whole blocks, whose first output is leaf `firstLeaf`. Of the transactions that begin outside `window` only the
   * spends count: what they made is known already, or is read later.
   */
  read(
    { log, received }: Pick<FoundPage, 'log' | 'received'>,
    firstLeaf: number,
    window: LeafRange = { from: 0, until: Infinity },
  ): Reading {
    const isInside = (leaf: number) => leaf >= window.from && leaf < window.until;
    const toUs = new Set(received.map((i) => log[i]));
    let leafCount = 0;
    const notes: OwnedNote[] = [];
    const spent: SpentNote[] = [];
    const sent: SentPayment[] = [];
    const swaps: SwapRecord[] = [];
    const transfers: PublicTransfer[] = [];
    const opened = new Map<Address, OpenWithdrawal>();
    const settled: Address[] = [];
    const own: number[] = [];
    let pending: bigint[] = [];
    let pendingSwap: SwapEvent | undefined;
    let current: TransactionScan | undefined;

    const finish = () => {
      if (current === undefined) return;
      const txn = current;
      current = undefined;
      if (txn.mine || txn.owned.length > 0) own.push(txn.firstPosition);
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
        if (!isInside(firstLeaf + leafCount)) continue;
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
        if (!isInside(current.firstPosition)) {
          finish();
          continue;
        }
        const rho = outputRho(current.nullifiers, SURPLUS_OUTPUT_INDEX);
        const opened = toUs.has(event)
          ? decryptNote(event.ciphertext, this.keys, {
              domain: this.domain,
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
      if (!isInside(current.firstPosition)) continue;
      const { nullifiers } = current;
      let rho: bigint | undefined;
      const context = {
        domain: this.domain,
        commitment: event.commitment,
        // Hashed only for an output that opens: nearly all are other people's.
        get rho() {
          return (rho ??= outputRho(nullifiers, outputIndex));
        },
      };
      const isSent = this.readOwnOutput(current, event, context, position, outputIndex);
      const mine = toUs.has(event) ? decryptNote(event.ciphertext, this.keys, context) : undefined;
      // Where the last output holds marks its sender has no part to open (marks.ts), but it is always the recipient too.
      if (outputIndex === FEE_OUTPUT_SLOT && !isSent && current.mine && mine) {
        current.ownMemos.push(mine.memo);
      }
      if (current.nextOutput === OUTPUTS_PER_TRANSACTION) {
        const withdrawal = parseWithdrawalMemos(current.ownMemos);
        if (withdrawal !== undefined) {
          this.open.set(withdrawal.account, withdrawal);
          opened.set(withdrawal.account, withdrawal);
        }
      }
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
    return {
      leafCount,
      own,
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
      nullifier: noteNullifier(this.domain, this.keys.nk, rho, BigInt(position)),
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
   * False for one that does not open.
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
  ): boolean {
    const { keys } = this;
    const out = decryptOutgoing(event.ciphertext, keys, context);
    if (out === undefined) return false;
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
      return true;
    }
    if (out.note.value === 0n) return true;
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
    return true;
  }

  private assetOfToken(token: Address): bigint {
    return tokenAssetId(this.keys.chain, token);
  }

  private track(note: OwnedNote): void {
    if (this.byNullifier.has(note.nullifier)) throw new ScanIntegrityError('a note was read twice');
    this.owned.push(note);
    this.byNullifier.set(note.nullifier, note);
    this.nullifierWords.add(Number(note.nullifier & 0xffff_ffffn));
  }
}
