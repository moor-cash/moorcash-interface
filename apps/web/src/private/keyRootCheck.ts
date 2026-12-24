import { concat, keccak256, toHex, type Hex } from 'viem';

/*
 * The key root comes from a wallet signature, and only a wallet that signs the same message the same way every time
 * can rebuild the keys later. The first sign-in on a device asks for the signature twice to prove that. Once it has,
 * this remembers a tag of the signature, so later sign-ins can ask once: a matching signature is the same one again.
 *
 * The tag is a domain-separated hash. It cannot rebuild the key root or any key, and the keys themselves are never
 * stored. Storage that is blocked or cleared only brings the second signature back.
 */

const STORE_KEY = 'moor.keyRootChecks';
const TAG_DOMAIN = toHex('moor/key-root-check/v1');

const slot = (chainId: bigint | number, account: string) =>
  `${chainId.toString()}:${account.toLowerCase()}`;

export const keyRootTag = (signature: Hex): Hex => keccak256(concat([TAG_DOMAIN, signature]));

function read(): Record<string, Hex> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as unknown;
    return saved && typeof saved === 'object' ? (saved as Record<string, Hex>) : {};
  } catch {
    return {};
  }
}

/** True when this signature is the one already checked twice for this account on this chain. */
export function signedBefore(chainId: bigint | number, account: string, signature: Hex): boolean {
  return read()[slot(chainId, account)] === keyRootTag(signature);
}

/** Remembers a signature that passed the two-signature check. */
export function rememberChecked(chainId: bigint | number, account: string, signature: Hex): void {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({ ...read(), [slot(chainId, account)]: keyRootTag(signature) }),
    );
  } catch {
    // Without storage the next sign-in simply asks twice again.
  }
}
