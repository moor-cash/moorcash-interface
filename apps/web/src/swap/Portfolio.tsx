import { AllNetworksMark, NetworksMark } from '../components/AllNetworksMark';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AddLinear,
  AltArrowDownLinear,
  ArrowDownLinear,
  ArrowRightUpBold,
  CoinsBold,
  DownloadMinimalisticBold,
  HandMoneyBold,
  HistoryBold,
  MagnifierLinear,
  RefreshLinear,
  TransferHorizontalBold,
  UploadMinimalisticBold,
  WalletBold,
  type Icon,
} from '../components/icons';
import { entryKey } from '../lib/activityFacts';
import {
  CHAINS,
  chainOf,
  countedChains,
  COMING_SOON,
  TOKENS,
  ZERO_BALANCES,
  heldAmount,
  listAmount,
  tokenInfo,
  poolLive,
  priceOf,
  symbolOf,
  usd,
  usdText,
  type Activity,
  type Balances,
  type ChainId,
  type Symbol,
  type Token,
  percentText,
} from '../lib/market';
import { settleSmoothScroll } from '../lib/smoothScroll';
import { walletPool } from '../lib/moorWallet';
import { useMask, useSession } from '../lib/session';
import { useAddressName, useNames, usernamesOn } from '../lib/usernames';
import { usePopover } from '../lib/hooks';
import { POPOVER, prefersReducedMotion, SPRING, tween, usePhone } from '../lib/motion';
import { shortMoor } from '../lib/address';
import { avatarStyle } from '../lib/avatar';
import { useSolanaWallet } from '../lib/solanaWallet';
import { ChainMark, TokenIcon } from '../components/Logos';
import { IconChip, type Hue } from '../components/IconChip';
import { InfoTip } from '../components/InfoTip';
import { Reveal, SlideThumb } from '../components/Presence';
import { RollingNumber, TweenNumber } from '../components/RollingNumber';
import { NAV_GLYPHS, type Tab } from '../components/navItems';
import { Pager } from '../components/Pager';
import { ValueChart, type Tone } from '../components/ValueChart';
import {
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
  type Move,
  type Point,
  type Range,
  type Scope,
  type ScopeValues,
  type Snapshot,
  onSteps,
  coveringRange,
  firstMove,
  movesSeries,
  pricedSeries,
} from '../lib/portfolioHistory';
import { useDayCharts } from '../lib/dayCharts';
import { dayChange } from '../lib/dayFigures';
import { PRICE_SPAN, usePriceHistory } from '../lib/priceHistory';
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
import { TokenRing } from './TokenRing';
import { pageOf, type PageAt } from '../lib/pages';
import '../ux-portfolio.css';

type PriceOf = (s: Symbol) => number | null;

const demoPrice: PriceOf = (s) => DEMO_PRICES[s] ?? null;

/** Dollar value of a set of balances; null while any held token has no price. */
function value(b: Balances, price: PriceOf): number | null {
  let sum = 0;
  for (const k of Object.keys(b)) {
    // Tokens Moor does not list have no price (the feed is never asked about them, ADR-0047): the total leaves them out.
    if (!b[k] || tokenInfo(k).custom) continue;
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
  { value: 'public', label: 'Public' },
  { value: 'private', label: 'Private' },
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

type View = 'overview' | 'tokens' | 'activity';
const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'activity', label: 'Activity' },
];

type NetFilter = ChainId | 'all';

/** Pixels of scroll over which the sample's connect bar goes from hidden to fully in. */
const DOCK_RUN = 200;
/** Pixels of scroll over which the profile row folds once the bar is stuck under the site header. */
const FOLD_RUN = 56;
/** Pixels of scroll over which the stuck bar's backdrop fades in. */
const STUCK_RUN = 12;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** One cached formatter: the counting total calls it every frame. */
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdFast = (n: number) => USD.format(n);
/** "+$12.00" or "−$12.00" while a return counts, so the sign flips with the figure if it crosses zero. */
const signedUsd = (n: number) =>
  `${n >= 0.005 ? '+' : n <= -0.005 ? '−' : ''}${USD.format(Math.abs(n))}`;

/**
 * The chart point under the pointer. Only the headline subscribes, so moving across the chart re-renders the figure
 * and nothing else on the page.
 */
function createPick() {
  let value: number | null = null;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (next: number | null) => {
      if (next === value) return;
      value = next;
      subs.forEach((f) => f());
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
  };
}
type PickStore = ReturnType<typeof createPick>;

/**
 * The overview's cards rise in one after another on load. Cards that start below the window hold their entrance
 * (data-pending) until they scroll in, and then rise without the load stagger, so nothing waits once it is on
 * screen. Reduced motion skips it.
 */
