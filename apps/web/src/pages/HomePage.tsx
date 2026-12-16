import '../home/home.css';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';

import {
  ArrowRight,
  ArrowSquareOut,
  ArrowDown,
  ArrowLineDown,
  ArrowsLeftRight,
  ArrowUp,
  ArrowUpRight,
  Bank,
  BookOpenText,
  Broadcast,
  CaretDown,
  ChartLineUp,
  CheckCircle,
  Code,
  Coins,
  Cpu,
  DeviceMobile,
  Eye,
  EyeSlash,
  GasPump,
  HandCoins,
  HardDrives,
  Info,
  Lightning,
  LinkSimple,
  LockSimple,
  PaperPlaneTilt,
  Path,
  PlusSquare,
  Receipt,
  Repeat,
  Scales,
  ShareNetwork,
  ShieldCheck,
  Target,
  TrendDown,
  Wallet,
  type Icon,
} from '@phosphor-icons/react';
import { AutoHeight } from '../components/AutoHeight';
import { Link } from '../components/Link';
import { Socials } from '../components/Socials';
import { APP_PATH } from '../content/pages';
import { FloatingCoins } from '../home/FloatingCoins';
import { Well } from '../components/Well';
import { decimalsOf, fmt, toInput, usdOf, type Symbol } from '../lib/market';
import { prefersReducedMotion } from '../lib/motion';
import { FlipButton } from '../swap/parts';

function ChevronDown() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3 5l4 4 4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Long copy on wide screens, a shorter line on phones. */
function Copy({ long, short }: { long: string; short?: string | undefined }) {
  if (!short) return long;
  return (
    <>
      <span className="c-long">{long}</span>
      <span className="c-short">{short}</span>
    </>
  );
}

/**
 * The app's own swap box, built from the same parts (wells, token picker, flip), so the home page and the app look
 * and behave alike. The Buy side quotes from the live price feed; with no price yet it says so rather than guess.
 * It holds no session: the action opens the app.
 */
function SwapCard() {
  const [from, setFrom] = useState<Symbol>('ETH');
  const [to, setTo] = useState<Symbol>('USDG');
  const [amount, setAmount] = useState('');
  const [flipped, setFlipped] = useState(false);
  const value = Number(amount) || 0;
  const paid = usdOf(value, from);
  const unit = usdOf(1, to);
  const out = value && paid !== null && unit ? paid / unit : 0;
  return (
    <div className="hx-card" data-empty={!out || undefined} data-flipped={flipped || undefined}>
      <section className="box" aria-label="Swap">
        <AutoHeight>
          <div className="box__panel">
            <Well
              label="Sell"
              token={from}
              onToken={(s) => {
                if (s === to) setTo(from);
                setFrom(s);
              }}
              amount={amount}
              onAmount={setAmount}
              usdValue={paid}
            />
            <FlipButton
              onClick={() => {
                setFrom(to);
                setTo(from);
                if (out) setAmount(toInput(out, decimalsOf(to)));
                setFlipped((f) => !f);
              }}
            />
            <Well
              label="Buy"
              token={to}
              onToken={(s) => {
                if (s === from) setFrom(to);
                setTo(s);
              }}
              amount={out ? fmt(out, decimalsOf(to)) : ''}
              usdValue={out ? usdOf(out, to) : value ? null : 0}
            />
            <Link className="act act--accent hx-go" href={APP_PATH}>
              Get started
            </Link>
          </div>
        </AutoHeight>
      </section>
    </div>
  );
}

/**
 * Only the coin field moves with the scroll, faster than the page and fading as it goes, so the coins read as a
 * layer in front of the content. The headline and card stay put and fully opaque. The cue goes once you scroll.
 */
