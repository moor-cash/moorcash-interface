import { concat, keccak256, toHex, type Hex } from 'viem';

/*
 * The key root comes from a wallet signature, and only a wallet that signs the same message the same way every time
 * can rebuild the keys later. One signature opens the private balance. A wallet not known to sign that way
 * (`signsAlike`) is asked for a second one before anything can be paid into the keys, and it has to give the same
 * root. This remembers a tag of a root that passed, so it is asked for once.
 *
 * The tag is a domain-separated hash. It cannot rebuild the root or any key, and those are never stored in the clear.
 * Storage that is blocked or cleared only brings the second signature back.
 */

const STORE_KEY = 'moor.keyRootChecks';
const TAG_DOMAIN = toHex('moor/key-root-check/v2');

const slot = (chainId: bigint | number, account: string) =>
  `${chainId.toString()}:${account.toLowerCase()}`;

export const keyRootTag = (root: Uint8Array): Hex => keccak256(concat([TAG_DOMAIN, toHex(root)]));

/** Covers a browser that blocks storage, for as long as the page is open. */
const checkedHere = new Map<string, Hex>();

function read(): Record<string, Hex> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as unknown;
    return saved && typeof saved === 'object' ? (saved as Record<string, Hex>) : {};
  } catch {
    return {};
  }
}

/** True when the wallet is known to give this root again for this account. */
export function isRootChecked(chainId: bigint | number, account: string, tag: Hex): boolean {
  const key = slot(chainId, account);
  return checkedHere.get(key) === tag || read()[key] === tag;
}

/** Remembers the tag of a root the wallet gave more than once. */
export function rememberRootChecked(chainId: bigint | number, account: string, tag: Hex): void {
  const key = slot(chainId, account);
  checkedHere.set(key, tag);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...read(), [key]: tag }));
  } catch {
    // Without storage a later visit asks for the second signature again.
  }
}
