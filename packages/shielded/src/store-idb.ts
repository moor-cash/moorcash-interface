import { bigIntToBytesLE } from '@moor/circuits';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { blake2b } from '@noble/hashes/blake2';
import { randomBytes } from '@noble/hashes/utils';
import type { Address, Hex } from 'viem';

import { concatBytes, fromHex, toHex } from './bytes';
import {
  big,
  decodeNote,
  decodeSent,
  decodeStamp,
  decodeSwap,
  decodeTransfer,
  decodeWithdrawal,
  json,
  parse,
} from './record-codec';
import type { Fields } from './record-codec';
import { FIELD_BYTES } from './field-bytes';
import type { ViewingKeys } from './keys';
import { GROUP_LEAVES } from './note-tree';
import type { TreePart } from './note-tree';
import type {
  HistoryMark,
  Holds,
  ListStamp,
  OwnedNote,
  ScanState,
  ScanUpdate,
  SentPayment,
  ShieldedStore,
  Unconfirmed,
} from './store';
import { without } from './store';

/**
 * Schema of the IndexedDB database; each step in MIGRATIONS takes a database from one version to the next, so a
 * database written by an older app is upgraded in place on open. A database from a newer app is refused.
 *
 * Version 2 (ADR-0030) clears everything version 1 saved and starts a clean scan: version 1 held notes under the
 * Sponge6 commitment with three outputs per transaction, which no pool of the nested-commitment design can hold, so
 * nothing in it could be spent there. Holds are cleared with it.
 *
 * Version 3 (ADR-0034) clears everything again: notes now carry a deposit label inside P, so no note saved before it
 * opens under the labelled commitment, and the pool it came from runs the old circuit.
 *
 * Version 4 (ADR-0049) adds the withdrawals waiting at a one-time address. No pool had paid one before it, so nothing
 * saved earlier is missing any and the scan goes on where it was.
 *
 * Version 5 keeps when each note was made and spent. Notes saved before it have neither time, so the pool is read
 * again from its deployment. Holds stay: they name notes the new scan finds again.
 *
 * Version 6 adds this account's deposits and withdrawals, which are read from the pool's reserves, so it reads the pool
 * again in the same way.
 *
 * Version 7 holds only blocks whose every payment a second node has told the same. What earlier versions saved had the
 * word of one, so it reads the pool again in the same way.
 *
 * Version 8 keeps nodes of the note tree beside its leaves, so that opening it hashes nothing. They are made while the
 * pool is read, so it is read again.
 */
export const STORE_SCHEMA_VERSION = 8;

/** Format byte of every sealed record; a record with another one is refused rather than misread. */
const RECORD_VERSION = 1;
const NONCE_BYTES = 24;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const STORE_KEY_PERSONALIZATION = encoder.encode('MOOR_v1_StoreKey');
const DB_NAME_PERSONALIZATION = encoder.encode('MOOR_v1_StoreDB_');
const ID_PERSONALIZATION = encoder.encode('MOOR_v1_StoreId_');

const META = 'meta';
const LEAVES = 'leaves';
const NOTES = 'notes';
const SPENT = 'spent';
const SENT = 'sent';
const SWAPS = 'swaps';
const WITHDRAWALS = 'withdrawals';
const V3_STORES = [META, LEAVES, NOTES, SPENT, SENT, SWAPS];
const V4_STORES = [...V3_STORES, WITHDRAWALS];
const TRANSFERS = 'transfers';
const NODES = 'nodes';
const ALL_STORES = [...V4_STORES, TRANSFERS, NODES];

/** Forgets the scan and everything it found, but not the holds. */
function rescan(db: IDBDatabase, upgrade: IDBTransaction) {
  upgrade.objectStore(META).delete('scan');
  upgrade.objectStore(META).delete('unconfirmed');
  for (const name of V4_STORES) {
    if (name === META) continue;
    db.deleteObjectStore(name);
    db.createObjectStore(name);
  }
}

function rescanAll(db: IDBDatabase, upgrade: IDBTransaction) {
  rescan(db, upgrade);
  db.deleteObjectStore(TRANSFERS);
  db.createObjectStore(TRANSFERS);
}

