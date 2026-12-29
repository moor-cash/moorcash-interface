import { useSyncExternalStore } from 'react';
import { cleanName, safeIcon } from './wallets';

/**
 * Wallets that hold a Solana account, found through the Wallet Standard. The one connected pays deposits in on Solana
 * and is offered as where a withdrawal goes.
 *
 * Most wallets hold both kinds of account, so the one connected on the other networks brings its Solana account along
 * (`followWallet`). Only a different one, picked by hand, is remembered in its place. A wallet with nothing but a Solana
 * account can also be the one the private balance belongs to (ADR-0070); that one never makes way by itself.
 */
type Account = { address: string; features: readonly string[] };

type SignTransaction = (
  ...inputs: { account: Account; transaction: Uint8Array }[]
) => Promise<readonly { signedTransaction: Uint8Array }[]>;

type SignMessage = (
  ...inputs: { account: Account; message: Uint8Array }[]
) => Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;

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
    'solana:signMessage'?: { signMessage: SignMessage };
  };
};

export type SolanaWallet = {
  name: string;
  /** As people write it, in base58. */
  address: string;
  /** One question to the person, however many there are. */
  sign: (transactions: readonly Uint8Array[]) => Promise<Uint8Array[]>;
  /** Signs a text, for the key of a private balance (ADR-0070). Null where the wallet cannot. */
  signMessage: ((message: Uint8Array) => Promise<Uint8Array>) | null;
};

const LAST = 'moor.solana-wallet';
const OWNER = 'moor.solana-owner';
const TOLD = 'moor:solana-wallet';

const found = new Set<StandardWallet>();
let listed: readonly StandardWallet[] = [];
let connected: SolanaWallet | null = null;
/** The wallet whose changes are heard, which need not have shared an account yet. */
let listening: StandardWallet | null = null;
let stopFollowing: (() => void) | undefined;
let looking = false;
/** The wallet connected on the other networks, by name. */
let followed = '';
/** Rises with every request, so a late answer to an older one changes nothing. */
let request = 0;
/** Prompts open in a wallet right now. Nothing is asked silently meanwhile: that would make the answer a late one. */
let prompts = 0;

/** The wallet the private balance belongs to, by name. */
let owner = stored(OWNER);

const tell = () => window.dispatchEvent(new Event(TOLD));

const usable = (wallet: StandardWallet) =>
  !!wallet.features['standard:connect'] && !!wallet.features['solana:signTransaction'];

/** Wallets shorten their own name in one place and not in another: "Trust" and "Trust Wallet" are one. */
const plainName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\bwallet\b/g, '')
    .trim();
export const sameWallet = (a: string, b: string) => plainName(a) === plainName(b);
/** The Solana side of the wallet by this name, when it has one. */
export const solanaSideOf = (name: string): StandardWallet | undefined =>
  name ? listed.find((w) => sameWallet(w.name, name)) : undefined;

/** Brings back the wallet picked by hand, or the Solana side of the one connected elsewhere. */
function comeAlong() {
  if (connected || prompts) return;
  const last = owner ?? stored(LAST);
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
  if (listening && !owner && !stored(LAST) && !sameWallet(listening.name, name)) {
    const asked = request;
    drop();
    // An open window belongs to a wallet picked by hand, whose answer still counts.
    if (prompts) request = asked;
  }
  comeAlong();
  tell();
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, name: string | null) {
  try {
    if (name) localStorage.setItem(key, name);
    else localStorage.removeItem(key);
  } catch {
    // Storage blocked: it is connected again by hand next time.
  }
}

/** The wallet the private balance belongs to, by name, when that is a Solana one. A reload brings it back. */
export const solanaOwner = () => owner;
export function setSolanaOwner(name: string | null) {
  owner = name;
  store(OWNER, name);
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
    void import('../dev/solanaTestWallet').then(({ solanaTestWallet, solanaOnlyTestWallet }) =>
      register(solanaTestWallet, solanaOnlyTestWallet),
    );
}

function use(wallet: StandardWallet, account: Account | undefined) {
  const signing = wallet.features['solana:signMessage'];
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
        signMessage: signing
          ? async (message) => {
              const [signed] = await signing.signMessage({ account, message });
              if (!signed?.signature) throw new Error('The wallet returned no signature.');
              return new Uint8Array(signed.signature);
            }
          : null,
      }
    : null;
  tell();
}

/** MetaMask opens its window for a silent request too, so it is only listened to. */
const asksAnyway = (wallet: StandardWallet) => plainName(wallet.name) === 'metamask';

/** The accounts a wallet shares by now, asked for without a window. */
const sharedAlready = (wallet: StandardWallet) =>
  wallet.accounts.length > 0 || asksAnyway(wallet)
    ? Promise.resolve({ accounts: wallet.accounts })
    : wallet.features['standard:connect']!.connect({ silent: true });

export async function connectSolana(wallet: StandardWallet, silent = false) {
  const mine = ++request;
  const follow = () => {
    stopFollowing?.();
    listening = wallet;
    // The first account of a wallet that was locked comes this way too.
    stopFollowing = wallet.features['standard:events']?.on('change', ({ accounts }) => {
      if (accounts) use(wallet, accounts[0]);
    });
  };
  if (silent) {
    follow();
    const { accounts } = await sharedAlready(wallet);
    if (mine === request && accounts[0]) use(wallet, accounts[0]);
    return;
  }
  prompts += 1;
  const { accounts } = await wallet.features['standard:connect']!.connect().finally(() => {
    prompts -= 1;
  });
  if (mine !== request) return;
  if (!accounts[0]) throw new Error(`${wallet.name} has no Solana account.`);
  follow();
  use(wallet, accounts[0]);
  store(LAST, wallet === solanaSideOf(followed) ? null : wallet.name);
}

function drop() {
  request += 1;
  stopFollowing?.();
  stopFollowing = undefined;
  listening = null;
  connected = null;
}

export function disconnectSolana() {
  const wallet = listed.find((w) => w.name === connected?.name);
  void wallet?.features['standard:disconnect']?.disconnect().catch(() => undefined);
  drop();
  followed = '';
  store(LAST, null);
  setSolanaOwner(null);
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
/** Its name and picture for a list, both as the wallet gives them. */
export const solanaFace = (wallet: StandardWallet) => ({
  id: null,
  name: cleanName(wallet.name),
  icon: safeIcon(wallet.icon),
});
