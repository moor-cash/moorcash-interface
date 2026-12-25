import { decodeAddress } from '@moor/shielded/address';
import {
  checkUsernameWork,
  usernameTag,
  usernameWorkHour,
  verifyUsername,
} from '@moor/shielded/username';
import { isReservedUsername, usernameLook, usernameProblem } from '@moor/shielded/username-rules';

/** The parts of Cloudflare's runtime this Worker uses. */
export interface Statement {
  bind(...values: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  /** One transaction: a statement that fails undoes the ones before it. */
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}
interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface Env {
  DB: Database;
  READS: Limiter;
  WRITES: Limiter;
  /** Sites whose pages may set a name, comma-separated. */
  ORIGINS: string;
  /** Chain ids a name can be set on, comma-separated. */
  CHAINS: string;
  /** Computing asked for per sign-up, in leading zero bits. */
  WORK_BITS: string;
}
interface Context {
  waitUntil(promise: Promise<unknown>): void;
}
declare const caches: CacheStorage & { default: Cache };

/** Why a request was refused; the app turns each into a sentence. */
export type Refusal =
  | 'invalid'
  | 'reserved'
  | 'taken'
  | 'named'
  | 'work'
  | 'signature'
  | 'closed'
  | 'busy'
  | 'missing'
  | 'origin'
  | 'failed';

const STATUS: Record<Refusal, number> = {
  invalid: 400,
  reserved: 409,
  taken: 409,
  named: 409,
  work: 400,
  signature: 403,
  closed: 403,
  busy: 429,
  missing: 404,
  origin: 403,
  failed: 500,
};

class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code);
  }
}

export const PAGE_SIZE = 5_000;
const MAX_BODY_BYTES = 2_048;
const LIST_SECONDS = 300;
// Public and the same for everyone. A browser asks each time whether it changed; the edge answers for a while.
const LIST_CACHING = `public, max-age=0, must-revalidate, s-maxage=${LIST_SECONDS}`;

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'referrer-policy': 'no-referrer',
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, 'cache-control': 'no-store', ...headers },
  });

const listOf = (text: string) => text.split(',').map((part) => part.trim());

/** Who a rate limit counts: the IP address, or the /64 an IPv6 one is in, since a household holds all of it. */
export function limitKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array.from({ length: zeros }, () => '0'), ...right];
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}

async function limited(limiter: Limiter, request: Request) {
  const { success } = await limiter.limit({
    key: limitKey(request.headers.get('cf-connecting-ip') ?? 'none'),
  });
  if (!success) throw new Refused('busy');
}

const isOpen = async (db: Database) =>
  (await db.prepare('SELECT id FROM closed WHERE id = 1').first()) === null;

