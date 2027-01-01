import { decodeFunctionData, isAddressEqual, pad, parseAbi, size } from 'viem';
import type { Address, Hex } from 'viem';

import {
  evmAddress,
  isNative,
  readWord,
  record,
  refuse,
  sameWord,
  secondsOf,
  written,
} from './ask';
import type { BridgeAsk, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
import { payingSteps } from './pay';

/** LI.FI's contract on each chain. */
const ROUTER: Readonly<Record<number, Address>> = {
  1: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
  56: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
  4663: '0xB477751B76CF82d00a686A1232f5fCD772414Af3',
  8453: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
};

/**
 * Who tells the chain an intent is paid out on that it was filled on the other one. Somebody else's oracle could say so
 * of an order nobody filled, and the deposit would be gone. These are LI.FI's own: docs.li.fi/lifi-intents/architecture.
 */
const SETTLER = pad('0x75220B7600c300005038432a0000f308e0000068');
const POLYMER: Address = '0x008C3800F3Ad9b3B662d002E90Cc00000000eE17';
const WORMHOLE: Readonly<Record<number, Address>> = {
  1: '0x940a87f18Ceb24e58c447851cbB3A57C6FA8d52c',
  56: '0x940a87f18Ceb24e58c447851cbB3A57C6FA8d52c',
  4663: '0x00ab70C0A23C3959B9E6c804776C6c27C6A9D7b6',
  8453: '0x935a2dd6ae8153F2c71fa8c1942e1fe0b5A82E72',
};
/** Circle burns this coin on one side and makes it on the other, one for one. BNB Chain has another coin of that name. */
const CIRCLE: Readonly<Record<number, Address>> = {
  1: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  8453: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
};

/** The routes whose calls say who is paid and how much. Every other one is refused. */
const routesAbi = parseAbi([
  'struct Bridge { bytes32 transactionId; string bridge; string integrator; address referrer; address sendingAssetId; address receiver; uint256 minAmount; uint256 destinationChainId; bool hasSourceSwaps; bool hasDestinationCall; }',
  'struct Swap { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'struct Across { bytes32 receiverAddress; bytes32 refundAddress; bytes32 sendingAssetId; bytes32 receivingAssetId; uint256 outputAmount; uint128 outputAmountMultiplier; bytes32 exclusiveRelayer; uint32 quoteTimestamp; uint32 fillDeadline; uint32 exclusivityParameter; bytes message; }',
  'struct Intent { bytes32 dstCallReceiver; bytes32 recipient; address depositAndRefundAddress; uint256 nonce; uint32 expires; uint32 fillDeadline; address inputOracle; bytes32 outputOracle; bytes32 outputSettler; bytes32 outputToken; uint128 outputAmountMultiplier; Swap[] dstCallSwapData; bytes outputContext; }',
  'struct Cctp { uint256 polymerTokenFee; uint256 maxCCTPFee; bytes32 nonEVMReceiver; bytes32 solanaReceiverATA; uint32 minFinalityThreshold; address refundRecipient; bytes hookData; }',
  'function swapAndStartBridgeTokensViaAcrossV4(Bridge bridge, Swap[] swaps, Across route)',
  'function swapAndStartBridgeTokensViaLiFiIntentEscrowV2(Bridge bridge, Swap[] swaps, Intent route)',
  'function swapAndStartBridgeTokensViaPolymerCCTP(Bridge bridge, Swap[] swaps, Cctp route)',
]);
const MULTIPLIER_BASE = 10n ** 18n;
/** These only name an address to pay, and nothing on chain says for whom. */
const DENIED = 'layerswap,near';

export const lifiServes = ({ fromChain, toChain }: BridgeAsk) =>
  fromChain in ROUTER && toChain in ROUTER;

export const lifiQuestion = (ask: BridgeAsk): BridgeQuestion => {
  const query = new URLSearchParams({
    fromChain: String(ask.fromChain),
    toChain: String(ask.toChain),
    fromToken: written(ask.fromChain, ask.give),
    toToken: written(ask.toChain, ask.take),
    fromAmount: String(ask.amount),
    fromAddress: written(ask.fromChain, ask.sender),
    toAddress: written(ask.toChain, ask.receiver),
    order: 'CHEAPEST',
    denyBridges: DENIED,
  });
  return { url: `https://li.quest/v1/quote?${query}`, method: 'GET' };
};

function decoded(data: unknown) {
  try {
    return decodeFunctionData({ abi: routesAbi, data: data as Hex });
  } catch {
    return refuse('LI.FI gave no route that can be read.');
  }
}

/** The least the call lets arrive, once it pays the receiver in the token asked for and pays nobody else back. */
function leastOf(ask: BridgeAsk, call: ReturnType<typeof decoded>): bigint {
  const sender = evmAddress(ask.sender);
  const amount = call.args[0].minAmount;
  const pays = (fits: boolean, least: bigint) =>
    fits && least > 0n ? least : refuse("LI.FI's route is not the one asked for.");
  switch (call.functionName) {
    case 'swapAndStartBridgeTokensViaAcrossV4': {
      const route = call.args[2];
      return pays(
        sameWord(route.receiverAddress, ask.receiver) &&
          sameWord(route.refundAddress, ask.sender) &&
          sameWord(route.sendingAssetId, ask.give) &&
          sameWord(route.receivingAssetId, ask.take) &&
          size(route.message) === 0,
        (amount * route.outputAmountMultiplier) / MULTIPLIER_BASE,
      );
    }
    case 'swapAndStartBridgeTokensViaLiFiIntentEscrowV2': {
      const route = call.args[2];
      const told = [
        [pad(POLYMER), pad(POLYMER)],
        [pad(WORMHOLE[ask.fromChain]!), pad(WORMHOLE[ask.toChain]!)],
      ].some(
        ([here, there]) =>
          sameWord(pad(route.inputOracle), here!) && sameWord(route.outputOracle, there!),
      );
      return pays(
        told &&
          sameWord(route.outputSettler, SETTLER) &&
          sameWord(route.recipient, ask.receiver) &&
          isAddressEqual(route.depositAndRefundAddress, sender) &&
          sameWord(route.outputToken, ask.take) &&
          route.dstCallSwapData.length === 0,
        (amount * route.outputAmountMultiplier) / MULTIPLIER_BASE,
      );
    }
    case 'swapAndStartBridgeTokensViaPolymerCCTP': {
      const route = call.args[2];
      const [give, take] = [CIRCLE[ask.fromChain], CIRCLE[ask.toChain]];
      return pays(
        give !== undefined &&
          take !== undefined &&
          sameWord(ask.give, pad(give)) &&
          sameWord(ask.take, pad(take)) &&
          isAddressEqual(route.refundRecipient, sender) &&
          size(route.hookData) === 0,
        amount - route.polymerTokenFee - route.maxCCTPFee,
      );
    }
  }
}

function readCall(ask: BridgeAsk, answer: unknown) {
  const { transactionRequest, estimate } = record(answer);
  const { to, data, value } = record(transactionRequest);
  const router = ROUTER[ask.fromChain]!;
  const call = decoded(data);
  const [bridge, swaps] = call.args;
  const [fee] = swaps;
  const fits =
    sameWord(readWord(ask.fromChain, to), pad(router)) &&
    sameWord(readWord(ask.fromChain, record(estimate).approvalAddress), pad(router)) &&
    (value === undefined || (typeof value === 'string' && /^0x0*$/.test(value))) &&
    !isNative(ask.give) &&
    sameWord(pad(bridge.sendingAssetId), ask.give) &&
    sameWord(pad(bridge.receiver), ask.receiver) &&
    bridge.destinationChainId === BigInt(ask.toChain) &&
    !bridge.hasDestinationCall &&
    // The one thing it does before the bridge is to take its fee out of the same coin.
    swaps.length === 1 &&
    fee!.fromAmount === ask.amount &&
    sameWord(pad(fee!.sendingAssetId), ask.give) &&
    sameWord(pad(fee!.receivingAssetId), ask.give) &&
    bridge.minAmount <= ask.amount;
  if (!fits) return refuse("LI.FI's route is not the one asked for.");
  return {
    router,
    data: data as Hex,
    least: leastOf(ask, call),
    seconds: secondsOf(record(estimate).executionDuration),
  };
}

export function readLifi(ask: BridgeAsk, answer: unknown): BridgeOffer {
  const { least, seconds } = readCall(ask, answer);
  return { bridge: 'lifi', arrives: least, least, fixed: 0n, seconds, until: null };
}

export function lifiSteps(ask: BridgeAsk, answer: unknown, spend: BridgeSpend) {
  if (spend.follows) return refuse('LI.FI takes exact amounts only.');
  const { router, data } = readCall(ask, answer);
  return payingSteps(ask, spend, { target: router, data, parts: [] });
}