const MIGRATIONS: ((db: IDBDatabase, upgrade: IDBTransaction) => void)[] = [
  (db) => {
    db.createObjectStore(META);
    db.createObjectStore(LEAVES);
    db.createObjectStore(NOTES);
    db.createObjectStore(SPENT);
    db.createObjectStore(SENT);
  },
  (db) => {
    for (const name of [META, LEAVES, NOTES, SPENT, SENT]) {
      db.deleteObjectStore(name);
      db.createObjectStore(name);
    }
    db.createObjectStore(SWAPS);
  },
  (db) => {
    for (const name of V3_STORES) {
      db.deleteObjectStore(name);
      db.createObjectStore(name);
    }
  },
  (db) => {
    db.createObjectStore(WITHDRAWALS);
  },
  rescan,
  (db, upgrade) => {
    rescan(db, upgrade);
    db.createObjectStore(TRANSFERS);
  },
  rescanAll,
  (db, upgrade) => {
    rescanAll(db, upgrade);
    db.createObjectStore(NODES);
  },
];

export class StoreError extends Error {
  override name = 'StoreError';
}

/** A newer version of the app wrote the store, in another tab: it is not to be deleted for not opening here. */
export class StoreTooNewError extends StoreError {
  override name = 'StoreTooNewError';
}

/** Another tab on the same account saved pages after this instance read the store; loading it again picks them up. */
export class StoreConflictError extends StoreError {
  override name = 'StoreConflictError';
}

export interface IndexedDbStoreOptions {
  /** The account's viewing keys; the store's name and its encryption key both come from them. */
  keys: Pick<ViewingKeys, 'chain' | 'ivk' | 'ovk'>;
  pool: Address;
  /** Defaults to the global `indexedDB`; tests pass their own. */
  indexedDB?: IDBFactory;
  /** Another tab, or the browser, took the store away. This instance can do nothing more; opening it again can. */
  onLost?: () => void;
}

interface Scan {
  nextBlock: bigint;
  leafCount: number;
  known?: number;
  unread?: number;
  list?: ListStamp;
  /** Random, and new each time this is begun anew. Absent in what earlier versions saved. */
  mark?: string;
}

/** Whole groups the store has only the roots of, in the place of their leaves. */
interface StoredGroups {
  groups: Uint8Array;
}
const isGroups = (value: unknown): value is StoredGroups =>
  typeof value === 'object' &&
  value !== null &&
  'groups' in value &&
  value.groups instanceof Uint8Array;

const leavesIn = ({ leaves, groups }: TreePart) =>
  groups ? (groups.length / FIELD_BYTES) * GROUP_LEAVES : leaves.length / FIELD_BYTES;

/**
 * The scanner's progress in IndexedDB, one database per account and pool, so a reload resumes from the last scanned
 * block instead of reading the pool again from its deployment.
 *
 * What is kept: the pool's note tree (public, the same for everyone, stored as it is), and sealed records for the
 * scan position, this account's notes and when each was spent, its payments and transfers, and the holds of transactions in
 * flight. Spending keys are never stored: the app derives every key again from the wallet signature
 * each session, and this store needs only the viewing keys.
 *
 * Sealing: XChaCha20-Poly1305 with a random 24-byte nonce under k = BLAKE2b-256(personal "MOOR_v1_StoreKey",
 * ovk || ivk (32 B LE) || "chainFamily:chainId:pool"). Each record binds its object store and id as associated data,
 * so records cannot be swapped between slots unnoticed. Record ids are keyed BLAKE2b hashes (of the nullifier for
 * notes, of the leaf position for sent payments), and the database name is BLAKE2b-128 keyed with k, so neither the
 * names nor the keys say which notes or which account they belong to. Anyone holding the viewing keys can read the
 * store, which matches what those keys already reveal on chain.
 */
export class IndexedDbStore implements ShieldedStore {
  private scan: Scan | undefined;
  private lost = false;

  private constructor(
    private readonly db: IDBDatabase,
    private readonly key: Uint8Array,
    /** The database name, derived from the account's keys and the pool. */
    readonly name: string,
    onLost?: () => void,
  ) {
    const lose = () => {
      this.lost = true;
      onLost?.();
    };
    // Another tab upgrading or deleting the database: let it, this instance stops working.
    db.onversionchange = () => {
      db.close();
      lose();
    };
    db.onclose = lose;
  }

