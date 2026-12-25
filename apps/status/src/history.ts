import type { Result } from './parts';

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** Days the page shows, today included. */
export const DAYS_SHOWN = 60;

/** Checks of one UTC day. There is one a minute, so each count is also a number of minutes. */
export interface Day {
  /** Days since 1970. */
  day: number;
  checks: number;
  backup: number;
  down: number;
}

export interface History {
  state: Result;
  since: number;
  checkedAt: number;
  /** A result that differs from the state and has been seen once, with its time. */
  turn: { to: Result; at: number } | null;
  days: Day[];
}

/** The history with one more check in it. The state only changes when a second check in a row says so. */
export function record(history: History | null, result: Result, at: number): History {
  const day = Math.floor(at / DAY);
  const days = (history?.days ?? []).filter((d) => d.day > day - DAYS_SHOWN);
  const today = days.find((d) => d.day === day) ?? { day, checks: 0, backup: 0, down: 0 };
  const counted: Day = {
    day,
    checks: today.checks + 1,
    backup: today.backup + (result === 'backup' ? 1 : 0),
    down: today.down + (result === 'down' ? 1 : 0),
  };
  const next = { checkedAt: at, days: [...days.filter((d) => d.day !== day), counted] };

  if (history === null) return { ...next, state: result, since: at, turn: null };
  const { state, since, turn } = history;
  if (result === state) return { ...next, state, since, turn: null };
  if (result === turn?.to) return { ...next, state: result, since: turn.at, turn: null };
  return { ...next, state, since, turn: { to: result, at } };
}

/** The share of checks a part was not down for, or null before the first one. */
export function uptime(days: Day[]): number | null {
  const checks = days.reduce((sum, d) => sum + d.checks, 0);
  const down = days.reduce((sum, d) => sum + d.down, 0);
  return checks === 0 ? null : 1 - down / checks;
}
