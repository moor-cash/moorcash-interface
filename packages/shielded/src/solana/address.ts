import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { base58 } from '@scure/base';
import type { Address, Hex } from 'viem';
import { zeroAddress } from 'viem';

import { concatBytes, fromHex, toHex } from '../bytes';

/**
 * A Solana address inside this package is its 32 bytes in lower-case hex, so it fits wherever an EVM address does; base58 is for
 * people, wallets and nodes. The zero address of the other chains is the native coin here too.
 */
export type SolanaAddress = Address;

const KEY_BYTES = 32;
const encoder = new TextEncoder();

export function fromBase58(text: string): SolanaAddress {
  let bytes: Uint8Array;
  try {
    bytes = base58.decode(text);
  } catch {
    throw new TypeError(`not a Solana address: ${text}`);
  }
  if (bytes.length !== KEY_BYTES) throw new TypeError(`not a Solana address: ${text}`);
  return toHex(bytes);
}

export function toBase58(address: SolanaAddress): string {
  return base58.encode(keyBytes(address));
}

/** A transaction's signature, or any other bytes in hex, the way Solana writes them. */
export const signatureText = (signature: Hex): string => base58.encode(fromHex(signature));

const SIGNATURE_BYTES = 64;
const LONGEST_SIGNATURE = 88;

/** Whether somebody else's word is a transaction's signature, the way Solana writes them. */
export function isSignature(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > LONGEST_SIGNATURE) return false;
  try {
    return base58.decode(text).length === SIGNATURE_BYTES;
  } catch {
    return false;
  }
}

/** The 32 bytes of an address; the native coin is 32 zero bytes. */
export function keyBytes(address: SolanaAddress): Uint8Array {
  if (address === zeroAddress) return new Uint8Array(KEY_BYTES);
  const bytes = fromHex(address);
  if (bytes.length !== KEY_BYTES) throw new TypeError(`not a Solana address: ${address}`);
  return bytes;
}

/** Either spelling, base58 or hex, in the one this package compares by. */
export function solanaAddress(text: string): SolanaAddress {
  const address = /^0x[0-9a-fA-F]+$/.test(text)
    ? toHex(keyBytes(text as Address))
    : fromBase58(text);
  return /^0x0+$/.test(address) ? zeroAddress : address;
}

/** Whether a key can sign: a program's own addresses are the ones that are no point of the curve. */
export function isOnCurve(address: SolanaAddress | Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(typeof address === 'string' ? keyBytes(address) : address);
    return true;
  } catch {
    return false;
  }
}

/** The address a program owns under `seeds`, with the bump that takes it off the curve. */
export function programAddress(
  program: SolanaAddress,
  seeds: readonly (string | Uint8Array)[],
): { address: SolanaAddress; bump: number } {
  const parts = seeds.map((s) => (typeof s === 'string' ? encoder.encode(s) : s));
  if (parts.length > 15 || parts.some((p) => p.length > 32)) {
    throw new RangeError('a program address takes 15 seeds of 32 bytes at most');
  }
  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha256(
      concatBytes(
        ...parts,
        Uint8Array.of(bump),
        keyBytes(program),
        encoder.encode('ProgramDerivedAddress'),
      ),
    );
    if (!isOnCurve(hash)) return { address: toHex(hash), bump };
  }
  throw new Error('no address for these seeds');
}

export const SYSTEM_PROGRAM = toHex(new Uint8Array(KEY_BYTES));
export const TOKEN_PROGRAM = fromBase58('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM = fromBase58('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ASSOCIATED_TOKEN_PROGRAM = fromBase58('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const LOOKUP_TABLE_PROGRAM = fromBase58('AddressLookupTab1e1111111111111111111111111');
export const COMPUTE_BUDGET_PROGRAM = fromBase58('ComputeBudget111111111111111111111111111111');
/** Wrapped SOL, which routes trade in place of the coin. */
export const WRAPPED_SOL = fromBase58('So11111111111111111111111111111111111111112');

/** Where a wallet keeps its balance of a token. */
export function tokenAccountOf(
  owner: SolanaAddress,
  mint: SolanaAddress,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): SolanaAddress {
  return programAddress(ASSOCIATED_TOKEN_PROGRAM, [
    keyBytes(owner),
    keyBytes(tokenProgram),
    keyBytes(mint),
  ]).address;
}
