import { CHAINS, type Chain, type ChainId } from './chains';
import { SOLANA_CHAIN, SOLANA_MAINNET } from './solanaChain';
import { LOCAL_CHAIN } from './localChain';
import { isBypassing } from './bypass';
import { readAsLatin } from './lookAlikes';
import { NETWORKS } from './onchain';
import { poolChain } from './poolChains';
import { ROBINHOOD_TOKENS, type RobinhoodSymbol, type TokenCategory } from './robinhoodTokens';
import { SOLANA_CATEGORIES } from './solanaTokens';
import { customToken, customTokens, type CustomToken } from './tokens';

export { CHAINS, type Chain, type ChainId };

/** Chains, tokens, live prices and Moor's fees. Every figure here is either fixed by Moor or read live. */

/** The tokens MOOR lists, with names it checked. */
export type ListedSymbol =
  'ETH' | 'BNB' | 'SOL' | 'USDC' | 'USDT' | 'DAI' | 'WBTC' | 'USDG' | RobinhoodSymbol;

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
const MOST_CHAINS: Token[] = [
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

/** Those Moor lists only on Solana; a coin that is on other networks too already has its entry. */
const ONLY_SOLANA: Token[] = SOLANA_CHAIN
  ? [
      { symbol: 'SOL', name: 'Solana', decimals: 6, category: 'Majors' },
      ...SOLANA_CHAIN.tokens
        .filter(({ symbol }) => !MOST_CHAINS.some((t) => t.symbol === symbol))
        .map(({ symbol, name }) => {
          const category = SOLANA_CATEGORIES[symbol];
          const decimals = category === 'Stablecoins' ? 2 : 6;
          return { symbol, name, decimals, ...(category && { category }) };
        }),
    ]
  : [];

export const TOKENS: Token[] = [...MOST_CHAINS, ...ONLY_SOLANA];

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

/** A name as the eye takes it in: no matter the alphabet, and with 0 and 1 read as letters. */
const plain = (s: string) =>
  readAsLatin(s)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/0/g, 'o')
    .replace(/[1i]/g, 'l');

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

/** Dev only (localChain.ts): a local chain with a real pool. Kept out of CHAINS, so portfolio totals and registries skip it. */
const LOCAL: Chain = {
  id: 'local',
  name: 'Localhost',
  short: 'LOCAL',
  native: 'ETH',
  color: '#7d8580',
};

/** Solana, where a build knows a pool on it (solanaChain.ts). Kept out of CHAINS for the same reason. */
const SOLANA: Chain = {
  id: 'solana',
  name: 'Solana',
  short: 'SOL',
  native: 'SOL',
  color: '#14151a',
};

/** The networks the picker offers. */
export const NETWORK_CHOICES: Chain[] = [
  ...CHAINS,
  ...(SOLANA_CHAIN ? [SOLANA] : []),
  ...(LOCAL_CHAIN ? [LOCAL] : []),
];

export const chainOf = (id: ChainId): Chain =>
  id === 'local' ? LOCAL : id === 'solana' ? SOLANA : CHAINS.find((c) => c.id === id)!;

/**
 * The networks whose money adds up on one page while the app is on `on`: Moor's own, and Solana where it has a pool.
 * The local test chain only counts while the app is on play money.
 */
export function countedChains(on: ChainId, solana = SOLANA_CHAIN, local = LOCAL_CHAIN): Chain[] {
  const playSolana = solana !== null && solana.chainId !== SOLANA_MAINNET;
  const playing = on === 'local' || (on === 'solana' && playSolana);
  return [...(local && playing ? [LOCAL] : []), ...CHAINS, ...(solana ? [SOLANA] : [])];
}

/**
 * Whether a Moor pool is deployed on a chain, so its final actions (move in, swap, send, withdraw) can go through: the
 * dev-only local test chain, and each chain whose pool the build names (poolChains.ts). Every chain still shows
 * the full Private screens; where this is false their primary button reads COMING_SOON and stays disabled.
 */
