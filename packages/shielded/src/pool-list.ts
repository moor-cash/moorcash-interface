/**
 * The list of a pool's transactions, for a chain whose free nodes do not search old logs but do return any transaction
 * they are named. It is the same for every wallet and holds nothing the chain does not: which transactions there were,
 * in order. Their contents still come from the chain's own nodes. listed.ts reads it. Whoever writes it needs this file
 * alone, so it imports nothing.
 *
 * As bytes, all numbers big-endian: the block the list is complete to (4), then for each transaction its block (4), the
 * leaves in the pool's tree after it (4) and its hash (32).
 */

export interface ListedTransaction {
  block: number;
  /** Leaves in the pool's tree after it. The same as before it for one that only paid out through the forwarder. */
  leaves: number;
  hash: `0x${string}`;
}

export interface PoolList {
  /** The last block the list covers. */
  to: number;
  transactions: ListedTransaction[];
}

/** A log as JSON-RPC sends it. */
export interface RawLog {
  blockNumber: string;
  logIndex: string;
  transactionHash: string;
  topics: string[];
}

const HEAD_BYTES = 4;
const NUMBERS_BYTES = 8;
const HASH_BYTES = 32;
export const TRANSACTION_BYTES = NUMBERS_BYTES + HASH_BYTES;

/** NoteCommitted and SurplusNoteCommitted, the events that add a leaf. */
export const LEAF_TOPICS: readonly string[] = [
  '0x120cfe52b9703fcae0a8c1e79a03a9c61f9adada5a85d2c3fdde36d21a3bff84',
  '0x09dc69dc7b22cc4a50d167f99c8c439568b3634cfe4f0e47b57e0784779b6427',
];

/** The transactions behind some logs of the pool and its forwarder, with `leaves` in the tree before the first. */
export function listTransactions(logs: readonly RawLog[], leaves: number): ListedTransaction[] {
  const inOrder = logs
    .map((log) => ({ log, block: Number(log.blockNumber), index: Number(log.logIndex) }))
    .sort((a, b) => a.block - b.block || a.index - b.index);
  const transactions: ListedTransaction[] = [];
  for (const { log, block } of inOrder) {
    let last = transactions.at(-1);
    if (last?.hash !== log.transactionHash) {
      last = { block, leaves, hash: log.transactionHash as `0x${string}` };
      transactions.push(last);
    }
    if (LEAF_TOPICS.includes(log.topics[0] ?? '')) last.leaves = ++leaves;
  }
  return transactions;
}

export function packTransactions(transactions: readonly ListedTransaction[]): Uint8Array {
  const bytes = new Uint8Array(transactions.length * TRANSACTION_BYTES);
  const view = new DataView(bytes.buffer);
  transactions.forEach(({ block, leaves, hash }, i) => {
    const at = i * TRANSACTION_BYTES;
    view.setUint32(at, block);
    view.setUint32(at + 4, leaves);
    for (let j = 0; j < HASH_BYTES; j++) {
      bytes[at + NUMBERS_BYTES + j] = parseInt(hash.slice(2 + 2 * j, 4 + 2 * j), 16);
    }
  });
  return bytes;
}

export function unpackTransactions(bytes: Uint8Array): ListedTransaction[] {
  if (bytes.length % TRANSACTION_BYTES !== 0) throw new Error('The list was cut short.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.length / TRANSACTION_BYTES }, (_, i) => {
    const at = i * TRANSACTION_BYTES;
    const hash = bytes.subarray(at + NUMBERS_BYTES, at + TRANSACTION_BYTES);
    return {
      block: view.getUint32(at),
      leaves: view.getUint32(at + 4),
      hash: `0x${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`,
    };
  });
}

/** `packed` holds the transactions as `packTransactions` leaves them, in one piece or several joined. */
export function encodePoolList(to: number, packed: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEAD_BYTES + packed.length);
  new DataView(bytes.buffer).setUint32(0, to);
  bytes.set(packed, HEAD_BYTES);
  return bytes;
}

export function decodePoolList(bytes: Uint8Array): PoolList {
  if (bytes.length < HEAD_BYTES) throw new Error('The list was cut short.');
  const to = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const transactions = unpackTransactions(bytes.subarray(HEAD_BYTES));
  let before = { block: 0, leaves: 0 };
  for (const next of transactions) {
    if (next.block < before.block || next.leaves < before.leaves || next.block > to) {
      throw new Error('The list is out of order.');
    }
    before = next;
  }
  return { to, transactions };
}
