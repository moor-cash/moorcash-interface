import {
  CHAIN_FAMILY_SOLANA,
  assetIdOf,
  extDataHash,
  solanaExtDataHash,
  solanaSwapDataHash,
  swapDataHash,
} from '@moor/circuits';
import type { ExtData, SwapData } from '@moor/circuits';
import { moorPoolAbi } from '@moor/contracts';
import {
  InvalidAddressError,
  encodeFunctionData,
  getAddress,
  hexToBytes,
  isAddress,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';

import { toHex } from './bytes';
import type { ChainRef } from './chain';
import { encodeProof } from './proof';
import type { Groth16Proof } from './proof';
import { keyBytes, solanaAddress } from './solana/address';
import { KIND, compressProof, decodeRoute, encodePayload } from './solana/payload';

/** Everything a pool is told about one transaction, before it is put in the words of its chain. */
export interface PoolCall {
  proof: Groth16Proof;
  root: bigint;
  nullifiers: readonly bigint[];
  commitments: readonly bigint[];
  assocRoot: bigint;
  ext: ExtData;
  ciphertexts: readonly Uint8Array[];
  swap?: { data: SwapData; surplusCiphertext: Uint8Array };
}

/** What differs between the pools of two kinds of chain: addresses, what the proof binds, and the call itself. */
export interface Dialect {
  /** `text` in the one spelling addresses are compared in. Throws when it is no address of this kind of chain. */
  address(text: string): Address;
  /** As `address`, for one that is paid for good: capitals that do not add up mean a wrong letter, and it throws. */
  recipient(text: string): Address;
  toInt(address: Address): bigint;
  fromInt(value: bigint): Address;
  assetId(chain: ChainRef, token: Address): bigint;
  extDataHash(ext: ExtData): bigint;
  swapDataHash(data: SwapData): bigint;
  /** Calldata of Pool.transact or Pool.swap; on Solana the program's payload. */
  encode(call: PoolCall): Hex;
}

const word = (value: bigint): Hex => `0x${value.toString(16).padStart(64, '0')}`;

const evm: Dialect = {
  address: (text) => getAddress(text),
  recipient(text) {
    if (!isAddress(text)) throw new InvalidAddressError({ address: text });
    return getAddress(text);
  },
  toInt: (address) => BigInt(getAddress(address)),
  fromInt: (value) => getAddress(`0x${value.toString(16).padStart(40, '0')}`),
  assetId: (chain, token) =>
    assetIdOf(chain.chainFamily, chain.chainId, hexToBytes(getAddress(token))),
  extDataHash,
  swapDataHash,
  encode({ proof, root, nullifiers, commitments, assocRoot, ext, ciphertexts, swap }) {
    const txn = {
      proof: encodeProof(proof),
      root,
      nullifiers: nullifiers as [bigint, bigint, bigint],
      commitments: commitments as [bigint, bigint, bigint, bigint, bigint],
      assocRoot,
    };
    const extArg = {
      recipient: evm.fromInt(ext.recipient),
      relayer: evm.fromInt(ext.relayer),
      extAmount: ext.extAmount,
      relayerFee: ext.relayerFee,
      refund: ext.refund,
      moorFee: ext.moorFee,
      deadline: ext.deadline,
      token: evm.fromInt(ext.token),
      ciphertextHashes: ext.ciphertextHashes.map(word) as unknown as [Hex, Hex, Hex, Hex, Hex],
      swapDataHash: word(ext.swapDataHash),
    };
    const ciphertextArgs = ciphertexts.map(toHex) as [Hex, Hex, Hex, Hex, Hex];
    if (!swap) {
      return encodeFunctionData({
        abi: moorPoolAbi,
        functionName: 'transact',
        args: [txn, extArg, ciphertextArgs],
      });
    }
    return encodeFunctionData({
      abi: moorPoolAbi,
      functionName: 'swap',
      args: [
        txn,
        extArg,
        {
          tokenOut: evm.fromInt(swap.data.tokenOut),
          minOut: swap.data.minOut,
          path: toHex(swap.data.path),
          surplusP: swap.data.surplusP,
          surplusCiphertextHash: word(swap.data.surplusCiphertextHash),
        },
        ciphertextArgs,
        toHex(swap.surplusCiphertext),
      ],
    });
  },
};

const solana: Dialect = {
  address: solanaAddress,
  recipient: solanaAddress,
  toInt: (address) => BigInt(address),
  fromInt: (value) => (value === 0n ? zeroAddress : word(value)),
  assetId: (chain, token) => assetIdOf(chain.chainFamily, chain.chainId, keyBytes(token)),
  extDataHash: solanaExtDataHash,
  swapDataHash: solanaSwapDataHash,
  encode({ proof, root, nullifiers, commitments, assocRoot, ext, ciphertexts, swap }) {
    const kind = swap
      ? KIND.swap
      : ext.extAmount > 0n
        ? KIND.deposit
        : ext.extAmount < 0n
          ? KIND.withdraw
          : KIND.send;
    return toHex(
      encodePayload({
        proof: compressProof(proof),
        root,
        nullifiers,
        commitments,
        assocRoot,
        recipient: solana.fromInt(ext.recipient),
        mint: solana.fromInt(ext.token),
        kind,
        bound: ext.relayer !== 0n,
        amount: ext.extAmount < 0n ? -ext.extAmount : ext.extAmount,
        relayerFee: ext.relayerFee,
        refund: ext.refund,
        moorFee: ext.moorFee,
        deadline: ext.deadline,
        feeFromAmount: ext.feeFromAmount ?? 0n,
        ciphertexts,
        ...(swap && {
          swap: {
            mintOut: solana.fromInt(swap.data.tokenOut),
            minOut: swap.data.minOut,
            surplusP: swap.data.surplusP,
            surplusCiphertext: swap.surplusCiphertext,
            route: decodeRoute(swap.data.path),
          },
        }),
      }),
    );
  },
};

export const dialectOf = (chain: ChainRef): Dialect =>
  chain.chainFamily === CHAIN_FAMILY_SOLANA ? solana : evm;

/** asset_id of a token on the pool's chain; the zero address is the native coin (Pool.assetId). */
export const tokenAssetId = (chain: ChainRef, token: Address): bigint =>
  dialectOf(chain).assetId(chain, token);
