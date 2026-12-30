import { numberToHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { listServer, listStatement } from '../src/index';
import { toHex } from '../src/bytes';
import { ListError } from '../src/list-reader';
import { encodePoolList, encodeTransactions } from '../src/transaction-list';
import { POOL } from './fake-chain';
import { List } from './long-chain';

const signer = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const CHAIN = 4_663;

/** 70 groups of made-up bytes: a client hands them on without looking. */
const list = new List();
const rows = (i: number) => new Uint8Array(20 + (i % 9)).fill(i);
beforeAll(() => {
  list.blobs = Array.from({ length: 70 }, (_, i) => rows(i));
  list.rootsOf = new Uint8Array(5_000 * 32).map((_, i) => Math.floor(i / 32) % 251);
});

let asked: string[];
let said: Record<string, () => Response | Promise<Response>>;
let statement: { groups: number; digest: string; signature: string; edition: number };

const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const { pathname } = new URL(input as string);
  asked.push(pathname);
  expect(init?.credentials).toBe('omit');
  if (said[pathname]) return said[pathname]();
  if (pathname === '/v1/4663/head') return Response.json(statement);
  const [, edition, kind, first, count] = /^\/v1\/4663\/(\d+)\/(\w+)\/(\d+)\/?(\d*)$/.exec(
    pathname,
  )!;
  expect(edition).toBe('3');
  const [from, size] = [Number(first), Number(count)];
  if (kind === 'pieces') {
    const { pieces } = (await list.head())!;
    return new Response(Uint8Array.from(pieces.flatMap((p) => [...p])));
  }
  if (kind === 'roots') return new Response(list.rootsOf.slice(from * 32, (from + size) * 32));
  const groups = list.blobs.slice(from, from + size);
  const lengths = new DataView(new ArrayBuffer(4 * size));
  groups.forEach((group, i) => lengths.setUint32(4 * i, group.length, true));
  return new Response(
    Uint8Array.from([...new Uint8Array(lengths.buffer), ...groups.flatMap((g) => [...g])]),
  );
};
const client = () =>
  listServer('https://sync.test', {
    ...{ chain: CHAIN, pool: POOL, signers: [stranger.address, signer.address] },
    ...{ fetch: fetcher, pauseMs: 1 },
  });

beforeEach(async () => {
  asked = [];
  said = {};
  const { digest, groups } = (await list.head())!;
  const signature = await signer.signMessage({
    message: listStatement({ chain: CHAIN, pool: POOL, groups, digest }),
  });
  statement = { edition: 3, groups, digest: toHex(digest), signature };
});