function useHeroParallax() {
  const field = useRef<HTMLDivElement>(null);
  const cue = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    let raf = 0;
    const still = prefersReducedMotion();
    const apply = () => {
      raf = 0;
      const y = window.scrollY;
      cue.current?.toggleAttribute('data-gone', y > 80);
      const el = field.current;
      if (!el || still || y > window.innerHeight * 1.5) return;
      el.style.transform = `translate3d(0, ${(-y / 4).toFixed(1)}px, 0)`;
      el.style.opacity = String(Math.max(0, 1 - y / 700));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    apply();
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return { field, cue };
}

function Hero() {
  const content = useRef<HTMLDivElement>(null);
  const { field, cue } = useHeroParallax();
  return (
    <section className="home-hero">
      <div className="fc-wrap" ref={field}>
        <FloatingCoins content={content} />
      </div>
      <div className="home-hero__inner" ref={content}>
        <h1>Swap anything, privately.</h1>
        <div className="hx-lift">
          <SwapCard />
        </div>
        <p className="home-hero__sub">
          <Copy
            long="Buy and sell any token on Robinhood Chain, Ethereum, Base, Arbitrum, Optimism and BNB Chain without showing your wallet."
            short="Buy and sell any token on 6 chains without showing your wallet."
          />
        </p>
      </div>
      <a
        className="home-scroll"
        href="#products"
        ref={cue}
        onClick={(e) => {
          const target = document.getElementById('products');
          if (!target) return;
          e.preventDefault();
          window.scrollTo({
            top: target.getBoundingClientRect().top + window.scrollY - 24,
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          });
        }}
      >
        See what it does
        <ChevronDown />
      </a>
    </section>
  );
}

type Hue =
  'sky' | 'violet' | 'teal' | 'orange' | 'pink' | 'indigo' | 'green' | 'blue' | 'amber' | 'rose';

type Product = {
  hue: Hue;
  icon: Icon;
  name: string;
  title: string;
  titleShort?: string;
  body: string;
  bodyShort?: string;
};

type LiveKind = 'trade' | 'portfolio' | 'relayers' | 'governance';

type LiveProduct = Product & {
  kind: LiveKind;
  cta: string;
  href: string;
  Visual: (props: { live: boolean }) => ReactNode;
};

/** True while the element is on screen, the tab is visible and the reader allows motion. */
function useLive(ref: RefObject<Element | null>) {
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;
    let onScreen = false;
    const update = () => setLive(onScreen && document.visibilityState === 'visible');
    const io = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry?.isIntersecting ?? false;
        update();
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [ref]);
  return live;
}

/** Counts through `count` steps while live, starting on `rest` so a still frame tells the story. */
function useStep(live: boolean, count: number, ms: number, rest = 0) {
  const [step, setStep] = useState(rest);
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setStep((s) => (s + 1) % count), ms);
    return () => window.clearInterval(id);
  }, [live, count, ms]);
  return step;
}

/** Walks through every step once and comes back to the first, then holds: text never keeps changing on a timer. */
function useOneCycle(live: boolean, count: number, ms: number) {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!live || done) return;
    const id = window.setTimeout(() => {
      const next = (step + 1) % count;
      setStep(next);
      if (next === 0) setDone(true);
    }, ms);
    return () => window.clearTimeout(id);
  }, [live, done, step, count, ms]);
  return step;
}

/** Steps 0..count-1 once, the first time it goes live, then holds at the last step: no loop, no reset. */
function useFillOnce(live: boolean, count: number, ms: number) {
  const [step, setStep] = useState(() => (prefersReducedMotion() ? count - 1 : 0));
  useEffect(() => {
    if (!live || step >= count - 1) return;
    const id = window.setTimeout(() => setStep((s) => Math.min(s + 1, count - 1)), ms);
    return () => window.clearTimeout(id);
  }, [live, step, count, ms]);
  return step;
}

/** Hovering or focusing a card holds its picture still, so the reader is never chasing it. */
function useHold() {
  const [held, setHeld] = useState(false);
  return {
    held,
    handlers: {
      onPointerEnter: () => setHeld(true),
      onPointerLeave: () => setHeld(false),
      onFocus: () => setHeld(true),
      onBlur: () => setHeld(false),
    },
  };
}

const TRADE_TABS = ['Swap', 'Send', 'Withdraw'] as const;
const TRADE_MS = 2600;

function TokenPill({ sym }: { sym: string }) {
  return (
    <span className="tm__token">
      <img
        loading="lazy"
        decoding="async"
        src={`/logos/${sym.toLowerCase()}.webp`}
        alt=""
        width={28}
        height={28}
      />
      {sym}
      <CaretDown size={14} weight="bold" />
    </span>
  );
}

