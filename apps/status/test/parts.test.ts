import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkAll } from '../src/check';
import { CHECKED, LISTS, NODES, type Part, type Result } from '../src/parts';

type Answer = { body?: unknown; type?: string; status?: number };
const block = (secondsAgo: number) => ({
  body: { result: { timestamp: `0x${Math.floor(Date.now() / 1000 - secondsAgo).toString(16)}` } },
});
const leaves = { body: { result: `0x${'0'.repeat(63)}5` } };
const html =
  '<script type="module" crossorigin src="/assets/r1/index-abc.js"></script><div id="root"></div>';

/** Answers each request with what `reply` gives for its address and JSON-RPC method, or fails it for null. */
function net(reply: (url: string, method?: string) => Answer | null) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    asked.push(url);
    const { method } = JSON.parse((init?.body as string | undefined) ?? '{}') as {
      method?: string;
    };
    const answer = reply(url, method);
    if (!answer) return Promise.reject(new Error('no answer'));
    const { body = '', type = 'application/json', status = 200 } = answer;
    return Promise.resolve(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'content-type': type },
      }),
    );
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

const check = async (id: string) =>
  (await checkAll([CHECKED.find((part) => part.id === id)!], 0))[0];

describe('the app and the website', () => {
  /** The site as it should be, except for the addresses `odd` answers. */
  const site = (odd: (url: string) => Answer | null | undefined = () => undefined) =>
    net((url) => {
      const answer = odd(url);
      if (answer !== undefined) return answer;
      if (url.endsWith('.js')) return { type: 'text/javascript' };
      return url.includes('/proving/') ? { type: 'application/octet-stream' } : { body: html };
    });
  const both = async () => [await check('app'), await check('website')];

  it('are up when the page, its code and the proving files load', async () => {
    const asked = site();
    expect(await both()).toEqual(['up', 'up']);
    expect(asked.map((url) => url.replace(/[0-9a-f]{8}-/, ''))).toEqual([
      'https://moor.cash/',
      'https://moor.cash/assets/r1/index-abc.js',
      'https://moor.cash/proving/joinsplit.wasm.0',
      'https://moor.cash/proving/joinsplit.zkey.0',
      'https://moor.cash/',
    ]);
  });

  it('part ways when a file of the app comes back as the HTML page', async () => {
    site((url) => (url.endsWith('.js') ? { type: 'text/html' } : undefined));
    expect(await both()).toEqual(['down', 'up']);
    site((url) => (url.includes('.zkey') ? { type: 'text/html' } : undefined));
    expect(await both()).toEqual(['down', 'up']);
  });

  it('are both down when the site does not answer, or not with its page', async () => {
    net(() => ({ status: 503, body: html }));
    expect(await both()).toEqual(['down', 'down']);
    net(() => ({ body: 'Parked' }));
    expect(await both()).toEqual(['down', 'down']);
  });
});

describe('a network', () => {
  it('is up on its first node, without asking the second', async () => {
    const asked = net(() => block(10));
    expect(await check('base')).toBe('up');
    expect(asked).toEqual([NODES.base[0]]);
  });

  it('is on backup when the first node is silent or behind', async () => {
    net((url) => (url === NODES.base[0] ? null : block(10)));
    expect(await check('base')).toBe('backup');
    net((url) => block(url === NODES.base[0] ? 600 : 10));
    expect(await check('base')).toBe('backup');
  });

  it('is down when no node follows the chain', async () => {
    net(() => block(600));
    expect(await check('base')).toBe('down');
    net(() => ({ body: { error: { code: -32000 } } }));
    expect(await check('base')).toBe('down');
  });

  it('is not on backup or down only because a node turned the checker away', async () => {
    const busy = { status: 429, body: { error: { code: 429 } } };
    net((url) => (url === NODES.base[0] ? busy : block(10)));
    expect(await check('base')).toBe('up');
    net((url) => (url === NODES.base[0] ? busy : null));
    expect(await check('base')).toBeNull();
    net((url) => (url === NODES.base[0] ? null : busy));
    expect(await check('base')).toBeNull();
  });

  it('is asked at the nodes the app uses, in its order', () => {
    const app = readFileSync(new URL('../../web/src/lib/onchain.ts', import.meta.url), 'utf8');
    for (const [id, nodes] of Object.entries(NODES)) {
      const [, rest = ''] = app.split(`\n  ${id}: {`);
      const [settings = ''] = rest.split('\n  },');
      expect([...settings.matchAll(/(?:rpc|spareRpc): '([^']+)'/g)].map((m) => m[1])).toEqual(
        nodes,
      );
    }
  });
});

describe('mainnet', () => {
  it('is up when the Pool answers, on backup when only the second node reads it', async () => {
    net(() => leaves);
    expect(await check('mainnet')).toBe('up');
    net((url) => (url === NODES.robinhood[0] ? null : leaves));
    expect(await check('mainnet')).toBe('backup');
  });

  it('is down when there is no Pool to read', async () => {
    net(() => ({ body: { result: '0x' } }));
    expect(await check('mainnet')).toBe('down');
  });
});

