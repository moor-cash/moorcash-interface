import { sha256 as hashOf } from '@noble/hashes/sha2';
import { hexToBytes, numberToBytes } from 'viem';

import { bytesEqual, concatBytes } from './bytes';
import {
  CIPHERTEXT_BYTES,
  EPK_BYTES,
  VALUE_TOP_AT,
  VERSION_AT,
  expectedBytes,
  noteKeyOf,
} from './encryption';
import type { ViewingKeys } from './keys';
import {
  CHECK_BYTES,
  MAIN_OUTPUTS,
  SALT_BYTES,
  ownMark,
  ownMarkKey,
  readMarks,
  saltOf,
  seesCheck,
} from './marks';
import { GROUP_LEAVES } from './note-tree';

export { GROUP_LEAVES };
import { RECEIVED, SENT, isOutput } from './pool-page';
import type { PoolEvent } from './scanner';

/**
 * The short list of a pool (ADR-0071): a few bytes for each transaction, enough for an account to tell which are its
 * own. It is cut into groups of 1,024 leaves. A group is
 *
 *   first block 8 || last block 8 || leading leaves 1 || rows 2 || contents 32 || the rows
 *
 * with numbers little-endian. The leading leaves belong to a transaction of the group before. The blocks are those of the
 * first row, or of that transaction where there is one, and of the last row. A row is a byte for its kind, plus 0x80
 * when the transaction has a sixth output, and then
 *
 *   own        salt 8 || own mark 4
 *   payment    salt 8 || own mark 4 || ephemeral key and check of output 0, 32 || 3
 *   wide       salt 8 || own mark 4 || ephemeral keys and checks of outputs 0 to 3
 *   unmarked   of each of the outputs 0 to 4 the ephemeral key and the bytes of the ciphertext at 32 and 59, which hide a
 *              note's version and the highest byte of its value
 *   passedOn   the first 8 bytes of a one-time address that was paid out
 *
 * Rows are in the order of the log, a transaction at its first output, and lie in the group that is not yet full there. A
 * group takes 4,096 payouts, more than its transactions can need, and leaves out any after those.
 *
 * The contents answer for everything the group's transactions put into the pool, so that a device can take them from any
 * node: 32 zero bytes to begin with, and after each transaction the SHA-256 of
 *
 *   the contents before || its three nullifiers || for each output: commitment || length of the ciphertext || ciphertext
 *
 * where a sixth output has its value and its asset after the commitment, and each number is 32 bytes as in the log.
 *
 * Two builders that see the
 * same chain write the same bytes. The relayer has a builder of its own, written from this text.
 */
export const LIST_VERSION = 1;
/** Where a group's header has the number of its rows. */
export const ROW_COUNT_AT = 17;
const CONTENTS_AT = 19;
const CONTENTS_BYTES = 32;
export const GROUP_HEADER_BYTES = CONTENTS_AT + CONTENTS_BYTES;
const SIXTH_OUTPUT = 0x80;
export const LISTED_MARK_BYTES = 4;
const OUTPUTS = MAIN_OUTPUTS + 1;
export const PAYOUT_BYTES = 8;
const MOST_PAYOUTS = 4_096;

export const ROW_KINDS = ['own', 'payment', 'wide', 'unmarked', 'passedOn'] as const;
export type RowKind = (typeof ROW_KINDS)[number];
const MARK_AND_SALT = SALT_BYTES + LISTED_MARK_BYTES;
const ROW_BYTES: Record<RowKind, number> = {
  own: MARK_AND_SALT,
  payment: MARK_AND_SALT + EPK_BYTES + CHECK_BYTES,
  wide: MARK_AND_SALT + MAIN_OUTPUTS * (EPK_BYTES + CHECK_BYTES),
  unmarked: OUTPUTS * (EPK_BYTES + 2),
  passedOn: PAYOUT_BYTES,
};

type OutputEvent = Extract<PoolEvent, { ciphertext: Uint8Array }>;

/** One of another length opens for nobody. */
const wellFormed = ({ ciphertext }: Pick<OutputEvent, 'ciphertext'>) =>
  ciphertext.length === CIPHERTEXT_BYTES ? ciphertext : new Uint8Array(CIPHERTEXT_BYTES);

