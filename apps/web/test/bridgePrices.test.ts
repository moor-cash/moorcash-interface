import { pad } from 'viem';
import type { Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BridgeAsk } from '@moor/shielded/bridges';
import mayan from '../../../packages/shielded/test/fixtures/bridges/mayan-base-bnb.json';
import { bridgePrices } from '../src/lib/bridgePrices';
import { NoAnswerError } from '../src/lib/keepAsking';

const SERVER = 'https://quotes.example';
const word = (address: string) => pad(address.toLowerCase() as Hex);
const SENDER = word('0x00000000000000000000000000000000000a11ce');
const RECEIVER = word('0x0000000000000000000000000000000000000b0b');
const ask: BridgeAsk = {
  fromChain: 8453,
  toChain: 56,
  give: word('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'),
  take: word('0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'),
  takeDecimals: 18,
  // The recorded answer is about 100 USDC.
  amount: 104_456_789n,
  sender: SENDER,
  receiver: RECEIVER,
  arrival: RECEIVER,
};

let sent: { url: string; body: Record<string, unknown> }[];
let reply: () => Response | Promise<Response>;
const prices = bridgePrices(SERVER);
/** What the server says back: the rounded question and each bridge's own words. */
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const answers = (of: Record<string, unknown>) => () =>
  new Response(
    [
      line({ asked: sent.at(-1)!.body }),
      ...Object.entries(of).map(([bridge, answer]) => line({ bridge, answer })),
    ].join(''),
  );

beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(init.body as string) as Record<string, unknown> });
    expect(init).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' });
    return Promise.resolve(reply());
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the prices of the bridges', () => {
  it('are asked without an address and with a rounded amount, and worked out for the real one', async () => {
    reply = answers({ mayan: mayan.answer, relay: null, debridge: {} });
    const offers = await prices.offers(ask);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`${SERVER}/v1/prices`);
    expect(sent[0]!.body).toEqual({
      ...{ fromChain: 8453, toChain: 56, give: ask.give, take: ask.take, takeDecimals: 18 },
      amount: '100000000',
    });
    expect(JSON.stringify(sent)).not.toMatch(/a11ce|b0b|104456789/);
    // The ones with nothing to offer are left out.
    expect(offers.map(({ offer }) => offer.bridge)).toEqual(['mayan']);
    const [best] = offers;
    expect(best!.asked).toBe(100_000_000n);
    // Worked out for 104.456789 USDC, of which Mayan keeps next to nothing.
    expect(best!.offer.arrives).toBeGreaterThan(104n * 10n ** 18n);
    expect(best!.offer.arrives).toBeLessThan(ask.amount * 10n ** 12n);
  });

  it('are told as each bridge answers, however the lines are cut up on the way', async () => {
    let to!: ReadableStreamDefaultController<Uint8Array>;
    const say = (text: string) => to.enqueue(new TextEncoder().encode(text));
    reply = () =>
      new Response(
        new ReadableStream<Uint8Array>({ start: (controller) => void (to = controller) }),
      );
    const told: string[][] = [];
    const all = prices.offers(ask, (some) => told.push(some.map(({ offer }) => offer.bridge)));
    await vi.waitFor(() => expect(to).toBeDefined());
    const mine = line({ bridge: 'mayan', answer: mayan.answer });
    say(line({ asked: sent.at(-1)!.body }) + mine.slice(0, 40));
    say(mine.slice(40));
    await vi.waitFor(() => expect(told).toEqual([['mayan']]));
    // A bridge without an offer changes nothing for whoever waits.
    say(line({ bridge: 'debridge', answer: null }));
    to.close();
    expect((await all).map(({ offer }) => offer.bridge)).toEqual(['mayan']);
    expect(told).toHaveLength(1);
  });

  it('are those that came when the rest is cut off', async () => {
    let to!: ReadableStreamDefaultController<Uint8Array>;
    reply = () =>
      new Response(
        new ReadableStream<Uint8Array>({ start: (controller) => void (to = controller) }),
      );
    const all = prices.offers(ask);
    await vi.waitFor(() => expect(to).toBeDefined());
    const text =
      line({ asked: sent.at(-1)!.body }) + line({ bridge: 'mayan', answer: mayan.answer });
    to.enqueue(new TextEncoder().encode(text));
    await new Promise((resolve) => setTimeout(resolve, 5));
    to.error(new TypeError('network error'));
    expect((await all).map(({ offer }) => offer.bridge)).toEqual(['mayan']);
  });

  it('are unknown when it is cut off before the first of them', async () => {
    reply = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (to) => {
            if (sent.length > 1) return to.error(new TypeError('network error'));
            to.enqueue(new TextEncoder().encode(line({ asked: sent.at(-1)!.body })));
            sent.push(sent[0]!);
          },
        }),
      );
    await expect(prices.offers(ask)).rejects.toBeInstanceOf(NoAnswerError);
  });

  it('are not asked about when no bridge goes there', async () => {
    expect(await prices.offers({ ...ask, toChain: ask.fromChain })).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('say that nobody answered, which is not the same as no price', async () => {
    for (const one of [
      () => new Response('', { status: 502 }),
      () => Response.json({ error: 'busy' }, { status: 429 }),
      () => Response.json({ nothing: true }),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      reply = one;
      await expect(prices.offers(ask)).rejects.toBeInstanceOf(NoAnswerError);
    }
  });
});

describe('the order of the bridge that was chosen', () => {
  it('is asked with the real details', async () => {
    reply = () => Response.json({ answer: { steps: [] } });
    expect(await prices.order('relay', ask)).toEqual({ steps: [] });
    expect(sent).toEqual([
      {
        url: `${SERVER}/v1/order`,
        body: { bridge: 'relay', ask: { ...ask, amount: '104456789' } },
      },
    ]);
  });

  it('is refused when the bridge has none', async () => {
    reply = () => Response.json({ answer: null });
    await expect(prices.order('relay', ask)).rejects.toMatchObject({ name: 'BridgeRefusal' });
  });
});
