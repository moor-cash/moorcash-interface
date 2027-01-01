/* The UI fixture replaces many unrelated session and presentation contracts with small in-memory doubles. */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/require-await */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { deriveShieldedKeys, evmChain, newPaymentAddress, encodeAddress } from '@moor/shielded';
import { paymentSteps } from '../src/private/paymentSteps';
import { FollowUpsUnpaidError } from '../src/private/localPool';
import { PrivateSwap } from '../src/swap/PrivateSwap';
import { keepSwap } from '../src/swap/keptSwap';

const state = vi.hoisted(() => ({ pool: null as any, notify: vi.fn(), recipients: [] as any[] }));
let saved: { sent: any[] } | null = null;
// Render the unmodified form and useInlineRun. The following replace presentation,
// session wiring and prices, not the form's recovery state or either follow-up runner.
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    chain: 'robinhood',
    localPool: state.pool,
    privateBalance: { ETH: 10, USDG: 2000 },
    settings: { slippage: 0.005 },
    payerShort: 'fixture',
    syncLocal: async () => {},
    keepPaidName: () => {},
    notify: state.notify,
  }),
}));
vi.mock('../src/lib/localAction', () => ({
  useLocalAction: () => ({
    pool: state.pool,
    run: (act: any) => act(state.pool),
    relayFor: () => ({ order: [{ address: 'fixture-relayer' }] }),
    feeAsk: null,
  }),
  localToken: (x: string) => x,
  moorAddressCheck: () => () => true,
  moorPrefix: () => 'moor1',
  relayerFeeFacts: () => ({}),
  useProvingFiles: () => {},
}));
vi.mock('../src/lib/pool', () => ({ usePoolLive: () => true }));
vi.mock('../src/lib/useChainReset', () => ({ useChainReset: () => {} }));
vi.mock('../src/lib/usernames', () => ({ usernamesOn: () => false }));
vi.mock('../src/swap/useLocalQuote', () => ({
  QUOTE_REFRESH_MS: 60_000,
  useLocalQuote: () => ({
    quote: { amountOut: 1000_000000n, out: 1000, paysRelayer: true, route: 'fixture' },
    previous: null,
    failed: null,
    loading: false,
    waiting: null,
    refresh: () => {},
  }),
}));
vi.mock('../src/components/PayingWallet', () => ({
  usePayingWallet: () => ({ missing: false, dialog: null }),
}));
vi.mock('../src/components/Well', () => ({
  Well: ({ label, amount, onAmount }: any) => (
    <input
      aria-label={label}
      value={amount}
      onChange={(e) => onAmount?.(e.target.value)}
      readOnly={!onAmount}
    />
  ),
}));
vi.mock('../src/components/Presence', () => ({
  Reveal: ({ show, children }: any) => (show ? children : null),
}));
vi.mock('../src/components/InfoTip', () => ({ Term: ({ children }: any) => children }));
vi.mock('../src/components/figures/TokenAmount', () => ({ TokenAmount: () => null }));
vi.mock('../src/swap/OlderPayments', () => ({ OlderPayments: () => null }));
vi.mock('../src/swap/rows', () => ({
  useDepositFirst: () => () => null,
  useDepositForFees: () => () => null,
  useShort: () => ({ behind: false, short: (x: any) => x }),
  relayerRow: () => null,
  visibleRow: () => null,
}));
vi.mock('../src/swap/privacy', () => ({
  useRelay: () => ({ relay: 'network', fee: 0, native: 'ETH' }),
  drawRelay: (x: any) => x,
  useFeePricing: () => false,
  swapFeeParts: () => ({ inNative: 0, swap: { amount: 0, token: 'ETH' } }),
  feeSummary: () => '',
  feeNote: () => '',
  relayerPart: () => ({}),
  swapFeePaid: () => ({}),
  senderNote: () => '',
  missingFeeNote: () => '',
}));
vi.mock('../src/swap/parts', () => ({
  ActionButton: ({ label, disabled, onClick, run }: any) => (
    <>
      <button disabled={disabled || run.phase === 'running'} onClick={onClick}>
        {label}
      </button>
      <p role="status" aria-label="error">
        {run.error}
      </p>
    </>
  ),
  Details: () => null,
  FeeCell: () => null,
  FlipButton: () => null,
  RateFlip: () => null,
  TradeSummary: ({ children }: any) => children,
  WalletWarning: () => null,
}));
vi.mock('../src/swap/PrivatePanel', () => ({
  Fanout: ({ on, onToggle, recipients, setRecipients }: any) => (
    <>
      <button
        onClick={() => {
          onToggle(true);
          setRecipients(state.recipients);
        }}
      >
        Add eight fixture recipients
      </button>
      <output aria-label="recipient count">{on ? recipients.length : 0}</output>
    </>
  ),
}));

