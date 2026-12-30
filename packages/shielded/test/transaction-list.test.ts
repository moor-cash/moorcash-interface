import { moorPoolAbi } from '@moor/contracts';
import { getAbiItem, numberToHex, toEventSelector } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  LEAF_TOPICS,
  decodePoolList,
  decodeTransactions,
  encodePoolList,
  encodeTransactions,
  listTransactions,
} from '../src/transaction-list';
import type { ListedTransaction } from '../src/transaction-list';

const hash = (n: number) => numberToHex(n, { size: 32 });
const LIST: ListedTransaction[] = [
  { block: 141_053_300, leaves: 5, hash: hash(1) },
  { block: 141_053_300, leaves: 11, hash: hash(2) },
  { block: 142_000_000, leaves: 11, hash: hash(3) },
];

const log = (block: number, logIndex: number, tx: number, topic = '0xaa') => ({
  blockNumber: numberToHex(block),
  logIndex: numberToHex(logIndex),
  transactionHash: hash(tx),
  topics: [topic],
});

describe('the list of a pool’s transactions', () => {
  it('comes back as it was written, 40 bytes for each transaction', () => {
    const bytes = encodePoolList({ to: 142_000_100, transactions: LIST });
    expect(bytes).toHaveLength(4 + 3 * 40);
    expect(decodePoolList(bytes)).toEqual({ to: 142_000_100, transactions: LIST });
    expect(decodePoolList(encodePoolList({ to: 7, transactions: [] }))).toEqual({
      to: 7,
      transactions: [],
    });
  });

  it('is refused when it is cut short or out of order', () => {
    const bytes = encodePoolList({ to: 142_000_100, transactions: LIST });
    expect(() => decodePoolList(bytes.slice(0, -1))).toThrow('cut short');
    expect(() => decodePoolList(new Uint8Array(3))).toThrow('cut short');
    const bad = (transactions: ListedTransaction[], to = 142_000_100) =>
      expect(() => decodePoolList(encodePoolList({ to, transactions }))).toThrow('out of order');
    bad([LIST[2]!, LIST[0]!]);
    bad([LIST[1]!, LIST[0]!]);
    bad(LIST, 141_999_999);
  });
});

describe('transactions without the block they are complete to', () => {
  it('come back as they were written, also those of two parts that share one', () => {
    const parts = [LIST.slice(0, 2), LIST.slice(1)].map(encodeTransactions);
    expect(parts[0]).toHaveLength(80);
    const bytes = Uint8Array.from(parts.flatMap((part) => [...part]));
    expect(decodeTransactions(bytes)).toEqual([...LIST.slice(0, 2), ...LIST.slice(1)]);
    expect(decodeTransactions(new Uint8Array())).toEqual([]);
  });

  it('are refused when they are cut short or out of order', () => {
    expect(() => decodeTransactions(encodeTransactions(LIST).slice(4))).toThrow('cut short');
    expect(() => decodeTransactions(encodeTransactions([LIST[2]!, LIST[0]!]))).toThrow('order');
  });
});

describe('the transactions of some logs', () => {
  it('are in the order of the chain, each with the leaves the pool had after it', () => {
    const [leaf, surplus] = LEAF_TOPICS as [string, string];
    const logs = [
      log(20, 7, 3),
      log(10, 4, 1, leaf),
      log(10, 5, 1, leaf),
      log(10, 9, 2, leaf),
      log(10, 10, 2, surplus),
      log(10, 3, 1),
    ];
    expect(listTransactions(logs, 100)).toEqual([
      { block: 10, leaves: 102, hash: hash(1) },
      { block: 10, leaves: 104, hash: hash(2) },
      { block: 20, leaves: 104, hash: hash(3) },
    ]);
  });

  it('count a leaf by the pool’s own events', () => {
    expect(LEAF_TOPICS).toEqual(
      (['NoteCommitted', 'SurplusNoteCommitted'] as const).map((name) =>
        toEventSelector(getAbiItem({ abi: moorPoolAbi, name })),
      ),
    );
  });
});