/** One page of a chain's list. `page` counts record ids, so an entry never moves to another page. */
async function readList(env: Env, chain: number, page: number): Promise<Response> {
  const first = page * PAGE_SIZE + 1;
  const last = first + PAGE_SIZE - 1;
  const [{ results }, newest, open] = await Promise.all([
    env.DB.prepare(
      'SELECT name, tag, signature FROM records WHERE id BETWEEN ? AND ? AND chain = ? ORDER BY id',
    )
      .bind(first, last, chain)
      .all<{ name: string; tag: string; signature: string }>(),
    env.DB.prepare('SELECT MAX(id) AS id FROM records').first<{ id: number | null }>(),
    isOpen(env.DB),
  ]);
  const body = JSON.stringify({
    names: results.map((r) => [r.name, r.tag, r.signature]),
    more: (newest?.id ?? 0) > last,
    open,
    work: Number(env.WORK_BITS),
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const etag = [...new Uint8Array(digest).subarray(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return new Response(body, {
    headers: {
      ...HEADERS,
      etag: `"${etag}"`,
      'cache-control': LIST_CACHING,
      'access-control-allow-origin': '*',
    },
  });
}

/** The address a page is cached under, whatever else the request's own URL carries. */
const listKey = (origin: string, chain: number, page: number) =>
  new Request(`${origin}/v1/names/${chain}?page=${page}`);

async function list(request: Request, env: Env, ctx: Context, chain: number, page: number) {
  const key = listKey(new URL(request.url).origin, chain, page);
  const kept = await caches.default.match(key);
  const response = kept ? new Response(kept.body, kept) : await readList(env, chain, page);
  // Cloudflare writes the zone's own browser lifetime, hours, on what comes out of its cache.
  if (kept) response.headers.set('cache-control', LIST_CACHING);
  else ctx.waitUntil(caches.default.put(key, response.clone()));
  const known = request.headers.get('if-none-match')?.replace(/^W\//, '');
  const etag = response.headers.get('etag')?.replace(/^W\//, '');
  if (known && known === etag) {
    const headers = new Headers(response.headers);
    headers.delete('content-type');
    return new Response(null, { status: 304, headers });
  }
  return response;
}

/** Drops a chain's cached pages near this server, so whoever just changed a name sees it. Elsewhere they run out. */
async function dropList(request: Request, env: Env, chain: number) {
  const newest = await env.DB.prepare('SELECT MAX(id) AS id FROM records').first<{
    id: number | null;
  }>();
  const { origin } = new URL(request.url);
  const pages = Math.floor((newest?.id ?? 0) / PAGE_SIZE) + 1;
  await Promise.all(
    Array.from({ length: pages }, (_, page) => caches.default.delete(listKey(origin, chain, page))),
  );
}

async function free(env: Env, name: string) {
  if (usernameProblem(name)) throw new Refused('invalid');
  if (isReservedUsername(name)) return { free: false };
  const known = await env.DB.prepare('SELECT 1 AS found FROM names WHERE look = ?')
    .bind(usernameLook(name))
    .first();
  return { free: known === null };
}

type Body = Record<string, unknown>;

async function readBody(request: Request): Promise<Body> {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new Refused('invalid');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES)
    throw new Refused('invalid');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new Refused('invalid');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Refused('invalid');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new Refused('invalid');
  return body as Body;
}

function text(body: Body, field: string): string {
  const value = body[field];
  if (typeof value !== 'string' || value.length > 200) throw new Refused('invalid');
  return value;
}

function nameIn(body: Body): string {
  const name = text(body, 'name');
  if (usernameProblem(name)) throw new Refused('invalid');
  return name;
}

/** An address and the chain written in it, when names can be set there. */
function addressIn(body: Body, field: string, env: Env) {
  const address = text(body, field);
  let chain: number;
  try {
    chain = Number(decodeAddress(address).chain.chainId);
  } catch {
    throw new Refused('invalid');
  }
  if (!listOf(env.CHAINS).includes(String(chain))) throw new Refused('invalid');
  return { address, chain };
}

/** Which rule an insert broke, from the column SQLite names. */
function clash(e: unknown): Refused {
  const message = e instanceof Error ? e.message : '';
  if (/UNIQUE constraint failed: records\.tag/.test(message)) return new Refused('named');
  if (/UNIQUE constraint failed: (names|records)\./.test(message)) return new Refused('taken');
  throw e;
}

// Sign-ups can close between a check and the write, so the write asks too.
const WHILE_OPEN = 'NOT EXISTS (SELECT 1 FROM closed)';
const INSERT_RECORD = `INSERT INTO records (name, chain, tag, signature) SELECT ?, ?, ?, ? WHERE ${WHILE_OPEN}`;

/**
 * Sets a name on an address, once and for good. With `from`, an address that has the name already, it is added to one
 * on another chain: both sign, so a name never has two owners.
 */
async function claim(env: Env, body: Body) {
  const name = nameIn(body);
  if (isReservedUsername(name)) throw new Refused('reserved');
  const { address, chain } = addressIn(body, 'address', env);
  const signature = text(body, 'signature');
  const tag = usernameTag(address);

  // The cheap checks first: a made-up request costs this server next to nothing.
  const bits = Number(env.WORK_BITS);
  const hour = usernameWorkHour(Date.now());
  const work = text(body, 'work');
  // The device names the hour, and its clock may run ahead of this one as well as behind.
  if (
    ![hour, hour - 1, hour + 1].some((h) => checkUsernameWork({ name, tag, hour: h, bits }, work))
  )
    throw new Refused('work');
  if (!verifyUsername(address, { action: 'claim', name }, signature))
    throw new Refused('signature');
  const from = body.from === undefined ? null : addressIn(body, 'from', env);
  if (
    from &&
    !verifyUsername(
      from.address,
      { action: 'add', name, newAddress: address },
      text(body, 'fromSignature'),
    )
  )
    throw new Refused('signature');

  const done = { chain, record: { name, tag, signature } };
  // The answer to an earlier try may have been lost on the way: the same request again is not a clash.
  const same = await env.DB.prepare('SELECT 1 AS found FROM records WHERE tag = ? AND name = ?')
    .bind(tag, name)
    .first();
  if (same) return done;

  try {
    if (from) {
      const added = await env.DB.prepare(
        `${INSERT_RECORD} AND EXISTS (SELECT 1 FROM records WHERE name = ? AND tag = ?)`,
      )
        .bind(name, chain, tag, signature, name, usernameTag(from.address))
        .run();
      if (added.meta.changes === 0)
        throw new Refused((await isOpen(env.DB)) ? 'missing' : 'closed');
    } else {
      const [added] = await env.DB.batch([
        env.DB.prepare(`INSERT INTO names (name, look) SELECT ?, ? WHERE ${WHILE_OPEN}`).bind(
          name,
          usernameLook(name),
        ),
        env.DB.prepare(INSERT_RECORD).bind(name, chain, tag, signature),
      ]);
      if (added?.meta.changes === 0) throw new Refused('closed');
    }
  } catch (e) {
    throw e instanceof Refused ? e : clash(e);
  }
  return done;
}

async function route(request: Request, env: Env, ctx: Context): Promise<Response> {
  const url = new URL(request.url);
  const at = `${request.method} ${url.pathname}`;

  const names = /^GET \/v1\/names\/(\d{1,10})$/.exec(at);
  if (names) {
    const chain = Number(names[1]);
    const page = url.searchParams.get('page') ?? '0';
    if (!listOf(env.CHAINS).includes(String(chain)) || !/^\d{1,4}$/.test(page))
      throw new Refused('invalid');
    await limited(env.READS, request);
    return list(request, env, ctx, chain, Number(page));
  }

  const wanted = /^GET \/v1\/free\/([a-z0-9.]{1,20})$/.exec(at);
  if (wanted) {
    await limited(env.READS, request);
    return json(await free(env, wanted[1]!), 200, { 'access-control-allow-origin': '*' });
  }

  if (at !== 'POST /v1/claim') throw new Refused('missing');
  await limited(env.WRITES, request);
  const { chain, record } = await claim(env, await readBody(request));
  await dropList(request, env, chain);
  return json(record);
}

/** A page elsewhere may read the public list, but only Moor's own can ask a browser to change a name. */
function writeHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin');
  if (origin === null) return {};
  if (!listOf(env.ORIGINS).includes(origin)) throw new Refused('origin');
  return { 'access-control-allow-origin': origin, vary: 'origin' };
}

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    // A server for https pages answers over https only; the one on this computer has an http page.
    if (url.protocol === 'http:' && listOf(env.ORIGINS).every((o) => o.startsWith('https:'))) {
      url.protocol = 'https:';
      return Response.redirect(url.href, 301);
    }
    let cors: Record<string, string> = { 'access-control-allow-origin': '*' };
    try {
      if (request.method === 'POST' || request.method === 'OPTIONS') {
        cors = {};
        cors = writeHeaders(request, env);
      }
      if (request.method === 'OPTIONS')
        return new Response(null, {
          status: 204,
          headers: {
            ...HEADERS,
            ...cors,
            'access-control-allow-methods': 'POST',
            'access-control-allow-headers': 'content-type',
            'access-control-max-age': '86400',
          },
        });
      const response = await route(request, env, ctx);
      if (request.method === 'POST')
        for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
      return response;
    } catch (e) {
      // Nothing about the fault goes out, and nothing is logged: a message could hold what was sent.
      const code = e instanceof Refused ? e.code : 'failed';
      return json({ error: code }, STATUS[code], cors);
    }
  },
};