// Eight synthetic recipients; 3 are paid in the swap, 3 in its first follow-up,
// then the second follow-up is refused before it is handed over. No proof or
// wallet runs. The scanner is an in-memory, deterministic settled-chain fixture.
function engine() {
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(9), evmChain(4663));
  const recipients = Array.from({ length: 8 }, (_, i) => ({
    to: newPaymentAddress(keys, new Uint8Array(11).fill(i + 1)),
    amount: 10_000000n,
  }));
  state.recipients = recipients.map((p) => ({ address: encodeAddress(p.to), amount: '10' }));
  const owed = recipients.slice(3);
  const sent: any[] = saved?.sent ?? [];
  const record = { position: 20, commitment: 42n };
  let fail = !saved,
    attempts = 0,
    swaps = saved ? 1 : 0;
  let restoreFailure: 'before' | 'resumed' | null = null;
  let restoreSyncs = 0;
  let rpcDown = false;
  const scanner = {
    sync: async () => {
      if (restoreFailure && ++restoreSyncs >= (restoreFailure === 'before' ? 1 : 3) && rpcDown)
        throw new Error('Fixture: scanner RPC unavailable');
    },
    notes: () => [],
    swaps: () => [record],
    sent: () => sent,
  };
  const builder = {
    holds: new Map(),
    sendMany: async ({ payments }: any) => ({
      spends: [{ nullifier: 99n }],
      commitments: [100n],
      fixturePayments: payments,
    }),
  };
  const steps = paymentSteps({
    chain: { id: 'robinhood', name: 'Robinhood Chain' },
    scanSeconds: 0,
    pollMs: 1,
    scanner,
    builder,
    planned: (f: any) => f(),
    fromAmount: async (_: any, terms: any) => terms,
    payingNow: () => ({}),
    isClosed: () => false,
    runOne: async (_progress: any, build: any) => {
      attempts++;
      if (fail && attempts === 2) throw new Error('Fixture: relayers unavailable before handoff');
      const tx = await build();
      for (const p of tx.fixturePayments)
        sent.push({
          recipient: encodeAddress(p.to),
          value: p.amount,
          followUp: true,
          swap: record.position,
        });
      return { tx, txHash: '0x' + 'ab'.repeat(32), proofSeconds: 0, proofs: 1, relayer: 'fixture' };
    },
    onFollowUpsDone: async () => {
      saved = null;
    },
  } as any);
  const done = { txHash: '0x' + 'cd'.repeat(32), proofSeconds: 0, proofs: 1, relayer: 'fixture' };
  const tx = {
    kind: 'swap',
    spends: [{ nullifier: 98n }],
    commitments: [42n],
    swap: { tokenOut: '0x00000000000000000000000000000000000000bb', followUps: owed },
  };
  const pool = {
    canSwap: true,
    chain: 'robinhood',
    spendable: () => 10,
    planSwap: () => ({
      inRoute: true,
      notes: 1,
      merges: 0,
      mixesLabels: false,
      inProof: 3,
      followUps: 5,
      followUpSends: 2,
      change: 0,
      ownFee: null,
    }),
    swaps: () => (swaps ? [{ id: 'swap-20', entered: 1, amountOut: 1000 }] : []),
    sent: () => sent.map((p) => ({ to: p.recipient })),
    swap: async (_params: any, progress: any, relay: any) => {
      swaps++;
      try {
        return await steps.followUp(tx as any, 'USDG', done, progress, { relay } as any);
      } catch (error) {
        saved = { sent };
        throw error;
      }
    },
    unfinishedSwap: async (relay: any) => {
      if (!saved) return null;
      await scanner.sync();
      try {
        await steps.followUp(
          tx as any,
          'USDG',
          done,
          () => {},
          { relay: null } as any,
          undefined,
          true,
          undefined,
          () => ({ relay: relay() }) as any,
        );
      } catch (error: any) {
        if (!(error instanceof FollowUpsUnpaidError)) throw error;
        return { unpaid: error.unpaid, pending: error.pending, retry: error.retry };
      }
      throw new Error('Expected unfinished fixture');
    },
  };
  return {
    pool,
    recover: () => {
      fail = false;
    },
    failRestore: (at: 'before' | 'resumed') => {
      restoreFailure = at;
      restoreSyncs = 0;
      rpcDown = true;
    },
    recoverScan: () => {
      rpcDown = false;
    },
    hasSavedJob: () => saved !== null,
    restoreCalls: () => restoreSyncs,
    facts: () => ({
      swaps,
      attempts,
      followupRecipientsPaid: sent.length,
      stillOwed: 5 - sent.length,
    }),
  };
}

