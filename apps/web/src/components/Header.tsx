import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { exitTween, SPRING, tween } from '../lib/motion';
import { useSessionStatus } from '../lib/session';
import { AltArrowDownLinear, HistoryLinear, SettingsLinear } from './icons';

import { Brand } from './Brand';
import { Link } from './Link';
import { MobileMenu } from './MobileMenu';
import { useMenuBar } from '../lib/menuBar';
import { NavMenu } from './NavMenu';
import { LINK_GROUPS, NAV_GLYPHS, TABS, type HeaderPanel, type Page, type Tab } from './navItems';
import { IconChip } from './IconChip';
import { PrefsMenu } from './PrefsMenu';
import { Socials } from './Socials';

type Props = {
  connected: boolean;
  /** The app screen's current page, or null on the home, docs and legal pages. */
  page: Page | null;
  tab: Tab;
  openTab: (t: Tab) => void;
  showPage: (p: Page) => void;
  onPanel: (p: HeaderPanel) => void;
  onWallet: () => void;
  onConnect: () => void;
};

// Pages the Products grid already links; the columns below skip them so nothing is listed twice.
const PRODUCT_HREFS = new Set(['/vote']);

// Connecting swaps the guest controls for the account ones: the new pills resolve one after another out of a soft
// blur, and the old group fades out of the way first.
const groupMotion = {
  initial: 'hidden',
  animate: 'shown',
  exit: { opacity: 0, scale: 0.98, transition: exitTween(0.12) },
  variants: { hidden: {}, shown: { transition: { staggerChildren: 0.04 } } },
};
const pillMotion = {
  hidden: { opacity: 0, scale: 0.94, filter: 'blur(4px)' },
  shown: {
    opacity: 1,
    scale: 1,
    filter: 'blur(0px)',
    transitionEnd: { filter: 'none' },
    transition: { default: SPRING.snappy, opacity: tween(0.18), filter: tween(0.2) },
  },
};

/**
 * A short lime tick under the current page's link. It glides between links on the spring curve (ux-chrome.css), and on
 * a page the bar does not list it fades out where it stands. Placed from layout, never per frame.
 */
function NavTick({ page }: { page: Page | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const tick = ref.current;
    const nav = tick?.parentElement;
    if (!tick || !nav) return;
    const place = () => {
      const link = nav.querySelector<HTMLElement>('.nav__link[aria-current="page"]');
      if (!link) {
        delete tick.dataset.on;
        return;
      }
      // The centre, which a link's press scale leaves where it is.
      const box = nav.getBoundingClientRect();
      const at = link.getBoundingClientRect();
      tick.style.setProperty('--x', `${Math.round(at.left - box.left + at.width / 2)}px`);
      tick.dataset.on = '';
    };
    place();
    // The first placement lands; only later moves glide.
    const frame = requestAnimationFrame(() => (tick.dataset.ready = ''));
    // Web fonts arriving change the links' widths.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    ro?.observe(nav);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
    };
  }, [page]);
  return <span ref={ref} className="nav__tick" aria-hidden="true" />;
}

/**
 * A small mark that is always the same for one address and almost always different between two: two hues and an
 * angle read from the address bytes. Lightness and chroma stay fixed, so every wallet gets an equally calm pair.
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

/**
 * The wallet button's face: the address mark and the short address, nothing else. Memoised on the session status, so
 * a scroll of the header or a balance read never repaints it.
 */
const WalletFace = memo(function WalletFace() {
  const { walletAddress, walletShort } = useSessionStatus();
  return (
    <>
      <span className="wface__avatar" style={avatarStyle(walletAddress)} aria-hidden="true" />
      <span className="pill__text wface__addr">{walletShort || 'Wallet'}</span>
    </>
  );
});

