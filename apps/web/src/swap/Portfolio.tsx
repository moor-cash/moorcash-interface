import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AltArrowDownLinear,
  ArrowDownLinear,
  ArrowRightLinear,
  ArrowRightUpBold,
  ArrowUpLinear,
  DownloadMinimalisticBold,
  HandMoneyBold,
  InfoCircleBold,
  MagnifierLinear,
  RefreshLinear,
  TransferHorizontalBold,
  UploadMinimalisticBold,
  WalletBold,
  type Icon,
} from '../components/icons';
import { sized } from '../components/sizedIcon';
import { EyeIcon as SolarEyeBold } from '@solar-icons/react/bold/eye';
import EyeMini from '@heroicons/react/20/solid/EyeIcon';
import EyeMicro from '@heroicons/react/16/solid/EyeIcon';
import {
  CHAINS,
  chainOf,
  COMING_SOON,
  NETWORK_CHOICES,
  TOKENS,
  ZERO_BALANCES,
  fmt,
  poolLive,
  priceOf,
  usd,
  usdText,
  type Activity,
  type Balances,
  type ChainId,
  type Symbol,
  type Token,
} from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { usePopover } from '../lib/hooks';
import { POPOVER } from '../lib/motion';
import { shortHex } from '../lib/address';
import { ChainMark, TokenIcon } from '../components/Logos';
import { IconChip, type Hue } from '../components/IconChip';
import { InfoTip } from '../components/InfoTip';
import { Mark } from '../components/Mark';
import { NAV_GLYPHS, type Tab } from '../components/navItems';
import { ValueChart, type Tone } from '../components/ValueChart';
import {
  DAY,
  MINUTE,
  RANGES,
  RANGE_SPAN,
  RANGE_STEP,
  changeOf,
  netInflow,
  priceAt,
  priceChange,
  readHistory,
  recordSnapshot,
  seriesOf,
  subscribeHistory,
  utcTime,
  withLive,
  type Change,
  type Range,
  type Scope,
  type ScopeValues,
  type Snapshot,
} from '../lib/portfolioHistory';
import { returnsOf, type Return } from '../lib/returns';
import {
  DEMO_DAY_CHANGE,
  DEMO_NAME,
  DEMO_PRICES,
  DEMO_PRIVATE,
  DEMO_PUBLIC,
  demoActivity,
  demoPoolLive,
  demoReturns,
  demoSeries,
} from './portfolioDemo';
import '../ux-portfolio.css';

type PriceOf = (s: Symbol) => number | null;

const EyeBold = sized(SolarEyeBold, EyeMini, EyeMicro);

const demoPrice: PriceOf = (s) => DEMO_PRICES[s] ?? null;

/** Dollar value of a set of balances; null while any held token has no price. */
function value(b: Balances, price: PriceOf): number | null {
  let sum = 0;
  for (const k of Object.keys(b) as Symbol[]) {
    if (!b[k]) continue;
    const p = price(k);
    const v = p === null ? null : b[k] * p;
    if (v === null) return null;
    sum += v;
  }
  return sum;
}

const sumOrNull = (list: (number | null)[]) =>
  list.some((v) => v === null) ? null : list.reduce<number>((s, v) => s + (v ?? 0), 0);

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'private', label: 'Private' },
  { value: 'public', label: 'Public' },
];

const RANGE_TEXT: Record<Range, string> = {
  '1H': 'this hour',
  '1D': 'today',
  '1W': 'this week',
  '1M': 'this month',
  '1Y': 'this year',
  All: 'all time',
};

const RANGE_NAME: Record<Range, string> = {
  '1H': 'the past hour',
  '1D': 'the past day',
  '1W': 'the past week',
  '1M': 'the past month',
  '1Y': 'the past year',
  All: 'all recorded time',
};

/** Each coin's own colour, taken from its logo, for the allocation bars. */
const COIN_COLOR: Record<Symbol, string> = {
  ETH: '#627eea',
  BNB: '#f0b90b',
  USDC: '#2775ca',
  USDT: '#26a17b',
  DAI: '#f5ac37',
  WBTC: '#f7931a',
  USDG: '#a3c94f',
};

type View = 'overview' | 'tokens' | 'activity';
const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'activity', label: 'Activity' },
];

type NetFilter = ChainId | 'all';

/**
 * The address mark: two hues and an angle read from the address bytes, so one wallet always gets the same pair.
 * Lightness and chroma stay fixed, so every wallet gets an equally calm one. Same recipe as the header's wallet pill.
 */
function avatarStyle(address: string) {
  const hex = address.toLowerCase().replace(/^0x/, '').padEnd(12, '0');
  const byte = (i: number) => parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
  const hue = Math.round((byte(0) * 256 + byte(1)) % 360);
  const shift = 60 + (byte(2) % 120);
  const angle = byte(3) % 360;
  return {
    background: `linear-gradient(${angle}deg, oklch(0.82 0.11 ${hue}), oklch(0.62 0.14 ${(hue + shift) % 360}))`,
  };
}

/** "All networks": four chain marks in a 2x2 grid. */
function AllNetworksMark({ size }: { size: number }) {
  const cell = Math.round(size * 0.46);
  return (
    <span className="tallnets" style={{ width: size, height: size }} aria-hidden="true">
      {NETWORK_CHOICES.slice(0, 4).map((c) => (
        <ChainMark key={c.id} id={c.id} size={cell} />
      ))}
    </span>
  );
}

function percentText(p: number) {
  const text = `${Math.abs(p * 100).toFixed(2)}%`;
  return text === '0.00%' && p !== 0 ? '<0.01%' : text;
}

