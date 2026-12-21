import '@fontsource-variable/bricolage-grotesque';
import '../home/home.css';

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';

import {
  AltArrowDownLinear,
  ArrowRightLinear,
  ArrowRightUpBold,
  ArrowRightUpLinear,
  BankBold,
  BillListBold,
  BoltBold,
  BookBold,
  GasStationBold,
  ShieldWarningBold,
  LayersMinimalisticBold,
  ShieldCheckBold,
  SmartphoneBold,
  RoutingBold,
  DownloadMinimalisticBold,
  UploadMinimalisticBold,
  TransferHorizontalBold,
  UsersGroupRoundedBold,
  WalletBold,
  type Icon,
} from '../components/icons';
import { AutoHeight } from '../components/AutoHeight';
import { IconChip } from '../components/IconChip';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { Socials } from '../components/Socials';
import { APP_PATH } from '../content/pages';
import { FloatingCoins } from '../home/FloatingCoins';
import { Term } from '../components/InfoTip';
import { Ornament } from '../components/Ornament';
import { ScrollWords } from '../components/ScrollWords';
import { useReveal } from '../lib/reveal';
import { Well } from '../components/Well';
import { CHAINS, decimalsOf, fmt, toInput, tokensFor, usdOf, type Symbol } from '../lib/market';
import { prefersReducedMotion } from '../lib/motion';
import { AgentSim } from '../home/AgentSim';
import { STARTING_PARAMETERS } from '../lib/governance';
import { FlipArrows, FlipButton } from '../swap/parts';

/**
 * The app's own swap box, built from the same parts (wells, token picker, flip), so the home page and the app look
 * and behave alike. The Buy side quotes from the live price feed; with no price yet it says so rather than guess.
 * It holds no session: the action opens the app.
 */
const HEADLINE = ['Swap', 'anything,', 'privately.'];

function SwapCard() {
  // Same opening pair as the app on Robinhood Chain: its stable in, its native coin out.
  const [from, setFrom] = useState<Symbol>('USDG');
  const [to, setTo] = useState<Symbol>('ETH');
  // The Buy side starts empty, as in the app; `to` only holds a placeholder until the first pick.
  const [toPicked, setToPicked] = useState(false);
  const [amount, setAmount] = useState('');
  const [flipped, setFlipped] = useState(false);
  const value = Number(amount) || 0;
  const paid = usdOf(value, from);
  const unit = usdOf(1, to);
  const out = toPicked && value && paid !== null && unit ? paid / unit : 0;
  return (
    <div className="hx-card" data-empty={!out || undefined} data-flipped={flipped || undefined}>
      <section className="box" aria-label="Swap">
        <AutoHeight>
          <div className="box__panel">
            <Well
              label="Sell"
              token={from}
              onToken={(s) => {
                if (toPicked && s === to) setTo(from);
                setFrom(s);
              }}
              amount={amount}
              onAmount={setAmount}
              usdValue={paid}
            />
            <FlipButton
              onClick={() => {
                setFrom(toPicked ? to : from === 'ETH' ? 'USDG' : 'ETH');
                setTo(from);
                setToPicked(true);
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
                setToPicked(true);
              }}
              emptyToken={!toPicked}
              quickPicks={tokensFor('robinhood')
                .map((t) => t.symbol)
                .slice(0, 4)}
              amount={out ? fmt(out, decimalsOf(to)) : ''}
              usdValue={out ? usdOf(out, to) : value ? null : 0}
            />
            <Link className="act act--accent act--soft hx-go" href={APP_PATH}>
              Get started
            </Link>
          </div>
        </AutoHeight>
      </section>
    </div>
  );
}

/** The scroll cue goes once you scroll. */
function useScrollCue() {
  const cue = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        cue.current?.toggleAttribute('data-gone', window.scrollY > 80);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return cue;
}

const others = CHAINS.filter((c) => c.id !== 'robinhood').map((c) => c.name);
const OTHER_CHAINS = `${others.slice(0, -1).join(', ')} and ${others.at(-1)}. You pick the network in the token list.`;