export function Header({
  connected,
  page,
  tab,
  openTab,
  showPage,
  onPanel,
  onWallet,
  onConnect,
}: Props) {
  // Clear over the page top; a frosted layer with a hairline fades in once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const bar = useMenuBar();
  const { walletShort } = useSessionStatus();

  const products: {
    title: string;
    body: string;
    glyph: keyof typeof NAV_GLYPHS;
    run: () => void;
  }[] = [
    { title: 'Private Swap', body: 'Trade any token.', glyph: 'swap', run: () => openTab('swap') },
    {
      title: 'Portfolio',
      body: 'Your private balance.',
      glyph: 'portfolio',
      run: () => showPage('portfolio'),
    },
    {
      title: 'Private Send',
      body: 'Pay any Moor address.',
      glyph: 'send',
      run: () => openTab('send'),
    },
    {
      title: 'Governance',
      body: 'Lock Moor to vote.',
      glyph: 'vote',
      run: () => showPage('vote'),
    },
  ];

  return (
    <header className="top" data-scrolled={scrolled || undefined}>
      <div className="top__start">
        <NavMenu
          id="brand"
          bar={bar}
          label="Moor"
          className="nav__group--brand"
          panelClassName="bmenu"
          trigger={(props, toggle) => (
            <>
              <Brand />
              <button
                type="button"
                className="brand__caret"
                aria-label="Moor menu"
                {...props}
                onClick={(e) => {
                  // Hover has already opened it for a mouse; a click there should not snap it shut.
                  if (e.detail === 0 || bar.open !== 'brand') toggle();
                }}
              >
                <AltArrowDownLinear size={16} aria-hidden="true" />
              </button>
            </>
          )}
        >
          <p className="bmenu__title">Products</p>
          <div className="bmenu__products">
            {products.map((p) => (
              <button
                key={p.title}
                type="button"
                role="menuitem"
                className="bmenu__product ic-row"
                onClick={p.run}
              >
                <IconChip {...NAV_GLYPHS[p.glyph]} size={32} />
                <span>
                  <strong>{p.title}</strong>
                  <small>{p.body}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="bmenu__cols">
            {LINK_GROUPS.map((group) => (
              <div key={group.title}>
                <p className="bmenu__title">{group.title}</p>
                {group.links
                  .filter((l) => !PRODUCT_HREFS.has(l.href))
                  .map((l) => (
                    <Link key={l.href} role="menuitem" href={l.href}>
                      {l.label}
                    </Link>
                  ))}
              </div>
            ))}
          </div>
          <div className="bmenu__legal">
            <Link role="menuitem" href="/terms-of-use">
              Terms of Use
            </Link>
            <Link role="menuitem" href="/privacy-policy">
              Privacy Policy
            </Link>
            <Socials size={20} className="socials socials--menu" />
          </div>
        </NavMenu>
        <MobileMenu
          connected={connected}
          page={page}
          tab={tab}
          openTab={openTab}
          showPage={showPage}
          onPanel={onPanel}
        />
        <nav className="nav" aria-label="Main">
          <NavMenu
            id="trade"
            bar={bar}
            label="Trade"
            trigger={(props) => (
              <button
                type="button"
                className="nav__link"
                data-label="Trade"
                aria-current={page === 'swap' ? 'page' : undefined}
                {...props}
                onClick={() => {
                  bar.setOpen(null);
                  showPage('swap');
                }}
              >
                Trade
              </button>
            )}
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className="nav__item"
                aria-current={page === 'swap' && tab === t.id ? 'true' : undefined}
                onClick={() => openTab(t.id)}
              >
                <IconChip {...NAV_GLYPHS[t.id]} size={28} />
                {t.label}
              </button>
            ))}
          </NavMenu>
          <button
            type="button"
            className="nav__link"
            data-label="Governance"
            aria-current={page === 'vote' ? 'page' : undefined}
            onClick={() => showPage('vote')}
          >
            Governance
          </button>
          <button
            type="button"
            className="nav__link"
            data-label="Relayers"
            aria-current={page === 'relayers' ? 'page' : undefined}
            onClick={() => showPage('relayers')}
          >
            Relayers
          </button>
          <button
            type="button"
            className="nav__link"
            data-label="Portfolio"
            aria-current={page === 'portfolio' ? 'page' : undefined}
            onClick={() => showPage('portfolio')}
          >
            Portfolio
          </button>
          <NavTick page={page} />
        </nav>
      </div>
      <div className="top__end">
        {/* History and Settings belong to a connected wallet; before that the header offers only Connect. */}
        <AnimatePresence mode="popLayout" initial={false}>
          {connected ? (
            <m.div key="account" className="top__group" {...groupMotion}>
              <m.button
                variants={pillMotion}
                type="button"
                className="pill top__wide"
                onClick={() => onPanel('history')}
                aria-haspopup="dialog"
                aria-label="History"
              >
                <HistoryLinear size={20} aria-hidden="true" />
                <span className="pill__text">History</span>
              </m.button>
              <m.button
                variants={pillMotion}
                type="button"
                className="pill pill--icon top__wide"
                onClick={() => onPanel('settings')}
                aria-haspopup="dialog"
                aria-label="Settings"
              >
                <SettingsLinear size={20} aria-hidden="true" />
              </m.button>
              <m.button
                variants={pillMotion}
                type="button"
                className="pill pill--wallet"
                onClick={onWallet}
                aria-haspopup="dialog"
                aria-label={walletShort ? `Wallet ${walletShort}` : 'Wallet'}
              >
                <WalletFace />
              </m.button>
            </m.div>
          ) : (
            <m.div key="guest" className="top__group" {...groupMotion}>
              <m.span variants={pillMotion} className="top__item">
                <PrefsMenu />
              </m.span>
              <m.button
                variants={pillMotion}
                type="button"
                className="pill pill--strong"
                onClick={onConnect}
                aria-haspopup="dialog"
                aria-label="Connect wallet"
              >
                Connect
              </m.button>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </header>
  );
}
