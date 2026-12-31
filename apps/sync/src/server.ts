import { SAVE_NONCE_BYTES, SAVE_SIZES, SAVE_TOKEN_BYTES } from '@moor/shielded/save-work';
import { TRANSACTION_BYTES } from '@moor/shielded/transaction-list';

import { extend, listName, mostAsked, piecesUpTo } from './list';
import type { ListRow, Tools } from './list';
import { fromBase64 } from './platform';
import type { Chain, Context, Limiter, ListEnv, SaveEnv } from './platform';
import { Refused, STATUS } from './refused';
import type { loadParents } from './roots';
import { clearOut, openSave, putSave } from './saves';

export interface Env extends ListEnv, SaveEnv {
  CHAINS: Chain[];
  /** Counted only when the cache does not have what is asked for. */
  READS: Limiter;
  OPENS: Limiter;
  WRITES: Limiter;
  /** Sites whose pages may open and write saves, comma-separated. */
  ORIGINS: string;
}
declare const caches: CacheStorage & { default: Cache };

/** Groups and roots come in files of so many, from a multiple of it on. The newest file is shorter. */
const FILE_GROUPS = 64;
const FILE_ROOTS = 4_096;
const FILE_NAMES = 16;
/** How far behind the list a device may be that is still working with an earlier head. */
const RECENT_GROUPS = 64;
/** Groups nobody has signed for yet that the newest names go through. */
const MOST_UNSIGNED = 64;

/** What a run may ask of other servers on the free plan. */
export const MOST_REQUESTS = 50;
/** Readings of the chains in one run: each asks four times while no node fails. */
export const MOST_READS = 7;

const FOR_GOOD = 'public, max-age=31536000, immutable';
// A browser asks each time; the edge answers for a while.
const HEAD_CACHING = 'public, max-age=0, must-revalidate, s-maxage=20';

const ID_LENGTH = 64;
const LONGEST_SAVE = SAVE_TOKEN_BYTES + SAVE_NONCE_BYTES + Math.max(...SAVE_SIZES);

const MINUTE_MS = 60_000;
const DAY_MINUTES = 1_440;

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'referrer-policy': 'no-referrer',
};
const EVERYONE = { 'access-control-allow-origin': '*' };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });

