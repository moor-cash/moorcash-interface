import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const ADDRESS = `0x${'a1'.repeat(20)}`;
const FEES = { version: 1, fees: { '4663': { [`0x${'e'.repeat(40)}`]: '48000000000000' } } };

let answers: boolean;
let asked: number;
const open = async () => {
  const [registry, market] = await Promise.all([
    import('../src/lib/registry'),
    import('../src/lib/market'),
  ]);
  return { ...registry, offered: () => !!market.relayerOf('robinhood', 'auto', 'ETH') };
};

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.stubEnv('VITE_MOOR_RELAYER_ADDRESS', ADDRESS);
  vi.stubEnv('VITE_MOOR_RELAYER_URL', 'https://relay.example');
  [answers, asked] = [true, 0];
  vi.stubGlobal('fetch', (url: string) => {
    if (!url.endsWith('/fees')) return Promise.reject(new Error('no node here'));
    asked++;
    return answers ? Promise.resolve(Response.json(FEES)) : Promise.reject(new Error('silent'));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('still offers a relayer that misses an answer, and asks it again soon', async () => {
  const { refreshRegistry, offered } = await open();
  await refreshRegistry();
  expect([offered(), asked]).toEqual([true, 1]);

  answers = false;
  vi.advanceTimersByTime(60_000);
  await refreshRegistry();
  // Without it the next payment would go out from the user's own wallet, for everyone to see.
  expect([offered(), asked]).toEqual([true, 2]);

  vi.advanceTimersByTime(15_000);
  await refreshRegistry();
  expect([offered(), asked]).toEqual([true, 3]);
});

it('lets go of a relayer that stays silent, and of one that failed a payment at once', async () => {
  const { refreshRegistry, setRelayerAside, offered } = await open();
  await refreshRegistry();
  answers = false;
  vi.advanceTimersByTime(5 * 60_000);
  await refreshRegistry();
  expect(offered()).toBe(false);

  answers = true;
  await refreshRegistry({ now: true });
  expect(offered()).toBe(true);
  setRelayerAside(ADDRESS, 60);
  await refreshRegistry({ now: true });
  expect(offered()).toBe(false);
});
