import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DAY, MINUTE, type History } from '../src/history';
import { page, together } from '../src/page';
import { CHECKED, LINES, type Result } from '../src/parts';
import server from '../src/server';
import { load, save, type Database } from '../src/store';
import { testDatabase } from './database';

const START = Date.UTC(2026, 11, 25, 10);
const results = (odd: Record<string, Result> = {}) => CHECKED.map(({ id }) => odd[id] ?? 'up');

let db: Database;
beforeEach(() => {
  db = testDatabase();
});
/** One round of checks a minute, from `START`. */
const rounds = async (...odd: Record<string, Result>[]) => {
  for (const [i, o] of odd.entries()) await save(db, results(o), START + i * MINUTE);
  return START + (odd.length - 1) * MINUTE;
};
const shown = async (now: number) => page(await load(db), now);
const title = (html: string) => /<h1>(.*?)<\/h1>/.exec(html)![1];

it('a check that could not tell leaves the record of its part as it was', async () => {
  const at = await rounds({ base: 'down' });
  const before = (await load(db)).histories;
  await save(
    db,
    CHECKED.map(() => null),
    at + MINUTE,
  );
  expect((await load(db)).histories).toEqual(before);
});

describe('the headline', () => {
  it('claims nothing before the first check', async () => {
    const html = await shown(START);
    expect(title(html)).toBe('The first check has not run yet');
    expect(html).not.toContain('100%');
    expect(html).not.toContain('Operational');
  });

  it('says when everything works', async () => {
    const html = await shown(await rounds({}));
    expect(title(html)).toBe('All systems operational');
    expect(html).toContain('Last checked at 10:00 UTC.');
    expect(html).toContain('100% uptime since Dec 25');
    expect(html).not.toContain('Incidents');
  });

  it('names one part that is down and counts several', async () => {
    const one = { website: 'down' } as const;
    expect(title(await shown(await rounds(one, one)))).toBe('Website down');
    db = testDatabase();
    const two = { base: 'down', website: 'down' } as const;
    const html = await shown(await rounds(two, two));
    expect(title(html)).toBe('2 systems down');
    expect(html).toContain('Base nodes, Website.');
    const networks = LINES.find(({ name }) => name === 'Network')!.parts.length;
    expect(html).toContain(`1 of ${networks} down`);
  });

  it('says nothing of what only the owner hears of', async () => {
    const usual = await shown(await rounds({}, {}));
    db = testDatabase();
    const odd = { relayer: 'down', sync: 'down', 'list-56': 'down' } as const;
    expect(await shown(await rounds(odd, odd))).toBe(usual);
    expect(usual).not.toMatch(/relayer/i);
  });

  it('tells a backup from an outage', async () => {
    const html = await shown(await rounds({ robinhood: 'backup' }));
    expect(title(html)).toBe('Everything works, partly on backup nodes');
    expect(html).toContain('100% uptime');
  });

  it('stops vouching for the page when the checks stop', async () => {
    const last = await rounds({});
    expect(title(await shown(last + 5 * MINUTE))).toBe('All systems operational');
    expect(title(await shown(last + 6 * MINUTE))).toBe('The checks have stopped');
  });
});

describe('incidents', () => {
  const down = { website: 'down' } as const;

  it('open at the second check that fails and close at the first that works', async () => {
    await rounds({}, down, down);
    expect((await load(db)).incidents).toMatchObject([
      { part: 'website', started: START + MINUTE, ended: null },
    ]);
    const now = await (async () => {
      db = testDatabase();
      return rounds({}, down, down, down, {}, {});
    })();
    expect((await load(db)).incidents).toMatchObject([
      { part: 'website', started: START + MINUTE, ended: START + 4 * MINUTE },
    ]);
    const html = await shown(now);
    expect(html).toContain('Website down for 3 min');
    expect(html).toContain('Dec 25, 10:01 to 10:04 UTC.');
  });

  it('leave out a single failed check, which the day still counts', async () => {
    const html = await shown(await rounds({}, down, {}));
    expect((await load(db)).incidents).toEqual([]);
    expect(html).toContain('Down for 1 min');
    expect(html).toContain('66.66% uptime');
  });

  it('go on when a part fails again within ten minutes', async () => {
    await rounds(down, down, {}, {}, down, down);
    expect((await load(db)).incidents).toMatchObject([{ started: START, ended: null }]);
  });
});

