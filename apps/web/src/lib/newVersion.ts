import { isBusy } from './busy';

/*
 * An open tab takes a new version of the app by itself, so nobody has to reload to get a fix. Every build names its
 * entry script anew: when the page on the server names another one, there is a new version. The tab then reloads the
 * next time the page has been left alone for a while and a reload loses nothing.
 */

const LOOK_EVERY_MS = 5 * 60_000;
const STEP_MS = 30_000;
/** A release reaches Cloudflare's servers one after another. Until all have it, one can answer a new file with the page. */
const SETTLE_MS = 2 * 60_000;
const UNTOUCHED_MS = 2 * 60_000;
/** Servers that disagree on the version could send a tab back and forth; this far apart it never shows. */
const APART_MS = 30 * 60_000;
const ANSWER_MS = 10_000;

const KEY = 'moor.newVersion';
interface Move {
  at: number;
  /** The trade tab that was open. */
  tab?: string;
}

function lastMove(): Move | null {
  try {
    const move = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Move | null;
    return typeof move?.at === 'number' ? move : null;
  } catch {
    return null;
  }
}

function saveMove(move: Move): boolean {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(move));
    return true;
  } catch {
    return false;
  }
}

const arrived = lastMove();
/** The trade tab that was open when this page took over from an older version; undefined on any other visit. */
export const tabBefore = arrived?.tab;
if (arrived?.tab) saveMove({ at: arrived.at });

let tabNow: string | undefined;
export const rememberTab = (tab: string) => {
  tabNow = tab;
};

const ask = (path: string, method: 'GET' | 'HEAD') =>
  // Not kept: a wrong answer for a file under /assets would otherwise stay in the browser for a year.
  fetch(path, {
    method,
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(ANSWER_MS),
  });

interface Release {
  entry: string;
  files: string[];
}

/** The version the server has now, or null when it does not say. */
async function released(): Promise<Release | null> {
  try {
    const res = await ask('/', 'GET');
    if (!res.ok) return null;
    const files = [...(await res.text()).matchAll(/ (?:src|href)="(\/assets\/[^"]+)"/g)].map(
      (m) => m[1]!,
    );
    const entry = files.find((f) => f.endsWith('.js'));
    return entry ? { entry, files } : null;
  } catch {
    return null;
  }
}

const isThere = (file: string) =>
  ask(file, 'HEAD').then(
    (res) => res.ok && !/html/.test(res.headers.get('content-type') ?? 'html'),
    () => false,
  );

const FIELDS =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="hidden"])';
const OPEN = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Something typed or opened that is not finished yet. */
const isHalfDone = () =>
  !!document.querySelector(OPEN) ||
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)].some(
    (field) => field.value !== '',
  );

const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove', 'scroll'] as const;

/** Starts looking for new versions; returns how to stop. Off on the development server, which has its own reload. */
export function followNewVersions(reload = () => window.location.reload()): () => void {
  const running = document
    .querySelector('script[type="module"][src^="/assets/"]')
    ?.getAttribute('src');
  if (!running) return () => {};

  let found: (Release & { at: number }) | null = null;
  let lookedAt = Date.now();
  let touchedAt = Date.now();
  let stepping = false;

  const look = async () => {
    lookedAt = Date.now();
    const release = await released();
    if (!release) return false;
    if (release.entry === running) found = null;
    else if (found?.entry !== release.entry) found = { ...release, at: Date.now() };
    return true;
  };
  const settled = () => found !== null && Date.now() - found.at >= SETTLE_MS;
  const isFree = () =>
    Date.now() - touchedAt >= UNTOUCHED_MS &&
    Date.now() - (lastMove()?.at ?? 0) >= APART_MS &&
    !isBusy() &&
    !isHalfDone();

  const step = async (back: boolean) => {
    if (stepping) return;
    stepping = true;
    try {
      if (!found && (back || Date.now() - lookedAt >= LOOK_EVERY_MS)) await look();
      if (!settled() || !isFree()) return;
      // Asked again right before the move, so the tab never leaves for a version that is gone or a network that is not there.
      if (!(await look()) || !settled()) return;
      const there = await Promise.all(found!.files.map(isThere));
      // Someone can have come back to the page meanwhile.
      if (!there.every(Boolean) || !isFree()) return;
      if (saveMove({ at: Date.now(), ...(tabNow && { tab: tabNow }) })) reload();
    } finally {
      stepping = false;
    }
  };

  const timer = window.setInterval(() => void step(false), STEP_MS);
  const seen = () => {
    if (!document.hidden) void step(true);
  };
  const touched = () => {
    touchedAt = Date.now();
  };
  document.addEventListener('visibilitychange', seen);
  TOUCHES.forEach((e) => window.addEventListener(e, touched, { capture: true, passive: true }));
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', seen);
    TOUCHES.forEach((e) => window.removeEventListener(e, touched, { capture: true }));
  };
}
