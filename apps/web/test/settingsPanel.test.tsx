import { fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const session = {
  openPools: [],
  connected: true,
  unlocked: true,
  chain: 'local',
  settings: { relay: 'network', relayerId: 'auto', hideBalances: false, autoLock: 15, rpc: '' },
  setSettings: vi.fn(),
  lock: vi.fn(),
};
vi.mock('../src/lib/session', async (original) => ({
  ...(await original<typeof Session>()),
  useSession: () => session,
}));

const { SettingsPanel } = await import('../src/components/SettingsPanel');

const open = () => {
  const onClose = vi.fn();
  render(
    <LazyMotion features={domAnimation}>
      <SettingsPanel onClose={onClose} />
    </LazyMotion>,
  );
  return onClose;
};

beforeEach(() => {
  vi.clearAllMocks();
  session.settings.relay = 'network';
});

describe('Settings panel', () => {
  it('saves a choice as soon as it is picked', () => {
    open();
    expect(screen.getByRole('radio', { name: '15 min' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Never' }));
    expect(session.setSettings).toHaveBeenCalledWith({ autoLock: 0 });
    fireEvent.click(screen.getByRole('radio', { name: 'My wallet' }));
    expect(session.setSettings).toHaveBeenCalledWith({ relay: 'self' });
    fireEvent.click(screen.getByRole('switch', { name: 'Hide balances' }));
    expect(session.setSettings).toHaveBeenCalledWith({ hideBalances: true });
  });

  it('warns that sending from the wallet shows it, and only then', () => {
    session.settings.relay = 'self';
    open();
    expect(
      screen.getByText('Your wallet shows as the sender of every private action.'),
    ).toBeInTheDocument();
  });

  it('says nothing about relayers where none is available', () => {
    open();
    expect(screen.queryByText(/No relayer/)).toBeNull();
    expect(screen.queryByText('See all relayers')).toBeNull();
    expect(screen.queryByText('Fee per transaction')).toBeNull();
  });

  it('locks the private balance and closes', () => {
    const onClose = open();
    fireEvent.click(screen.getByRole('button', { name: 'Lock now' }));
    expect(session.lock).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
