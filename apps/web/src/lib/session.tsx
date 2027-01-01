import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AUTO_RELAYER,
  CHAINS,
  ZERO_BALANCES,
  chainOf,
  countedChains,
  movedAmount,
  poolLive,
  startChain,
  PRIVATE_BALANCE,
  type Activity,
  type Balances,
  type ChainId,
} from './market';
import { alertOutside, arrivalText, watchPool, watchWallet } from './arrivals';
import { startSeeing, useNewMoney } from './newMoney';
import { NoAnswerError, keepAsking, untilAnswered } from './keepAsking';
import type { Move } from './portfolioHistory';
import { shortHex } from './address';
import { afterWork, holdWhile, keepPage } from './busy';
import { chainNumbered } from './crossingChains';
import { transferEntry } from './transferEntry';
import { endedText, useCrossings, type CrossingsHere } from './useCrossings';
import {
  NETWORKS,
  gasPrice,
  rpcFor,
  solanaFor,
  injected,
  readBalances,
  requestAccount,
  setProvider,
  switchWalletChain,
  walletChainId,
  walletLabel,
  type Eip1193,
} from './onchain';
import { scannedPast, type Arriving } from './catchUp';
import { forgetWallet, hasLastWallet, lastWalletAccount, rememberWallet } from './lastWallet';
import { poolChain, poolChainIds, SOLANA_IN_USE } from './poolChains';
import { SOLANA_CHAIN } from './solanaChain';
import {
  disconnectSolana,
  followWallet,
  lookForWallets,
  setSolanaOwner,
  solanaOwner,
  solanaWallet,
  useSolanaWallet,
  type SolanaWallet,
} from './solanaWallet';
import { keyRootOf } from '../private/keyRootChain';
import {
  clearKeyRoot,
  hasKeyRoot,
  keepKeyRootFor,
  keyRootTimeLeft,
  onKeyRootForgotten,
} from '../private/keyRootSession';
import { MAX_SLIPPAGE } from './split';
import { localRelayers, readRelayRouter, registryRelayers } from './registry';
import { useCustomTokens } from './tokens';
import { signsAlike } from './wallets';
import type { PaidName } from '@moor/shielded';
import type { Deposits, LocalBalances, LocalPool, OpeningStep } from '../private/localPool';
import type { Owner } from '../private/walletRoot';
import {
  factsFor,
  factsKey,
  withRecorded,
  withTransfers,
  loadFacts,
  saveFacts,
  type ActivityFacts,
} from './activityFacts';

/** Without what it has of one chain. */
const without =
  (id: ChainId) =>
  <T,>(all: Partial<Record<ChainId, T>>): Partial<Record<ChainId, T>> => {
    if (!(id in all)) return all;
    const { [id]: _, ...rest } = all;
    return rest;
  };

export type NewActivity = Omit<Activity, 'id' | 'when' | 'time' | 'chain'>;
export type { ActivityFacts };
export type Toast = { id: number; text: string; tone: 'ok' | 'error' };
type ByChain = Partial<Record<ChainId, Balances>>;

export type Settings = {
  /** Allowed price slip as a fraction, e.g. 0.005 for 0.5%. */
  slippage: number;
  /** 'network' hands the transaction to a relayer; 'self' submits it from the connected wallet. */
  relay: 'network' | 'self';
  /** Which relayer submits when relay is 'network': AUTO_RELAYER for one drawn anew for each transaction, or a staked relayer's address. */
  relayerId: string;
  /** Empty means the default public RPC. */
  rpc: string;
  hideBalances: boolean;
  /** Tell the user through the browser when a payment arrives while they are looking at something else. */
  alerts: boolean;
  /** Minutes of inactivity before the private balance locks and asks for a signature again; 0 means never. */
  autoLock: 0 | 15 | 60;
  /** Shape of the saved object, for a future migration. */
  version: number;
};

const DEFAULT_SETTINGS: Settings = {
  slippage: 0.005,
  relay: 'network',
  relayerId: AUTO_RELAYER,
  rpc: '',
  hideBalances: false,
  alerts: false,
  autoLock: 0,
  version: 4,
};
const SETTINGS_KEY = 'moor.settings';

const isAddress = (v: unknown) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);

/** Saved settings over the defaults, so a field added later still gets its default. Storage can be blocked; then defaults apply. */
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
    // A pinned relayer must be an address; anything else reads as never chosen.
    if (
      saved.relayerId !== undefined &&
      saved.relayerId !== AUTO_RELAYER &&
      !isAddress(saved.relayerId)
    )
      saved.relayerId = AUTO_RELAYER;
    // Earlier versions could turn price protection off, which was saved as 1.
    if (!(
      typeof saved.slippage === 'number' &&
      saved.slippage > 0 &&
      saved.slippage <= MAX_SLIPPAGE
    ))
      delete saved.slippage;
    // 15 minutes used to be the default and was saved unasked; a wallet now signs once unless a time is chosen.
    if ((saved.version ?? 0) < 4 && saved.autoLock === 15) delete saved.autoLock;
    return { ...DEFAULT_SETTINGS, ...saved, version: DEFAULT_SETTINGS.version };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

