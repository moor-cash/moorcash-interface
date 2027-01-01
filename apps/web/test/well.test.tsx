import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Well } from '../src/components/Well';

vi.mock('../src/lib/session', () => ({
  useSession: () => ({ connected: true, chain: 'robinhood' }),
  useMask: () => (text: string) => text,
}));
vi.mock('../src/components/TokenSelect', () => ({ TokenSelect: () => null }));

const onAmount = vi.fn();
const show = (balance: number, spendable: number) =>
  render(
    <Well
      label="Deposit"
      token="ETH"
      onToken={vi.fn()}
      amount=""
      onAmount={onAmount}
      usdValue={0}
      balance={balance}
      spendable={spendable}
    />,
  );
const press = (name: string) =>
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Amount shortcuts' })).getByRole('button', { name }),
  );

describe('the side that is bought', () => {
  it('shows what is held of the coin, with nothing to press', () => {
    render(
      <Well
        label="Buy"
        token="ETH"
        onToken={vi.fn()}
        amount=""
        usdValue={0}
        held="private"
        balance={2.5}
      />,
    );
    expect(screen.getByText('2.5 ETH')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Amount shortcuts' })).toBeNull();
  });
});

describe('the amount shortcuts', () => {
  beforeEach(() => onAmount.mockReset());

  it('leave the money for fees out', () => {
    show(1, 0.8);
    press('50%');
    press('Max');
    expect(onAmount.mock.calls).toEqual([['0.4'], ['0.8']]);
  });

  it('stay when the balance is below what fees need, and go by all of it', () => {
    show(0.0000625, 0);
    press('Max');
    expect(onAmount).toHaveBeenCalledWith('0.0000625');
  });

  it('are gone with nothing to share out', () => {
    show(0, 0);
    expect(screen.queryByRole('group', { name: 'Amount shortcuts' })).toBeNull();
  });
});