/** The row of a transaction with this first nullifier and these outputs. */
export function rowOf(
  nullifier: bigint,
  outputs: readonly Pick<OutputEvent, 'ciphertext'>[],
): Uint8Array {
  const ciphertexts = outputs.slice(0, OUTPUTS).map(wellFormed);
  const marks = readMarks(nullifier, ciphertexts);
  const kind: RowKind = marks?.kind ?? 'unmarked';
  const sixth = outputs.length > OUTPUTS ? SIXTH_OUTPUT : 0;
  const type = Uint8Array.of(ROW_KINDS.indexOf(kind) | sixth);
  if (marks === undefined) {
    const told = ciphertexts.map((c) => [
      c.subarray(0, EPK_BYTES),
      Uint8Array.of(c[VERSION_AT]!, c[VALUE_TOP_AT]!),
    ]);
    return concatBytes(type, ...told.flat());
  }
  const checked = { own: 0, payment: 1, wide: MAIN_OUTPUTS }[marks.kind];
  return concatBytes(
    ...[type, saltOf(nullifier), marks.own.subarray(0, LISTED_MARK_BYTES)],
    ...marks.checks
      .slice(0, checked)
      .flatMap((check, slot) => [ciphertexts[slot]!.subarray(0, EPK_BYTES), check]),
  );
}

export interface ListedRow {
  kind: RowKind;
  /** Counted from the group's first leaf; a payout has that of the next transaction. */
  firstLeaf: number;
  outputs: number;
  /** All of it, its first byte included. */
  bytes: Uint8Array;
}

export interface ListedGroup {
  firstBlock: bigint;
  lastBlock: bigint;
  offset: number;
  rows: ListedRow[];
  /** The leaf after the last row's, which in a full group is one of the next. */
  end: number;
}

export function readOpenGroup(blob: Uint8Array): ListedGroup {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const offset = blob[16]!;
  const rows: ListedRow[] = [];
  let [at, end] = [GROUP_HEADER_BYTES, offset];
  for (let left = view.getUint16(ROW_COUNT_AT, true); left > 0; left--) {
    const type = blob[at];
    const kind = ROW_KINDS[type! & ~SIXTH_OUTPUT];
    if (kind === undefined) throw new RangeError('a row of the list has an unknown kind');
    const outputs = kind === 'passedOn' ? 0 : type! & SIXTH_OUTPUT ? OUTPUTS + 1 : OUTPUTS;
    const bytes = blob.subarray(at, (at += 1 + ROW_BYTES[kind]));
    rows.push({ kind, firstLeaf: end, outputs, bytes });
    end += outputs;
  }
  if (at !== blob.length) throw new RangeError('a group of the list has a wrong length');
  const [firstBlock, lastBlock] = [view.getBigUint64(0, true), view.getBigUint64(8, true)];
  return { firstBlock, lastBlock, offset, rows, end };
}

/**
 * The ways a row is this account's: it holds the account's own mark, one of its outputs is for the account, or both. The
 * compiled kernel does the same.
 */
export function waysOf(row: ListedRow, { ivk, ovk }: Pick<ViewingKeys, 'ivk' | 'ovk'>): number {
  const { kind, bytes } = row;
  if (kind === 'passedOn') return 0;
  const outputs = bytes.subarray(kind === 'unmarked' ? 1 : 1 + MARK_AND_SALT);
  const each = EPK_BYTES + (kind === 'unmarked' ? 2 : CHECK_BYTES);
  const at = (slot: number) => outputs.subarray(slot * each, (slot + 1) * each);
  const slots = Array.from({ length: outputs.length / each }, (_, slot) => slot);
  if (kind === 'unmarked') {
    const isOurs = slots.some((slot) => {
      const key = noteKeyOf(at(slot).subarray(0, EPK_BYTES), ivk);
      if (key === undefined) return false;
      return bytesEqual(Uint8Array.from(expectedBytes(key)), at(slot).subarray(EPK_BYTES));
    });
    return isOurs ? RECEIVED : 0;
  }
  const salt = bytes.subarray(1, 1 + SALT_BYTES);
  const mark = ownMark(ownMarkKey(ovk), salt).subarray(0, LISTED_MARK_BYTES);
  const received = slots.some((slot) => {
    const [epk, check] = [at(slot).subarray(0, EPK_BYTES), at(slot).subarray(EPK_BYTES)];
    return seesCheck(ivk, { epk, salt, slot, check });
  });
  const sent = bytesEqual(mark, bytes.subarray(1 + SALT_BYTES, 1 + MARK_AND_SALT));
  return (sent ? SENT : 0) | (received ? RECEIVED : 0);
}

