import type { AccountStep } from '../accounts';
import { BRIDGES } from './ask';
import type { BridgeAsk, BridgeName, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
import { debridgeQuestion, debridgeServes, debridgeSteps, readDebridge } from './debridge';
import { lifiQuestion, lifiServes, lifiSteps, readLifi } from './lifi';
import { mayanQuestion, mayanServes, mayanSteps, readMayan } from './mayan';
import { readRelay, relayQuestion, relayServes, relaySteps } from './relay';

/**
 * The bridges that carry a crossing (ADR-0072 C6). Each is asked with a plain web request. What it answers is never
 * believed: Moor writes the order itself from the price, or reads the bridge's order and refuses it unless it pays the
 * receiver what was asked for and pays nobody else back.
 */
interface Bridge {
  serves: (ask: BridgeAsk) => boolean;
  question: (ask: BridgeAsk) => BridgeQuestion;
  read: (ask: BridgeAsk, answer: unknown, asked?: bigint) => BridgeOffer;
  steps: (ask: BridgeAsk, answer: unknown, spend: BridgeSpend) => AccountStep[];
}

const KNOWN: Readonly<Record<BridgeName, Bridge>> = {
  relay: { serves: relayServes, question: relayQuestion, read: readRelay, steps: relaySteps },
  mayan: { serves: mayanServes, question: mayanQuestion, read: readMayan, steps: mayanSteps },
  debridge: {
    serves: debridgeServes,
    question: debridgeQuestion,
    read: readDebridge,
    steps: debridgeSteps,
  },
  lifi: { serves: lifiServes, question: lifiQuestion, read: readLifi, steps: lifiSteps },
};

export const bridgesFor = (ask: BridgeAsk): BridgeName[] =>
  ask.fromChain === ask.toChain ? [] : BRIDGES.filter((name) => KNOWN[name].serves(ask));

/** The web request that asks a bridge; null when it does not go there. */
export const bridgeQuestion = (bridge: BridgeName, ask: BridgeAsk): BridgeQuestion | null =>
  bridgesFor(ask).includes(bridge) ? KNOWN[bridge].question(ask) : null;

/**
 * What a bridge offers for `ask`. Throws a BridgeRefusal when it offers nothing or something else. `asked` is the amount
 * the answer is about, for the two whose orders Moor writes itself.
 */
export const readOffer = (
  bridge: BridgeName,
  ask: BridgeAsk,
  answer: unknown,
  asked?: bigint,
): BridgeOffer => KNOWN[bridge].read(ask, answer, asked);

/** The steps with which an account on an EVM chain takes the offer. */
export const bridgeSteps = (
  bridge: BridgeName,
  ask: BridgeAsk,
  answer: unknown,
  spend: BridgeSpend,
): AccountStep[] => KNOWN[bridge].steps(ask, answer, spend);

export { BRIDGES, BridgeRefusal, SOLANA_CHAIN, evmAddress, priceAsk } from './ask';
export type { BridgeAsk, BridgeName, BridgeOffer, BridgeQuestion, BridgeSpend } from './ask';
export { cheapestFirst, leftOf, offerFor, scaledOffer, takeCheapest } from './choose';
export type { BridgeCosts, RankedOffer } from './choose';
export { BRIDGE_SOURCES, bridgeInstructions, solanaEnds } from './solana';
export type { SolanaOrderOptions } from './solana';
export { bridgeEnds } from './ends';
export type { BridgeEnds, BridgeLogs } from './ends';
