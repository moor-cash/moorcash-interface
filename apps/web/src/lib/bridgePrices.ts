import {
  BRIDGES,
  BridgeRefusal,
  bridgesFor,
  priceAsk,
  readOffer,
  scaledOffer,
} from '@moor/shielded/bridges';
import type { BridgeAsk, BridgeName, BridgeOffer } from '@moor/shielded/bridges';

import { NoAnswerError } from './keepAsking';

/**
 * What the bridges between the chains offer (ADR-0072), asked through Moor's own small server, so that no bridge learns
 * who is asking. The prices are for a rounded amount and name no address. Only the bridge that is chosen gets the real
 * details, and nothing any of them says is believed before the library has checked it.
 */
const TIMEOUT_MS = 12_000;

export interface PricedOffer {
  /** For the real amount. */
  offer: BridgeOffer;
  answer: unknown;
  /** The rounded amount the answer is about. */
  asked: bigint;
}
export type BridgePrices = ReturnType<typeof bridgePrices>;

const noAnswer = (cause?: unknown) =>
  new NoAnswerError('The bridges are not answering.', { cause });
const withText = (ask: Partial<BridgeAsk>) => ({ ...ask, amount: String(ask.amount) });

export function bridgePrices(server: string) {
  const post = async (path: string, body: unknown): Promise<Record<string, unknown>> => {
    try {
      const response = await fetch(`${server}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...{ referrerPolicy: 'no-referrer', credentials: 'omit' },
      });
      if (!response.ok) throw new Error(`The price server answered ${response.status}.`);
      return (await response.json()) as Record<string, unknown>;
    } catch (e) {
      throw noAnswer(e);
    }
  };

  return {
    /** Every bridge's offer for this; one that offers nothing is left out. */
    offers: async (ask: BridgeAsk): Promise<PricedOffer[]> => {
      if (bridgesFor(ask).length === 0) return [];
      const rounded = priceAsk(ask);
      const { fromChain, toChain, give, take, takeDecimals, amount } = rounded;
      const { asked, answers } = (await post(
        '/v1/prices',
        withText({ fromChain, toChain, give, take, takeDecimals, amount }),
      )) as { asked?: Partial<BridgeAsk>; answers?: Record<string, unknown> };
      if (!asked || !answers) throw noAnswer();
      // The addresses in the question are the server's own inventions, which an answer repeats.
      const question = { ...rounded, ...asked, amount };
      return BRIDGES.flatMap((bridge) => {
        const answer = answers[bridge];
        if (!answer) return [];
        try {
          const offer = readOffer(bridge, question, answer);
          return [{ offer: scaledOffer(offer, ask.amount, amount), answer, asked: amount }];
        } catch {
          return [];
        }
      });
    },
    /** The chosen bridge's answer to the real question, for the library to check and write the order from. */
    order: async (bridge: BridgeName, ask: BridgeAsk): Promise<unknown> => {
      const { answer } = await post('/v1/order', { bridge, ask: withText(ask) });
      if (answer === null || answer === undefined)
        throw new BridgeRefusal('The bridge has no order for that right now.');
      return answer;
    },
  };
}
