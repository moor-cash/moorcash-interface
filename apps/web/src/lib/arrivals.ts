import type { LocalPool, LocalReceived } from '../private/localPool';
import type { ChainId } from './market';
import { chainOf, fmt } from './market';

/** Between two looks at a pool: the one on screen, the others, and any while the page is out of sight. */
const NEAR_MS = 6_000;
const FAR_MS = 30_000;
/** The local test chain is asked for nothing else and has no limits. */
const LOCAL_MS = 2_000;
const MAX_WAIT_MS = 120_000;

/**
 * Keeps a private balance reading new blocks by itself, so a payment shows without anyone pressing Sync. Calls
 * `onChange` when something of this account's moved. A node that fails is asked less often until it answers. Returns
 * the way to stop.
 */
export function watchPool(
  pool: Pick<LocalPool, 'watch' | 'chain' | 'isClosed'>,
  onScreen: boolean,
  onChange: () => void,
): () => void {
  let live = true;
  let busy = false;
  let misses = 0;
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    if (pool.chain === 'local') return LOCAL_MS;
    const every = onScreen && !document.hidden ? NEAR_MS : FAR_MS;
    return Math.min(every * 2 ** misses, MAX_WAIT_MS);
  };
  const look = async () => {
    if (busy) return;
    clearTimeout(timer);
    busy = true;
    try {
      const moved = await pool.watch();
      misses = 0;
      if (moved && live) onChange();
    } catch {
      // Nobody asked for this read, so nothing is said; the next one tries again.
      misses = Math.min(misses + 1, 8);
    }
    busy = false;
    if (live && !pool.isClosed()) timer = setTimeout(() => void look(), wait());
  };
  // Coming back to the page is when the answer is wanted most.
  const back = () => {
    if (!document.hidden) void look();
  };
  document.addEventListener('visibilitychange', back);
  timer = setTimeout(() => void look(), wait());
  return () => {
    live = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', back);
  };
}

/** What a notice says about payments that just came in, on `chain` while the page shows `current`. */
export function arrivalText(
  fresh: Pick<LocalReceived, 'amount' | 'token'>[],
  chain: ChainId,
  current: ChainId,
  hidden: boolean,
): string {
  const [first] = fresh;
  const what =
    fresh.length > 1
      ? `${fresh.length} payments`
      : hidden || !first
        ? 'Payment'
        : `${fmt(first.amount)} ${first.token}`;
  return `${what} received${chain === current ? '' : ` on ${chainOf(chain).name}`}`;
}

/** Android's browsers have the name but refuse to show one from a page. */
export const canAlert = () =>
  typeof Notification !== 'undefined' && !/Android/i.test(navigator.userAgent);

export const alertsAllowed = () => canAlert() && Notification.permission === 'granted';

/** Asks the browser to allow notices; only from a press, or the browser ignores it. */
export const askForAlerts = async () =>
  canAlert() && (await Notification.requestPermission()) === 'granted';

/** Tells the user outside the page, when they are not looking at it. `tag` keeps two open tabs to one notice. */
export function alertOutside(text: string, tag: string) {
  if (!alertsAllowed() || (document.visibilityState === 'visible' && document.hasFocus())) return;
  try {
    const notice = new Notification(text, { tag, icon: '/favicon.svg' });
    notice.onclick = () => {
      window.focus();
      notice.close();
    };
  } catch {
    // A browser that only allows them from a service worker; the notice in the page still shows.
  }
}
