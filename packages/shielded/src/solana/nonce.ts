import { sha256 } from '@noble/hashes/sha2';

import { concatBytes, toHex } from '../bytes';
import { SYSTEM_PROGRAM, fromBase58, keyBytes } from './address';
import type { SolanaAddress } from './address';
import type { Instruction } from './message';

/**
 * A nonce account of Solana's own system program. A transaction that names its value instead of a recent block stays good
 * until it is sent, and sending it moves the value on, so of several with the same value only one can land.
 */
export const NONCE_BYTES = 80;

/** Such an account, and the value it has now. */
export interface Nonce {
  nonce: SolanaAddress;
  value: Uint8Array;
}

const RECENT_BLOCKS = fromBase58('SysvarRecentB1ockHashes11111111111111111111');
const RENT = fromBase58('SysvarRent111111111111111111111111111111111');
const TAG = { createWithSeed: 3, advance: 4, initialize: 6 } as const;
const CURRENT = 1;
const INITIALIZED = 1;
const encoder = new TextEncoder();

const le = (value: bigint | number, bytes: 4 | 8) => {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  if (bytes === 4) view.setUint32(0, Number(value), true);
  else view.setBigUint64(0, BigInt(value), true);
  return out;
};

/** Where the one of that name is. Its owner needs no key but its own for it. */
export const nonceAddress = (owner: SolanaAddress, name: string): SolanaAddress =>
  toHex(sha256(concatBytes(keyBytes(owner), encoder.encode(name), keyBytes(SYSTEM_PROGRAM))));

/** `rent` is what an account of this size has to hold. */
export function openNonce({
  owner,
  name,
  rent,
}: {
  owner: SolanaAddress;
  name: string;
  rent: bigint;
}): Instruction[] {
  const address = nonceAddress(owner, name);
  const text = encoder.encode(name);
  return [
    {
      program: SYSTEM_PROGRAM,
      accounts: [
        { address: owner, signer: true, writable: true },
        { address, writable: true },
      ],
      data: concatBytes(
        ...[le(TAG.createWithSeed, 4), keyBytes(owner), le(text.length, 8), text],
        ...[le(rent, 8), le(NONCE_BYTES, 8), keyBytes(SYSTEM_PROGRAM)],
      ),
    },
    {
      program: SYSTEM_PROGRAM,
      accounts: [{ address, writable: true }, { address: RECENT_BLOCKS }, { address: RENT }],
      data: concatBytes(le(TAG.initialize, 4), keyBytes(owner)),
    },
  ];
}

/** Has to be the first instruction of the transaction that names its value. */
export const advanceNonce = (address: SolanaAddress, owner: SolanaAddress): Instruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [
    { address, writable: true },
    { address: RECENT_BLOCKS },
    { address: owner, signer: true },
  ],
  data: le(TAG.advance, 4),
});

/** Its owner and the value a transaction names now; null for an account that is no such thing. */
export function readNonce(data: Uint8Array): { owner: SolanaAddress; value: Uint8Array } | null {
  if (data.length !== NONCE_BYTES) return null;
  const view = new DataView(data.buffer, data.byteOffset);
  if (view.getUint32(0, true) !== CURRENT || view.getUint32(4, true) !== INITIALIZED) return null;
  return { owner: toHex(data.slice(8, 40)), value: data.slice(40, 72) };
}
