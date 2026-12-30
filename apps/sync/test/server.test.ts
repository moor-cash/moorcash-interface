import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { listDigest, piecesOf } from '@moor/shielded';
import { saveWork, saveWorkFor } from '@moor/shielded/save-work';
import { bytesToHex } from 'viem';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { extend } from '../src/list';
import type { Env } from '../src/server';
import { createServer } from '../src/server';
import { loadParents } from '../src/roots';
import { fromBase64 } from './bytes';
import { testDatabase } from './database';
import { CHAIN, Network, Pool } from './pool';

const kernel = new URL('../../../packages/shielded/src/scan-kernel.wasm', import.meta.url);
const parents = loadParents(new WebAssembly.Module(readFileSync(kernel)));
const server = createServer(parents);
const SITE = 'https://moor.cash';

/** Cloudflare's cache, which gives back what was put under a URL. */
const cached = new Map<string, Response>();
vi.stubGlobal('caches', {
  default: {
    match: (key: Request) => Promise.resolve(cached.get(key.url)?.clone()),
    put: (key: Request, response: Response) => {
      cached.set(key.url, response);
      return Promise.resolve();
    },
  },
});

let lists: ReturnType<typeof testDatabase>;
let groups: Uint8Array[];
beforeAll(async () => {
  const pool = new Pool();
  pool.transactions(3_600);
  groups = pool.list().groups;
  const network = new Network(pool);
  network.latest = pool.block + CHAIN.settledAfter;
  lists = testDatabase('lists');
  const env = { LISTS: lists, RELAYER: 'https://relayer.test', MOST_TRANSACTIONS: 300 };
  for (let i = 1; i < 30; i++) await extend(env, CHAIN, { fetch: network.fetch, parents, now: i });
  expect(groups.length).toBe(18);
  const digest = bytesToHex(await listDigest(await piecesOf(groups)));
  lists.sql
    .prepare(
      'UPDATE lists SET signed_groups = 18, digest = ?, signature = ?, current_at = 600, problem = NULL',
    )
    .run(digest, '0x5160');
}, 60_000);

let env: Env;
let limits: Record<string, string[]>;
let full: Set<string>;
let later: Promise<unknown>[];
beforeEach(() => {
  cached.clear();
  limits = { READS: [], OPENS: [], WRITES: [] };
  full = new Set();
  later = [];
  const limiter = (name: string) => ({
    limit: ({ key }: { key: string }) => {
      limits[name]!.push(key);
      return Promise.resolve({ success: !full.has(name) });
    },
  });
  env = {
    ...{ LISTS: lists, SAVES: testDatabase('saves'), SAVES_TOO: testDatabase('saves') },
    ...{ READS: limiter('READS'), OPENS: limiter('OPENS'), WRITES: limiter('WRITES') },
    ...{ CHAINS: [CHAIN], ORIGINS: SITE, RELAYER: 'https://relayer.test' },
    ...{ MOST_TRANSACTIONS: 40, WORK_BITS: 4, MOST_BYTES: 50_000_000 },
  };
});

const ctx = { waitUntil: (p: Promise<unknown>) => void later.push(p) };
async function call(path: string, init: RequestInit = {}) {
  const headers = { 'cf-connecting-ip': '203.0.113.7', ...(init.headers as object) };
  const request = new Request(`https://sync.moor.cash${path}`, { ...init, headers });
  const response = await server.fetch(request, env, ctx);
  await Promise.all(later);
  return response;
}
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());
const error = async (response: Response) => ({
  status: response.status,
  ...((await response.json()) as object),
});

