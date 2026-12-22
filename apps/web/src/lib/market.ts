import { LOCAL_CHAIN } from './localChain';
import { isBypassing } from './bypass';
import { NETWORKS } from './onchain';
import { poolChain } from './poolChains';
import { ROBINHOOD_TOKENS, type RobinhoodSymbol, type TokenCategory } from './robinhoodTokens';
import { customToken, customTokens, type CustomToken } from './tokens';

/** Chains, tokens, live prices and Moor's fees. Every figure here is either fixed by Moor or read live. */

/** The tokens MOOR lists, with names it checked. */
export type ListedSymbol =
  'ETH' | 'BNB' | 'USDC' | 'USDT' | 'DAI' | 'WBTC' | 'USDG' | RobinhoodSymbol;

/**
 * A token's key in the app: a listed symbol, or the label of a token added by address or found in the pool
 * ("AAPL·aF3D", tokens.ts), which no listed symbol can equal.
 */
export type Symbol = string;

export type Token = {
  symbol: Symbol;
  name: string;
  decimals: number;
  category?: TokenCategory;
  /** Set for a token MOOR does not list: anyone can deploy a contract with any name (ADR-0047). */
  custom?: CustomToken;
};

/** `decimals` here are display places, not the token's base units. */
export const TOKENS: Token[] = [
  { symbol: 'ETH', name: 'Ethereum', decimals: 6, category: 'Majors' },
  { symbol: 'BNB', name: 'BNB', decimals: 5, category: 'Majors' },
  { symbol: 'USDC', name: 'USD Coin', decimals: 2, category: 'Stablecoins' },
  { symbol: 'USDT', name: 'Tether USD', decimals: 2, category: 'Stablecoins' },
  { symbol: 'DAI', name: 'Dai', decimals: 2, category: 'Stablecoins' },
  { symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, category: 'Majors' },
  { symbol: 'USDG', name: 'Global Dollar', decimals: 2, category: 'Stablecoins' },
  ...ROBINHOOD_TOKENS.map(({ symbol, name, category, decimals }) => ({
    symbol,
    name,
    category,
    // Bitcoin's own eight places; the 18 of the others would only be noise.
    decimals: decimals === 8 ? 8 : 6,
  })),
];

const customInfo = (t: CustomToken): Token => ({
  symbol: t.label,
  name: t.name,
  decimals: Math.min(6, t.decimals),
  custom: t,
});

export const tokenInfo = (s: Symbol): Token => {
  const listed = TOKENS.find((t) => t.symbol === s);
  if (listed) return listed;
  const custom = customToken(s);
  return custom ? customInfo(custom) : { symbol: s, name: s, decimals: 6 };
};

export const isListed = (s: Symbol) => TOKENS.some((t) => t.symbol === s);

const plain = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * Whether a token Moor does not list goes by the symbol or name of one it does. Ask only about a contract that is not
 * the listed one: the copy may be an honest bridge of the same coin, but it is not the token people know by that name.
 */
export const copiesListed = (t: { symbol: string; name: string }) =>
  TOKENS.some((l) => plain(l.symbol) === plain(t.symbol) || plain(l.name) === plain(t.name));

/** The token an amount is in ("+9.9 USDC" is USDC), when it is one the app knows. */
export function symbolOf(amount: string): Symbol | undefined {
  const tail = /(\S+)\s*$/.exec(amount)?.[1];
  return tail && (isListed(tail) || customToken(tail)) ? tail : undefined;
}

export type ChainId = 'base' | 'robinhood' | 'ethereum' | 'arbitrum' | 'optimism' | 'bnb' | 'local';

export type Chain = { id: ChainId; name: string; short: string; native: Symbol; color: string };

/**
 * Moor's six chains (ADR-0031), each its own pool and its own anonymity set; the native coin pays gas there.
 * Robinhood Chain comes first because Moor launches there (ADR-0032 R2, ADR-0042). Naming a chain here is not a claim that Moor runs on it.
 */
