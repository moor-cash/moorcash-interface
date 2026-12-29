import { vi } from 'vitest';

import type { StandardWallet } from '../src/lib/solanaWallet';

/** A wallet that answers a silent request only once this site has been allowed, as the standard asks. */
export function wallet(name: string, address: string, { allowed = false, refuses = false } = {}) {
  const account = { address, features: ['solana:signTransaction'] };
  const connect = vi.fn(({ silent }: { silent?: boolean } = {}) => {
    if (refuses && !silent) return Promise.reject(new Error('User rejected the request.'));
    if (!silent) allowed = true;
    return Promise.resolve({ accounts: allowed ? [account] : [] });
  });
  const disconnect = vi.fn(() => {
    allowed = false;
    return Promise.resolve();
  });
  const made: StandardWallet = {
    name,
    icon: '',
    accounts: [],
    features: {
      'standard:connect': { connect },
      'standard:disconnect': { disconnect },
      'solana:signTransaction': { signTransaction: vi.fn() },
    },
  };
  return { made, connect, disconnect };
}
export const announce = (...wallets: { made: StandardWallet }[]) =>
  wallets.forEach(({ made }) =>
    window.dispatchEvent(
      new CustomEvent('wallet-standard:register-wallet', {
        detail: ({ register }: { register: (w: StandardWallet) => void }) => register(made),
      }),
    ),
  );
export const settle = () => new Promise((done) => setTimeout(done));
