import { fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = {
  connected: true,
  connecting: false,
  connectError: '',
  chain: 'robinhood',
  walletProvider: null,
  walletName: 'Solflare',
  solanaOwns: true,
  evmAddress: '',
  payer: '',
  connect: vi.fn(),
  ownWithSolana: vi.fn(),
};
vi.mock('../src/lib/session', () => ({ useSession: () => session }));

import { useEvmWallet } from '../src/components/PayingWallet';
import { OpenConnect } from '../src/swap/connect';

const openConnect = vi.fn();
function Page() {
  const evm = useEvmWallet();
  return (
    <>
      <p>{evm.connected ? 'connected' : 'none'}</p>
      <button type="button" onClick={evm.connect}>
        Connect wallet
      </button>
      {evm.dialog}
    </>
  );
}
const open = () =>
  render(
    <LazyMotion features={domAnimation}>
      <OpenConnect.Provider value={openConnect}>
        <Page />
      </OpenConnect.Provider>
    </LazyMotion>,
  );

beforeEach(() => {
  openConnect.mockReset();
  Object.assign(session, { connected: true, solanaOwns: true, evmAddress: '' });
});

// Voting and the relayer registry live on an EVM chain, whoever owns the private balance.
describe('A page that only an EVM wallet can use', () => {
  it('adds one beside a Solana wallet, which keeps the private balance', async () => {
    open();
    expect(screen.getByText('none')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(await screen.findByRole('dialog', { name: 'Connect an EVM wallet' })).toBeVisible();
    expect(openConnect).not.toHaveBeenCalled();
  });

  it('takes the usual way in when nobody is connected', () => {
    Object.assign(session, { connected: false, solanaOwns: false });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(openConnect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('works with the EVM wallet that is there', () => {
    session.evmAddress = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
    open();
    expect(screen.getByText('connected')).toBeVisible();
  });
});
