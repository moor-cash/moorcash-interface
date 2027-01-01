import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import server from '../src/server';
import type { Env } from '../src/server';

const APP = 'https://moor.cash';
const word = (end: string) => `0x${end.padStart(64, '0')}`;
const PRICE = {
  fromChain: 8453,
  toChain: 56,
  give: word('833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
  take: word('8ac76a51cc950d9822d68b83fe1ad97b32cd580d'),
  takeDecimals: 18,
  amount: '120000000',
};
const [SENDER, RECEIVER] = [word('a1'.repeat(20)), word('b2'.repeat(20))];
const ORDER = {
  ...PRICE,
  amount: '123456789',
  sender: SENDER,
  receiver: RECEIVER,
  arrival: RECEIVER,
};

let asked: { url: string; init: RequestInit }[];
let answer: (url: string) => Response | Promise<Response>;
let free: boolean;
let clock = 1_800_000_000_000;
const env = (more: Partial<Env> = {}): Env => ({
  ORIGINS: APP,
  ASKS: { limit: () => Promise.resolve({ success: free }) },
  ...more,
});
const running = { waitUntil: () => undefined };
const post = (path: string, body: unknown, origin = APP, settings = env()) =>
  server.fetch(
    new Request(`https://quotes.moor.cash${path}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    settings,
    running,
  );
/** The prices come a line at a time: what was asked, then each bridge as it answers. */
const linesOf = (text: string) =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
const pricesIn = async (response: Response) => {
  const [first, ...rest] = linesOf(await response.text());
  const answers = Object.fromEntries(rest.map(({ bridge, answer }) => [bridge as string, answer]));
  return { asked: first!.asked as Record<string, unknown>, answers };
};
const everything = () => JSON.stringify(asked.map(({ url, init }) => [url, init]));

beforeEach(() => {
  // Always later than the test before, whose prices are still remembered.
  vi.useFakeTimers({ now: (clock += 3_600_000) });
  [asked, free] = [[], true];
  answer = (url) => Response.json({ from: new URL(url).hostname });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return Promise.resolve(answer(url));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a bridge that is closed', () => {
  const closed = env({ CLOSED: 'Relay, lifi' });
  const over = (bridge: string) =>
    post('/v1/order', { bridge, ask: ORDER }, APP, closed).then(({ status }) => status);

  it('is asked for no price and gets no order, while the others go on', async () => {
    const response = await post('/v1/prices', PRICE, APP, closed);
    const { answers } = await pricesIn(response);
    expect(Object.keys(answers).sort()).toEqual(['debridge', 'mayan']);
    expect(everything()).not.toMatch(/relay|li\.fi|li\.quest/i);
    asked = [];
    expect(await over('relay')).toBe(400);
    expect(asked).toEqual([]);
    expect(await over('debridge')).toBe(200);
  });

  it('shows in the health answer, so that a slip in its name is seen', async () => {
    const health = async (settings: Env): Promise<unknown> =>
      (
        await server.fetch(new Request('https://quotes.moor.cash/health'), settings, running)
      ).json();
    expect(await health(closed)).toEqual({ ok: true, bridges: ['mayan', 'debridge'] });
    expect(await health(env({ CLOSED: 'rellay' }))).toMatchObject({
      bridges: ['relay', 'mayan', 'debridge', 'lifi'],
    });
  });
});

describe('prices', () => {
  it('come from every bridge that serves the two chains, asked with addresses nobody has', async () => {
    const response = await post('/v1/prices', PRICE);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBe(APP);
    const { asked: ask, answers } = await pricesIn(response);
    expect(ask).toMatchObject(PRICE);
    expect(ask.sender).toMatch(/^0x0{24}[0-9a-f]{40}$/);
    expect(Object.keys(answers).sort()).toEqual(['debridge', 'lifi', 'mayan', 'relay']);
    expect(asked).toHaveLength(4);
    expect(everything()).not.toContain('203.0.113.9');
  });

  it('come one by one, so the quickest bridge waits for none of the others', async () => {
    let late!: (response: Response) => void;
    answer = (url) =>
      url.includes('li.quest')
        ? new Promise((resolve) => (late = resolve))
        : Response.json({ from: new URL(url).hostname });
    const reader = (await post('/v1/prices', PRICE)).body!.getReader();
    let text = '';
    const next = async () => {
      const { done, value } = await reader.read();
      text += value ? new TextDecoder().decode(value) : '';
      return !done;
    };
    while (linesOf(text).length < 4) await next();
    expect(text).not.toContain('lifi');
    // Somebody who asks meanwhile gets what is known, and waits for the same answer.
    const again = post('/v1/prices', PRICE).then(pricesIn);
    late(Response.json({ from: 'li.quest' }));
    while (await next());
    expect(linesOf(text).at(-1)).toEqual({ bridge: 'lifi', answer: { from: 'li.quest' } });
    expect((await again).answers.lifi).toEqual({ from: 'li.quest' });
    expect(asked).toHaveLength(4);
  });

  it('are refused for an amount that is not rounded, or with anybody’s address in the question', async () => {
    expect((await post('/v1/prices', { ...PRICE, amount: '123000000' })).status).toBe(400);
    expect((await post('/v1/prices', ORDER)).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('are shared for a few seconds, so a busy pair does not use up a bridge', async () => {
    const first = await pricesIn(await post('/v1/prices', PRICE));
    expect(await pricesIn(await post('/v1/prices', PRICE))).toEqual(first);
    expect(asked).toHaveLength(4);
    vi.advanceTimersByTime(11_000);
    await post('/v1/prices', PRICE);
    expect(asked).toHaveLength(8);
  });

  it('go on without a bridge that fails, is busy, says too much or never answers', async () => {
    answer = (url) => {
      if (url.includes('relay')) return Promise.reject(new Error('down'));
      if (url.includes('li.quest')) return new Response('{}', { status: 429 });
      if (url.includes('mayan')) return new Response('x'.repeat(600_000));
      return new Promise(() => undefined);
    };
    const response = post('/v1/prices', PRICE);
    await vi.advanceTimersByTimeAsync(9_000);
    const { answers } = await pricesIn(await response);
    expect(answers).toEqual({ relay: null, mayan: null, debridge: null, lifi: null });
  });
});

describe('the order', () => {
  it('asks one bridge, with the real amount and accounts, and is not kept', async () => {
    for (let i = 0; i < 2; i++) {
      const response = await post('/v1/order', { bridge: 'relay', ask: ORDER });
      expect(await response.json()).toEqual({ answer: { from: 'api.relay.link' } });
    }
    expect(asked).toHaveLength(2);
    expect(everything().toLowerCase()).toContain('a1'.repeat(20));
    expect(everything()).toContain('123456789');
  });

  it('is refused for a bridge that does not go there or is not known', async () => {
    const toRobinhood = { ...ORDER, toChain: 4663 };
    expect((await post('/v1/order', { bridge: 'mayan', ask: toRobinhood })).status).toBe(400);
    expect((await post('/v1/order', { bridge: 'constructor', ask: ORDER })).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

it('gives each key to its own bridge only', async () => {
  const keys = {
    ...{ RELAY_KEY: 'relay-secret', LIFI_KEY: 'lifi-secret' },
    ...{ DEBRIDGE_KEY: 'debridge-secret', MAYAN_KEY: 'mayan-secret' },
  };
  const response = await post('/v1/prices', { ...PRICE, amount: '130000000' }, APP, env(keys));
  const of = (part: string) =>
    JSON.stringify([...new Headers(asked.find(({ url }) => url.includes(part))!.init.headers)]);
  expect(of('relay.link')).toContain('relay-secret');
  expect(of('relay.link')).not.toContain('lifi-secret');
  expect(of('li.quest')).toContain('lifi-secret');
  const urlOf = (part: string) => new URL(asked.find(({ url }) => url.includes(part))!.url);
  for (const other of ['mayan', 'dln']) expect(of(other)).not.toContain('secret');
  for (const other of ['relay.link', 'li.quest']) expect(urlOf(other).href).not.toContain('secret');
  expect(urlOf('mayan').searchParams.get('apiKey')).toBe('mayan-secret');
  expect(urlOf('dln').searchParams.get('accesstoken')).toBe('debridge-secret');
  expect(urlOf('dln').href).not.toContain('mayan-secret');
  expect(await response.text()).not.toContain('secret');
});

describe('a request', () => {
  it.each([
    ['another chain', { toChain: 10 }],
    ['the chain it leaves', { toChain: 8453 }],
    ['a token that is no word', { give: '0x1234' }],
    ['an address where an EVM chain has none', { take: `0x${'ff'.repeat(32)}` }],
    ['no amount', { amount: '0' }],
    ['an amount that is no number', { amount: '1e9' }],
    ['decimals no coin has', { takeDecimals: 400 }],
  ])('with %s is refused', async (_, change) => {
    expect((await post('/v1/prices', { ...PRICE, ...change })).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('that is no JSON, or far too long, is refused', async () => {
    expect((await post('/v1/prices', '{')).status).toBe(400);
    expect((await post('/v1/prices', JSON.stringify({ x: 'x'.repeat(5_000) }))).status).toBe(400);
  });

  it('from another site or too often is refused', async () => {
    expect((await post('/v1/prices', PRICE, 'https://example.org')).status).toBe(403);
    free = false;
    expect((await post('/v1/prices', PRICE)).status).toBe(429);
    expect(asked).toEqual([]);
  });

  it('for anything else finds nothing', async () => {
    const get = (path: string, method = 'GET') =>
      server.fetch(
        new Request(`https://quotes.moor.cash${path}`, { method, headers: { origin: APP } }),
        env(),
        running,
      );
    expect((await get('/v1/prices')).status).toBe(404);
    expect((await get('/health')).status).toBe(200);
    const preflight = await get('/v1/prices', 'OPTIONS');
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-methods')).toBe('POST');
  });
});
