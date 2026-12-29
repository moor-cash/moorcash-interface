import { useSyncExternalStore } from 'react';
import { safeIcon } from './wallets';

/**
 * Wallets that hold a Solana account, found through the Wallet Standard. The private balance opens with the same
 * signature as on every other chain; this wallet only pays deposits in and is offered as where a withdrawal goes.
 */
type Account = { address: string; features: readonly string[] };

type SignTransaction = (input: {
  account: Account;
  transaction: Uint8Array;
}) => Promise<readonly { signedTransaction: Uint8Array }[]>;

export type StandardWallet = {
  name: string;
  icon: string;
  accounts: readonly Account[];
  features: {
    'standard:connect'?: {
      connect: (options?: { silent?: boolean }) => Promise<{ accounts: readonly Account[] }>;
    };
    'standard:events'?: {
      on: (
        event: 'change',
        listener: (change: { accounts?: readonly Account[] }) => void,
      ) => () => void;
    };
    'solana:signTransaction'?: { signTransaction: SignTransaction };
  };
};

export type SolanaWallet = {
  name: string;
  /** As people write it, in base58. */
  address: string;
  sign: (transaction: Uint8Array) => Promise<Uint8Array>;
};

const LAST = 'moor.solana-wallet';
const TOLD = 'moor:solana-wallet';

const found = new Set<StandardWallet>();
let listed: readonly StandardWallet[] = [];
let connected: SolanaWallet | null = null;
let stopFollowing: (() => void) | undefined;
let looking = false;

const tell = () => window.dispatchEvent(new Event(TOLD));

const usable = (wallet: StandardWallet) =>
  !!wallet.features['standard:connect'] && !!wallet.features['solana:signTransaction'];

function register(...wallets: StandardWallet[]) {
  for (const wallet of wallets) if (usable(wallet)) found.add(wallet);
  listed = [...found];
  tell();
  const last = remembered();
  const back = !connected && listed.find((w) => w.name === last);
  // Silent: a wallet that no longer allows this site stays closed rather than ask.
  if (back) void connectSolana(back, true).catch(() => undefined);
}

function remembered(): string | null {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
}

function remember(name: string | null) {
  try {
    if (name) localStorage.setItem(LAST, name);
    else localStorage.removeItem(LAST);
  } catch {
    // Storage blocked: it is connected again by hand next time.
  }
}

/** Asks every wallet in the browser to say it is here, now and for those that load later. */
export function lookForWallets() {
  if (looking) return;
  looking = true;
  window.addEventListener('wallet-standard:register-wallet', (event) => {
    const { detail } = event as CustomEvent<(api: { register: typeof register }) => void>;
    detail({ register });
  });
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register } }));
  if (import.meta.env.DEV)
    void import('../dev/solanaTestWallet').then(({ solanaTestWallet }) =>
      register(solanaTestWallet),
    );
}

function use(wallet: StandardWallet, account: Account | undefined) {
  connected = account
    ? {
        name: wallet.name,
        address: account.address,
        sign: async (transaction) => {
          const [signed] = await wallet.features['solana:signTransaction']!.signTransaction({
            account,
            transaction,
          });
          if (!signed) throw new Error('The wallet returned no signature.');
          return signed.signedTransaction;
        },
      }
    : null;
  tell();
}

export async function connectSolana(wallet: StandardWallet, silent = false) {
  const { accounts } = await wallet.features['standard:connect']!.connect(
    silent ? { silent } : undefined,
  );
  if (!accounts[0]) {
    if (silent) return;
    throw new Error(`${wallet.name} has no Solana account.`);
  }
  stopFollowing?.();
  use(wallet, accounts[0]);
  remember(wallet.name);
  stopFollowing = wallet.features['standard:events']?.on('change', ({ accounts: now }) => {
    if (now) use(wallet, now[0]);
  });
}

export function disconnectSolana() {
  stopFollowing?.();
  stopFollowing = undefined;
  connected = null;
  remember(null);
  tell();
}

export const solanaWallet = () => connected;

const subscribe = (changed: () => void) => {
  window.addEventListener(TOLD, changed);
  return () => window.removeEventListener(TOLD, changed);
};

export const useSolanaWallet = () => useSyncExternalStore(subscribe, solanaWallet, () => null);
export const useSolanaWallets = () =>
  useSyncExternalStore(
    subscribe,
    () => listed,
    () => listed,
  );
export const solanaIcon = (wallet: StandardWallet) => safeIcon(wallet.icon);
