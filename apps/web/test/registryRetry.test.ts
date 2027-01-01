import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubEnv('VITE_MOOR_REGISTRY', '0x00000000000000000000000000000000000000c1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('asks for the relayers again within seconds when no node answered at first', async () => {
  const fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
  vi.stubGlobal('fetch', fetch);
  const { refreshRegistry } = await import('../src/lib/registry');
  const ask = async () => {
    fetch.mockClear();
    await Promise.all([refreshRegistry(), vi.advanceTimersByTimeAsync(0)]);
    return fetch.mock.calls.length > 0;
  };
  expect(await ask()).toBe(true);
  expect(await ask()).toBe(false);
  // Until one is listed the wallet pays the gas itself, where everybody sees it.
  await vi.advanceTimersByTimeAsync(15_001);
  expect(await ask()).toBe(true);
});
