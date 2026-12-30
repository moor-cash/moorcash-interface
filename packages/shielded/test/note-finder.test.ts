import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { deriveShieldedKeys, noteFinder, packEvents, workerNoteFinder } from '../src/index';
import type { FinderRequest, FinderResponse, FinderWorker, ScanKernel } from '../src/index';
import { serveNoteFinder } from '../src/note-finder-worker';
import { GROUP_LEAVES } from '../src/note-tree';
import { GroupBuilder } from '../src/pool-list';
import { listSearch } from '../src/scan-kernel';
import { checkSaveWork } from '../src/save-work';
import { FakeChain, chain, compiledKernel, usdcAsset } from './fake-chain';
import { LongChain } from './long-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);

/** A page of `n` transactions, a few of them Alice's. */
function page(n: number) {
  const pool = new FakeChain();
  for (let i = 0; i < n; i++) pool.fund(i % 17 === 5 ? alice : bob, [[1n, usdcAsset]]);
  return packEvents(pool.log);
}
const [short, long, longer] = [page(8), page(41), page(47)];
const here = noteFinder(alice);

type Kind = { breaks?: boolean; loadKernel?: () => Promise<ScanKernel> };

/** Workers wired to the page in one thread, with the structured-clone hop each way. */
function workers({ breaks = false, loadKernel }: Kind = {}) {
  const started: { messages: number; terminated: boolean }[] = [];
  const spawn = (): FinderWorker => {
    const state = { messages: 0, terminated: false };
    started.push(state);
    const toWorker: ((e: { data: FinderRequest }) => void)[] = [];
    const toPage: ((e: { data: FinderResponse }) => void)[] = [];
    const onError: (() => void)[] = [];
    serveNoteFinder(
      {
        addEventListener: (_type, listener) => toWorker.push(listener),
        postMessage: (message) => toPage.forEach((l) => l({ data: structuredClone(message) })),
      },
      loadKernel,
    );
    return {
      postMessage(message) {
        state.messages++;
        const data = structuredClone(message);
        queueMicrotask(() =>
          breaks ? onError.forEach((l) => l()) : toWorker.forEach((l) => l({ data })),
        );
      },
      addEventListener(type: 'message' | 'error', listener: never) {
        (type === 'message' ? toPage : onError).push(listener);
      },
      terminate: () => (state.terminated = true),
    };
  };
  return { spawn, started };
}

