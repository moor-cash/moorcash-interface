import { render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({ underWay: [] as unknown[] }));
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    crossings: {
      underWay: at.underWay,
      swaps: { named: () => ({ token: 'USDC', decimals: 6 }) },
    },
  }),
  useMask: () => (text: string) => text,
}));

import { UnderWay } from '../src/swap/UnderWay';

const show = (state: string) => {
  at.underWay = [
    { id: '0x1', from: 'robinhood', to: 'base', token: '0x2', amount: 97_250_000n, state },
  ];
  render(
    <LazyMotion features={domAnimation}>
      <UnderWay />
    </LazyMotion>,
  );
};

describe('swaps between networks that have not ended', () => {
  it.each([
    ['waiting', '97.25 USDC is on its way to Base'],
    ['crossing', '97.25 USDC is on its way to Base'],
    ['arrived', 'Your swap has reached Base'],
    ['returned', 'The swap to Base didn’t go through'],
  ])('says where the money is when it is %s', (state, title) => {
    show(state);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('tells a screen reader as well when that changes', () => {
    show('crossing');
    expect(screen.getByRole('status')).toHaveTextContent('97.25 USDC is on its way to Base');
  });

  it('asks nothing of anyone', () => {
    show('returned');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/back into your private balance/)).toBeInTheDocument();
  });
});
