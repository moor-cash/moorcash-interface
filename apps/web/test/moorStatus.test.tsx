import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

/** A fresh copy, because the last answer outlives the footer on purpose. */
async function footer() {
  vi.resetModules();
  const { Footer } = await import('../src/components/Footer');
  render(<Footer path="/docs" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
}
const link = () => screen.getByRole('link', { name: /^Network/ });
const signal = () => link().querySelector('.signal')!;
const state = () => signal().getAttribute('data-state');
const bars = () => signal().querySelectorAll('.signal__lit').length;

describe('the network link in the footer', () => {
  const asked = vi.fn<typeof fetch>();
  // The first load reads every icon file, which on a busy machine takes longer than one test may.
  beforeAll(() => import('../src/components/Footer'), 30_000);
  beforeEach(() => {
    vi.useFakeTimers();
    asked.mockReset();
    vi.stubGlobal('fetch', asked);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows what the status page says, and asks again after five minutes', async () => {
    asked.mockImplementation(() => answer({ state: 'up' }));
    await footer();
    expect(state()).toBe('up');
    expect(bars()).toBe(3);
    expect(link()).toHaveTextContent('Network: all systems operational (opens in a new tab)');
    asked.mockImplementation(() => answer({ state: 'down' }));
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(state()).toBe('down');
    expect(bars()).toBe(1);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['refuses', () => answer({ state: 'up' }, 503)],
    ['says something else', () => answer({ state: '<b>' })],
    ['does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('never claims that all is well when the page %s', async (_, reply) => {
    asked.mockImplementation(reply);
    await footer();
    expect(state()).toBe('unknown');
    expect(bars()).toBe(0);
    expect(link()).toHaveTextContent('Network (opens in a new tab)');
  });

  it('sends nothing that tells one visitor from another', async () => {
    asked.mockImplementation(() => answer({ state: 'up' }));
    await footer();
    expect(asked.mock.calls[0]![0]).toBe('https://status.moor.cash/state.json');
    expect(asked.mock.calls[0]![1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  });
});
