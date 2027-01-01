import { deriveShieldedKeys, encodeAddress, evmChain, newPaymentAddress } from '@moor/shielded';
import { expect, it } from 'vitest';
import { FollowUpsUnpaidError, checkedUnfinishedFollowUp } from '../src/private/localPool';
import { paymentSteps } from '../src/private/paymentSteps';

function fixture(owedCount: number) {
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(9), evmChain(4663));
  const same = newPaymentAddress(keys, new Uint8Array(11).fill(1));
  const owed = Array.from({ length: owedCount }, (_, index) => ({
    to: index < 2 ? same : newPaymentAddress(keys, new Uint8Array(11).fill(index + 1)),
    amount: 10n,
  }));
  const sent: { recipient: string; value: bigint; followUp: boolean; swap: number }[] = [];
  let unspent = false;
  let chainSettled = false;
  let handoffs = 0;
  let cleared = 0;
  let scanCalls = 0;
  let scanFailure: { from: number; error: Error } | null = null;
  const scanner = {
    sync: () => {
      scanCalls++;
      if (scanFailure && scanCalls >= scanFailure.from) return Promise.reject(scanFailure.error);
      return Promise.resolve();
    },
    notes: () => (unspent ? [{ nullifier: 99n }] : []),
    swaps: () => [{ position: 20, commitment: 42n }],
    sent: () => sent,
  };
  const builder = {
    holds: new Map([[99n, 4102444800n]]),
    sendMany: ({ payments }: { payments: typeof owed }) =>
      Promise.resolve({
        spends: [{ nullifier: 100n }],
        commitments: [101n],
        fixturePayments: payments,
      }),
  };
  const steps = paymentSteps({
    chain: { id: 'robinhood', name: 'Robinhood Chain' },
    scanSeconds: 0,
    pollMs: 1,
    scanner: scanner as never,
    builder: builder as never,
    planned: (plan) => plan(),
    fromAmount: (_token, terms) => Promise.resolve(terms),
    payingNow: () => ({}),
    isClosed: () => false,
    canRetryUncertain: () => Promise.resolve(chainSettled),
    onFollowUpsDone: () => {
      cleared++;
      return Promise.resolve();
    },
    runOne: async (_progress, build) => {
      const tx = (await build()) as unknown as { fixturePayments: typeof owed };
      handoffs++;
      for (const payment of tx.fixturePayments)
        sent.push({
          recipient: encodeAddress(payment.to),
          value: payment.amount,
          followUp: true,
          swap: 20,
        });
      return { tx, txHash: '0x', proofSeconds: 0, proofs: 1, relayer: null } as never;
    },
  });
  const swap = {
    kind: 'swap',
    spends: [],
    commitments: [42n],
    swap: { tokenOut: '0x00000000000000000000000000000000000000aa', followUps: owed },
  };
  const done = { txHash: '0x', proofSeconds: 0, proofs: 1, relayer: null };
  const resume = async (flight?: { spends: { nullifier: bigint }[] }) => {
    try {
      await steps.followUp(
        swap as never,
        'USDG',
        done,
        () => {},
        { relay: { order: [] } } as never,
        undefined,
        true,
        flight as never,
      );
    } catch (error) {
      if (error instanceof FollowUpsUnpaidError) return error;
      throw error;
    }
    throw new Error('Expected an unfinished follow-up');
  };
  return {
    owed,
    sent,
    resume,
    checkSaved: async () => {
      await scanner.sync();
      return checkedUnfinishedFollowUp(() =>
        steps.followUp(
          swap as never,
          'USDG',
          done,
          () => {},
          { relay: { order: [] } } as never,
          undefined,
          true,
        ),
      );
    },
    failScanFrom: (from: number, error: Error) => {
      scanCalls = 0;
      scanFailure = { from, error };
    },
    recoverScan: () => {
      scanFailure = null;
    },
    completeOnReopen: () =>
      steps.followUp(
        swap as never,
        'USDG',
        done,
        () => {},
        { relay: { order: [] } } as never,
        undefined,
        true,
      ),
    markUnspent: () => {
      unspent = true;
    },
    markSeen: (count: number) => {
      unspent = false;
      for (const payment of owed.slice(0, count))
        sent.push({
          recipient: encodeAddress(payment.to),
          value: payment.amount,
          followUp: true,
          swap: 20,
        });
    },
    settleChain: () => {
      chainSettled = true;
    },
    facts: () => ({ handoffs, cleared, sent: sent.length }),
  };
}

it.each([
  ['before follow-up', 1],
  ['during the resumed scan', 3],
] as const)(
  'propagates an RPC failure %s and retains an unfinished result on recheck',
  async (_stage, call) => {
    const f = fixture(2);
    const rpcError = new Error('Fixture RPC unavailable');
    f.failScanFrom(call, rpcError);
    await expect(f.checkSaved()).rejects.toBe(rpcError);
    expect(f.facts()).toEqual({ handoffs: 0, cleared: 0, sent: 0 });
    f.recoverScan();
    const unfinished = await f.checkSaved();
    expect(unfinished).toBeInstanceOf(FollowUpsUnpaidError);
    expect(unfinished?.unpaid).toBe(2);
    expect(f.facts()).toEqual({ handoffs: 0, cleared: 0, sent: 0 });
  },
);

it('clears a job that finished while the app was closed without sending again', async () => {
  const f = fixture(2);
  f.markSeen(2);
  await f.completeOnReopen();
  expect(f.facts()).toEqual({ handoffs: 0, cleared: 1, sent: 2 });
});

it('reconciles repeated identical recipient entries by occurrence', async () => {
  const f = fixture(2);
  f.markSeen(1);
  const error = await f.resume();
  expect(error).toBeInstanceOf(FollowUpsUnpaidError);
  expect(error.unpaid).toBe(1);
  await error.retry(() => {});
  expect(f.facts()).toEqual({ handoffs: 1, cleared: 1, sent: 2 });
});

it('blocks an uncertain send until its outcome is checked, then pays only the remaining recipient', async () => {
  const f = fixture(4);
  f.markUnspent();
  const error = await f.resume({ spends: [{ nullifier: 99n }] });
  expect(error.unpaid).toBe(4);
  await expect(error.retry(() => {})).rejects.toMatchObject({ pending: true, unpaid: 4 });
  expect(f.facts().handoffs).toBe(0);
  f.markSeen(3);
  f.settleChain();
  await error.retry(() => {});
  expect(f.facts()).toEqual({ handoffs: 1, cleared: 1, sent: 4 });
});