/** A full group as one account sees it. */
export interface SearchedGroup extends Pick<
  ListedGroup,
  'firstBlock' | 'lastBlock' | 'offset' | 'end'
> {
  /** The ways each row is the account's. */
  ways: Uint8Array;
  /** The one-time addresses in it that were paid out, 8 bytes each. */
  payouts: Uint8Array;
}

/** Looks through full groups in a row, of which the first `known` leaves need no looking at. */
export type ListSearch = (groups: readonly Uint8Array[], known: number) => Promise<SearchedGroup[]>;

export function searchGroup(blob: Uint8Array, ways: Uint8Array, known: number): SearchedGroup {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const offset = blob[16]!;
  const payouts: Uint8Array[] = [];
  let [at, end, last] = [GROUP_HEADER_BYTES, offset, -1];
  // There can be ten million of these, so no object is made of each.
  for (let row = 0; row < ways.length; row++) {
    const type = blob[at]!;
    const kind = ROW_KINDS[type & ~SIXTH_OUTPUT]!;
    const next = at + 1 + ROW_BYTES[kind];
    if (end < known) ways[row] = 0;
    if (kind === 'passedOn') {
      last = -1;
      if (end >= known) payouts.push(blob.subarray(at + 1, next));
    } else {
      last = end;
      end += type & SIXTH_OUTPUT ? OUTPUTS + 1 : OUTPUTS;
    }
    at = next;
  }
  if (end < GROUP_LEAVES || last < 0 || last >= GROUP_LEAVES)
    throw new RangeError('a group of the list does not fill its leaves');
  return {
    firstBlock: view.getBigUint64(0, true),
    lastBlock: view.getBigUint64(8, true),
    ...{ offset, end, ways, payouts: concatBytes(...payouts) },
  };
}

/** Throws when the rows do not fill the group exactly. */
export function readGroup(blob: Uint8Array): ListedGroup {
  const group = readOpenGroup(blob);
  const last = group.rows.at(-1);
  if (group.end < GROUP_LEAVES || last === undefined || last.firstLeaf >= GROUP_LEAVES) {
    throw new RangeError('a group of the list does not fill its leaves');
  }
  return group;
}

const word = (n: bigint | number) => numberToBytes(n, { size: 32 });

function contentsWith(
  before: Uint8Array,
  nullifiers: readonly bigint[],
  outputs: readonly OutputEvent[],
): Uint8Array {
  const parts = outputs.flatMap((output) => [
    word(output.commitment),
    ...(output.type === 'surplus' ? [word(output.value), word(output.assetId)] : []),
    ...[word(output.ciphertext.length), output.ciphertext],
  ]);
  return hashOf(concatBytes(before, ...nullifiers.map(word), ...parts));
}

/** Writes the list from the pool's log. It can stop after any block, and another go on from `index` and `open`. */
export class GroupBuilder {
  #rows: Uint8Array[];
  #payouts: number;
  #offset: number;
  #end: number;
  #firstBlock: bigint;
  #lastBlock: bigint;
  #contents: Uint8Array;

  constructor(
    /** Of the group that is being filled. */
    public index = 0,
    open?: Uint8Array,
  ) {
    const from = open && readOpenGroup(open);
    this.#rows = from ? from.rows.map(({ bytes }) => bytes) : [];
    this.#payouts = from?.rows.filter(({ kind }) => kind === 'passedOn').length ?? 0;
    this.#offset = from?.offset ?? 0;
    this.#end = from?.end ?? 0;
    this.#firstBlock = from?.firstBlock ?? 0n;
    this.#lastBlock = from?.lastBlock ?? 0n;
    this.#contents = open?.slice(CONTENTS_AT, GROUP_HEADER_BYTES) ?? new Uint8Array(CONTENTS_BYTES);
  }