/** Less than half a cent either way is no change at all. */
const toneOf = (n: number | null): Tone =>
  n === null || Math.abs(n) < 0.005 ? 'flat' : n > 0 ? 'up' : 'down';

/** A small filled triangle, up or down. */
function Delta({ tone }: { tone: Tone }) {
  if (tone === 'flat') return null;
  return (
    <svg className={`pfd__delta pfd__delta--${tone}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d={tone === 'up' ? 'M8 4.5 12.5 11.5H3.5Z' : 'M8 11.5 3.5 4.5H12.5Z'} />
    </svg>
  );
}

/** "$1,234" with ".56" in the quieter ink. */
function Money({ text, className }: { text: string; className?: string }) {
  const dot = text.lastIndexOf('.');
  if (dot < 0 || !/^\.\d+$/.test(text.slice(dot))) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      {text.slice(0, dot)}
      <span className="pfd__cents">{text.slice(dot)}</span>
    </span>
  );
}

/** "$200.00 (22.22%)", unsigned: the triangle beside it carries the direction. No change yet reads "$0.00 (–)". */
const moveText = (c: Change | Return | null) =>
  c === null
    ? `${usd(0)} (–)`
    : `${usd(Math.abs(c.usd))} (${c.pct === null ? '–' : percentText(c.pct)})`;

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const atOf = (a: Activity) =>
  typeof a.time === 'number' && a.time > 0 ? new Date(a.time * 1000) : null;
/** "12/17/2026": every activity time is UTC, so one entry reads the same on every device. */
const utcDay = (d: Date) =>
  `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
const utcClock = (d: Date) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
/** Today's entries read as a time, older ones as a date. */
const utcWhen = (d: Date, now: Date) =>
  utcDay(d) === utcDay(now)
    ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
    : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;

/** The token an amount is in ("+9.9 USDC" is USDC), when it is one the app knows. */
function symbolOf(amount: string): Symbol | undefined {
  const tail = /(\S+)\s*$/.exec(amount)?.[1];
  return TOKENS.find((t) => t.symbol === tail)?.symbol;
}

const KIND_DONE: Record<Activity['kind'], string> = {
  Deposit: 'Deposited',
  Swap: 'Swapped',
  Send: 'Sent',
  Withdraw: 'Withdrew',
  Receive: 'Received',
};

const KIND_GLYPH: Record<Activity['kind'], { icon: Icon; hue: Hue }> = {
  Deposit: NAV_GLYPHS.deposit,
  Swap: NAV_GLYPHS.swap,
  Send: NAV_GLYPHS.send,
  Withdraw: NAV_GLYPHS.withdraw,
  Receive: { icon: HandMoneyBold, hue: 'blue' },
};

/** "USDC → DAI" for a swap, "Deposit USDC" for the rest. */
function titleOf(a: Activity) {
  if (a.pair) return `${a.pair[0]} → ${a.pair[1]}`;
  const symbol = symbolOf(a.amount);
  return symbol ? `${a.kind} ${symbol}` : a.kind;
}

/** "+1,603.99059 USDC" reads as "+1,603.99 USDC", so the time beside it stays whole on a phone. */
function shortAmount(amount: string) {
  const m = /^([+−-]?)([\d,]+(?:\.\d+)?)(\s.*)$/.exec(amount);
  if (!m) return amount;
  const n = Number(m[2]!.replace(/,/g, ''));
  if (!Number.isFinite(n)) return amount;
  const digits =
    n >= 100
      ? { maximumFractionDigits: 2 }
      : n >= 1
        ? { maximumFractionDigits: 4 }
        : { maximumSignificantDigits: 4 };
  return `${m[1]}${n.toLocaleString('en-US', digits)}${m[3]}`;
}

const signOf = (amount: string) =>
  amount.startsWith('+') ? 'in' : /^[−-]/.test(amount) ? 'out' : undefined;

/** The token for an entry, both tokens for a swap; an entry in an unknown token keeps its action glyph. */
function EntryIcon({ a }: { a: Activity }) {
  if (a.pair)
    return (
      <span className="pair-icons" style={{ width: 32, height: 32 }} aria-hidden="true">
        <TokenIcon symbol={a.pair[0]} size={22} />
        <TokenIcon symbol={a.pair[1]} size={22} />
      </span>
    );
  const symbol = symbolOf(a.amount);
  if (symbol)
    return (
      <span aria-hidden="true">
        <TokenIcon symbol={symbol} size={32} />
      </span>
    );
  const glyph = KIND_GLYPH[a.kind];
  return <IconChip icon={glyph.icon} hue={glyph.hue} size={32} />;
}

/** A recent entry's token with its network as a badge; a swap shows what it bought. */
function ActFace({ a }: { a: Activity }) {
  const symbol = a.pair?.[1] ?? symbolOf(a.amount);
  if (!symbol) {
    const glyph = KIND_GLYPH[a.kind];
    return <IconChip icon={glyph.icon} hue={glyph.hue} size={32} />;
  }
  return (
    <span className="pfd__face" aria-hidden="true">
      <TokenIcon symbol={symbol} size={32} />
      {a.chain !== 'local' && (
        <span className="pfd__badge">
          <ChainMark id={a.chain} size={14} />
        </span>
      )}
    </span>
  );
}

/** What came in, in green with a plus, over what went out, in grey with a minus. */
function Amounts({ a, mask }: { a: Activity; mask: (s: string) => string }) {
  const spent = a.sold ? `−${a.sold.replace(/^[+−-]/, '')}` : null;
  return (
    <span className="hist__side hist__amt" data-status={a.status.toLowerCase()}>
      <b data-sign={signOf(a.amount)} title={a.amount}>
        {mask(shortAmount(a.amount))}
      </b>
      {spent && (
        <span data-sign="out" title={spent}>
          {mask(shortAmount(spent))}
        </span>
      )}
    </span>
  );
}

/** A token logo with its network as a badge, or a count when it sits on several. */
function TokenFace({ t, chains }: { t: Token; chains: ChainId[] }) {
  return (
    <span className="pfd__face">
      <TokenIcon symbol={t.symbol} size={32} />
      {chains.length === 1 && chains[0] !== 'local' && (
        <span className="pfd__badge">
          <ChainMark id={chains[0]!} size={14} />
        </span>
      )}
      {chains.length > 1 && (
        <span className="pfd__badge pfd__badge--count" title={`On ${chains.length} networks`}>
          {chains.length}
        </span>
      )}
    </span>
  );
}

function TokenName({ t, chains }: { t: Token; chains: ChainId[] }) {
  return (
    <span className="pfd__coin">
      <TokenFace t={t} chains={chains} />
      <span className="pfd__name">
        <b>{t.name}</b>
        <small>{t.symbol}</small>
      </span>
    </span>
  );
}

function NetworkFilter({
  value,
  chains,
  onChange,
}: {
  value: NetFilter;
  chains: ChainId[];
  onChange: (next: NetFilter) => void;
}) {
  const { open, setOpen, root, trigger, pick } = usePopover();
  const name = value === 'all' ? 'All networks' : chainOf(value).name;
  const choose = (next: NetFilter) => {
    onChange(next);
    pick();
  };
  return (
    <div className="pfd__menu" ref={root}>
      <button
        type="button"
        className="pfd__pill"
        ref={trigger}
        aria-label={`Network: ${name}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {value === 'all' ? <AllNetworksMark size={20} /> : <ChainMark id={value} size={20} />}
        <span className="pfd__pill-text">{name}</span>
        <AltArrowDownLinear size={16} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="tnets" role="group" aria-label="Network" {...POPOVER}>
            <ul className="tnets__list">
              {(['all', ...chains] as NetFilter[]).map((c) => (
                <li key={c}>
                  <button
                    type="button"
                    className="tnets__row"
                    data-choice
                    aria-current={c === value || undefined}
                    aria-pressed={c === value}
                    onClick={() => choose(c)}
                  >
                    {c === 'all' ? <AllNetworksMark size={20} /> : <ChainMark id={c} size={20} />}
                    <span className="tnets__name">
                      {c === 'all' ? 'All networks' : chainOf(c).name}
                    </span>
                    {c === value && <Mark tone="ok" size={16} />}
                  </button>
                </li>
              ))}
            </ul>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** All / Private / Public as three plain words; a soft pill sits under the chosen one and slides between them. */
function ScopeSwitch({ value, onChange }: { value: Scope; onChange: (s: Scope) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const index = SCOPES.findIndex((s) => s.value === value);

  // The words differ in width, so the pill takes the chosen button's measured box.
  useLayoutEffect(() => {
    const place = () => {
      const el = refs.current[index];
      if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth });
    };
    place();
    // Fonts loading late and the phone layout's tighter padding both change the widths.
    void document.fonts?.ready.then(place);
    if (!root.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(root.current);
    return () => ro.disconnect();
  }, [index]);

  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (index + step + SCOPES.length) % SCOPES.length;
    onChange(SCOPES[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div
      ref={root}
      className="pfd__scope"
      role="radiogroup"
      aria-label="Balance to show"
      onKeyDown={move}
    >
      {pill && (
        <span
          className="pfd__scope-pill"
          style={{ width: pill.w, transform: `translateX(${pill.x}px)` }}
          aria-hidden="true"
        />
      )}
      {SCOPES.map((s, i) => (
        <button
          key={s.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={s.value === value}
          tabIndex={s.value === value ? 0 : -1}
          className="pfd__scope-opt"
          onClick={() => onChange(s.value)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

/** One Performance row: the triangle, the dollars and the percent, or a dash while the cost is not known. */
function PerfRow({
  name,
  r,
  mask,
}: {
  name: string;
  r: Return | null;
  mask: (s: string) => string;
}) {
  const tone = toneOf(r?.usd ?? null);
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {r === null ? (
          <span className="pfd__soft">—</span>
        ) : (
          <>
            <Delta tone={tone} />
            {mask(usd(Math.abs(r.usd)))}
            {r.pct !== null && <span className="pfd__soft"> ({mask(percentText(r.pct))})</span>}
          </>
        )}
      </dd>
    </div>
  );
}

/** A lime banner over the sample wallet, with a few loose MOOR shapes cut off at its edges. */
function DemoBanner({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="pfd__banner">
      <svg className="pfd__shape pfd__shape--blob-a" viewBox="0 0 120 120" aria-hidden="true">
        <path d="M62 6c26 2 48 20 51 45 3 26-14 51-40 60-27 9-58-2-68-27C-5 59 8 30 30 15 40 9 50 5 62 6Z" />
      </svg>
      <svg className="pfd__shape pfd__shape--blob-b" viewBox="0 0 120 120" aria-hidden="true">
        <path d="M58 4c30-2 58 22 58 52 0 31-25 58-57 60C28 118 4 96 4 66 4 37 27 6 58 4Z" />
      </svg>
      <svg className="pfd__shape pfd__shape--coin" viewBox="0 0 80 80" aria-hidden="true">
        <circle cx="40" cy="40" r="37" />
        <circle cx="40" cy="40" r="26" />
      </svg>
      <span className="pfd__shape pfd__shape--sq pfd__shape--sq-a" aria-hidden="true" />
      <span className="pfd__shape pfd__shape--sq pfd__shape--sq-b" aria-hidden="true" />
      <span className="pfd__shape pfd__shape--sq pfd__shape--sq-c" aria-hidden="true" />
      <span className="pfd__shape pfd__shape--sq pfd__shape--sq-d" aria-hidden="true" />
      <p className="pfd__banner-text">
        <b>Connect a wallet</b> to view your portfolio
      </p>
      <button type="button" className="pfd__sign" onClick={onConnect}>
        Connect
      </button>
    </div>
  );
}

function ViewAll({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="pfd__more" onClick={onClick}>
      {children}
      <ArrowRightLinear size={16} aria-hidden="true" />
    </button>
  );
}

/** Records the figures the page knows (a `knownKey`), with the prices of the moment. */
function saveKnown(wallet: string, book: string, knownKey: string) {
  const { v, c } = JSON.parse(knownKey) as Required<Pick<Snapshot, 'v' | 'c'>>;
  if (!wallet || !Object.keys(v).length) return;
  const p: Snapshot['p'] = {};
  for (const t of TOKENS) {
    const price = priceOf(t.symbol);
    if (price !== null) p[t.symbol] = price;
  }
  recordSnapshot(wallet, book, { v, c, p });
}

/** "0x1234567890…12345678": longer than the name above it, for telling two similar addresses apart. */
const longShort = (a: string) => (a.length > 22 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a);

type Holding = {
  t: Token;
  amt: number;
  v: number | null;
  price: number | null;
  day: number | null;
  chains: ChainId[];
};

type SortDir = 'desc' | 'asc';

/** Everything the wallet holds across Moor's networks, private and public, with its value over time. */
export function Portfolio({
  onOpenPrivate,
  onConnect,
  onTab,
  onMoveIn,
}: {
  onOpenPrivate: () => void;
  onConnect: () => void;
  onTab: (t: Tab) => void;
  onMoveIn: () => void;
}) {
  const session = useSession();
  const { connected, loadAllChains, settings, chain, walletAddress = '', walletShort } = session;
  // The local test chain is kept out of CHAINS; while the app runs on it, it counts here too, so this page and the
  // wallet pill in the header read the same balances.
  const chains = chain === 'local' ? [chainOf('local'), ...CHAINS] : CHAINS;
  // With no wallet connected the page lays out a fixed sample wallet instead, labelled as one, so the layout reads
  // filled in. It never touches the session's balances, the recorded history or storage.
  const demo = !connected;
  const unlocked = demo || session.unlocked;
  const allLoading = !demo && session.allLoading;
  const publicByChain = demo
    ? Object.fromEntries(chains.map((c) => [c.id, DEMO_PUBLIC[c.id] ?? ZERO_BALANCES]))
    : session.publicByChain;
  const privateByChain = demo
    ? Object.fromEntries(chains.map((c) => [c.id, DEMO_PRIVATE[c.id] ?? ZERO_BALANCES]))
    : session.privateByChain;
  const priceFor: PriceOf = demo ? demoPrice : priceOf;
  const usdFor = (amount: number, s: Symbol) => {
    const p = priceFor(s);
    return p === null ? null : amount * p;
  };
  const poolHere = demo ? demoPoolLive : (id: ChainId) => poolLive(id);
  const liveMask = useMask();
  const mask = demo ? (text: string) => text : liveMask;
  const uid = useId();
  const [view, setView] = useState<View>('overview');
  const [scope, setScope] = useState<Scope>('all');
  const [range, setRange] = useState<Range>('1D');
  const [net, setNet] = useState<NetFilter>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortDir>('desc');
  const [showHidden, setShowHidden] = useState(false);
  // The chart point under the pointer, if any; the headline shows that moment while it is set.
  const [pick, setPick] = useState<number | null>(null);
  // The window ends now, and moves every minute even while nothing new is recorded.
  const [clock, setClock] = useState(() => Date.now());
  const [compact, setCompact] = useState(false);
  // In the sample, whether the page has scrolled down to the token list, where the connect bar floats in.
  const [lower, setLower] = useState(false);
  const sentinel = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const tokensRef = useRef<HTMLElement>(null);
  // Until the first read starts nothing is known, which is still loading rather than an empty wallet.
  const [readStarted, setReadStarted] = useState(allLoading);
  if (allLoading && !readStarted) setReadStarted(true);

  // Snapshots are kept per wallet and per set of networks, so the local test chain never mixes with real ones.
  const book = chains.map((c) => c.id).join('+');
  const history = useSyncExternalStore(subscribeHistory, () => readHistory(walletAddress, book));

  // The wallet is read on every network once when the page opens.
  useEffect(() => {
    if (connected) loadAllChains();
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const loading = allLoading || (!readStarted && !chains.some((c) => publicByChain[c.id]));
  const anyPrivate = chains.some((c) => poolHere(c.id));

  // Each network's figures. A network not read yet (or unreachable) has no figure instead of a zero.
  const perChain = chains.map((c) => {
    const pb = publicByChain[c.id];
    const qb = privateByChain[c.id];
    const live = poolHere(c.id);
    const pub = pb ? value(pb, priceFor) : null;
    // Private is known when the pool is not here (nothing to hold) or the balance is open and read.
    const privKnown = !live || (unlocked && !!qb && value(qb, priceFor) !== null);
    const priv = live && unlocked && qb ? value(qb, priceFor) : 0;
    return { c, pub, priv, privKnown };
  });

  // Record what the page knows across every network, and per network for the filter.
  const known: Snapshot['v'] = {};
  const byChain: NonNullable<Snapshot['c']> = {};
  if (!loading) {
    for (const x of perChain) {
      const cv: ScopeValues = {};
      if (x.pub !== null) cv.public = x.pub;
      if (x.privKnown && anyPrivate) cv.private = x.priv ?? 0;
      if (x.pub !== null && x.privKnown) cv.all = x.pub + (x.priv ?? 0);
      if (Object.keys(cv).length) byChain[x.c.id] = cv;
    }
    const pubAll = sumOrNull(perChain.map((x) => x.pub));
    const privAll = perChain.every((x) => x.privKnown)
      ? sumOrNull(perChain.map((x) => x.priv))
      : null;
    if (pubAll !== null) known.public = pubAll;
    if (anyPrivate && privAll !== null) known.private = privAll;
    if (pubAll !== null && privAll !== null) known.all = pubAll + privAll;
  }
  // The sample is never recorded: an empty key saves nothing.
  const knownKey = JSON.stringify(demo ? { v: {}, c: {} } : { v: known, c: byChain });
  const latestKey = useRef(knownKey);

  // A point right after any change, then one a minute while the page stays open.
  useEffect(() => {
    latestKey.current = knownKey;
    saveKnown(walletAddress, book, knownKey);
  }, [knownKey, walletAddress, book]);
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(Date.now());
      saveKnown(walletAddress, book, latestKey.current);
    }, MINUTE);
    return () => clearInterval(timer);
  }, [walletAddress, book]);

  // The profile row folds into a slim bar once the page scrolls under the site header.
  useEffect(() => {
    const el = sentinel.current;
    const host = bar.current;
    if (!el || !host || typeof IntersectionObserver === 'undefined') return;
    const top = parseFloat(getComputedStyle(host).top) || 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry) setCompact(!entry.isIntersecting && entry.boundingClientRect.top < top);
      },
      { rootMargin: `${-top}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [connected]);

  // The sample's connect bar floats in once the token list scrolls into view, and stays while anything below it shows.
  useEffect(() => {
    const el = tokensRef.current;
    if (!demo || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry) setLower(entry.isIntersecting || entry.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [demo, view]);

  // What the page shows: the networks the filter picks.
  const sel = net === 'all' ? perChain : perChain.filter((x) => x.c.id === net);
  const selIds = new Set<string>(sel.map((x) => x.c.id));
  const selPrivate = sel.some((x) => poolHere(x.c.id));
  const pubTotal = sumOrNull(sel.map((x) => x.pub));
  const privTotal = unlocked ? sumOrNull(sel.map((x) => x.priv)) : 0;
  const total =
    scope === 'private'
      ? privTotal
      : scope === 'public'
        ? pubTotal
        : pubTotal === null || privTotal === null
          ? null
          : pubTotal + privTotal;
  // The private view has nothing to show until the pool is live here and the balance is opened.
  const privateBlocked = scope === 'private' && (!selPrivate || !unlocked);
  const showFigures = !loading && !privateBlocked && total !== null;

  const holdings: Holding[] = TOKENS.map((t) => {
    const where: ChainId[] = [];
    let amt = 0;
    for (const { c } of sel) {
      const pubAmt = scope === 'private' ? 0 : (publicByChain[c.id]?.[t.symbol] ?? 0);
      const privAmt =
        scope === 'public' || !unlocked || !poolHere(c.id)
          ? 0
          : (privateByChain[c.id]?.[t.symbol] ?? 0);
      if (pubAmt + privAmt > 0) where.push(c.id);
      amt += pubAmt + privAmt;
    }
    const price = priceFor(t.symbol);
    return {
      t,
      amt,
      v: usdFor(amt, t.symbol),
      price,
      day: demo
        ? (DEMO_DAY_CHANGE[t.symbol] ?? null)
        : priceChange(history.list, t.symbol, history.now, price),
      chains: where,
    };
  });
  const held = holdings.filter((x) => x.amt > 0).sort((a, b) => (b.v ?? 0) - (a.v ?? 0));
  const empty = holdings.filter((x) => x.amt === 0);
  const listed = held.reduce((s, x) => s + (x.v ?? 0), 0);

  const now = demo ? clock : Math.max(history.now, clock);
  const activity = demo ? demoActivity(now) : (session.allActivity ?? []);
  const flows = activity.filter((a) => selIds.has(a.chain));
  // Activity is decrypted with the same signature as the private balance, so until then there is nothing to list.
  const activityLocked = anyPrivate && !unlocked;
  // Before the private balance is opened the "All" total holds the public side only, so its chart and change read
  // the public history too; the recorded "All" points include private funds this total cannot show yet.
  const seriesScope: Scope = scope === 'all' && !unlocked && selPrivate ? 'public' : scope;
  const step = RANGE_STEP[range];
  const live = showFigures && total !== null ? total : null;
  // The last point is the value shown right now, so the line follows it between recordings.
  const series = demo
    ? live === null
      ? []
      : demoSeries(range, now, live)
    : withLive(
        seriesOf(
          history.list,
          seriesScope,
          now,
          RANGE_SPAN[range],
          net === 'all' ? undefined : net,
          step,
        ),
        live === null ? null : { t: now, v: live },
        step,
      );
  // The sample's line already shows what its holdings did, with nothing moved in or out.
  const inflow = (from: number, to: number) =>
    demo ? 0 : netInflow(flows, history.list, seriesScope, from, to, walletAddress, priceOf);
  const change = changeOf(series, inflow);
  const tone = toneOf(change?.usd ?? null);
  const scopeName = SCOPES.find((x) => x.value === scope)!.label;
  const picked = showFigures && pick !== null ? (series[pick] ?? null) : null;
  const shownChange = picked ? changeOf(series.slice(0, pick! + 1), inflow) : change;
  const shownTone = toneOf(shownChange?.usd ?? null);

  const returns = !showFigures
    ? null
    : demo
      ? demoReturns(scope)
      : !activityLocked
        ? returnsOf({
            activity: flows,
            scope,
            wallet: walletAddress,
            held: held.map((h) => ({ symbol: h.t.symbol, amount: h.amt, value: h.v })),
            priceAt: (symbol, t) => priceAt(history.list, symbol, t),
          })
        : null;

  const hidden = !demo && settings.hideBalances;
  const totalText = total === null ? usdText(null) : usd(total);

  let headline: ReactNode;
  if (loading) headline = <span className="skel skel--lg" aria-label="Loading" />;
  else if (privateBlocked)
    headline = !selPrivate ? (
      <span className="pfd__muted">{COMING_SOON}</span>
    ) : (
      <button type="button" className="pfd__sign" onClick={onOpenPrivate}>
        Sign to see your private balance
      </button>
    );
  else if (hidden || total === null) headline = mask(totalText);
  else headline = <Money text={picked ? usd(picked.v) : totalText} />;

  // While a chart point is picked, the change runs up to it and the moment replaces the range words.
  const pnl = showFigures && (
    <p className="pfd__pnl" aria-live={picked ? 'off' : undefined}>
      <Delta tone={shownTone} />
      <span>{mask(moveText(shownChange))}</span>
      <span>{picked ? utcTime(picked.t) : RANGE_TEXT[range]}</span>
    </p>
  );

  // In the sample every action needs a wallet first, so each one opens the connect flow.
  const actions: [string, Icon, () => void][] = [
    ['Deposit', DownloadMinimalisticBold, demo ? onConnect : onMoveIn],
    ['Swap', TransferHorizontalBold, demo ? onConnect : () => onTab('swap')],
    ['Send', ArrowRightUpBold, demo ? onConnect : () => onTab('send')],
    ['Withdraw', UploadMinimalisticBold, demo ? onConnect : () => onTab('withdraw')],
  ];

  const tokensEmpty = (
    <p className="pfd__nodata">
      {privateBlocked ? 'Your private tokens show here once the balance is open.' : 'No data found'}
    </p>
  );

  const skeletonRows = (cols: number) =>
    [0, 1, 2].map((i) => (
      <tr key={i}>
        <td>
          <span className="pfd__coin">
            <span className="skel pfd__skel-dot" />
            <span className="skel" />
          </span>
        </td>
        {Array.from({ length: cols - 1 }, (_, j) => (
          <td key={j}>
            <span className="skel skel--sm" />
          </td>
        ))}
      </tr>
    ));

  const today = new Date(now);
  const recent = flows.slice(0, 5);
  const weekCount = flows.filter((a) => (a.time ?? 0) * 1000 >= now - 7 * DAY).length;
  const tokenRows = loading
    ? skeletonRows(5)
    : privateBlocked
      ? []
      : held.slice(0, 5).map((h) => (
          <tr key={h.t.symbol}>
            <td>
              <TokenName t={h.t} chains={h.chains} />
            </td>
            <td>
              <Money text={usdText(h.price)} />
            </td>
            <td>
              {mask(fmt(h.amt))} <small>{h.t.symbol}</small>
            </td>
            <td>{hidden ? mask('') : <Money text={usdText(h.v)} />}</td>
            <td className="pfd__soft">—</td>
          </tr>
        ));

  const overview = (
    <div className="pfd__over">
      <div className="pfd__hero">
        <p className="pfd__total">{headline}</p>
        {pnl}
        <ValueChart
          className="pfd__chart"
          points={showFigures ? series : []}
          tone={showFigures ? tone : 'flat'}
          label={`${scopeName} value over ${RANGE_NAME[range]}`}
          format={(v) => mask(usd(v))}
          showValues={!hidden}
          onPick={setPick}
        />
        <div className="pfd__ranges" role="radiogroup" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === range}
              className="pfd__range"
              onClick={() => setRange(r)}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="pfd__side">
        <nav className="pfd__actions" aria-label="Actions">
          {actions.map(([name, Glyph, run]) => (
            <button key={name} type="button" className="pfd__action" onClick={run}>
              <Glyph size={24} aria-hidden="true" />
              {name}
            </button>
          ))}
        </nav>

        <section className="pfd__perf" aria-labelledby={`${uid}-perf`}>
          <header className="pfd__perf-head">
            <h2 id={`${uid}-perf`}>Performance</h2>
            <InfoTip label="How are returns counted?">
              A token costs what it was worth when you deposited, received or swapped into it, at
              the price this browser recorded then. Unrealized is what you hold now over that cost;
              realized is what swaps got over the cost of what they sold. A dash means a cost is not
              known yet.
            </InfoTip>
            {scope !== 'all' && <small className="pfd__perf-scope">{scopeName}</small>}
          </header>
          <dl className="pfd__rows">
            <PerfRow name="Unrealized return" r={returns?.unrealized ?? null} mask={mask} />
            <PerfRow name="Realized return" r={returns?.realized ?? null} mask={mask} />
            <PerfRow name="Total return" r={returns?.total ?? null} mask={mask} />
          </dl>
        </section>
      </div>

      <hr className="pfd__rule" />

      <section
        ref={tokensRef}
        className="pfd__tokens"
        data-fade={demo || undefined}
        aria-labelledby={`${uid}-tokens`}
      >
        <header className="pfd__sec-head">
          <h2 id={`${uid}-tokens`}>
            Tokens
            {showFigures && !hidden && (
              <>
                {' · '}
                <Money text={usd(listed)} />
              </>
            )}
          </h2>
          <p>
            {held.length} {held.length === 1 ? 'token' : 'tokens'}
          </p>
        </header>
        <div className="pfd__block">
          <table className="pfd__table" aria-busy={loading || undefined}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col">Price</th>
                <th scope="col">Balance</th>
                <th scope="col">Value</th>
                <th scope="col">P/L</th>
              </tr>
            </thead>
            <tbody>{tokenRows}</tbody>
          </table>
          {!loading && (privateBlocked || held.length === 0) && tokensEmpty}
        </div>
        <ViewAll onClick={() => setView('tokens')}>View all tokens</ViewAll>
      </section>

      <section className="pfd__recent" aria-labelledby={`${uid}-recent`}>
        <header className="pfd__sec-head">
          <h2 id={`${uid}-recent`}>Recent activity</h2>
          {!activityLocked && (
            <p>
              {weekCount} {weekCount === 1 ? 'transaction' : 'transactions'} in the last 7 days
            </p>
          )}
        </header>
        {activityLocked ? (
          <button type="button" className="pfd__sign" onClick={onOpenPrivate}>
            Sign to read your activity
          </button>
        ) : recent.length === 0 ? (
          <div className="pfd__noact">
            <p>
              <InfoCircleBold size={20} aria-hidden="true" />
              No recent activity
            </p>
            <button
              type="button"
              className="pfd__link"
              onClick={() => {
                setNet('all');
                loadAllChains();
              }}
            >
              See activity on all networks
              <RefreshLinear size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <ul className="pfd__acts">
            {recent.map((a) => {
              const at = atOf(a);
              return (
                <li key={a.id} className="pfd__act">
                  <ActFace a={a} />
                  <span className="pfd__act-main">
                    <small>{KIND_DONE[a.kind]}</small>
                    <b>{mask(shortAmount(a.amount.replace(/^[+−-]/, '')))}</b>
                  </span>
                  <span className="pfd__act-when">{at ? utcWhen(at, today) : ''}</span>
                </li>
              );
            })}
          </ul>
        )}
        {flows.length > 0 && (
          <ViewAll onClick={() => setView('activity')}>View all activity</ViewAll>
        )}
      </section>
    </div>
  );

  const q = query.trim().toLowerCase();
  const found = held
    .filter((h) => !q || h.t.name.toLowerCase().includes(q) || h.t.symbol.toLowerCase().includes(q))
    .sort((a, b) => (sort === 'desc' ? 1 : -1) * ((b.v ?? 0) - (a.v ?? 0)));
  const foundEmpty = empty.filter(
    (h) => !q || h.t.name.toLowerCase().includes(q) || h.t.symbol.toLowerCase().includes(q),
  );
  const dayTone = (d: number | null) => toneOf(d);

  const tokensView = (
    <div className="pfd__tview">
      <header className="pfd__thead">
        <div>
          <p className="pfd__total">{headline}</p>
          {showFigures && (
            <p className="pfd__pnl">
              <Delta tone={tone} />
              <span>{mask(moveText(change))}</span>
              <span>
                · {held.length} {held.length === 1 ? 'token' : 'tokens'}
              </span>
            </p>
          )}
        </div>
        <label className="pfd__search">
          <MagnifierLinear size={20} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search tokens"
            aria-label="Search tokens"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </header>
      <div className="pfd__scroll">
        <table className="pfd__table pfd__table--full" aria-busy={loading || undefined}>
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Price</th>
              <th scope="col">Avg cost</th>
              <th scope="col">1D change</th>
              <th scope="col">Balance</th>
              <th scope="col" aria-sort={sort === 'desc' ? 'descending' : 'ascending'}>
                <button
                  type="button"
                  className="pfd__sort"
                  onClick={() => setSort((s) => (s === 'desc' ? 'asc' : 'desc'))}
                >
                  Value
                  {sort === 'desc' ? (
                    <ArrowDownLinear size={14} aria-hidden="true" />
                  ) : (
                    <ArrowUpLinear size={14} aria-hidden="true" />
                  )}
                </button>
              </th>
              <th scope="col">Unrealized P/L</th>
              <th scope="col">Allocation</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? skeletonRows(8)
              : !privateBlocked &&
                found.map((h) => {
                  const share = listed && h.v !== null ? Math.min(1, h.v / listed) : 0;
                  const dt = dayTone(h.day);
                  return (
                    <tr key={h.t.symbol}>
                      <td>
                        <TokenName t={h.t} chains={h.chains} />
                      </td>
                      <td>
                        <Money text={usdText(h.price)} />
                      </td>
                      <td className="pfd__soft">—</td>
                      <td>
                        {h.day === null ? (
                          <span className="pfd__soft">—</span>
                        ) : (
                          <span className="pfd__chg">
                            <Delta tone={dt} />
                            {percentText(h.day)}
                          </span>
                        )}
                      </td>
                      <td>
                        {mask(fmt(h.amt))} <small>{h.t.symbol}</small>
                      </td>
                      <td>{hidden ? mask('') : <Money text={usdText(h.v)} />}</td>
                      <td className="pfd__soft">—</td>
                      <td>
                        <span className="pfd__alloc">
                          {Math.round(share * 1000) / 10}%
                          <span className="pfd__bar" aria-hidden="true">
                            <span
                              className="pfd__fill"
                              style={{
                                transform: `scaleX(${share})`,
                                background: COIN_COLOR[h.t.symbol],
                              }}
                            />
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
            {!loading &&
              showHidden &&
              foundEmpty.map((h) => (
                <tr key={h.t.symbol} className="pfd__zero">
                  <td>
                    <TokenName t={h.t} chains={[]} />
                  </td>
                  <td>
                    <Money text={usdText(h.price)} />
                  </td>
                  <td className="pfd__soft">—</td>
                  <td className="pfd__soft">—</td>
                  <td>
                    0 <small>{h.t.symbol}</small>
                  </td>
                  <td>{usd(0)}</td>
                  <td className="pfd__soft">—</td>
                  <td className="pfd__soft">0%</td>
                </tr>
              ))}
          </tbody>
        </table>
        {!loading && (privateBlocked || held.length === 0) && tokensEmpty}
      </div>
      {!loading && !privateBlocked && foundEmpty.length > 0 && (
        <button
          type="button"
          className="pfd__hidden"
          aria-expanded={showHidden}
          onClick={() => setShowHidden((v) => !v)}
        >
          Hidden tokens ({foundEmpty.length})
          <AltArrowDownLinear size={20} aria-hidden="true" />
        </button>
      )}
    </div>
  );

  const groups = new Map<string, Activity[]>();
  for (const a of flows) {
    const at = atOf(a);
    const label = at ? utcDay(at) : 'Earlier';
    groups.set(label, [...(groups.get(label) ?? []), a]);
  }

  const activityView = (
    <div className="hist pfd__hist">
      {activityLocked ? (
        <button type="button" className="pfd__sign" onClick={onOpenPrivate}>
          Sign to read your activity
        </button>
      ) : (
        flows.length === 0 && <p className="hist__none">Nothing here yet.</p>
      )}
      {[...groups].map(([label, rows]) => (
        <section key={label} className="hist__group" aria-label={label}>
          <h3 className="hist__day">{label}</h3>
          <ol className="hist__list">
            {rows.map((a) => {
              const at = atOf(a);
              return (
                <li key={a.id}>
                  <div className="hist__row">
                    <span className="hist__icon">
                      <EntryIcon a={a} />
                    </span>
                    <span className="hist__main">
                      <b>{titleOf(a)}</b>
                      <span className="hist__meta">
                        <span className="hist__net">{chainOf(a.chain).name}</span>
                        {at && <span>{` · ${utcClock(at)}`}</span>}
                        {a.status !== 'Completed' && (
                          <span>
                            {' · '}
                            <span className={`status status--${a.status.toLowerCase()}`}>
                              {a.status}
                            </span>
                          </span>
                        )}
                      </span>
                    </span>
                    <Amounts a={a} mask={mask} />
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );

  const address = walletShort || (walletAddress ? shortHex(walletAddress) : 'Wallet');

  return (
    <section className="pf pfd" data-demo={demo || undefined} aria-label="Portfolio">
      <h1 className="sr-only">Portfolio</h1>
      {demo ? (
        <div className="pfd__lead">
          <DemoBanner onConnect={onConnect} />
          <span ref={sentinel} className="pfd__sentinel" aria-hidden="true" />
        </div>
      ) : (
        <span ref={sentinel} className="pfd__sentinel" aria-hidden="true" />
      )}
      <div ref={bar} className="pfd__head" data-compact={compact || undefined}>
        <header className="pfd__profile">
          {demo ? (
            <span className="pfd__avatar pfd__avatar--demo" aria-hidden="true">
              <WalletBold size={24} />
            </span>
          ) : (
            <span className="pfd__avatar" style={avatarStyle(walletAddress)} aria-hidden="true" />
          )}
          {demo ? (
            <span className="pfd__who">
              <span className="pfd__addr pfd__demo-name">
                <span className="pfd__demo-text">{DEMO_NAME}</span>
                <EyeBold size={16} aria-hidden="true" />
              </span>
            </span>
          ) : (
            <span className="pfd__who" title={walletAddress}>
              <span className="pfd__addr">{address}</span>
              {walletAddress && <small className="pfd__full">{longShort(walletAddress)}</small>}
            </span>
          )}
          <div className="pfd__tools">
            <ScopeSwitch value={scope} onChange={setScope} />
            <NetworkFilter value={net} chains={chains.map((c) => c.id)} onChange={setNet} />
          </div>
        </header>

        <div className="pfd__tabs" role="tablist" aria-label="Portfolio views">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              id={`${uid}-tab-${v.id}`}
              aria-selected={view === v.id}
              aria-controls={`${uid}-panel`}
              className="pfd__tab"
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${view}`}>
        {view === 'overview' ? overview : view === 'tokens' ? tokensView : activityView}
      </div>

      {demo && (
        <div
          className="pfd__dock"
          data-shown={(lower && view === 'overview') || undefined}
          inert={!(lower && view === 'overview')}
        >
          <span>Track your portfolio</span>
          <button type="button" className="pfd__sign" onClick={onConnect}>
            Connect wallet
          </button>
        </div>
      )}
    </section>
  );
}
