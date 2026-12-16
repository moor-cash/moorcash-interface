import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { EASE_OUT, SPRING } from '../lib/motion';
import {
  CaretDown,
  ChartPieSlice,
  ClockCounterClockwise,
  GearSix,
  Scales,
} from '@phosphor-icons/react';

import { Brand } from './Brand';
import { Link } from './Link';
import { MobileMenu } from './MobileMenu';
import { useMenuBar } from '../lib/menuBar';
import { NavMenu } from './NavMenu';
import { LINK_GROUPS, TAB_ICONS, TABS, type HeaderPanel, type Page, type Tab } from './navItems';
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

// Connecting swaps the guest controls for the account ones: the new pills arrive one after another.
const groupMotion = {
  initial: 'hidden',
  animate: 'shown',
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
  variants: { hidden: {}, shown: { transition: { staggerChildren: 0.03 } } },
};
const pillMotion = {
  hidden: { opacity: 0, scale: 0.95 },
  shown: { opacity: 1, scale: 1, transition: { duration: 0.18, ease: EASE_OUT } },
};

/** The current section's marker; it slides between the header's sections instead of jumping. */
function NavMark() {
  return (
    <m.span
      className="nav__mark"
      layoutId="nav-current"
      transition={SPRING.snappy}
      aria-hidden="true"
    />
  );
}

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
  // Clear over the page top; solid with a hairline once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const bar = useMenuBar();

  const products: {
    title: string;
    body: string;
    icon: ReactNode;
    run: () => void;
    lead?: boolean;
  }[] = [
    {
      title: 'Private Swap',
      body: 'Trade any token',
      icon: TAB_ICONS.swap,
      run: () => openTab('swap'),
      lead: true,
    },
    {
      title: 'Portfolio',
      body: 'Your private balance',
      icon: <ChartPieSlice size={20} aria-hidden="true" />,
      run: () => showPage('portfolio'),
    },
    {
      title: 'Private Send',
      body: 'Pay any Moor address',
      icon: TAB_ICONS.send,
      run: () => openTab('send'),
    },
    {
      title: 'Vote',
      body: 'Decide upgrades with locked Moor',
      icon: <Scales size={20} aria-hidden="true" />,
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
                <CaretDown size={12} weight="bold" aria-hidden="true" />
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
                className="bmenu__product"
                onClick={p.run}
              >
                <span className="bmenu__icon" data-lead={p.lead || undefined}>
                  {p.icon}
                </span>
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
                aria-current={page === 'swap' ? 'page' : undefined}
                {...props}
                onClick={() => {
                  bar.setOpen(null);
                  showPage('swap');
                }}
              >
                {page === 'swap' && <NavMark />}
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
                {TAB_ICONS[t.id]}
                {t.label}
              </button>
            ))}
          </NavMenu>
          <button
            type="button"
            className="nav__link"
            aria-current={page === 'vote' ? 'page' : undefined}
            onClick={() => showPage('vote')}
          >
            {page === 'vote' && <NavMark />}
            Vote
          </button>
          <button
            type="button"
            className="nav__link"
            aria-current={page === 'relayers' ? 'page' : undefined}
            onClick={() => showPage('relayers')}
          >
            {page === 'relayers' && <NavMark />}
            Relayers
          </button>
          <button
            type="button"
            className="nav__link"
            aria-current={page === 'portfolio' ? 'page' : undefined}
            onClick={() => showPage('portfolio')}
          >
            {page === 'portfolio' && <NavMark />}
            Portfolio
          </button>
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
                <ClockCounterClockwise size={18} aria-hidden="true" />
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
                <GearSix size={20} aria-hidden="true" />
              </m.button>
              <m.button
                variants={pillMotion}
                type="button"
                className="pill pill--wallet"
                onClick={onWallet}
                aria-haspopup="dialog"
                aria-label="Wallet"
              >
                <span className="pill__dot" aria-hidden="true" />
                <span className="pill__text">Wallet</span>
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
