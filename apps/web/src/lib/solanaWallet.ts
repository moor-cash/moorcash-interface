import { useSyncExternalStore } from 'react';
import { safeIcon } from './wallets';

/**
 * Wallets that hold a Solana account, found through the Wallet Standard. The private balance opens with the same
 * signature as on every other chain; this wallet only pays deposits in and is offered as where a withdrawal goes.
 *
 * Most wallets hold both kinds of account, so the one connected on the other networks brings its Solana account along
 * (`followWallet`). Only a different one, picked by hand, is remembered in its place.
 */
type Account = { address: string; features: readonly string[] };

type SignTransaction = (
  ...inputs: { account: Account; transaction: Uint8Array }[]
) => Promise<readonly { signedTransaction: Uint8Array }[]>;

export type StandardWallet = {
  name: string;
  icon: string;
  accounts: readonly Account[];
  features: {
    'standard:connect'?: {
      connect: (options?: { silent?: boolean }) => Promise<{ accounts: readonly Account[] }>;
    };
    'standard:disconnect'?: { disconnect: () => Promise<void> };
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
  /** One question to the person, however many there are. */
  sign: (transactions: readonly Uint8Array[]) => Promise<Uint8Array[]>;
};

const LAST = 'moor.solana-wallet';
const TOLD = 'moor:solana-wallet';

const found = new Set<StandardWallet>();
let listed: readonly StandardWallet[] = [];
let connected: SolanaWallet | null = null;
let stopFollowing: (() => void) | undefined;
let looking = false;
/** The wallet connected on the other networks, by name. */
let followed = '';
/** Rises with every request, so a late answer to an older one changes nothing. */
let request = 0;
/** Prompts open in a wallet right now. Nothing is asked silently meanwhile: that would make the answer a late one. */
let prompts = 0;

const tell = () => window.dispatchEvent(new Event(TOLD));

const usable = (wallet: StandardWallet) =>
  !!wallet.features['standard:connect'] && !!wallet.features['solana:signTransaction'];

/** Wallets shorten their own name in one place and not in another: "Trust" and "Trust Wallet" are one. */
const plainName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\bwallet\b/g, '')
    .trim();
/** The Solana side of the wallet by this name, when it has one. */
export const solanaSideOf = (name: string): StandardWallet | undefined =>
  name ? listed.find((w) => plainName(w.name) === plainName(name)) : undefined;

/** Brings back the wallet picked by hand, or the Solana side of the one connected elsewhere. */
function comeAlong() {
  if (connected || prompts) return;
  const last = remembered();
  const wallet = last ? listed.find((w) => w.name === last) : solanaSideOf(followed);
  // Silent: a wallet that does not allow this site yet stays closed rather than ask.
  if (wallet) void connectSolana(wallet, true).catch(() => undefined);
}

function register(...wallets: StandardWallet[]) {
  for (const wallet of wallets) if (usable(wallet)) found.add(wallet);
  if (found.size === listed.length) return;
  listed = [...found];
  tell();
  comeAlong();
}

/** Tells which wallet is connected on the other networks; '' for none. */
export function followWallet(name: string) {
  if (name === followed) return;
  followed = name;
  if (!name) return;
  if (connected && !remembered() && plainName(connected.name) !== plainName(name)) drop();
  comeAlong();
  tell();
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
        sign: async (transactions) => {
          const signed = await wallet.features['solana:signTransaction']!.signTransaction(
            ...transactions.map((transaction) => ({ account, transaction })),
          );
          if (signed.length !== transactions.length)
            throw new Error('The wallet returned no signature.');
          return signed.map((s) => s.signedTransaction);
        },
      }
    : null;
  tell();
}

export async function connectSolana(wallet: StandardWallet, silent = false) {
  const mine = ++request;
  if (!silent) prompts += 1;
  const { accounts } = await wallet.features['standard:connect']!.connect(
    silent ? { silent } : undefined,
  ).finally(() => {
    if (!silent) prompts -= 1;
  });
  if (mine !== request) return;
  if (!accounts[0]) {
    if (silent) return;
    throw new Error(`${wallet.name} has no Solana account.`);
  }
  stopFollowing?.();
  use(wallet, accounts[0]);
  remember(wallet === solanaSideOf(followed) ? null : wallet.name);
  stopFollowing = wallet.features['standard:events']?.on('change', ({ accounts: now }) => {
    if (now) use(wallet, now[0]);
  });
}

function drop() {
  request += 1;
  stopFollowing?.();
  stopFollowing = undefined;
  connected = null;
}

export function disconnectSolana() {
  const wallet = listed.find((w) => w.name === connected?.name);
  void wallet?.features['standard:disconnect']?.disconnect().catch(() => undefined);
  drop();
  followed = '';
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
