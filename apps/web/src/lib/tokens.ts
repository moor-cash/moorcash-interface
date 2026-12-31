import { useSyncExternalStore } from 'react';
import { erc20Abi, getAddress, type Address, type PublicClient } from 'viem';
import { tokenAddressText } from './addressText';
import { CHAINS } from './chains';
import { readAsLatin } from './lookAlikes';
import type { ChainId } from './market';

/**
 * Tokens beyond a chain's listed ones (ADR-0047): any the user adds by address, and those already in the pool. Their
 * names come from whoever made them, who can write anything, so each gets a label that cannot pass for a listed token: its
 * symbol, a middle dot and the first four characters of its address ("AAPL·aF3D"). Kept per chain in localStorage; nothing here leaves the browser.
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
  /** On Solana: which of the token programs it belongs to. */
  program?: Address;
  /** On Solana: what its issuer could do to every holder when it was added. */
  canFreeze?: boolean;
  canTakeBack?: boolean;
  /**
   * On Solana: found in a private balance and not used by a wallet here yet. Asking for the wallet's own account of it
   * would tell a node that the two belong to one person.
   */
  isPrivate?: boolean;
};

const KEY = 'moor:custom-tokens:v1';

const isEvmAddress = (x: unknown) => typeof x === 'string' && /^0x[0-9a-fA-F]{40}$/.test(x);
/** An address on Solana as the app holds one. */
const isKey = (x: unknown) => typeof x === 'string' && /^0x[0-9a-f]{64}$/.test(x);

type Saved = Partial<Record<ChainId, CustomToken[]>>;

const KNOWN: readonly string[] = [...CHAINS.map(({ id }) => id), 'local', 'solana'];

let saved: Saved = load();
const listeners = new Set<() => void>();

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object') return {};
    const out: Saved = {};
    for (const [chain, list] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(list) || !KNOWN.includes(chain)) continue;
      out[chain as ChainId] = list.filter((t) => isCustomToken(t, chain === 'solana'));
    }
    return out;
  } catch {
    return {};
  }
}

function isCustomToken(t: unknown, onSolana: boolean): t is CustomToken {
  const x = t as CustomToken;
  return (
    !!x &&
    typeof x.label === 'string' &&
    typeof x.symbol === 'string' &&
    typeof x.name === 'string' &&
    (onSolana ? isKey(x.address) && isKey(x.program) : isEvmAddress(x.address)) &&
    Number.isInteger(x.decimals) &&
    x.decimals >= 0 &&
    x.decimals <= 36
  );
}

/** What is stored, which another tab may have added to, and what only this one knows. */
function withStored(): Saved {
  const stored = load();
  const chains = new Set([...Object.keys(stored), ...Object.keys(saved)] as ChainId[]);
  return Object.fromEntries(
    [...chains].map((chain) => {
      const mine = customTokens(chain);
      const isMine = (t: CustomToken) =>
        mine.some((m) => m.address.toLowerCase() === t.address.toLowerCase());
      return [chain, [...mine, ...(stored[chain] ?? []).filter((t) => !isMine(t))]];
    }),
  );
}

window.addEventListener('storage', ({ key }) => {
  if (key !== KEY) return;
  saved = withStored();
  listeners.forEach((l) => l());
});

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

/**
 * A label is what the app looks a token up by, and an address that begins like another one is made in no time. So a second
 * token under the same label gets more of its address into it.
 */
function withOwnLabel(token: CustomToken): CustomToken {
  const start = addressStart(token.address);
  for (let length = LABEL_CHARS, { label } = token; ; label = `${token.symbol}·${start(length)}`) {
    if (!customToken(label)) return { ...token, label };
    length += LABEL_CHARS;
  }
}

/** Adds the token unless its address is already there; returns the stored entry either way. */
export function addCustomToken(chain: ChainId, token: CustomToken): CustomToken {
  saved = withStored();
  const existing = customTokenAt(chain, token.address);
  if (existing) return existing;
  const added = withOwnLabel(token);
  saved = { ...saved, [chain]: [...customTokens(chain), added] };
  persist();
  return added;
}

/** Says that a wallet is about to use a token here, so there is nothing left to keep from the node about it. */
export function markPublic(chain: ChainId, address: string) {
  if (!customTokenAt(chain, address)?.isPrivate) return;
  const isIt = (t: CustomToken) => t.address.toLowerCase() === address.toLowerCase();
  saved = {
    ...saved,
    [chain]: customTokens(chain).map((t) => (isIt(t) ? { ...t, isPrivate: false } : t)),
  };
  persist();
}

export function removeCustomToken(chain: ChainId, address: string) {
  saved = withStored();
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
  const text = readAsLatin(raw)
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

const LABEL_CHARS = 4;

/** The first characters of an address the way its network writes it. */
const addressStart = (address: string) => {
  const text = isKey(address) ? tokenAddressText(address) : getAddress(address).slice(2);
  return (length: number) => text.slice(0, length);
};

export const tokenLabel = (symbol: string, address: string) =>
  `${cleanSymbol(symbol)}·${addressStart(address)(LABEL_CHARS)}`;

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

/** The same for one on Solana, whose address stays the 32 bytes it is held as. */
export function describeSolanaToken(read: {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  program: Address;
  canFreeze?: boolean;
  canTakeBack?: boolean;
}): CustomToken {
  const { address, decimals, program, canFreeze, canTakeBack } = read;
  const symbol = cleanSymbol(read.symbol);
  return {
    label: tokenLabel(read.symbol, address),
    symbol,
    name: cleanName(read.name) || symbol,
    ...{ address, decimals, program },
    ...(canFreeze && { canFreeze }),
    ...(canTakeBack && { canTakeBack }),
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
