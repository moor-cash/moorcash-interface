import { decodeFunctionData, encodeFunctionData, pad, parseAbi, size } from 'viem';
import type { Hex } from 'viem';

import { fromHex, toHex } from '../bytes';
import { fromBase58 } from '../solana/address';
import { messageIn } from '../solana/bridge';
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
export const DEBRIDGE_SOURCE = '0xeF4fB24aD0916217251F553c0596F8Edc630EB66';
const SOLANA_SOURCE = fromBase58('src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4');

/**
 * deBridge's own key on each side. Once nobody has filled an order for five minutes it calls the order back and pays
 * for that, and the money goes to the account the order names on the chain it left.
 */
const CALLS_BACK = pad('0x0746e7e4d15f30885616b4ac3d274393354e80c0');
const CALLS_BACK_SOLANA = fromBase58('CjP5XNYCCkDTkvRJQ8knTYTKT6EAqTTxm8A6eM899yFH');
const callsBack = (chain: number) => (chain === SOLANA_CHAIN ? CALLS_BACK_SOLANA : CALLS_BACK);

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
    dstChainOrderAuthorityAddress: written(ask.toChain, callsBack(ask.toChain)),
    prependOperatingExpenses: 'false',
  });
  return { url: `https://dln.debridge.finance/v1.0/dln/order/create-tx?${query}`, method: 'GET' };
};

/** Where an order out of Solana names its solver, past the fields before it whose lengths the order itself gives. */
function solverInSolana(data: Hex): Hex {
  const { keys, calls } = messageIn(fromHex(data));
  const order = calls.find((call) => keys[call.program] === SOLANA_SOURCE)!.data;
  const view = new DataView(order.buffer, order.byteOffset, order.byteLength);
  let at = 48;
  const bytes = () => {
    const from = at + 4;
    return order.subarray(from, (at = from + view.getUint32(at, true)));
  };
  const optional = (read: () => void) => order[at++] === 1 && read();
  bytes();
  at += 32;
  bytes();
  optional(bytes);
  at += 32;
  optional(() => (at += 32));
  bytes();
  return order[at++] === 1 ? toHex(bytes()) : '0x';
}

/** The one solver the bridge's own order lets fill it: whoever gave the price. Few others look at an open order. */
function solverIn(chain: number, data: unknown): Hex {
  try {
    if (chain === SOLANA_CHAIN) {
      const solver = solverInSolana(data as Hex);
      if ([0, 20, 32].includes(size(solver))) return solver;
    }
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
  const { errorId, estimation, order, fixFee, protocolFee, tx } = record(answer);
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
  const solver = solverIn(ask.fromChain, record(tx).data);
  // On Solana that key could also lower what arrives. Only the named solver would gain by it, so one has to be named.
  const isOpen = ask.toChain === SOLANA_CHAIN && size(solver) === 0;
  return {
    arrives: positive(String((digits(taken.recommendedAmount) * ask.amount) / asked)),
    fixed: digits(fixFee),
    solver,
    authority: rawAddress(ask.toChain, isOpen ? ask.arrival : callsBack(ask.toChain)),
    shareBps: (digits(protocolFee) * 10_000n) / asked,
    seconds: secondsOf(record(order).approximateFulfillmentDelay),
  };
}

/** A solver pays what the order asks for or leaves it, so the price is also the least. */
export function readDebridge(ask: BridgeAsk, answer: unknown, asked?: bigint): BridgeOffer {
  const { arrives, fixed, seconds } = debridgeTerms(ask, answer, asked);
  return { bridge: 'debridge', arrives, least: arrives, fixed, seconds, until: null };
}

export function debridgeSteps(ask: BridgeAsk, answer: unknown, spend: BridgeSpend) {
  const { arrives, fixed, solver, authority } = debridgeTerms(ask, answer, spend.asked);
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
        orderAuthorityAddressDst: authority,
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
    target: DEBRIDGE_SOURCE,
    data,
    fixed,
    parts: [
      { offset: GIVE_AMOUNT, amount: ask.amount },
      { offset: TAKE_AMOUNT, amount: arrives },
    ],
  });
}