type Session = {
  /** True once a browser wallet (or the dev-only local test wallet) gave an account. */
  connected: boolean;
  /** The wallet of the last visit is being picked up: neither a guest nor connected yet. */
  returning?: boolean | undefined;
  walletName: string;
  /** Full connected address; empty while disconnected. */
  walletAddress: string;
  walletShort: string;
  /** That wallet is a Solana one; an EVM wallet beside it only pays (ADR-0070). */
  solanaOwns: boolean;
  /** The EVM wallet connected, the one above or the one beside it. Empty when there is none. */
  evmAddress: string;
  evmName: string;
  /** The wallet with the public money on the chain on screen: the connected one, or on Solana the Solana wallet beside it. */
  payer: string;
  payerShort: string;
  /** Live read of the public balance on the current chain. */
  balanceStatus: 'idle' | 'loading' | 'live' | 'error';
  connectError: string;
  /** True while a wallet is being asked for an account. */
  connecting: boolean;
  /** The provider the account came from; null while disconnected. */
  walletProvider: Eip1193 | null;
  /** True when the wallet sits on a different network than the one picked in the app. */
  wrongNetwork: boolean;
  switchNetwork: () => void;
  notify: (text: string, tone?: Toast['tone']) => void;
  /** Public balances per chain as last read; a chain not read yet is missing. */
  publicByChain: ByChain;
  /** Private balances per chain, only where a pool is open on this device. */
  privateByChain: ByChain;
  /**
   * What a private balance that is still opening was when this account last read it, on this device or another. It is
   * to look at only, with a word that it is being updated: the chain has yet to say whether it still holds.
   */
  seenByChain?: ByChain;
  /** Networks whose private balance is on its way: being opened, or next once the first one is open. */
  comingChains?: readonly ChainId[];
  /**
   * Open balances that the older part of the pool is still being looked through for: until that is over they can turn
   * out higher, and never lower.
   */
  readingOlder?: readonly ChainId[];
  /** What made each chain's private balance, oldest first; null where the chain gave no block times. */
  privateMoves: Partial<Record<ChainId, Move[] | null>>;
  /** Reads live public balances on all chains. */
  loadAllChains: () => void;
  allLoading: boolean;
  /** Networks that have not answered loadAllChains yet; each leaves the list when it does. */
  silentChains: ChainId[];
  /** The private balance is open: the wallet signed the Moor message and the pool was scanned. */
  unlocked: boolean;
  /** Every balance, address and history entry below belongs to this chain's pool. */
  chain: ChainId;
  /**
   * Loads the new network first and only then switches to it; failures keep the current network. Resolves to whether
   * the switch happened.
   */
  setChain: (c: ChainId) => Promise<boolean>;
  /** The network being loaded before the switch, if any. */
  switchingTo: ChainId | null;
  publicBalance: Balances;
  privateBalance: Balances;
  /** History of the current chain only, for this visit plus what the private pool's own history holds. */
  activity: Activity[];
  /** History of every network, newest first, for views that filter it themselves. */
  allActivity: Activity[];
  /** The wallet's one Moor receiving address on this chain. Empty while locked. */
  moorAddress: string;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  /**
   * Connects the given provider (a wallet picked in the Connect Wallet list, or the dev-only local test wallet),
   * or window.ethereum when none is given. The name, when given, is the one shown for the wallet.
   */
  /** `beside` adds the wallet to a Solana owner; without it the private balance is that wallet's from now on. */
  connect: (provider?: Eip1193, name?: string, options?: { beside?: boolean }) => void;
  /** Makes the Solana wallet connected now the one the private balance belongs to. */
  ownWithSolana: () => void;
  disconnect: () => void;
  lock: () => void;
  /** Adds a real action to History. */
  record: (entry: NewActivity, id?: string) => void;
  /**
   * Adds facts to an entry the engine's history shows (a private send or a swap), now and every time the history is
   * read again. Memory only, like the rest of the history.
   */
  annotate: (chain: ChainId, id: string, facts: ActivityFacts) => void;
  /** Reads the live wallet balance on the current chain again, after a real trade. */
  refreshBalance: () => void;
  /** The engine for this chain's pool, once opened with the wallet's signature; null on a chain without a pool. */
  localPool: LocalPool | null;
  /** Pays in from the wallet: there from the moment it has signed, while the balance itself is still being read. */
  deposits: Deposits | null;
  /** Every chain's engine that is open for this account. */
  openPools: readonly LocalPool[];
  /** Swaps between the networks whose private balance is open; absent where this build has none. */
  crossings?: CrossingsHere | null;
  /** Reads what moved on these networks and shows it. */
  readChains?: (...chains: ChainId[]) => Promise<void>;
  /** The usernames of the addresses paid from this device, by chain. */
  paidNames: Partial<Record<ChainId, PaidName[]>>;
  /** Keeps the name an address had when it was paid. */
  keepPaidName: (pool: LocalPool, address: string, name: string) => void;
  /** Asks the wallet for the key-root signature and opens the private balance; absent on a chain without a pool. */
  openLocal?: () => Promise<void>;
  /** How far opening this chain's private balance is, once the wallet has signed; null while nothing is opening. */
  opening?: OpeningStep | null;
  /** This chain's private balance is opening from the root sealed here, so there is nothing to sign. */
  reopening?: boolean | undefined;
  /**
   * The private balances are opening one network after another, so a total would come up short. Ends for good once all
   * are in or a slow one has been waited for long enough. A figure that was shown is taken back only while two nodes
   * tell the balance differently.
   */
  privateComing?: boolean;
  /** Scans this chain's pool again and shows what it found; returns the number of new notes. */
  syncLocal: () => Promise<number>;
  /** This account's transactions that landed but are not in the private balance yet. */
  arriving: readonly Arriving[];
  expectArrival: (a: Arriving) => void;
};

const Ctx = createContext<Session | null>(null);

/**
 * The facts that change only on a deliberate step (connect, unlock, a network switch, a setting), apart from balance
 * reads and history. The app shell and header read these alone, so a balance refresh or a new block never re-renders
 * the animated chrome around the figures.
 */
export type SessionStatus = Pick<
  Session,
  | 'connected'
  | 'returning'
  | 'walletAddress'
  | 'walletShort'
  | 'unlocked'
  | 'reopening'
  | 'deposits'
  | 'moorAddress'
  | 'chain'
  | 'switchingTo'
  | 'connectError'
> & {
  hideBalances: boolean;
  /** Money came in since History was last open. */
  newMoney: boolean;
};

// eslint-disable-next-line react-refresh/only-export-components -- exported so tests can stand in for the provider
export const StatusCtx = createContext<SessionStatus | null>(null);

/** Notices change on every notify and every timeout, so only the toaster subscribes to them. */
type ToastStack = { toasts: Toast[]; dismissToast: (id: number) => void };
const ToastCtx = createContext<ToastStack | null>(null);

const reopeningId = (chain: ChainId, account: string, rpc: string) =>
  `${chain}:${account.toLowerCase()}:${rpc}`;

const ZERO: Balances = ZERO_BALANCES;
/** Every chain with a private balance to open. */
const openable: readonly ChainId[] = SOLANA_CHAIN ? [...poolChainIds, 'solana'] : poolChainIds;
/** How long a balance read may take before the wallet says the network can't be reached. It is still asked after. */
const SLOW_AFTER = 8_000;
/** A wallet that takes longer than this to say who it is leaves the page to a guest until it does. */
const RETURN_WAIT = 2_500;
/** How long the totals wait for every network's private balance before they show what is known. */
const COMING_WAIT = 5_000;

/**
 * Puts one network's fresh balances into the map, keeping the old map when nothing changed. Balance reads repeat
 * often (every network on each picker or portfolio opening), and a new map each time re-rendered every consumer of
 * the session in the middle of the opening animation.
 */
function withBalances(map: ByChain, chain: ChainId, read: Partial<Balances>): ByChain {
  const next = { ...ZERO, ...read } as Balances;
  const was = map[chain];
  if (was) {
    const keys = Object.keys(next);
    if (keys.length === Object.keys(was).length && keys.every((k) => was[k] === next[k]))
      return map;
  }
  return { ...map, [chain]: next };
}

/** The public figures without those of the EVM wallet. */
const onSolanaOnly = ({ solana }: ByChain): ByChain => (solana ? { solana } : {});

/** Who signs for the private balance. `solana` is the owner's wallet when that is a Solana one. */
function ownerOf(address: string | null, solana: SolanaWallet | null): Owner | null {
  if (!address) return null;
  if (solana)
    return {
      kind: 'solana',
      address,
      // Its name is only what it calls itself, so it is never taken for one known to sign alike.
      signsAlike: false,
      signMessage: (message) =>
        solana.signMessage
          ? solana.signMessage(message)
          : Promise.reject(new Error(`${solana.name} can’t sign messages. Use another wallet.`)),
    };
  const provider = injected();
  return provider ? { kind: 'evm', address, provider, signsAlike: signsAlike(provider) } : null;
}