function TradeRow({ label, sym }: { label: string; sym: string }) {
  return (
    <div className="tm__row">
      <span className="tm__label">{label}</span>
      <span className="tm__amount">0</span>
      <TokenPill sym={sym} />
    </div>
  );
}

/** The app's own trade card. It shows each tab's panel once, then rests on Swap. */
function TradeMock({ live }: { live: boolean }) {
  const tab = useOneCycle(live, TRADE_TABS.length, TRADE_MS);
  return (
    <div className="tm" style={{ '--at': tab } as CSSProperties}>
      <p className="tm__tabs">
        {TRADE_TABS.map((t, i) => (
          <span key={t} data-on={i === tab}>
            {t}
          </span>
        ))}
      </p>
      <div className="tm__panels">
        <div className="tm__panel" data-on={tab === 0}>
          <TradeRow label="Sell" sym="ETH" />
          <span className="tm__flip">
            <ArrowDown size={18} weight="bold" />
          </span>
          <TradeRow label="Buy" sym="AAPL" />
          <p className="tm__route">
            <Path size={18} weight="duotone" />
            <span>
              Best route
              <span className="tm__route-more"> across Uniswap v2, v3, v4 and launchpads</span>
            </span>
            <b>0.20%</b>
          </p>
        </div>
        <div className="tm__panel" data-on={tab === 1}>
          <TradeRow label="Send" sym="USDC" />
          <div className="tm__row tm__row--to">
            <span className="tm__label">To a Moor address</span>
            <code>moor1q8v…x4fd</code>
          </div>
          <p className="tm__chip">
            <CheckCircle size={18} weight="fill" className="ic--ok" />
            No Moor fee
          </p>
        </div>
        <div className="tm__panel" data-on={tab === 2}>
          <TradeRow label="Withdraw" sym="USDG" />
          <dl className="tm__lines">
            <div>
              <dt>To</dt>
              <dd>Any wallet you pick</dd>
            </div>
            <div>
              <dt>Fee</dt>
              <dd>0.10%</dd>
            </div>
            <div>
              <dt>Arrives</dt>
              <dd>Amount less 0.10%</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}

/*
 * Pictures are drawn on a 300×460 stage. Every layer carries a depth (--d) so it drifts a little on hover; a layer
 * marked `mc-bob` also floats gently while its card is on screen.
 */
const layer = (d: number, style: CSSProperties): CSSProperties =>
  ({ ...style, '--d': d }) as CSSProperties;

const WALLET_ACTIONS: [Icon, string][] = [
  [ArrowsLeftRight, 'Swap'],
  [PaperPlaneTilt, 'Send'],
  [ArrowLineDown, 'Receive'],
  [ArrowSquareOut, 'Withdraw'],
];
const WALLET_TOKENS: { sym: string; w: number }[] = [
  { sym: 'ETH', w: 58 },
  { sym: 'USDG', w: 72 },
  { sym: 'AAPL', w: 46 },
  { sym: 'NVDA', w: 64 },
  { sym: 'PEPE', w: 52 },
];

/** A wallet home screen where every figure stays hidden: the balance, and each token's amount. */
function WalletPhone() {
  return (
    <>
      <div className="pw mc__l" style={layer(0.8, {})}>
        <span className="pw__island" />
        <p className="pw__head">
          Private balance
          <EyeSlash size={20} weight="duotone" />
        </p>
        <p className="pw__dots">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} />
          ))}
        </p>
        <ul className="pw__actions">
          {WALLET_ACTIONS.map(([Glyph, name]) => (
            <li key={name}>
              <i>
                <Glyph size={22} weight="bold" />
              </i>
              {name}
            </li>
          ))}
        </ul>
        <ul className="pw__list">
          {WALLET_TOKENS.map((t) => (
            <li key={t.sym}>
              <img
                loading="lazy"
                decoding="async"
                src={`/logos/${t.sym.toLowerCase()}.webp`}
                alt=""
                width={36}
                height={36}
              />
              <b>{t.sym}</b>
              <span style={{ width: `${t.w}px` }} />
            </li>
          ))}
        </ul>
      </div>
      <span className="mc-pill pw__hint mc__l mc-bob" style={layer(2.2, {})}>
        <EyeSlash size={20} weight="duotone" />
        Only you can read it
      </span>
    </>
  );
}

