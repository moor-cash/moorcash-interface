import { decodeFunctionData, hexToBytes } from 'viem';

import { moorPoolAbi } from '@moor/contracts';

import type { PreparedTransaction } from '../src/index';

/** The five ciphertexts a transaction would publish. */
export function ciphertextsOf(tx: PreparedTransaction): Uint8Array[] {
  const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: tx.data });
  const ciphertexts =
    functionName === 'swap' ? args[3] : functionName === 'transact' ? args[2] : [];
  return ciphertexts.map((c) => hexToBytes(c));
}
