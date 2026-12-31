import {
  deriveShieldedKeys,
  encodeAddress,
  evmChain,
  newPaymentAddress,
  signUsername,
  solanaChain,
  usernameOf,
  usernameTag,
  usernameWork,
  usernameWorkHour,
} from '@moor/shielded';
import type { UsernameRecord } from '@moor/shielded';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import server, { PAGE_SIZE, limitKey } from '../src/server';
import type { Env } from '../src/server';
import { testDatabase } from './database';

const SITE = 'https://names.moor.cash';
const APP = 'https://moor.cash';
const BITS = 4;

const SOLANA = 101;
const wallet = (seed: number) => (chainId: number) => {
  const chain = chainId === SOLANA ? solanaChain(chainId) : evmChain(chainId);
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(seed), chain);
  return { keys, chainId, address: encodeAddress(newPaymentAddress(keys, new Uint8Array(11))) };
};
type Account = ReturnType<ReturnType<typeof wallet>>;
const linh = wallet(1);
const minh = wallet(2);

const work = (name: string, address: string, hour = usernameWorkHour(Date.now())) => {
  const job = { name, tag: usernameTag(address), hour, bits: BITS };
  return usernameWork(job, 0, 1_000_000)!;
};
const claimBody = (name: string, on: Account, signer = on) => ({
  name,
  address: on.address,
  signature: signUsername(signer.keys, signer.address, { action: 'claim', name }),
  work: work(name, on.address),
});
const addBody = (name: string, on: Account, from: Account) => ({
  ...claimBody(name, on),
  from: from.address,
  fromSignature: signUsername(from.keys, from.address, {
    action: 'add',
    name,
    newAddress: on.address,
  }),
});

let env: Env & { DB: ReturnType<typeof testDatabase> };
let cache: Map<string, Response>;
let waiting: Promise<unknown>[];

beforeEach(() => {
  const yes = { limit: () => Promise.resolve({ success: true }) };
  env = {
    DB: testDatabase(),
    READS: yes,
    WRITES: yes,
    ORIGINS: APP,
    CHAINS: '4663,8453',
    WORK_BITS: String(BITS),
  };
  cache = new Map();
  waiting = [];
  vi.stubGlobal('caches', {
    default: {
      match: (key: Request) => Promise.resolve(cache.get(key.url)?.clone()),
      put: (key: Request, response: Response) => {
        cache.set(key.url, response);
        return Promise.resolve();
      },
      delete: (key: Request) => Promise.resolve(cache.delete(key.url)),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const call = async (path: string, init: RequestInit = {}) => {
  const response = await server.fetch(new Request(SITE + path, init), env, {
    waitUntil: (promise) => waiting.push(promise),
  });
  await Promise.all(waiting);
  return response;
};
const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const response = await call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const answer = (await response.json()) as { error?: string };
  return { status: response.status, error: answer.error, headers: response.headers };
};
const claim = (name: string, on: Account) => post('/v1/claim', claimBody(name, on));
const listed = async (chain = 4663): Promise<UsernameRecord[]> => {
  const body = (await (await call(`/v1/names/${chain}`)).json()) as {
    names: [string, string, string][];
  };
  return body.names.map(([name, tag, signature]) => ({ name, tag, signature }));
};
const nameOf = async (on: Account) =>
  usernameOf(await listed(on.chainId), on.address, on.keys.chain);
const isFree = async (name: string) =>
  ((await (await call(`/v1/free/${name}`)).json()) as { free: boolean }).free;

describe('setting a name', () => {
  it('lists it for whoever has the address, and never writes the address down', async () => {
    expect(await claim('linh.tran', linh(4663))).toMatchObject({ status: 200 });
    expect(await nameOf(linh(4663))).toBe('linh.tran');
    expect(await nameOf(minh(4663))).toBeNull();
    expect(await nameOf(linh(8453))).toBeNull();

    const tables = ['names', 'records'].map((t) => env.DB.sql.prepare(`SELECT * FROM ${t}`).all());
    expect(JSON.stringify(tables)).not.toContain(linh(4663).address.slice(0, 20));
  });

  it('gives a name to one owner, and none that reads like it to another', async () => {
    await claim('linh.tran', linh(4663));
    for (const twin of ['linh.tran', 'linhtran', 'l1nh.tran', 'iinh.tran'])
      expect(await claim(twin, minh(4663))).toMatchObject({ status: 409, error: 'taken' });
    expect(await claim('linh.tram', minh(4663))).toMatchObject({ status: 200 });
  });

  it('gives an address one name', async () => {
    await claim('linh.tran', linh(4663));
    expect(await claim('linh.two', linh(4663))).toMatchObject({ status: 409, error: 'named' });
    // The second name is not lost with the refusal.
    expect(await isFree('linh.two')).toBe(true);
  });

  it('answers a repeated request as the first time', async () => {
    const body = claimBody('linh.tran', linh(4663));
    expect((await post('/v1/claim', body)).status).toBe(200);
    expect((await post('/v1/claim', body)).status).toBe(200);
    expect(await listed()).toHaveLength(1);
  });

  it('refuses a name signed by anyone but the owner of the address', async () => {
    expect(await post('/v1/claim', claimBody('linh.tran', linh(4663), minh(4663)))).toMatchObject({
      status: 403,
      error: 'signature',
    });
    expect(await listed()).toEqual([]);
  });

  it('refuses reserved names, bad names and chains it does not serve', async () => {
    expect(await claim('moor.team', linh(4663))).toMatchObject({ error: 'reserved' });
    const good = claimBody('linh.tran', linh(4663));
    for (const name of ['Linh', 'li', 'linh..tran', "a';--", 7, null])
      expect(await post('/v1/claim', { ...good, name })).toMatchObject({ error: 'invalid' });
    expect(await claim('linh.tran', linh(1))).toMatchObject({ error: 'invalid' });
  });

  it('asks for this hour’s computing, for this very sign-up', async () => {
    const good = claimBody('linh.tran', linh(4663));
    const hour = usernameWorkHour(Date.now());
    env.WORK_BITS = '16';
    expect(await post('/v1/claim', good)).toMatchObject({ error: 'work' });
    env.WORK_BITS = String(BITS);
    const last = { ...good, work: work('linh.tran', good.address, hour - 1) };
    expect(await post('/v1/claim', last)).toMatchObject({ status: 200 });
  });

  it('allows for a device whose clock is up to an hour off, either way', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 13, 59, 30), toFake: ['Date'] });
    const at = (hours: number) => {
      const body = claimBody('linh.tran', linh(4663));
      const hour = usernameWorkHour(Date.now()) + hours;
      return post('/v1/claim', { ...body, work: work('linh.tran', body.address, hour) });
    };
    expect(await at(2)).toMatchObject({ error: 'work' });
    expect(await at(-2)).toMatchObject({ error: 'work' });
    // The device says 14:00:13 already.
    expect(await at(1)).toMatchObject({ status: 200 });
  });

  it('takes no new names while sign-ups are closed', async () => {
    await claim('linh.tran', linh(4663));
    env.DB.sql.exec('INSERT INTO closed (id) VALUES (1)');
    expect(await claim('minh', minh(4663))).toMatchObject({ status: 403, error: 'closed' });
    const added = await post('/v1/claim', addBody('linh.tran', linh(8453), linh(4663)));
    expect(added).toMatchObject({ status: 403, error: 'closed' });
    expect(await isFree('minh')).toBe(true);
    expect(await nameOf(linh(4663))).toBe('linh.tran');
  });
});