const RELAYERS: Icon[] = [HardDrives, Cpu, Broadcast];

/** A pump with no wallet behind it: an independent relayer is picked and pays the gas. */
function RelayerArt({ live }: { live: boolean }) {
  const picked = useStep(live, RELAYERS.length, 2400, 1);
  return (
    <>
      <span className="ry__pump mc__l" style={layer(0.8, { left: 64, top: 36 })}>
        <GasPump size={112} weight="duotone" />
      </span>
      <span className="ry__bolt mc__l mc-bob" style={layer(1.8, { left: 206, top: 30 })}>
        <Lightning size={34} weight="fill" />
      </span>
      <span className="mc-pill mc__l" style={layer(2.4, { left: 18, top: 226 })}>
        <Receipt size={22} weight="duotone" />
        Gas paid by relayer
      </span>
      <ul className="ry__list mc__l" style={layer(1.4, { left: 36, top: 318 })}>
        {RELAYERS.map((Glyph, i) => (
          <li key={i} data-picked={i === picked}>
            <Glyph size={28} weight="duotone" />
            <em>Picked</em>
          </li>
        ))}
      </ul>
    </>
  );
}

const STAGES = [['Proposal'], ['7‑day', 'vote'], ['14‑day', 'wait'], ['Live']];

/** An upgrade proposal, its vote, and the path it must walk before it applies. */
function GovernanceArt({ live }: { live: boolean }) {
  const reached = useFillOnce(live, STAGES.length, 900);
  return (
    <>
      <span className="gv__back mc__l" style={layer(0.5, { left: 40, top: 70 })} />
      <div className="gv mc__l" style={layer(1.2, { left: 0, top: 104 })}>
        <p className="gv__head">
          <i>
            <LockSimple size={20} weight="duotone" />
          </i>
          <span>
            Upgrade proposal
            <small>Opened with 1% locked</small>
          </span>
        </p>
        <div className="gv__vote">
          <span className="gv__bar">
            <i />
          </span>
          <p>
            <span>For</span>
            <span>Against</span>
          </p>
        </div>
        <ol className="gv__path">
          {STAGES.map((lines, i) => (
            <li key={lines.join(' ')} data-reached={i <= reached} data-seg={i < reached}>
              <i />
              {lines.map((l) => (
                <span key={l}>{l}</span>
              ))}
            </li>
          ))}
        </ol>
      </div>
      <span className="mc-badge mc__l mc-bob" style={layer(2.4, { left: 136, top: 84 })}>
        <Scales size={18} weight="bold" />
        10% quorum
      </span>
    </>
  );
}

const LIVE: LiveProduct[] = [
  {
    kind: 'trade',
    Visual: TradeMock,
    hue: 'green',
    icon: ArrowsLeftRight,
    name: 'Trade',
    title: 'Trade from a balance no one can trace to you',
    titleShort: 'Swap, send and withdraw privately',
    body: 'Swap any token on the best route across Uniswap and launchpads. Send to a Moor address with no Moor fee, or withdraw to any wallet.',
    bodyShort: 'Any token, best route, 0.20%.',
    cta: 'Open the app',
    href: APP_PATH,
  },
  {
    kind: 'portfolio',
    Visual: WalletPhone,
    hue: 'blue',
    icon: Wallet,
    name: 'Portfolio',
    title: 'A balance only your key reads',
    body: 'Onchain, your tokens sit in the shared pool. Only your key can tell which ones are yours, and it never leaves your device.',
    bodyShort: 'Only your key can tell which tokens in the pool are yours.',
    cta: 'Open Portfolio',
    href: APP_PATH,
  },
  {
    kind: 'relayers',
    Visual: RelayerArt,
    hue: 'amber',
    icon: GasPump,
    name: 'Relayers',
    title: 'Your wallet never pays gas',
    body: 'Independent relayers submit your transaction. Moor runs none of them and takes no share.',
    bodyShort: 'Independent relayers send it. Moor takes no cut.',
    cta: 'How relayers work',
    href: '/docs/relayers',
  },
  {
    kind: 'governance',
    Visual: GovernanceArt,
    hue: 'rose',
    icon: Bank,
    name: 'Governance',
    title: 'No quiet changes',
    body: 'Upgrades need a token-lock vote, a 10% quorum and a 14‑day wait.',
    bodyShort: 'Upgrades need a vote and a 14‑day wait.',
    cta: 'Read security',
    href: '/docs/security',
  },
];

