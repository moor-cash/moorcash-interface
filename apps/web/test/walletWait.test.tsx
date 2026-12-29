import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const provider = { request: vi.fn() };
const session = {
  connected: false,
  connecting: false,
  connectError: '',
  walletProvider: null as unknown,
  solanaOwns: false,
  connect: vi.fn(),
};
vi.mock('../src/lib/session', () => ({ useSession: () => session }));
vi.mock('../src/lib/wallets', async (original) => ({
  ...(await original<object>()),
  useAnnouncedWallets: () => [
    { info: { uuid: '1', name: 'MetaMask', icon: '', rdns: 'io.metamask' }, provider },
  ],
}));

const { ConnectWallet } = await import('../src/components/ConnectWallet');

beforeEach(() => {
  Object.assign(session, {
    connected: false,
    connecting: false,
    connectError: '',
    walletProvider: null,
  });
  session.connect.mockReset().mockImplementation(() => {
    session.connecting = true;
  });
});

const pick = async () => {
  const onClose = vi.fn();
  const view = render(<ConnectWallet open onClose={onClose} />);
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: /MetaMask/ }));
  });
  const update = () => view.rerender(<ConnectWallet open onClose={onClose} />);
  update();
  return { onClose, update };
};

describe('waiting for the picked wallet', () => {
  it('names the wallet and says where to finish', async () => {
    await pick();
    expect(session.connect).toHaveBeenCalledOnce();
    expect(await screen.findByRole('dialog', { name: 'Connect to MetaMask' })).toHaveTextContent(
      'Complete connection in your wallet',
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Connect a wallet' })).toBeNull(),
    );
  });

  it('closes by itself once the wallet has connected', async () => {
    const { onClose, update } = await pick();
    Object.assign(session, { connecting: false, connected: true, walletProvider: provider });
    update();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says what went wrong, and offers the same wallet again or another one', async () => {
    const { onClose, update } = await pick();
    Object.assign(session, { connecting: false, connectError: 'You declined in your wallet.' });
    update();
    expect(await screen.findByRole('alert')).toHaveTextContent('You declined in your wallet.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(session.connect).toHaveBeenCalledTimes(2);
    session.connecting = false;
    update();
    fireEvent.click(await screen.findByRole('button', { name: 'Other wallets' }));
    expect(await screen.findByRole('dialog', { name: 'Connect a wallet' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