const NO_WALLET =
  'No browser wallet found. Install one, such as MetaMask or Rabby, then try again.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [walletName, setWalletName] = useState('');
  const [account, setAccount] = useState<string | null>(null);
  const [balanceStatus, setBalanceStatus] = useState<Session['balanceStatus']>('idle');
  const [connectError, setConnectError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [walletProvider, setWalletProvider] = useState<Eip1193 | null>(null);
  // The money of a wallet with only a Solana account is there.
  const [chain, setChain] = useState<ChainId>(() =>
    SOLANA_CHAIN && solanaOwner() ? 'solana' : startChain(),
  );
  const [switchingTo, setSwitchingTo] = useState<ChainId | null>(null);
  // Set when a switch already read this account's balances, so the reading effect does not read them twice.
  const preloaded = useRef('');
  const [publicByChain, setPublic] = useState<ByChain>({});
  const [privateByChain, setPrivate] = useState<ByChain>({});
  const [privateMoves, setMoves] = useState<Session['privateMoves']>({});
  const [seen, setSeen] = useState<ByChain>({});
  const [readingOlder, setReadingOlder] = useState<readonly ChainId[]>([]);
  const [allActivity, setActivity] = useState<Activity[]>([]);
  const [settings, setAll] = useState<Settings>(loadSettings);
  const solana = useSolanaWallet();
  const [solanaOwns, setSolanaOwns] = useState(() => !!solanaOwner());
  /**
   * The wallet the private balance belongs to: the EVM one, or a Solana wallet that has no other account (ADR-0070). A
   * wallet of the other kind beside it only pays, so whatever happens to that one leaves the balance open.
   */
  const owner = solanaOwns ? (solana?.address ?? null) : account;
  // A wallet beside an owner that is not back yet stands for nobody.
  const evmAccount = owner && account;
  /** Whose public money is on screen. */
  const payer = owner && (chain === 'solana' ? (solana?.address ?? null) : account);
  // For reads that outlast a change of account or node: they belong to the ones they were asked for.
  const now = useRef({ owner, account, walletProvider, rpc: settings.rpc, chain, settings });
  useEffect(() => {
    now.current = { owner, account, walletProvider, rpc: settings.rpc, chain, settings };
  }, [owner, account, walletProvider, chain, settings]);
  const [walletChain, setWalletChain] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [allLoading, setAllLoading] = useState(false);
  const [silentChains, setSilent] = useState<ChainId[]>([]);
  // Counts the readings of every network, so a newer one ends the tries of the one before.
  const reading = useRef(0);
  const [balanceRead, setBalanceRead] = useState(0);
  // Keys and notes of each chain's pool, all opened from one signature (ADR-0055); memory only, dropped on lock,
  // disconnect or an account change.
  const [pools, setPools] = useState<Partial<Record<ChainId, LocalPool>>>({});
  /** Those of the chains whose balance is still opening. */
  const [early, setEarly] = useState<Partial<Record<ChainId, Deposits>>>({});
  const [addresses, setAddresses] = useState<Partial<Record<ChainId, string>>>({});
  const [paidNames, setPaidNames] = useState<Session['paidNames']>({});
  const poolsNow = useRef(pools);
  // A pool still opening when the app locks must not come back after it: each lock starts a new epoch.
  const epoch = useRef(0);
  // One open per chain at a time, whoever asks: the sign dialog, a reload or a switch of chain.
  const inFlight = useRef<Record<string, Promise<void>>>({});
  // Chains already open, known the moment they are: `pools` only says so after the next render.
  const opened = useRef(new Set<ChainId>());
  const [opening, setOpening] = useState<Partial<Record<ChainId, OpeningStep | null>>>({});
  const [arriving, setArriving] = useState<readonly Arriving[]>([]);
  // Read once: the relayer of an action sent in this browser outlives a reload (activityFacts.ts).
  const [savedFacts] = useState(loadFacts);
  const facts = useRef(savedFacts);
  // Which account and network the last reopening was for, so one that failed is not tried in a loop.
  const reopened = useRef('');
  /** The reopening that is running, named like the last one. */
  const [reopening, setReopening] = useState('');
  const [privateComing, setPrivateComing] = useState(false);
  const [comingChains, setComingChains] = useState<readonly ChainId[]>([]);
  const comingFor = useRef(-1);
  /** Chains whose balance was closed because its figures were in doubt, until they are open again. */
  const [doubted, setDoubted] = useState<ReadonlySet<ChainId>>(new Set());
  const openAgain = useRef<(id: ChainId) => Promise<void>>(() => Promise.resolve());
  /** Closes the balance on screen. The sealed root stays, so the same wallet opens it again without signing. */
  const closePools = useCallback(() => {
    epoch.current++;
    reopened.current = '';
    inFlight.current = {};
    opened.current = new Set();
    setOpening({});
    setPools({});
    setEarly({});
    setAddresses({});
    setPaidNames({});
    setPrivate({});
    setMoves({});
    setSeen({});
    setReadingOlder([]);
    setArriving([]);
    setPrivateComing(false);
    setComingChains([]);
    setDoubted(new Set());
  }, []);
  /** Takes one chain's balance off the screen, from where it opens again by itself. */
  const closePool = useCallback((id: ChainId) => {
    reopened.current = '';
    opened.current.delete(id);
    setDoubted((all) => new Set(all).add(id));
    setPools(without(id));
    setAddresses(without(id));
    setPaidNames(without(id));
    setPrivate(without(id));
    setMoves(without(id));
    setReadingOlder((all) => all.filter((one) => one !== id));
    setArriving((list) => list.filter((a) => a.chain !== id));
  }, []);
  // Counted, so an open that is still waiting for the wallet leaves nothing behind after a lock.
  const locks = useRef(0);
  /** Closes the balance and forgets the root: opening it again takes a signature. */
  const lockNow = useCallback(() => {
    locks.current++;
    if (now.current.owner) clearKeyRoot(now.current.owner);
    closePools();
  }, [closePools]);
  // A dropped pool stops its proving worker and closes its store; the keys go with it.
  useEffect(() => {
    const kept = Object.values(pools);
    for (const p of Object.values(poolsNow.current)) if (!kept.includes(p)) p.close();
    poolsNow.current = pools;
  }, [pools]);
  useEffect(() => () => Object.values(poolsNow.current).forEach((p) => p.close()), []);

  // Another owner starts from nothing. Before the paint and before the reopening below, whoever made the change.
  const ownerBefore = useRef(owner);
  useLayoutEffect(() => {
    const before = ownerBefore.current;
    ownerBefore.current = owner;
    // Two wallets can write the same account in other letters; only a real change closes the balance.
    if (!before || before.toLowerCase() === owner?.toLowerCase()) return;
    closePools();
    setActivity([]);
  }, [owner, closePools]);

  useEffect(() => {
    if (SOLANA_IN_USE) lookForWallets();
  }, []);
  useEffect(() => followWallet(walletName), [walletName]);
  const solanaAddress = solana?.address;
  useLayoutEffect(() => {
    if (!solanaAddress) return;
    if (now.current.chain === 'solana') setBalanceStatus('loading');
    return () => setPublic(({ solana: _old, ...others }) => others);
  }, [solanaAddress]);

  const pickedByHand = useRef(false);
  const connectAttempt = useRef(0);
  const [returning, setReturning] = useState(() => hasLastWallet() || !!solanaOwner());
  // A reload picks up the wallet that connected last, if it still allows this site; it never opens a prompt.
  useEffect(() => {
    let live = true;
    const giveUp = setTimeout(() => setReturning(false), RETURN_WAIT);
    void lastWalletAccount().then((last) => {
      if (!live) return;
      // A Solana wallet comes back by itself, and until then this one is nobody's.
      if (!solanaOwner()) setReturning(false);
      // A connection the user started while this looked stays theirs.
      if (!last || pickedByHand.current) return;
      setProvider(last.provider ?? null);
      if (now.current.chain !== 'solana') setBalanceStatus('loading');
      setAccount((a) => a ?? last.account);
      setWalletProvider((w) => w ?? last.wallet);
      setWalletName((n) => n || last.name);
    });
    return () => {
      live = false;
      clearTimeout(giveUp);
    };
  }, []);

  const notify = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 5000);
  }, []);

  // Track which network the wallet itself is on, so trades are not signed on the wrong chain.
  useEffect(() => {
    const p = walletProvider;
    if (!p || !account) return;
    walletChainId(p)
      .then(setWalletChain)
      .catch(() => setWalletChain(null));
    const onChain = (...args: unknown[]) => setWalletChain(parseInt(String(args[0]), 16));
    p.on?.('chainChanged', onChain);
    return () => p.removeListener?.('chainChanged', onChain);
  }, [account, walletProvider]);

  // The wallet's public balance is read from the chain, again once a token is added by address.
  const added = useCustomTokens(chain);
  useEffect(() => {
    if (!payer) return;
    if (preloaded.current === `${payer}:${chain}`) {
      preloaded.current = '';
      return;
    }
    let live = true;
    const read = () => readBalances(chain, chainOf(chain).native, payer, settings.rpc || undefined);
    const slow = setTimeout(() => setBalanceStatus('error'), SLOW_AFTER);
    void keepAsking(read, { wanted: () => live }).then((b) => {
      if (!b || !live) return;
      clearTimeout(slow);
      setPublic((m) => withBalances(m, chain, b));
      setBalanceStatus('live');
    });
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [payer, chain, settings.rpc, balanceRead, added]);

  // Money can reach the wallet from anywhere, so its balance is read on for as long as it is on screen.
  useEffect(() => {
    if (!payer) return;
    return watchWallet(
      chain,
      () => readBalances(chain, chainOf(chain).native, payer, settings.rpc || undefined),
      (b) => {
        setPublic((m) => withBalances(m, chain, b));
        setBalanceStatus('live');
      },
    );
  }, [payer, chain, settings.rpc, added]);

  // The wallet can switch or drop accounts on its own; follow it.
  useEffect(() => {
    const p = walletProvider;
    if (!p?.on || !account) return;
    const onAccounts = (...args: unknown[]) => {
      const next = (args[0] as string[] | undefined)?.[0];
      // Some wallets repeat the same account when the page subscribes; only a real change closes the balance.
      if (next && next.toLowerCase() === account.toLowerCase()) return;
      if (!solanaOwns) closePools();
      setPublic(onSolanaOnly);
      if (next) setAccount(next);
      else setAccount(null);
    };
    p.on('accountsChanged', onAccounts);
    return () => p.removeListener?.('accountsChanged', onAccounts);
  }, [account, walletProvider, solanaOwns, closePools]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage blocked: settings last for this visit only.
    }
  }, [settings]);

  const owns = (p: LocalPool) => !!owner && p.account.toLowerCase() === owner.toLowerCase();
  const openForAccount = useMemo(
    () =>
      Object.values(pools).filter(
        (p) => !!owner && p.account.toLowerCase() === owner.toLowerCase(),
      ),
    [pools, owner],
  );
  const unlocked = openForAccount.length > 0;
  // The pool of the chain on screen; another chain's pool stays out of sight here.
  const localPool = pools[chain] ?? null;
  const here = !!localPool && owns(localPool);

  // Locks the private balance after a quiet spell, so an unattended screen stops showing it.
  useEffect(() => {
    if (!unlocked || !owner) return;
    if (!settings.autoLock) {
      keepKeyRootFor(owner, null);
      return;
    }
    const ms = settings.autoLock * 60_000;
    // The sealed root the next visit opens from lapses with the same quiet spell.
    keepKeyRootFor(owner, ms);
    let kept = Date.now();
    // Another tab in use keeps moving the time on; this one waits for what is left of it.
    const lockWhenQuiet = () => {
      const left = keyRootTimeLeft(owner);
      if (left > 1_000) timer = window.setTimeout(lockWhenQuiet, left);
      else lockNow();
    };
    let timer = window.setTimeout(lockWhenQuiet, ms);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockWhenQuiet, ms);
      if (Date.now() - kept > 30_000) {
        kept = Date.now();
        keepKeyRootFor(owner, ms);
      }
    };
    const events = ['pointerdown', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, reset));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [unlocked, owner, settings.autoLock, lockNow]);

  useEffect(
    () => (unlocked && owner ? onKeyRootForgotten(owner, closePools) : undefined),
    [unlocked, owner, closePools],
  );

  // A new version of the app waits for as long as a reload would cost something here: a new signature, more time on an
  // auto-lock that is running, or the notice of money on its way.
  useEffect(
    () =>
      holdWhile(
        () =>
          unlocked &&
          (arriving.length > 0 ||
            settings.autoLock > 0 ||
            openForAccount.some((p) => !hasKeyRoot(keyRootOf(p.chain), p.account))),
      ),
    [arriving, unlocked, settings.autoLock, openForAccount],
  );

  const record = useCallback<Session['record']>(
    (entry, id) => {
      setActivity((list) =>
        withRecorded(list, {
          ...entry,
          chain,
          id: id ?? `x${Date.now()}-${list.length}`,
          time: Date.now() / 1000,
        }),
      );
    },
    [chain],
  );

  const annotate = useCallback<Session['annotate']>((on, id, more) => {
    const key = factsKey(on, id);
    facts.current.set(key, { ...facts.current.get(key), ...more });
    saveFacts(facts.current);
    setActivity((list) => list.map((a) => (a.chain === on && a.id === id ? { ...a, ...more } : a)));
  }, []);

  const readPaidNames = useCallback(async (pool: LocalPool) => {
    const names = await pool.paidNames();
    if (!pool.isClosed()) setPaidNames((m) => ({ ...m, [pool.chain]: names }));
  }, []);
  const keepPaidName = useCallback<Session['keepPaidName']>(
    (pool, address, name) => {
      pool
        .savePaidName({ address, name, time: Date.now() / 1000 })
        .then(() => readPaidNames(pool))
        // The payment itself is done; only the name beside it is not remembered.
        .catch(() => undefined);
    },
    [readPaidNames],
  );

  // Payments already in when a pool opens are history; only the ones that come after are news.
  const told = useRef(new WeakMap<LocalPool, Set<string>>());
  const announce = useCallback(
    (pool: LocalPool) => {
      const list = pool.received();
      const before = told.current.get(pool);
      told.current.set(pool, new Set([...(before ?? []), ...list.map((r) => r.id)]));
      if (!before) startSeeing(pool.account, pool.chain, [...list, { block: pool.scannedTo() }]);
      const fresh = before ? list.filter((r) => !before.has(r.id) && !r.older) : [];
      if (fresh.length === 0) return;
      const { chain: current, settings: s } = now.current;
      const text = arrivalText(fresh, pool.chain, current, s.hideBalances);
      notify(text);
      if (s.alerts) alertOutside(text, `moor-${pool.chain}-${fresh[0]!.id}`);
    },
    [notify],
  );

  const toldWaiting = useRef(new WeakMap<LocalPool, Set<string>>());
  /** Withdrawals that left the pool and never got to their wallet: said once, Withdraw has the rest. */
  const tellWaiting = useCallback(
    (pool: LocalPool) =>
      keepAsking(() => pool.waitingWithdrawals(), { wanted: () => !pool.isClosed() }).then(
        (list) => {
          if (!list) return;
          const told = toldWaiting.current.get(pool) ?? new Set();
          toldWaiting.current.set(pool, new Set([...told, ...list.map(({ id }) => id)]));
          if (list.some(({ id }) => !told.has(id)))
            notify(
              `A withdrawal on ${chainOf(pool.chain).name} hasn’t reached its wallet. Open Withdraw to finish it.`,
            );
        },
      ),
    [notify],
  );

  const across = useRef<CrossingsHere | null>(null);
  const wasReadingOlder = useRef(new WeakSet<LocalPool>());
  const showLocal = useCallback(
    (pool: LocalPool) => {
      announce(pool);
      if (pool.readingOlder()) {
        wasReadingOlder.current.add(pool);
        setReadingOlder((all) => (all.includes(pool.chain) ? all : [...all, pool.chain]));
      } else if (wasReadingOlder.current.delete(pool)) {
        setReadingOlder((all) => all.filter((one) => one !== pool.chain));
        void tellWaiting(pool);
      }
      setPrivate((m) => ({ ...m, [pool.chain]: { ...ZERO, ...pool.balances() } }));
      setMoves((m) => ({ ...m, [pool.chain]: pool.moves() }));
      const isIn = (a: Arriving) => a.chain === pool.chain && pool.isCounted(a.block);
      const ahead = pool
        .received()
        .filter((r) => r.pending)
        .map((r) => ({
          chain: pool.chain,
          hash: r.id,
          block: r.block,
          amount: `${movedAmount(r.amount)} ${r.token}`,
          received: true,
        }));
      setArriving((l) => {
        const kept = l.filter((a) => !isIn(a) && !(a.received && a.chain === pool.chain));
        return kept.length === l.length && ahead.length === 0 ? l : [...kept, ...ahead];
      });
      // The engine's history survives a reload with its store, unlike what `record` adds.
      const entry = (
        e: Pick<Activity, 'id' | 'kind' | 'title' | 'amount'> & Partial<Activity>,
        time: number | null,
        block: number,
        hash: string | undefined,
      ): Activity => ({
        scope: 'private',
        status: 'Completed',
        ...e,
        chain: pool.chain,
        // A chain that gives no block time leaves the entry undated, and it shows under Earlier.
        ...(time === null ? {} : { time }),
        block,
        ...(hash && { hash }),
        ...(hash && factsFor(facts.current.get(factsKey(pool.chain, hash)), { hash, block })),
        ...factsFor(facts.current.get(factsKey(pool.chain, e.id)), { hash, block }),
      });
      const swaps = across.current?.swaps;
      const transfers = pool.transfers().map((t) => {
        const to = t.crossing && chainNumbered(t.crossing.toChain);
        const end = t.crossing && (t.crossing.end ?? swaps?.endOf(pool.chain, t.crossing.id));
        const now = end ? { ...t, crossing: { ...t.crossing!, end } } : t;
        const row = transferEntry(now, {
          to: to && { chain: to, token: swaps?.named(to, t.crossing!.take)?.token ?? null },
          end: t.kind === 'Deposit' ? swaps?.endAt(pool.chain, t.account) : null,
        });
        return entry(row, t.time, t.block, t.hash);
      });
      const engine = [
        ...pool.sent().map((p) =>
          entry(
            {
              id: p.id,
              kind: 'Send',
              title: `To ${p.to.slice(0, 9)}…${p.to.slice(-4)}${p.viaSwap ? ' from a swap' : ''}`,
              amount: `−${movedAmount(p.amount)} ${p.token}`,
              from: PRIVATE_BALANCE,
              to: p.to,
            },
            p.time,
            p.block,
            p.hash,
          ),
        ),
        ...pool.received().map((r) =>
          entry(
            {
              id: r.id,
              kind: 'Receive',
              status: r.pending ? 'Pending' : 'Completed',
              title: 'From a Moor address',
              amount: `+${movedAmount(r.amount)} ${r.token}`,
              to: PRIVATE_BALANCE,
            },
            r.time,
            r.block,
            r.hash,
          ),
        ),
        // The whole output, with each address it paid listed as its own send, so the rows add up to the balance.
        ...pool.swaps().map((s) =>
          entry(
            {
              id: s.id,
              kind: 'Swap',
              title: `${movedAmount(s.entered)} ${s.from} → ${s.to}`,
              amount: `+${movedAmount(s.amountOut)} ${s.to}`,
              pair: [s.from, s.to],
              sold: `${movedAmount(s.entered)} ${s.from}`,
              from: PRIVATE_BALANCE,
              to: PRIVATE_BALANCE,
              // No dollar figure: today's price would misstate what the fee was worth then.
              moorFee: { amount: s.swapFee, symbol: s.from },
            },
            s.time,
            s.block,
            s.hash,
          ),
        ),
      ].sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
      // Recorded entries sit between engine entries in time, so the merged list is ordered again; undated ones sink.
      setActivity((list) =>
        [...engine, ...withTransfers(list, transfers, pool.chain)].sort(
          (a, b) => (b.time ?? 0) - (a.time ?? 0),
        ),
      );
    },
    [announce, tellWaiting],
  );

  // An open balance follows its chain by itself: money someone sends shows up without a press.
  useEffect(() => {
    const stops = openForAccount.map((pool) =>
      watchPool(pool, pool.chain === chain, () => showLocal(pool)),
    );
    return () => stops.forEach((stop) => stop());
  }, [openForAccount, chain, showLocal]);

  const readChains = useCallback(
    async (...chains: ChainId[]) => {
      const read = async (pool: LocalPool) => {
        await pool.sync().catch(() => 0);
        showLocal(pool);
      };
      await Promise.all(openForAccount.filter((p) => chains.includes(p.chain)).map(read));
    },
    [openForAccount, showLocal],
  );
  const engines = useMemo(
    () => openForAccount.flatMap((pool) => pool.crossing ?? []),
    [openForAccount],
  );
  const crossings = useCrossings(engines, (ended) => {
    for (const one of ended) {
      if (one.isOld) continue;
      const text = endedText(one, across.current!.swaps.named, settings.hideBalances);
      notify(text);
      if (settings.alerts) alertOutside(text, `moor-crossing-${one.id}`);
    }
    void readChains(...ended.flatMap(({ from, to }) => [from, to]));
  });
  useLayoutEffect(() => {
    across.current = crossings;
  }, [crossings]);
  // A balance that opens later can name the other end of a swap that is listed already.
  const swapsNow = crossings?.swaps;
  useEffect(() => {
    if (swapsNow) openForAccount.filter((pool) => pool.crossing).forEach(showLocal);
  }, [swapsNow, openForAccount, showLocal]);

  const openPools = useCallback(
    /** `ask` false opens from the sealed root only, and fails rather than bring up the wallet unasked. */
    async (first: ChainId, ask = true) => {
      const opener = ownerOf(owner, solanaOwns ? solana : null);
      if (!opener || !poolLive(first)) throw new Error('Connect a wallet first.');
      const started = epoch.current;
      const locksBefore = locks.current;
      const wanted = () => epoch.current === started && now.current.rpc === settings.rpc;
      const arrived = () => {
        if (epoch.current === started) setPrivateComing(false);
      };
      if (!ask && comingFor.current !== started) {
        comingFor.current = started;
        setPrivateComing(true);
        setTimeout(arrived, COMING_WAIT);
      }
      /** Over whichever node: one set in between starts them again while the ones before run out. */
      const isUnderWay = (id: ChainId) =>
        Object.keys(inFlight.current).some((place) => place.startsWith(`${id} `));
      const home = keyRootOf(first);
      const willCome = (ids: readonly ChainId[]) => {
        if (epoch.current === started) setComingChains((all) => [...new Set([...all, ...ids])]);
      };
      const willNotCome = (ids: readonly ChainId[]) => {
        if (epoch.current !== started) return;
        const gone = ids.filter((id) => opened.current.has(id) || !isUnderWay(id));
        setComingChains((all) => all.filter((id) => !gone.includes(id)));
        gone.forEach((id) => setSeen(without(id)));
      };
      const others = openable.filter((id) => id !== first && !opened.current.has(id));
      // Before the wallet has signed nothing is on its way.
      if (hasKeyRoot(home, opener.address))
        willCome(opened.current.has(first) ? others : [first, ...others]);
      const openOne = (id: ChainId, mayAsk: boolean) => {
        const place = `${id} ${settings.rpc}`;
        const running = inFlight.current[place];
        if (running) return running;
        // The engine goes on reporting each answer while the pool is open; past the opening, or a lock, that would
        // leave the button on "Opening…" with nothing opening.
        let settled = false;
        // From when two nodes tell different things, no figure counts until they agree.
        let disputed = false;
        const onStep = (step: OpeningStep | null) => {
          if (settled || epoch.current !== started) return;
          if (step === 'checking') {
            disputed = true;
            setSeen(without(id));
          }
          setOpening((all) => (all[id] === step ? all : { ...all, [id]: step }));
        };
        let shown = false;
        const takeDown = () => {
          if (!shown || epoch.current !== started) return;
          shown = false;
          closePool(id);
          void openAgain.current(id).catch(() => undefined);
        };
        const opening = {
          wanted,
          onStep,
          // Closing it would cut off a transaction that is under way.
          onDoubt: () => afterWork(takeDown),
          onSeen: (balances: LocalBalances) => {
            if (settled || disputed || !wanted()) return;
            setSeen((all) => ({ ...all, [id]: { ...ZERO, ...balances } }));
          },
          onDeposits: (deposits: Deposits) => {
            if (wanted()) setEarly((all) => ({ ...all, [id]: deposits }));
          },
          mayAsk,
          payer: () => {
            const { account: address, walletProvider: provider } = now.current;
            return address && provider ? { address, provider } : null;
          },
        };
        const openEvm = async () => {
          const target = poolChain(id)!;
          // Unreadable means no check this session, never a refused relayer.
          const relayRouter = untilAnswered(() => readRelayRouter(id), {
            wanted,
            onMiss: () => onStep('silent'),
          }).catch(() => null);
          const rpcUrl = await rpcFor(id, settings.rpc || undefined);
          const relayers = id === 'local' ? localRelayers : registryRelayers;
          const { openLocalPool } = await import('../private/localPool');
          return openLocalPool(target, opener, relayers, rpcUrl, relayRouter, opening);
        };
        const openSolana = async () => {
          const [{ openSolanaPool }, target] = await Promise.all([
            import('../private/solanaPool'),
            keepAsking(() => solanaFor(settings.rpc || undefined), {
              wanted,
              onMiss: () => onStep('silent'),
            }),
          ]);
          if (!target) throw new NoAnswerError('No node answered.');
          return openSolanaPool(target, opener, opening);
        };
        const run = (async () => {
          const pool = await (SOLANA_CHAIN && id === 'solana' ? openSolana() : openEvm());
          if (!wanted()) {
            pool.close();
            return;
          }
          opened.current.add(id);
          shown = true;
          setPools((m) => ({ ...m, [id]: pool }));
          setSeen(without(id));
          setAddresses((m) => ({ ...m, [id]: pool.mainAddress }));
          showLocal(pool);
          void readPaidNames(pool).catch(() => undefined);
          // Opened right after a deposit, the scan stops short of it: read on until this moment is in.
          const readUpToNow = async () => {
            const head = await keepAsking(() => pool.head(), { wanted: () => !pool.isClosed() });
            if (head === null) return;
            const sync = async () => {
              const found = await pool.sync();
              if (found > 0 || pool.hasScanned(head)) showLocal(pool);
              return found;
            };
            await scannedPast(pool, sync, head);
          };
          // It is given up only after minutes, and the regular scan goes on all the same.
          void readUpToNow().catch(() => undefined);
          void tellWaiting(pool);
        })().finally(() => {
          settled = true;
          if (inFlight.current[place] === run) delete inFlight.current[place];
          if (epoch.current === started && (opened.current.has(id) || !isUnderWay(id))) {
            setOpening((all) => ({ ...all, [id]: null }));
            setEarly(without(id));
            willNotCome([id]);
            setDoubted((all) =>
              all.has(id) ? new Set([...all].filter((one) => one !== id)) : all,
            );
          }
          // The engine seals the root once the wallet signs; a lock that came first must win.
          if (locks.current !== locksBefore) clearKeyRoot(opener.address);
        });
        inFlight.current[place] = run;
        return run;
      };
      // What the others held last needs no node, so it does not wait for the first one to open.
      const hasBegun = (id: ChainId) => opened.current.has(id) || isUnderWay(id);
      const notBegun = new Set(others.filter((id) => !hasBegun(id)));
      import('../private/lastSeen')
        .then(({ heldHere }) =>
          [...notBegun].forEach((id) => {
            const target = poolChain(id);
            // Solana's engine tells what it held once it starts.
            if (!target) return;
            heldHere(target, opener.address).then(
              (held) => {
                if (held && notBegun.has(id) && !hasBegun(id) && wanted())
                  setSeen((all) => ({ ...all, [id]: { ...ZERO, ...held } }));
              },
              () => undefined,
            );
          }),
        )
        .catch(() => undefined);
      // The chain on screen first: it asks for the signature if this browser holds no sealed root.
      if (!opened.current.has(first))
        await keepPage(openOne(first, ask)).catch((e: unknown) => {
          arrived();
          notBegun.clear();
          willNotCome(others);
          throw e;
        });
      // The rest open from that root in the background. Only chains that share the root, and only while it is
      // sealed here, so this never asks the wallet again.
      const rest = hasKeyRoot(home, opener.address)
        ? openable.filter((id) => id !== first && !opened.current.has(id) && keyRootOf(id) === home)
        : [];
      // From here on each tells what it held by itself.
      notBegun.clear();
      willCome(rest);
      void Promise.allSettled(rest.map((id) => openOne(id, false))).then(arrived);
      willNotCome(others.filter((id) => !rest.includes(id)));
    },
    [owner, solana, solanaOwns, settings.rpc, showLocal, readPaidNames, tellWaiting, closePool],
  );
  useEffect(() => {
    openAgain.current = (id) => openPools(id, false);
  }, [openPools]);

  // What a balance was closed for in doubt can be in the store too.
  const seenByChain = useMemo(
    () => [...doubted].reduce((all, id) => without(id)(all), seen),
    [seen, doubted],
  );

  const value = useMemo<Session>(
    () => ({
      connected: !!owner,
      returning: returning && !owner,
      walletName: solanaOwns ? (solana?.name ?? '') : walletName,
      walletAddress: owner ?? '',
      walletShort: owner ? shortHex(owner) : '',
      solanaOwns,
      evmAddress: evmAccount ?? '',
      evmName: evmAccount ? walletName : '',
      payer: payer ?? '',
      payerShort: payer ? shortHex(payer) : '',
      balanceStatus,
      connectError,
      connecting,
      walletProvider: evmAccount ? walletProvider : null,
      // A Solana wallet is never on another network, and the key message is signed on any.
      wrongNetwork:
        !!evmAccount &&
        chain !== 'solana' &&
        walletChain !== null &&
        walletChain !== NETWORKS[chain].chainId,
      switchNetwork: () => {
        const p = injected();
        if (!p) return;
        keepPage(switchWalletChain(p, chain, chainOf(chain).name, chainOf(chain).native))
          .then(() => notify(`Wallet switched to ${chainOf(chain).name}`))
          .catch(() => notify("Your wallet didn't switch networks.", 'error'));
      },
      notify,
      publicByChain: {
        // With no wallet of its kind connected there is nothing on a network, which is not the same as unread.
        ...Object.fromEntries(
          (owner ? countedChains(chain) : [])
            .filter((c) => (c.id === 'solana' ? !solana : !evmAccount))
            .map((c) => [c.id, ZERO]),
        ),
        ...publicByChain,
      },
      privateByChain,
      seenByChain,
      comingChains,
      readingOlder,
      privateMoves,
      allLoading,
      silentChains,
      loadAllChains: () => {
        if (!owner) return;
        const round = ++reading.current;
        const current = () =>
          reading.current === round &&
          now.current.owner === owner &&
          now.current.account === account &&
          now.current.rpc === settings.rpc;
        setAllLoading(true);
        setSilent([]);
        // The page waits for each network's first try only; one that missed it fills in when it answers.
        const asked = [
          ...(evmAccount ? CHAINS.map((c) => ({ ...c, wallet: evmAccount })) : []),
          ...countedChains(chain).flatMap((c) =>
            c.id === 'solana' && solana ? [{ ...c, wallet: solana.address }] : [],
          ),
        ];
        const firstTries = asked.map(
          (c) =>
            new Promise<void>((tried) => {
              void keepAsking(
                () => readBalances(c.id, c.native, c.wallet, settings.rpc || undefined),
                {
                  wanted: current,
                  onMiss: () => {
                    if (current()) setSilent((l) => (l.includes(c.id) ? l : [...l, c.id]));
                    tried();
                  },
                },
              ).then((b) => {
                if (b && current()) {
                  setPublic((m) => withBalances(m, c.id, b));
                  setSilent((l) => (l.includes(c.id) ? l.filter((id) => id !== c.id) : l));
                }
                tried();
              });
            }),
        );
        void Promise.all(firstTries).then(() => {
          if (reading.current === round) setAllLoading(false);
        });
      },
      unlocked: here,
      chain,
      switchingTo,
      // The loading state starts here, in the event, rather than inside the reading effect.
      setChain: (c) => {
        if (c === chain || switchingTo) return Promise.resolve(false);
        setSwitchingTo(c);
        const net = chainOf(c);
        // With a wallet the new network's balances are the load; otherwise a gas read confirms its RPC answers.
        const holder = c === 'solana' ? (solana?.address ?? null) : evmAccount;
        const load = holder
          ? readBalances(c, net.native, holder, settings.rpc || undefined).then((b) => {
              preloaded.current = `${holder}:${c}`;
              setPublic((m) => withBalances(m, c, b));
              setBalanceStatus('live');
            })
          : c === 'solana'
            ? Promise.resolve()
            : gasPrice(c, settings.rpc || undefined).then(() => undefined);
        return (
          load
            // The switch re-renders the whole app, so it renders as a transition the phone can slice into short tasks.
            .then(() => {
              startTransition(() => setChain(c));
              return true;
            })
            .catch(() => {
              notify(
                `Could not reach ${net.name}. You are still on ${chainOf(chain).name}.`,
                'error',
              );
              return false;
            })
            .finally(() => setSwitchingTo(null))
        );
      },
      publicBalance: publicByChain[chain] ?? ZERO,
      privateBalance: privateByChain[chain] ?? ZERO,
      activity: allActivity.filter((a) => a.chain === chain),
      allActivity,
      moorAddress: here ? (addresses[chain] ?? '') : '',
      settings,
      setSettings: (patch) => setAll((s) => ({ ...s, ...patch })),
      connect: (provider, name, { beside = false } = {}) => {
        const p = provider ?? (window as unknown as { ethereum?: Eip1193 }).ethereum;
        setConnectError('');
        if (!p) {
          setConnectError(NO_WALLET);
          return;
        }
        pickedByHand.current = true;
        setConnecting(true);
        // A wallet can answer an older request late, or refuse a second one while the first is still open in it.
        const attempt = ++connectAttempt.current;
        const latest = () => attempt === connectAttempt.current;
        const ownerThen = solanaOwner();
        keepPage(requestAccount(p))
          .then((a) => {
            if (!a) return;
            setConnectError('');
            // Only now does the app sign with the new wallet; a refused request keeps the one already connected.
            setProvider(provider ?? null);
            const last = now.current.account;
            if (last && a.toLowerCase() !== last.toLowerCase()) {
              if (!solanaOwner()) closePools();
              setPublic(onSolanaOnly);
            }
            // A Solana wallet that took the private balance while this request was open keeps it.
            if (!beside && solanaOwner() === ownerThen) {
              setSolanaOwner(null);
              setSolanaOwns(false);
            }
            if (now.current.chain !== 'solana') setBalanceStatus('loading');
            setAccount(a);
            setWalletProvider(p);
            setWalletName(name ?? walletLabel(p));
            rememberWallet(name ?? walletLabel(p));
          })
          .catch(() => {
            if (latest()) setConnectError("Your wallet didn't connect. Open it and try again.");
          })
          .finally(() => {
            if (latest()) setConnecting(false);
          });
      },
      ownWithSolana: () => {
        const wallet = solanaWallet();
        if (!wallet) return;
        pickedByHand.current = true;
        setConnectError('');
        setSolanaOwner(wallet.name);
        setSolanaOwns(true);
        if (!account && SOLANA_CHAIN && chain !== 'solana') {
          setBalanceStatus('loading');
          setChain('solana');
        }
      },
      disconnect: () => {
        forgetWallet();
        closePools();
        setReturning(false);
        setSolanaOwns(false);
        setProvider(null);
        setWalletProvider(null);
        setWalletName('');
        setAccount(null);
        disconnectSolana();
        setBalanceStatus('idle');
        setPublic({});
      },
      lock: lockNow,
      record,
      annotate,
      refreshBalance: () => {
        // After a failed read there is no figure on screen to keep, so the wait shows.
        setBalanceStatus((s) => (s === 'error' ? 'loading' : s));
        setBalanceRead((n) => n + 1);
      },
      // Only the chain the pool was opened on; on any other nothing may plan, quote or send through it.
      localPool: here ? localPool : null,
      deposits: (here ? localPool.deposits : early[chain]) ?? null,
      openPools: openForAccount,
      crossings,
      readChains,
      paidNames,
      keepPaidName,
      // The engine is loaded on demand, only on a chain with a deployed pool.
      ...(poolLive(chain)
        ? {
            openLocal: () => openPools(chain),
          }
        : {}),
      syncLocal: async () => {
        if (!here) return 0;
        const found = await localPool.sync();
        showLocal(localPool);
        return found;
      },
      opening: opening[chain] ?? null,
      reopening: !here && !!owner && reopening === reopeningId(chain, owner, settings.rpc),
      privateComing: privateComing || doubted.size > 0,
      arriving: arriving.filter((a) => a.chain === chain),
      expectArrival: (a) => setArriving((l) => [...l, a]),
    }),
    [
      switchingTo,
      crossings,
      readChains,
      owner,
      solanaOwns,
      account,
      evmAccount,
      payer,
      solana,
      walletChain,
      notify,
      allLoading,
      silentChains,
      balanceStatus,
      connectError,
      connecting,
      walletProvider,
      walletName,
      here,
      early,
      chain,
      publicByChain,
      privateByChain,
      seenByChain,
      comingChains,
      readingOlder,
      privateMoves,
      allActivity,
      settings,
      record,
      annotate,
      closePools,
      lockNow,
      localPool,
      openForAccount,
      paidNames,
      keepPaidName,
      addresses,
      openPools,
      opening,
      reopening,
      returning,
      privateComing,
      doubted,
      showLocal,
      arriving,
    ],
  );

  // A new visit, a new connection or a switch to another chain with a Pool opens the private balance from the sealed
  // root, with no prompt. Before the paint, so no page asks for a signature it does not need.
  useLayoutEffect(() => {
    if (!owner || here || !poolLive(chain)) return;
    if (!hasKeyRoot(keyRootOf(chain), owner)) return;
    const id = reopeningId(chain, owner, settings.rpc);
    if (reopened.current === id) return;
    reopened.current = id;
    setReopening(id);
    // A failed reopen leaves the open button; the sealed root stays, so pressing it needs no signature either.
    openPools(chain, false)
      .catch(() => undefined)
      .finally(() => setReopening((running) => (running === id ? '' : running)));
  }, [openPools, owner, walletProvider, chain, here, settings.rpc]);

  // Another node ends the openings that were on their way over the one before. The chain on screen is opened above.
  const openedOver = useRef(settings.rpc);
  useEffect(() => {
    if (openedOver.current === settings.rpc) return;
    openedOver.current = settings.rpc;
    if (here) openPools(chain, false).catch(() => undefined);
  }, [openPools, chain, here, settings.rpc]);

  // Someone who has not signed yet can read what to sign while the pool's history comes in: it is the same for every
  // wallet. The public balance goes first.
  useEffect(() => {
    const target = poolChain(chain);
    if (!owner || here || !target || (payer && balanceStatus !== 'live')) return;
    if (hasKeyRoot(keyRootOf(chain), owner)) return;
    Promise.all([import('../private/poolHistory'), rpcFor(chain, settings.rpc || undefined)]).then(
      ([{ readHistoryAhead }, rpcUrl]) => readHistoryAhead(target, rpcUrl),
      // Opening the balance reads it then.
      () => undefined,
    );
  }, [owner, payer, balanceStatus, chain, here, settings.rpc]);

  const newMoney = useNewMoney(value.walletAddress, value.allActivity);
  const status = useMemo<SessionStatus>(
    () => ({
      connected: value.connected,
      returning: value.returning,
      walletAddress: value.walletAddress,
      walletShort: value.walletShort,
      unlocked: value.unlocked,
      reopening: value.reopening,
      deposits: value.deposits,
      moorAddress: value.moorAddress,
      chain: value.chain,
      switchingTo: value.switchingTo,
      connectError: value.connectError,
      hideBalances: value.settings.hideBalances,
      newMoney,
    }),
    [
      value.connected,
      value.returning,
      value.walletAddress,
      value.walletShort,
      value.unlocked,
      value.reopening,
      value.deposits,
      value.moorAddress,
      value.chain,
      value.switchingTo,
      value.connectError,
      value.settings.hideBalances,
      newMoney,
    ],
  );

  const dismissToast = useCallback(
    (id: number) => setToasts((list) => list.filter((t) => t.id !== id)),
    [],
  );
  const toastStack = useMemo(() => ({ toasts, dismissToast }), [toasts, dismissToast]);

  return (
    <Ctx.Provider value={value}>
      <StatusCtx.Provider value={status}>
        <ToastCtx.Provider value={toastStack}>{children}</ToastCtx.Provider>
      </StatusCtx.Provider>
    </Ctx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}

/** The slow-changing session facts only; see SessionStatus. */
// eslint-disable-next-line react-refresh/only-export-components -- reads the provider above
export function useSessionStatus() {
  const s = useContext(StatusCtx);
  if (!s) throw new Error('useSessionStatus must be used inside SessionProvider');
  return s;
}

/** The notice stack, for the toaster alone. */
// eslint-disable-next-line react-refresh/only-export-components -- reads the provider above
export function useToasts() {
  const s = useContext(ToastCtx);
  if (!s) throw new Error('useToasts must be used inside SessionProvider');
  return s;
}

/** Balance text that respects the "hide balances" setting. */
// eslint-disable-next-line react-refresh/only-export-components -- reads the same context as useSession
export function useMask() {
  const { settings } = useSession();
  return (text: string) => (settings.hideBalances ? '••••' : text);
}