  private begin(stores: string | string[], mode: IDBTransactionMode): IDBTransaction {
    if (this.lost) throw new StoreConflictError('another tab took the store away; open it again');
    return this.db.transaction(stores, mode);
  }

  static async open(options: IndexedDbStoreOptions): Promise<IndexedDbStore> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StoreError('IndexedDB is not available here');
    const key = storeKey(options);
    const name = databaseName(key);
    const db = await openDatabase(factory, name);
    const store = new IndexedDbStore(db, key, name, options.onLost);
    store.scan = await store.readScan();
    return store;
  }

  /** Deletes the account's database for this pool, e.g. to rescan from the pool's deployment. */
  static async delete(options: IndexedDbStoreOptions): Promise<void> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    await request(factory.deleteDatabase(databaseName(storeKey(options))));
  }

  close(): void {
    this.db.close();
  }

  async load(): Promise<ScanState | undefined> {
    const { scan, state } = await this.read();
    // The next page is saved on top of what was read here.
    this.scan = scan;
    return state;
  }

  async peek(): Promise<ScanState | undefined> {
    return (await this.read()).state;
  }

  private async read(): Promise<{ scan?: Scan; state?: ScanState }> {
    const tx = this.begin(ALL_STORES, 'readonly');
    const [
      scanRecord,
      unconfirmedRecord,
      leafKeys,
      leafChunks,
      nodeKeys,
      nodeChunks,
      noteIds,
      notes,
      spentIds,
      spentRecords,
      sentIds,
      sent,
      swapIds,
      swaps,
      withdrawalIds,
      withdrawals,
      transferIds,
      transfers,
    ] = await Promise.all([
      request<unknown>(tx.objectStore(META).get('scan')),
      request<unknown>(tx.objectStore(META).get('unconfirmed')),
      request(tx.objectStore(LEAVES).getAllKeys()),
      request(tx.objectStore(LEAVES).getAll()),
      request(tx.objectStore(NODES).getAllKeys()),
      request(tx.objectStore(NODES).getAll()),
      request(tx.objectStore(NOTES).getAllKeys()),
      request(tx.objectStore(NOTES).getAll()),
      request(tx.objectStore(SPENT).getAllKeys()),
      request(tx.objectStore(SPENT).getAll()),
      request(tx.objectStore(SENT).getAllKeys()),
      request(tx.objectStore(SENT).getAll()),
      request(tx.objectStore(SWAPS).getAllKeys()),
      request(tx.objectStore(SWAPS).getAll()),
      request(tx.objectStore(WITHDRAWALS).getAllKeys()),
      request(tx.objectStore(WITHDRAWALS).getAll()),
      request(tx.objectStore(TRANSFERS).getAllKeys()),
      request(tx.objectStore(TRANSFERS).getAll()),
    ]);
    if (scanRecord === undefined) return {};
    const scan = decodeScan(this.open(META, 'scan', scanRecord));

    const tree: TreePart[] = [];
    let leafCount = 0;
    leafChunks.forEach((leaves, i) => {
      const nodes: unknown = nodeChunks[i];
      if (
        leafKeys[i] !== leafCount ||
        nodeKeys[i] !== leafCount ||
        !(leaves instanceof Uint8Array || isGroups(leaves)) ||
        !(nodes instanceof Uint8Array)
      ) {
        throw new StoreError('the stored leaves are not contiguous');
      }
      const part: TreePart = isGroups(leaves)
        ? { leaves: new Uint8Array(), nodes, groups: leaves.groups }
        : { leaves, nodes };
      tree.push(part);
      leafCount += leavesIn(part);
    });
    if (leafCount !== scan.leafCount) {
      throw new StoreError(`expected ${scan.leafCount} stored leaves, found ${leafCount}`);
    }

    const spent = new Map(
      spentRecords.map((record, i) => {
        const id = idOf(spentIds[i]);
        return [id, decodeSpent(this.open(SPENT, id, record))] as const;
      }),
    );
    // Each record is sealed to its own id, and the id is a keyed hash of what the record holds: both are checked.
    const owned = notes.map((record, i) => {
      const id = idOf(noteIds[i]);
      const note = decodeNote(parse(this.open(NOTES, id, record)));
      if (noteId(this.key, note.nullifier) !== id)
        throw new StoreError('a note record is misplaced');
      return { ...note, spent: spent.has(id), ...spent.get(id) };
    });
    const payments = sent.map((record, i) => {
      const id = idOf(sentIds[i]);
      const payment = decodeSent(parse(this.open(SENT, id, record)));
      if (sentId(this.key, payment.position) !== id) {
        throw new StoreError('a sent record is misplaced');
      }
      return payment;
    });
    const swapRecords = swaps.map((record, i) => {
      const id = idOf(swapIds[i]);
      const swap = decodeSwap(parse(this.open(SWAPS, id, record)));
      if (swapId(this.key, swap.position) !== id)
        throw new StoreError('a swap record is misplaced');
      return swap;
    });
    const open = withdrawals.map((record, i) => {
      const id = idOf(withdrawalIds[i]);
      const withdrawal = decodeWithdrawal(parse(this.open(WITHDRAWALS, id, record)));
      if (withdrawalId(this.key, withdrawal.account) !== id) {
        throw new StoreError('a withdrawal record is misplaced');
      }
      return withdrawal;
    });
    const publicTransfers = transfers.map((record, i) => {
      const id = idOf(transferIds[i]);
      const transfer = decodeTransfer(parse(this.open(TRANSFERS, id, record)));
      if (transferId(this.key, transfer.position) !== id) {
        throw new StoreError('a transfer record is misplaced');
      }
      return transfer;
    });
    owned.sort((a, b) => a.position - b.position);
    payments.sort((a, b) => a.position - b.position);
    swapRecords.sort((a, b) => a.position - b.position);
    publicTransfers.sort((a, b) => a.position - b.position);
    const state = {
      nextBlock: scan.nextBlock,
      ...(scan.known !== undefined && { known: scan.known }),
      ...(scan.unread !== undefined && { unread: scan.unread }),
      ...(scan.list && { list: scan.list }),
      tree,
      notes: owned,
      sent: payments,
      swaps: swapRecords,
      transfers: publicTransfers,
      withdrawals: open,
      ...(unconfirmedRecord !== undefined && {
        unconfirmed: this.openUnconfirmed(unconfirmedRecord),
      }),
    };
    return { scan, state };
  }

  async apply(update: ScanUpdate): Promise<void> {
    await this.write([update], this.scan);
  }

  async replace(state: ScanState): Promise<void> {
    const { nextBlock, known, notes, sent, swaps, transfers, withdrawals } = state;
    const nothing = { notes: [], spent: [], sent: [], swaps: [], transfers: [], withdrawals: [] };
    const tree = state.tree.map((part) => ({ ...part, ...nothing, nextBlock, settled: [] }));
    const spent = notes
      .filter((note) => note.spent)
      .map(({ nullifier, spentTime }) => ({
        nullifier,
        ...(spentTime !== undefined && { time: spentTime }),
      }));
    const rest = {
      ...{ nextBlock, notes, spent, sent, swaps, transfers, withdrawals, settled: [] },
      ...(known !== undefined && { known }),
      ...{ leaves: new Uint8Array(), nodes: new Uint8Array() },
    };
    await this.write([...tree, rest], state, state.unconfirmed ?? []);
  }

  async confirm(told: readonly Unconfirmed[]): Promise<void> {
    const tx = this.begin(META, 'readwrite');
    const record = await request<unknown>(tx.objectStore(META).get('unconfirmed'));
    if (record !== undefined) {
      this.putUnconfirmed(tx, without(this.openUnconfirmed(record), told));
    }
    await transactionDone(tx);
  }

  async refuse(told: readonly Unconfirmed[]): Promise<void> {
    const tx = this.begin(ALL_STORES, 'readwrite');
    const record = await request<unknown>(tx.objectStore(META).get('unconfirmed'));
    const waiting = record === undefined ? [] : this.openUnconfirmed(record);
    const isMeant = (without(waiting, told)?.length ?? 0) < waiting.length;
    if (isMeant) {
      this.clear(tx);
      tx.objectStore(META).delete('scan');
    }
    await transactionDone(tx);
    if (isMeant) this.scan = undefined;
  }

  /** Everything the scan found. The place it got to is for the caller to change. */
  private clear(tx: IDBTransaction): void {
    for (const name of ALL_STORES) if (name !== META) tx.objectStore(name).clear();
    this.putUnconfirmed(tx);
  }

  private openUnconfirmed(record: unknown): Unconfirmed[] {
    const text = decoder.decode(this.open(META, 'unconfirmed', record));
    const entries = JSON.parse(text) as [Hex, string, Hex, string?][];
    return entries.map(([transaction, block, story, teller]) => ({
      ...{ transaction, block: BigInt(block), story },
      ...(teller !== undefined && { teller }),
    }));
  }

  private putUnconfirmed(tx: IDBTransaction, unconfirmed: readonly Unconfirmed[] = []): void {
    const meta = tx.objectStore(META);
    if (unconfirmed.length === 0) {
      meta.delete('unconfirmed');
      return;
    }
    const entries = unconfirmed.map(({ transaction, block, story, teller }) => [
      ...[transaction, block.toString(), story],
      ...(teller === undefined ? [] : [teller]),
    ]);
    meta.put(
      this.seal(META, 'unconfirmed', encoder.encode(JSON.stringify(entries))),
      'unconfirmed',
    );
  }

  /** One transaction: all of it lands, or none. */
  private async write(
    updates: readonly ScanUpdate[],
    { list, unread }: Pick<ScanState, 'list' | 'unread'> = {},
    /** Given when this takes the place of all there is. */
    unconfirmed?: readonly Unconfirmed[],
  ): Promise<void> {
    const tx = this.begin(ALL_STORES, 'readwrite');
    // Another tab on the same account may have saved pages cut at other block boundaries since this instance read
    // the store; writing on top of them would leave overlapping leaf chunks. Same transaction, so nothing slips in.
    const stored = await request<unknown>(tx.objectStore(META).get('scan'));
    const current = stored === undefined ? undefined : decodeScan(this.open(META, 'scan', stored));
    // One that was begun anew since can go just as far, and what this tab goes on from was thrown away with the old one.
    if (
      current?.nextBlock !== this.scan?.nextBlock ||
      current?.leafCount !== this.scan?.leafCount ||
      current?.mark !== this.scan?.mark
    ) {
      tx.abort();
      throw new StoreConflictError('the store was updated in another tab; load it again');
    }
    const fresh = unconfirmed !== undefined;
    if (fresh) {
      this.clear(tx);
      this.putUnconfirmed(tx, unconfirmed);
    }
    const added = updates.flatMap((update) => update.unconfirmed ?? []);
    if (added.length > 0) {
      const record = await request<unknown>(tx.objectStore(META).get('unconfirmed'));
      const waiting = record === undefined ? [] : this.openUnconfirmed(record);
      this.putUnconfirmed(tx, [...waiting, ...added]);
    }
    const mark = (fresh ? undefined : this.scan?.mark) ?? toHex(randomBytes(16));
    let scan: Scan = { nextBlock: 0n, leafCount: fresh ? 0 : (this.scan?.leafCount ?? 0) };
    for (const update of updates) {
      const { nextBlock, known } = update;
      const count = leavesIn(update);
      if (count > 0) {
        const { leaves, groups } = update;
        tx.objectStore(LEAVES).put(groups ? { groups } : leaves, scan.leafCount);
        tx.objectStore(NODES).put(update.nodes, scan.leafCount);
      }
      const leafCount = scan.leafCount + count;
      scan = {
        ...{ nextBlock, leafCount, mark },
        ...(known !== undefined && { known }),
        ...(unread !== undefined && { unread }),
        ...(list && { list }),
      };
      this.putRecords(tx, update);
    }
    tx.objectStore(META).put(this.seal(META, 'scan', encodeScan(scan)), 'scan');
    await transactionDone(tx);
    this.scan = scan;
  }

  private putRecords(tx: IDBTransaction, update: ScanUpdate): void {
    for (const note of update.notes) {
      const id = noteId(this.key, note.nullifier);
      tx.objectStore(NOTES).put(this.seal(NOTES, id, encodeNote(note)), id);
    }
    for (const { nullifier, time } of update.spent) {
      const id = noteId(this.key, nullifier);
      tx.objectStore(SPENT).put(this.seal(SPENT, id, json({ spentTime: time })), id);
    }
    for (const payment of update.sent) {
      const id = sentId(this.key, payment.position);
      tx.objectStore(SENT).put(this.seal(SENT, id, encodeSent(payment)), id);
    }
    for (const swap of update.swaps) {
      const id = swapId(this.key, swap.position);
      tx.objectStore(SWAPS).put(this.seal(SWAPS, id, json(swap)), id);
    }
    for (const transfer of update.transfers) {
      const id = transferId(this.key, transfer.position);
      tx.objectStore(TRANSFERS).put(this.seal(TRANSFERS, id, json(transfer)), id);
    }
    for (const account of update.settled) {
      tx.objectStore(WITHDRAWALS).delete(withdrawalId(this.key, account));
    }
    for (const withdrawal of update.withdrawals) {
      const id = withdrawalId(this.key, withdrawal.account);
      tx.objectStore(WITHDRAWALS).put(this.seal(WITHDRAWALS, id, json(withdrawal)), id);
    }
  }

  async loadMark(): Promise<HistoryMark | undefined> {
    const tx = this.begin(META, 'readonly');
    const record = await request<unknown>(tx.objectStore(META).get('mark'));
    if (record === undefined) return undefined;
    const { newest, slot, leaves, history } = JSON.parse(
      decoder.decode(this.open(META, 'mark', record)),
    ) as { newest?: string; slot: string; leaves: number; history: string };
    return {
      ...(newest !== undefined && { newest }),
      ...{ slot: BigInt(slot), leaves, history: BigInt(history) },
    };
  }

  async saveMark(mark: HistoryMark): Promise<void> {
    const entry = { ...mark, slot: mark.slot.toString(), history: mark.history.toString() };
    const tx = this.begin(META, 'readwrite');
    tx.objectStore(META).put(
      this.seal(META, 'mark', encoder.encode(JSON.stringify(entry))),
      'mark',
    );
    await transactionDone(tx);
  }

  async loadHolds(): Promise<Holds> {
    const tx = this.begin(META, 'readonly');
    const record = await request<unknown>(tx.objectStore(META).get('holds'));
    if (record === undefined) return new Map();
    const entries = JSON.parse(decoder.decode(this.open(META, 'holds', record))) as [
      string,
      string,
    ][];
    return new Map(entries.map(([nf, deadline]) => [BigInt(nf), BigInt(deadline)]));
  }

  async saveHolds(holds: Holds): Promise<void> {
    const entries = [...holds].map(([nf, deadline]) => [nf.toString(), deadline.toString()]);
    const tx = this.begin(META, 'readwrite');
    tx.objectStore(META).put(
      this.seal(META, 'holds', encoder.encode(JSON.stringify(entries))),
      'holds',
    );
    await transactionDone(tx);
  }

  /** How far the account's save on a server goes, in leaves (save-client.ts). */
  async loadSaved(): Promise<number | undefined> {
    const tx = this.begin(META, 'readonly');
    const record = await request<unknown>(tx.objectStore(META).get('saved'));
    if (record === undefined) return undefined;
    return Number(decoder.decode(this.open(META, 'saved', record)));
  }

  async saveSaved(leaves: number): Promise<void> {
    const tx = this.begin(META, 'readwrite');
    tx.objectStore(META).put(this.seal(META, 'saved', encoder.encode(String(leaves))), 'saved');
    await transactionDone(tx);
  }

  private async readScan(): Promise<Scan | undefined> {
    const tx = this.begin(META, 'readonly');
    const record = await request<unknown>(tx.objectStore(META).get('scan'));
    return record === undefined ? undefined : decodeScan(this.open(META, 'scan', record));
  }

  private seal(store: string, id: string, plaintext: Uint8Array): Uint8Array {
    return sealRecord(this.key, store, id, plaintext);
  }

  private open(store: string, id: string, record: unknown): Uint8Array {
    return openRecord(this.key, store, id, record);
  }
}

