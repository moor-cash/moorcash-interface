import { keccak_256 } from '@noble/hashes/sha3';
import { sha256 } from '@noble/hashes/sha2';

import type { ExtData } from './ext-data';
import { BLS12_381_R } from './field';
import { bigIntToBytesBE, bytesToBigIntBE } from './note';
import type { SwapData } from './swap-data';

const WORD_BOUND = 1n << 256n;
const U64_BOUND = 1n << 64n;

function word(value: bigint, bound: bigint, name: string): Uint8Array {
  if (value < 0n || value >= bound) throw new RangeError(`${name} out of range`);
  return bigIntToBytesBE(value, 32);
}

function joined(words: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(32 * words.length);
  words.forEach((w, i) => out.set(w, 32 * i));
  return out;
}

/**
 * What a proof for the Solana Pool binds: the words of `ExtData` in the same order, with 32-byte addresses and amounts of
 * 64 bits, and one more at the end, the part of the amount that goes to whoever submits the transaction.
 */
export function encodeSolanaExtData(ext: ExtData): Uint8Array {
  const amount = ext.extAmount < 0n ? -ext.extAmount : ext.extAmount;
  if (amount >= U64_BOUND) throw new RangeError('extAmount does not fit in 64 bits');
  return joined([
    word(ext.recipient, WORD_BOUND, 'recipient'),
    word(ext.relayer, WORD_BOUND, 'relayer'),
    bigIntToBytesBE(ext.extAmount < 0n ? ext.extAmount + WORD_BOUND : ext.extAmount, 32),
    word(ext.relayerFee, U64_BOUND, 'relayerFee'),
    word(ext.refund, U64_BOUND, 'refund'),
    word(ext.moorFee, U64_BOUND, 'moorFee'),
    word(ext.deadline, U64_BOUND, 'deadline'),
    word(ext.token, WORD_BOUND, 'token'),
    ...ext.ciphertextHashes.map((h, i) => word(h, WORD_BOUND, `ciphertextHashes[${i}]`)),
    word(ext.swapDataHash, WORD_BOUND, 'swapDataHash'),
    word(ext.feeFromAmount ?? 0n, U64_BOUND, 'feeFromAmount'),
  ]);
}

export function solanaExtDataHash(ext: ExtData): bigint {
  return bytesToBigIntBE(keccak_256(encodeSolanaExtData(ext))) % BLS12_381_R;
}

/** As `swapDataHash`; `path` holds the whole call the swap makes (its program, accounts and data), which goes in as a hash. */
export function solanaSwapDataHash(data: SwapData): bigint {
  return bytesToBigIntBE(
    keccak_256(
      joined([
        word(data.tokenOut, WORD_BOUND, 'tokenOut'),
        word(data.minOut, U64_BOUND, 'minOut'),
        word(data.surplusP, WORD_BOUND, 'surplusP'),
        word(data.surplusCiphertextHash, WORD_BOUND, 'surplusCiphertextHash'),
        sha256(data.path),
      ]),
    ),
  );
}