export const CHAINS: Chain[] = [
  { id: 'robinhood', name: 'Robinhood Chain', short: 'RH', native: 'ETH', color: '#2a2f2c' },
  { id: 'base', name: 'Base', short: 'BASE', native: 'ETH', color: '#0052ff' },
  { id: 'ethereum', name: 'Ethereum', short: 'ETH', native: 'ETH', color: '#627eea' },
  { id: 'arbitrum', name: 'Arbitrum', short: 'ARB', native: 'ETH', color: '#28a0f0' },
  { id: 'optimism', name: 'Optimism', short: 'OP', native: 'ETH', color: '#ff0420' },
  { id: 'bnb', name: 'BNB Chain', short: 'BNB', native: 'BNB', color: '#f0b90b' },
];

/** Dev only (localChain.ts): a local chain with a real pool. Kept out of CHAINS, so portfolio totals and registries skip it. */
const LOCAL: Chain = {
  id: 'local',
  name: 'Localhost',
  short: 'LOCAL',
  native: 'ETH',
  color: '#7d8580',
};

/** The networks the picker offers. */
export const NETWORK_CHOICES: Chain[] = LOCAL_CHAIN ? [...CHAINS, LOCAL] : CHAINS;

export const chainOf = (id: ChainId): Chain =>
  id === 'local' ? LOCAL : CHAINS.find((c) => c.id === id)!;

/**
 * Whether a Moor pool is deployed on a chain, so its final actions (move in, swap, send, withdraw) can go through: the
 * dev-only local test chain, and Robinhood Chain once its pool is configured (poolChains.ts). Every chain still shows
 * the full Private screens; where this is false their primary button reads COMING_SOON and stays disabled.
 */
export const poolLive = (id: ChainId, live: (id: ChainId) => boolean = (c) => !!poolChain(c)) =>
  live(id);

/** The primary button's label on a chain with no pool. */
export const COMING_SOON = 'Coming soon';

/** A primary button's label and state: the caller's own on a live chain, otherwise disabled as COMING_SOON. */
export const poolAction = (live: boolean, label: string, disabled = false) =>
  live ? { label, disabled } : { label: COMING_SOON, disabled: true };

/** The network the app opens on: the local test chain while a developer runs one, otherwise the first chain. */
export const startChain = (local = LOCAL_CHAIN): ChainId => (local ? 'local' : CHAINS[0]!.id);

/**
 * Listed tokens per chain: native USDC only (no USDC.e), no cDAI (new cDAI is paused, 2026-12-09). Robinhood Chain: ETH, Paxos USDG (the only
 * stablecoin Robinhood's docs list, 2026-12-09) and its most traded tokens (robinhoodTokens.ts).
 */
const POOL_ASSETS: Record<ChainId, ListedSymbol[]> = {
  ethereum: ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC'],
  arbitrum: ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC'],
  base: ['ETH', 'USDC', 'USDT', 'DAI'],
  optimism: ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC'],
  robinhood: ['ETH', 'USDG', ...ROBINHOOD_TOKENS.map((t) => t.symbol)],
  bnb: ['BNB', 'USDC', 'USDT', 'DAI'],
  local: [
    'ETH',
    'USDC',
    ...(LOCAL_CHAIN?.dai ? (['DAI'] as const) : []),
    // A dev chain that forks Robinhood Chain has its tokens too.
    ...(LOCAL_CHAIN?.swap?.kind === 'uniswap' ? ROBINHOOD_TOKENS.map((t) => t.symbol) : []),
  ],
};

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether Moor lists the token at this address, so an entry the user added for it earlier would show it twice. */
const listedAt = (id: ChainId, address: string) =>
  [...(poolChain(id)?.tokens ?? []), ...Object.values(NETWORKS[id].tokens)].some(
    (t) => !!t && sameAddress(t.address, address),
  );

/** The chain's listed tokens, then the ones added by address or found in its pool. */
export const tokensFor = (id: ChainId): Token[] => [
  ...POOL_ASSETS[id].map(tokenInfo),
  ...customTokens(id)
    .filter((c) => !listedAt(id, c.address))
    .map(customInfo),
];

/** Dev only: a local fork of Robinhood Chain has the same tokens at the same addresses. */
const FORK: ChainId[] = LOCAL_CHAIN?.swap?.kind === 'uniswap' ? ['robinhood', 'local'] : [];

/** Whether a list of every network leaves out this chain's token because `current`, its fork or original, shows it. */
export const shownByTwin = (
  id: ChainId,
  symbol: Symbol,
  current: ChainId,
  fork: ChainId[] = FORK,
) =>
  id !== current &&
  fork.includes(id) &&
  fork.includes(current) &&
  fork.every((c) => POOL_ASSETS[c].some((s) => s === symbol));

