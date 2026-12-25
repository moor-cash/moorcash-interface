import { walletLabel, type Eip1193 } from './onchain';
import type { Announced } from './wallets';

/*
 * Which wallet connected last, so a reload can pick the connection up again without a prompt. Only the wallet's name
 * is kept: `eth_accounts` then asks that wallet whether this site is still allowed, and an empty answer means it is
 * not, so nothing happens. Disconnecting forgets it.
 */

const STORE_KEY = 'moor.lastWallet';
/** How long a reload waits for that wallet to announce itself (EIP-6963) before it gives up. */
const ANNOUNCE_WAIT_MS = 700;

export function rememberWallet(name: string) {
  try {
    localStorage.setItem(STORE_KEY, name);
  } catch {
    // Without storage the next visit connects by hand.
  }
}

export function forgetWallet() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // Nothing was kept.
  }
}

const lastWallet = () => {
  try {
    return localStorage.getItem(STORE_KEY);
  } catch {
    return null;
  }
};

/** True when a wallet connected before and was not disconnected, so this visit is likely to pick it up again. */
export const hasLastWallet = () => !!lastWallet();

/** The wallet of that name, the moment it announces itself. */
function announced(name: string): Promise<Announced | undefined> {
  return new Promise((resolve) => {
    const done = (wallet?: Announced) => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      clearTimeout(giveUp);
      resolve(wallet);
    };
    const onAnnounce = (e: Event) => {
      const detail = (e as CustomEvent<Partial<Announced>>).detail;
      if (detail?.info?.name === name && typeof detail.provider?.request === 'function')
        done(detail as Announced);
    };
    const giveUp = setTimeout(done, ANNOUNCE_WAIT_MS);
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  });
}

/**
 * The account of the wallet that connected last, if that wallet still allows this site. `provider` is the announced
 * provider, or undefined when it is the page's default `window.ethereum`, as `connect` takes it.
 */
export async function lastWalletAccount(): Promise<{
  provider: Eip1193 | undefined;
  wallet: Eip1193;
  name: string;
  account: string;
} | null> {
  const name = lastWallet();
  if (!name) return null;
  const match = await announced(name);
  const fallback = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const wallet = match?.provider ?? (fallback && walletLabel(fallback) === name ? fallback : null);
  if (!wallet) return null;
  try {
    const accounts = (await wallet.request({ method: 'eth_accounts' })) as string[];
    const account = accounts[0];
    return account ? { provider: match?.provider, wallet, name, account } : null;
  } catch {
    return null;
  }
}
