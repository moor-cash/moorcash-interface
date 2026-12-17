import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../src/App';

beforeEach(() => {
  window.history.replaceState(null, '', '/swap');
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
  Object.defineProperty(document, 'fonts', {
    value: { ready: Promise.resolve() },
    configurable: true,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function openPicker() {
  render(<App />);
  await act(() => Promise.resolve());
  fireEvent.click(screen.getAllByRole('button', { name: /^Sell token:/ })[0]!);
  return screen.findByRole('dialog', { name: 'Select a token' });
}

describe('token picker', () => {
  it('offers quick picks on the current network and hides them while searching', async () => {
    const dialog = await openPicker();
    const quick = within(dialog).getByRole('group', { name: 'Quick picks' });
    const chips = within(quick).getAllByRole('button');
    expect(chips.length).toBeGreaterThan(1);
    expect(chips.length).toBeLessThanOrEqual(5);
    expect(chips[0]).toHaveAccessibleName(/^[A-Z]+ on [A-Z]/);

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search tokens' }), {
      target: { value: 'usd' },
    });
    expect(within(dialog).queryByRole('group', { name: 'Quick picks' })).toBeNull();
  });

  it('marks the token already chosen on this side', async () => {
    const dialog = await openPicker();
    const quick = within(dialog).getByRole('group', { name: 'Quick picks' });
    const current = within(quick)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
  });
});