function Hero() {
  const cue = useScrollCue();
  const content = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  // The coin field drifts up and fades a little slower than the page as the hero scrolls away.
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const y = window.scrollY;
      const el = field.current;
      if (!el || y > window.innerHeight * 1.5) return;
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
  return (
    <section className="home-hero">
      <Ornament pattern="contour" glow className="orn--hero" />
      <div className="fc-wrap" ref={field}>
        <FloatingCoins content={content} />
      </div>
      <div className="home-hero__inner" ref={content}>
        <h1>
          {/* Each word rises on its own, a beat after the one before, as the page arrives. */}
          {HEADLINE.map((word, i) => (
            <Fragment key={word}>
              {i > 0 && ' '}
              <span
                className={i === HEADLINE.length - 1 ? 'hw hw--accent' : 'hw'}
                style={{ ['--i' as string]: i }}
              >
                {word}
              </span>
            </Fragment>
          ))}
        </h1>
        <div className="hx-lift">
          <SwapCard />
        </div>
        <p className="home-hero__sub">
          <strong className="home-hero__tag">👻 The Privacy Onchain Marketplace 👻</strong>
          <span>
            Trade any token on {'Robinhood\u00a0Chain'} and{' '}
            <Term tip={OTHER_CHAINS} label="Which other chains?">
              {others.length} other chains.
            </Term>
          </span>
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
        <span>Scroll to learn more</span>
        <span className="home-scroll__chev">
          <AltArrowDownLinear size={20} aria-hidden="true" />
        </span>
      </a>
    </section>
  );
}

/** The card's hue, by what the product is about; it colours the card's mark and its picture. */
type Hue =
  'lime' | 'green' | 'sky' | 'blue' | 'violet' | 'indigo' | 'teal' | 'pink' | 'orange' | 'amber';

