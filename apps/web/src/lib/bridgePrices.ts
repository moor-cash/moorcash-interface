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
/** Null for an answer that is no offer, or not for what was asked. */
const offerIn = (bridge: BridgeName, question: BridgeAsk, answer: unknown): BridgeOffer | null => {
  try {
    return readOffer(bridge, question, answer);
  } catch {
    return null;
  }
};
const withText = (ask: Partial<BridgeAsk>) => ({ ...ask, amount: String(ask.amount) });

/** The lines of an answer, each as soon as it is whole. */
async function* linesOf(response: Response): AsyncGenerator<Record<string, unknown>> {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) return;
    const lines = (rest + part.value).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines.filter(Boolean)) yield JSON.parse(line) as Record<string, unknown>;
  }
}

export function bridgePrices(server: string) {
  const post = async (path: string, body: unknown): Promise<Response> => {
    try {
      const response = await fetch(`${server}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...{ referrerPolicy: 'no-referrer', credentials: 'omit' },
      });
      if (!response.ok) throw new Error(`The price server answered ${response.status}.`);
      return response;
    } catch (e) {
      throw noAnswer(e);
    }
  };

  return {
    /**
     * Every bridge's offer for this; one that offers nothing is left out. A bridge can take seconds longer than the
     * others, so `onSome` gets those that are there each time one more is.
     */
    offers: async (
      ask: BridgeAsk,
      onSome?: (some: PricedOffer[]) => void,
    ): Promise<PricedOffer[]> => {
      if (bridgesFor(ask).length === 0) return [];
      const rounded = priceAsk(ask);
      const { fromChain, toChain, give, take, takeDecimals, amount } = rounded;
      const response = await post(
        '/v1/prices',
        withText({ fromChain, toChain, give, take, takeDecimals, amount }),
      );
      const offers: PricedOffer[] = [];
      let question: BridgeAsk | undefined;
      try {
        for await (const { asked, bridge: name, answer } of linesOf(response)) {
          // The addresses in the question are the server's own inventions, which an answer repeats.
          if (asked) question = { ...rounded, ...asked, amount };
          const bridge = BRIDGES.find((known) => known === name);
          if (!question || !bridge || !answer) continue;
          const offer = offerIn(bridge, question, answer);
          if (!offer) continue;
          offers.push({ offer: scaledOffer(offer, ask.amount, amount), answer, asked: amount });
          onSome?.([...offers]);
        }
      } catch (e) {
        // Cut off on the way. What came before is as good as ever.
        if (offers.length === 0) throw noAnswer(e);
      }
      if (!question) throw noAnswer();
      return offers;
    },
    /** The chosen bridge's answer to the real question, for the library to check and write the order from. */
    order: async (bridge: BridgeName, ask: BridgeAsk): Promise<unknown> => {
      const response = await post('/v1/order', { bridge, ask: withText(ask) });
      const { answer } = await response.json().then(
        (body) => body as { answer?: unknown },
        (e: unknown) => {
          throw noAnswer(e);
        },
      );
      if (answer === null || answer === undefined)
        throw new BridgeRefusal('The bridge has no order for that right now.');
      return answer;
    },
  };
}