/** The dollar stablecoin a chain's screens start on: USDC where it exists, otherwise USDG. */
export const stableFor = (id: ChainId): Symbol =>
  POOL_ASSETS[id].includes('USDC') ? 'USDC' : 'USDG';

/** Current USD prices from the live feed (prices.ts); a symbol is missing until the feed has priced it. */
export const PRICE: Partial<Record<Symbol, number>> = {};

export const setPrices = (next: Partial<Record<Symbol, number>>) => {
  Object.assign(PRICE, next);
};

export const priceOf = (s: Symbol): number | null => PRICE[s] ?? null;

/** Dollar value of an amount, or null while its price is unknown. */
export const usdOf = (amount: number, s: Symbol): number | null => {
  const p = priceOf(s);
  return p === null ? null : amount * p;
};

export type Balances = Record<Symbol, number>;

export const ZERO_BALANCES: Balances = Object.fromEntries(TOKENS.map((t) => [t.symbol, 0]));

/**
 * Moor fees, each taken on the amount entered: moving in 0.15%, leaving private for any 0x wallet (the user's own
 * included) 0.15%, swap 0.20%. Sending to a Moor address is free. The pool rounds each fee to the nearest base unit,
 * so these rates are for display; the builder computes the exact fee.
 */
export const FEE = { deposit: 0.0015, privateSwap: 0.002, withdraw: 0.0015 };

/** A swap quote's error when no Uniswap pool connects the pair, directly or through WETH (route.ts). */
export const NO_ROUTE = 'No Uniswap pool trades this pair';

/** Price protection of 1 (100%) means no protection: the swap fills at any price. */
export const NO_PROTECTION = 1;

/** Below this much of the native coin in the private balance, a deposit of another token suggests adding some. */
export const NATIVE_NUDGE_USD = 5;

/**
 * Where relayers can only be paid from a private note of the native coin, a deposit of only tokens would leave every
 * private action sent from the wallet. Returns how much native coin to suggest moving in too, or null when no nudge
 * applies: the fee comes out of the amount (ADR-0049), the wallet sends anyway, the deposit is the native coin, the
 * private side already holds enough, the wallet has none, or the price is unknown.
 */
export function nativeNudge({
  depositing,
  native,
  relay,
  feeFromAmount,
  privateNative,
  walletNative,
  price,
}: {
  depositing: Symbol;
  native: Symbol;
  relay: 'network' | 'self';
  feeFromAmount: boolean;
  privateNative: number;
  walletNative: number;
  price: number | null;
}): number | null {
  if (feeFromAmount || relay === 'self' || depositing === native || !price || walletNative <= 0)
    return null;
  if (privateNative * price >= NATIVE_NUDGE_USD) return null;
  return Math.min(NATIVE_NUDGE_USD / price, walletNative);
}

/** How much native coin to suggest when a relayer fee has no note to come from: the nudge's amount, or three fees if more. */
export const feeTopUp = (fee: number, price: number | null) =>
  Math.max(price ? NATIVE_NUDGE_USD / price : 0, fee * 3);

/** A fee rate as shown everywhere in the app, e.g. 0.0015 as "0.15%". */
export const feePct = (rate: number) => `${(rate * 100).toFixed(2)}%`;

/** settings.relayerId for the stake-weighted random pick within the price band (ADR-0029). */
export const AUTO_RELAYER = 'auto';

/** A relayer staked in a Moor registry, with the fixed fee it publishes per chain and token, in token units. */
export type StakedRelayer = {
  address: string;
  short: string;
  url: string;
  host: string;
  staked: bigint;
  fees: Partial<Record<ChainId, Partial<Record<Symbol, number>>>>;
};

// Set by registry.ts once it reads the registry; empty until then and when no registry is configured.
let staked: StakedRelayer[] = [];
export const setStakedRelayers = (list: StakedRelayer[]) => {
  staked = list;
};

// Dev only: the local test chain's own registry (registry.ts); empty when no local relayer runs.
let localStaked: StakedRelayer[] = [];
export const setLocalRelayers = (list: StakedRelayer[]) => {
  localStaked = list;
};

