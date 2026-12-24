import { DIVERSIFIER_BYTES } from '@moor/circuits';
import { encodeAddress, newPaymentAddress, type ViewingKeys } from '@moor/shielded';
import { concat, hexToBytes, keccak256, toHex } from 'viem';

/**
 * The one receiving address of a wallet on a chain, the same in every browser. Its diversifier is a domain-separated
 * hash of the outgoing viewing key, so nothing has to be stored and the address reveals nothing about the keys.
 */
export function mainAddressOf(
  keys: Pick<ViewingKeys, 'chain' | 'ownerKey' | 'ivk' | 'ovk'>,
): string {
  const seed = keccak256(concat([toHex('moor/main-address/v1'), toHex(keys.ovk)]));
  return encodeAddress(newPaymentAddress(keys, hexToBytes(seed).slice(0, DIVERSIFIER_BYTES)));
}
