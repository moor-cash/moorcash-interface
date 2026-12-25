import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { domainValue, noteCommitment, outputRho } from '@moor/circuits';

import {
  deriveShieldedKeys,
  encryptNote,
  evmChain,
  newPaymentAddress,
  noteFinder,
  workerNoteFinder,
} from '../src/index';
import type { FinderRequest, FinderResponse, FinderWorker } from '../src/index';
import { serveNoteFinder } from '../src/note-finder-worker';

const chain = evmChain(31337n);
const domain = domainValue(1, 31337n, new Uint8Array(32).fill(5));
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);

function output(to: typeof alice) {
  const recipient = newPaymentAddress(to);
  const rho = outputRho([1n, 2n, 3n], 0);
  const rseed = crypto.getRandomValues(new Uint8Array(32));
  const note = { value: 5n, assetId: 7n, owner: recipient.ownerD, rho, rseed, label: 1n };
  expect(noteCommitment(domain, note)).toBeGreaterThan(0n);
  return encryptNote({ note, recipient, domain, ovk: bob.ovk });
}

const [toAlice, toBob] = [output(alice), output(bob)];
const isAlices = (i: number) => i % 7 === 0;
const outputs = (n: number) =>
  Array.from({ length: n }, (_, i) => (isAlices(i) ? toAlice : toBob).slice());
const alices = (n: number) => Array.from({ length: n }, (_, i) => isAlices(i));

/** Workers wired to the page in one thread, with the structured-clone hop each way. */
function workers({ breaks = false } = {}) {
  const started: { messages: number; terminated: boolean }[] = [];
  const spawn = (): FinderWorker => {
    const state = { messages: 0, terminated: false };
    started.push(state);
    const toWorker: ((e: { data: FinderRequest }) => void)[] = [];
    const toPage: ((e: { data: FinderResponse }) => void)[] = [];
    const onError: (() => void)[] = [];
    serveNoteFinder({
      addEventListener: (_type, listener) => toWorker.push(listener),
      postMessage: (message) => toPage.forEach((l) => l({ data: structuredClone(message) })),
    });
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

describe('noteFinder', () => {
  it('finds the outputs encrypted to the key, and nothing in one that is damaged', async () => {
    const damaged = toAlice.slice();
    damaged[100]! ^= 1;
    const find = noteFinder(alice.ivk);
    expect(await find([toAlice, toBob, damaged, new Uint8Array(3)])).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(await noteFinder(bob.ivk)([toAlice, toBob])).toEqual([false, true]);
  });
});

describe('workerNoteFinder', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('shares a long list among the workers and answers in its order', async () => {
    const { spawn, started } = workers();
    const { find } = workerNoteFinder({ spawn, workers: 3, ivk: alice.ivk });
    const [first, second] = await Promise.all([find(outputs(150)), find(outputs(70))]);
    expect(first).toEqual(alices(150));
    expect(second).toEqual(alices(70));
    expect(started.map((w) => w.messages)).toEqual([2, 3, 3]);
  });

  it('starts no worker for a few outputs, and stops the ones with nothing left to do', async () => {
    const { spawn, started } = workers();
    const { find } = workerNoteFinder({ spawn, workers: 2, ivk: alice.ivk });
    expect(await find(outputs(20))).toEqual(alices(20));
    expect(started).toHaveLength(0);
    await find(outputs(80));
    await vi.advanceTimersByTimeAsync(9_000);
    expect(started.map((w) => w.terminated)).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(started.map((w) => w.terminated)).toEqual([true, true]);
    expect(await find(outputs(80))).toEqual(alices(80));
    expect(started).toHaveLength(4);
  });

  it('does the work here once a worker fails or cannot start', async () => {
    const broken = workers({ breaks: true });
    const first = workerNoteFinder({ spawn: broken.spawn, workers: 2, ivk: alice.ivk });
    expect(await first.find(outputs(80))).toEqual(alices(80));
    expect(broken.started.map((w) => w.terminated)).toEqual([true, true]);
    expect(await first.find(outputs(80))).toEqual(alices(80));
    expect(broken.started).toHaveLength(2);

    const spawn = vi.fn((): FinderWorker => {
      throw new Error('no workers here');
    });
    const second = workerNoteFinder({ spawn, workers: 2, ivk: alice.ivk });
    expect(await second.find(outputs(80))).toEqual(alices(80));
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('stops its workers when closed', async () => {
    const { spawn, started } = workers();
    const { find, close } = workerNoteFinder({ spawn, workers: 2, ivk: alice.ivk });
    await find(outputs(80));
    close();
    expect(started.map((w) => w.terminated)).toEqual([true, true]);
  });
});
