import { bigIntToBytesBE, bigIntToBytesLE, bytesToBigIntLE, prf } from '@moor/circuits';
import type { SpendingKey } from '@moor/circuits';
import { ed25519 } from '@noble/curves/ed25519';
import { secp256k1 } from '@noble/curves/secp256k1';
import { randomBytes } from '@noble/hashes/utils';
import { getAddress, getContractAddress, pad, size, zeroHash } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import type { Address, Hex } from 'viem';

import { concatBytes, fromHex, toHex } from './bytes';
import { MEMO_BYTES } from './encryption';
import { cloneAddress } from './fee-terms';
import type { SolanaKey } from './solana-orders';

/** The end of a crossing an account stands at: where the money leaves a Pool, or where the bridge brings it. */
export type CrossingSide = 'departure' | 'arrival';

/** A swap to another chain, as its withdrawal's memos name it. */
export interface NotedCrossing {
  /** MoorAccounts, which has the same address on every EVM chain (ADR-0072). */
  contract: Address;
  /** Where the money goes, by the chain id a MOOR address carries: Solana has Moor's own number. */
  toChain: number;
  /** What arrives: a mint, or an EVM token's address with zeros before it. */
  takeToken: Hex;
  /** Who gets it, written like `takeToken`; all zeros for this account's own private balance there. */
  receiver: Hex;
  /** Fresh for every attempt. With the spending key it gives every key of the crossing. */
  salt: Hex;
}

const WORD_BYTES = 32;
const ADDRESS_BYTES = 20;
const CHAIN_BYTES = 6;

export const newCrossing = (
  params: Omit<NotedCrossing, 'salt' | 'receiver'> & Partial<Pick<NotedCrossing, 'receiver'>>,
): NotedCrossing => ({ receiver: zeroHash, ...params, salt: toHex(randomBytes(WORD_BYTES)) });

/** Whoever holds one of these moves what waits at its account, so none of them can come from the viewing keys. */
const crossingSeed = (
  spending: Pick<SpendingKey, 'ask'>,
  salt: Hex,
  side: CrossingSide,
  curve: 'evm' | 'solana',
) =>
  prf(
    `MOOR/v1/kdf/crossing-${side}-${curve}`,
    concatBytes(bigIntToBytesLE(spending.ask, WORD_BYTES), fromHex(salt)),
  );

/** The key an account on an EVM chain obeys. */
export function crossingKey(
  spending: Pick<SpendingKey, 'ask'>,
  salt: Hex,
  side: CrossingSide,
): { secret: Hex; address: Address } {
  const seed = bytesToBigIntLE(crossingSeed(spending, salt, side, 'evm'));
  const secret = toHex(bigIntToBytesBE((seed % (secp256k1.CURVE.n - 1n)) + 1n, WORD_BYTES));
  return { secret, address: privateKeyToAddress(secret) };
}

/** On Solana the key is the account itself. */
export function crossingSolanaKey(
  spending: Pick<SpendingKey, 'ask'>,
  salt: Hex,
  side: CrossingSide,
): { secret: Uint8Array; key: SolanaKey } {
  const secret = crossingSeed(spending, salt, side, 'solana').slice(0, WORD_BYTES);
  return { secret, key: toHex(ed25519.getPublicKey(secret)) };
}

/**
 * keccak256 of the creation code of MoorAccount, the code every account shares. MoorAccounts deploys it with CREATE2
 * under a salt of zero. It changes with every byte of the contract's source, comments included.
 */
const ACCOUNT_CODE_HASH = '0x3e802f666b6eb77f3fd6c8c5ccb694e5e1610b9b425d46f2721245ceba261f25';

/** The one-time account of an EVM key, worked out here for the reason feeAccountAddress gives. */
export const accountOf = (contract: Address, key: Address): Address =>
  cloneAddress(
    {
      address: contract,
      accountImplementation: getContractAddress({
        opcode: 'CREATE2',
        from: contract,
        salt: zeroHash,
        bytecodeHash: ACCOUNT_CODE_HASH,
      }),
    },
    pad(key),
  );

export const crossingAccount = (
  contract: Address,
  spending: Pick<SpendingKey, 'ask'>,
  salt: Hex,
  side: CrossingSide,
): Address => accountOf(contract, crossingKey(spending, salt, side).address);

/**
 * A crossing as its withdrawal carries it, in the memos of the notes it makes, as withdrawal-memo.ts does.
 *
 * Each memo is TAG || index << 4 | count || part. The parts joined are:
 *   contract 20 || toChain 6 (BE) || takeToken 32 || receiver 32 || salt 32
 */
const TAG = 0xf3;
const PART_BYTES = MEMO_BYTES - 2;
const WHOLE_BYTES = ADDRESS_BYTES + CHAIN_BYTES + 3 * WORD_BYTES;
const COUNT = Math.ceil(WHOLE_BYTES / PART_BYTES);

export function crossingMemos(crossing: NotedCrossing): Uint8Array[] {
  const { contract, toChain, takeToken, receiver, salt } = crossing;
  if (!Number.isSafeInteger(toChain) || toChain <= 0 || toChain >= 2 ** (8 * CHAIN_BYTES)) {
    throw new RangeError('a crossing needs the chain it goes to');
  }
  if ([takeToken, receiver, salt].some((word) => size(word) !== WORD_BYTES)) {
    throw new RangeError('a crossing names its token and its receiver in 32 bytes each');
  }
  const whole = concatBytes(
    fromHex(contract),
    bigIntToBytesBE(BigInt(toChain), CHAIN_BYTES),
    fromHex(takeToken),
    fromHex(receiver),
    fromHex(salt),
  );
  return Array.from({ length: COUNT }, (_, i) =>
    concatBytes(
      Uint8Array.of(TAG, (i << 4) | COUNT),
      whole.subarray(i * PART_BYTES, (i + 1) * PART_BYTES),
    ),
  );
}

/** The crossing the memos of one transaction's own notes describe; undefined when they describe none. */
export function parseCrossingMemos(memos: readonly Uint8Array[]): NotedCrossing | undefined {
  const parts = memos.filter((m) => m.length === MEMO_BYTES && m[0] === TAG);
  parts.sort((a, b) => a[1]! - b[1]!);
  if (parts.length !== COUNT || parts.some((part, i) => part[1] !== ((i << 4) | COUNT))) {
    return undefined;
  }
  const whole = concatBytes(...parts.map((part) => part.subarray(2)));
  let offset = 0;
  const take = (n: number) => toHex(whole.subarray(offset, (offset += n)));
  return {
    contract: getAddress(take(ADDRESS_BYTES)),
    toChain: Number(take(CHAIN_BYTES)),
    takeToken: take(WORD_BYTES),
    receiver: take(WORD_BYTES),
    salt: take(WORD_BYTES),
  };
}