describe('the list', () => {
  it('has a head that is fresh within half a minute', async () => {
    const response = await call('/v1/31337/head');
    expect(await response.json()).toEqual({
      ...{ edition: 1, groups: 18, signature: '0x5160' },
      digest: bytesToHex(await listDigest(await piecesOf(groups))),
    });
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=0, must-revalidate, s-maxage=20',
    );
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('has none while nothing is signed', async () => {
    env.CHAINS = [{ ...CHAIN, edition: 2 }];
    expect(await error(await call('/v1/31337/head'))).toEqual({ status: 404, error: 'missing' });
  });

  it('hands out groups with their lengths, roots and pieces, for good', async () => {
    const rows = await call('/v1/31337/1/groups/0/18');
    expect(rows.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(rows.headers.get('content-type')).toBe('application/octet-stream');
    const file = await bytesOf(rows);
    const lengths = new DataView(file.buffer);
    let at = 18 * 4;
    for (const [i, group] of groups.entries()) {
      const end = at + lengths.getUint32(i * 4, true);
      expect(file.slice(at, end)).toEqual(group);
      at = end;
    }
    expect(at).toBe(file.length);

    const roots = await bytesOf(await call('/v1/31337/1/roots/0/18'));
    const own = lists.sql.prepare('SELECT root FROM groups ORDER BY number').all();
    expect(roots).toEqual(Uint8Array.from(own.flatMap(({ root }) => [...fromBase64(root)])));

    for (const count of [18, 16, 3]) {
      const pieces = await bytesOf(await call(`/v1/31337/1/pieces/${count}`));
      expect(pieces).toEqual(
        Uint8Array.from((await piecesOf(groups.slice(0, count))).flatMap((p) => [...p])),
      );
    }
  });

  it('answers from the cache without counting it, and never keeps a refusal', async () => {
    const path = '/v1/31337/1/groups/0/16';
    const first = await bytesOf(await call(path));
    expect(limits.READS).toEqual(['203.0.113.7']);
    full.add('READS');
    const again = await call(`${path}?x=${Math.random()}`);
    expect(await bytesOf(again)).toEqual(first);
    expect(again.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const refused = await call('/v1/31337/1/roots/0/5');
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(await error(refused)).toEqual({ status: 429, error: 'busy' });
    full.clear();
    expect((await call('/v1/31337/1/roots/0/5')).status).toBe(200);
  });

  it('hands out whole files, and the last one as long as it was a little while ago', async () => {
    const signed = (groups: number) =>
      lists.sql.prepare('UPDATE lists SET signed_groups = ?').run(groups);
    try {
      // Nothing that only one builder has said may stay in a cache for a year.
      signed(16);
      for (const path of ['groups/0/17', 'roots/0/18', 'pieces/18'])
        expect((await call(`/v1/31337/1/${path}`)).status, path).toBe(404);
      // As if the list were far longer than what these ask for: each would be one more file to make.
      signed(100);
      for (const path of ['groups/0/16', 'roots/0/18', 'pieces/18'])
        expect(await error(await call(`/v1/31337/1/${path}`)), path).toEqual({
          status: 404,
          error: 'missing',
        });
      signed(80);
      expect((await call('/v1/31337/1/roots/0/18')).status).toBe(200);
      expect((await call('/v1/31337/1/pieces/18')).status).toBe(200);
    } finally {
      signed(18);
    }
    for (const path of ['groups/0/018', 'groups/00/18', 'pieces/018', 'roots/0/0018'])
      expect((await call(`/v1/31337/1/${path}`)).status, path).toBe(404);
    expect((await call('/v1/31337/01/pieces/18')).status).toBe(404);
  });

  it('has nothing where there is nothing', async () => {
    for (const path of [
      '/v1/1/head',
      '/v1/31337/2/groups/0/1',
      '/v1/31337/1/groups/0/19',
      '/v1/31337/1/groups/64/1',
      '/v1/31337/1/roots/0/19',
      '/v1/31337/1/pieces/19',
      '/v1/31337/1/pieces/0',
      '/',
      '/v1/31337/1/groups/0/1/',
    ])
      expect(await error(await call(path)), path).toEqual({ status: 404, error: 'missing' });
    for (const path of ['groups/1/1', 'groups/0/65', 'groups/0/0', 'roots/64/1', 'roots/0/4097'])
      expect(await error(await call(`/v1/31337/1/${path}`)), path).toEqual({
        status: 400,
        error: 'invalid',
      });
    expect((await call('/v1/31337/head', { method: 'PUT' })).status).toBe(404);
  });

  it('says how it is for the status page', async () => {
    const response = await call('/health');
    expect(await response.json()).toEqual({
      lists: { 31337: { groups: 18, signed: 18, currentAt: 600, problem: null } },
    });
  });
});

describe('the saves', () => {
  const token = Uint8Array.from(randomBytes(32));
  const sealed = Uint8Array.from(randomBytes(4_096));
  const id = createHash('sha256').update(token).digest('hex');
  const body = async () =>
    Uint8Array.from([
      ...token,
      ...saveWork(await saveWorkFor(token, sealed), 4, 0, 10_000)!,
      ...sealed,
    ]);
  const post = (path: string, content: BodyInit, origin: string | null = SITE) =>
    call(path, { method: 'POST', body: content, headers: origin ? { origin } : {} });

  it('go in and come out for the site', async () => {
    expect(await error(await post('/v1/saves/open', id))).toEqual({
      status: 404,
      error: 'missing',
    });
    const written = await post('/v1/saves', await body());
    expect(written.status).toBe(204);
    const opened = await post('/v1/saves/open', id);
    expect(await bytesOf(opened)).toEqual(sealed);
    expect(opened.headers.get('cache-control')).toBe('no-store');
    expect(opened.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(cached.size).toBe(0);
    expect(limits).toMatchObject({
      OPENS: ['203.0.113.7', '203.0.113.7'],
      WRITES: ['203.0.113.7'],
    });
  });

  it('are for pages of the site only', async () => {
    const elsewhere = await post('/v1/saves/open', id, 'https://elsewhere.test');
    expect(elsewhere.headers.get('access-control-allow-origin')).toBeNull();
    expect(await error(elsewhere)).toEqual({ status: 403, error: 'origin' });
  });

  it('are limited in number and length', async () => {
    full.add('WRITES');
    expect(await error(await post('/v1/saves', await body()))).toEqual({
      status: 429,
      error: 'busy',
    });
    full = new Set(['OPENS']);
    expect(await error(await post('/v1/saves/open', id))).toEqual({ status: 429, error: 'busy' });
    full.clear();
    for (const [path, length] of [
      ['/v1/saves', 1_048_617],
      ['/v1/saves/open', 65],
    ] as const)
      expect(await error(await post(path, 'x'.repeat(length)))).toEqual({
        status: 400,
        error: 'invalid',
      });
  });

  it('answer a browser that asks first', async () => {
    const asked = await call('/v1/saves', { method: 'OPTIONS', headers: { origin: SITE } });
    expect(asked.status).toBe(204);
    expect(asked.headers.get('access-control-allow-methods')).toBe('POST');
    expect(asked.headers.get('access-control-allow-headers')).toBe('content-type');
  });
});

it('keeps faults to itself, with the usual headers on everything', async () => {
  env.LISTS = {
    prepare: () => {
      throw new Error('secret');
    },
  } as never;
  const response = await call('/v1/31337/head');
  expect(await error(response)).toEqual({ status: 500, error: 'failed' });
  const ok = await call('/v1/saves/open', { method: 'OPTIONS', headers: { origin: SITE } });
  for (const { headers } of [response, ok]) {
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('strict-transport-security')).toContain('max-age=63072000');
    expect(headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(headers.get('referrer-policy')).toBe('no-referrer');
  }
});

it('sends plain http over to https', async () => {
  const response = await server.fetch(new Request('http://sync.moor.cash/health'), env, ctx);
  expect([response.status, response.headers.get('location')]).toEqual([
    ...[301, 'https://sync.moor.cash/health'],
  ]);
});

describe('each minute', () => {
  it('one pool’s list grows, and the saves are cleared out once a day', async () => {
    const pool = new Pool();
    pool.transactions(3);
    const network = new Network(pool);
    network.latest = pool.block + CHAIN.settledAfter;
    vi.stubGlobal('fetch', network.fetch);
    env.LISTS = testDatabase('lists');
    env.CHAINS = [CHAIN, { ...CHAIN, id: 31_338 }];

    const old = env.SAVES.prepare("INSERT INTO saves (id, used, sealed) VALUES ('old', 1, '')");
    await old.run();
    const minute = async (n: number) => {
      await server.scheduled({ scheduledTime: n * 60_000 }, env, ctx);
      await Promise.all(later);
      const rows = (env.LISTS as typeof lists).sql.prepare('SELECT name, block FROM lists').all();
      const left = (env.SAVES as typeof lists).sql.prepare('SELECT id FROM saves').all().length;
      return { grown: rows.filter(({ block }) => block === pool.block).length, left };
    };
    const day = 20_000 * 1_440;
    expect(await minute(day + 1)).toEqual({ grown: 1, left: 1 });
    expect(await minute(day + 2)).toEqual({ grown: 2, left: 1 });
    expect(await minute(day + 1_440)).toEqual({ grown: 2, left: 0 });

    vi.unstubAllGlobals();
  });
});