  /** One that takes in the log from this leaf on. The group it lies in comes out without the rows before. */
  static from(leaf: number): GroupBuilder {
    const builder = new GroupBuilder(Math.floor(leaf / GROUP_LEAVES));
    builder.#end = leaf % GROUP_LEAVES;
    return builder;
  }

  /** Leaves of the pool up to here. */
  get leaves(): number {
    return this.index * GROUP_LEAVES + this.#end;
  }

  /** The group being filled, with what it has. */
  get open(): Uint8Array {
    const header = new Uint8Array(GROUP_HEADER_BYTES);
    const view = new DataView(header.buffer);
    view.setBigUint64(0, this.#firstBlock, true);
    view.setBigUint64(8, this.#lastBlock, true);
    view.setUint8(16, this.#offset);
    view.setUint16(ROW_COUNT_AT, this.#rows.length, true);
    header.set(this.#contents, CONTENTS_AT);
    return concatBytes(header, ...this.#rows);
  }

  /** Takes in whole blocks that follow the last ones, and returns the groups they fill. */
  add(events: readonly PoolEvent[]): Uint8Array[] {
    const done: Uint8Array[] = [];
    let nullifiers: bigint[] = [];
    let outputs: OutputEvent[] = [];
    const flush = () => {
      if (outputs.length === 0) return;
      if (nullifiers.length !== 3 || outputs.length < OUTPUTS)
        throw new RangeError('the log has a transaction the list has no row for');
      done.push(...this.#transaction(nullifiers, outputs));
      [nullifiers, outputs] = [[], []];
    };
    for (const event of events) {
      if (isOutput(event)) {
        outputs.push(event);
        continue;
      }
      flush();
      if (event.type === 'nullifier') nullifiers.push(event.nullifier);
      if (event.type === 'settled' && this.#payouts < MOST_PAYOUTS) {
        const type = Uint8Array.of(ROW_KINDS.indexOf('passedOn'));
        const account = hexToBytes(event.account).subarray(0, PAYOUT_BYTES);
        this.#push(concatBytes(type, account), event.blockNumber);
        this.#payouts++;
      }
    }
    flush();
    if (nullifiers.length > 0) throw new RangeError('the log ends inside a transaction');
    return done;
  }

  #push(row: Uint8Array, block: bigint) {
    if (this.#rows.length === 0 && this.#offset === 0) this.#firstBlock = block;
    this.#lastBlock = block;
    this.#rows.push(row);
  }

  #transaction(nullifiers: readonly bigint[], outputs: readonly OutputEvent[]): Uint8Array[] {
    const [{ blockNumber, leafIndex }] = outputs as [OutputEvent];
    if (leafIndex !== this.leaves)
      throw new RangeError(`leaf ${this.leaves} is missing from the log`);
    this.#push(rowOf(nullifiers[0]!, outputs), blockNumber);
    this.#contents = contentsWith(this.#contents, nullifiers, outputs);
    this.#end += outputs.length;
    if (this.#end < GROUP_LEAVES) return [];
    const full = this.open;
    this.index += 1;
    this.#rows = [];
    this.#payouts = 0;
    this.#contents = new Uint8Array(CONTENTS_BYTES);
    this.#offset = this.#end -= GROUP_LEAVES;
    [this.#firstBlock, this.#lastBlock] = this.#offset > 0 ? [blockNumber, blockNumber] : [0n, 0n];
    return [full];
  }
}

/** So many groups are hashed together. */
export const PIECE_GROUPS = 16;

const sha256 = async (bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));

/** The hash of each sixteen groups, from the first of a piece on; the last piece may have fewer. */
export function piecesOf(groups: readonly Uint8Array[]): Promise<Uint8Array[]> {
  const count = Math.ceil(groups.length / PIECE_GROUPS);
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      sha256(concatBytes(...groups.slice(i * PIECE_GROUPS, (i + 1) * PIECE_GROUPS))),
    ),
  );
}

/** What two builders have to agree on. */
export const listDigest = (pieces: readonly Uint8Array[]): Promise<Uint8Array> =>
  sha256(concatBytes(...pieces));
