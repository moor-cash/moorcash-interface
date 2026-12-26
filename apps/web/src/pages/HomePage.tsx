import '../home/home.css';
import '../home/tailwind.css';
import '../home/sections.css';
import '../home/art/art.css';
import '../home/art/closing.css';
import '../home/art/layout.css';
import '../home/art/free.css';
import '../home/art/hero.css';

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { AltArrowDownLinear } from '../components/icons';
import { AutoHeight } from '../components/AutoHeight';
import { MoorMark } from '../components/Brand';
import { Link } from '../components/Link';
import { SDK_HREF } from '../components/navItems';
import { NetworkLink } from '../components/NetworkLink';
import { Socials } from '../components/Socials';
import { APP_PATH } from '../content/pages';
import { Explore, Privacy } from '../home/Closing';
import { FloatingCoins } from '../home/FloatingCoins';
import { Term } from '../components/InfoTip';
import { useReveal } from '../lib/reveal';
import { Well } from '../components/Well';
import { CHAINS, decimalsOf, fmt, toInput, tokensFor, usdOf, type Symbol } from '../lib/market';
import { prefersReducedMotion } from '../lib/motion';
import { FlipButton } from '../swap/parts';
import { Products } from '../home/Products';
import { Relayer } from '../home/Relayer';
import { Technology } from '../home/Technology';
// Last, so it can restyle what the sections above bring with them.
import '../home/phone.css';

/**
 * The app's own swap box, built from the same parts (wells, token picker, flip), so the home page and the app look
 * and behave alike. The Buy side quotes from the live price feed; with no price yet it says so rather than guess.
 * It holds no session: the action opens the app.
 */
const HEADLINE = ['Swap', 'anything,', 'privately.'];

function SwapCard() {
  // Same opening pair as the app on Robinhood Chain: its native coin in, its stable out.
  const [from, setFrom] = useState<Symbol>('ETH');
  const [to, setTo] = useState<Symbol>('USDG');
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
                .filter((sym) => sym !== from)
                .slice(0, 5)}
              picksOn="robinhood"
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

/**
 * Marks the body while the home page is up, for the styles that differ from the app's. A :has() lookup on the body would
 * restyle the whole page on every change to it, which cost the animated pages most of their frames.
 */
function useHomeMark() {
  useLayoutEffect(() => {
    document.body.dataset.home = '';
    return () => {
      delete document.body.dataset.home;
    };
  }, []);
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
    <section className="home-hero home-hero--art">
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
      ['SDK', SDK_HREF],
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
            <span role="img" aria-label="Moor">
              <MoorMark size={32} />
            </span>
            <p>Hold, trade and swap assets and interact with DeFi privately crosschain.</p>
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
          <div className="home-footer__start">
            <NetworkLink />
            <span>© 2026 Moor</span>
          </div>
          <span>Only you hold the keys to your private balance.</span>
        </div>
      </div>
    </footer>
  );
}

export default function HomePage() {
  useHomeMark();
  useReveal('home');
  return (
    <div className="home">
      <Hero />
      <Products />
      <Technology />
      <Relayer />
      <Privacy />
      <Explore />
      <HomeFooter />
    </div>
  );
}
