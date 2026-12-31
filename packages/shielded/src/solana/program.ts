import { sha256 } from '@noble/hashes/sha2';
import { zeroAddress } from 'viem';

import {
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  keyBytes,
  programAddress,
  tokenAccountOf,
} from './address';
import type { SolanaAddress } from './address';
import { concatBytes, u16, u64, u8, word } from './layout';
import type { AccountMeta, Instruction } from './message';
import { KIND, tradedMint } from './payload';
import type { DecodedPayload, Payload, RouteAccount } from './payload';
import type { SolanaRpc } from './rpc';
import { readPool } from './state';
import type { PoolState } from './state';

/** One pool of the program, with everything that never changes about it. */
export interface PoolRef {
  program: SolanaAddress;
  pool: SolanaAddress;
  tree: SolanaAddress;
  feeRecipient: SolanaAddress;
}

/** Everything about a pool that its own account says. The program and the pool's address are the caller's to know. */
export async function loadPool(
  rpc: Pick<SolanaRpc, 'account'>,
  program: SolanaAddress,
  pool: SolanaAddress,
): Promise<{ ref: PoolRef; state: PoolState }> {
  const account = await rpc.account(pool);
  if (!account || account.owner !== program) {
    throw new Error('there is no Moor Pool at this address');
  }
  const state = readPool(account.data);
  return { ref: { program, pool, tree: state.tree, feeRecipient: state.feeRecipient }, state };
}

const TAG = {
  initialize: 0,
  openVault: 1,
  transact: 2,
  transactEnvelope: 3,
  swap: 4,
  swapEnvelope: 5,
  advance: 6,
  writeEnvelope: 7,
  closeEnvelope: 8,
  sweepFees: 9,
} as const;

const read = (address: SolanaAddress): AccountMeta => ({ address });
const write = (address: SolanaAddress): AccountMeta => ({ address, writable: true });
const pays = (address: SolanaAddress): AccountMeta => ({ address, signer: true, writable: true });

export const poolAddress = (program: SolanaAddress, creator: SolanaAddress) =>
  programAddress(program, ['pool', keyBytes(creator)]).address;

/** The addresses a pool's program works with. Each search for a bump takes many hashes, so they are kept. */
export class PoolAccounts {
  readonly events: SolanaAddress;
  readonly scratch: SolanaAddress;
  readonly scratchIn: SolanaAddress;
  readonly scratchOut: SolanaAddress;
  private readonly vaults = new Map<
    SolanaAddress,
    { vault: SolanaAddress; token: SolanaAddress }
  >();

  constructor(readonly ref: PoolRef) {
    const pool = keyBytes(ref.pool);
    const of = (...seeds: (string | Uint8Array)[]) => programAddress(ref.program, seeds).address;
    this.events = of('events');
    this.scratch = of('swap', pool);
    this.scratchIn = of('scratch-in', pool);
    this.scratchOut = of('scratch-out', pool);
  }

  vault(mint: SolanaAddress): { vault: SolanaAddress; token: SolanaAddress } {
    let found = this.vaults.get(mint);
    if (!found) {
      const seeds = [keyBytes(this.ref.pool), keyBytes(mint)] as const;
      found = {
        vault: programAddress(this.ref.program, ['vault', ...seeds]).address,
        token: programAddress(this.ref.program, ['token', ...seeds]).address,
      };
      this.vaults.set(mint, found);
    }
    return found;
  }

  spent(nullifier: bigint): SolanaAddress {
    return programAddress(this.ref.program, ['spent', keyBytes(this.ref.pool), word(nullifier)])
      .address;
  }

  envelope(writer: SolanaAddress, nonce: bigint): SolanaAddress {
    return programAddress(this.ref.program, ['envelope', keyBytes(writer), u64(nonce)]).address;
  }
}

type AnyPayload = Omit<Payload, 'swap'> | DecodedPayload;

/** The accounts `transact` reads, for the transaction `payload` describes. */
export function transactAccounts(
  pool: PoolAccounts,
  submitter: SolanaAddress,
  payload: AnyPayload,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): AccountMeta[] {
  const { program } = pool.ref;
  const accounts = commonAccounts(pool, submitter, payload.nullifiers);
  if (payload.kind === KIND.send) return accounts;
  const { mint, recipient } = payload;
  const none = read(program);
  accounts.push(write(pool.vault(mint).vault), recipient === zeroAddress ? none : write(recipient));
  if (mint === zeroAddress) return accounts;
  const owner = payload.kind === KIND.deposit ? submitter : recipient;
  accounts.push(
    read(mint),
    write(pool.vault(mint).token),
    owner === zeroAddress ? none : write(tokenAccountOf(owner, mint, tokenProgram)),
    read(tokenProgram),
  );
  if (payload.feeFromAmount > 0n) {
    accounts.push(write(tokenAccountOf(submitter, mint, tokenProgram)));
  }
  return accounts;
}

function commonAccounts(
  pool: PoolAccounts,
  submitter: SolanaAddress,
  nullifiers: readonly bigint[],
): AccountMeta[] {
  const { ref } = pool;
  return [
    pays(submitter),
    read(ref.pool),
    write(ref.tree),
    ...nullifiers.map((n) => write(pool.spent(n))),
    write(pool.vault(zeroAddress).vault),
    read(SYSTEM_PROGRAM),
    read(pool.events),
    read(ref.program),
  ];
}

export interface TokenPrograms {
  in?: SolanaAddress;
  out?: SolanaAddress;
}

