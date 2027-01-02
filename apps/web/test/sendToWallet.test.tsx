import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));

import { SessionProvider } from '../src/lib/session';
import { PrivateSend } from '../src/swap/PrivatePanel';

const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('refuses a wallet from its first two characters, whatever the amount', () => {
  render(
    <SessionProvider>
      <PrivateSend />
    </SessionProvider>,
  );
  const to = screen.getByRole('textbox', { name: 'To' });
  for (const amount of ['', '5']) {
    type('Send amount', amount);
    for (const address of ['0x', '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266']) {
      type('To', address);
      expect(to).toHaveAttribute('aria-invalid', 'true');
      expect(to.closest('.xfer')).toHaveAttribute('data-refused', 'true');
      expect(screen.getByRole('button', { name: 'Enter a Moor address' })).toBeDisabled();
    }
  }
  type('To', 'moor');
  expect(to.closest('.xfer')).not.toHaveAttribute('data-refused');
});

it('says what to paste when a username is typed', () => {
  render(
    <SessionProvider>
      <PrivateSend />
    </SessionProvider>,
  );
  type('Send amount', '5');
  type('To', '@someone');
  const to = screen.getByRole('textbox', { name: 'To' });
  expect(to).toHaveAccessibleDescription('Paste their Moor address. Send doesn’t take usernames.');
});
