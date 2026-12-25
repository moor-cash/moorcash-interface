import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OLD = '/assets/r1/index-old.js';
const NEW = '/assets/r2/index-new.js';
const MINUTE = 60_000;

const pageOf = (entry: string) =>
  `<!doctype html><html><head><script src="/theme.js"></script>` +
  `<script type="module" crossorigin src="${entry}"></script>` +
  `<link rel="stylesheet" crossorigin href="${entry.replace('.js', '.css')}"></head></html>`;

/** What the server has: the page's entry script, and the files that answer with the page instead of themselves. */
let live: { entry: string; missing: string[]; down: boolean };
const reload = vi.fn();

const fetched = vi.fn((path: string, init?: RequestInit) => {
  if (live.down) return Promise.reject(new TypeError('Failed to fetch'));
  const html = path === '/' || live.missing.includes(path);
  return Promise.resolve(
    new Response(init?.method === 'HEAD' ? null : pageOf(live.entry), {
      headers: { 'content-type': html ? 'text/html; charset=utf-8' : 'text/javascript' },
    }),
  );
});

/** A page that just loaded: the module reads what the one before it left as soon as it is imported. */
async function open(entry = OLD) {
  vi.resetModules();
  document.head.innerHTML = `<script type="module" src="${entry}"></script>`;
  const version = await import('../src/lib/newVersion');
  const busy = await import('../src/lib/busy');
  stop = version.followNewVersions(reload);
  return { ...version, ...busy };
}
let stop = () => {};

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const release = () => {
  live.entry = NEW;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetched);
  live = { entry: OLD, missing: [], down: false };
  sessionStorage.clear();
  document.body.innerHTML = '';
});
afterEach(() => {
  stop();
  reload.mockReset();
  fetched.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('an open tab and a new version', () => {
  it('stays as it is while the server has the same version', async () => {
    await open();
    await pass(60 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    expect(fetched.mock.calls.every(([path]) => path === '/')).toBe(true);
  });

  it('takes a new one by itself within ten minutes, and only once', async () => {
    await open();
    release();
    await pass(10 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('gives a new one two minutes to reach every server before it asks for its files', async () => {
    await open();
    release();
    await pass(5 * MINUTE);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(MINUTE);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits for a file that the server still answers with the page', async () => {
    await open();
    release();
    live.missing = [NEW.replace('.js', '.css')];
    await pass(20 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    live.missing = [];
    await pass(5 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never keeps the answer to that question, which could be the wrong file for a year', async () => {
    await open();
    release();
    await pass(10 * MINUTE);
    const files = fetched.mock.calls.filter(([path]) => path !== '/');
    expect(files.length).toBeGreaterThan(0);
    for (const [, init] of files) expect(init).toMatchObject({ method: 'HEAD', cache: 'no-store' });
  });

  it('does nothing without a network, and goes on when it is back', async () => {
    await open();
    release();
    live.down = true;
    await pass(30 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    live.down = false;
    await pass(10 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('forgets a version that was taken back', async () => {
    await open();
    release();
    await pass(6 * MINUTE);
    live.entry = OLD;
    await pass(60 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
  });

  it('looks again the moment the tab is back on screen', async () => {
    await open();
    await pass(2 * MINUTE);
    expect(fetched).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(0);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('is off where the page was not built, as on the development server', async () => {
    await open('/src/main.tsx');
    release();
    await pass(30 * MINUTE);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('a new version waits', () => {
  it('while someone is using the page', async () => {
    await open();
    release();
    for (let i = 0; i < 20; i++) {
      window.dispatchEvent(new Event('pointermove'));
      await pass(MINUTE);
    }
    expect(reload).not.toHaveBeenCalled();
    await pass(3 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('while an action is on its way, whether it ends well or not', async () => {
    const { busyWith } = await open();
    release();
    let fail!: (e: Error) => void;
    const action = busyWith(new Promise<void>((_, reject) => (fail = reject)));
    await pass(30 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    fail(new Error('refused'));
    await expect(action).rejects.toThrow('refused');
    await pass(3 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('while a part of the app says a reload would lose something', async () => {
    const { holdWhile } = await open();
    release();
    let open_ = true;
    const letGo = holdWhile(() => open_);
    await pass(30 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    open_ = false;
    await pass(3 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
    letGo();
  });

  it.each([
    ['an amount is typed', '<input inputmode="decimal" value="12.5">'],
    ['a text is typed', '<textarea>Lower the fee</textarea>'],
    ['a dialog is open', '<div role="dialog"></div>'],
    ['a menu is open', '<div role="menu"></div>'],
  ])('while %s', async (_, body) => {
    await open();
    release();
    document.body.innerHTML = body;
    await pass(30 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    document.body.innerHTML = '<input value=""><input type="checkbox" value="on">';
    await pass(3 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('while the tab moved to one less than half an hour ago, so two servers that disagree cannot make it loop', async () => {
    await open();
    release();
    await pass(10 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
    // The server it came back to still had the old page.
    await open();
    await pass(20 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(1);
    await pass(20 * MINUTE);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('for good where the browser keeps nothing, because then nothing would stop a loop', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked');
    });
    await open();
    release();
    await pass(60 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('the trade tab', () => {
  it('is handed to the page that takes over, and to no visit after that', async () => {
    const { rememberTab } = await open();
    rememberTab('swap');
    release();
    await pass(10 * MINUTE);
    stop();
    expect((await open(NEW)).tabBefore).toBe('swap');
    stop();
    expect((await open(NEW)).tabBefore).toBeUndefined();
  });
});
