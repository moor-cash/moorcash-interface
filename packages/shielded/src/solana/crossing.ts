import { ed25519 } from '@noble/curves/ed25519';
import { zeroAddress } from 'viem';

import { toHex } from '../bytes';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  tokenAccountOf,
} from './address';
import type { SolanaAddress } from './address';
import { concatBytes, u64, u8 } from './layout';
import {
  isLarge,
  LEGACY_TRANSACTION_BYTES,
  accountKeys,
  largeMessage,
  legacyMessage,
  signedTransaction,
  transactionBytes,
} from './message';
import type { Instruction, MessageParams } from './message';
import { advanceNonce } from './nonce';
import type { Nonce } from './nonce';
import type { SwapRoute } from './payload';
import { createTokenAccount, transferSol } from './tokens';

/**
 * What a one-time key does on Solana in a swap between chains (ADR-0072 C8). The key holds the money and signs for it;
 * somebody else pays the network and the accounts, and gets that back with a fee in the same transaction. Each of these
 * is made when the money is there, so its amounts are exact and nothing stays behind.
 */
export interface KeyToken {
  /** The zero address is SOL. */
  mint: SolanaAddress;
  decimals: number;
  program?: SolanaAddress;
}

interface KeyPays {
  key: SolanaAddress;
  payer: SolanaAddress;
  /** What the payer gets, in the coin the key holds at the end. */
  fee: bigint;
}

const TAG = { close: 9, transferChecked: 12, sync: 17 } as const;
const EMPTY_SIGNATURE = new Uint8Array(64);
const isSol = (token: KeyToken) => token.mint === zeroAddress;
const programOf = ({ program = TOKEN_PROGRAM }: KeyToken) => program;
const accountOf = (owner: SolanaAddress, token: KeyToken) =>
  tokenAccountOf(owner, token.mint, programOf(token));

const transferToken = (
  token: KeyToken,
  from: SolanaAddress,
  to: SolanaAddress,
  amount: bigint,
): Instruction => ({
  program: programOf(token),
  accounts: [
    { address: accountOf(from, token), writable: true },
    { address: token.mint },
    { address: accountOf(to, token), writable: true },
    { address: from, signer: true },
  ],
  data: concatBytes(u8(TAG.transferChecked), u64(amount), u8(token.decimals)),
});

/**
 * Hands the deposit of an emptied account to the payer. An account of the newer token program can hold fees of its token's
 * that stop it from closing, so those stay.
 */
const closeAccount = (key: SolanaAddress, payer: SolanaAddress, token: KeyToken): Instruction[] =>
  programOf(token) === TOKEN_PROGRAM
    ? [
        {
          program: TOKEN_PROGRAM,
          accounts: [
            { address: accountOf(key, token), writable: true },
            { address: payer, writable: true },
            { address: key, signer: true },
          ],
          data: u8(TAG.close),
        },
      ]
    : [];

const assertLeft = (held: bigint, fee: bigint) => {
  if (fee >= held) throw new Error('the fee leaves nothing of it');
};

/**
 * Sells all the key holds of `token` for the coin a bridge takes, `into`. The route names no least amount, because it is
 * also used by the Pool, which checks that itself. Here a transfer of it to the key's own account does: it moves nothing,
 * and fails when less is there.
 */
export function saleInstructions({
  key,
  payer,
  fee,
  token,
  amount,
  into,
  minimum,
  route,
  middle,
}: KeyPays & {
  token: KeyToken;
  amount: bigint;
  into: KeyToken;
  minimum: bigint;
  route: SwapRoute;
  /** The coin between two pools, for which the key needs an account. */
  middle?: SolanaAddress;
}): Instruction[] {
  assertLeft(minimum, fee);
  const sold = isSol(token) ? { mint: WRAPPED_SOL, decimals: token.decimals } : token;
  const between = middle && { mint: middle, decimals: 0 };
  const open = ({ mint, program }: KeyToken) => createTokenAccount(payer, key, mint, program);
  return [
    open(into),
    ...(between ? [open(between)] : []),
    ...(isSol(token)
      ? [
          open(sold),
          transferSol(key, accountOf(key, sold), amount),
          {
            program: TOKEN_PROGRAM,
            accounts: [{ address: accountOf(key, sold), writable: true }],
            data: u8(TAG.sync),
          },
        ]
      : []),
    { program: route.program, accounts: route.accounts, data: route.data },
    transferToken(into, key, key, minimum),
    transferToken(into, key, payer, fee),
    ...closeAccount(key, payer, sold),
    ...(between ? closeAccount(key, payer, between) : []),
  ];
}