describe('workerNoteFinder', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('gives each page to a worker that is free, and starts no more than it may', async () => {
    const { spawn, started } = workers();
    const { find } = workerNoteFinder({ spawn, workers: 2, keys: alice });
    expect(await find(long)).toEqual(await here(long));
    expect(started.map((w) => w.messages)).toEqual([1]);
    const found = await Promise.all([long, longer, long, longer].map((bytes) => find(bytes)));
    expect(found).toEqual(await Promise.all([long, longer, long, longer].map((b) => here(b))));
    expect(started.map((w) => w.messages)).toEqual([3, 2]);
  });

  it('passes on where to begin', async () => {
    const { find } = workerNoteFinder({ spawn: workers().spawn, workers: 1, keys: alice });
    const found = await find(long, 30n);
    expect(found).toEqual(await here(long, 30n));
    expect(found.leaves.length).toBeLessThan((await here(long)).leaves.length);
  });

  it('gives its workers no key that spends', async () => {
    const { spawn } = workers();
    const sent: FinderRequest[] = [];
    const { find } = workerNoteFinder({
      spawn: () => {
        const worker = spawn();
        return { ...worker, postMessage: (m) => (sent.push(m), worker.postMessage(m)) };
      },
      workers: 1,
      keys: alice,
    });
    await find(long);
    expect(Object.keys(sent[0]!.keys)).toEqual(['ivk', 'ovk']);
  });

  it('starts no worker for a short page, and stops the ones with nothing left to do', async () => {
    const { spawn, started } = workers();
    const { find } = workerNoteFinder({ spawn, workers: 2, keys: alice });
    expect(await find(short)).toEqual(await here(short));
    expect(started).toHaveLength(0);
    await Promise.all([find(long), find(long)]);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(started.map((w) => w.terminated)).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(started.map((w) => w.terminated)).toEqual([true, true]);
    expect(await find(long)).toEqual(await here(long));
    expect(started).toHaveLength(3);
  });

  it('does the work here once a worker fails or cannot start', async () => {
    const broken = workers({ breaks: true });
    const first = workerNoteFinder({ spawn: broken.spawn, workers: 2, keys: alice });
    expect(await Promise.all([first.find(long), first.find(longer)])).toEqual([
      await here(long),
      await here(longer),
    ]);
    expect(broken.started.map((w) => w.terminated)).toEqual([true, true]);
    expect(await first.find(long)).toEqual(await here(long));
    expect(broken.started).toHaveLength(2);

    const spawn = vi.fn((): FinderWorker => {
      throw new Error('no workers here');
    });
    const second = workerNoteFinder({ spawn, workers: 2, keys: alice });
    expect(await second.find(long)).toEqual(await here(long));
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('works in JavaScript when the kernel does not load', async () => {
    const loadKernel = vi.fn(() => Promise.reject(new Error('no kernel here')));
    const { find } = workerNoteFinder({
      spawn: workers({ loadKernel }).spawn,
      workers: 1,
      keys: alice,
      loadKernel,
    });
    expect(await find(long)).toEqual(await here(long));
    expect(await find(short)).toEqual(await here(short));
    expect(loadKernel).toHaveBeenCalledTimes(2);
  });

  describe('searches groups of the short list', () => {
    let groups: Uint8Array[];
    beforeAll(() => {
      const source = new LongChain();
      source.strangersTo(300);
      source.fund(alice, [[5n, usdcAsset]]);
      source.strangersTo(2 * GROUP_LEAVES + 3);
      groups = new GroupBuilder().add(source.log);
    });

    it('as this thread would, each lot in a worker that is free', async () => {
      const { spawn, started } = workers({ loadKernel: compiledKernel });
      const { search, find } = workerNoteFinder({ spawn, workers: 2, keys: alice });
      const expected = await listSearch(alice, await compiledKernel())(groups, 7);
      expect(expected[0]!.ways.filter((way) => way !== 0)).toHaveLength(1);
      const lots = await Promise.all([search(groups, 7), search(groups, 7), find(long)]);
      expect(lots.slice(0, 2)).toEqual([expected, expected]);
      expect(started.map((w) => w.messages)).toEqual([2, 1]);
      expect(await search(groups, 400)).toEqual(
        await listSearch(alice, await compiledKernel())(groups, 400),
      );
    });

    it('and says when one of them is no group, without giving up on its workers', async () => {
      const { spawn, started } = workers({ loadKernel: compiledKernel });
      const { search, find } = workerNoteFinder({ spawn, workers: 1, keys: alice });
      const cut = groups[1]!.slice(0, -1);
      await expect(search([groups[0]!, cut], 0)).rejects.toThrow(RangeError);
      expect(await find(long)).toEqual(await here(long));
      expect(started).toEqual([{ messages: 2, terminated: false }]);
    });

    it('here once a worker fails', async () => {
      const broken = workers({ breaks: true, loadKernel: compiledKernel });
      const options = { spawn: broken.spawn, workers: 2, keys: alice, loadKernel: compiledKernel };
      const { search } = workerNoteFinder(options);
      const expected = await listSearch(alice, await compiledKernel())(groups, 0);
      expect(await search(groups, 0)).toEqual(expected);
    });
  });

  it('does the work for a save in a worker, or here without one', async () => {
    const job = new Uint8Array(32).fill(9);
    const { spawn, started } = workers();
    const fine = workerNoteFinder({ spawn, workers: 2, keys: alice });
    expect(checkSaveWork(job, 12, await fine.work(job, 12))).toBe(true);
    expect(started.map((w) => w.messages)).toEqual([1]);
    const broken = workerNoteFinder({
      ...{ spawn: workers({ breaks: true }).spawn, workers: 2, keys: alice },
    });
    expect(checkSaveWork(job, 12, await broken.work(job, 12))).toBe(true);
  });

  it('stops its workers when closed', async () => {
    const { spawn, started } = workers();
    const { find, close } = workerNoteFinder({ spawn, workers: 2, keys: alice });
    await find(long);
    close();
    expect(started.map((w) => w.terminated)).toEqual([true]);
  });
});
