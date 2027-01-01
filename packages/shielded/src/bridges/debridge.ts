import { decodeFunctionData, encodeFunctionData, parseAbi, size } from 'viem';
import type { Hex } from 'viem';

import {
  SOLANA_CHAIN,
  digits,
  evmAddress,
  positive,
  rawAddress,
  readWord,
  record,
  refuse,
  sameWord,
  secondsOf,
  written,
} from './ask';
import type { BridgeAsk, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
import { payingSteps } from './pay';

/** deBridge's own numbers for the chains. */
const CHAINS: Readonly<Record<number, number>> = {
  1: 1,
  56: 56,
  4663: 4663,
  8453: 8453,
  [SOLANA_CHAIN]: 7_565_164,
};
const SOURCE = '0xeF4fB24aD0916217251F553c0596F8Edc630EB66';

const ORDER =
  '(address giveTokenAddress, uint256 giveAmount, bytes takeTokenAddress, uint256 takeAmount, uint256 takeChainId, bytes receiverDst, address givePatchAuthoritySrc, bytes orderAuthorityAddressDst, bytes allowedTakerDst, bytes externalCall, bytes allowedCancelBeneficiarySrc) order';
const sourceAbi = parseAbi([
  `function createOrder(${ORDER}, bytes affiliateFee, uint32 referralCode, bytes permitEnvelope) payable`,
  `function createSaltedOrder(${ORDER}, uint64 salt, bytes affiliateFee, uint32 referralCode, bytes permitEnvelope, bytes metadata) payable`,
]);
const GIVE_AMOUNT = 164n;
const TAKE_AMOUNT = 228n;

export const debridgeServes = ({ fromChain, toChain }: BridgeAsk) =>
  fromChain in CHAINS && toChain in CHAINS;
export const debridgeChain = (chain: number) => CHAINS[chain]!;

export const debridgeQuestion = (ask: BridgeAsk): BridgeQuestion => {
  const query = new URLSearchParams({
    srcChainId: String(CHAINS[ask.fromChain]),
    srcChainTokenIn: written(ask.fromChain, ask.give),
    srcChainTokenInAmount: String(ask.amount),
    dstChainId: String(CHAINS[ask.toChain]),
    dstChainTokenOut: written(ask.toChain, ask.take),
    dstChainTokenOutAmount: 'auto',
    dstChainTokenOutRecipient: written(ask.toChain, ask.receiver),
    srcChainOrderAuthorityAddress: written(ask.fromChain, ask.sender),
    dstChainOrderAuthorityAddress: written(ask.toChain, ask.arrival),
    prependOperatingExpenses: 'false',
  });
  return { url: `https://dln.debridge.finance/v1.0/dln/order/create-tx?${query}`, method: 'GET' };
};

/** The one solver the bridge's own order lets fill it: whoever gave the price. Few others look at an open order. */
function solverIn(data: unknown): Hex {
  try {
    const call = decodeFunctionData({ abi: sourceAbi, data: data as Hex });
    const solver = call.args[0].allowedTakerDst;
    if ([0, 20, 32].includes(size(solver))) return solver;
  } catch {
    // Said below.
  }
  return refuse("deBridge's order cannot be read.");
}

/** The terms of an order Moor writes itself. */
export function debridgeTerms(ask: BridgeAsk, answer: unknown, asked = ask.amount) {
  const { errorId, estimation, order, fixFee, tx } = record(answer);
  if (typeof errorId === 'string') {
    return refuse(
      errorId === 'ERROR_LOW_GIVE_AMOUNT'
        ? 'That is too little for deBridge.'
        : `deBridge gave no price (${errorId.slice(0, 60)}).`,
    );
  }
  const given = record(record(estimation).srcChainTokenIn);
  const taken = record(record(estimation).dstChainTokenOut);
  const fits =
    given.chainId === CHAINS[ask.fromChain] &&
    taken.chainId === CHAINS[ask.toChain] &&
    sameWord(readWord(ask.fromChain, given.address), ask.give) &&
    sameWord(readWord(ask.toChain, taken.address), ask.take) &&
    digits(given.amount) === asked;
  if (!fits) return refuse("deBridge's offer is not for what was asked.");
  return {
    arrives: positive(String((digits(taken.recommendedAmount) * ask.amount) / asked)),
    fixed: digits(fixFee),
    solver: ask.fromChain === SOLANA_CHAIN ? ('0x' as Hex) : solverIn(record(tx).data),
    seconds: secondsOf(record(order).approximateFulfillmentDelay),
  };
}

/** A solver pays what the order asks for or leaves it, so the price is also the least. */
export function readDebridge(ask: BridgeAsk, answer: unknown, asked?: bigint): BridgeOffer {
  const { arrives, fixed, seconds } = debridgeTerms(ask, answer, asked);
  return { bridge: 'debridge', arrives, least: arrives, fixed, seconds, until: null };
}

export function debridgeSteps(ask: BridgeAsk, answer: unknown, spend: BridgeSpend) {
  const { arrives, fixed, solver } = debridgeTerms(ask, answer, spend.asked);
  const sender = evmAddress(ask.sender);
  const data = encodeFunctionData({
    abi: sourceAbi,
    functionName: 'createOrder',
    args: [
      {
        giveTokenAddress: evmAddress(ask.give),
        giveAmount: ask.amount,
        takeTokenAddress: rawAddress(ask.toChain, ask.take),
        takeAmount: arrives,
        takeChainId: BigInt(CHAINS[ask.toChain]!),
        receiverDst: rawAddress(ask.toChain, ask.receiver),
        givePatchAuthoritySrc: sender,
        orderAuthorityAddressDst: rawAddress(ask.toChain, ask.arrival),
        allowedTakerDst: solver,
        externalCall: '0x',
        allowedCancelBeneficiarySrc: sender,
      },
      '0x',
      0,
      '0x',
    ],
  });
  return payingSteps(ask, spend, {
    target: SOURCE,
    data,
    fixed,
    parts: [
      { offset: GIVE_AMOUNT, amount: ask.amount },
      { offset: TAKE_AMOUNT, amount: arrives },
    ],
  });
}