/** A relayer as offered for one token on one chain. `id` is what settings.relayerId stores. */
export type RelayerChoice = {
  id: string;
  address: string;
  host: string;
  fee: number;
  stake: bigint;
};

/** Relayers that can submit `s` on `chain`, cheapest first. */
export function relayerChoices(chain: ChainId, s: Symbol): RelayerChoice[] {
  const list = chain === 'local' ? localStaked : staked;
  return list
    .filter((r) => !isBypassing(r.address))
    .flatMap((r) => {
      const fee = r.fees[chain]?.[s];
      return fee === undefined
        ? []
        : [{ id: r.address.toLowerCase(), address: r.short, host: r.host, fee, stake: r.staked }];
    })
    .sort((a, b) => a.fee - b.fee);
}

/** The saved relayer if it can submit `s`, else the first choice (the cheapest); null when none can. */
export const relayerOf = (chain: ChainId, id: string, s: Symbol): RelayerChoice | null => {
  const list = relayerChoices(chain, s);
  return list.find((r) => r.id === id.toLowerCase()) ?? list[0] ?? null;
};

export const relayerFee = (chain: ChainId, s: Symbol, relayerId: string) =>
  relayerOf(chain, relayerId, s)?.fee ?? 0;

/** A token-unit fee in whole 1e-12 units, so the band bound compares integers: in floats 0.0003 * 1.2 < 0.00036. */
const picoUnits = (fee: number) => Math.round(fee * 1e12);

/** Relayers quoting at most 1.2 times the cheapest fee, bound included, cheapest first (ADR-0028). */
export function relayerBand(chain: ChainId, s: Symbol): RelayerChoice[] {
  const list = relayerChoices(chain, s);
  const cheapest = list[0];
  if (!cheapest) return [];
  const ceiling = picoUnits(cheapest.fee) * 12;
  return list.filter((r) => picoUnits(r.fee) * 10 <= ceiling);
}

/** A uniform bigint in [0, bound): crypto random bits, redrawn while at or above the bound. */
function randomBelow(bound: bigint): bigint {
  const bits = (bound - 1n).toString(2).length;
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  for (;;) {
    crypto.getRandomValues(bytes);
    bytes[0] = (bytes[0] ?? 0) & (0xff >> (bytes.length * 8 - bits));
    const value = bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n);
    if (value < bound) return value;
  }
}

/** The relayer whose share of the stake total holds `point`. */
function indexByStake(band: RelayerChoice[], point: bigint): number {
  let left = point;
  return band.findIndex((r) => {
    if (left < r.stake) return true;
    left -= r.stake;
    return false;
  });
}

/**
 * The order the wallet tries relayers in, drawn once per transaction: the price band by stake, without replacement,
 * then the rest from the lowest fee up. The same rule as orderRelayers in @moor/shielded (ADR-0029). A relayer with
 * no stake is drawn only after every staked one in the band; a band with no stake at all is drawn uniformly.
 */
export function drawRelayers(
  chain: ChainId,
  s: Symbol,
  random: (bound: bigint) => bigint = randomBelow,
): RelayerChoice[] {
  const band = relayerBand(chain, s);
  const rest = relayerChoices(chain, s).slice(band.length);
  const order: RelayerChoice[] = [];
  while (band.length > 1) {
    const total = band.reduce((sum, r) => sum + r.stake, 0n);
    order.push(
      ...band.splice(
        total > 0n ? indexByStake(band, random(total)) : Number(random(BigInt(band.length))),
        1,
      ),
    );
  }
  return [...order, ...band, ...rest];
}

export const decimalsOf = (s: Symbol) => tokenInfo(s).decimals;

export function fmt(n: number, max = 6) {
  if (!Number.isFinite(n) || n === 0) return '0';
  return n.toLocaleString('en-US', { maximumFractionDigits: max });
}

/**
 * A balance for the line under the amount: two places from 1 up, four significant figures below it. Rounded down, so
 * the figure never promises more than is there; Max still takes the exact balance.
 */
export function shortAmount(n: number) {
  if (!(n > 0)) return '0';
  const places = n >= 1 ? 2 : Math.min(8, 3 - Math.floor(Math.log10(n)));
  return fmt(floorTo(n, places), places);
}