const binary = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string>) =>
  new Response(body, {
    headers: { ...HEADERS, 'content-type': 'application/octet-stream', ...headers },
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

/** What the cache has for this path, or what `make` makes, which then stays there. */
async function kept(
  request: Request,
  env: Env,
  ctx: Context,
  caching: string,
  make: () => Promise<Response>,
): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  const key = new Request(origin + pathname);
  const found = await caches.default.match(key);
  if (found) {
    const response = new Response(found.body, found);
    // Cloudflare writes the zone's own browser lifetime, hours, on what comes out of its cache.
    response.headers.set('cache-control', caching);
    return response;
  }
  await limited(env.READS, request);
  const response = await make();
  ctx.waitUntil(caches.default.put(key, response.clone()));
  return response;
}

const rowOf = (env: Env, chain: Chain) =>
  env.LISTS.prepare('SELECT * FROM lists WHERE name = ?').bind(listName(chain)).first<ListRow>();

/** As far as both builders say the same. */
async function head(env: Env, chain: Chain): Promise<Response> {
  const row = await rowOf(env, chain);
  if (!row || row.signed_groups === 0) throw new Refused('missing');
  const { signed_groups: groups, digest, signature } = row;
  return json({ edition: chain.edition, groups, digest, signature }, 200, {
    ...EVERYONE,
    'cache-control': HEAD_CACHING,
  });
}

/** The values of one column for these groups in a row, all of them or none. */
async function column(
  env: Env,
  chain: Chain,
  field: 'rows' | 'root' | 'names',
  first: number,
  count: number,
) {
  const { results } = await env.LISTS.prepare(
    `SELECT ${field} AS value FROM groups WHERE name = ? AND number BETWEEN ? AND ? ORDER BY number`,
  )
    .bind(listName(chain), first, first + count - 1)
    .all<{ value: string }>();
  if (results.length !== count) throw new Refused('missing');
  return results.map(({ value }) => fromBase64(value));
}

function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function inFile(env: Env, chain: Chain, first: number, count: number, size: number) {
  if (first % size !== 0 || count < 1 || count > size) throw new Refused('invalid');
  await upTo(env, chain, first + count, count === size);
}

/**
 * Only what both builders have said goes out, since it stays in caches for good. A file that is not whole ends where
 * the list does, or did a little while ago: any other length would be one more file to make for whoever thinks of it.
 */
async function upTo(env: Env, chain: Chain, end: number, isWhole = false) {
  const { signed_groups: signed = 0 } =
    (await env.LISTS.prepare('SELECT signed_groups FROM lists WHERE name = ?')
      .bind(listName(chain))
      .first<Pick<ListRow, 'signed_groups'>>()) ?? {};
  if (end > signed || (!isWhole && end < signed - RECENT_GROUPS)) throw new Refused('missing');
}

/** The length of each group, 4 bytes little-endian, and then the groups. */
async function groupFile(env: Env, chain: Chain, first: number, count: number) {
  await inFile(env, chain, first, count, FILE_GROUPS);
  const groups = await column(env, chain, 'rows', first, count);
  const lengths = new DataView(new ArrayBuffer(4 * count));
  groups.forEach((group, i) => lengths.setUint32(4 * i, group.length, true));
  return joined([new Uint8Array(lengths.buffer), ...groups]);
}

async function rootFile(env: Env, chain: Chain, first: number, count: number) {
  await inFile(env, chain, first, count, FILE_ROOTS);
  return joined(await column(env, chain, 'root', first, count));
}

/** The transactions each group is made of, one after the other. One that two groups share is in it twice. */
async function nameFile(env: Env, chain: Chain, first: number, count: number) {
  if (!chain.names) throw new Refused('missing');
  await inFile(env, chain, first, count, FILE_NAMES);
  return joined(await column(env, chain, 'names', first, count));
}

/**
 * The transactions from the last signed group on, so that they go on from where the list ends, after the block up to
 * which none is missing.
 */
async function newest(env: Env, chain: Chain): Promise<Response> {
  const row = await rowOf(env, chain);
  if (!chain.names || !row || row.signed_groups === 0) throw new Refused('missing');
  if (row.groups - row.signed_groups > MOST_UNSIGNED) throw new Refused('missing');
  const first = row.signed_groups - 1;
  const full = await column(env, chain, 'names', first, row.groups - first);
  const to = new DataView(new ArrayBuffer(4));
  to.setUint32(0, row.read_to!);
  const names = joined([new Uint8Array(to.buffer), ...full, fromBase64(row.names)]);
  let end = names.length;
  // A run that was cut inside a block has some of that one, and can only say so of the one before.
  const view = new DataView(names.buffer);
  while (end > 4 && view.getUint32(end - TRANSACTION_BYTES) > row.read_to!)
    end -= TRANSACTION_BYTES;
  return binary(names.slice(0, end), { ...EVERYONE, 'cache-control': HEAD_CACHING });
}

async function pieceFile(env: Env, chain: Chain, groups: number) {
  await upTo(env, chain, groups);
  const pieces = await piecesUpTo(env.LISTS, listName(chain), groups);
  if (pieces === undefined) throw new Refused('missing');
  return joined(pieces);
}

/** How the lists are, for the status page. */
async function health(env: Env): Promise<Response> {
  const lists = await Promise.all(
    env.CHAINS.map(async (chain) => {
      const row = await rowOf(env, chain);
      const {
        groups = 0,
        signed_groups: signed = 0,
        current_at = null,
        problem = null,
      } = row ?? {};
      return [chain.id, { groups, signed, currentAt: current_at, problem }] as const;
    }),
  );
  return json({ lists: Object.fromEntries(lists) }, 200, EVERYONE);
}

async function bodyOf(request: Request, most: number): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length') ?? 0) > most) throw new Refused('invalid');
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > most) throw new Refused('invalid');
  return body;
}