export function sealRecord(
  key: Uint8Array,
  store: string,
  id: string,
  plaintext: Uint8Array,
): Uint8Array {
  const nonce = randomBytes(NONCE_BYTES);
  const sealed = xchacha20poly1305(key, nonce, aad(store, id)).encrypt(plaintext);
  return concatBytes(Uint8Array.of(RECORD_VERSION), nonce, sealed);
}

export function openRecord(
  key: Uint8Array,
  store: string,
  id: string,
  record: unknown,
): Uint8Array {
  if (!(record instanceof Uint8Array) || record.length < 1 + NONCE_BYTES) {
    throw new StoreError(`a ${store} record is malformed`);
  }
  if (record[0] !== RECORD_VERSION) {
    throw new StoreError(
      `a ${store} record has format ${record[0]}, this app reads ${RECORD_VERSION}`,
    );
  }
  try {
    return xchacha20poly1305(key, record.subarray(1, 1 + NONCE_BYTES), aad(store, id)).decrypt(
      record.subarray(1 + NONCE_BYTES),
    );
  } catch {
    throw new StoreError(`a ${store} record does not open with this account's keys`);
  }
}

export function storeKey({ keys, pool }: IndexedDbStoreOptions): Uint8Array {
  const scope = `${keys.chain.chainFamily}:${keys.chain.chainId}:${pool.toLowerCase()}`;
  return blake2b(concatBytes(keys.ovk, bigIntToBytesLE(keys.ivk, 32), encoder.encode(scope)), {
    dkLen: 32,
    personalization: STORE_KEY_PERSONALIZATION,
  });
}

