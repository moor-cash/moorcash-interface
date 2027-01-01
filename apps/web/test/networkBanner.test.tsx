import { render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({ relay: 'network', wrongNetwork: true }));
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    ...{ chain: 'base', switchNetwork: () => undefined },
    wrongNetwork: at.wrongNetwork,
  }),
}));
vi.mock('../src/swap/privacy', () => ({ useRelay: () => ({ relay: at.relay }) }));
import { NetworkBanner } from '../src/components/NetworkBanner';

const shows = (tab: 'deposit' | 'swap' | 'send' | 'withdraw') => {
  const { unmount } = render(
    <LazyMotion features={domAnimation}>
      <NetworkBanner tab={tab} />
    </LazyMotion>,
  );
  const isShown = screen.queryByRole('alert') !== null;
  unmount();
  return isShown;
};

describe('the note that the wallet is on another network', () => {
  beforeEach(() => void Object.assign(at, { relay: 'network', wrongNetwork: true }));

  it('shows where the wallet has to send: a deposit, or anything without a relayer', () => {
    expect(shows('deposit')).toBe(true);
    at.relay = 'self';
    expect(shows('swap')).toBe(true);
    expect(shows('withdraw')).toBe(true);
  });

  it('stays away while a relayer sends, which needs no wallet', () => {
    expect(shows('swap')).toBe(false);
    expect(shows('send')).toBe(false);
    expect(shows('withdraw')).toBe(false);
  });

  it('stays away while the wallet is on the right one', () => {
    at.wrongNetwork = false;
    expect(shows('deposit')).toBe(false);
  });
});
