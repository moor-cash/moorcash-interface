import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TokenCheck } from '../src/components/TokenCheck';
import { describeToken, isChecked, plainSymbol, rememberChecked } from '../src/lib/tokens';

const ADDRESS = '0x39dBED3a2bd333467115dE45665cC57F813C4571';
const token = (symbol: string, name = symbol) =>
  describeToken({ address: ADDRESS, symbol, name, decimals: 18 });

describe('checking an unlisted token', () => {
  beforeEach(() => localStorage.clear());

  it('shows the whole address and passes on the wish not to be asked again', () => {
    const onContinue = vi.fn();
    const asked = { token: token('LIMENIA'), chain: 'robinhood' as const };
    render(<TokenCheck asked={asked} onBack={vi.fn()} onContinue={onContinue} />);
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledWith(asked, true);
  });

  it('warns of a copy every time', () => {
    const asked = { token: token('USDC', 'USD Coin'), chain: 'robinhood' as const };
    render(<TokenCheck asked={asked} onBack={vi.fn()} onContinue={vi.fn()} />);
    expect(screen.getByText('This may be an impersonator')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('remembers a token on its own network only', () => {
    rememberChecked('robinhood', ADDRESS);
    expect(isChecked('robinhood', ADDRESS.toLowerCase())).toBe(true);
    expect(isChecked('base', ADDRESS)).toBe(false);
  });

  it('drops the piece of address from a label', () => {
    expect(plainSymbol('LIMENIA·0e82')).toBe('LIMENIA');
    expect(plainSymbol('USDG')).toBe('USDG');
  });
});