beforeEach(() => {
  saved = null;
  vi.stubGlobal('fetch', () => {
    throw new Error('Offline fixture: no network');
  });
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: true, amount: '1' } as any);
});

async function partial() {
  const e = engine();
  state.pool = e.pool;
  const view = render(<PrivateSwap />);
  fireEvent.click(screen.getByRole('button', { name: 'Add eight fixture recipients' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Swap privately' }));
  await screen.findByRole('button', { name: 'Pay the 2 remaining' });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Pay the 2 remaining' })).toBeEnabled(),
  );
  expect(e.facts()).toEqual({ swaps: 1, attempts: 2, followupRecipientsPaid: 3, stillOwed: 2 });
  return { e, view };
}

it('healthy control: an uninterrupted swap completes all follow-ups', async () => {
  const e = engine();
  e.recover();
  state.pool = e.pool;
  render(<PrivateSwap />);
  fireEvent.click(screen.getByRole('button', { name: 'Add eight fixture recipients' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Swap privately' }));
  await waitFor(() =>
    expect(e.facts()).toEqual({ swaps: 1, attempts: 2, followupRecipientsPaid: 5, stillOwed: 0 }),
  );
});

it('healthy control: staying on the form resumes only the two unpaid recipients', async () => {
  const { e } = await partial();
  e.recover();
  fireEvent.click(screen.getByRole('button', { name: 'Pay the 2 remaining' }));
  await waitFor(() =>
    expect(e.facts()).toEqual({ swaps: 1, attempts: 3, followupRecipientsPaid: 5, stillOwed: 0 }),
  );
});

it('switching tabs and returning restores the recovery action', async () => {
  const { e, view } = await partial();
  e.recover();
  view.unmount();
  render(<PrivateSwap />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pay the 2 remaining' }));
  await waitFor(() =>
    expect(e.facts()).toEqual({ swaps: 1, attempts: 3, followupRecipientsPaid: 5, stillOwed: 0 }),
  );
  expect(screen.getByLabelText('recipient count')).toHaveTextContent('0');
});

// A new application instance has no component state from the previous visit.
it('fresh instance restores the unfinished recipient plan after a reload', async () => {
  const { view } = await partial();
  view.unmount();
  const fresh = engine();
  state.pool = fresh.pool;
  render(<PrivateSwap />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pay the 2 remaining' }));
  await waitFor(() =>
    expect(fresh.facts()).toEqual({
      swaps: 1,
      attempts: 1,
      followupRecipientsPaid: 5,
      stillOwed: 0,
    }),
  );
});

it.each(['before', 'resumed'] as const)(
  'keeps the saved job and retries a %s-followUp scanner failure without sending',
  async (at) => {
    const { view } = await partial();
    view.unmount();
    const fresh = engine();
    fresh.failRestore(at);
    state.pool = fresh.pool;
    render(<PrivateSwap />);
    await waitFor(() => expect(fresh.restoreCalls()).toBe(at === 'before' ? 1 : 3));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Check unfinished payments' })).toBeEnabled(),
      { timeout: 1_000 },
    );
    const check = screen.getByRole('button', { name: 'Check unfinished payments' });
    expect(check).toBeEnabled();
    expect(fresh.hasSavedJob()).toBe(true);
    expect(fresh.restoreCalls()).toBe(at === 'before' ? 1 : 3);
    expect(fresh.facts()).toEqual({
      swaps: 1,
      attempts: 0,
      followupRecipientsPaid: 3,
      stillOwed: 2,
    });

    fresh.recoverScan();
    fireEvent.click(check);
    expect(await screen.findByRole('button', { name: 'Pay the 2 remaining' })).toBeEnabled();
    expect(fresh.hasSavedJob()).toBe(true);
    expect(fresh.facts()).toEqual({
      swaps: 1,
      attempts: 0,
      followupRecipientsPaid: 3,
      stillOwed: 2,
    });
  },
);