/** `holding` keeps an account's databases apart; the scan's own is 'database'. */
export function databaseName(key: Uint8Array, holding = 'database'): string {
  const digest = blake2b(encoder.encode(holding), {
    key,
    dkLen: 16,
    personalization: DB_NAME_PERSONALIZATION,
  });
  return `moor-shielded-${toHex(digest).slice(2)}`;
}

function keyedId(key: Uint8Array, label: string, value: Uint8Array): string {
  return toHex(
    blake2b(concatBytes(encoder.encode(label), value), {
      key,
      dkLen: 16,
      personalization: ID_PERSONALIZATION,
    }),
  ).slice(2);
}

const noteId = (key: Uint8Array, nf: bigint) => keyedId(key, 'note', bigIntToBytesLE(nf, 32));
const sentId = (key: Uint8Array, position: number) =>
  keyedId(key, 'sent', bigIntToBytesLE(BigInt(position), 8));
const swapId = (key: Uint8Array, position: number) =>
  keyedId(key, 'swap', bigIntToBytesLE(BigInt(position), 8));
const transferId = (key: Uint8Array, position: number) =>
  keyedId(key, 'transfer', bigIntToBytesLE(BigInt(position), 8));
const withdrawalId = (key: Uint8Array, account: Address) =>
  keyedId(key, 'withdrawal', fromHex(account));

