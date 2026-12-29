import { useSyncExternalStore } from 'react';
import { erc20Abi, getAddress, type Address, type PublicClient } from 'viem';
import { CHAINS } from './chains';
import type { ChainId } from './market';

/**
 * Tokens beyond a chain's listed ones (ADR-0047): any ERC-20 the user adds by address, and every token that already
 * has a reserve in the pool. Their names come from the token contract itself, which anyone can set to anything, so each
 * gets a label that cannot pass for a listed token: its symbol, a middle dot and the first four hex digits of its
 * address ("AAPL·aF3D"). Kept per chain in localStorage; nothing here leaves the browser.
 */
export type CustomToken = {
  /** The unique label the app uses as the token's key everywhere. */
  label: string;
  /** The symbol and name the contract reports, cleaned for display. */
  symbol: string;
  name: string;
  address: Address;
  /** Base-unit decimals, from the contract. */
  decimals: number;
};

const KEY = 'moor:custom-tokens:v1';

type Saved = Partial<Record<ChainId, CustomToken[]>>;

const KNOWN: readonly string[] = [...CHAINS.map(({ id }) => id), 'local'];

let saved: Saved = load();
const listeners = new Set<() => void>();

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object') return {};
    const out: Saved = {};
    for (const [chain, list] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(list) || !KNOWN.includes(chain)) continue;
      out[chain as ChainId] = list.filter(isCustomToken);
    }
    return out;
  } catch {
    return {};
  }
}

function isCustomToken(t: unknown): t is CustomToken {
  const x = t as CustomToken;
  return (
    !!x &&
    typeof x.label === 'string' &&
    typeof x.symbol === 'string' &&
    typeof x.name === 'string' &&
    typeof x.address === 'string' &&
    /^0x[0-9a-fA-F]{40}$/.test(x.address) &&
    Number.isInteger(x.decimals) &&
    x.decimals >= 0 &&
    x.decimals <= 36
  );
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private browsing or a full quota: the tokens still work for this visit.
  }
  listeners.forEach((l) => l());
}

// One empty list, so useSyncExternalStore sees the same snapshot until something is added.
const NONE: CustomToken[] = [];

export const customTokens = (chain: ChainId): CustomToken[] => saved[chain] ?? NONE;

export const customToken = (label: string): CustomToken | null => {
  for (const list of Object.values(saved)) {
    const found = list?.find((t) => t.label === label);
    if (found) return found;
  }
  return null;
};

export const customTokenAt = (chain: ChainId, address: string): CustomToken | null =>
  customTokens(chain).find((t) => t.address.toLowerCase() === address.toLowerCase()) ?? null;

/** Adds the token unless its address is already there; returns the stored entry either way. */
export function addCustomToken(chain: ChainId, token: CustomToken): CustomToken {
  const existing = customTokenAt(chain, token.address);
  if (existing) return existing;
  saved = { ...saved, [chain]: [...customTokens(chain), token] };
  persist();
  return token;
}

export function removeCustomToken(chain: ChainId, address: string) {
  saved = {
    ...saved,
    [chain]: customTokens(chain).filter((t) => t.address.toLowerCase() !== address.toLowerCase()),
  };
  persist();
}

export function useCustomTokens(chain: ChainId): CustomToken[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => customTokens(chain),
  );
}

/** Letters and digits only, at most ten, so a contract cannot put spaces, look-alike punctuation or a novel on screen. */
export function cleanSymbol(raw: string): string {
  const text = raw
    .normalize('NFKC')
    .replace(/[^0-9A-Za-z]/g, '')
    .slice(0, 10);
  return text || 'TOKEN';
}

const cleanName = (raw: string) =>
  raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} .,&()-]/gu, '')
    .trim()
    .slice(0, 40);

export const tokenLabel = (symbol: string, address: string) =>
  `${cleanSymbol(symbol)}·${getAddress(address).slice(2, 6)}`;

/**
 * Reads a token's symbol, name and decimals from the contract through the user's RPC. Throws when the address does
 * not answer like an ERC-20.
 */
export async function readToken(client: PublicClient, address: string): Promise<CustomToken> {
  const token = getAddress(address);
  const [decimals, symbol, name] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    client
      .readContract({ address: token, abi: erc20Abi, functionName: 'symbol' })
      .catch(() => 'TOKEN'),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'name' }).catch(() => ''),
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [token],
    }),
  ]);
  if (!Number.isInteger(decimals) || decimals > 36)
    throw new Error('That contract reports odd decimals.');
  return describeToken({ address: token, symbol, name, decimals });
}

/** A token as the app names it, from what its contract reports. */
export function describeToken(read: {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}): CustomToken {
  const symbol = cleanSymbol(read.symbol);
  return {
    label: tokenLabel(read.symbol, read.address),
    symbol,
    name: cleanName(read.name) || symbol,
    address: getAddress(read.address),
    decimals: read.decimals,
  };
}

/** A token's label without the piece of address that tells it from others of the same symbol. */
export const plainSymbol = (label: string) => label.split('·')[0]!;

const CHECKED_KEY = 'moor:checked-tokens:v1';

const checkedKey = (chain: ChainId, address: string) => `${chain}:${address.toLowerCase()}`;

const checkedTokens = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** Whether the user said not to ask about this unlisted token again on this device. */
export const isChecked = (chain: ChainId, address: string) =>
  checkedTokens().includes(checkedKey(chain, address));

export function rememberChecked(chain: ChainId, address: string) {
  if (isChecked(chain, address)) return;
  try {
    localStorage.setItem(
      CHECKED_KEY,
      JSON.stringify([...checkedTokens(), checkedKey(chain, address)]),
    );
  } catch {
    // Without storage the question simply comes back next time.
  }
}
