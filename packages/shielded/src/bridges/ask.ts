import { ed25519 } from '@noble/curves/ed25519';
import { randomBytes } from '@noble/hashes/utils';
import { base58 } from '@scure/base';
import { getAddress, isAddress, pad, size, slice, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';

import { fromHex, toHex } from '../bytes';

export type BridgeName = 'relay' | 'mayan' | 'debridge' | 'lifi';
export const BRIDGES: readonly BridgeName[] = ['relay', 'mayan', 'debridge', 'lifi'];

/** Moor's own number for Solana, as a MOOR address carries it. */
export const SOLANA_CHAIN = 101;

/**
 * What a bridge is asked to carry. Tokens and wallets are 32 bytes: a Solana key, or an EVM address with zeros before
 * it. All zeros is a chain's native coin.
 */
export interface BridgeAsk {
  fromChain: number;
  toChain: number;
  give: Hex;
  take: Hex;
  takeDecimals: number;
  /** Of `give`; when a sale comes first, the least the sale brings. */
  amount: bigint;
  /** The crossing's account on the chain it leaves. Money that does not get across comes back to it. */
  sender: Hex;
  /** Who is paid on the other chain. */
  receiver: Hex;
  /** The crossing's account on the other chain: the receiver, unless the money goes to somebody's address. */
  arrival: Hex;
}

/** What a bridge offers, once everything in its answer that decides where the money goes has been checked. */
export interface BridgeOffer {
  bridge: BridgeName;
  /** Of `take`, in its smallest unit. */
  arrives: bigint;
  /** The least the order lets arrive. Below it the money comes back. */
  least: bigint;
  /** Native coin of the chain it leaves that the bridge takes on top of the amount. */
  fixed: bigint;
  /** How long the bridge says it takes. */
  seconds: number | null;
  /** The Unix time after which the order should not be placed any more. */
  until: number | null;
}

/** How the amount reaches the bridge. */
export interface BridgeSpend {
  /** Whether the amount follows what the account holds, as after a sale, or is exactly the one asked about. */
  follows: boolean;
  /** Native coin the account keeps for later steps and the relayer. Counts only where the native coin is given. */
  keepNative?: bigint;
  /** The amount the answer is about, when it was asked with a rounded one. Only for orders Moor writes itself. */
  asked?: bigint;
}

export interface BridgeQuestion {
  url: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
}

/** The bridge will not carry it, or its answer is not what it was asked for. */
export class BridgeRefusal extends Error {
  override name = 'BridgeRefusal';
}

export const refuse = (why: string): never => {
  throw new BridgeRefusal(why);
};

const roundDown = (amount: bigint) => {
  const scale = 10n ** BigInt(Math.max(String(amount).length - 2, 0));
  return (amount / scale) * scale;
};

const madeUp = (chain: number): Hex =>
  chain === SOLANA_CHAIN
    ? toHex(ed25519.getPublicKey(randomBytes(32)))
    : pad(toHex(randomBytes(20)));

/**
 * The same question as all bridges may hear it: a rounded amount and addresses nobody has. Only the bridge that gets the
 * crossing learns more than that.
 */
export function priceAsk(ask: BridgeAsk): BridgeAsk {
  const receiver = madeUp(ask.toChain);
  return {
    ...ask,
    amount: roundDown(ask.amount),
    sender: madeUp(ask.fromChain),
    receiver,
    arrival: receiver,
  };
}

/** The EVM address in a 32-byte word. */
export const evmAddress = (word: Hex): Address => {
  if (size(word) !== 32 || BigInt(slice(word, 0, 12)) !== 0n) refuse('That is not an EVM address.');
  return getAddress(slice(word, 12));
};

/** An address as the chain's own people write it, for a question. */
export const written = (chain: number, word: Hex): string =>
  chain === SOLANA_CHAIN ? base58.encode(fromHex(word)) : evmAddress(word);

/** An address as bytes: 32 of them for Solana, 20 for an EVM chain. */
export const rawAddress = (chain: number, word: Hex): Hex =>
  chain === SOLANA_CHAIN ? word : (evmAddress(word).toLowerCase() as Hex);

/** The word of an address in an answer; undefined for anything else, which then equals nothing it is compared with. */
export function readWord(chain: number, value: unknown): Hex | undefined {
  if (typeof value !== 'string') return undefined;
  if (chain !== SOLANA_CHAIN) {
    return isAddress(value, { strict: false }) ? pad(value.toLowerCase() as Hex) : undefined;
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return undefined;
  const bytes = base58.decode(value);
  return bytes.length === 32 ? toHex(bytes) : undefined;
}

export const sameWord = (a: Hex | undefined, b: Hex) => a?.toLowerCase() === b.toLowerCase();
export const isNative = (token: Hex) => token === zeroHash;

/** A whole number out of an answer. */
export function digits(value: unknown): bigint {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,78}$/.test(text))
    return refuse('The bridge gave no amount.');
  return BigInt(text);
}

export const positive = (value: unknown): bigint => {
  const amount = digits(value);
  return amount > 0n ? amount : refuse('Nothing would arrive.');
};

export const secondsOf = (value: unknown): number | null => {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

/** Fields of an answer that may be anything at all. */
export type Answer = Record<string, unknown>;
export const record = (value: unknown): Answer =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Answer) : {};
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