function idOf(key: IDBValidKey | undefined): string {
  if (typeof key !== 'string') throw new StoreError('a record has an unexpected key');
  return key;
}

const aad = (store: string, id: string) => encoder.encode(`${store}/${id}`);

function encodeScan(scan: Scan): Uint8Array {
  return json(scan);
}

function decodeScan(plaintext: Uint8Array): Scan {
  const v = parse(plaintext);
  return {
    nextBlock: big(v.nextBlock),
    leafCount: Number(v.leafCount),
    ...(v.known !== undefined && { known: Number(v.known) }),
    ...(v.unread !== undefined && { unread: Number(v.unread) }),
    ...(v.list !== undefined && { list: decodeStamp(v.list as Fields) }),
    ...(v.mark !== undefined && { mark: v.mark as string }),
  };
}

function encodeNote(owned: OwnedNote): Uint8Array {
  const { spent: _spent, spentTime: _spentTime, ...rest } = owned;
  return json(rest);
}

function decodeSpent(plaintext: Uint8Array): { spentTime?: bigint } {
  const { spentTime } = parse(plaintext);
  return spentTime === undefined ? {} : { spentTime: big(spentTime) };
}

function encodeSent(payment: SentPayment): Uint8Array {
  return json(payment);
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new StoreError('IndexedDB request failed'));
  });
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new StoreError('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new StoreError('IndexedDB transaction failed'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, STORE_SCHEMA_VERSION);
    req.onupgradeneeded = (event) => {
      for (let version = event.oldVersion; version < STORE_SCHEMA_VERSION; version++) {
        MIGRATIONS[version]!(req.result, req.transaction!);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      const error = req.error;
      reject(
        error?.name === 'VersionError'
          ? new StoreTooNewError('this saved data was written by a newer version of the app')
          : (error ?? new StoreError('IndexedDB did not open')),
      );
    };
    req.onblocked = () =>
      reject(new StoreError('another tab holds an older version of the store open'));
  });
}
