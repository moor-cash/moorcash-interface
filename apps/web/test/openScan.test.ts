import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StoreConflictError, deriveShieldedKeys, evmChain } from '@moor/shielded';
import type * as Shielded from '@moor/shielded';
import type { ScannerOptions, ScanState } from '@moor/shielded';
import type { PoolChain } from '../src/lib/poolChains';
import type { PoolHistory } from '../src/private/poolHistory';
import { openScan } from '../src/private/openScan';

const { opened, deleted, trouble, failing, stored, tree } = vi.hoisted(() => ({
  stored: { load: vi.fn(), peek: vi.fn() },
  tree: { size: 7 },
  opened: [] as ScannerOptions[],
  deleted: [] as unknown[],
  /** What opening the store fails with, one after another. */
  trouble: [] as Error[],
  /** The same for the first scan. */
  failing: [] as Error[],
}));
const saves = vi.hoisted(() => ({ answer: undefined as (() => Promise<unknown>) | undefined }));
vi.mock('@moor/shielded', async (original) => {
  const real = await original<typeof Shielded>();
  return {
    ...real,
    saveKeeper: (...of: Parameters<typeof real.saveKeeper>) => ({
      ...real.saveKeeper(...of),
      ...(saves.answer && { saved: saves.answer }),
    }),
    IndexedDbStore: {
      open: () => {
        const error = trouble.shift();
        if (error) return Promise.reject(error);
        const memory = { loadSaved: () => Promise.resolve(0), saveSaved: () => Promise.resolve() };
        return Promise.resolve({ ...memory, close: () => undefined, ...stored });
      },
      delete: (options: unknown) => Promise.resolve(void deleted.push(options)),
    },
    Scanner: {
      open: (options: ScannerOptions) => {
        opened.push(options);
        const error = failing.shift();
        const sync = () => (error ? Promise.reject(error) : Promise.resolve({}));
        return Promise.resolve({ sync, tree });
      },
    },
  };
});

const POOL = `0x${'11'.repeat(20)}` as const;
const RPC = 'https://node.test';
const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), evmChain(4_663));
const sync = { url: 'https://sync.test', signers: [`0x${'22'.repeat(20)}`] as const };
const chain = { chainId: 4_663, rpc: RPC, pool: POOL, sync } as unknown as PoolChain;
const notes = { find: vi.fn(), search: vi.fn(), work: vi.fn(), close: vi.fn() };

const onDoubt = vi.fn();
const open = (of: Partial<PoolChain> = {}, rpcUrl = RPC, onSaved?: (state: ScanState) => void) =>
  openScan({
    keys,
    domain: 1n,
    history: { source: {}, onSpare: () => false } as unknown as PoolHistory,
    notes,
    store: { keys, pool: POOL },
    chain: { ...chain, ...of },
    rpcUrl,
    onDoubt,
    ...(onSaved && { onSaved }),
  });

beforeEach(() => {
  opened.length = deleted.length = trouble.length = failing.length = 0;
  onDoubt.mockClear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('a doubt about the figures', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is passed on once they are shown, also when it came while they were being opened', async () => {
    const { show } = await open({ sync: null });
    opened[0]!.onDoubt!();
    vi.runAllTimers();
    expect(onDoubt).not.toHaveBeenCalled();
    show();
    vi.runAllTimers();
    expect(onDoubt).toHaveBeenCalledTimes(1);
    opened[0]!.onDoubt!();
    expect(onDoubt).toHaveBeenCalledTimes(2);
  });

  it('is over with the opening it was about', async () => {
    failing.push(new StoreConflictError('saved first'));
    const { show } = await open({ sync: null });
    expect(opened).toHaveLength(2);
    opened[0]!.onDoubt!();
    show();
    vi.runAllTimers();
    expect(onDoubt).not.toHaveBeenCalled();
  });
});

describe('the server a large pool is read with', () => {
  it('is asked where the pool has one', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    await open();
    const { list } = opened[0]!;
    expect(list?.search).toBe(notes.search);
    expect(await list?.source.head()).toBeUndefined();
    expect(await list?.saved?.()).toBeNull();
    expect(asked).toEqual(['https://sync.test/v1/4663/head', 'https://sync.test/v1/saves/open']);
  });

  it('passes a save on to look at, and nothing where there is none or none can be read', async () => {
    const onSaved = vi.fn();
    const answer = vi.fn<() => Promise<unknown>>();
    saves.answer = answer;
    await open({}, RPC, onSaved);
    saves.answer = undefined;
    const { saved } = opened[0]!.list!;
    for (const none of [null, undefined]) {
      answer.mockResolvedValueOnce(none);
      expect(await saved!()).toBe(none);
    }
    expect(onSaved).not.toHaveBeenCalled();
    const state = { nextBlock: 9n };
    answer.mockResolvedValueOnce(state);
    expect(await saved!()).toBe(state);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(state);
  });

  it('gets a save without the store taking over what another tab wrote', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 404 })));
    const { keep } = await open();
    tree.size = 20_000;
    await keep();
    tree.size = 7;
    expect(stored.peek).toHaveBeenCalledTimes(1);
    expect(stored.load).not.toHaveBeenCalled();
  });

  it('hears nothing of someone who reads through a node of their own', async () => {
    const { keep } = await open({}, 'https://mine.test');
    await open({ sync: null });
    expect(opened.map(({ list }) => list)).toEqual([undefined, undefined]);
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await keep();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('a scan saved by a newer Moor', () => {
  const tooNew = async () => {
    const { StoreTooNewError } = await import('@moor/shielded');
    return new StoreTooNewError('newer');
  };

  it('waits for a reload, which brings the newer Moor in', async () => {
    trouble.push(await tooNew());
    await expect(open()).rejects.toThrow('Reload this page');
    trouble.push(await tooNew());
    await expect(open()).rejects.toThrow('Reload this page');
    expect(deleted).toEqual([]);
  });

  it('is read again from the chain when a reload brings no newer one', async () => {
    trouble.push(await tooNew());
    await expect(open()).rejects.toThrow('Reload this page');
    vi.stubGlobal('performance', { timeOrigin: performance.timeOrigin + 60_000 });
    trouble.push(await tooNew());
    await open();
    trouble.push(await tooNew());
    await open({ pool: `0x${'33'.repeat(20)}` });
    expect(deleted).toHaveLength(2);
  });
});
