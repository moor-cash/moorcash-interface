import { render } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import type { FC } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const now = vi.hoisted(() => {
  const older: string[] = [];
  const seen: Record<string, Record<string, number>> = {};
  return { older, seen, hidden: false, deposits: false };
});
vi.mock('../src/lib/session', async (original) => {
  const real = await original<typeof Session>();
  return {
    ...real,
    useSession: () => {
      const session = real.useSession();
      return {
        ...session,
        chain: 'robinhood',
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

const { setPrices } = await import('../src/lib/market');
const { SessionProvider } = await import('../src/lib/session');
const { FormWaiting, PrivateGate, PrivateSend } = await import('../src/swap/PrivatePanel');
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
