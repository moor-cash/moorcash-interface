import {
  BRIDGES,
  SOLANA_CHAIN,
  bridgeQuestion,
  bridgesFor,
  priceAsk,
} from '@moor/shielded/bridges';
import type { BridgeAsk, BridgeName } from '@moor/shielded/bridges';

/** The parts of Cloudflare's runtime this Worker uses. */
interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface Env {
  ASKS: Limiter;
  /** Sites whose pages may ask, comma-separated. */
  ORIGINS: string;
  /** Bridges that get no money for now, comma-separated: nobody is given their price or an order of theirs. */
  CLOSED?: string;
  /** Keys the bridges gave Moor. Without one a bridge answers fewer questions, or none. */
  RELAY_KEY?: string;
  LIFI_KEY?: string;
  DEBRIDGE_KEY?: string;
  MAYAN_KEY?: string;
}
interface Running {
  /** Keeps a request going after whoever sent it has left. */
  waitUntil(work: Promise<unknown>): void;
}

/** Why a request was refused; the app turns each into a sentence. */
export type Refusal = 'invalid' | 'origin' | 'busy' | 'missing' | 'failed';
const STATUS: Record<Refusal, number> = {
  invalid: 400,
  origin: 403,
  busy: 429,
  missing: 404,
  failed: 500,
};
class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code);
  }
}

const EVM_CHAINS = [1, 56, 4663, 8453];
const MAX_BODY_BYTES = 2_048;
const MAX_ANSWER_BYTES = 262_144;
const ANSWER_WITHIN_MS = 8_000;
/** Everybody who asks for the same price within this time gets the same one. */
const PRICE_FOR_MS = 10_000;
const MAX_PRICES = 200;

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'referrer-policy': 'no-referrer',
};
const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...headers } });

type Fields = Record<string, unknown>;
const invalid = (): never => {
  throw new Refused('invalid');
};
const fields = (value: unknown): Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Fields)
    : invalid();

const readChain = (value: unknown): number =>
  typeof value === 'number' && (value === SOLANA_CHAIN || EVM_CHAINS.includes(value))
    ? value
    : invalid();

/** A token or a wallet: a Solana key, or an EVM address with zeros before it. */
const readWord = (chain: number, value: unknown): BridgeAsk['give'] => {
  const form = chain === SOLANA_CHAIN ? /^0x[0-9a-f]{64}$/ : /^0x0{24}[0-9a-f]{40}$/;
  return typeof value === 'string' && form.test(value) ? (value as BridgeAsk['give']) : invalid();
};

/** What is wanted, without whose it is. */
function readTrade(given: Fields): Omit<BridgeAsk, 'sender' | 'receiver' | 'arrival'> {
  const [fromChain, toChain] = [readChain(given.fromChain), readChain(given.toChain)];
  const { amount, takeDecimals } = given;
  if (fromChain === toChain) invalid();
  if (typeof amount !== 'string' || !/^[1-9]\d{0,77}$/.test(amount)) return invalid();
  if (!Number.isInteger(takeDecimals) || Number(takeDecimals) < 0 || Number(takeDecimals) > 36) {
    return invalid();
  }
  return {
    fromChain,
    toChain,
    give: readWord(fromChain, given.give),
    take: readWord(toChain, given.take),
    takeDecimals: Number(takeDecimals),
    amount: BigInt(amount),
  };
}

const openBridges = ({ CLOSED = '' }: Env): BridgeName[] => {
  const closed = CLOSED.toLowerCase()
    .split(',')
    .map((name) => name.trim());
  return BRIDGES.filter((name) => !closed.includes(name));
};
const bridgesOf = (question: BridgeAsk, env: Env) => {
  const open = openBridges(env);
  return bridgesFor(question).filter((name) => open.includes(name));
};

/** Two of them take their key in a header, and two in the address of the question. */
const withKey = (bridge: BridgeName, url: string, env: Env) => {
  const headers: Record<string, string> = {};
  const to = new URL(url);
  if (bridge === 'relay' && env.RELAY_KEY) headers['x-api-key'] = env.RELAY_KEY;
  if (bridge === 'lifi' && env.LIFI_KEY) headers['x-lifi-api-key'] = env.LIFI_KEY;
  if (bridge === 'debridge' && env.DEBRIDGE_KEY) {
    to.searchParams.set('accesstoken', env.DEBRIDGE_KEY);
  }
  if (bridge === 'mayan' && env.MAYAN_KEY) to.searchParams.set('apiKey', env.MAYAN_KEY);
  return { url: to.href, headers };
};

/** Reads an answer up to a size no real one has. */
async function bounded(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_ANSWER_BYTES) {
      void reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(whole);
}

