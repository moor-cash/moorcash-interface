import { describe, expect, it } from 'vitest';

import { DAY, DAYS_SHOWN, MINUTE, record, uptime, type History } from '../src/history';
import type { Result } from '../src/parts';
import { minutes, percent, span } from '../src/words';

const START = Date.UTC(2026, 11, 25, 10);
const after = (results: Result[], start = START) =>
  results.reduce<History | null>((h, r, i) => record(h, r, start + i * MINUTE), null)!;

describe('the state of a part', () => {
  it('changes at the second check in a row that says so, from the time of the first', () => {
    expect(after(['up', 'down'])).toMatchObject({ state: 'up', since: START });
    expect(after(['up', 'down', 'down'])).toMatchObject({
      state: 'down',
      since: START + MINUTE,
    });
    expect(after(['up', 'down', 'up', 'down'])).toMatchObject({ state: 'up', since: START });
    expect(after(['down', 'down', 'up', 'up'])).toMatchObject({
      state: 'up',
      since: START + 2 * MINUTE,
    });
  });
});

describe('the days', () => {
  it('count every check, and start anew at midnight UTC', () => {
    const night = Date.UTC(2026, 11, 25, 23, 59);
    const { days } = after(['down', 'up', 'backup'], night);
    expect(days).toEqual([
      { day: night / DAY - (night % DAY) / DAY, checks: 1, backup: 0, down: 1 },
      { day: Math.floor(night / DAY) + 1, checks: 2, backup: 1, down: 0 },
    ]);
  });

  it('keep no more than the page shows', () => {
    let history: History | null = null;
    for (let i = 0; i < DAYS_SHOWN + 5; i++) history = record(history, 'up', START + i * DAY);
    expect(history!.days).toHaveLength(DAYS_SHOWN);
    expect(history!.days.at(-1)!.day).toBe(Math.floor(START / DAY) + DAYS_SHOWN + 4);
  });

  it('give the uptime, where only being down counts against it', () => {
    expect(uptime([])).toBeNull();
    expect(uptime(after(['up', 'backup', 'down', 'up']).days)).toBe(0.75);
  });
});

describe('the words', () => {
  it('never round a lost minute up to 100%', () => {
    expect(percent(1)).toBe('100%');
    expect(percent(1 - 1 / 86_400)).toBe('99.99%');
  });

  it('name a length and a period', () => {
    expect([0, 6, 60, 125].map(minutes)).toEqual(['0 min', '6 min', '1 h', '2 h 5 min']);
    expect(span(START, START + 6 * MINUTE)).toBe('Dec 25, 10:00 to 10:06 UTC');
    expect(span(START, START + DAY)).toBe('Dec 25, 10:00 to Dec 26, 10:00 UTC');
  });
});
