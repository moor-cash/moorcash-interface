import { expect, it } from 'vitest';

/** What test/setup.ts does once a file is through. Only the page's own end comes after it, so that is where this looks. */
it('ends the timers of a page before the page closes', () => {
  const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
  const ended = new Set<unknown>();
  const [end, close] = [globalThis.clearTimeout, jsdom.window.close.bind(jsdom.window)];
  globalThis.clearTimeout = (timer) => {
    ended.add(timer);
    end(timer);
  };
  const waiting = setTimeout(() => {}, 60_000);
  jsdom.window.close = () => {
    close();
    if (!ended.has(waiting)) throw new Error('A timer outlives its page (test/setup.ts).');
  };
  expect(ended.has(waiting)).toBe(false);
});