it('a day is amber for any downtime, red for a lot, and green on a short stay on backup', () => {
  const day = Math.floor(START / DAY);
  const tone = (backup: number, down: number) => {
    const days = [{ day, checks: 1000, backup, down }];
    const app: History = { state: 'up', since: START, checkedAt: START, turn: null, days };
    const html = page({ histories: new Map([['app', app]]), incidents: [] }, START);
    return /<i class="(\w+)"/.exec(html)![1];
  };
  const days = [tone(0, 0), tone(50, 0), tone(51, 0), tone(0, 1), tone(0, 51)];
  expect(days).toEqual(['up', 'up', 'backup', 'backup', 'down']);
});

it('a line of several parts shows the worst of each day', () => {
  const day = START / DAY - (START % DAY) / DAY;
  expect(
    together([
      [{ day, checks: 100, backup: 0, down: 3 }],
      [{ day, checks: 100, backup: 9, down: 0 }],
    ]),
  ).toEqual([{ day, checks: 100, backup: 9, down: 3 }]);
});

describe('the server', () => {
  const kept = new Map<string, Response>();
  const get = (path: string, init?: RequestInit) =>
    server.fetch(
      new Request(`https://status.moor.cash${path}`, init),
      { DB: db },
      {
        waitUntil: () => undefined,
      },
    );
  beforeEach(() => {
    vi.useRealTimers();
    kept.clear();
    vi.stubGlobal('caches', {
      default: {
        match: (key: Request) => Promise.resolve(kept.get(key.url)?.clone()),
        put: (key: Request, response: Response) => {
          kept.set(key.url, response);
          return Promise.resolve();
        },
      },
    });
  });

  it('serves the page with a strict policy, from the shared answer when there is one', async () => {
    vi.useFakeTimers({ now: await rounds({}), toFake: ['Date'] });
    const first = await get('/?x=1');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await first.text()).toContain('All systems operational');
    db = {
      prepare: () => {
        throw new Error('asked again');
      },
      batch: () => Promise.resolve(),
    };
    expect(await (await get('/?x=2')).text()).toContain('All systems operational');
  });

  it('gives the state in one word to any site, and not a stale one', async () => {
    const state = async () =>
      ((await (await get('/state.json')).json()) as { state: string }).state;
    const at = await rounds({ website: 'down' });
    vi.useFakeTimers({ now: at, toFake: ['Date'] });
    const answer = await get('/state.json');
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    expect((await get('/')).headers.get('access-control-allow-origin')).toBeNull();
    expect(await state()).toBe('down');
    kept.clear();
    vi.setSystemTime(at + 10 * MINUTE);
    expect(await state()).toBe('unknown');
  });

  it('says so, and keeps nothing, when the records cannot be read', async () => {
    db = {
      prepare: () => {
        throw new Error('secret detail');
      },
      batch: () => Promise.resolve(),
    };
    const response = await get('/');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).not.toContain('secret');
    expect(kept.size).toBe(0);
  });

  it('writes to the owner after a round of checks, once it has a bot and a chat', async () => {
    vi.useFakeTimers({ now: START });
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(new URL(url).host);
      return url.startsWith('https://api.telegram.org/')
        ? Promise.resolve(new Response('{}'))
        : Promise.reject(new Error('no answer'));
    });
    const round = async (secrets = {}) => {
      const done = server.scheduled(null, { DB: db, ...secrets });
      await vi.advanceTimersByTimeAsync(MINUTE);
      await done;
    };
    await round();
    await round();
    expect(asked).not.toContain('api.telegram.org');
    await round({ TELEGRAM_BOT_TOKEN: '1:abc', TELEGRAM_CHAT_ID: '42' });
    expect(asked.filter((host) => host === 'api.telegram.org')).toHaveLength(1);
    expect(asked).toContain('sync.moor.cash');
    const { results } = await db.prepare("SELECT part FROM parts WHERE part = 'sync'").all();
    expect(results).toHaveLength(1);
  });

  it('refuses other pages and other methods, and sends http to https', async () => {
    expect((await get('/admin')).status).toBe(404);
    expect((await get('/', { method: 'POST' })).status).toBe(405);
    const plain = await server.fetch(
      new Request('http://status.moor.cash/'),
      { DB: db },
      {
        waitUntil: () => undefined,
      },
    );
    expect([plain.status, plain.headers.get('location')]).toEqual([
      301,
      'https://status.moor.cash/',
    ]);
  });
});
