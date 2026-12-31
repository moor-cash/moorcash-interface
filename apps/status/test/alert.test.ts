import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MINUTE } from '../src/history';
import { CHECKED, type Result } from '../src/parts';
import { alertOwner } from '../src/alert';
import { load, markTold, save, type Database } from '../src/store';
import { testDatabase } from './database';

const START = Date.UTC(2026, 11, 25, 10);
const TELEGRAM = { token: '1:abc', chat: '42' };

let db: Database;
let sent: string[];
let telegramAnswers: number;
let now: number;

beforeEach(() => {
  db = testDatabase();
  sent = [];
  telegramAnswers = 200;
  now = START - MINUTE;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.telegram.org/bot1:abc/sendMessage');
    const { chat_id, text } = JSON.parse(init.body as string) as { chat_id: string; text: string };
    expect(chat_id).toBe('42');
    if (telegramAnswers === 200) sent.push(text.replace('\n\nhttps://status.moor.cash', ''));
    return Promise.resolve(new Response('{}', { status: telegramAnswers }));
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Rounds of checks, one a minute, each followed by the alert as the Worker does it. */
async function rounds(...odd: Record<string, Result>[]) {
  for (const o of odd) {
    now += MINUTE;
    await save(
      db,
      CHECKED.map(({ id }) => o[id] ?? 'up'),
      now,
    );
    await alertOwner(db, TELEGRAM, now).catch(() => undefined);
  }
}
const DOWN = { app: 'down' } as const;

describe('the owner', () => {
  it('hears once that a part is down and once that it works again', async () => {
    await rounds({}, DOWN, DOWN, DOWN, DOWN, {}, {}, {});
    expect(sent).toEqual(['Down: App, since Dec 25, 10:01 UTC', 'Working again: App, after 4 min']);
  });

  it('hears nothing about a single failed check or a stay on backup', async () => {
    await rounds({}, DOWN, {}, { mainnet: 'backup' }, { mainnet: 'backup' }, {}, {});
    expect(sent).toEqual([]);
  });

  it('hears of a list that stands still, which the page keeps to itself', async () => {
    const still = { 'list-56': 'down' } as const;
    await rounds({}, still, still, still, {}, {});
    expect(sent).toEqual([
      'Down: BNB Chain list (sync.moor.cash), since Dec 25, 10:01 UTC',
      'Working again: BNB Chain list (sync.moor.cash), after 3 min',
    ]);
    expect((await load(db)).incidents).toEqual([]);
  });

  it('gets parts that fail together in one message', async () => {
    const both = { app: 'down', website: 'down' } as const;
    await rounds({}, both, both);
    expect(sent).toEqual([
      'Down: App, since Dec 25, 10:01 UTC\nDown: Website, since Dec 25, 10:01 UTC',
    ]);
  });

  it('hears again when a part fails again within the same incident', async () => {
    await rounds({}, DOWN, DOWN, {}, {}, DOWN, DOWN);
    expect(sent).toEqual([
      'Down: App, since Dec 25, 10:01 UTC',
      'Working again: App, after 2 min',
      'Down: App, since Dec 25, 10:01 UTC',
    ]);
  });

  it('still hears the news when Telegram was not answering', async () => {
    telegramAnswers = 502;
    await rounds({}, DOWN, DOWN, DOWN);
    expect(sent).toEqual([]);
    telegramAnswers = 200;
    await rounds(DOWN);
    expect(sent).toEqual(['Down: App, since Dec 25, 10:01 UTC']);
  });

  it('hears only of the end when the outage was over before a message got out', async () => {
    telegramAnswers = 502;
    await rounds({}, DOWN, DOWN, {}, {});
    telegramAnswers = 200;
    await rounds({}, {});
    expect(sent).toEqual(['Working again: App, after 2 min']);
  });

  it('hears of the end, however late, of an outage it was told of', async () => {
    await rounds({}, DOWN, DOWN);
    telegramAnswers = 502;
    await rounds({}, {});
    telegramAnswers = 200;
    now += 60 * MINUTE;
    await rounds({});
    expect(sent.at(-1)).toBe('Working again: App, after 2 min');
  });

  it('is put right when a slow round marks an outage as over that has just begun again', async () => {
    await rounds({}, DOWN, DOWN, {}, {}, DOWN, DOWN);
    const [incident] = (await load(db)).incidents;
    await markTold(db, [{ ...incident!, ended: now }]);
    sent = [];
    await rounds(DOWN, {}, {});
    expect(sent).toEqual(['Down: App, since Dec 25, 10:01 UTC', 'Working again: App, after 7 min']);
  });

  it('does not hear of an outage that ended long before a message could be sent', async () => {
    telegramAnswers = 502;
    await rounds({}, DOWN, DOWN, {}, {});
    telegramAnswers = 200;
    now += 60 * MINUTE;
    await rounds({});
    expect(sent).toEqual([]);
  });
});
