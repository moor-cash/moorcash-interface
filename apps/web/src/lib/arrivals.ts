import type { LocalPool, LocalReceived } from '../private/localPool';
import type { ChainId } from './market';
import { chainOf, shortAmount } from './market';

/** Between two looks at a pool: the one on screen, the others, and any while the page is out of sight. */
const NEAR_MS = 6_000;
const FAR_MS = 30_000;
/** While money of this account waits for the network before it can be spent. */
const SETTLING_MS = 1_500;
/** Between two looks at the wallet's own balance, which mostly moves through this page or right before a visit to it. */
const WALLET_MS = 10_000;
/** While a swap between two networks is on its way. */
const CROSSING_MS = 5_000;
/** The local test chain is asked for nothing else and has no limits. */
const LOCAL_MS = 2_000;
const MAX_WAIT_MS = 120_000;

/**
 * Looks again and again by itself, less often while a node fails, and hands on what it saw. Coming back to the page is
 * when the answer is wanted most, so that looks at once. Returns the way to stop.
 */
function keepLooking<T>(
  look: () => Promise<T>,
  onSeen: (seen: T) => void,
  {
    every,
    over = () => false,
    atOnce = false,
  }: { every: () => number; over?: () => boolean; atOnce?: boolean },
): () => void {
  let live = true;
  let busy = false;
  let misses = 0;
  let timer: ReturnType<typeof setTimeout>;
  // `every` can shrink during the wait, so it is asked again on the way.
  const next = (since = Date.now()) => {
    const left = since + Math.min(every() * 2 ** misses, MAX_WAIT_MS) - Date.now();
    if (left <= 0) void step();
    else timer = setTimeout(() => next(since), Math.min(left, SETTLING_MS));
  };
  const step = async () => {
    if (busy) return;
    clearTimeout(timer);
    busy = true;
    try {
      const seen = await look();
      misses = 0;
      if (live) onSeen(seen);
    } catch {
      // Nobody asked for this read, so nothing is said; the next one tries again.
      misses = Math.min(misses + 1, 8);
    }
    busy = false;
    if (live && !over()) next();
  };
  const back = () => {
    if (!document.hidden) void step();
  };
  document.addEventListener('visibilitychange', back);
  // A wallet's own window takes the focus without hiding the page.
  window.addEventListener('focus', back);
  if (atOnce) void step();
  else next();
  return () => {
    live = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', back);
    window.removeEventListener('focus', back);
  };
}

/**
 * Keeps a private balance reading new blocks by itself, so a payment shows without anyone pressing Sync. Calls
 * `onChange` when something of this account's moved.
 */
export const watchPool = (
  pool: Pick<LocalPool, 'watch' | 'chain' | 'isClosed' | 'isSettling'>,
  onScreen: boolean,
  onChange: () => void,
) =>
  keepLooking(
    () => pool.watch(),
    (moved) => {
      if (moved) onChange();
    },
    {
      every: () => {
        if (pool.chain === 'local') return LOCAL_MS;
        if (pool.isSettling() && !document.hidden) return SETTLING_MS;
        return onScreen && !document.hidden ? NEAR_MS : FAR_MS;
      },
      over: () => pool.isClosed(),
    },
  );

/** Keeps the wallet's own balance on `chain` up to date: money sent to it shows without a reload. */
export const watchWallet = <T>(
  chain: ChainId,
  read: () => Promise<T>,
  onRead: (balance: T) => void,
) =>
  keepLooking(read, onRead, {
    every: () => {
      if (chain === 'local') return LOCAL_MS;
      return document.hidden ? FAR_MS : WALLET_MS;
    },
  });

/** Looks after the swaps between networks: now, and closely while one is on its way. */
export const watchCrossings = <T>(
  look: () => Promise<T>,
  waits: boolean,
  onSeen: (seen: T) => void,
) =>
  keepLooking(look, onSeen, {
    every: () => (waits && !document.hidden ? CROSSING_MS : waits ? FAR_MS : MAX_WAIT_MS),
    atOnce: true,
  });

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
        : `${shortAmount(first.amount)} ${first.token}`;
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