const HOME_TILES = [12, 22, 8, 0, 16, 26, 20, 10, 14, 24, 6, 18];
const MOOR_TILE = 4;

function PhoneArt() {
  return (
    <>
      <div className="mc-phone mc__l" style={layer(1, { left: 32, top: 40 })}>
        <span className="mc-phone__island" />
        <ul className="mc-phone__grid">
          {HOME_TILES.map((mix, i) =>
            i === MOOR_TILE ? (
              <li key={i} className="mc-phone__app mc-phone__app--moor">
                <i>
                  <img
                    loading="lazy"
                    decoding="async"
                    src="/brand/moor-ghost-96.webp"
                    alt=""
                    width={34}
                    height={34}
                  />
                </i>
                <span>Moor</span>
              </li>
            ) : (
              <li key={i} className="mc-phone__app">
                <i style={{ '--mix': `${mix}%` } as CSSProperties} />
                <b />
              </li>
            ),
          )}
        </ul>
      </div>
      <span className="mc-pill mc__l mc-bob" style={layer(2.4, { left: 20, top: 244 })}>
        <PlusSquare size={22} weight="duotone" />
        Add to Home Screen
      </span>
    </>
  );
}

function OrdersArt() {
  return (
    <>
      <svg
        className="mc-chart mc__l"
        style={layer(0.6, { left: -30, top: 110 })}
        viewBox="0 0 360 310"
      >
        <defs>
          <linearGradient id="mc-chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 96 C40 90 60 60 96 70 S150 150 184 196 S236 232 262 200 S318 96 360 70 V310 H0 Z"
          fill="url(#mc-chart-fill)"
        />
        <path
          d="M0 96 C40 90 60 60 96 70 S150 150 184 196 S236 232 262 200 S318 96 360 70"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <line
          x1="0"
          y1="214"
          x2="360"
          y2="214"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray="2 8"
          strokeLinecap="round"
        />
        <circle cx="228" cy="214" r="14" fill="currentColor" opacity="0.16" />
        <circle cx="228" cy="214" r="6.5" fill="currentColor" />
      </svg>
      <span className="mc-chip mc__l" style={layer(1.4, { left: 120, top: 24 })}>
        <Target size={22} weight="duotone" />
        Limit
      </span>
      <span className="mc-chip mc__l" style={layer(1.8, { left: 40, top: 96 })}>
        <Repeat size={22} weight="duotone" />
        Every week
      </span>
      <span className="mc-chip mc-chip--on mc__l mc-bob" style={layer(2.6, { left: 92, top: 172 })}>
        <TrendDown size={22} weight="bold" />
        Buy the dip
      </span>
    </>
  );
}

const STATEMENT_ROWS = [
  { logo: 'usdc', w: 62 },
  { logo: 'dai', w: 48 },
  null,
  { logo: 'wbtc', w: 70 },
  { logo: 'link', w: 54 },
  { logo: 'uni', w: 66 },
];