/** What the bridge says, as it says it: whoever asked checks it. Null when it says nothing that can be read. */
async function ask(bridge: BridgeName, question: BridgeAsk, env: Env): Promise<unknown> {
  const request = bridgeQuestion(bridge, question);
  if (!request) return null;
  const { method, body } = request;
  const { url, headers } = withKey(bridge, request.url, env);
  const answered = async (): Promise<unknown> => {
    const response = await fetch(url, {
      method,
      headers: {
        accept: 'application/json',
        ...(body && { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
      // A key must not follow a bridge to another address.
      redirect: 'manual',
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    const text = await bounded(response);
    return response.ok && text !== null ? JSON.parse(text) : null;
  };
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), ANSWER_WITHIN_MS));
  return Promise.race([answered().catch(() => null), late]);
}

const words = (question: BridgeAsk) => ({ ...question, amount: String(question.amount) });

interface Price {
  at: number;
  asked: unknown;
  answers: Promise<{ bridge: BridgeName; answer: unknown }>[];
}
/** In the memory of one running copy of this Worker, and gone with it. No address is in here: none was given. */
const prices = new Map<string, Price>();

/** What was asked and then each bridge's answer as it comes, a line each: the quickest waits for none of the others. */
function lineByLine({ asked, answers }: Price): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const line = (value: unknown) => encoder.encode(`${JSON.stringify(value)}\n`);
  return new ReadableStream({
    start: (to) => {
      to.enqueue(line({ asked }));
      const told = answers.map(async (one) => to.enqueue(line(await one)));
      // Whoever asked may have left meanwhile.
      void Promise.all(told).then(
        () => to.close(),
        () => undefined,
      );
    },
  });
}

/**
 * Every bridge's price for a rounded amount. The addresses in the question are made up here, so there is nothing in it
 * about who wants to know.
 */
function askPrices(given: Fields, env: Env, running: Running) {
  if ('sender' in given || 'receiver' in given || 'arrival' in given) invalid();
  const trade = readTrade(given);
  const nobody = `0x${'0'.repeat(64)}` as const;
  const question = priceAsk({ ...trade, sender: nobody, receiver: nobody, arrival: nobody });
  if (question.amount !== trade.amount) invalid();

  const key = JSON.stringify(words({ ...question, sender: '0x', receiver: '0x', arrival: '0x' }));
  const now = Date.now();
  const known = prices.get(key);
  if (known && now - known.at < PRICE_FOR_MS) return lineByLine(known);
  const answers = bridgesOf(question, env).map(async (bridge) => ({
    ...{ bridge, answer: await ask(bridge, question, env) },
  }));
  // Others wait for the same answers, so they come even if the one who asked first leaves.
  running.waitUntil(Promise.all(answers));
  const price = { at: now, asked: words(question), answers };
  prices.delete(key);
  prices.set(key, price);
  for (const [old, { at }] of prices) {
    if (now - at < PRICE_FOR_MS && prices.size <= MAX_PRICES) break;
    prices.delete(old);
  }
  return lineByLine(price);
}

/** The chosen bridge's own order, for the real amount and the crossing's own accounts. */
async function askOrder(given: Fields, env: Env) {
  const bridge = BRIDGES.find((name) => name === given.bridge) ?? invalid();
  const details = fields(given.ask);
  const trade = readTrade(details);
  const question: BridgeAsk = {
    ...trade,
    sender: readWord(trade.fromChain, details.sender),
    receiver: readWord(trade.toChain, details.receiver),
    arrival: readWord(trade.toChain, details.arrival),
  };
  if (!bridgesOf(question, env).includes(bridge)) invalid();
  return JSON.stringify({ answer: await ask(bridge, question, env) });
}

type Answered = string | ReadableStream<Uint8Array>;
type Route = (given: Fields, env: Env, running: Running) => Answered | Promise<Answered>;
const ROUTES: Readonly<Record<string, Route>> = {
  '/v1/prices': askPrices,
  '/v1/order': askOrder,
};

async function readBody(request: Request): Promise<Fields> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) invalid();
  try {
    return fields(JSON.parse(text));
  } catch {
    return invalid();
  }
}

/** Who the limit counts: the IP address, or the /64 an IPv6 one is in, since a household holds all of it. */
const limitKey = (ip: string) =>
  ip.includes(':') ? (ip.split('::')[0] ?? '').split(':').slice(0, 4).join(':') : ip;

async function handle(request: Request, env: Env, running: Running): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/health' && request.method === 'GET') {
    return json({ ok: true, bridges: openBridges(env) }, 200);
  }
  const route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
  const origin = request.headers.get('origin') ?? '';
  const allowed = env.ORIGINS.split(',').some((site) => site.trim() === origin);
  const cors: Record<string, string> = allowed
    ? { 'access-control-allow-origin': origin, vary: 'origin' }
    : {};
  try {
    if (!route) throw new Refused('missing');
    if (!allowed) throw new Refused('origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '86400',
        },
      });
    }
    if (request.method !== 'POST') throw new Refused('missing');
    const ip = request.headers.get('cf-connecting-ip') ?? 'none';
    if (!(await env.ASKS.limit({ key: limitKey(ip) })).success) throw new Refused('busy');
    const body = await route(await readBody(request), env, running);
    return new Response(body, { status: 200, headers: { ...HEADERS, ...cors } });
  } catch (error) {
    // Nothing is written down about it: the request says what somebody was about to swap.
    const code = error instanceof Refused ? error.code : 'failed';
    return json({ error: code }, STATUS[code], cors);
  }
}

export default { fetch: handle };
