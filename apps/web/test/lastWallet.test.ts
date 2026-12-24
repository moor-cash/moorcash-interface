import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { forgetWallet, lastWalletAccount, rememberWallet } from '../src/lib/lastWallet';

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