async function route(request: Request, env: Env, ctx: Context): Promise<Response> {
  const at = `${request.method} ${new URL(request.url).pathname}`;
  if (at === 'GET /health') {
    await limited(env.READS, request);
    return health(env);
  }
  // Ids and saves travel in the body, where no log of addresses would have them.
  if (at === 'POST /v1/saves/open') {
    await limited(env.OPENS, request);
    const id = new TextDecoder().decode(await bodyOf(request, ID_LENGTH));
    const sealed = await openSave(env, ctx, id, Date.now());
    if (sealed === undefined) throw new Refused('missing');
    return binary(sealed, { 'cache-control': 'no-store' });
  }
  if (at === 'POST /v1/saves') {
    await limited(env.WRITES, request);
    await putSave(env, await bodyOf(request, LONGEST_SAVE), Date.now());
    return new Response(null, {
      status: 204,
      headers: { ...HEADERS, 'cache-control': 'no-store' },
    });
  }

  const chainOf = (id: string) => env.CHAINS.find((chain) => String(chain.id) === id);
  const wanted = /^GET \/v1\/(\d{1,10})\/(head|newest)$/.exec(at);
  if (wanted) {
    const chain = chainOf(wanted[1]!);
    const make = wanted[2] === 'head' ? head : newest;
    if (chain) return kept(request, env, ctx, HEAD_CACHING, () => make(env, chain));
  }
  const file =
    /^GET \/v1\/(\d{1,10})\/([1-9]\d{0,3})\/(groups|roots|names|pieces)\/(0|[1-9]\d{0,8})(?:\/(0|[1-9]\d{0,3}))?$/.exec(
      at,
    );
  if (file) {
    const [, id, edition, kind, first, count] = file;
    const chain = chainOf(id!);
    const known = chain && Number(edition) === chain.edition;
    if (known && (kind === 'pieces') === (count === undefined)) {
      const make = { groups: groupFile, roots: rootFile, names: nameFile, pieces: pieceFile }[
        kind as 'groups' | 'roots' | 'names' | 'pieces'
      ];
      return kept(request, env, ctx, FOR_GOOD, async () =>
        binary(await make(env, chain, Number(first), Number(count)), {
          ...EVERYONE,
          'cache-control': FOR_GOOD,
        }),
      );
    }
  }
  throw new Refused('missing');
}

/** The lists are for everyone; only Moor's own pages can ask a browser for a save. */
function saveHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin');
  if (origin === null) return {};
  if (!listOf(env.ORIGINS).includes(origin)) throw new Refused('origin');
  return { 'access-control-allow-origin': origin, vary: 'origin' };
}

async function answer(request: Request, env: Env, ctx: Context): Promise<Response> {
  let cors: Record<string, string> = EVERYONE;
  try {
    if (request.method === 'POST' || request.method === 'OPTIONS') {
      cors = {};
      cors = saveHeaders(request, env);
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
}

/** One reading for each pool from the `first` on, and what is left of the run for those that have more to read. */
async function growLists(env: Env, tools: Tools, first: number): Promise<void> {
  const waiting = env.CHAINS.map((_, i) => env.CHAINS[(first + i) % env.CHAINS.length]!);
  let left = env.MOST_TRANSACTIONS;
  let asked = 0;
  const { fetch: send } = tools;
  const counted: typeof fetch = (...request) => {
    asked++;
    return send(...request);
  };
  let fault: Error | undefined;
  for (let reads = 0; reads < MOST_READS && left > 0; reads++) {
    const chain = waiting.shift();
    if (!chain) break;
    // Whoever comes too late for a whole reading is among the first in one of the next minutes.
    if (asked + mostAsked(chain, left) > MOST_REQUESTS) continue;
    try {
      const { taken, more } = await extend(env, chain, { ...tools, fetch: counted }, left);
      left -= taken;
      if (more) waiting.push(chain);
    } catch (e) {
      fault ??= e as Error;
    }
  }
  if (fault !== undefined) throw fault;
}

export const createServer = (parents: ReturnType<typeof loadParents>) => ({
  fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    // A server for https pages answers over https only; the one on this computer has an http page.
    if (url.protocol === 'http:' && listOf(env.ORIGINS).every((o) => o.startsWith('https:'))) {
      url.protocol = 'https:';
      return Promise.resolve(Response.redirect(url.href, 301));
    }
    return answer(request, env, ctx);
  },

  /** Every minute: the pools' lists, each time another one first, and once a day the old saves. */
  async scheduled({ scheduledTime }: { scheduledTime: number }, env: Env, ctx: Context) {
    const minute = Math.floor(scheduledTime / MINUTE_MS);
    if (minute % DAY_MINUTES === 0) ctx.waitUntil(clearOut(env, scheduledTime));
    await growLists(env, { fetch, parents, now: scheduledTime }, minute % env.CHAINS.length);
  },
});
