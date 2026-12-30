import { hexToBytes, isHex } from 'viem';
import type { Address, Hex } from 'viem';

import { NoAnswerError } from './keepAsking';

/**
 * The bridge that carries a swap to Solana (ADR-0058), as this page asks it: what it would pay for an amount, and how an
 * order nobody fills is cancelled. It never learns which private balance is asking. What became of an order is read from
 * the chains instead (private/bridgeOrders.ts).
 */
const API =
  (import.meta.env.DEV && String(import.meta.env.VITE_MOOR_BRIDGE_API ?? '')) ||
  'https://dln.debridge.finance/v1.0';
/** Where the bridge's program on Solana is read. */
export const BRIDGE_NODES: readonly string[] =
  import.meta.env.DEV && import.meta.env.VITE_MOOR_BRIDGE_NODE
    ? [String(import.meta.env.VITE_MOOR_BRIDGE_NODE)]
    : ['https://solana-rpc.publicnode.com', 'https://solana.api.pocket.network'];
/** The bridge's own number for Solana, which has no chain id. */
const SOLANA = 7565164;
const TIMEOUT_MS = 15_000;
/** A swap that loses more of its value than this is asked about once more (ADR-0058 S4). */
export const BIG_LOSS = 0.05;
const TOO_LITTLE = 'ERROR_LOW_GIVE_AMOUNT';
const NOT_A_TOKEN = 'NOT_A_TOKEN';
const TOO_LITTLE_TEXT = 'Too little to send to Solana';

export type BridgeToken = {
  /** As Solana writes it; SOL is a line of ones. */
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
};
/** The two tokens most people have a wallet for there; any other is found by its address. */
export const SOL: BridgeToken = {
  mint: '11111111111111111111111111111111',
  symbol: 'SOL',
  name: 'Solana',
  decimals: 9,
};
export const SOLANA_USDC: BridgeToken = {
  mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
};
export const SOLANA_LISTED = [SOL, SOLANA_USDC];

/** The address in what was typed, when it can be one on Solana. */
export const mintIn = (typed: string) =>
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(typed.trim()) ? typed.trim() : null;

export type BridgeQuote = {
  token: BridgeToken;
  /** What an order for the amount asked about should ask for, so that it is filled at once. */
  out: bigint;
  /** Dollars for one whole token. */
  price: number | null;
  /** How long an order takes to arrive. */
  seconds: number | null;
};

/** The bridge will not take this there. Its message is ready to show. */
export class BridgeRefusal extends Error {
  override name = 'BridgeRefusal';
}

type Json = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Silence, which is asked again by itself, as against a refusal. */
const noAnswer = (cause?: unknown) => new NoAnswerError('The bridge is not answering.', { cause });

async function ask(path: string): Promise<Json> {
  const response = await fetch(`${API}${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  }).catch((e: unknown) => {
    throw noAnswer(e);
  });
  const body = (await response.json().catch(() => null)) as Json | null;
  if (!body || (!response.ok && typeof body.errorId !== 'string')) throw noAnswer();
  return body;
}

/** What the bridge pays in `mint` for `amount` of `stable` given on `chainId`. */
export async function bridgeQuote({
  chainId,
  stable,
  amount,
  mint,
}: {
  chainId: number;
  stable: Address;
  amount: bigint;
  mint: string;
}): Promise<BridgeQuote> {
  const query = new URLSearchParams({
    srcChainId: String(chainId),
    srcChainTokenIn: stable,
    srcChainTokenInAmount: String(amount),
    dstChainId: String(SOLANA),
    dstChainTokenOut: mint,
    prependOperatingExpenses: 'false',
  });
  const body = await ask(`/dln/order/quote?${query}`);
  if (typeof body.errorId === 'string') {
    if (body.errorId === TOO_LITTLE) throw new BridgeRefusal(TOO_LITTLE_TEXT);
    if (body.errorId === NOT_A_TOKEN) throw new BridgeRefusal('That is not a token on Solana');
    throw new Error(`The bridge gave no price (${body.errorId}).`);
  }
  const token = (body.estimation as Json | undefined)?.dstChainTokenOut as Json | undefined;
  const digits = text(token?.recommendedAmount);
  const decimals = Number(token?.decimals);
  if (!token || !/^\d+$/.test(digits) || !Number.isInteger(decimals) || decimals > 18)
    throw new Error('The bridge gave no price.');
  const out = BigInt(digits);
  if (out === 0n) throw new BridgeRefusal(TOO_LITTLE_TEXT);
  const worth = Number(token.recommendedApproximateUsdValue ?? token.approximateUsdValue);
  const delay = Number((body.order as Json | undefined)?.approximateFulfillmentDelay);
  return {
    token: {
      mint,
      symbol: text(token.symbol).slice(0, 12) || 'token',
      name: text(token.name).slice(0, 40),
      decimals,
    },
    out,
    price: worth > 0 ? worth / (Number(out) / 10 ** decimals) : null,
    seconds: delay > 0 ? delay : null,
  };
}

/** The transaction on Solana that cancels an order, for the order's own key to sign once it has been checked. */
export async function cancelTransaction(orderId: Hex): Promise<Uint8Array> {
  const body = await ask(`/dln/order/${orderId}/cancel-tx`);
  if (typeof body.errorId === 'string')
    throw new Error(`The bridge would not cancel the order (${body.errorId}).`);
  if (!isHex(body.data)) throw new Error('The bridge did not say how to cancel the order.');
  return hexToBytes(body.data);
}