function useRevealOnEnter(root: RefObject<HTMLElement | null>, key: unknown) {
  useLayoutEffect(() => {
    const host = root.current;
    if (!host || typeof IntersectionObserver === 'undefined' || prefersReducedMotion()) return;
    const below = [...host.querySelectorAll<HTMLElement>('.pfd__sec')].filter(
      (el) => el.getBoundingClientRect().top > window.innerHeight,
    );
    if (!below.length) return;
    below.forEach((el) => {
      el.setAttribute('data-pending', '');
      el.setAttribute('data-late', '');
    });
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.removeAttribute('data-pending');
          io.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -6% 0px' },
    );
    below.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      below.forEach((el) => {
        el.removeAttribute('data-pending');
        el.removeAttribute('data-late');
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ref is stable; `key` says when to look again
  }, [key]);
}

/** A card's place in the overview's load stagger. */
const secIndex = (i: number) => ({ '--sec': i }) as CSSProperties;

/** The row's place in a staggered list, for the CSS that times its entrance. */
const rowIndex = (i: number) => ({ '--i': i }) as CSSProperties;

/** Less than half a cent either way is no change at all. */
const toneOf = (n: number | null): Tone =>
  n === null || Math.abs(n) < 0.005 ? 'flat' : n > 0 ? 'up' : 'down';

/** A gain under a cent still has its colour when its percent shows: on a small balance that is the whole day's move. */
const gainTone = (g: { usd: number; pct: number | null } | null): Tone => {
  if (g === null) return 'flat';
  if (Math.abs(g.pct ?? 0) < 0.00005) return toneOf(g.usd);
  return g.usd > 0 ? 'up' : 'down';
};
const shareOf = (change: number, from: number) => ({
  usd: change,
  pct: from > 0 ? change / from : null,
});

/** A small filled triangle, up or down. */
function Delta({ tone }: { tone: Tone }) {
  if (tone === 'flat') return null;
  return (
    <svg className={`pfd__delta pfd__delta--${tone}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d={tone === 'up' ? 'M8 4.5 12.5 11.5H3.5Z' : 'M8 11.5 3.5 4.5H12.5Z'} />
    </svg>
  );
}

/**
 * "$1,234.56" with ".56" in the quieter ink (premium/portfolio.css), whose digits roll to a new price or balance
 * instead of jumping.
 */
function RollMoney({ text, className }: { text: string; className?: string }) {
  return (
    <RollingNumber value={text} className={className ? `pfd__roll ${className}` : 'pfd__roll'} />
  );
}

/**
 * Where an arrow key, Home or End moves the choice in a row of options: arrows wrap around, and a horizontal row
 * leaves Up and Down to the page.
 */
function nextIndex(key: string, index: number, count: number, vertical = true): number | null {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const steps: Record<string, number> = vertical
    ? { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    : { ArrowRight: 1, ArrowLeft: -1 };
  const step = steps[key];
  return step === undefined ? null : (index + step + count) % count;
}

const centsText = (n: number) => (n > 0 && n < 0.005 ? `<${usd(0.01)}` : usd(n));

/** "$200.00 (22.22%)", unsigned: the triangle beside it carries the direction. No change yet reads "$0.00 (–)". */
const moveText = (c: Change | Return | null) =>
  c === null
    ? `${usd(0)} (–)`
    : `${centsText(Math.abs(c.usd))} (${c.pct === null ? '–' : percentText(c.pct)})`;

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const atOf = (a: Activity) =>
  typeof a.time === 'number' && a.time > 0 ? new Date(a.time * 1000) : null;
const utcClock = (d: Date) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
/** "Dec 16, 08:45 UTC": every activity time is UTC, so one entry reads the same on every device. */
const utcStamp = (d: Date) =>
  `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;

const KIND_DONE: Record<Activity['kind'], string> = {
  Deposit: 'Deposited',
  Swap: 'Swapped',
  Send: 'Sent',
  Withdraw: 'Withdrew',
  Receive: 'Received',
};

const doneWord = (a: Activity) => (a.isReturn ? 'Returned' : KIND_DONE[a.kind]);

const KIND_GLYPH: Record<Activity['kind'], { icon: Icon; hue: Hue }> = {
  Deposit: NAV_GLYPHS.deposit,
  Swap: NAV_GLYPHS.swap,
  Send: NAV_GLYPHS.send,
  Withdraw: NAV_GLYPHS.withdraw,
  Receive: { icon: HandMoneyBold, hue: 'blue' },
};

type ActKind = 'all' | Activity['kind'];
const ACT_KINDS: { id: ActKind; label: string }[] = [
  { id: 'all', label: 'All types' },
  { id: 'Swap', label: 'Swaps' },
  { id: 'Send', label: 'Sends' },
  { id: 'Receive', label: 'Receipts' },
  { id: 'Deposit', label: 'Deposits' },
  { id: 'Withdraw', label: 'Withdrawals' },
];

type ActSpan = 'all' | 'day' | 'week' | 'month';
const ACT_SPANS: { id: ActSpan; label: string; ms: number }[] = [
  { id: 'all', label: 'All time', ms: Infinity },
  { id: 'day', label: '24 hours', ms: 24 * 3_600_000 },
  { id: 'week', label: '7 days', ms: 7 * 24 * 3_600_000 },
  { id: 'month', label: '30 days', ms: 30 * 24 * 3_600_000 },
];

/** "USDC → DAI" for a swap, "Deposit USDC" for the rest. */
function titleOf(a: Activity) {
  if (a.pair) return `${a.pair[0]} → ${a.pair[1]}`;
  const symbol = symbolOf(a.amount);
  return symbol ? `${a.kind} ${symbol}` : a.kind;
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

/** What came in, in green with a plus, over what went out, in grey with a minus. */
function Amounts({ a, mask }: { a: Activity; mask: (s: string) => string }) {
  const spent = a.sold ? `−${a.sold.replace(/^[+−-]/, '')}` : null;
  return (
    <span className="hist__side hist__amt" data-status={a.status.toLowerCase()}>
      <b data-sign={signOf(a.amount)} title={mask(a.amount)}>
        {mask(listAmount(a.amount))}
      </b>
      {spent && (
        <span data-sign="out" title={mask(spent)}>
          {mask(listAmount(spent))}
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
        {/* An unlisted token's name is whatever its contract says, so the label that carries its address leads. */}
        <b>{t.custom ? t.symbol : t.name}</b>
        <small>{t.custom ? t.name : t.symbol}</small>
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

/** All / Public / Private as three plain words; a soft pill sits under the chosen one and glides between them. */
function ScopeSwitch({
  value,
  onChange,
  group,
}: {
  value: Scope;
  onChange: (s: Scope) => void;
  group: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = SCOPES.findIndex((s) => s.value === value);

  const move = (e: KeyboardEvent) => {
    const next = nextIndex(e.key, index, SCOPES.length);
    if (next === null) return;
    e.preventDefault();
    onChange(SCOPES[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div className="pfd__scope" role="radiogroup" aria-label="Balance to show" onKeyDown={move}>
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
          {s.value === value && <SlideThumb group={group} className="pfd__scope-pill" />}
          {s.label}
        </button>
      ))}
    </div>
  );
}

/** One Performance row: signed dollars and percent, green up and red down, or a dash while the cost is not known. */
function PerfRow({
  name,
  r,
  loading,
  hidden,
  mask,
}: {
  name: string;
  r: Return | null;
  loading: boolean;
  hidden: boolean;
  mask: (s: string) => string;
}) {
  const tone = gainTone(r ?? null);
  const sign = tone === 'up' ? '+' : tone === 'down' ? '−' : '';
  return (
    <div>
      <dt>{name}</dt>
      <dd className={`pfd__perf-val pfd__perf-val--${tone}`}>
        {loading ? (
          <span className="skel skel--sm" role="img" aria-label="Loading" />
        ) : r === null ? (
          <span className="pfd__soft">—</span>
        ) : (
          <>
            {hidden ? (
              mask(`${sign}${usd(Math.abs(r.usd))}`)
            ) : (
              <TweenNumber value={r.usd} format={signedUsd} />
            )}
            {r.pct !== null && <span> ({mask(`${sign}${percentText(r.pct)}`)})</span>}
          </>
        )}
      </dd>
    </div>
  );
}

type Side = 'private' | 'public';
const SIDE_NAME: Record<Side, string> = { private: 'Private', public: 'Public' };

const NAMES = new Intl.ListFormat('en');

/** What the page says while networks do not answer. All of them at once is the connection rather than the networks. */
function silentText(silent: ChainId[]) {
  if (silent.length >= CHAINS.length)
    return 'No network is answering. Check your connection, VPN or proxy. Moor keeps trying.';
  const names = NAMES.format(silent.map((id) => chainOf(id).name));
  return silent.length > 1
    ? `Still waiting for ${names}. Their figures may be missing until they answer.`
    : `Still waiting for ${names}. Its figures may be missing until it answers.`;
}

/** Why the private side has no figure: still loading, waiting for a signature, or no pool on these networks. */
type PrivState = 'ok' | 'loading' | 'locked' | 'soon';

/**
 * The balance in the public wallet and the one in the private pool, a card each: its total over a ring of the tokens
 * it is made of.
 */
function BalanceCards({
  id,
  priv,
  pub,
  privState,
  unsettled,
  isSaid,
  loading,
  hidden,
  mask,
  onOpenPrivate,
  onDeposit,
  uncounted,
  parts,
}: {
  id: string;
  priv: number | null;
  pub: number | null;
  privState: PrivState;
  /** What there is to say of a private side that can still change, and whether the total above says it already. */
  unsettled: string | null;
  isSaid: boolean;
  loading: boolean;
  hidden: boolean;
  mask: (s: string) => string;
  onOpenPrivate: () => void;
  onDeposit: () => void;
  /** What the public side leaves out, if it does. */
  uncounted: string | null;
  /** Each side's tokens by value, largest first, for its ring. One without a price counts as nothing. */
  parts: Record<Side, { symbol: Symbol; v: number }[]>;
}) {
  const valueOf = (side: Side) => {
    const v = side === 'private' ? priv : pub;
    if (loading || (side === 'private' && privState === 'loading'))
      return <span className="skel skel--sm" role="img" aria-label="Loading" />;
    if (v === null) return <span className="pfd__soft">—</span>;
    return hidden ? mask(usd(v)) : <RollMoney text={usd(v)} className="pfd__split-num" />;
  };
  const noteOf = (side: Side) => {
    if (loading) return null;
    if (side === 'private' && privState === 'loading') return unsettled;
    if (side === 'private' && privState === 'soon') return COMING_SOON;
    if (side === 'private' && privState === 'locked')
      return (
        <>
          Only your signature opens it
          <button type="button" className="pfd__link" onClick={onOpenPrivate}>
            Sign to see
          </button>
        </>
      );
    if (side === 'private' && unsettled) return unsettled;
    if ((side === 'private' ? priv : pub) !== 0) return null;
    if (parts[side].length > 0) return 'No price yet for the tokens here';
    if (side === 'public') return uncounted ?? 'No tokens in this wallet yet';
    return (
      <>
        Nothing private yet
        <button type="button" className="pfd__link" onClick={onDeposit}>
          Deposit
        </button>
      </>
    );
  };
  const ringOf = (side: Side) =>
    side === 'private' && privState !== 'ok' ? [] : parts[side].filter((x) => x.v > 0);
  // With nothing to draw a ring of, the note in its place says it.
  const isApart = !!unsettled && !isSaid && !loading && ringOf('private').length > 0;
  return (
    <div className="pfd__sides">
      {(['public', 'private'] as const).map((side) => (
        <section
          key={side}
          className="pfd__card pfd__split pfd__sec"
          style={secIndex(2)}
          aria-labelledby={`${id}-${side}`}
        >
          <header>
            {/* The ring carries the name for the eye. */}
            <h2 id={`${id}-${side}`} className="sr-only">
              {SIDE_NAME[side]}
            </h2>
            <p className="pfd__split-val">
              <SecMark />
              {valueOf(side)}
            </p>
            {/* In both, so that the rings stay level. */}
            {isApart && (
              <p className="pfd__split-state" role={side === 'private' ? 'status' : undefined}>
                {side === 'private' ? unsettled : '\u00a0'}
              </p>
            )}
          </header>
          <TokenRing
            name={SIDE_NAME[side]}
            parts={ringOf(side)}
            hidden={hidden}
            money={usd}
            percent={percentText}
            mask={mask}
          >
            <p className="pfd__split-none">{noteOf(side)}</p>
          </TokenRing>
        </section>
      ))}
    </div>
  );
}

/** The connect banner over the sample wallet, on a faint dot grid. */
function DemoBanner({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="pfd__banner">
      <p className="pfd__banner-text">
        <b>Connect a wallet</b> to view your portfolio
      </p>
      <button type="button" className="pfd__sign pfd__banner-cta" onClick={onConnect}>
        Connect
      </button>
    </div>
  );
}

// Outside the figure, which renders on every point the pointer passes.
const CHART_TIP = (
  <InfoTip label="How is the chart counted?">
    Value of your holdings at each moment&apos;s price. Where this browser saw your balance change,
    the line follows what it recorded then. It is green when that value went up and red when it went
    down. Money moved in or out is counted on its own, so a deposit never reads as a gain.
  </InfoTip>
);

/**
 * The chart in the colour of its own rise or fall: over the whole range, or up to the point under the pointer. It
 * renders again only when that colour turns, not on every point.
 */
function PickedChart({
  pick,
  toneAt,
  tone,
  ...chart
}: Omit<ComponentProps<typeof ValueChart>, 'onPick'> & {
  pick: PickStore;
  toneAt: (index: number) => Tone;
}) {
  const read = () => {
    const at = pick.get();
    return at === null || at >= chart.points.length ? tone : toneAt(at);
  };
  const shown = useSyncExternalStore(pick.subscribe, read, read);
  // The pick outlives the chart, which goes with its view and may leave from under the pointer.
  useEffect(() => () => pick.set(null), [pick]);
  return <ValueChart {...chart} tone={shown} onPick={pick.set} />;
}

/**
 * The overview's total and change. While a chart point is picked the total counts to that moment's value and the
 * change runs up to it; the range words give way to the moment's time.
 */
function Figure({
  pick,
  series,
  total,
  change,
  inflow,
  paidIn,
  rangeText,
  unsettled,
  hidden,
  mask,
}: {
  pick: PickStore;
  series: Point[];
  total: number;
  change: Change | null;
  inflow: (from: number, to: number) => number;
  paidIn: ((from: number, to: number) => number) | undefined;
  rangeText: string;
  /** Said in place of the change: a total that can still move has none yet. */
  unsettled: string | null;
  hidden: boolean;
  mask: (s: string) => string;
}) {
  const phone = usePhone();
  const at = useSyncExternalStore(pick.subscribe, pick.get, pick.get);
  const picked = at === null ? null : (series[at] ?? null);
  const shown = picked && at !== null ? changeOf(series.slice(0, at + 1), inflow, paidIn) : change;
  const moved = shown?.moved ?? 0;
  const way = toneOf(moved);
  return (
    <div className="pfd__figure">
      <p className="pfd__total">
        {hidden ? (
          mask(usd(total))
        ) : (
          <TweenNumber value={picked ? picked.v : total} format={usdFast} />
        )}
      </p>
      {unsettled ? (
        <p className="pfd__pnl">
          <span role="status">{unsettled}</span>
          {picked && !phone && <span className="pfd__when">{utcTime(picked.t)}</span>}
        </p>
      ) : (
        <p
          className="pfd__pnl"
          aria-live={picked ? 'off' : undefined}
          data-picked={(picked && phone) || undefined}
        >
          <Delta tone={gainTone(shown)} />
          {/* The amount and percent take the move's colour; the date or range words keep the muted ink. */}
          <span className="pfd__move" data-tone={gainTone(shown)}>
            {mask(moveText(shown))}
          </span>
          {/* A phone writes the moment on the chart, over the finger; here it would wrap and push the chart down. */}
          <span className="pfd__when">{picked && !phone ? utcTime(picked.t) : rangeText}</span>
          {CHART_TIP}
          {/* Why the line rose or fell when the change beside it did not. It keeps its place while the pointer is on a
            moment before the money moved, so nothing under it shifts. */}
          {toneOf(change?.moved ?? 0) !== 'flat' || way !== 'flat' ? (
            <span className="pfd__moved" data-off={way === 'flat' || undefined}>
              <Delta tone={way} />
              <span className="pfd__move" data-tone={way}>
                {mask(usd(Math.abs(moved)))}
              </span>
              {moved < 0 ? 'moved out' : 'moved in'}
            </span>
          ) : null}
        </p>
      )}
    </div>
  );
}

/** The small lime tag that leads each section title. */
function SecMark() {
  return <span className="pfd__sec-mark" aria-hidden="true" />;
}

function ViewAll({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="pfd__more" onClick={onClick}>
      {children}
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

type Holding = {
  t: Token;
  amt: number;
  v: number | null;
  price: number | null;
  day: number | null;
  chains: ChainId[];
};

type SortDir = 'desc' | 'asc';

/** Rows on one page of the Activity tab, and of the Tokens tab. */
const ACT_PAGE = 25;
const TOKEN_PAGE = 20;
/** Rows of Recent activity on the overview: about as many as the token list beside it has, within these. */
const RECENT_MIN = 5;
const RECENT_MAX = 10;
/** Tokens the overview lists on each side. */
const SIDE_ROWS = 5;

/** The moves behind the private balance the filter shows; null when any network in it cannot say. */
function movesOf(
  chains: { id: ChainId }[],
  net: ChainId | 'all',
  byChain: Partial<Record<ChainId, Move[] | null>>,
): Move[] | null {
  const all: Move[] = [];
  for (const { id } of chains) {
    if (!poolLive(id) || (net !== 'all' && id !== net)) continue;
    const moves = byChain[id];
    if (!moves) return null;
    all.push(...moves);
  }
  return all;
}

/** Private activity is read on the device, so until the wallet signs there is nothing to list yet. */
function SignToRead({ onSign }: { onSign: () => void }) {
  return (
    <div className="pfd__nodata">
      <span className="pfd__empty-icon" aria-hidden="true">
        <HistoryBold size={16} />
      </span>
      Your private activity is read on this device after you sign.
      <button type="button" className="pfd__sign" onClick={onSign}>
        Sign to read your activity
      </button>
    </div>
  );
}

/** Holds the place of the activity while it is being read. */
function ActivityWaiting() {
  return (
    <ol className="pfd__tl" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="pfd__tl-item pfd__tl-item--skel">
          <span className="skel pfd__skel-dot" />
          <span className="pfd__tl-main">
            <span className="pfd__skel-line">
              <span className="skel skel--sm" />
            </span>
            <span className="pfd__skel-line pfd__skel-line--lg">
              <span className="skel" />
            </span>
          </span>
          <span className="skel skel--sm" />
        </li>
      ))}
    </ol>
  );
}

/** Everything the wallet holds across Moor's networks, private and public, with its value over time. */
export function Portfolio({
  onOpenPrivate,
  onConnect,
  onTab,
  onUsername,
}: {
  onOpenPrivate: () => void;
  onConnect: () => void;
  onTab: (t: Tab) => void;
  /** Opens Settings on the username. */
  onUsername: () => void;
}) {
  const session = useSession();
  const { connected, loadAllChains, settings, chain, walletAddress = '' } = session;
  const { evmAddress } = session;
  const solanaAddress = useSolanaWallet()?.address;
  // The person's own wallets: the one the private balance belongs to and the one beside it.
  const own = [walletAddress, evmAddress, solanaAddress].filter((a) => !!a) as string[];
  // Known only while the private balance is open, like the Moor address it belongs to.
  const wallet = walletPool(session.openPools ?? [], chain);
  const nameChain = wallet?.chain ?? chain;
  const mine = useAddressName(nameChain, wallet?.mainAddress ?? null);
  const names = useNames(nameChain);
  const canName =
    usernamesOn() &&
    poolLive(nameChain) &&
    mine.state !== 'named' &&
    !(names.status === 'ready' && !names.open);
  // With no wallet connected the page lays out a fixed sample wallet instead, labelled as one, so the layout reads
  // filled in. It never touches the session's balances, the recorded history or storage.
  const returning = !!session.returning;
  const demo = !connected && !returning;
  const chains = demo ? CHAINS : countedChains(chain);
  const poolHere = demo ? demoPoolLive : (id: ChainId) => poolLive(id);
  const isRead = (id: ChainId) => demo || !poolHere(id) || !!session.privateByChain[id];
  const opened = demo || session.unlocked || chains.some((c) => poolHere(c.id) && isRead(c.id));
  /** Signed for before: the balance is on its way, so the page waits instead of asking to sign. */
  const coming = !opened && (returning || !!session.reopening);
  const isComing = (id: ChainId) => !isRead(id) && (coming || !!session.comingChains?.includes(id));
  const unlocked = opened || chains.some((c) => isComing(c.id));
  /** For a few seconds a total waits for every network. Then it does without, and says which ones are missing. */
  const isPatient = !demo && (returning || !!session.privateComing);
  const seen = session.seenByChain ?? {};
  /**
   * The last figures stand in for the networks whose private balance is still opening. As long as the total waits, all
   * of them or none: with one missing it would only be replaced.
   */
  const seenByChain =
    demo || (isPatient && chains.some((c) => !isRead(c.id) && !seen[c.id])) ? {} : seen;
  const hasFigure = (id: ChainId) => isRead(id) || !!seenByChain[id];
  const readingOlder = session.readingOlder ?? [];
  const naming =
    !demo &&
    (returning || (usernamesOn() && poolLive(nameChain) && (coming || mine.state === 'loading')));
  const allLoading = !demo && session.allLoading;
  const publicByChain = demo
    ? Object.fromEntries(chains.map((c) => [c.id, DEMO_PUBLIC[c.id] ?? ZERO_BALANCES]))
    : session.publicByChain;
  const privateByChain = demo
    ? Object.fromEntries(chains.map((c) => [c.id, DEMO_PRIVATE[c.id] ?? ZERO_BALANCES]))
    : { ...seenByChain, ...session.privateByChain };
  const priceFor: PriceOf = demo ? demoPrice : priceOf;
  const usdFor = (amount: number, s: Symbol) => {
    const p = priceFor(s);
    return p === null ? null : amount * p;
  };
  const liveMask = useMask();
  const mask = demo ? (text: string) => text : liveMask;
  const uid = useId();
  const [view, setViewState] = useState<View>('overview');
  // The first view arrives with the page; only later switches fade in on their own.
  const [switched, setSwitched] = useState(false);
  const setView = (next: View) => {
    if (next === view) return;
    setSwitched(true);
    setViewState(next);
  };
  /** From a link inside a view: that link goes away with its view, so the focus moves to the new view's tab. */
  const openView = (next: View) => {
    setView(next);
    tabRefs.current[VIEWS.findIndex((v) => v.id === next)]?.focus({ preventScroll: true });
  };
  const [scope, setScope] = useState<Scope>('all');
  const [range, setRange] = useState<Range>('1D');
  const [net, setNet] = useState<NetFilter>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortDir>('desc');
  const [actQuery, setActQuery] = useState('');
  const [actKind, setActKind] = useState<ActKind>('all');
  const [actSpan, setActSpan] = useState<ActSpan>('all');
  const [actAt, setActAt] = useState<PageAt>({ key: '', page: 1 });
  const [tokenAt, setTokenAt] = useState<PageAt>({ key: '', page: 1 });
  // The chart point under the pointer, if any; the headline shows that moment while it is set.
  const [pick] = useState(createPick);
  // The window ends now, and moves every minute even while nothing new is recorded.
  const [clock, setClock] = useState(() => Date.now());
  // In the sample, whether the connect bar is far enough in to take clicks.
  const [lower, setLower] = useState(false);
  const sentinel = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const tokensRef = useRef<HTMLElement>(null);
  const overRef = useRef<HTMLDivElement>(null);
  // The Tokens or the Activity list, whichever is open.
  const listTop = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  // The range words and the view tabs, so arrow keys can move focus with the choice.
  const rangeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Snapshots are kept per wallet, the one beside it and the set of networks: a second wallet is no gain, and the local
  // test chain never mixes with real ones.
  const beside = session.solanaOwns ? evmAddress : solanaAddress;
  const book = [...chains.map((c) => c.id), ...(beside ? [beside] : [])].join('+');
  const history = useSyncExternalStore(subscribeHistory, () => readHistory(walletAddress, book));
  // Past prices are read for every tracked coin whatever the wallet holds; the sample never asks for them.
  // The private balance's own record says what was held when, so its line does not depend on this browser having been
  // open. "All" then starts at the first deposit, at the finest prices that reach back to it.
  const moves = scope === 'private' && !demo ? movesOf(chains, net, session.privateMoves) : null;
  const since = moves && firstMove(moves);
  const priceRange = since && range === 'All' ? coveringRange(clock - since) : range;
  const pastPrices = usePriceHistory(priceRange, !demo);
  const { charts: dayCharts } = useDayCharts(view === 'tokens' && !demo);

  // The wallets are read on every network when the page opens, and again when one comes or moves to another account.
  useEffect(() => {
    if (connected) loadAllChains();
  }, [connected, walletAddress, evmAddress, solanaAddress]); // eslint-disable-line react-hooks/exhaustive-deps

  // While no network has answered nothing is known, which is still loading rather than an empty wallet. A wallet on a
  // network Moor has not opened yet has none to wait for.
  const asked = demo
    ? chains
    : chains.filter((c) => (c.id === 'solana' ? solanaAddress : evmAddress));
  const loading = allLoading || (asked.length > 0 && !asked.some((c) => publicByChain[c.id]));
  const uncounted =
    !demo && solanaAddress && !chains.some((c) => c.id === 'solana')
      ? 'Tokens on Solana don’t show here yet'
      : null;
  const silent = demo ? [] : session.silentChains;
  const anyPrivate = chains.some((c) => poolHere(c.id));

  // Each network's figures. A network not read yet (or unreachable) has no figure instead of a zero.
  const perChain = chains.map((c) => {
    const pb = publicByChain[c.id];
    const qb = privateByChain[c.id];
    const live = poolHere(c.id);
    const pub = pb ? value(pb, priceFor) : null;
    // Private is known when the pool is not here (nothing to hold) or the balance is open and read.
    const privKnown = !live || (unlocked && !!qb && value(qb, priceFor) !== null);
    // The last figures, and those of an account that is still looked for, are to look at and not to be recorded.
    const isFinal = !live || demo || (isRead(c.id) && !readingOlder.includes(c.id));
    const priv = live && unlocked && qb ? value(qb, priceFor) : 0;
    return { c, pub, priv, isKnown: privKnown && isFinal };
  });

  // Record what the page knows across every network, and per network for the filter.
  const known: Snapshot['v'] = {};
  const byChain: NonNullable<Snapshot['c']> = {};
  if (!loading) {
    for (const x of perChain) {
      const cv: ScopeValues = {};
      if (x.pub !== null) cv.public = x.pub;
      if (x.isKnown && anyPrivate) cv.private = x.priv ?? 0;
      if (x.pub !== null && x.isKnown) cv.all = x.pub + (x.priv ?? 0);
      if (Object.keys(cv).length) byChain[x.c.id] = cv;
    }
    const pubAll = sumOrNull(perChain.map((x) => x.pub));
    const privAll = perChain.every((x) => x.isKnown)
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

  // Stuck under the site header, the bar takes the header's surface and the profile row folds into a slim line,
  // the sample's the same as a real wallet's. Both follow the scroll position itself rather than a timer, so the fold moves exactly as far
  // as the page does and reverses the moment the scroll does. Only CSS variables change, never React state.
  useEffect(() => {
    const el = sentinel.current;
    const host = bar.current;
    if (!el || !host) return;
    const top = parseFloat(getComputedStyle(host).top) || 0;
    let frame = 0;
    const update = () => {
      frame = 0;
      const past = top - el.getBoundingClientRect().top;
      host.style.setProperty('--stuck', String(clamp01(past / STUCK_RUN)));
      const fold = clamp01(past / FOLD_RUN);
      host.style.setProperty('--fold-p', String(prefersReducedMotion() ? Math.round(fold) : fold));
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
    // The sentinel is a different element with and without a wallet, so look again when that changes.
  }, [demo]);

  // A view opened from further down the page starts at its own top, not under the bar.
  useLayoutEffect(() => {
    const el = sentinel.current;
    const host = bar.current;
    if (!switched || !el || !host) return;
    const past = (parseFloat(getComputedStyle(host).top) || 0) - el.getBoundingClientRect().top;
    if (past <= 0) return;
    settleSmoothScroll();
    window.scrollBy({ top: -past, behavior: 'instant' });
  }, [view, switched]);

  // The sample's connect bar fades and rises in over the first DOCK_RUN px of scroll after the token
  // list enters the screen, and backs out the same way. Never at the very top, even on a tall screen.
  useEffect(() => {
    const el = tokensRef.current;
    const host = dock.current;
    if (!demo || !host) return;
    if (!el) {
      host.style.setProperty('--dock-p', '0');
      veil.current?.style.setProperty('--dock-p', '0');
      setLower(false);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const into = Math.min(window.innerHeight - el.getBoundingClientRect().top, window.scrollY);
      // A page that scrolls less than DOCK_RUN in all still brings the bar fully in at its end.
      const room = document.documentElement.scrollHeight - window.innerHeight;
      const run = Math.min(DOCK_RUN, room);
      const p = run > 0 ? clamp01(into / run) : 0;
      // Eased so the bar arrives quickly and settles gently, like the rest of the page's motion.
      const e = prefersReducedMotion() ? Math.round(p) : 1 - (1 - p) ** 3;
      host.style.setProperty('--dock-p', String(e));
      veil.current?.style.setProperty('--dock-p', String(e));
      setLower(p > 0.5);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [demo, view]);

  useRevealOnEnter(overRef, view);

  // What the page shows: the networks the filter picks.
  const sel = net === 'all' ? perChain : perChain.filter((x) => x.c.id === net);
  const selIds = new Set<string>(sel.map((x) => x.c.id));
  const selPrivate = sel.some((x) => poolHere(x.c.id));
  const pubTotal = sumOrNull(sel.map((x) => x.pub));
  const pools = unlocked ? sel.filter((x) => poolHere(x.c.id)) : [];
  const missing = pools.filter((x) => !hasFigure(x.c.id));
  const late = missing.filter((x) => isComing(x.c.id));
  const hasNone = missing.length > 0 && missing.length === pools.length;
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
  const privateWaits = late.length > 0 && (isPatient || hasNone);
  const totalWaits =
    scope === 'private' ? privateWaits : scope === 'all' && isPatient && late.length > 0;
  const hasTotal = total !== null && !(scope === 'private' && hasNone);
  const showFigures = !loading && !privateBlocked && !totalWaits && hasTotal;
  const namesOf = (list: typeof sel) => NAMES.format(list.map((x) => x.c.name));
  /** What to say of the private figures as long as the chain has not had its last word. */
  const unsettled =
    isPatient && late.length > 0
      ? null
      : late.length > 0
        ? `Still reading ${hasNone ? 'your private balance' : namesOf(late)}…`
        : pools.some((x) => !isRead(x.c.id) && hasFigure(x.c.id))
          ? 'Updating…'
          : missing.length > 0
            ? `Without your private balance on ${namesOf(missing)}`
            : pools.some((x) => readingOlder.includes(x.c.id))
              ? 'Checking older payments…'
              : null;
  const word = scope === 'public' ? null : unsettled;

  // Everything Moor lists, then the unlisted tokens this wallet has a balance of on any network.
  const unlisted = new Set(
    chains
      .flatMap((c) => [publicByChain[c.id], privateByChain[c.id]])
      .flatMap((b) => Object.entries(b ?? {}))
      .filter(([s, amount]) => amount > 0 && tokenInfo(s).custom)
      .map(([s]) => s),
  );
  const tokens = [...TOKENS, ...[...unlisted].map(tokenInfo)];

  const holdings: Holding[] = tokens.map((t) => {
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
        : (priceChange(history.list, t.symbol, history.now, price) ??
          dayChange(dayCharts[t.symbol], price)),
      chains: where,
    };
  });
  const held = holdings.filter((x) => x.amt > 0).sort((a, b) => (b.v ?? 0) - (a.v ?? 0));
  // Per side, whatever the scope switch shows: the split card always compares the two.
  const heldOn = (side: Side) =>
    tokens
      .map((t) => {
        let amt = 0;
        for (const { c } of sel)
          amt +=
            side === 'public'
              ? (publicByChain[c.id]?.[t.symbol] ?? 0)
              : !unlocked || !poolHere(c.id)
                ? 0
                : (privateByChain[c.id]?.[t.symbol] ?? 0);
        return { symbol: t.symbol, amt, v: usdFor(amt, t.symbol) ?? 0 };
      })
      .filter((x) => x.amt > 0)
      .sort((a, b) => b.v - a.v);
  const splitParts = { private: heldOn('private'), public: heldOn('public') };
  const listed = held.reduce((s, x) => s + (x.v ?? 0), 0);

  const now = demo ? clock : Math.max(history.now, clock);
  const activity = demo ? demoActivity(now) : (session.allActivity ?? []);
  const flows = activity.filter((a) => selIds.has(a.chain));
  // Activity is decrypted with the same signature as the private balance, so until then there is nothing to list.
  const activityLocked = anyPrivate && !opened;
  const activityComing = pools.some((x) => isComing(x.c.id));
  const activityAsks = activityLocked && !coming;
  // Before the private balance is opened the "All" total holds the public side only, so its chart and change read
  // the public history too; the recorded "All" points include private funds this total cannot show yet.
  const seriesScope: Scope = scope === 'all' && !unlocked && selPrivate ? 'public' : scope;
  // What went into the private balance is not known either, and the wallet's own points would show it as a loss. The
  // line is then what the wallet holds now, at past prices.
  const hasUnknownMoves = !demo && (scope === 'public' ? activityLocked : activityAsks);
  const points = hasUnknownMoves ? [] : history.list;
  const step = RANGE_STEP[range];
  const live =
    showFigures && total !== null && (scope === 'public' || !missing.length) ? total : null;
  // With past prices the line is today's holdings at each moment's price, corrected by the recorded points where the
  // balance was different; without them (still loading, or the service failed) it is the recorded points alone.
  const recorded =
    pastPrices && live !== null && moves && since
      ? movesSeries({
          moves,
          prices: pastPrices,
          priceNow: priceOf,
          live,
          now,
          // A little room before the first deposit, so the line rises from zero.
          span: range === 'All' ? (now - since) * 1.04 : RANGE_SPAN[range],
          step: RANGE_STEP[priceRange],
        })
      : null;
  const priced =
    !recorded && pastPrices && live !== null
      ? pricedSeries({
          // The line follows the total, which leaves unlisted tokens out.
          held: holdings
            .filter((h) => !h.t.custom)
            .map((h) => ({ symbol: h.t.symbol, amount: h.amt, price: h.price })),
          prices: pastPrices,
          live,
          list: points,
          scope: seriesScope,
          chain: net === 'all' ? undefined : net,
          now,
          span: PRICE_SPAN[range],
          step,
        })
      : null;
  // The last point is the value shown right now, so the line follows it between recordings.
  const series = demo
    ? live === null
      ? []
      : demoSeries(range, now, live)
    : recorded
      ? recorded.points
      : priced
        ? priced.points
        : onSteps(
            withLive(
              seriesOf(
                points,
                seriesScope,
                now,
                RANGE_SPAN[range],
                net === 'all' ? undefined : net,
                step,
              ),
              live === null ? null : { t: now, v: live },
              step,
            ),
            step,
          );
  // The sample's line already shows what its holdings did, with nothing moved in or out. A priced line holds today's
  // holdings before its first recorded point, so money moved before then is already in it and is not taken out.
  const inflow = (from: number, to: number) =>
    demo
      ? 0
      : recorded
        ? recorded.inflow(from, to)
        : netInflow(
            flows,
            history.list,
            seriesScope,
            priced ? Math.max(from, priced.since) : from,
            to,
            own,
            priceOf,
          );
  const paidIn = recorded?.paidIn;
  const change = changeOf(series, inflow, paidIn);
  const tone = gainTone(change ?? null);
  const scopeName = SCOPES.find((x) => x.value === scope)!.label;

  const returns = !showFigures
    ? null
    : demo
      ? demoReturns(scope)
      : !activityLocked
        ? returnsOf({
            activity: flows,
            scope,
            wallets: own,
            held: held.map((h) => ({ symbol: h.t.symbol, amount: h.amt, value: h.v })),
            priceAt: (symbol, t) => priceAt(history.list, symbol, t),
          })
        : null;

  const hidden = !demo && settings.hideBalances;
  const totalText = total === null ? usdText(null) : usd(total);

  let headline: ReactNode;
  const headlineWaits = loading || totalWaits;
  if (headlineWaits) headline = <span className="skel skel--lg" role="img" aria-label="Loading" />;
  else if (privateBlocked)
    headline = !selPrivate ? (
      <span className="pfd__muted">{COMING_SOON}</span>
    ) : (
      <button type="button" className="pfd__sign" onClick={onOpenPrivate}>
        Sign to see your private balance
      </button>
    );
  else if (hidden || !hasTotal) headline = mask(hasTotal ? totalText : usdText(null));
  else headline = <TweenNumber value={total} format={usdFast} />;

  // In the sample every action needs a wallet first, so each one opens the connect flow.
  const actions: [string, Icon, () => void][] = [
    ['Deposit', DownloadMinimalisticBold, demo ? onConnect : () => onTab('deposit')],
    ['Swap', TransferHorizontalBold, demo ? onConnect : () => onTab('swap')],
    ['Send', ArrowRightUpBold, demo ? onConnect : () => onTab('send')],
    ['Withdraw', UploadMinimalisticBold, demo ? onConnect : () => onTab('withdraw')],
  ];

  const tokensEmpty = (
    <p className="pfd__nodata">
      <span className="pfd__empty-icon" aria-hidden="true">
        <CoinsBold size={16} />
      </span>
      {privateBlocked
        ? 'Your private tokens show here once the balance is open.'
        : (uncounted ?? 'No data found')}
    </p>
  );

  const skeletonRows = (cols: number, rows = 3) =>
    Array.from({ length: rows }, (_, i) => (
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

  /** What one side holds across the picked networks, largest first. */
  const sideHoldings = (side: Side): Holding[] =>
    tokens
      .map((t) => {
        const where: ChainId[] = [];
        let amt = 0;
        for (const { c } of sel) {
          const a =
            side === 'public'
              ? (publicByChain[c.id]?.[t.symbol] ?? 0)
              : unlocked && poolHere(c.id)
                ? (privateByChain[c.id]?.[t.symbol] ?? 0)
                : 0;
          if (a > 0) where.push(c.id);
          amt += a;
        }
        return {
          t,
          amt,
          v: usdFor(amt, t.symbol),
          price: priceFor(t.symbol),
          day: null,
          chains: where,
        };
      })
      .filter((h) => h.amt > 0)
      .sort((a, b) => (b.v ?? 0) - (a.v ?? 0));

  const privState: PrivState = !selPrivate
    ? 'soon'
    : privateWaits
      ? 'loading'
      : unlocked
        ? 'ok'
        : 'locked';
  // With both sides open and empty, one drawing says so for the whole table.
  const listsPrivate = selPrivate && (held.length > 0 || privState !== 'ok' || unsettled !== null);
  // The overview lists each side on its own: the private side once the pool is here.
  const sides: Side[] = scope === 'all' ? ['public', 'private'] : [scope];
  const groups =
    loading || privateBlocked
      ? []
      : sides
          .filter((side) => side === 'public' || selPrivate)
          .map((side) => {
            const all = sideHoldings(side);
            return { side, rows: all.slice(0, SIDE_ROWS), count: all.length };
          })
          // Private keeps its place beside the public tokens and says why it is empty.
          .filter(
            (g) => g.rows.length > 0 || (g.side === 'private' && scope === 'all' && listsPrivate),
          );

  const tokenLines = groups.reduce((n, g) => n + Math.max(g.rows.length, 1) + 1, 0);
  const recent = flows.slice(0, Math.min(RECENT_MAX, Math.max(RECENT_MIN, tokenLines)));
  // Entries can arrive before the balances do; only an empty list still being read waits on a skeleton.
  const actPending = (loading || activityComing) && flows.length === 0;
  // Rows keep counting across the groups, so the second group's rows follow the first's.
  const firstRow = groups.map((_, gi) =>
    groups.slice(0, gi).reduce((n, g) => n + g.rows.length, 0),
  );
  const tokenGroups = loading ? (
    <tbody>{skeletonRows(5)}</tbody>
  ) : (
    groups.map(({ side, rows, count }, gi) => (
      <tbody key={side} aria-label={`${SIDE_NAME[side]} tokens`}>
        <tr className="pfd__group">
          <th scope="rowgroup" colSpan={5}>
            <span className="pfd__group-in">
              <span className={`pfd__key pfd__key--${side}`} aria-hidden="true" />
              {SIDE_NAME[side]}
              {rows.length > 0 && (
                <small>
                  {count > rows.length
                    ? `Top ${rows.length} of ${count}`
                    : `${count} ${count === 1 ? 'token' : 'tokens'}`}
                </small>
              )}
            </span>
          </th>
        </tr>
        {rows.length === 0 &&
          (privState === 'loading' ? (
            skeletonRows(5, 1)
          ) : (
            <tr className="pfd__group-none">
              <td colSpan={5}>
                {privState === 'locked'
                  ? 'Only your signature opens it'
                  : (unsettled ?? 'Nothing private yet')}
                {!unsettled && (
                  <button
                    type="button"
                    className="pfd__link"
                    onClick={privState === 'locked' ? onOpenPrivate : () => onTab('deposit')}
                  >
                    {privState === 'locked' ? 'Sign to see' : 'Deposit'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        {rows.map((h, i) => (
          <tr key={h.t.symbol} className="pfd__row" style={rowIndex(firstRow[gi]! + i)}>
            <td>
              <TokenName t={h.t} chains={h.chains} />
            </td>
            <td>
              <RollMoney text={usdText(h.price)} />
            </td>
            <td>
              {mask(heldAmount(h.amt))} <small>{h.t.symbol}</small>
            </td>
            <td>{hidden ? mask('') : <RollMoney text={usdText(h.v)} />}</td>
            <td>
              {/* The networks this token sits on, gathered as on the networks button. */}
              <span
                className="pfd__chainsq"
                role="img"
                aria-label={h.chains.map((c) => chainOf(c).name).join(', ')}
              >
                <NetworksMark chains={h.chains} cell={12} />
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    ))
  );

  const overview = (
    <div className="pfd__over" ref={overRef}>
      <div className="pfd__hero pfd__sec" style={secIndex(0)}>
        <div className="pfd__top">
          {showFigures && total !== null ? (
            <Figure
              pick={pick}
              series={series}
              total={total}
              change={change}
              inflow={inflow}
              paidIn={paidIn}
              rangeText={RANGE_TEXT[range]}
              unsettled={word}
              hidden={hidden}
              mask={mask}
            />
          ) : (
            <div className="pfd__figure pfd__figure--still">
              <p className="pfd__total">{headline}</p>
              {word && !loading ? (
                <p className="pfd__pnl" role="status">
                  {word}
                </p>
              ) : (
                headlineWaits && (
                  <p className="pfd__pnl" aria-hidden="true">
                    <span className="skel pfd__skel-name" />
                  </p>
                )
              )}
            </div>
          )}
          <ScopeSwitch value={scope} onChange={setScope} group={`${uid}-scope`} />
        </div>
        <PickedChart
          pick={pick}
          toneAt={(at) => gainTone(shareOf(series[at]!.v - series[0]!.v, series[0]!.v))}
          className="pfd__chart"
          points={showFigures ? series : []}
          tone={
            showFigures && change ? gainTone(shareOf(change.change, series[0]?.v ?? 0)) : 'flat'
          }
          label={`${scopeName} value over ${RANGE_NAME[range]}`}
          format={(v) => mask(usd(v))}
          showValues={!hidden}
          valueAxis
        />
        <div
          className="pfd__ranges"
          role="radiogroup"
          aria-label="Time range"
          onKeyDown={(e) => {
            const next = nextIndex(e.key, RANGES.indexOf(range), RANGES.length);
            if (next === null) return;
            e.preventDefault();
            setRange(RANGES[next]!);
            rangeRefs.current[next]?.focus();
          }}
        >
          {RANGES.map((r, i) => (
            <button
              key={r}
              ref={(el) => {
                rangeRefs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={r === range}
              tabIndex={r === range ? 0 : -1}
              className="pfd__range"
              onClick={() => setRange(r)}
            >
              {r === range && <SlideThumb group={`${uid}-range`} className="pfd__range-pill" />}
              {r}
            </button>
          ))}
        </div>
      </div>

      <nav className="pfd__actions pfd__sec" style={secIndex(1)} aria-label="Actions">
        {actions.map(([name, Glyph, run]) => (
          <button
            key={name}
            type="button"
            className="pfd__action"
            data-act={name.toLowerCase()}
            onClick={run}
          >
            <span className="pfd__action-disc" aria-hidden="true">
              <Glyph size={20} className="pfd__action-glyph" />
            </span>
            <span className="pfd__action-name">{name}</span>
          </button>
        ))}
      </nav>

      <div className="pfd__pair">
        <BalanceCards
          id={`${uid}-split`}
          priv={unlocked && !hasNone ? privTotal : null}
          pub={pubTotal}
          privState={privState}
          unsettled={unsettled}
          isSaid={!!word}
          loading={loading}
          hidden={hidden}
          mask={mask}
          onOpenPrivate={onOpenPrivate}
          onDeposit={demo ? onConnect : () => onTab('deposit')}
          uncounted={uncounted}
          parts={splitParts}
        />
        <section
          className="pfd__card pfd__perf pfd__sec"
          style={secIndex(3)}
          aria-labelledby={`${uid}-perf`}
        >
          <header className="pfd__card-head">
            <h2 id={`${uid}-perf`}>
              <SecMark />
              Performance
            </h2>
            <InfoTip label="How are returns counted?">
              A token costs what it was worth when you deposited, received or swapped into it, at
              the price this browser recorded then. Unrealized is what you hold now over that cost;
              realized is what swaps got over the cost of what they sold. A dash means a cost is not
              known yet.
            </InfoTip>
            {scope !== 'all' && <small className="pfd__perf-scope">{scopeName}</small>}
          </header>
          <dl className="pfd__rows">
            {(
              [
                ['Unrealized return', returns?.unrealized],
                ['Realized return', returns?.realized],
                ['Total return', returns?.total],
              ] as const
            ).map(([name, r]) => (
              <PerfRow
                key={name}
                name={name}
                r={r ?? null}
                loading={loading || activityComing}
                hidden={hidden}
                mask={mask}
              />
            ))}
          </dl>
        </section>
      </div>

      <div className="pfd__pair">
        <section
          className="pfd__card pfd__recent pfd__sec"
          style={secIndex(4)}
          aria-labelledby={`${uid}-recent`}
        >
          <header className="pfd__card-head">
            <h2 id={`${uid}-recent`}>
              <SecMark />
              Recent activity
            </h2>
            {!activityAsks && (
              <p>
                {actPending ? (
                  <span className="skel pfd__skel-note" role="img" aria-label="Loading" />
                ) : flows.length > recent.length ? (
                  `Latest ${recent.length} of ${flows.length}`
                ) : (
                  `${flows.length} ${flows.length === 1 ? 'transaction' : 'transactions'}`
                )}
              </p>
            )}
          </header>
          {activityAsks ? (
            <SignToRead onSign={onOpenPrivate} />
          ) : actPending ? (
            <ActivityWaiting />
          ) : recent.length === 0 ? (
            <div className="pfd__noact">
              <p>
                <span className="pfd__empty-icon" aria-hidden="true">
                  <HistoryBold size={16} />
                </span>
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
            <ol className="pfd__tl">
              {recent.map((a, i) => {
                const at = atOf(a);
                return (
                  <li
                    key={entryKey(a)}
                    className="pfd__tl-item pfd__row"
                    data-side={a.scope === 'private' ? 'private' : 'public'}
                    style={rowIndex(i)}
                  >
                    <span className="pfd__tl-icon">
                      <EntryIcon a={a} />
                    </span>
                    <span className="pfd__tl-main">
                      <small>
                        {doneWord(a)}
                        {a.chain !== 'local' && ` · ${chainOf(a.chain).name}`}
                      </small>
                      <b data-sign={signOf(a.amount)}>{mask(listAmount(a.amount))}</b>
                    </span>
                    {at && (
                      <time
                        className="pfd__tl-when"
                        dateTime={at.toISOString()}
                        title={utcClock(at)}
                      >
                        {utcStamp(at)}
                      </time>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {flows.length > 0 && (
            <ViewAll onClick={() => openView('activity')}>View all activity</ViewAll>
          )}
        </section>

        <section
          ref={tokensRef}
          className="pfd__card pfd__tokens pfd__sec"
          style={secIndex(5)}
          aria-labelledby={`${uid}-tokens`}
        >
          <header className="pfd__card-head">
            <h2 id={`${uid}-tokens`}>
              <SecMark />
              <span>
                Tokens
                {showFigures && !hidden && (
                  <>
                    {' · '}
                    <TweenNumber value={listed} format={usdFast} />
                  </>
                )}
              </span>
            </h2>
            <p>
              {loading || totalWaits ? (
                <span className="skel pfd__skel-count" role="img" aria-label="Loading" />
              ) : (
                <>
                  {held.length} {held.length === 1 ? 'token' : 'tokens'}
                </>
              )}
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
                  <th scope="col">Chain</th>
                </tr>
              </thead>
              {tokenGroups}
            </table>
            {!loading && (privateBlocked || (held.length === 0 && !listsPrivate)) && tokensEmpty}
          </div>
          <ViewAll onClick={() => openView('tokens')}>View all tokens</ViewAll>
        </section>
      </div>
    </div>
  );

  const q = query.trim().toLowerCase();
  const found = held
    .filter((h) => !q || h.t.name.toLowerCase().includes(q) || h.t.symbol.toLowerCase().includes(q))
    .sort((a, b) => (sort === 'desc' ? 1 : -1) * ((b.v ?? 0) - (a.v ?? 0)));
  const tokenKey = `${net}|${scope}|${sort}|${q}`;
  const tokenPage = pageOf(found, TOKEN_PAGE, tokenAt, tokenKey);
  const dayTone = (d: number | null) => toneOf(d);
  const toListTop = () =>
    listTop.current?.scrollIntoView({
      block: 'start',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });

  const tokensView = (
    <div className="pfd__tview" ref={listTop}>
      <header className="pfd__thead">
        <div>
          <p className="pfd__total">{headline}</p>
          {(showFigures || (word && !loading)) && (
            <p className="pfd__pnl">
              {word ? (
                <span role="status">{word}</span>
              ) : (
                <>
                  <Delta tone={tone} />
                  <span className="pfd__move" data-tone={tone}>
                    {mask(moveText(change))}
                  </span>
                </>
              )}
              {showFigures && (
                <span>
                  · {held.length} {held.length === 1 ? 'token' : 'tokens'}
                </span>
              )}
            </p>
          )}
        </div>
        <div className="pfd__thead-tools">
          <ScopeSwitch value={scope} onChange={setScope} group={`${uid}-scope`} />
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
        </div>
      </header>
      <div className="pfd__card pfd__card--table">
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
                    {/* One arrow that turns over, so flipping the order reads as the same control changing. */}
                    <span className="pfd__sort-arrow" data-dir={sort} aria-hidden="true">
                      <ArrowDownLinear size={16} />
                    </span>
                    Value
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
                  tokenPage.rows.map((h, i) => {
                    const share = listed && h.v !== null ? Math.min(1, h.v / listed) : 0;
                    const dt = dayTone(h.day);
                    const own = returns?.each.get(h.t.symbol);
                    return (
                      <tr key={h.t.symbol} className="pfd__row" style={rowIndex(i)}>
                        <td>
                          <TokenName t={h.t} chains={h.chains} />
                        </td>
                        <td>
                          <RollMoney text={usdText(h.price)} />
                        </td>
                        <td>{own ? usdText(own.cost) : <span className="pfd__soft">—</span>}</td>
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
                          {mask(heldAmount(h.amt))} <small>{h.t.symbol}</small>
                        </td>
                        <td>{hidden ? mask('') : <RollMoney text={usdText(h.v)} />}</td>
                        <td>
                          {own ? (
                            <span className="pfd__chg">
                              <Delta tone={toneOf(own.earned.usd)} />
                              {mask(signedUsd(own.earned.usd))}
                            </span>
                          ) : (
                            <span className="pfd__soft">—</span>
                          )}
                        </td>
                        <td>
                          <span className="pfd__alloc">
                            {h.v === null ? (
                              '—'
                            ) : (
                              <RollingNumber value={`${Math.round(share * 1000) / 10}%`} />
                            )}
                            <span className="pfd__bar" aria-hidden="true">
                              <span
                                className="pfd__fill"
                                style={{ transform: `scaleX(${share})` }}
                              />
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          {!loading && (privateBlocked || held.length === 0) && tokensEmpty}
          {!loading && !privateBlocked && held.length > 0 && found.length === 0 && (
            <p className="pfd__nodata">No token matches this search.</p>
          )}
        </div>
      </div>
      {!loading && !privateBlocked && found.length > 0 && (
        <Pager
          page={tokenPage.page}
          pages={tokenPage.pages}
          label="Token pages"
          note={tokenPage.note}
          onPage={(page) => {
            setTokenAt({ key: tokenKey, page });
            toListTop();
          }}
        />
      )}
    </div>
  );

  const aq = actQuery.trim().toLowerCase();
  const spanMs = ACT_SPANS.find((s) => s.id === actSpan)?.ms ?? Infinity;
  const actRows = flows.filter((a) => {
    if (actKind !== 'all' && a.kind !== actKind) return false;
    const at = atOf(a);
    if (spanMs !== Infinity && (!at || now - at.getTime() > spanMs)) return false;
    return !aq || `${titleOf(a)} ${a.amount} ${chainOf(a.chain).name}`.toLowerCase().includes(aq);
  });

  const actKey = `${net}|${actKind}|${actSpan}|${aq}`;
  const actPage = pageOf(actRows, ACT_PAGE, actAt, actKey);

  const activityView = (
    <div className="pfd__aview" ref={listTop}>
      <div className="pfd__atools">
        <label className="pfd__filter">
          <span className="sr-only">Type</span>
          <select value={actKind} onChange={(e) => setActKind(e.target.value as ActKind)}>
            {ACT_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          <AltArrowDownLinear size={20} aria-hidden="true" />
        </label>
        <label className="pfd__filter">
          <span className="sr-only">Time</span>
          <select value={actSpan} onChange={(e) => setActSpan(e.target.value as ActSpan)}>
            {ACT_SPANS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <AltArrowDownLinear size={20} aria-hidden="true" />
        </label>
        <label className="pfd__search">
          <MagnifierLinear size={20} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search activity"
            aria-label="Search activity"
            value={actQuery}
            onChange={(e) => setActQuery(e.target.value)}
          />
        </label>
      </div>
      {activityAsks ? (
        <SignToRead onSign={onOpenPrivate} />
      ) : actPending ? (
        <ActivityWaiting />
      ) : actRows.length === 0 ? (
        <p className="pfd__nodata">
          <span className="pfd__empty-icon" aria-hidden="true">
            <HistoryBold size={16} />
          </span>
          {flows.length === 0 ? 'Nothing here yet.' : 'No activity matches these filters.'}
        </p>
      ) : (
        <div className="pfd__card pfd__card--table pfd__scroll">
          <table className="pfd__table pfd__table--acts">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Type</th>
                <th scope="col">Amount</th>
                <th scope="col">Network</th>
              </tr>
            </thead>
            <tbody>
              {actPage.rows.map((a, i) => {
                const at = atOf(a);
                const Glyph = KIND_GLYPH[a.kind].icon;
                return (
                  <tr key={entryKey(a)} className="pfd__row" style={rowIndex(i)}>
                    <td className="pfd__soft" title={at ? utcClock(at) : undefined}>
                      {at ? utcStamp(at) : (a.when ?? '')}
                    </td>
                    <td>
                      <span className="pfd__kind">
                        <Glyph size={16} aria-hidden="true" />
                        {doneWord(a)}
                        {a.status !== 'Completed' && (
                          <span className={`status status--${a.status.toLowerCase()}`}>
                            {a.status}
                          </span>
                        )}
                      </span>
                    </td>
                    <td>
                      <span className="pfd__amt">
                        <EntryIcon a={a} />
                        <Amounts a={a} mask={mask} />
                      </span>
                    </td>
                    <td>
                      <span className="pfd__net">
                        <small>{a.scope === 'private' ? 'Private' : 'Public'}</small>
                        {chainOf(a.chain).name}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!activityLocked && actRows.length > 0 && (
        <Pager
          page={actPage.page}
          pages={actPage.pages}
          label="Activity pages"
          note={actPage.note}
          onPage={(page) => {
            setActAt({ key: actKey, page });
            toListTop();
          }}
        />
      )}
    </div>
  );

  const panels: Record<View, ReactNode> = {
    overview,
    tokens: tokensView,
    activity: activityView,
  };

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
      <div ref={bar} className="pfd__head">
        <header className="pfd__profile">
          {demo ? (
            <span className="pfd__avatar pfd__avatar--demo" aria-hidden="true">
              <WalletBold size={28} />
            </span>
          ) : (
            <span
              className={returning ? 'pfd__avatar skel' : 'pfd__avatar'}
              style={returning ? undefined : avatarStyle(walletAddress)}
              aria-hidden="true"
            />
          )}
          {demo ? (
            <span className="pfd__who">
              <span className="pfd__addr">{DEMO_NAME}</span>
            </span>
          ) : (
            <span className="pfd__who">
              {mine.state === 'named' && <b className="pfd__username">@{mine.name}</b>}
              {naming && (
                <span className="pfd__username">
                  <span className="skel pfd__skel-name" role="img" aria-label="Loading" />
                </span>
              )}
              {canName && !naming && (
                <button type="button" className="pfd__add-name" onClick={onUsername}>
                  <AddLinear size={12} aria-hidden="true" />
                  {/* While the private balance is locked the app cannot tell whether this wallet has a name. */}
                  {mine.state === 'none' ? 'Add username' : 'Add or show username'}
                </button>
              )}
              {/* One Moor wallet can have several public ones, so none of those stands for it here. Short, it cannot be
                  paid; whole, it waits until the wallet is known to rebuild its keys. */}
              {wallet ? (
                <span
                  className="pfd__addr"
                  title={
                    wallet.keysChecked()
                      ? `Moor address on ${chainOf(wallet.chain).name}: ${wallet.mainAddress}`
                      : `Moor address on ${chainOf(wallet.chain).name}`
                  }
                >
                  {shortMoor(wallet.mainAddress)}
                </span>
              ) : returning || session.reopening ? (
                <span className="pfd__addr">
                  <span className="skel pfd__skel-name" />
                </span>
              ) : (
                <button type="button" className="pfd__addr pfd__show" onClick={onOpenPrivate}>
                  Sign to open
                </button>
              )}
            </span>
          )}
          <div className="pfd__tools">
            <NetworkFilter value={net} chains={chains.map((c) => c.id)} onChange={setNet} />
          </div>
        </header>

        <div
          className="pfd__tabs"
          role="tablist"
          aria-label="Portfolio views"
          onKeyDown={(e) => {
            const at = VIEWS.findIndex((v) => v.id === view);
            const next = nextIndex(e.key, at, VIEWS.length, false);
            if (next === null) return;
            e.preventDefault();
            setView(VIEWS[next]!.id);
            tabRefs.current[next]?.focus();
          }}
        >
          {VIEWS.map((v, i) => (
            <button
              key={v.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${v.id}`}
              aria-selected={view === v.id}
              tabIndex={view === v.id ? 0 : -1}
              aria-controls={`${uid}-panel`}
              className="pfd__tab"
              onClick={() => setView(v.id)}
            >
              {v.label}
              {view === v.id && <SlideThumb group={`${uid}-tab`} className="pfd__tab-mark" />}
            </button>
          ))}
        </div>
      </div>

      <Reveal show={silent.length > 0}>
        <p className="pfd__silent" role="status">
          {silentText(silent)}
        </p>
      </Reveal>

      <m.div
        key={view}
        role="tabpanel"
        id={`${uid}-panel`}
        aria-labelledby={`${uid}-tab-${view}`}
        initial={switched ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ default: SPRING.gentle, opacity: tween(0.24) }}
      >
        {panels[view]}
      </m.div>

      {demo && <div ref={veil} className="pfd__veil" aria-hidden="true" />}
      {demo && (
        <div
          ref={dock}
          className="pfd__dock"
          data-shown={(lower && view === 'overview') || undefined}
          inert={!(lower && view === 'overview')}
        >
          <span className="pfd__dock-text">Track your portfolio</span>
          <button type="button" className="pfd__sign" onClick={onConnect}>
            Connect wallet
          </button>
        </div>
      )}
    </section>
  );
}