export const poolLive = (
  id: ChainId,
  live: (id: ChainId) => boolean = (c) =>
    c === 'solana' ? SOLANA_CHAIN !== null : poolChain(c) !== null,
) => live(id);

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
const POOL_ASSETS: Record<ChainId, Symbol[]> = {
  ethereum: ['ETH', 'USDC', 'USDT', 'DAI', 'WBTC'],
  base: ['ETH', 'USDC', 'USDT', 'DAI'],
  robinhood: ['ETH', 'USDG', ...ROBINHOOD_TOKENS.map((t) => t.symbol)],
  bnb: ['BNB', 'USDC', 'USDT', 'DAI'],
  solana: ['SOL', ...(SOLANA_CHAIN?.tokens ?? []).map((t) => t.symbol)],
  local: [
    'ETH',
    'USDC',
    ...(LOCAL_CHAIN?.dai ? (['DAI'] as const) : []),
    // A dev chain that forks Robinhood Chain has its tokens too.
    ...(LOCAL_CHAIN?.swap?.kind === 'uniswap'
      ? (['USDG', ...ROBINHOOD_TOKENS.map((t) => t.symbol)] as const)
      : []),
  ],
};

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether Moor lists the token at this address, so an entry the user added for it earlier would show it twice. */
const listedAt = (id: ChainId, address: string) =>
  [...(poolChain(id)?.tokens ?? []), ...Object.values(NETWORKS[id].tokens)].some(
    (t) => !!t && sameAddress(t.address, address),
  );

/** SOL as a token, which is how pools hold it. */
const WRAPPED_SOL = '0x069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001';

/** The listed token at an address, by the symbol the app keys it under; null for any other contract. */
export const listedSymbolAt = (id: ChainId, address: string): Symbol | null =>
  id === 'solana' && address === WRAPPED_SOL ? 'SOL' : listedIn(id, address);

const listedIn = (id: ChainId, address: string): Symbol | null =>
  Object.entries(NETWORKS[id].tokens).find(
    ([, t]) => !!t && sameAddress(t.address, address),
  )?.[0] ?? null;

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

export const isDollar = (symbol: Symbol): boolean =>
  TOKENS.find((token) => token.symbol === symbol)?.category === 'Stablecoins';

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

/** The same for the Pool on Solana, which swaps through Raydium. */
export const NO_SOLANA_ROUTE = 'No Raydium pool trades this pair';

/** A swap quote's error when the only market for the pair would leave part of the amount unspent. */
export const TOO_LARGE = 'More than this market can fill';

/** The least native coin worth depositing just to pay relayers. */
const FEE_TOP_UP_USD = 5;

/** How much native coin to suggest when a relayer fee has no note to come from: about five dollars, or three fees if more. */
export const feeTopUp = (fee: number, price: number | null) =>
  Math.max(price ? FEE_TOP_UP_USD / price : 0, fee * 3);

/** A fee rate as shown everywhere in the app, e.g. 0.0015 as "0.15%". */
export const feePct = (rate: number) => `${(rate * 100).toFixed(2)}%`;

/** settings.relayerId for a relayer drawn anew for each transaction (ADR-0067). */
export const AUTO_RELAYER = 'auto';

/** A relayer staked in a Moor registry, with what it is paid per chain and token, in token units. */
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
/** The chains whose common price is known. `fees` then never holds less than it (registry.ts). */
let priced: ReadonlySet<ChainId> = new Set();
export const setStakedRelayers = (list: StakedRelayer[], chains: Iterable<ChainId> = []) => {
  staked = list;
  priced = new Set(chains);
};

// Dev only: the local test chain's own registry (registry.ts); empty when no local relayer runs.
let localStaked: StakedRelayer[] = [];
let localPriced = false;
export const setLocalRelayers = (list: StakedRelayer[], hasPrice = false) => {
  localStaked = list;
  localPriced = hasPrice;
};

// Relayers of the pool on Solana (solanaRelayers.ts).
let onSolana: StakedRelayer[] = [];
export const setSolanaRelayers = (list: StakedRelayer[]) => {
  onSolana = list;
};

