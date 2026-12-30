import { bigIntToBytesLE, bytesToBigIntLE } from '@moor/circuits';
import { getAddress, hexToBytes, size, slice, toHex } from 'viem';
import type { Address, Hex } from 'viem';

import { concatBytes } from './bytes';
import { MEMO_BYTES } from './encryption';
import { accountImplementationOf, feeAccountAddress } from './fee-terms';
import type { FeeTerms } from './fee-terms';

/** A withdrawal paid to a one-time address, which only its terms open (ADR-0049 T1). */
export interface OpenWithdrawal {
  /** The one-time address of `terms`, which the pool pays. */
  account: Address;
  terms: FeeTerms;
  /** The FeeForwarder that opens it. */
  forwarder: Address;
  /** What the pool pays that address, in the token's base units. */
  paidOut: bigint;
}

/**
 * The terms of a withdrawal, spread over the memos of the notes it makes, all of which go back to this account.
 * A relayer can call the pool without the relay router and leave the money at the one-time address; with the terms in
 * the transaction itself, the account's keys are enough to open it, from any browser. Only this account reads the
 * memos, and every ciphertext has the same length whatever they hold, so nothing shows on chain.
 *
 * Each memo is TAG || index << 4 | count || part. The parts joined are:
 *   forwarder 20 || recipient 20 || token 20 || fee 16 || sold 16 || paidOut 16 (LE) || salt 32 || path length 1 || path
 */
const TAG = 0xf1;
const PART_BYTES = MEMO_BYTES - 2;
/** The main outputs. The last output has no part for its sender to read (marks.ts). */
const MAX_PARTS = 4;
const ADDRESS_BYTES = 20;
const AMOUNT_BYTES = 16;
const SALT_BYTES = 32;
const HEAD_BYTES = 3 * ADDRESS_BYTES + 3 * AMOUNT_BYTES + SALT_BYTES + 1;
/** The longest fee route that fits: three hops. */
export const MAX_TERMS_PATH_BYTES = MAX_PARTS * PART_BYTES - HEAD_BYTES;

export function withdrawalMemos(withdrawal: Omit<OpenWithdrawal, 'account'>): Uint8Array[] {
  const { forwarder, terms, paidOut } = withdrawal;
  const pathBytes = size(terms.path);
  if (pathBytes > MAX_TERMS_PATH_BYTES) throw new RangeError('the fee route has too many hops');
  const whole = concatBytes(
    hexToBytes(forwarder),
    hexToBytes(terms.recipient),
    hexToBytes(terms.token),
    bigIntToBytesLE(terms.fee, AMOUNT_BYTES),
    bigIntToBytesLE(terms.sold, AMOUNT_BYTES),
    bigIntToBytesLE(paidOut, AMOUNT_BYTES),
    hexToBytes(terms.salt),
    Uint8Array.of(pathBytes),
    hexToBytes(terms.path),
  );
  const count = Math.ceil(whole.length / PART_BYTES);
  return Array.from({ length: count }, (_, i) =>
    concatBytes(
      Uint8Array.of(TAG, (i << 4) | count),
      whole.subarray(i * PART_BYTES, (i + 1) * PART_BYTES),
    ),
  );
}

/** The withdrawal the memos of one transaction's own notes describe; undefined when they describe none. */
export function parseWithdrawalMemos(memos: readonly Uint8Array[]): OpenWithdrawal | undefined {
  const parts = memos.filter((m) => m.length === MEMO_BYTES && m[0] === TAG);
  const count = parts.length;
  if (count === 0) return undefined;
  parts.sort((a, b) => a[1]! - b[1]!);
  if (parts.some((part, i) => part[1] !== ((i << 4) | count))) return undefined;
  const whole = concatBytes(...parts.map((part) => part.subarray(2)));
  if (whole.length < HEAD_BYTES) return undefined;

  let offset = 0;
  const take = (n: number) => whole.subarray(offset, (offset += n));
  const address = () => getAddress(toHex(take(ADDRESS_BYTES)));
  const amount = () => bytesToBigIntLE(take(AMOUNT_BYTES));
  const forwarder = address();
  const recipient = address();
  const token = address();
  const fee = amount();
  const sold = amount();
  const paidOut = amount();
  const salt = toHex(take(SALT_BYTES));
  const pathBytes = take(1)[0]!;
  if (offset + pathBytes > whole.length) return undefined;
  const path: Hex = pathBytes === 0 ? '0x' : slice(toHex(whole), offset, offset + pathBytes);
  const terms: FeeTerms = { recipient, token, fee, sold, path, salt };
  return {
    account: feeAccountAddress(
      { address: forwarder, accountImplementation: accountImplementationOf(forwarder) },
      terms,
    ),
    terms,
    forwarder,
    paidOut,
  };
}
