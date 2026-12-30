import { sha256 } from 'viem';

import { ASSOCIATED_TOKEN_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, tokenAccountOf } from './address';
import type { SolanaAddress } from './address';
import { Reader, address, concatBytes, u64, u8 } from './layout';
import type { Instruction } from './message';

const utf8 = (text: string) => new TextEncoder().encode(text);

/** Bytes of a plain token account, for its rent. */
export const TOKEN_ACCOUNT_BYTES = 165;
/** Bytes of a plain mint, for its rent. */
export const MINT_BYTES = 82;

/** Makes the account a wallet keeps a token in, or does nothing when it is there. */
export const createTokenAccount = (
  payer: SolanaAddress,
  owner: SolanaAddress,
  mint: SolanaAddress,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): Instruction => ({
  program: ASSOCIATED_TOKEN_PROGRAM,
  accounts: [
    { address: payer, signer: true, writable: true },
    { address: tokenAccountOf(owner, mint, tokenProgram), writable: true },
    { address: owner },
    { address: mint },
    { address: SYSTEM_PROGRAM },
    { address: tokenProgram },
  ],
  data: u8(1),
});

export const transferSol = (
  from: SolanaAddress,
  to: SolanaAddress,
  lamports: bigint,
): Instruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [
    { address: from, signer: true, writable: true },
    { address: to, writable: true },
  ],
  data: concatBytes(Uint8Array.of(2, 0, 0, 0), u64(lamports)),
});

export const createAccount = (
  payer: SolanaAddress,
  account: SolanaAddress,
  lamports: bigint,
  bytes: number,
  owner: SolanaAddress,
): Instruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [
    { address: payer, signer: true, writable: true },
    { address: account, signer: true, writable: true },
  ],
  data: concatBytes(new Uint8Array(4), u64(lamports), u64(BigInt(bytes)), address(owner)),
});

/** The address of an account made in the name of `base`, which needs no key of its own. */
export const seededAddress = (
  base: SolanaAddress,
  seed: string,
  owner: SolanaAddress,
): SolanaAddress => sha256(concatBytes(address(base), utf8(seed), address(owner)));

/** Makes that account. `base` pays for it. */
export const createSeededAccount = (
  base: SolanaAddress,
  seed: string,
  lamports: bigint,
  bytes: number,
  owner: SolanaAddress,
): Instruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [
    { address: base, signer: true, writable: true },
    { address: seededAddress(base, seed, owner), writable: true },
  ],
  data: concatBytes(
    Uint8Array.of(3, 0, 0, 0),
    address(base),
    u64(BigInt(utf8(seed).length)),
    utf8(seed),
    u64(lamports),
    u64(BigInt(bytes)),
    address(owner),
  ),
});

/** Turns an account of the token program into one for `mint` that `owner` can spend from. */
export const initializeTokenAccount = (
  account: SolanaAddress,
  mint: SolanaAddress,
  owner: SolanaAddress,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): Instruction => ({
  program: tokenProgram,
  accounts: [{ address: account, writable: true }, { address: mint }],
  data: concatBytes(u8(18), address(owner)),
});

export interface MintState {
  supply: bigint;
  decimals: number;
}

/** The start of a mint account, which both token programs lay out alike. */
export function readMint(data: Uint8Array): MintState {
  const from = new Reader(data).skip(36);
  return { supply: from.u64(), decimals: from.u8() };
}

/** The balance in a token account, which both token programs keep in the same place. */
export const readTokenAmount = (data: Uint8Array): bigint => new Reader(data).skip(64).u64();