/** Number as typed input text: fixed decimals, no exponent form, no trailing zeros. */
export function toInput(n: number, decimals: number) {
  if (!(n > 0)) return '';
  const text = n.toFixed(decimals);
  if (!text.includes('.')) return text;
  // A backward scan instead of a trailing-zero regex, which backtracks polynomially (CodeQL js/polynomial-redos).
  let end = text.length;
  while (text[end - 1] === '0') end--;
  if (text[end - 1] === '.') end--;
  return text.slice(0, end);
}

/** Largest amount with these decimals that does not exceed n. */
export const floorTo = (n: number, decimals: number) =>
  Math.floor(n * 10 ** decimals) / 10 ** decimals;

/** Figures kept of a share. A balance reaches the page as a number good for about 15; past that it can say too much. */
const SHARE_DIGITS = 12;

/** Input text for a share of a balance, rounded down. */
export function shareText(n: number, decimals: number) {
  if (!(n > 0)) return '';
  const places = Math.min(decimals, Math.max(SHARE_DIGITS - 1 - Math.floor(Math.log10(n)), 0));
  return toInput(floorTo(n, places), places);
}

/**
 * Input text for all of a private balance: every digit, so it reads back as the same number, which the engine takes to
 * mean every unit of it (localPool.ts). Fewer places would ask for more than there is, or leave dust behind.
 */
export function allText(n: number) {
  const text = String(n);
  return n > 0 && /^[\d.]+$/.test(text) ? text : toInput(n, 18);
}

/** What Max leaves in the wallet for the deposit's own gas: about four times what one costs on Robinhood Chain. */
export const DEPOSIT_GAS_RESERVE = 0.0001;

/** The most of a wallet balance a deposit can take. */
export const depositable = (token: Symbol, balance: number, native: Symbol) =>
  token === native ? Math.max(balance - DEPOSIT_GAS_RESERVE, 0) : balance;

// One formatter for all: toLocaleString builds a new one per call, which shows wherever figures update every frame.
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const usd = (n: number) => USD.format(n);

/** A dollar figure, or a dash while the price is unknown. */
export const usdText = (n: number | null) => (n === null ? '$ —' : usd(n));

/** Length band of a typed or quoted amount, so long figures step down a size instead of running under the token button. */
export const amountLength = (amount: string) =>
  amount.length > 10 ? 'xl' : amount.length > 7 ? 'l' : undefined;

export type Activity = {
  id: string;
  chain: ChainId;
  /** Whether the action itself is readable onchain: a deposit or a payout to a 0x wallet is, a private send is not. */
  scope: 'public' | 'private';
  kind: 'Swap' | 'Send' | 'Receive' | 'Deposit' | 'Withdraw';
  title: string;
  amount: string;
  status: 'Completed' | 'Pending' | 'Failed';
  /** Unix seconds of the action. Absent only when the chain gave no time for it. */
  time?: number;
  /** Display text kept by older entries ("Just now", "Dec 17, 3:45 PM"); read only when `time` is missing. */
  when?: string;
  /** Explorer page for a real transaction. */
  link?: string;
  /** A swap's two tokens, sold then bought, and what was sold ("4,741.39 USDC"). */
  pair?: [Symbol, Symbol];
  sold?: string;
  /** Onchain facts recorded when the action happened; any of them can be missing, and older entries have none. */
  hash?: string;
  block?: number;
  /** A 0x wallet, a Moor address, or PRIVATE_BALANCE. */
  from?: string;
  to?: string;
  /** The account that submitted the transaction. */
  sender?: string;
  /** True when a relayer submitted it, false when the connected wallet did. */
  relayed?: boolean;
  moorFee?: PaidAmount;
  relayerFee?: PaidAmount;
  /** Gas the transaction burned, whoever paid it. */
  gas?: PaidAmount;
};

/** Stands for the user's own private balance as the source or destination of an entry. */
export const PRIVATE_BALANCE = 'private';

/** An amount paid, with its dollar value at the time when the price was known. */
export type PaidAmount = { amount: number; symbol: Symbol; usd?: number };

/** A fee or gas figure ready to store on an entry; the dollar value is left out while the price is unknown. */
export function paid(amount: number, symbol: Symbol): PaidAmount {
  const value = usdOf(amount, symbol);
  return value === null ? { amount, symbol } : { amount, symbol, usd: value };
}
