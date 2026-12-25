import { useEffect, useState } from 'react';

/** The status page (apps/status). It runs apart from this site, so it still opens when the site does not. */
export const STATUS_URL = 'https://status.moor.cash';

const STATES = ['up', 'backup', 'down', 'unknown'] as const;
export type MoorState = (typeof STATES)[number];

const READ_EVERY_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 6_000;

/** Each page has its own footer, so the last answer is kept here and the dot does not go grey on every link. */
let last: MoorState = 'unknown';

async function read(): Promise<MoorState> {
  try {
    const res = await fetch(`${STATUS_URL}/state.json`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const { state } = (res.ok ? await res.json() : {}) as { state?: unknown };
    return STATES.find((known) => known === state) ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** What the status page says right now; `unknown` until it answers, and again when it stops answering. */
export function useMoorStatus(): MoorState {
  const [state, setState] = useState(last);
  useEffect(() => {
    let gone = false;
    const ask = async () => {
      if (document.hidden) return;
      last = await read();
      if (!gone) setState(last);
    };
    void ask();
    const timer = setInterval(() => void ask(), READ_EVERY_MS);
    const seen = () => void ask();
    document.addEventListener('visibilitychange', seen);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);
  return state;
}