function ReceiptArt() {
  return (
    <>
      <div className="mc-sheet mc__l" style={layer(0.8, { left: 25, top: 30 })}>
        <p className="mc-sheet__head">
          <Receipt size={18} weight="duotone" />
          Statement
        </p>
        {STATEMENT_ROWS.map((row, i) =>
          row ? (
            <div key={i} className="mc-sheet__row">
              <img
                loading="lazy"
                decoding="async"
                src={`/logos/${row.logo}.webp`}
                alt=""
                width={28}
                height={28}
              />
              <span>
                <b style={{ width: `${row.w}%` }} />
                <b />
              </span>
              <b />
            </div>
          ) : (
            <div key={i} className="mc-sheet__gap" />
          ),
        )}
      </div>
      <div className="mc-shared mc__l mc-bob" style={layer(2.2, { left: 26, top: 178 })}>
        <span className="mc-shared__coins">
          <img
            loading="lazy"
            decoding="async"
            src="/logos/eth.webp"
            alt=""
            width={32}
            height={32}
          />
          <img
            loading="lazy"
            decoding="async"
            src="/logos/usdc.webp"
            alt=""
            width={32}
            height={32}
          />
        </span>
        <span className="mc-shared__text">
          <strong>Swap</strong>
          ETH to USDC
        </span>
      </div>
      <span className="mc-badge mc__l" style={layer(2.8, { left: 168, top: 140 })}>
        <LinkSimple size={18} weight="bold" />
        Shared
      </span>
    </>
  );
}

function DefiArt() {
  return (
    <>
      <span
        className="mc-coin mc__l"
        style={layer(1, { left: 70, top: 60, width: 160, height: 160 })}
      >
        <img
          loading="lazy"
          decoding="async"
          src="/logos/eth.webp"
          alt=""
          width={192}
          height={192}
        />
      </span>
      <span
        className="mc-coin mc__l mc-bob"
        style={layer(1.6, { left: 30, top: 206, width: 112, height: 112 })}
      >
        <img
          loading="lazy"
          decoding="async"
          src="/logos/usdc.webp"
          alt=""
          width={192}
          height={192}
        />
      </span>
      <span
        className="mc-coin mc__l mc-bob mc-bob--late"
        style={layer(1.3, { left: 166, top: 222, width: 104, height: 104 })}
      >
        <img
          loading="lazy"
          decoding="async"
          src="/logos/aave.webp"
          alt=""
          width={192}
          height={192}
        />
      </span>
      <span className="mc-up mc__l" style={layer(2, { left: 208, top: 40 })}>
        <ArrowUp size={30} weight="bold" />
      </span>
      <span className="mc-pill mc__l" style={layer(2.6, { left: 20, top: 26 })}>
        <HandCoins size={20} weight="duotone" />
        Lend
      </span>
      <span className="mc-pill mc__l" style={layer(2.4, { left: 150, top: 170 })}>
        <ArrowDown size={20} weight="bold" />
        Borrow
      </span>
    </>
  );
}