/** A relayer as offered for one token on one chain. `id` is what settings.relayerId stores. */
export type RelayerChoice = {
  id: string;
  address: string;
  host: string;
  fee: number;
};

/** Relayers that can submit `s` on `chain`, cheapest first. */
export function relayerChoices(chain: ChainId, s: Symbol): RelayerChoice[] {
  const list = chain === 'local' ? localStaked : chain === 'solana' ? onSolana : staked;
  return list
    .filter((r) => !isBypassing(r.address))
    .flatMap((r) => {
      const fee = r.fees[chain]?.[s];
      return fee === undefined
        ? []
        : [{ id: r.address.toLowerCase(), address: r.short, host: r.host, fee }];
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

/**
 * The relayers that go first, cheapest first. Those that take the common price are all paid the same, so they are the
 * ones at the lowest fee. Without a common price it is everyone within 1.2 times the cheapest, bound included.
 */
export function relayerBand(chain: ChainId, s: Symbol): RelayerChoice[] {
  const list = relayerChoices(chain, s);
  const cheapest = list[0];
  if (!cheapest) return [];
  const hasPrice = chain === 'local' ? localPriced : priced.has(chain);
  const ceiling = picoUnits(cheapest.fee) * (hasPrice ? 10 : 12);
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

/** Every order equally likely. */
function shuffle<T>(items: readonly T[], random: (bound: bigint) => bigint): T[] {
  const left = [...items];
  const drawn: T[] = [];
  while (left.length > 1) drawn.push(...left.splice(Number(random(BigInt(left.length))), 1));
  return [...drawn, ...left];
}

/**
 * The order the wallet tries relayers in, drawn once per transaction: the ones that go first in an even draw, whatever
 * they stake, then the rest from the lowest fee up. The same rule as orderRelayers in @moor/shielded (ADR-0067).
 */
export function drawRelayers(
  chain: ChainId,
  s: Symbol,
  random: (bound: bigint) => bigint = randomBelow,
): RelayerChoice[] {
  const first = new Set(relayerBand(chain, s).map((r) => r.id));
  const place = (r: RelayerChoice) => (first.has(r.id) ? -1 : picoUnits(r.fee));
  return shuffle(relayerChoices(chain, s), random).sort((a, b) => place(a) - place(b));
}

export const decimalsOf = (s: Symbol) => tokenInfo(s).decimals;

/** A token's base-unit decimals on a chain, where `decimalsOf` gives display places. Native coins have 18. */
export const baseUnits = (chain: ChainId, s: Symbol) =>
  NETWORKS[chain].tokens[s]?.decimals ?? tokenInfo(s).custom?.decimals ?? 18;

export function fmt(n: number, max = 6) {
  if (!Number.isFinite(n) || n === 0) return '0';
  return n.toLocaleString('en-US', { maximumFractionDigits: max });
}

/** An amount as history keeps it: to the last place Solana has, and never more than was moved. */
export const movedAmount = (n: number) => fmt(floorTo(n, 9), 9);

/**
 * An amount for reading, in a balance line or a result: two places from 1 up, four significant figures below it. Rounded
 * down, so the figure never promises more than is there; Max still takes the exact balance.
 */
export function shortAmount(n: number) {
  if (!(n > 0)) return '0';
  const places = n >= 1 ? 2 : Math.min(8, 3 - Math.floor(Math.log10(n)));
  const shown = floorTo(n, places);
  return shown > 0 ? fmt(shown, places) : '<0.00000001';
}

/**
 * An entry of the history for a list: "+1,603.99059 USDC" reads "+1,603.99 USDC", so the network and time beside it
 * stay whole on a phone. Rounded down like the form that made it; the entry's own page has every digit.
 */
export function listAmount(amount: string) {
  const m = /^([+−-]?)([\d,]+(?:\.\d+)?)(\s.*)$/.exec(amount);
  const [, sign = '', number = '', unit = ''] = m ?? [];
  const n = Number(number.replace(/,/g, ''));
  if (!(n > 0) || !Number.isFinite(n)) return amount;
  const places = n >= 100 ? 2 : n >= 1 ? 4 : 3 - Math.floor(Math.log10(n));
  return `${sign}${fmt(floorTo(n, places), places)}${unit}`;
}

/** A fee for reading, as short as `shortAmount` and rounded up, so nobody pays more than it says. */
export function feeAmount(n: number) {
  if (!(n > 0)) return '0';
  const places = n >= 1 ? 2 : Math.min(8, 3 - Math.floor(Math.log10(n)));
  const scale = 10 ** places;
  // A whole number of steps can come out a hair above itself.
  return fmt(Math.ceil(n * scale - 1e-6) / scale, places);
}

/** A holding in a list, where there is room for more digits: six places, or four significant figures of a small one. */
export function heldAmount(n: number) {
  if (!(n > 0)) return '0';
  const places = n >= 0.001 ? 6 : Math.min(8, 3 - Math.floor(Math.log10(n)));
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
export function floorTo(n: number, decimals: number) {
  const unit = 10 ** decimals;
  // The product can land just under a whole number, so the nearest one is taken unless it is too much.
  const nearest = Math.round(n * unit);
  return nearest / unit <= n ? nearest / unit : (nearest - 1) / unit;
}

/** Figures kept of a share. A balance reaches the page as a number good for about 15; past that it can say too much. */
const SHARE_DIGITS = 12;
/** And at the least, as many as the balance line shows, or a quarter of a small balance would round down to nothing. */
const LEAST_DIGITS = 4;

/** Input text for a share of a balance, rounded down; a small one may take up to `most` decimals. */
export function shareText(n: number, decimals: number, most = decimals) {
  if (!(n > 0)) return '';
  const placesFor = (digits: number) => Math.max(digits - 1 - Math.floor(Math.log10(n)), 0);
  const places = Math.min(
    Math.max(decimals, placesFor(LEAST_DIGITS)),
    placesFor(SHARE_DIGITS),
    most,
  );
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

/**
 * What Max leaves in the wallet for gas. A deposit on Robinhood Chain costs about 0.00002 ETH (2026-12-27), but wallets
 * turn one down unless it can cover their own highest offer, which is up to 0.0001. A relayer pays for what follows.
 * Ethereum's price can rise tenfold within a day, so it keeps more. On the other chains (2026-12-28) a deposit costs
 * about 0.00001 ETH on Base and 0.00006 BNB on BNB Chain. On Solana it is mostly rent: 0.0027 SOL for the marks a deposit
 * leaves, and 0.0009 that has to stay in the wallet itself.
 */
export const DEPOSIT_GAS_RESERVE: Record<ChainId, number> = {
  ethereum: 0.003,
  bnb: 0.0005,
  robinhood: 0.00015,
  base: 0.0001,
  solana: 0.004,
  local: 0.0001,
};

/** The most of a wallet balance a deposit can take. */
export const depositable = (chain: ChainId, token: Symbol, balance: number) =>
  token === chainOf(chain).native ? Math.max(balance - DEPOSIT_GAS_RESERVE[chain], 0) : balance;

// One formatter for all: toLocaleString builds a new one per call, which shows wherever figures update every frame.
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const usd = (n: number) => USD.format(n);

/** A dollar figure, or a dash while the price is unknown. */
export const usdText = (n: number | null) => (n === null ? '$ —' : usd(n));

/** A share or a change without its sign, "52.81%"; anything above zero never reads as nothing. */
export function percentText(p: number) {
  const text = `${Math.abs(p * 100).toFixed(2)}%`;
  return text === '0.00%' && p !== 0 ? '<0.01%' : text;
}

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
  /** The other network of a swap between two. */
  across?: ChainId;
  /** What reached a wallet on that other network, where the page saw it arrive. */
  received?: PaidAmount;
  /** What a bridge gave back of a swap that did not go through. */
  isReturn?: boolean;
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