type Product = {
  hue: Hue;
  icon: Icon;
  name: string;
  title: string;
  body: ReactNode;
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
      <AltArrowDownLinear size={16} />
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
            <FlipArrows />
          </span>
          <TradeRow label="Buy" sym="NVDA" />
          <p className="tm__route">
            <RoutingBold size={20} />
            <span>
              Best route
              <span className="tm__route-more">Uniswap v2–v4, launchpads</span>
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
          <p className="tm__chip hue--green">
            <Mark tone="ok" size={20} />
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
              <dd>0.15%</dd>
            </div>
            <div>
              <dt>Arrives</dt>
              <dd>Amount less 0.15%</dd>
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

/** Props for a glyph inside a scaled picture; `.art-glyph` snaps its on-screen size to whole pixels. */
const art = (px: 16 | 20 | 24 | 32 | 72, className?: string) => ({
  px,
  className: className ? `art-glyph ${className}` : 'art-glyph',
  style: { '--g': `${px}px` } as CSSProperties,
});

const WALLET_ACTIONS: [Icon, string, Hue][] = [
  [TransferHorizontalBold, 'Swap', 'sky'],
  [ArrowRightUpBold, 'Send', 'blue'],
  [DownloadMinimalisticBold, 'Receive', 'sky'],
  [UploadMinimalisticBold, 'Withdraw', 'sky'],
];
const WALLET_TOKENS: { sym: string; w: number }[] = [
  { sym: 'ETH', w: 58 },
  { sym: 'USDG', w: 72 },
  { sym: 'TSLA', w: 46 },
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
          <ShieldCheckBold {...art(20, 'hue--green')} />
        </p>
        <p className="pw__dots">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} />
          ))}
        </p>
        <ul className="pw__actions">
          {WALLET_ACTIONS.map(([Glyph, name, hue]) => (
            <li key={name}>
              <i className={`hue--${hue}`}>
                <Glyph {...art(24)} />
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
      <span className="mc-pill pw__hint hue--green mc__l mc-bob" style={layer(2.2, {})}>
        <ShieldCheckBold {...art(20)} />
        Only you can read it
      </span>
    </>
  );
}

const RELAYERS = 3;

/** A pump with no wallet behind it: a relayer is picked and pays the gas. */
function RelayerArt({ live }: { live: boolean }) {
  const picked = useStep(live, RELAYERS, 2400, 1);
  return (
    <>
      <span className="ry__pump hue--orange mc__l" style={layer(0.8, { left: 76, top: 24 })}>
        <GasStationBold {...art(72)} />
      </span>
      <span
        className="ry__bolt hue--orange mc__l mc-bob"
        style={layer(1.8, { left: 192, top: 16 })}
      >
        <BoltBold {...art(32)} />
      </span>
      <span className="mc-pill hue--orange mc__l" style={layer(2.4, { left: 40, top: 196 })}>
        <GasStationBold {...art(24)} />
        Gas paid by relayer
      </span>
      <ul className="ry__list mc__l" style={layer(1.4, { left: 52, top: 284 })}>
        {Array.from({ length: RELAYERS }, (_, i) => (
          <li key={i} data-picked={i === picked}>
            <LayersMinimalisticBold {...art(24)} />
            <em>Picked</em>
          </li>
        ))}
      </ul>
    </>
  );
}

const days = (seconds: number) => `${seconds / 86_400}\u2011day`;
const percent = (bps: number) => `${bps / 100}%`;
const RULES = {
  threshold: percent(STARTING_PARAMETERS.proposalThresholdBps),
  quorum: percent(STARTING_PARAMETERS.quorumBps),
  vote: days(STARTING_PARAMETERS.votingPeriod),
  wait: days(STARTING_PARAMETERS.timelockDelay),
};
const STAGES = [['Proposal'], [RULES.vote, 'vote'], [RULES.wait, 'wait'], ['Live']];

/** An upgrade proposal, its vote, and the path it must walk before it applies. */
function GovernanceArt({ live }: { live: boolean }) {
  const reached = useFillOnce(live, STAGES.length, 900);
  return (
    <>
      <span className="gv__back mc__l" style={layer(0.5, { left: 16, top: 70 })} />
      <div className="gv mc__l" style={layer(1.2, { left: 0, top: 104 })}>
        <p className="gv__head">
          <i>
            <BankBold {...art(20)} />
          </i>
          <span>
            Upgrade proposal
            <small>Opened with {RULES.threshold} locked</small>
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
        <UsersGroupRoundedBold {...art(20)} />
        {RULES.quorum} quorum
      </span>
    </>
  );
}

const LIVE: LiveProduct[] = [
  {
    kind: 'trade',
    Visual: TradeMock,
    hue: 'sky',
    icon: TransferHorizontalBold,
    name: 'Trade',
    title: 'Trade from a balance not tied to your wallet',
    body: (
      <>
        Swap any token on the best route across Uniswap and launchpads. Send to a Moor address with
        no Moor fee, or withdraw to any wallet.
      </>
    ),
    cta: 'Open the app',
    href: APP_PATH,
  },
  {
    kind: 'portfolio',
    Visual: WalletPhone,
    hue: 'lime',
    icon: WalletBold,
    name: 'Portfolio',
    title: 'A balance only your key can read',
    body: (
      <>
        Onchain, your tokens sit in the shared pool. Only your key can tell which ones are yours,
        and it never leaves your device.
      </>
    ),
    cta: 'Open Portfolio',
    href: APP_PATH,
  },
  {
    kind: 'relayers',
    Visual: RelayerArt,
    hue: 'orange',
    icon: LayersMinimalisticBold,
    name: 'Relayers',
    title: 'Your wallet never pays gas',
    body: (
      <>
        A relayer sends your transaction and pays its gas. Anyone can run one; Moor runs one on the
        same terms.
      </>
    ),
    cta: 'How relayers work',
    href: '/docs/relayers',
  },
  {
    kind: 'governance',
    Visual: GovernanceArt,
    hue: 'violet',
    icon: BankBold,
    name: 'Governance',
    title: 'No quiet changes',
    body: (
      <>
        Every upgrade needs a vote with locked Moor tokens, a {RULES.quorum} quorum and a{' '}
        {RULES.wait} wait before it applies.
      </>
    ),
    cta: 'Read security',
    href: '/docs/security',
  },
];

/** Label, title, body and, for live products, a link. */
function CardCopy({ p, cta }: { p: Product; cta?: { label: string; href: string } }) {
  return (
    <div className="mcard__copy">
      <p className="mcard__name">
        {/* The brand chip is solid lime with an ink glyph, the way the logo reads. */}
        <IconChip icon={p.icon} hue={p.hue === 'lime' ? 'brand' : p.hue} />
        <span className="mcard__label">{p.name}</span>
      </p>
      <h3>{p.title}</h3>
      <p className="mcard__body">{p.body}</p>
      {cta && (
        <Link className="mcard__cta" href={cta.href}>
          {cta.label}
          <ArrowRightLinear size={20} aria-hidden="true" />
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
      className={`mcard lcard lcard--${p.kind}${tall ? ' lcard--tall' : ''} hue--${p.hue} tint--${p.hue}`}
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

function Products() {
  return (
    <section className="home-section home-products" id="products" aria-labelledby="products-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="products-title">
            <ScrollWords text="What you can do" />
          </h2>
          <p className="sec-lede">
            <ScrollWords text="Trade, hold and get paid from a balance that isn’t tied to your wallet." />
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

/** Store marks drawn as plain shapes, sized to the pill text. */
function AppleMark() {
  return (
    <svg className="stores__mark" viewBox="0 0 24 24" width={16} height={16} aria-hidden="true">
      <path
        fill="currentColor"
        d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </svg>
  );
}

function PlayMark() {
  return (
    <svg className="stores__mark" viewBox="0 0 24 24" width={16} height={16} aria-hidden="true">
      <path
        fill="#00d7fe"
        d="M1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924z"
      />
      <path
        fill="#00f076"
        d="M13.544 10.989l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973z"
      />
      <path
        fill="#ffc900"
        d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594z"
      />
      <path
        fill="#ff3a44"
        d="M13.544 13.056l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z"
      />
    </svg>
  );
}

const WALLET_CARDS: Product[] = [
  {
    hue: 'lime',
    icon: WalletBold,
    name: 'Moor Wallet',
    title: 'Your keys and your private balance, in one place',
    body: 'A wallet of its own: no extension to install and no second wallet to connect before you can trade privately.',
  },
  {
    hue: 'pink',
    icon: SmartphoneBold,
    name: 'On your phone',
    title: 'iPhone and Android',
    body: 'Native apps for the App Store and Google Play, on the same pool as the web app, so every user adds to the same crowd.',
  },
  {
    hue: 'green',
    icon: ShieldCheckBold,
    name: 'Same privacy',
    title: 'Nothing new to trust',
    body: 'Proofs are made on your phone, the way your browser makes them today. Your keys never leave the device.',
  },
];

function WalletApps() {
  return (
    <section className="home-section home-next" aria-labelledby="wallet-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="wallet-title">
            <ScrollWords text="A wallet of its own" />
          </h2>
          <p className="sec-lede more__lede">
            <ScrollWords text="Moor is becoming a wallet you carry: private balance, swaps and sends in one app on your phone." />
          </p>
          <ul className="stores" aria-label="Where the apps will be">
            <li className="stores__item">
              <AppleMark />
              App Store <span className="stores__soon">coming soon</span>
            </li>
            <li className="stores__item">
              <PlayMark />
              Google Play <span className="stores__soon">coming soon</span>
            </li>
          </ul>
        </header>
        <ul className="more__grid" aria-labelledby="wallet-title">
          {WALLET_CARDS.map((p) => (
            <li key={p.name} className={`mcard ncard ncard--plain hue--${p.hue} tint--${p.hue}`}>
              <CardCopy p={p} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const AGENT_POINTS = [
  {
    icon: UsersGroupRoundedBold,
    title: 'Same rules as everyone',
    body: 'Registered, staked, and it burns part of its stake on every relay. The app picks it by the same random draw.',
  },
  {
    icon: ShieldCheckBold,
    title: 'An agent watches it',
    body: 'It restarts the relayer, checks it every minute and holds it when something looks wrong. It never moves funds.',
  },
  {
    icon: RoutingBold,
    title: 'Always your choice',
    body: 'No logs of who sent what. Pick another relayer, run your own, or send from your own wallet.',
  },
];

function RelayerAgent() {
  const ref = useRef<HTMLDivElement>(null);
  const live = useLive(ref);
  return (
    <section className="home-section home-agent" aria-labelledby="agent-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="agent-title">
            <ScrollWords text="Moor’s own relayer" />
          </h2>
          <p className="sec-lede">
            <ScrollWords text="One relayer run by Moor keeps private sends working from day one, with an agent looking after it. It goes live with the relayer registry." />
          </p>
        </header>
        <div ref={ref} className="agent-card" data-play={live ? 'on' : 'off'}>
          <div className="agent-card__copy">
            <ul className="agent-card__points">
              {AGENT_POINTS.map(({ icon: Glyph, title, body }) => (
                <li key={title}>
                  <span className="agent-card__icon">
                    <Glyph size={18} aria-hidden="true" />
                  </span>
                  <span>
                    <b>{title}</b>
                    {body}
                  </span>
                </li>
              ))}
            </ul>
            <p className="agent-card__links">
              <Link className="mcard__cta" href="/relayers">
                See relayers
                <ArrowRightLinear size={20} aria-hidden="true" />
              </Link>
              <Link className="mcard__cta" href="/relayers/join">
                Run your own
                <ArrowRightLinear size={20} aria-hidden="true" />
              </Link>
            </p>
          </div>
          <AgentSim live={live} />
        </div>
      </div>
    </section>
  );
}

const HIDDEN = [
  'Which wallet owns a balance in the pool.',
  'What you swapped, and when.',
  'Who paid whom with Private Send.',
];
const PUBLIC = [
  'Your deposit, from your address.',
  'A withdrawal, to the address you pick.',
  'That a Moor transaction happened.',
];

function Privacy() {
  return (
    <section className="home-section home-privacy" id="privacy" aria-labelledby="privacy-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="privacy-title">
            <ScrollWords text="What stays private, and what doesn’t" />
          </h2>
        </header>
        <div className="pv-card">
          <div className="pv pv--hidden tint tint--green">
            <h3>Hidden</h3>
            <ul>
              {HIDDEN.map((line) => (
                <li key={line}>
                  <IconChip icon={ShieldCheckBold} hue="green" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <div className="pv pv--public tint tint--amber">
            <h3>On the record</h3>
            <ul>
              {PUBLIC.map((line) => (
                <li key={line}>
                  <IconChip icon={ShieldWarningBold} hue="amber" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <p className="pv-crowd">
            <IconChip icon={UsersGroupRoundedBold} hue="blue" />
            Privacy comes from the crowd. The app warns you when a token’s crowd is thin.
          </p>
        </div>
      </div>
    </section>
  );
}

const EXPLORE: { title: string; body: string; href: string; icon: Icon; hue: Hue }[] = [
  {
    title: 'Docs',
    body: 'How Moor works, how to use it, and what it costs.',
    href: '/docs',
    icon: BookBold,
    hue: 'teal',
  },
  {
    title: 'Security',
    body: 'What the contracts can and cannot do, and who can change them.',
    href: '/docs/security',
    icon: ShieldCheckBold,
    hue: 'green',
  },
  {
    title: 'Fees',
    body: 'Every fee, worked out on an example.',
    href: '/docs/fees',
    icon: BillListBold,
    hue: 'orange',
  },
];

function Explore() {
  return (
    <section className="home-section home-explore" aria-labelledby="explore-title">
      <div className="home-wrap">
        <header className="sec-head">
          <h2 id="explore-title">
            <ScrollWords text="Read before you trust it" />
          </h2>
        </header>
        <ul>
          {EXPLORE.map((e) => (
            <li key={e.title}>
              <Link className={`hue--${e.hue}`} href={e.href}>
                {/* 24px on wide screens, 20px on phones: each size draws its own glyph set. */}
                <IconChip className="home-explore__ic" icon={e.icon} hue={e.hue} size={32} />
                <IconChip className="home-explore__ic--sm" icon={e.icon} hue={e.hue} size={24} />
                <strong>{e.title}</strong>
                <span>{e.body}</span>
                <ArrowRightUpLinear size={24} aria-hidden="true" />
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
            <Socials size={20} className="socials socials--footer" />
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
  useReveal('home');
  return (
    <div className="home">
      <Hero />
      <Products />
      <WalletApps />
      <RelayerAgent />
      <Privacy />
      <Explore />
      <HomeFooter />
    </div>
  );
}