describe('more chains', () => {
  it('adds a name to another chain only when an address that has it signs too', async () => {
    await claim('linh.tran', linh(4663));
    expect(await claim('linh.tran', linh(8453))).toMatchObject({ error: 'taken' });
    const added = await post('/v1/claim', addBody('linh.tran', linh(8453), linh(4663)));
    expect(added).toMatchObject({ status: 200 });
    expect(await nameOf(linh(8453))).toBe('linh.tran');
  });

  it('has names on Solana too, set there or added from another chain', async () => {
    env.CHAINS = `4663,8453,${SOLANA}`;
    await claim('minh', minh(SOLANA));
    expect(await nameOf(minh(SOLANA))).toBe('minh');
    await claim('linh.tran', linh(4663));
    await post('/v1/claim', addBody('linh.tran', linh(SOLANA), linh(4663)));
    expect(await nameOf(linh(SOLANA))).toBe('linh.tran');
  });

  it('refuses one added by someone who does not have it', async () => {
    await claim('linh.tran', linh(4663));
    await claim('minh', minh(4663));
    const stolen = addBody('linh.tran', minh(8453), minh(4663));
    expect(await post('/v1/claim', stolen)).toMatchObject({ status: 404, error: 'missing' });
    const forged = { ...stolen, from: linh(4663).address };
    expect(await post('/v1/claim', forged)).toMatchObject({ error: 'signature' });
    expect(await listed(8453)).toEqual([]);
  });
});

describe('for good', () => {
  it('has no way to change or remove a name', async () => {
    await claim('linh.tran', linh(4663));
    expect(await claim('linh.new', linh(4663))).toMatchObject({ error: 'named' });
    expect((await post('/v1/remove', claimBody('linh.tran', linh(4663)))).status).toBe(404);
    expect(await nameOf(linh(4663))).toBe('linh.tran');
  });

  it('never gives out a name that Moor took down', async () => {
    await claim('linh.tran', linh(4663));
    env.DB.sql.exec(`DELETE FROM records; UPDATE names SET status = 'blocked'`);
    expect(await isFree('linh.tran')).toBe(false);
    expect(await claim('linhtran', minh(4663))).toMatchObject({ error: 'taken' });
    expect(await claim('linh.new', linh(4663))).toMatchObject({ status: 200 });
  });
});

