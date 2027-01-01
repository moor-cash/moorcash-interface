import { FollowUpError, deriveShieldedKeys, evmChain, newPaymentAddress } from '@moor/shielded';
import type * as Shielded from '@moor/shielded';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FollowUpsUnpaidError } from '../src/private/localPool';
import { paymentSteps, type Way } from '../src/private/paymentSteps';

const followUps = vi.hoisted(() => ({ fail: false }));
vi.mock('@moor/shielded', async (importOriginal) => ({
  ...(await importOriginal<typeof Shielded>()),
  payFollowUps: async ({ submit }: { submit: (prepare: () => unknown) => Promise<void> }) => {
    if (followUps.fail) throw new FollowUpError('one failed', [{}, {}] as never);
    await submit(() => ({}));
  },
}));
const keys = deriveShieldedKeys(new Uint8Array(64).fill(9), evmChain(8453));
const owed = [1n, 2n].map((amount) => ({ to: newPaymentAddress(keys), amount }));

type Wallet = { name: string };
let connected: Wallet;
let used: Way<Wallet>[];

const steps = () =>
  paymentSteps<Wallet>({
    chain: { id: 'base', name: 'Base' },
    scanSeconds: 0,
    pollMs: 1,
    scanner: {
      sync: () => Promise.resolve({}),
      notes: () => [],
      swaps: () => [],
      sent: () => [],
    } as never,
    builder: { holds: new Map() } as never,
    runOne: (_progress, _build, way) => {
      used.push(way);
      const tx = {
        spends: [],
        swap: { tokenOut: '0x', followUps: owed },
        commitments: [1n],
        extData: { deadline: 0n },
      };
      return Promise.resolve({
        proofSeconds: 1,
        proofs: 1,
        txHash: '0x',
        relayer: null,
        tx,
      } as never);
    },
    planned: (plan) => plan(),
    fromAmount: (_token, terms) => Promise.resolve(terms),
    payingNow: () => connected,
    isClosed: () => false,
    unpaid: {
      all: () => Promise.resolve([]),
      save: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    },
    tokenOf: () => 'USDC',
    decimalsOf: () => 6,
  });
const names = () => used.map((w) => (w.relay ? 'relayer' : w.wallet.name));
const build = () => Promise.reject(new Error('not built here'));

beforeEach(() => {
  used = [];
  connected = { name: 'A' };
  followUps.fail = false;
});

describe('The wallet that pays for an action of several transactions', () => {
  it('stays the one of the press through every step', async () => {
    let merges = 2;
    const way = { relay: null, wallet: connected };
    await steps().pay(
      () => {
        connected = { name: 'B' };
      },
      () => ({ merges: merges--, needs: 1n }),
      build,
      build,
      way,
    );
    expect(names()).toEqual(['A', 'A', 'A']);
  });

  it('is the one there when the person tries the rest of a swap again', async () => {
    const { pay, followUp } = steps();
    const way = { relay: null, wallet: connected };
    const progress = () => {};
    const { tx, ...done } = await pay(
      progress,
      () => ({ merges: 0, needs: 1n }),
      build,
      build,
      way,
    );
    followUps.fail = true;
    const unpaid = await followUp(tx, 'USDC', done, progress, way).catch((e: unknown) => e);
    expect(unpaid).toBeInstanceOf(FollowUpsUnpaidError);

    followUps.fail = false;
    connected = { name: 'B' };
    await (unpaid as FollowUpsUnpaidError).retry(progress);
    expect(names()).toEqual(['A', 'B']);
  });
});
