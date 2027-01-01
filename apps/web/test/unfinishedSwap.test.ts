import '../../../packages/shielded/node_modules/fake-indexeddb/auto';
import { IDBFactory } from '../../../packages/shielded/node_modules/fake-indexeddb';
import { deriveShieldedKeys, evmChain } from '@moor/shielded';
import { beforeEach, expect, it, vi } from 'vitest';
import { FollowUpsUnpaidError } from '../src/private/localPool';
import { paymentSteps } from '../src/private/paymentSteps';
import {
  UnfinishedSwapStore,
  followUpSeen,
  type UnfinishedSwap,
} from '../src/private/unfinishedSwap';

const pool = '0x00000000000000000000000000000000000000aa';
const root = (byte: number, chain = 46630) =>
  deriveShieldedKeys(new Uint8Array(64).fill(byte), evmChain(chain));
const job: UnfinishedSwap = {
  candidates: [{ commitment: '42', nullifiers: ['98'], deadline: '4102444800' }],
  token: 'USDG',
  owed: [{ to: 'moor1synthetic-private-recipient', amount: '10000000' }],
  inFlight: { nullifiers: ['99'], deadline: '4102444800', commitments: ['101'] },
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
});

it('identifies the completed prepared send by its outputs, even with identical earlier recipients', () => {
  const flight = { nullifiers: ['99'], deadline: '4102444800', commitments: ['101', '102'] };
  const earlier = { commitment: 100n, followUp: true, swap: 20 };
  expect(followUpSeen(flight, [earlier], 20)).toBe(false);
  expect(followUpSeen(flight, [earlier, { ...earlier, commitment: 101n }], 20)).toBe(false);
  expect(
    followUpSeen(
      flight,
      [earlier, { ...earlier, commitment: 101n }, { ...earlier, commitment: 102n }],
      20,
    ),
  ).toBe(true);
  expect(
    followUpSeen(
      flight,
      [
        { ...earlier, commitment: 101n, swap: 21 },
        { ...earlier, commitment: 102n, swap: 21 },
      ],
      20,
    ),
  ).toBe(false);
});

it('seals the plan and reopens it for the same account, chain and pool only', async () => {
  const options = { keys: root(7), pool: pool as `0x${string}` };
  const first = await UnfinishedSwapStore.open(options);
  await first.save(job);
  const request = (first as unknown as { db: IDBDatabase }).db
    .transaction('jobs')
    .objectStore('jobs')
    .get('unfinished-swap');
  const record = await new Promise<{ data: ArrayBuffer }>((resolve) => {
    request.onsuccess = () => resolve(request.result as { data: ArrayBuffer });
  });
  expect(new TextDecoder().decode(record.data)).not.toContain(job.owed[0]!.to);
  for (let index = 0; index < localStorage.length; index++)
    expect(localStorage.getItem(localStorage.key(index)!)).not.toContain(job.owed[0]!.to);
  first.close();

  const reopened = await UnfinishedSwapStore.open(options);
  expect(await reopened.load()).toEqual(job);
  expect(await (await UnfinishedSwapStore.open({ ...options, keys: root(8) })).load()).toBeNull();
  expect(
    await (await UnfinishedSwapStore.open({ ...options, keys: root(7, 1) })).load(),
  ).toBeNull();
  expect(
    await (
      await UnfinishedSwapStore.open({
        ...options,
        pool: '0x00000000000000000000000000000000000000bb',
      })
    ).load(),
  ).toBeNull();
  await reopened.clear();
  reopened.close();
  expect(await (await UnfinishedSwapStore.open(options)).load()).toBeNull();
});

it('a failed durable write stops a prepared follow-up before handoff', async () => {
  const store = await UnfinishedSwapStore.open({ keys: root(7), pool });
  store.close();
  let handoffs = 0;
  const scanner = {
    sync: async () => {},
    notes: () => [{ nullifier: 99n }],
    swaps: () => [{ position: 3, commitment: 42n }],
    sent: () => [],
  };
  const steps = paymentSteps({
    chain: { id: 'robinhood', name: 'Robinhood Chain' },
    scanSeconds: 0,
    pollMs: 1,
    scanner: scanner as never,
    builder: {
      holds: new Map(),
      sendMany: () =>
        Promise.resolve({
          spends: [{ nullifier: 99n }],
          commitments: [101n],
          extData: { deadline: 4102444800n },
        }),
    } as never,
    planned: (plan) => plan(),
    fromAmount: (_token, terms) => Promise.resolve(terms),
    payingNow: () => ({}),
    isClosed: () => false,
    onFollowUpPrepared: async () => {
      await store.save(job);
    },
    runOne: async (_progress, build) => {
      await build();
      handoffs++;
      throw new Error('A send must never reach this point');
    },
  });
  const swap = {
    kind: 'swap',
    spends: [],
    commitments: [42n],
    swap: { tokenOut: pool, followUps: [{ to: {} as never, amount: 1n }] },
  };
  const result = await steps
    .followUp(
      swap as never,
      'USDG',
      { txHash: '0x', proofSeconds: 0, proofs: 1, relayer: null },
      () => {},
      { relay: { order: [] } } as never,
    )
    .catch((error: unknown) => error);
  expect(result).toBeInstanceOf(FollowUpsUnpaidError);
  expect((result as FollowUpsUnpaidError).cause).toBeInstanceOf(DOMException);
  expect(handoffs).toBe(0);
});