/** A short integration snippet and the check it comes back with. */
function SdkArt() {
  return (
    <>
      <div className="mc-code mc__l" style={layer(1.2, { left: 0, top: 40 })}>
        <p className="mc-code__bar">
          <i />
          <i />
          <i />
        </p>
        <code>
          <span>
            <em>await</em> moor.swap({'{'}
          </span>
          <span className="mc-code__in">from: &apos;ETH&apos;,</span>
          <span className="mc-code__in">to: &apos;USDC&apos;,</span>
          <span>{'})'}</span>
        </code>
      </div>
      <span className="mc-proof mc__l mc-bob" style={layer(2.6, { left: 70, top: 250 })}>
        <CheckCircle size={20} weight="fill" />
        Proof verified
      </span>
    </>
  );
}

function WalletArt() {
  return (
    <>
      <span className="mc-grid" />
      <span className="mc-ghost mc__l" style={layer(0.8, { left: 120, top: 18 })} />
      <span className="mc-icon mc__l mc-bob" style={layer(1.8, { left: 26, top: 90 })}>
        <img
          loading="lazy"
          decoding="async"
          src="/brand/moor-ghost.webp"
          alt=""
          width={156}
          height={156}
        />
      </span>
    </>
  );
}

type NextProduct = Product & { Art: () => ReactNode };

const NEXT: NextProduct[] = [
  {
    Art: PhoneArt,
    hue: 'sky',
    icon: DeviceMobile,
    name: 'Moor on your phone',
    title: 'An app on your home screen',
    body: 'You’ll be able to open Moor from your phone like any other app, with the same private balance.',
  },
  {
    Art: OrdersArt,
    hue: 'teal',
    icon: ChartLineUp,
    name: 'Limit orders and DCA',
    title: 'Buy at a price, or every week',
    body: 'Set a price or a schedule, and the trade will run from your private balance.',
  },
  {
    Art: ReceiptArt,
    hue: 'violet',
    icon: ShareNetwork,
    name: 'Shareable details',
    title: 'Show one trade and nothing else',
    body: 'You’ll be able to give an accountant one trade without opening the rest of your history.',
  },
  {
    Art: DefiArt,
    hue: 'orange',
    icon: Coins,
    name: 'Private DeFi',
    title: 'Lend, borrow and stake',
    body: 'Lend, borrow and stake straight from your private balance.',
  },
  {
    Art: SdkArt,
    hue: 'pink',
    icon: Code,
    name: 'SDK and clean-funds proofs',
    title: 'Other apps on the same pool',
    body: 'Other apps will be able to send their users’ trades through the Moor pool.',
  },
  {
    Art: WalletArt,
    hue: 'indigo',
    icon: ShieldCheck,
    name: 'Moor wallet',
    title: 'A Moor wallet',
    body: 'Every new address will start private, with no setup.',
  },
];

/** Label, title, body and, for live products, a link. */
function CardCopy({ p, cta }: { p: Product; cta?: { label: string; href: string } }) {
  const Glyph = p.icon;
  return (
    <div className="mcard__copy">
      <p className="mcard__name">
        <span className="mcard__mark">
          <Glyph size={16} weight="bold" aria-hidden="true" />
        </span>
        {p.name}
      </p>
      <h3>
        <Copy long={p.title} short={p.titleShort} />
      </h3>
      <p className="mcard__body">
        <Copy long={p.body} short={p.bodyShort} />
      </p>
      {cta && (
        <Link className="mcard__cta" href={cta.href}>
          {cta.label}
          <ArrowRight size={18} weight="bold" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

const TALL: ReadonlySet<LiveKind> = new Set(['trade', 'portfolio']);

function Tile({ p }: { p: LiveProduct }) {
  const ref = useRef<HTMLElement>(null);
  const live = useLive(ref);
  const { held, handlers } = useHold();
  const { Visual } = p;
  const tall = TALL.has(p.kind);
  return (
    <article
      ref={ref}
      className={`mcard lcard lcard--${p.kind}${tall ? ' lcard--tall' : ''} hue--${p.hue}`}
      data-play={live && !held ? 'on' : 'off'}
      {...handlers}
    >
      <CardCopy p={p} cta={{ label: p.cta, href: p.href }} />
      <div className={tall ? 'lcard__art' : 'mcard__art'} aria-hidden="true">
        <div className={tall ? 'lcard__scene' : 'mcard__stage'}>
          <Visual live={live && !held} />
        </div>
      </div>
    </article>
  );
}

function NextCard({ p }: { p: NextProduct }) {
  const ref = useRef<HTMLLIElement>(null);
  const live = useLive(ref);
  const { Art } = p;
  return (
    <li ref={ref} className={`mcard ncard hue--${p.hue}`} data-play={live ? 'on' : 'off'}>
      <CardCopy p={p} />
      <div className="ncard__art" aria-hidden="true">
        <div className="mcard__stage">
          <Art />
        </div>
      </div>
    </li>
  );
}

function Products() {
  return (
    <section className="home-section home-products" id="products" aria-labelledby="products-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="products-title">What you can do</h2>
          <p className="sec-lede">
            Trade, hold and get paid from a balance that isn’t tied to your wallet.
          </p>
        </header>
        <div className="live__grid">
          {LIVE.map((p) => (
            <Tile key={p.name} p={p} />
          ))}
        </div>
      </div>
    </section>
  );
}

function NextUp() {
  return (
    <section className="home-section home-next" aria-labelledby="more-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="more-title">Coming next</h2>
          <p className="sec-lede more__lede">
            All of these run on the same pool, so every new user adds to everyone’s privacy.
          </p>
        </header>
        <ul className="more__grid" aria-labelledby="more-title">
          {NEXT.map((p) => (
            <NextCard key={p.name} p={p} />
          ))}
        </ul>
      </div>
    </section>
  );
}

const HIDDEN = [
  'Which wallet owns a balance in the pool',
  'What you swapped, and when',
  'Who paid whom with Private Send',
];
const PUBLIC = [
  'Your deposit, from your address',
  'A withdrawal, to the address you pick',
  'That a Moor transaction happened',
];

function Privacy() {
  return (
    <section className="home-section home-privacy" id="privacy" aria-labelledby="privacy-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="privacy-title">What stays private, and what doesn’t</h2>
        </header>
        <div className="pv-card">
          <div className="pv pv--hidden">
            <h3>Hidden</h3>
            <ul>
              {HIDDEN.map((line) => (
                <li key={line}>
                  <EyeSlash size={18} weight="bold" className="ic--ok" aria-hidden="true" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <div className="pv">
            <h3>On the record</h3>
            <ul>
              {PUBLIC.map((line) => (
                <li key={line}>
                  <Eye size={18} weight="bold" className="ic--warn" aria-hidden="true" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <p className="pv-crowd">
            <Info size={20} weight="bold" className="ic--info" aria-hidden="true" />
            Privacy comes from the crowd. The app warns you when a token’s crowd is thin.
          </p>
        </div>
      </div>
    </section>
  );
}

const EXPLORE: { title: string; body: string; href: string; icon: Icon }[] = [
  {
    title: 'Docs',
    body: 'How Moor works, how to use it, and what it costs.',
    href: '/docs',
    icon: BookOpenText,
  },
  {
    title: 'Security',
    body: 'What the contracts can and cannot do, and who can change them.',
    href: '/docs/security',
    icon: ShieldCheck,
  },
  {
    title: 'Fees',
    body: 'Every fee, worked out on an example.',
    href: '/docs/fees',
    icon: Receipt,
  },
];

function Explore() {
  return (
    <section className="home-section home-explore" aria-labelledby="explore-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="explore-title">Read before you trust it</h2>
        </header>
        <ul>
          {EXPLORE.map((e) => (
            <li key={e.title}>
              <Link href={e.href}>
                <e.icon size={26} weight="duotone" aria-hidden="true" />
                <strong>{e.title}</strong>
                <span>{e.body}</span>
                <ArrowUpRight size={22} weight="bold" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const FOOTER: { title: string; links: [string, string][] }[] = [
  {
    title: 'App',
    links: [
      ['Swap', APP_PATH],
      ['Portfolio', APP_PATH],
      ['Send', APP_PATH],
      ['Withdraw', APP_PATH],
    ],
  },
  {
    title: 'Protocol',
    links: [
      ['Security', '/docs/security'],
      ['Relayers', '/docs/relayers'],
      ['Fees', '/docs/fees'],
      ['Ceremony', '/ceremony'],
    ],
  },
  {
    title: 'Learn',
    links: [
      ['What is Moor', '/docs/what-is-moor'],
      ['How privacy works', '/docs/how-privacy-works'],
      ['How to use Moor', '/docs/how-to-use-moor'],
      ['FAQ', '/docs/faq'],
    ],
  },
  {
    title: 'Legal',
    links: [
      ['Terms of Use', '/terms-of-use'],
      ['Privacy Policy', '/privacy-policy'],
    ],
  },
];

function HomeFooter() {
  return (
    <footer className="home-footer">
      <div className="home-wrap">
        <div className="home-footer__grid">
          <div className="home-footer__brand">
            <img
              loading="lazy"
              decoding="async"
              src="/brand/moor-ghost-96.webp"
              alt="Moor"
              width={40}
              height={40}
            />
            <p>Private swaps, sends and withdrawals from one shared pool.</p>
            <Socials size={22} className="socials socials--footer" />
          </div>
          <div className="home-footer__cols">
            {FOOTER.map((col) => (
              <nav key={col.title} aria-label={col.title}>
                <h2>{col.title}</h2>
                {col.links.map(([label, href]) => (
                  <Link key={label} href={href}>
                    {label}
                  </Link>
                ))}
              </nav>
            ))}
          </div>
        </div>
        <div className="home-footer__bar">
          <span>© 2026 Moor</span>
          <span>Non-custodial. Your keys stay on your device.</span>
        </div>
      </div>
    </footer>
  );
}

export default function HomePage() {
  return (
    <div className="home">
      <Hero />
      <Products />
      <NextUp />
      <Privacy />
      <Explore />
      <HomeFooter />
    </div>
  );
}
