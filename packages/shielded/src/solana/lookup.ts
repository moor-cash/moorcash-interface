import { concatBytes, toHex } from '../bytes';
import { LOOKUP_TABLE_PROGRAM, SYSTEM_PROGRAM, keyBytes, programAddress } from './address';
import type { SolanaAddress } from './address';
import type { Instruction } from './message';

/** Addresses written down on the chain once, so that a transaction names each by one byte. */
export interface LookupTable {
  address: SolanaAddress;
  addresses: readonly SolanaAddress[];
}

/** Bytes a table keeps before its addresses. */
const TABLE_HEAD_BYTES = 56;
const TABLE_KIND = 1;

/** A table as its account has it, or null when there is none that can be counted on. */
export function readTable(
  address: SolanaAddress,
  account: { owner: SolanaAddress; data: Uint8Array } | null,
): LookupTable | null {
  if (account?.owner !== LOOKUP_TABLE_PROGRAM) return null;
  const { data } = account;
  const bytes = data.length - TABLE_HEAD_BYTES;
  if (data[0] !== TABLE_KIND || bytes < 0 || bytes % 32) return null;
  // The slot it was taken down in, all ones while it is up.
  if (data.slice(4, 12).some((b) => b !== 0xff)) return null;
  return {
    address,
    addresses: Array.from({ length: bytes / 32 }, (_, i) =>
      toHex(data.slice(TABLE_HEAD_BYTES + 32 * i, TABLE_HEAD_BYTES + 32 * (i + 1))),
    ),
  };
}

const le = (value: bigint, bytes: number) =>
  Uint8Array.from({ length: bytes }, (_, i) => Number((value >> BigInt(8 * i)) & 0xffn));

/** Makes an empty table. `slot` is a recent one, which its address is worked out from. */
export function createTable(
  authority: SolanaAddress,
  slot: bigint,
): { address: SolanaAddress; instruction: Instruction } {
  const { address, bump } = programAddress(LOOKUP_TABLE_PROGRAM, [
    keyBytes(authority),
    le(slot, 8),
  ]);
  return {
    address,
    instruction: {
      program: LOOKUP_TABLE_PROGRAM,
      accounts: [
        { address, writable: true },
        { address: authority, signer: true },
        { address: authority, signer: true, writable: true },
        { address: SYSTEM_PROGRAM },
      ],
      data: concatBytes(le(0n, 4), le(slot, 8), Uint8Array.of(bump)),
    },
  };
}

/** Writes addresses at the end of a table. They can be used from the next slot on; 256 fit in one. */
export const extendTable = (
  table: SolanaAddress,
  authority: SolanaAddress,
  addresses: readonly SolanaAddress[],
): Instruction => ({
  program: LOOKUP_TABLE_PROGRAM,
  accounts: [
    { address: table, writable: true },
    { address: authority, signer: true },
    { address: authority, signer: true, writable: true },
    { address: SYSTEM_PROGRAM },
  ],
  data: concatBytes(le(2n, 4), le(BigInt(addresses.length), 8), ...addresses.map(keyBytes)),
});
