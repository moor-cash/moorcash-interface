import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Activity, ChainId } from '../src/lib/market';

const entry = (block: number, kind: Activity['kind'] = 'Receive', chain: ChainId = 'base') => ({
  kind,
  chain,
  block,
});
type Entries = ReturnType<typeof entry>[];

/** A fresh load of the page: whatever was remembered comes from storage. */
async function load() {
  vi.resetModules();
  const { startSeeing, useNewMoney, useSeeHistory } = await import('../src/lib/newMoney');
  return {
    open: (wallet: string, chain: ChainId, blocks: number[] = []) =>
      act(() =>
        startSeeing(
          wallet,
          chain,
          blocks.map((block) => ({ block })),
        ),
      ),
    dot: (wallet: string, list: Entries) =>
      renderHook(() => useNewMoney(wallet, list)).result.current,
    openHistory: (wallet: string, list: Entries) =>
      renderHook(() => useSeeHistory(wallet, list)).unmount(),
  };
}

describe('new money', () => {
  beforeEach(() => localStorage.clear());

  it('is what came in after the balance first opened here, until History is opened', async () => {
    const page = await load();
    expect(page.dot('0xAbc', [entry(10)])).toBe(false);
    page.open('0xAbc', 'base', [10]);
    expect(page.dot('0xAbc', [entry(10)])).toBe(false);
    expect(page.dot('0xAbc', [entry(12), entry(10)])).toBe(true);
    page.openHistory('0xabc', [entry(12), entry(10)]);
    expect(page.dot('0xAbc', [entry(12), entry(10)])).toBe(false);
    expect(page.dot('0xAbc', [entry(13), entry(12)])).toBe(true);
  });

  it('is only a payment in, on its own chain and wallet', async () => {
    const page = await load();
    page.open('0xAbc', 'base');
    page.open('0xAbc', 'ethereum', [50]);
    page.open('0xDef', 'base');
    expect(page.dot('0xAbc', [entry(5, 'Send'), entry(5, 'Deposit')])).toBe(false);
    expect(page.dot('0xAbc', [entry(40, 'Receive', 'ethereum')])).toBe(false);
    page.openHistory('0xAbc', [entry(5)]);
    expect(page.dot('0xAbc', [entry(5)])).toBe(false);
    expect(page.dot('0xDef', [entry(5)])).toBe(true);
  });

  it('is still new after a reload, also when it came while the page was closed', async () => {
    (await load()).open('0xAbc', 'base', [10]);
    const page = await load();
    page.open('0xAbc', 'base', [10, 20]);
    expect(page.dot('0xAbc', [entry(20), entry(10)])).toBe(true);
  });
});
