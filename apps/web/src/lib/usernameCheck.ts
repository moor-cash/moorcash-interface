import { decodeAddress, evmChain } from '@moor/shielded';
import {
  usernameOf,
  usernameTag,
  usernameWork,
  usernameWorkHour,
  type UsernameRecord,
} from '@moor/shielded/username';

/** The part of usernames that needs the engine's curve code, loaded on its own the first time a name is looked up. */

export type AddressKind = 'typo' | 'elsewhere' | 'here';

/** Whether `address` is whole, and belongs to this chain rather than another one Moor runs on. */
export function addressKind(address: string, chainId: number): AddressKind {
  try {
    return decodeAddress(address).chain.chainId === BigInt(chainId) ? 'here' : 'elsewhere';
  } catch {
    return 'typo';
  }
}

export const nameOf = (records: UsernameRecord[], address: string, chainId: number) =>
  usernameOf(records, address, evmChain(chainId));

export const tagOf = usernameTag;

/** About 10 ms on a computer and 50 on a phone, so the page keeps moving while it looks. */
const SLICE = 2_000;

/** The computing a sign-up asks for (ADR-0059 U8), in slices with a pause after each. */
export async function workFor(name: string, address: string, bits: number): Promise<string> {
  const job = { name, tag: usernameTag(address), hour: usernameWorkHour(Date.now()), bits };
  for (let from = 0; ; from += SLICE) {
    const nonce = usernameWork(job, from, SLICE);
    if (nonce) return nonce;
    await new Promise((resolve) => setTimeout(resolve));
  }
}