/** Hands a bridge all the key holds less the fee. `order` is made for exactly that amount. */
export function orderInstructions({
  key,
  payer,
  fee,
  token,
  held,
  order,
}: KeyPays & { token: KeyToken; held: bigint; order: readonly Instruction[] }): Instruction[] {
  assertLeft(held, fee);
  return [transferToken(token, key, payer, fee), ...order, ...closeAccount(key, payer, token)];
}

/**
 * Puts what arrived into the private balance. The key is who deposits, so the Pool takes the SOL for its accounts from it:
 * lent by the payer for a token, and out of the amount for SOL.
 */
export function depositInstructions({
  key,
  payer,
  fee,
  token,
  held,
  lent,
  spent,
  before = [],
  deposit,
  mayHoldMore = false,
}: KeyPays & {
  token: KeyToken;
  held: bigint;
  lent: bigint;
  /** The SOL the deposit takes from the key, in all. */
  spent: bigint;
  /** What the key has to do first, as opening the Pool's vault for a token it never had. */
  before?: readonly Instruction[];
  /** For all the key holds less the fee, and for SOL less the accounts too. */
  deposit: Instruction;
  /** Set when `held` is the least there will be. An account with anything left in it cannot be closed. */
  mayHoldMore?: boolean;
}): Instruction[] {
  assertLeft(held, fee);
  const sol = isSol(token);
  const rest = (sol ? held : 0n) + lent - spent;
  if (rest < (sol ? fee : 0n)) throw new Error('the payer would lose SOL by it');
  return [
    ...(lent > 0n ? [transferSol(payer, key, lent)] : []),
    ...(sol ? [] : [transferToken(token, key, payer, fee)]),
    ...before,
    deposit,
    ...(rest > 0n ? [transferSol(key, payer, rest)] : []),
    ...(sol || mayHoldMore ? [] : closeAccount(key, payer, token)),
  ];
}

const SYSTEM_TRANSFER = 2;
const SIGNATURE_LAMPORTS = 5_000n;
const SIGNERS = 2n;

/**
 * What a transaction of these costs its payer before the fee in it, in lamports: what a relayer asks its price for. Every
 * account it is named to pay for counts as one that has to be made, as it does for the relayer.
 */
export function payersCost({
  instructions,
  payer,
  rent,
  priorityFee,
}: {
  instructions: readonly Instruction[];
  payer: SolanaAddress;
  /** Of a token account. */
  rent: bigint;
  priorityFee: bigint;
}): bigint {
  let accounts = 0n;
  let loan = 0n;
  for (const { program, accounts: named, data } of instructions) {
    const isPayer = (at: number) => named[at]?.address === payer;
    if (program === ASSOCIATED_TOKEN_PROGRAM && isPayer(0)) accounts += 1n;
    if (program === TOKEN_PROGRAM && data[0] === TAG.close && isPayer(1)) accounts -= 1n;
    if (program === SYSTEM_PROGRAM && data[0] === SYSTEM_TRANSFER) {
      const amount = new DataView(data.buffer, data.byteOffset).getBigUint64(4, true);
      if (isPayer(0)) loan += amount;
      if (isPayer(1)) loan -= amount;
    }
  }
  return SIGNERS * SIGNATURE_LAMPORTS + priorityFee + accounts * rent + (loan > 0n ? loan : 0n);
}

/**
 * The transaction with the key's signature in it and room for the payer's. It names the payer, its blockhash and its
 * limits, so the payer can only sign it or leave it.
 */
export function sponsoredTransaction({
  secret,
  ...params
}: MessageParams & { secret: Uint8Array }): Uint8Array {
  const small = legacyMessage(params);
  const fits = transactionBytes(small) <= LEGACY_TRANSACTION_BYTES;
  return signedByKey(fits ? small : largeMessage(params), secret);
}

/**
 * The same, good until the payer sends it: it names the value of a nonce account of the payer's, and no recent block.
 * Always in the large format. The small one has its limits among the instructions, before the one that has to be first.
 */
export function keptTransaction({
  secret,
  nonce: { nonce, value },
  ...params
}: Omit<MessageParams, 'blockhash'> & { secret: Uint8Array; nonce: Nonce }): Uint8Array {
  const instructions = [advanceNonce(nonce, params.payer), ...params.instructions];
  return signedByKey(largeMessage({ ...params, instructions, blockhash: value }), secret);
}

function signedByKey(message: Uint8Array, secret: Uint8Array): Uint8Array {
  const unsigned = signedTransaction(message, [EMPTY_SIGNATURE, EMPTY_SIGNATURE]);
  const key = toHex(ed25519.getPublicKey(secret));
  // A large message counts its signers in its second byte.
  const signers = isLarge(message) ? message[1] : message[0];
  if (signers !== 2 || accountKeys(unsigned)[1] !== key) {
    throw new Error('the transaction is signed by its key and its payer, and by nobody else');
  }
  return signedTransaction(message, [EMPTY_SIGNATURE, ed25519.sign(message, secret)]);
}