describe('the list from its server', () => {
  it('comes as it lies there, in its files', async () => {
    const source = client();
    expect(await source.head()).toEqual(await list.head());
    expect(await source.groups(0, 64)).toEqual(list.blobs.slice(0, 64));
    expect(await source.groups(64, 6)).toEqual(list.blobs.slice(64));
    expect(await source.roots(4_090, 10)).toEqual(list.rootsOf.slice(4_090 * 32, 4_100 * 32));
    expect(await source.roots(70, 0)).toEqual(new Uint8Array());
    expect(asked).toEqual([
      '/v1/4663/head',
      '/v1/4663/3/pieces/70',
      '/v1/4663/3/groups/0/64',
      '/v1/4663/3/groups/64/6',
      '/v1/4663/3/roots/0/4096',
      '/v1/4663/3/roots/4096/4',
    ]);
  });

  it('names the transactions of its groups, each of them once', async () => {
    const source = client();
    await source.head();
    const names = [1, 2, 3].map((n) => ({
      block: n,
      leaves: 5 * n,
      hash: numberToHex(n, { size: 32 }),
    }));
    const bytes = encodeTransactions([...names.slice(0, 2), ...names.slice(1)]);
    said['/v1/4663/3/names/16/16'] = () => new Response(bytes);
    expect(await source.names(16, 16)).toEqual(names);
    said['/v1/4663/3/names/32/2'] = () => new Response(bytes.slice(1));
    await expect(source.names(32, 2)).rejects.toThrow(ListError);

    const newest = (to: number) =>
      new Response(encodePoolList({ to, transactions: [names[0]!, ...names] }));
    said['/v1/4663/newest'] = () => newest(9);
    expect(await source.newest()).toEqual({ to: 9, transactions: names });
    said['/v1/4663/newest'] = () => newest(2);
    await expect(source.newest()).rejects.toThrow();
    said['/v1/4663/newest'] = () => new Response('', { status: 404 });
    expect(await source.newest()).toBeUndefined();
  });

  it('counts for nothing without the word of the second builder', async () => {
    const wrong = async (more: Partial<typeof statement>) => {
      const before = statement;
      statement = { ...statement, ...more };
      const error = await client()
        .head()
        .catch((e: unknown) => e);
      statement = before;
      expect(error).toBeInstanceOf(ListError);
      expect((error as ListError).wrong).toBe(true);
    };
    const { digest } = (await list.head())!;
    const by = (who: typeof signer, chain: number, groups: number) =>
      who.signMessage({ message: listStatement({ chain, pool: POOL, groups, digest }) });
    await wrong({ groups: 69 });
    await wrong({ digest: `0x${'00'.repeat(32)}` });
    await wrong({ signature: await by(privateKeyToAccount(generatePrivateKey()), CHAIN, 70) });
    await wrong({ signature: await by(signer, 1, 70) });
    await wrong({ signature: await by(signer, CHAIN, 71) });
    await wrong({ signature: '0x' });
    await wrong({ edition: -1 });
    await wrong({ groups: 1.5 });
  });

  it('is not there while nobody has signed for one', async () => {
    said['/v1/4663/head'] = () => Response.json({ error: 'missing' }, { status: 404 });
    expect(await client().head()).toBeUndefined();
  });

  it('is soon done without when its server says nothing', async () => {
    let times = 0;
    const silent = (_: unknown, init?: RequestInit) =>
      new Promise<Response>((_answer, fail) => {
        times++;
        init?.signal?.addEventListener('abort', () => fail(init.signal!.reason as Error));
      });
    const options = { chain: CHAIN, pool: POOL, signers: [signer.address], pauseMs: 0 };
    const source = listServer('https://sync.test', {
      ...options,
      fetch: silent,
      headPatienceMs: 5,
    });
    await expect(source.head()).rejects.toThrow();
    expect(times).toBe(2);
  });

  it('is asked for again when a part does not come, a few times', async () => {
    const source = client();
    await source.head();
    let times = 0;
    const path = '/v1/4663/3/groups/0/64';
    const answer = said;
    said[path] = () => {
      if (++times === 1) throw new TypeError('Failed to fetch');
      if (times === 2) return new Response('', { status: 503 });
      delete answer[path];
      return fetcher(`https://sync.test${path}`, { credentials: 'omit' });
    };
    expect(await source.groups(0, 64)).toEqual(list.blobs.slice(0, 64));
    said[path] = () => {
      times++;
      return new Response('', { status: 503 });
    };
    times = 0;
    await expect(source.groups(0, 64)).rejects.toThrow('503');
    expect(times).toBe(5);
  });

  it('is given time when it has too many to serve', async () => {
    const source = client();
    await source.head();
    const path = '/v1/4663/3/groups/0/64';
    const at: number[] = [];
    said[path] = () => {
      at.push(performance.now());
      if (at.length === 3) delete said[path];
      return new Response('', { status: 429 });
    };
    expect(await source.groups(0, 64)).toEqual(list.blobs.slice(0, 64));
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(14);
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(14);
  });

  it('is asked for again when the line breaks in the middle of an answer', async () => {
    const source = client();
    const broken = () =>
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(new Uint8Array(9));
            stream.error(new TypeError('network error'));
          },
        }),
      );
    for (const path of ['/v1/4663/head', '/v1/4663/3/groups/0/64']) {
      said[path] = () => {
        delete said[path];
        return broken();
      };
    }
    expect(await source.head()).toEqual(await list.head());
    expect(await source.groups(0, 64)).toEqual(list.blobs.slice(0, 64));
  });

  it('is wrong when a file is not what it should be', async () => {
    const source = client();
    await source.head();
    for (const bytes of [[], [9, 9, 9], [255, 255, 255, 255], new Array(4 * 64).fill(1)]) {
      said['/v1/4663/3/groups/0/64'] = () => new Response(Uint8Array.from(bytes as number[]));
      await expect(source.groups(0, 64)).rejects.toMatchObject({ name: 'ListError', wrong: true });
    }
    said['/v1/4663/3/roots/0/5'] = () => new Response(new Uint8Array(31));
    await expect(source.roots(0, 5)).rejects.toMatchObject({ name: 'ListError', wrong: true });
  });
});