/** The accounts `swap` reads: the pool's own, then those of the route. */
export function swapAccounts(
  pool: PoolAccounts,
  submitter: SolanaAddress,
  payload: Pick<AnyPayload, 'nullifiers' | 'mint' | 'feeFromAmount'>,
  swap: { mintOut: SolanaAddress; program: SolanaAddress; accounts: readonly RouteAccount[] },
  programs: TokenPrograms = {},
): AccountMeta[] {
  const { program } = pool.ref;
  const side = (
    mint: SolanaAddress,
    tokenProgram: SolanaAddress = TOKEN_PROGRAM,
  ): AccountMeta[] => [
    write(pool.vault(mint).vault),
    read(tradedMint(mint)),
    mint === zeroAddress ? read(program) : write(pool.vault(mint).token),
    read(tokenProgram),
  ];
  return [
    ...commonAccounts(pool, submitter, payload.nullifiers),
    ...side(payload.mint, programs.in),
    ...side(swap.mintOut, programs.out),
    write(pool.scratch),
    write(pool.scratchIn),
    write(pool.scratchOut),
    read(WRAPPED_SOL),
    payload.feeFromAmount > 0n && payload.mint !== zeroAddress
      ? write(tokenAccountOf(submitter, payload.mint, programs.in))
      : read(program),
    read(swap.program),
    // The scratch authority signs inside the program; no transaction could sign for it.
    ...swap.accounts.map((a) => ({ address: a.address, writable: a.writable })),
  ];
}

export function initialize(
  ref: Omit<PoolRef, 'pool'>,
  creator: SolanaAddress,
  limits: { chainId: bigint; maxRelayerFee: bigint; maxRefund: bigint },
): Instruction {
  const pool = poolAddress(ref.program, creator);
  const accounts = new PoolAccounts({ ...ref, pool });
  return {
    program: ref.program,
    accounts: [
      pays(creator),
      write(pool),
      // Its creator has just made it. Unsigned, somebody else could give it to a pool of their own first.
      pays(ref.tree),
      write(accounts.vault(zeroAddress).vault),
      read(ref.feeRecipient),
      read(SYSTEM_PROGRAM),
    ],
    data: concatBytes(
      u8(TAG.initialize),
      u64(limits.chainId),
      u64(limits.maxRelayerFee),
      u64(limits.maxRefund),
    ),
  };
}

/** Bytes of a vault itself, next to the token account it owns. Whoever opens one pays the rent of both. */
export const VAULT_BYTES = 152;

/** Makes a token's vault, which has to be there before the pool takes any of it. Anybody can, once per token. */
export function openVault(
  pool: PoolAccounts,
  payer: SolanaAddress,
  mint: SolanaAddress,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): Instruction {
  const { vault, token } = pool.vault(mint);
  return {
    program: pool.ref.program,
    accounts: [
      pays(payer),
      read(pool.ref.pool),
      read(mint),
      write(vault),
      write(token),
      read(tokenProgram),
      read(SYSTEM_PROGRAM),
    ],
    data: u8(TAG.openVault),
  };
}

/** The payload inside the instruction itself, for a transaction large enough to hold it. */
export const transact = (
  pool: PoolAccounts,
  accounts: readonly AccountMeta[],
  payload: Uint8Array,
  swap = false,
): Instruction => ({
  program: pool.ref.program,
  accounts,
  data: concatBytes(u8(swap ? TAG.swap : TAG.transact), payload),
});

/**
 * The payload from an envelope. Its hash is in the instruction, so whoever signs this agrees to that payload and no
 * other, whatever its writer does afterwards.
 */
export const transactEnvelope = (
  pool: PoolAccounts,
  accounts: readonly AccountMeta[],
  envelope: { address: SolanaAddress; writer: SolanaAddress; payload: Uint8Array },
  swap = false,
): Instruction => ({
  program: pool.ref.program,
  accounts: [write(envelope.address), write(envelope.writer), ...accounts],
  data: concatBytes(u8(swap ? TAG.swapEnvelope : TAG.transactEnvelope), sha256(envelope.payload)),
});

export const advance = (
  pool: { ref: Pick<PoolRef, 'program' | 'tree'> },
  maxHashes: number,
): Instruction => ({
  program: pool.ref.program,
  accounts: [write(pool.ref.tree)],
  data: Uint8Array.of(TAG.advance, maxHashes),
});

export function writeEnvelope(
  pool: PoolAccounts,
  params: {
    writer: SolanaAddress;
    nonce: bigint;
    totalLength: number;
    offset: number;
    bytes: Uint8Array;
  },
): Instruction {
  const { writer, nonce, totalLength, offset, bytes } = params;
  return {
    program: pool.ref.program,
    accounts: [
      pays(writer),
      read(pool.ref.pool),
      write(pool.envelope(writer, nonce)),
      read(SYSTEM_PROGRAM),
    ],
    data: concatBytes(u8(TAG.writeEnvelope), u64(nonce), u16(totalLength), u16(offset), bytes),
  };
}

export const closeEnvelope = (
  pool: PoolAccounts,
  writer: SolanaAddress,
  nonce: bigint,
): Instruction => ({
  program: pool.ref.program,
  accounts: [pays(writer), write(pool.envelope(writer, nonce))],
  data: concatBytes(u8(TAG.closeEnvelope), u64(nonce)),
});

export function sweepFees(
  pool: PoolAccounts,
  mint: SolanaAddress,
  tokenProgram: SolanaAddress = TOKEN_PROGRAM,
): Instruction {
  const { ref } = pool;
  const { vault, token } = pool.vault(mint);
  return {
    program: ref.program,
    accounts: [
      read(ref.pool),
      write(vault),
      write(ref.feeRecipient),
      read(SYSTEM_PROGRAM),
      ...(mint === zeroAddress
        ? []
        : [
            read(mint),
            write(token),
            write(tokenAccountOf(ref.feeRecipient, mint, tokenProgram)),
            read(tokenProgram),
          ]),
    ],
    data: u8(TAG.sweepFees),
  };
}
