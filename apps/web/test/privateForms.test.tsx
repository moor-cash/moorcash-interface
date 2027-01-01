import { act, fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import type { FC } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const now = vi.hoisted(() => {
  const older: string[] = [];
  const seen: Record<string, Record<string, number>> = {};
  const holds: Record<string, number> = {};
  return { older, seen, holds, hidden: false, deposits: false, live: false };
});
/** An open private balance with nothing in it. */
const emptyPool = {
  canSwap: true,
  spendable: () => 0,
  loadProver: () => Promise.resolve(),
  dropAhead: () => undefined,
  waitingWithdrawals: () => Promise.resolve([]),
  unpaidSwaps: () => Promise.resolve([]),
};
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => now.live,
}));
vi.mock('../src/lib/session', async (original) => {
  const real = await original<typeof Session>();
  return {
    ...real,
    useSession: () => {
      const session = real.useSession();
      return {
        ...session,
        chain: 'robinhood',
        ...(now.live && { localPool: emptyPool, privateBalance: now.holds }),
        connected: true,
        unlocked: false,
        deposits: now.deposits
          ? { chain: 'robinhood', loadProver: () => Promise.resolve(), dropAhead: () => undefined }
          : null,
        readingOlder: now.older,
        seenByChain: now.seen,
        settings: { ...session.settings, hideBalances: now.hidden },
      };
    },
    useMask: () => (text: string) => (now.hidden ? '••••' : text),
  };
});

const { untilRead } = await import('../src/lib/catchUp');
const { setPrices } = await import('../src/lib/market');
const { SessionProvider } = await import('../src/lib/session');
const { FormWaiting, PrivateGate, PrivateSend } = await import('../src/swap/PrivatePanel');
const { keepSwap } = await import('../src/swap/keptSwap');
const { PrivateDeposit } = await import('../src/swap/PrivateDeposit');
const { PrivateSwap } = await import('../src/swap/PrivateSwap');
const { PrivateWithdraw } = await import('../src/swap/PrivateWithdraw');
const { CHECKING_OLDER } = await import('../src/swap/OlderPayments');

const textOf = (Form: FC) =>
  render(
    <LazyMotion features={domAnimation}>
      <SessionProvider>
        <Form />
      </SessionProvider>
    </LazyMotion>,
  ).container.textContent;

describe('a form that spends from the private balance', () => {
  it.each([
    ['swap', PrivateSwap],
    ['send', PrivateSend],
    ['withdraw', PrivateWithdraw],
  ])('says while older payments are looked for on its network: %s', (_, Form) => {
    now.older = ['robinhood'];
    expect(textOf(Form)).toContain(CHECKING_OLDER);
    now.older = ['base'];
    expect(textOf(Form)).not.toContain(CHECKING_OLDER);
  });
});

describe('the coin a swap buys', () => {
  it('comes with what the private balance holds of it', () => {
    [now.live, now.holds] = [true, { ETH: 2, USDG: 40.5 }];
    onTestFinished(() => void ([now.live, now.holds] = [false, {}]));
    keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: true, amount: '' });
    textOf(PrivateSwap);
    expect(screen.getByText('40.5 USDG')).toBeInTheDocument();
  });

  it('has no balance before it is picked', () => {
    [now.live, now.holds] = [true, { ETH: 2, USDG: 40.5 }];
    onTestFinished(() => void ([now.live, now.holds] = [false, {}]));
    keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: false, amount: '' });
    textOf(PrivateSwap);
    expect(screen.queryByText('40.5 USDG')).toBeNull();
  });
});

// A deposit is said to be in the balance once it landed, which a slow node has yet to show.
describe('a form while the last action is still being read', () => {
  it.each([
    ['swap', PrivateSwap, 'Sell amount'],
    ['send', PrivateSend, 'Send amount'],
    ['withdraw', PrivateWithdraw, 'Withdraw amount'],
  ])('does not say the balance is too small: %s', async (_, Form, field) => {
    now.live = true;
    onTestFinished(() => void (now.live = false));
    keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: true, amount: '' });
    const read = untilRead('robinhood');
    onTestFinished(read);
    textOf(Form);
    fireEvent.change(screen.getByLabelText(field), { target: { value: '5' } });
    // The label it had before fades out in the same button.
    expect(screen.getByRole('button', { name: /Updating your balance…$/ })).toBeDisabled();
    act(read);
    expect(await screen.findByRole('button', { name: /Deposit ETH first$/ })).toBeInTheDocument();
  });
});

describe('the card while a private balance opens', () => {
  const Waiting = () => <FormWaiting onConnect={() => undefined} />;
  const Gate = () => <PrivateGate onConnect={() => undefined} />;
  it.each([
    ['one that opens by itself', Waiting],
    ['one just signed for', Gate],
  ])('says what was held last, and that it is being updated: %s', (_, Card) => {
    now.seen = { robinhood: { ETH: 0.071, USDG: 40, CASHCAT: 0 }, base: { USDC: 7 } };
    now.hidden = false;
    expect(textOf(Card)).toContain('Last private balance: 0.071 ETH, 40 USDG. Updating…');
    now.hidden = true;
    expect(textOf(Card)).toContain('Last private balance: ••••. Updating…');
  });

  it('says it on the deposit form too, which can be used meanwhile', () => {
    now.hidden = false;
    now.seen = { robinhood: { USDG: 40 } };
    now.deposits = true;
    expect(textOf(PrivateDeposit)).toContain(
      'Last private balance: 40 USDG. Updating… You can deposit now.',
    );
    now.seen = {};
    expect(textOf(PrivateDeposit)).toContain('Your private balance is still loading.');
    now.deposits = false;
  });

  it('names the largest and counts the rest', () => {
    now.hidden = false;
    now.seen = { robinhood: { ETH: 1, USDG: 2, CASHCAT: 3, PONS: 4, AAPL: 5 } };
    setPrices({ ETH: 2000, USDG: 1, AAPL: 300 });
    expect(textOf(Waiting)).toContain(
      'Last private balance: 1 ETH, 5 AAPL, 2 USDG and 2 more. Updating…',
    );
    setPrices({});
  });

  it('says nothing of a balance that held nothing, or was never read', () => {
    now.seen = { robinhood: { ETH: 0 }, base: { USDC: 7 } };
    expect(textOf(Waiting)).not.toContain('Last private balance');
    now.seen = {};
    expect(textOf(Gate)).not.toContain('Last private balance');
  });
});
