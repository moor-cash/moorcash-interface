import { bigIntToBytesBE, bytesToBigIntBE } from '@moor/circuits';
import { assetIdOf } from '@moor/circuits';
import { sha256 } from '@noble/hashes/sha2';
import type { Hex } from 'viem';
import { zeroAddress } from 'viem';

import type { ChainRef } from '../chain';
import { CIPHERTEXT_BYTES } from '../encryption';
import type { PoolEvent } from '../scanner';
import { keyBytes } from './address';
import type { SolanaAddress } from './address';
import { Reader, concatBytes } from './layout';
import { KIND } from './payload';
import type { Kind } from './payload';

export const EVENT_TAG = 255;
const EVENT_VERSION = 1;
const HASH_BYTES = 32;

/** What the pool wrote down about one transaction, in the call it makes to itself. */
export interface PoolRecord {
  kind: Kind;
  firstLeaf: bigint;
  nullifiers: bigint[];
  commitments: bigint[];
  ciphertexts: Uint8Array[];
  assocRoot: bigint;
  submitter: SolanaAddress;
  recipient: SolanaAddress;
  mint: SolanaAddress;
  amount: bigint;
  relayerFee: bigint;
  refund: bigint;
  moorFee: bigint;
  feeFromAmount: bigint;
  swap?: { mintOut: SolanaAddress; amountOut: bigint; minOut: bigint };
  /** The running hash with this record in it. */
  history: bigint;
}

export function decodeRecord(data: Uint8Array): PoolRecord {
  const from = new Reader(data);
  if (from.u8() !== EVENT_TAG || from.u8() !== EVENT_VERSION) {
    throw new TypeError('not a record of the pool');
  }
  const kind = from.u8() as Kind;
  const notes = from.u8();
  const words = (n: number) => Array.from({ length: n }, () => from.word());
  return {
    kind,
    firstLeaf: from.u64(),
    nullifiers: words(3),
    commitments: words(notes),
    ciphertexts: Array.from({ length: notes }, () => from.take(CIPHERTEXT_BYTES)),
    assocRoot: from.word(),
    submitter: from.address(),
    recipient: from.address(),
    mint: from.address(),
    amount: from.u64(),
    relayerFee: from.u64(),
    refund: from.u64(),
    moorFee: from.u64(),
    feeFromAmount: from.u64(),
    ...(kind === KIND.swap && {
      swap: { mintOut: from.address(), amountOut: from.u64(), minOut: from.u64() },
    }),
    history: from.word(),
  };
}

/** The running hash after a record, from the one before it: what the record itself claims has to equal this. */
export function historyAfter(before: bigint, record: Uint8Array): bigint {
  return bytesToBigIntBE(
    sha256(
      concatBytes(
        bigIntToBytesBE(before, HASH_BYTES),
        record.subarray(0, record.length - HASH_BYTES),
      ),
    ),
  );
}

/** More than one record ever turns into, so positions made from leaves stay in order. */
const EVENTS_PER_LEAF = 4;

/** A record as the events the scanner knows from the other chains, in the order their pools log them. */
export function recordEvents(
  record: PoolRecord,
  at: { chain: ChainRef; slot: bigint; time?: bigint; signature?: Hex },
): PoolEvent[] {
  let logIndex = Number(record.firstLeaf) * EVENTS_PER_LEAF;
  const position = () => ({
    blockNumber: at.slot,
    logIndex: logIndex++,
    ...(at.time !== undefined && { blockTimestamp: at.time }),
    ...(at.signature !== undefined && { transactionHash: at.signature }),
  });
  const { swap, mint, moorFee } = record;
  const events: PoolEvent[] = record.nullifiers.map((nullifier) => ({
    ...position(),
    type: 'nullifier',
    nullifier,
  }));
  if (swap) {
    events.push({
      ...position(),
      type: 'swap',
      tokenIn: mint,
      tokenOut: swap.mintOut,
      amountIn: record.amount - record.feeFromAmount,
      amountOut: swap.amountOut,
      minOut: swap.minOut,
      swapFee: moorFee,
    });
  }
  record.commitments.forEach((commitment, i) => {
    const output = {
      ...position(),
      leafIndex: Number(record.firstLeaf) + i,
      commitment,
      ciphertext: record.ciphertexts[i]!,
    };
    events.push(
      swap && i === 5
        ? {
            ...output,
            type: 'surplus',
            value: swap.amountOut - swap.minOut,
            assetId: assetIdOf(at.chain.chainFamily, at.chain.chainId, keyBytes(swap.mintOut)),
          }
        : { ...output, type: 'commitment' },
    );
  });
  // Money that only paid the relayer of a send is no withdrawal, and the program names no recipient for it.
  if (
    record.kind === KIND.deposit ||
    (record.kind === KIND.withdraw && record.recipient !== zeroAddress)
  ) {
    events.push({
      ...position(),
      type: 'reserve',
      token: mint,
      amount: record.amount,
      ...(record.kind === KIND.deposit
        ? { move: 'deposited', account: record.submitter }
        : { move: 'paid', account: record.recipient }),
    });
    if (moorFee > 0n) {
      events.push({ ...position(), type: 'reserve', token: mint, amount: moorFee, move: 'fee' });
    }
  }
  return events;
}
