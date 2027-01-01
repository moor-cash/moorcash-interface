import { base58 } from '@scure/base';
import { encodeFunctionData, hashStruct, isHex, parseAbi } from 'viem';
import type { Hex } from 'viem';

import { toHex } from '../bytes';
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
import type { Answer, BridgeAsk, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
import { payingSteps } from './pay';

/** Relay's number for a chain, and its name in the orders. */
const CHAINS: Readonly<Record<number, { id: number; name: string }>> = {
  1: { id: 1, name: 'ethereum' },
  56: { id: 56, name: 'bnb' },
  4663: { id: 4663, name: 'robinhood' },
  8453: { id: 8453, name: 'base' },
  [SOLANA_CHAIN]: { id: 792_703_809, name: 'solana' },
};
/** The contract deposits go to, the same on every EVM chain. */
const DEPOSITORY = '0x4cD00E387622C35bDDB9b4c962C136462338BC31';
const depositoryAbi = parseAbi([
  'function depositErc20(address depositor, address token, uint256 amount, bytes32 id)',
  'function depositNative(address depositor, bytes32 id) payable',
]);
const ERC20_AMOUNT = 68n;
/** In hundredths of a per cent: how far what arrives may fall below the price before the money comes back instead. */
const SLIPPAGE = '30';

export const relayServes = ({ fromChain, toChain }: BridgeAsk) =>
  fromChain in CHAINS && toChain in CHAINS;

export const relayQuestion = (ask: BridgeAsk): BridgeQuestion => ({
  url: 'https://api.relay.link/quote/v3',
  method: 'POST',
  body: {
    user: written(ask.fromChain, ask.sender),
    refundTo: written(ask.fromChain, ask.sender),
    recipient: written(ask.toChain, ask.receiver),
    originChainId: CHAINS[ask.fromChain]!.id,
    destinationChainId: CHAINS[ask.toChain]!.id,
    originCurrency: written(ask.fromChain, ask.give),
    destinationCurrency: written(ask.toChain, ask.take),
    amount: String(ask.amount),
    tradeType: 'EXACT_INPUT',
    explicitDeposit: true,
    includeProtocolData: true,
    slippageTolerance: SLIPPAGE,
  },
});

/** An order's id is the hash of all it says, so an order read and found right is the one the deposit pays for. */
const ORDER_TYPES = {
  Order: [
    { name: 'version', type: 'string' },
    { name: 'solverChainId', type: 'string' },
    { name: 'solver', type: 'address' },
    { name: 'salt', type: 'uint256' },
    { name: 'inputs', type: 'Input[]' },
    { name: 'output', type: 'Output' },
    { name: 'fees', type: 'Fee[]' },
  ],
  Input: [
    { name: 'payment', type: 'InputPayment' },
    { name: 'refunds', type: 'InputRefund[]' },
  ],
  InputPayment: [
    { name: 'chainId', type: 'string' },
    { name: 'currency', type: 'bytes' },
    { name: 'amount', type: 'uint256' },
    { name: 'weight', type: 'uint256' },
  ],
  InputRefund: [
    { name: 'chainId', type: 'string' },
    { name: 'recipient', type: 'bytes' },
    { name: 'currency', type: 'bytes' },
    { name: 'minimumAmount', type: 'uint256' },
    { name: 'deadline', type: 'uint32' },
    { name: 'extraData', type: 'bytes' },
  ],
  Output: [
    { name: 'chainId', type: 'string' },
    { name: 'payments', type: 'OutputPayment[]' },
    { name: 'deadline', type: 'uint32' },
    { name: 'calls', type: 'bytes[]' },
    { name: 'extraData', type: 'bytes' },
  ],
  OutputPayment: [
    { name: 'recipient', type: 'bytes' },
    { name: 'currency', type: 'bytes' },
    { name: 'minimumAmount', type: 'uint256' },
    { name: 'expectedAmount', type: 'uint256' },
  ],
  Fee: [
    { name: 'recipientChainId', type: 'string' },
    { name: 'recipient', type: 'bytes' },
    { name: 'currencyChainId', type: 'string' },
    { name: 'currency', type: 'bytes' },
    { name: 'amount', type: 'uint256' },
  ],
} as const;

const bytesOf = (value: unknown): Hex =>
  isHex(value) ? (value.toLowerCase() as Hex) : toHex(base58.decode(String(value)));
const withBytes = (fields: readonly string[], value: unknown): Answer => {
  const from = record(value);
  return { ...from, ...Object.fromEntries(fields.map((field) => [field, bytesOf(from[field])])) };
};

function orderId(order: Answer): Hex {
  const output = record(order.output);
  const data = {
    ...order,
    inputs: list(order.inputs).map((input) => ({
      payment: withBytes(['currency'], record(input).payment),
      refunds: list(record(input).refunds).map((refund) =>
        withBytes(['recipient', 'currency', 'extraData'], refund),
      ),
    })),
    output: {
      ...output,
      payments: list(output.payments).map((paid) => withBytes(['recipient', 'currency'], paid)),
      calls: list(output.calls).map(bytesOf),
      extraData: bytesOf(output.extraData),
    },
    fees: list(order.fees).map((fee) => withBytes(['recipient', 'currency'], fee)),
  };
  return hashStruct({ types: ORDER_TYPES, primaryType: 'Order', data: data as never });
}

/** The order in Relay's answer, once it is the one that was asked for. */
export function relayOrder(ask: BridgeAsk, answer: unknown) {
  const { orderId: id, orderData } = record(record(record(answer).protocol).v2);
  const order = record(orderData);
  const inputs = list(order.inputs);
  const output = record(order.output);
  const payments = list(output.payments);
  if (order.version !== 'v1' || inputs.length !== 1 || payments.length !== 1)
    return refuse('Relay gave no order.');
  const from = CHAINS[ask.fromChain]!.name;
  const to = CHAINS[ask.toChain]!.name;
  const payment = record(record(inputs[0]).payment);
  const refunds = list(record(inputs[0]).refunds).map(record);
  const paid = record(payments[0]);

  const given =
    payment.chainId === from &&
    sameWord(readWord(ask.fromChain, payment.currency), ask.give) &&
    digits(payment.amount) === ask.amount;
  const taken =
    output.chainId === to &&
    sameWord(readWord(ask.toChain, paid.currency), ask.take) &&
    sameWord(readWord(ask.toChain, paid.recipient), ask.receiver) &&
    list(output.calls).length === 0;
  const comesBack =
    refunds.some((refund) => refund.chainId === from) &&
    refunds.every((refund) =>
      refund.chainId === from
        ? sameWord(readWord(ask.fromChain, refund.recipient), ask.sender)
        : refund.chainId === to && sameWord(readWord(ask.toChain, refund.recipient), ask.receiver),
    );
  if (!given || !taken || !comesBack) return refuse("Relay's order is not the one asked for.");

  let worked: Hex | undefined;
  try {
    worked = orderId(order);
  } catch {
    // Not an order that can be hashed, so it has no id to match.
  }
  if (worked === undefined || worked !== id) return refuse("Relay's order does not match its id.");
  return {
    id: worked,
    arrives: positive(paid.expectedAmount),
    least: positive(paid.minimumAmount),
  };
}

export function readRelay(ask: BridgeAsk, answer: unknown): BridgeOffer {
  const { arrives, least } = relayOrder(ask, answer);
  if (least > arrives) return refuse('Relay promises more than it offers.');
  const seconds = secondsOf(record(record(answer).details).timeEstimate);
  return { bridge: 'relay', arrives, least, fixed: 0n, seconds, until: null };
}

export function relaySteps(ask: BridgeAsk, answer: unknown, spend: BridgeSpend) {
  const { id } = relayOrder(ask, answer);
  const depositor = evmAddress(ask.sender);
  return isNative(ask.give)
    ? payingSteps(ask, spend, {
        target: DEPOSITORY,
        data: encodeFunctionData({
          abi: depositoryAbi,
          functionName: 'depositNative',
          args: [depositor, id],
        }),
        parts: [],
      })
    : payingSteps(ask, spend, {
        target: DEPOSITORY,
        data: encodeFunctionData({
          abi: depositoryAbi,
          functionName: 'depositErc20',
          args: [depositor, evmAddress(ask.give), ask.amount, id],
        }),
        parts: [{ offset: ERC20_AMOUNT, amount: ask.amount }],
      });
}