describe('the list', () => {
  it('is kept near the reader, and is new again right after a change', async () => {
    await claim('linh.tran', linh(4663));
    expect(await listed()).toHaveLength(1);
    env.DB.sql.exec('DELETE FROM records');
    expect(await listed()).toHaveLength(1); // from the cache
    await claim('minh', minh(4663));
    expect((await listed()).map((r) => r.name)).toEqual(['minh']);
  });

  it('answers "not changed" to a browser that has it', async () => {
    await claim('linh.tran', linh(4663));
    const etag = (await call('/v1/names/4663')).headers.get('etag')!;
    for (const known of [etag, `W/${etag}`]) {
      const again = await call('/v1/names/4663', { headers: { 'if-none-match': known } });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
    }
  });

  it('comes in pages once it is long', async () => {
    env.DB.sql.exec(`INSERT INTO names (name, look) VALUES ('old.one', 'oldone')`);
    env.DB.sql.exec(
      `INSERT INTO records (id, name, chain, tag, signature) VALUES (${PAGE_SIZE}, 'old.one', 4663, 't', 's')`,
    );
    await claim('linh.tran', linh(4663));
    const page = async (n: number) =>
      (await (await call(`/v1/names/4663?page=${n}`)).json()) as {
        names: string[][];
        more: boolean;
      };
    expect(await page(0)).toMatchObject({ names: [['old.one', 't', 's']], more: true });
    expect(await page(1)).toMatchObject({
      names: [[expect.anything(), expect.anything(), expect.anything()]],
      more: false,
    });
  });

  it('tells a browser to ask each time, whatever lifetime the cache put on it', async () => {
    await call('/v1/names/4663');
    const [[key, kept]] = [...cache] as [[string, Response]];
    kept.headers.set('cache-control', 'public, max-age=14400');
    cache.set(key, kept);
    const again = await call('/v1/names/4663');
    expect(again.headers.get('cache-control')).toMatch(/max-age=0, must-revalidate/);
  });

  it('is stored under one address whatever else is asked for', async () => {
    await call('/v1/names/4663?x=1');
    await call('/v1/names/4663?page=0&y=2');
    expect([...cache.keys()]).toEqual([`${SITE}/v1/names/4663?page=0`]);
  });
});

describe('requests', () => {
  it('sends plain http to https, except on a computer whose page is plain too', async () => {
    const plain = (path: string, init?: RequestInit) =>
      server.fetch(new Request(`http://names.moor.cash${path}`, init), env, { waitUntil: vi.fn() });
    const list = await plain('/v1/names/4663?page=0');
    expect(list.status).toBe(301);
    expect(list.headers.get('location')).toBe(`${SITE}/v1/names/4663?page=0`);
    const body = JSON.stringify(claimBody('linh.tran', linh(4663)));
    const headers = { 'content-type': 'application/json' };
    expect((await plain('/v1/claim', { method: 'POST', headers, body })).status).toBe(301);
    expect(await listed()).toEqual([]);

    env.ORIGINS = 'http://localhost:5342';
    expect((await plain('/v1/names/4663')).status).toBe(200);
  });

  it('lets only Moor’s own pages change a name', async () => {
    const body = claimBody('linh.tran', linh(4663));
    const elsewhere = await post('/v1/claim', body, { origin: 'https://elsewhere.example' });
    expect(elsewhere).toMatchObject({ status: 403, error: 'origin' });
    expect(elsewhere.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = (origin: string) =>
      call('/v1/claim', { method: 'OPTIONS', headers: { origin } });
    expect((await preflight(APP)).headers.get('access-control-allow-origin')).toBe(APP);
    expect((await preflight('https://elsewhere.example')).status).toBe(403);
    expect((await call('/v1/names/4663')).headers.get('access-control-allow-origin')).toBe('*');
    expect((await post('/v1/claim', body)).headers.get('access-control-allow-origin')).toBe(APP);
  });

  it('refuses what it cannot read, without saying more', async () => {
    for (const body of ['', '{', '[]', 'null', '7', JSON.stringify({ name: 'x'.repeat(3_000) })])
      expect(await post('/v1/claim', body)).toMatchObject({ status: 400, error: 'invalid' });
    expect(await post('/v1/claim', '{}', { 'content-type': 'text/plain' })).toMatchObject({
      error: 'invalid',
    });
    for (const path of ['/', '/v1/names/abc', '/v1/names/4663/x', '/v1/claim', '/v1/free/A'])
      expect((await call(path)).status).toBe(404);
    expect((await call('/v1/names/999')).status).toBe(400);
    expect((await call('/v1/names/4663?page=x')).status).toBe(400);
  });

  it('gives nothing away when the database fails', async () => {
    env.DB.prepare = () => {
      throw new Error('D1: secret detail');
    };
    const response = await call('/v1/free/linh.tran');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'failed' });
  });

  it('slows down one visitor, counted by IP address', async () => {
    const limit = vi.fn(() => Promise.resolve({ success: false }));
    env.WRITES = { limit };
    const answer = await post('/v1/claim', '{}', { 'cf-connecting-ip': '2001:db8::1' });
    expect(answer).toMatchObject({ status: 429, error: 'busy' });
    expect(limit).toHaveBeenCalledWith({ key: '2001:db8:0:0' });
  });

  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
    ['2001:0DB8:0001:0002::9', '2001:db8:1:2'],
    ['::1', '0:0:0:0'],
  ])('counts %s as %s', (ip, key) => {
    expect(limitKey(ip)).toBe(key);
  });
});
