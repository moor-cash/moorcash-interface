import { isAddressEqual, recoverMessageAddress } from 'viem';
import type { Address, Hex } from 'viem';

import { toHex } from './bytes';
import { LIST_VERSION } from './pool-list';

/** The first groups of a pool's short list. */
export interface StatedList {
  chain: number;
  pool: Address;
  groups: number;
  digest: Uint8Array;
}

/** What the list's second builder signs with its wallet once it has made the same groups itself (ADR-0071). */
export const listStatement = ({ chain, pool, groups, digest }: StatedList): string =>
  [
    'Moor short list',
    `Version: ${LIST_VERSION}`,
    `Chain: ${chain}`,
    `Pool: ${pool.toLowerCase()}`,
    `Groups: ${groups}`,
    `Digest: ${toHex(digest)}`,
  ].join('\n');

export async function isStatedBy(
  list: StatedList,
  signature: Hex,
  signer: Address,
): Promise<boolean> {
  try {
    const message = listStatement(list);
    return isAddressEqual(await recoverMessageAddress({ message, signature }), signer);
  } catch {
    return false;
  }
}
