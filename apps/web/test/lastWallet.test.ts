import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  forgetWallet,
  hasLastWallet,
  lastWalletAccount,
  rememberWallet,
} from '../src/lib/lastWallet';

const ACCOUNT = '0x00000000000000000000000000000000000000aa';

/** A wallet that answers EIP-6963 discovery and reports `accounts` for eth_accounts. */
function announceWallet(name: string, accounts: string[]) {
  const asked: string[] = [];
  const provider = {
    request: ({ method }: { method: string }) => {
      asked.push(method);
      return Promise.resolve(method === 'eth_accounts' ? accounts : null);
    },
  };
  const answer = () =>
    window.dispatchEvent(
      new CustomEvent('eip6963:announceProvider', {
        detail: { info: { uuid: name, name, icon: '', rdns: `test.${name}` }, provider },
      }),
    );
  window.addEventListener('eip6963:requestProvider', answer);
  return { asked, stop: () => window.removeEventListener('eip6963:requestProvider', answer) };
}

describe('last wallet', () => {
  let stop = () => {};
  beforeEach(() => localStorage.clear());
  afterEach(() => stop());

  it('does nothing when no wallet connected before', async () => {
    expect(await lastWalletAccount()).toBeNull();
  });

  it('picks up the wallet that connected last, asking only eth_accounts', async () => {
    const w = announceWallet('Phantom', [ACCOUNT]);
    stop = w.stop;
    rememberWallet('Phantom');
    const last = await lastWalletAccount();
    expect(last?.account).toBe(ACCOUNT);
    expect(last?.name).toBe('Phantom');
    expect(w.asked).toEqual(['eth_accounts']);
  });

  it('does not wait for the other wallets once that one has answered', async () => {
    vi.useFakeTimers();
    try {
      stop = announceWallet('Phantom', [ACCOUNT]).stop;
      rememberWallet('Phantom');
      // No timer is moved on, so anything that still waited out the limit would never get here.
      expect((await lastWalletAccount())?.account).toBe(ACCOUNT);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up on a wallet that is no longer installed', async () => {
    stop = announceWallet('Rabby', [ACCOUNT]).stop;
    rememberWallet('Phantom');
    expect(await lastWalletAccount()).toBeNull();
  });

  it('knows from the first moment whether a wallet connected before', () => {
    expect(hasLastWallet()).toBe(false);
    rememberWallet('Phantom');
    expect(hasLastWallet()).toBe(true);
    forgetWallet();
    expect(hasLastWallet()).toBe(false);
  });

  it('stays disconnected when the wallet no longer allows the site', async () => {
    stop = announceWallet('Phantom', []).stop;
    rememberWallet('Phantom');
    expect(await lastWalletAccount()).toBeNull();
  });

  it('forgets the wallet on disconnect', async () => {
    stop = announceWallet('Phantom', [ACCOUNT]).stop;
    rememberWallet('Phantom');
    forgetWallet();
    expect(await lastWalletAccount()).toBeNull();
  });
});