describe('the lists', () => {
  const minutesAgo = (count: number) => Math.floor(Date.now() / 1000) - count * 60;
  const says = (lists: object) => net(() => ({ body: { lists } }));

  it('are up while they follow their chains, also when a node had to be got around', async () => {
    const problem = 'node.test does not answer';
    const asked = says({ 56: { currentAt: minutesAgo(5), groups: 2, signed: 2, problem } });
    expect(await check('list-56')).toBe('up');
    expect(asked).toEqual(['https://sync.moor.cash/health']);
  });

  it('are down once they have stood still for half an hour, each on its own', async () => {
    says({
      56: { currentAt: minutesAgo(31), groups: 2, signed: 2 },
      1: { currentAt: minutesAgo(29), groups: 2, signed: 2 },
    });
    expect(await check('list-56')).toBe('down');
    expect(await check('list-1')).toBe('up');
  });

  it('are down when the relayer signs no more of them, since devices get nothing else', async () => {
    says({
      56: { currentAt: minutesAgo(1), groups: 4, signed: 2 },
      // The last one can have filled up just now.
      1: { currentAt: minutesAgo(1), groups: 3, signed: 2 },
    });
    expect(await check('list-56')).toBe('down');
    expect(await check('list-1')).toBe('up');
  });

  it('say nothing before the first run of one, or when the server does not answer', async () => {
    says({ 56: { currentAt: null, groups: 0, signed: 0 } });
    expect(await check('list-56')).toBeNull();
    expect(await check('sync')).toBe('up');
    net(() => ({ status: 503 }));
    expect(await check('list-56')).toBeNull();
    expect(await check('sync')).toBe('down');
  });

  it('are those the server keeps', () => {
    const settings = readFileSync(new URL('../../sync/wrangler.jsonc', import.meta.url), 'utf8');
    const kept = [...settings.matchAll(/^ {8}"id": (\d+),$/gm)].map((m) => Number(m[1]));
    expect(LISTS.map(({ chainId }) => chainId).sort()).toEqual(kept.sort());
  });
});

describe('the relayer', () => {
  const says = (health: object, status = 200) =>
    net(() => ({ body: { status: 'ok', api: 'v1', ...health }, status }));
  const chain = (chainId: number, ready: boolean) => ({ chainId, pools: [], fee: '1', ready });

  it('is up when it can send on Robinhood Chain', async () => {
    const asked = says({ chains: [chain(8453, false), chain(4663, true)] });
    expect(await check('relayer')).toBe('up');
    expect(asked).toEqual(['https://relay.moor.cash/health']);
  });

  it('is down when it answers but could not send', async () => {
    says({ status: 'degraded', chains: [chain(4663, false)] });
    expect(await check('relayer')).toBe('down');
    says({ status: 'degraded', paused: true, chains: [chain(4663, true)] });
    expect(await check('relayer')).toBe('down');
    says({ chains: [chain(8453, true)] });
    expect(await check('relayer')).toBe('down');
  });

  it('is down when it does not answer, or something else answers for it', async () => {
    net(() => null);
    expect(await check('relayer')).toBe('down');
    net(() => ({ status: 530, body: 'error code: 1033', type: 'text/plain' }));
    expect(await check('relayer')).toBe('down');
    net(() => ({ body: '<html></html>', type: 'text/html' }));
    expect(await check('relayer')).toBe('down');
  });
});

describe('a round of checks', () => {
  const part = (...results: (Result | null)[]): Part => {
    const left = [...results];
    return { id: 'x', name: 'X', check: () => Promise.resolve(left.shift()!) };
  };

  it('tries once more before it calls anything down', async () => {
    const parts = [part('up'), part('down', 'up'), part('down', 'down'), part('backup', 'down')];
    expect(await checkAll(parts, 0)).toEqual(['up', 'up', 'down', 'backup']);
  });

  it('makes no claim when the second try cannot tell', async () => {
    const parts = [part(null, 'up'), part(null, null), part('down', null), part('backup', null)];
    expect(await checkAll(parts, 0)).toEqual(['up', null, null, 'backup']);
  });

  it('waits for at most six answers at a time and keeps the order', async () => {
    const state = { underWay: 0, most: 0 };
    const parts = Array.from({ length: 15 }, (_, i): Part => ({
      id: String(i),
      name: String(i),
      check: async () => {
        state.most = Math.max(state.most, ++state.underWay);
        await new Promise((resolve) => setTimeout(resolve, 1));
        state.underWay--;
        return i === 7 ? 'backup' : 'up';
      },
    }));
    const results = await checkAll(parts, 0);
    expect(state.most).toBe(6);
    expect(results.indexOf('backup')).toBe(7);
  });
});

describe('the price server', () => {
  const says = (body: object) => net(() => ({ body }));

  it('is up while it has a bridge to ask', async () => {
    const asked = says({ ok: true, bridges: ['relay', 'mayan'] });
    expect(await check('quotes')).toBe('up');
    expect(asked).toEqual(['https://quotes.moor.cash/health']);
  });

  it('is down without one, and when something else answers for it', async () => {
    says({ ok: true, bridges: [] });
    expect(await check('quotes')).toBe('down');
    says({ error: 'missing' });
    expect(await check('quotes')).toBe('down');
  });
});
