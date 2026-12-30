import { render } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import type { FC } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const older = vi.hoisted(() => ({ on: [] as string[] }));
vi.mock('../src/lib/session', async (original) => {
  const real = await original<typeof Session>();
  return {
    ...real,
    useSession: () => ({ ...real.useSession(), chain: 'robinhood', readingOlder: older.on }),
  };
});

const { SessionProvider } = await import('../src/lib/session');
const { PrivateSend } = await import('../src/swap/PrivatePanel');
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
    older.on = ['robinhood'];
    expect(textOf(Form)).toContain(CHECKING_OLDER);
    older.on = ['base'];
    expect(textOf(Form)).not.toContain(CHECKING_OLDER);
  });
});
