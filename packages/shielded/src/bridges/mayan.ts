import { randomBytes } from '@noble/hashes/utils';
import {
  decodeFunctionData,
  encodeFunctionData,
  isHex,
  parseAbi,
  size,
  zeroAddress,
  zeroHash,
} from 'viem';
import type { Hex } from 'viem';

import { concatBytes, fromHex, toHex } from '../bytes';
import {
  SOLANA_CHAIN,
  digits,
  evmAddress,
  isNative,
  list,
  positive,
  readWord,
  record,
  refuse,
  sameWord,
  secondsOf,
  written,
} from './ask';
import type { BridgeAsk, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
import { payingSteps } from './pay';

/** Mayan's name for a chain, and Wormhole's number for it, which the orders carry. */
const CHAINS: Readonly<Record<number, { name: string; wormhole: number }>> = {
  1: { name: 'ethereum', wormhole: 2 },
  56: { name: 'bsc', wormhole: 4 },
  8453: { name: 'base', wormhole: 30 },
  [SOLANA_CHAIN]: { name: 'solana', wormhole: 1 },
};
/** The order contract, which takes the money itself. */
export const MAYAN_SWIFT = '0x40fFE85A28DC9993541449464d7529a922142960';
/** What the price server wants to be told about the software that asks. */
const CLIENT = {
  sdkVersion: '16_2_0',
  forwarderAddress: '0x337685fdaB40D39bd02028545a4FfA7D287cC3E2',
  solanaProgram: 'FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf',
};
/** Amounts and fees are written with no more digits than this after the point. */
const MOST_DECIMALS = 8;
/** An order placed later than this before its end may find nobody in time. */
const LAST_SECONDS = 300;

const swiftAbi = parseAbi([
  'function createOrderWithToken(address tokenIn, uint256 amountIn, (uint8 payloadType, bytes32 trader, bytes32 destAddr, uint16 destChainId, bytes32 referrerAddr, bytes32 tokenOut, uint64 minAmountOut, uint64 gasDrop, uint64 cancelFee, uint64 refundFee, uint64 deadline, uint8 referrerBps, uint8 auctionMode, bytes32 random) params, bytes customPayload)',
]);
const AMOUNT = 36n;
const LEAST = 260n;

/** It takes the wrapped native coin, never the coin itself. */
export const mayanServes = ({ fromChain, toChain, give }: BridgeAsk) =>
  fromChain in CHAINS && toChain in CHAINS && !isNative(give);

/** A native coin goes by the same address on every chain, Solana included. */
const mayanToken = (chain: number, token: Hex) =>
  isNative(token) ? zeroAddress : written(chain, token);
const readToken = (chain: number, value: unknown) =>
  value === zeroAddress ? zeroHash : readWord(chain, value);

export const mayanQuestion = (ask: BridgeAsk): BridgeQuestion => ({
  url: 'https://price-api.mayan.finance/v3/quote',
  method: 'POST',
  body: {
    amountIn64: String(ask.amount),
    fromToken: mayanToken(ask.fromChain, ask.give),
    fromChain: CHAINS[ask.fromChain]!.name,
    toToken: mayanToken(ask.toChain, ask.take),
    toChain: CHAINS[ask.toChain]!.name,
    slippageBps: 'auto',
    swift: true,
    mctp: false,
    fastMctp: false,
    gasless: false,
    onlyDirect: false,
    fullList: true,
    ...CLIENT,
  },
});

/** An order counts a token in at most eight decimals: one of its units, in the token's own smallest unit. */
const unitOf = (decimals: number) => 10n ** BigInt(Math.max(decimals - MOST_DECIMALS, 0));

/** The terms of an order Moor writes itself; `least` in the units the order carries. */
export interface MayanTerms {
  least: bigint;
  /** One unit of `least`, in the token's own smallest unit. */
  unit: bigint;
  cancelFee: bigint;
  refundFee: bigint;
  deadline: bigint;
  auctionMode: number;
  protocolBps: number;
  quote: Hex;
  seconds: number | null;
}

const smallNumber = (value: unknown) => {
  const number = digits(value ?? 0);
  return number < 256n ? Number(number) : refuse('Mayan gave no offer.');
};

export function mayanTerms(ask: BridgeAsk, answer: unknown, asked = ask.amount): MayanTerms {
  const quote = list(record(answer).quotes)
    .map(record)
    .find((q) => q.type === 'SWIFT' && q.swiftVersion === 'V2');
  if (!quote) return refuse('Mayan gave no offer.');
  const to = CHAINS[ask.toChain]!;
  const fits =
    quote.fromChain === CHAINS[ask.fromChain]!.name &&
    quote.toChain === to.name &&
    digits(quote.effectiveAmountIn64) === asked &&
    sameWord(readToken(ask.toChain, record(quote.toToken).contract), ask.take) &&
    // Anything else here is a token it would sell ours for first.
    sameWord(readWord(ask.fromChain, quote.swiftInputContract), ask.give) &&
    (ask.fromChain === SOLANA_CHAIN ||
      String(quote.swiftMayanContract).toLowerCase() === MAYAN_SWIFT.toLowerCase());
  if (!fits) return refuse("Mayan's offer is not for what was asked.");
  const id = quote.quoteId;
  if (!isHex(id) || size(id) !== 16) return refuse('Mayan gave no offer.');

  const unit = unitOf(ask.takeDecimals);
  return {
    least: positive(String(((digits(quote.minAmountOutBaseUnits) / unit) * ask.amount) / asked)),
    unit,
    cancelFee: digits(quote.cancelRelayerFee64),
    refundFee: digits(quote.refundRelayerFee64),
    deadline: positive(quote.deadline64),
    auctionMode: smallNumber(quote.swiftAuctionMode),
    protocolBps: smallNumber(quote.protocolBps),
    quote: id,
    seconds: secondsOf(quote.etaSeconds),
  };
}

/**
 * What comes back of an order that placed `given`, the most first. The fee for bringing it back is always kept; the one
 * for calling it off as well, when the order was called off by somebody else than who fills orders.
 */
export function mayanGivesBack(order: Hex, given: bigint, giveDecimals: number): bigint[] {
  const { args } = decodeFunctionData({ abi: swiftAbi, data: order });
  const { cancelFee, refundFee } = args[2];
  const unit = unitOf(giveDecimals);
  const most = given / unit - refundFee;
  return [most, most - cancelFee].filter((left) => left > 0n).map((left) => left * unit);
}

/** The least an order lets arrive when it placed `given`: its account raises what was written by the same share. */
export function mayanLeast(order: Hex, given: bigint, takeDecimals: number): bigint {
  const { args } = decodeFunctionData({ abi: swiftAbi, data: order });
  const [, written, { minAmountOut }] = args;
  return ((minAmountOut * given) / written) * unitOf(takeDecimals);
}

/** Sixteen bytes that name the offer to whoever fills the order, and sixteen that make the order like no other. */
export const mayanRandom = (terms: MayanTerms): Hex =>
  toHex(concatBytes(fromHex(terms.quote), randomBytes(16)));

export const mayanWormhole = (chain: number) => CHAINS[chain]!.wormhole;

/** Mayan is held to all it offers, so the price is also the least. */
export function readMayan(ask: BridgeAsk, answer: unknown, asked?: bigint): BridgeOffer {
  const { least, unit, deadline, seconds } = mayanTerms(ask, answer, asked);
  const arrives = least * unit;
  return {
    bridge: 'mayan',
    arrives,
    least: arrives,
    fixed: 0n,
    seconds,
    until: Number(deadline) - LAST_SECONDS,
  };
}

export function mayanSteps(ask: BridgeAsk, answer: unknown, spend: BridgeSpend) {
  const terms = mayanTerms(ask, answer, spend.asked);
  const params = {
    payloadType: 1,
    trader: ask.sender,
    destAddr: ask.receiver,
    destChainId: mayanWormhole(ask.toChain),
    referrerAddr: zeroHash,
    tokenOut: ask.take,
    minAmountOut: terms.least,
    gasDrop: 0n,
    cancelFee: terms.cancelFee,
    refundFee: terms.refundFee,
    deadline: terms.deadline,
    referrerBps: 0,
    auctionMode: terms.auctionMode,
    random: mayanRandom(terms),
  };
  return payingSteps(ask, spend, {
    target: MAYAN_SWIFT,
    data: encodeFunctionData({
      abi: swiftAbi,
      functionName: 'createOrderWithToken',
      args: [evmAddress(ask.give), ask.amount, params, '0x'],
    }),
    parts: [
      { offset: AMOUNT, amount: ask.amount },
      { offset: LEAST, amount: terms.least },
    ],
  });
}
