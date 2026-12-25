import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));

import type { Tab } from '../src/components/navItems';
import { SessionProvider } from '../src/lib/session';
import { OpenTab } from '../src/swap/connect';
import { PrivateSend } from '../src/swap/PrivatePanel';
import { PrivateWithdraw } from '../src/swap/PrivateWithdraw';

const WALLET = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

function Trade() {
  const [tab, setTab] = useState<Tab>('send');
  return (
    <SessionProvider>
      <OpenTab.Provider value={setTab}>
        {tab === 'send' ? <PrivateSend /> : <PrivateWithdraw />}
        <button type="button" onClick={() => setTab(tab === 'send' ? 'withdraw' : 'send')}>
          Other tab
        </button>
      </OpenTab.Provider>
    </SessionProvider>
  );
}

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

it('does not pay a wallet from Send, and carries what was typed over to Withdraw', () => {
  render(<Trade />);
  type('Send amount', '5');
  type('To', WALLET);
  expect(screen.getByRole('textbox', { name: 'To' })).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByRole('button', { name: /^Send( privately)?$/ })).toBeNull();
  expect(screen.queryByText('Stays private')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Go to Withdraw' }));
  expect(screen.getByRole('textbox', { name: 'Withdraw amount' })).toHaveValue('5');
  expect(screen.getByRole('textbox', { name: 'To wallet' })).toHaveValue(WALLET);
});

it('starts Withdraw empty again the next time it is opened', () => {
  render(<Trade />);
  type('To', WALLET);
  fireEvent.click(screen.getByRole('button', { name: 'Go to Withdraw' }));
  fireEvent.click(screen.getByRole('button', { name: 'Other tab' }));
  fireEvent.click(screen.getByRole('button', { name: 'Other tab' }));
  expect(screen.getByRole('textbox', { name: 'To wallet' })).toHaveValue('');
});
