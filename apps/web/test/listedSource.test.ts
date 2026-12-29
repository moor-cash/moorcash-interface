import { createPublicClient, custom, numberToHex } from 'viem';
import { bsc } from 'viem/chains';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { unanswered } from '../src/lib/keepAsking';
import bnbHistory from '../src/lib/bnb-history.bin?url&inline';
import { listedSource, readPoolList } from '../src/private/listedSource';
import { HistoryError } from '@moor/shielded';

afterEach(() => vi.unstubAllGlobals());

describe('the list of a pool’s transactions', () => {
  const URL = 'https://list.example/bnb';

  it('is asked for without telling who asks', async () => {
    const bytes = new Uint8Array(4 + 40);
    new DataView(bytes.buffer).setUint32(0, 900);
    new DataView(bytes.buffer).setUint32(4, 800);
    new DataView(bytes.buffer).setUint32(8, 5);
    const fetching = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(new Response(bytes)),
    );
    vi.stubGlobal('fetch', fetching);
    expect(await readPoolList(URL)).toEqual({
      to: 900,
      transactions: [{ block: 800, leaves: 5, hash: `0x${'00'.repeat(32)}` }],
    });
    expect(fetching).toHaveBeenCalledTimes(1);
    const [url, init] = fetching.mock.calls[0]!;
    expect(url).toBe(URL);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('is asked for again when the connection drops', async () => {
    const fetching = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(new Uint8Array([0, 0, 3, 132])));
    vi.stubGlobal('fetch', fetching);
    expect(await readPoolList(URL)).toEqual({ to: 900, transactions: [] });
  });

  it('is no list when the server says it has none', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('Nothing yet.', { status: 503 })));
    await expect(readPoolList(URL)).rejects.toThrow('503');
  });

  it('counts as silence when it cannot be read, so the app asks again', () => {
    expect(unanswered(new HistoryError('no node returned the old transactions'))).toBe(true);
  });
});

describe('the list that comes with the app', () => {
  it('can be read', async () => {
    const { to, transactions } = await readPoolList(bnbHistory);
    expect(to).toBeGreaterThan(141_053_213);
    expect(transactions.every(({ block }) => block >= 141_053_213)).toBe(true);
  });
});

describe('a search for old transactions', () => {
  const POOL = '0x00000000F4CdA3678E4D463cC4173965233A6073';

  /** Asks for blocks without a transaction, with these nodes to count at, and says which were asked and for how long. */
  async function search(countNodes: string[], busy: (url: string) => boolean) {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      asked.push(new URL(url).host);
      if (busy(url)) return Promise.resolve(new Response('', { status: 429 }));
      const { id } = JSON.parse(init.body as string) as { id: number };
      return Promise.resolve(
        Response.json({ jsonrpc: '2.0', id, result: numberToHex(0, { size: 32 }) }),
      );
    });
    const never = () => Promise.reject(new Error('not asked'));
    const source = listedSource(
      {
        url: null,
        nodes: ['https://node.example'],
        recentNodes: ['https://new.example', 'https://new2.example'],
        recentBlocks: 100n,
        recentPage: 100n,
        countNodes,
      },
      {
        latestBlock: () => Promise.resolve(5_000n),
        events: never,
        isKnownRoot: never,
        leafCount: never,
        pageSize: 100n,
      },
      {
        chain: bsc,
        client: createPublicClient({ transport: custom({ request: never }) }),
        pool: POOL,
        forwarder: undefined,
        startBlock: 1_000n,
      },
    );
    await source.latestBlock();
    const start = performance.now();
    expect(await source.events(1_000n, 4_000n)).toEqual([]);
    return { asked, took: performance.now() - start };
  }

  it('moves on at once from every node that turns it away', async () => {
    const { asked, took } = await search(
      ['https://quick.example', 'https://down.example', 'https://steady.example'],
      (url) => !url.includes('steady'),
    );
    expect(asked).toEqual(['quick.example', 'down.example', 'steady.example']);
    expect(took).toBeLessThan(500);
  });

  it('goes round again when all of them are busy', async () => {
    let answers = 0;
    const { asked } = await search(
      ['https://quick.example', 'https://steady.example'],
      () => ++answers < 3,
    );
    expect(asked).toEqual(['quick.example', 'steady.example', 'quick.example']);
  });
});
