import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { AnimatePresence, LazyMotion, MotionConfig, m } from 'motion/react';
import { poolLive } from './lib/market';
import { SessionProvider, useSessionStatus } from './lib/session';
import { PrivateGate, PrivateSend } from './swap/PrivatePanel';
import { PrivateSwap } from './swap/PrivateSwap';
import { PrivateWithdraw } from './swap/PrivateWithdraw';
import { PrivateDeposit } from './swap/PrivateDeposit';
import { HistoryPanel, WalletPanel } from './components/Panels';
import { SettingsPanel } from './components/SettingsPanel';
import { Header } from './components/Header';
import { Ornament } from './components/Ornament';
import { TABS, type Page, type Tab } from './components/navItems';
import { TabBar } from './components/TabBar';
import { PriceProtection } from './components/PriceProtection';
import { Intro } from './components/Intro';
import { Toaster } from './components/Toaster';
import { NetworkBanner } from './components/NetworkBanner';
import { CeremonyBanner } from './components/CeremonyBanner';
import { EmptyBalance } from './components/EmptyBalance';
import { Portfolio } from './swap/Portfolio';
import { ConnectWallet } from './components/ConnectWallet';
import { Footer } from './components/Footer';
import { AutoHeight } from './components/AutoHeight';
import { Pop, PresenceBoundary, Reveal, SlideThumb } from './components/Presence';
import { OpenConnect, OpenSign, OpenTab } from './swap/connect';
import { SignProvider } from './components/SignDialog';
import { DURATION, EASE_OUT } from './lib/motion';
import { usePricePolling, usePrices } from './lib/prices';
import { navigate, useNavigationScroll, usePath } from './lib/router';
import {
  APP_PATH,
  PORTFOLIO_PATH,
  RELAYERS_PATH,
  VOTE_PATH,
  resolveRoute,
  type Route,
} from './content/pages';
import { CeremonyPage } from './pages/CeremonyPage';
import { LegalPage } from './pages/LegalPage';
import { DocsPage } from './pages/DocsPage';
import { NotFound } from './pages/NotFound';
import { shortHex } from './lib/address';

const APP_TITLE = 'Swap, send and withdraw privately';

function titleOf(route: Route): string {
  switch (route.kind) {
    case 'home':
      return 'Moor | Swap anything, privately';
    case 'app':
      return route.page === 'portfolio' ? 'Portfolio' : APP_TITLE;
    case 'legal':
      return route.page.title;
    case 'doc':
      return `${route.page.title} | Docs`;
    case 'ceremony':
      return 'Trusted setup ceremony';
    case 'vote':
      // A proposal's own title only exists onchain; VotePage hands it up once it is read.
      return route.view === 'proposal'
        ? `Proposal ${route.id}`
        : route.view === 'new'
          ? 'New proposal'
          : route.view === 'example'
            ? 'Example proposal'
            : 'Governance';
    case 'relayers':
      // A relayer's host only exists onchain; RelayersPage hands it up once it is read.
      return route.view === 'relayer'
        ? `Relayer ${shortHex(route.address)}`
        : route.view === 'join'
          ? 'Run a relayer'
          : route.view === 'example'
            ? 'Example relayer'
            : 'Relayers';
    case 'notFound':
      return 'Page not found';
  }
}

// The marketing page (its art, copy and icons) is only needed on /, so the app routes never download it up front;
// it is fetched once the browser is idle, so going home later never shows an empty page while it loads.
const loadHomePage = () => import('./pages/HomePage');
const HomePage = lazy(loadHomePage);
// Governance reads pull in viem's contract helpers; only the vote pages need them.
const VotePage = lazy(() => import('./pages/VotePage'));
const RelayersPage = lazy(() => import('./pages/RelayersPage'));

/**
 * A new route or tab replaces the old one at once and only fades in (200 ms ease-out); nothing slides, so navigation
 * never waits on an exit.
 */
const swapIn = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0 } },
};
const routeMotion = swapIn;
const pageMotion = swapIn;

/** Scrolls and moves focus for a navigation once the new page has mounted, after the old one has faded out. */
function RouteEntered({ path, children }: { path: string; children: ReactNode }) {
  useNavigationScroll(path);
  return <PresenceBoundary>{children}</PresenceBoundary>;
}

function routeKey(route: Route): string {
  return route.kind === 'legal' ? `legal:${route.page.title}` : route.kind;
}

const tabIndex = (t: Tab) => TABS.findIndex((x) => x.id === t);

/** Shorter or slower drags than this are taps or scrolls, not a swipe between tabs. */
const SWIPE_MIN_PX = 48;
const SWIPE_MAX_MS = 600;

/** True when the touch began somewhere that owns horizontal drags: a field, or a row that scrolls sideways. */
function ownsHorizontalDrag(target: EventTarget, card: Element): boolean {
  // React bubbles touches out of portals (the token picker, sheets); those never switch tabs.
  if (!(target instanceof Element) || !card.contains(target)) return true;
  for (let el: Element | null = target; el && el !== card; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable], [role="slider"]')) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
      return true;
  }
  return false;
}

/**
 * A quick, mostly horizontal one-finger swipe across the trade card steps one tab: left for the next, right for the
 * previous. Mouse and pen never trigger it, and vertical scrolling stays the browser's.
 */
function useTabSwipe(step: (delta: 1 | -1) => void) {
  // A ref, not state: a touch on the card should not re-render the whole screen.
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      const touch = e.touches[0];
      start.current =
        e.touches.length === 1 && touch && !ownsHorizontalDrag(e.target, e.currentTarget)
          ? { x: touch.clientX, y: touch.clientY, t: e.timeStamp }
          : null;
    },
    onTouchEnd: (e: TouchEvent<HTMLElement>) => {
      const touch = e.changedTouches[0];
      const from = start.current;
      start.current = null;
      if (!from || !touch || e.timeStamp - from.t > SWIPE_MAX_MS) return;
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      step(dx < 0 ? 1 : -1);
    },
    onTouchCancel: () => {
      start.current = null;
    },
  };
}

/**
 * Dollar figures follow each price refresh inside this boundary and nowhere else, so a refresh repaints the card or
 * panel that shows them, never the header, tabs or route around it.
 */
function Priced({ render }: { render: () => ReactNode }) {
  usePrices();
  return render();
}

// The animation engine arrives in its own chunk after first paint; `m` elements render their initial state until then.
const loadMotionFeatures = () => import('./lib/motionFeatures').then((mod) => mod.default);

export default function App() {
  return (
    <SessionProvider>
      {/* "user" keeps fades but drops movement for anyone who asked the system for reduced motion. */}
      <MotionConfig reducedMotion="user">
        <LazyMotion features={loadMotionFeatures} strict>
          <Shell />
        </LazyMotion>
      </MotionConfig>
    </SessionProvider>
  );
}

function Shell() {
  // Status only: balance reads, history and notices re-render the parts that show them, not this shell.
  const { connected, unlocked, connectError, privateEmpty, hideBalances, switchingTo, chain } =
    useSessionStatus();
  const path = usePath();
  const route = resolveRoute(path);
  const [chainTitle, setChainTitle] = useState<{ path: string; title: string } | null>(null);
  const onChainTitle = useCallback(
    (title: string | null) => setChainTitle(title ? { path, title } : null),
    [path],
  );
  const title = chainTitle?.path === path ? chainTitle.title : titleOf(route);
  useEffect(() => {
    document.title = title;
  }, [title]);
  const [tab, setTab] = useState<Tab>('deposit');
  useEffect(() => {
    if (route.kind === 'home') return;
    const preload = () => void loadHomePage();
    if ('requestIdleCallback' in window) {
      const idle = window.requestIdleCallback(preload);
      return () => window.cancelIdleCallback(idle);
    }
    const timer = setTimeout(preload, 1500);
    return () => clearTimeout(timer);
  }, [route.kind]);
  const onApp = route.kind === 'app';
  // Swap and Portfolio are real paths, so Back, reload and shared links all land on the same screen.
  const page = route.kind === 'app' ? route.page : 'swap';
  const navPage: Page | null = onApp
    ? page
    : route.kind === 'vote'
      ? 'vote'
      : route.kind === 'relayers'
        ? 'relayers'
        : null;
  const showPage = (p: Page) =>
    navigate(
      p === 'portfolio'
        ? PORTFOLIO_PATH
        : p === 'vote'
          ? VOTE_PATH
          : p === 'relayers'
            ? RELAYERS_PATH
            : APP_PATH,
    );
  const openTab = (t: Tab) => {
    setTab(t);
    showPage('swap');
  };
  const [panel, setPanel] = useState<'history' | 'wallet' | 'settings' | null>(null);
  // Set when the wallet panel opens from the empty-balance prompt, so it lands on the move-in form.
  const [moveIn, setMoveIn] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const openWallet = () => setWalletOpen(true);
  const openMoveIn = () => {
    setMoveIn(true);
    setPanel('wallet');
  };
  // A chain without a pool keeps every screen; only the primary buttons wait (poolAction).
  const live = poolLive(chain);
  const gated = live && !(connected && unlocked);
  const panelKey = `${tab}:${gated ? 'gate' : 'form'}`;
  // The first panel is part of the page's own entrance; every later one fades in as it replaces the last.
  const [firstPanel] = useState(panelKey);
  const [panelMoved, setPanelMoved] = useState(false);
  if (!panelMoved && panelKey !== firstPanel) setPanelMoved(true);
  // Which way the last tab change went, so the new panel slides in from that side.
  const [tabMove, setTabMove] = useState({ tab, dir: 0 });
  if (tabMove.tab !== tab)
    setTabMove({ tab, dir: Math.sign(tabIndex(tab) - tabIndex(tabMove.tab)) });
  const swipe = useTabSwipe((delta) => {
    const next = TABS[tabIndex(tab) + delta];
    if (next) setTab(next.id);
  });
  // Hidden balances stay hidden: the prompt would give away that the balance is zero.
  const empty = live && connected && unlocked && !hideBalances && privateEmpty;
  usePricePolling();

  // Arrow keys move between tabs, as in any tab bar; the panel follows the focused tab.
  const onTabKey = (e: KeyboardEvent) => {
    const ids = TABS.map((t) => t.id);
    const i = ids.indexOf(tab);
    const next =
      e.key === 'ArrowRight'
        ? ids[(i + 1) % ids.length]
        : e.key === 'ArrowLeft'
          ? ids[(i - 1 + ids.length) % ids.length]
          : e.key === 'Home'
            ? ids[0]
            : e.key === 'End'
              ? ids[ids.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <OpenConnect.Provider value={openWallet}>
      <OpenTab.Provider value={openTab}>
        <SignProvider onConnect={openWallet}>
          <div className={`app${onApp ? ' app--trade' : ''}`}>
            <a className="skip" href="#main">
              Skip to content
            </a>
            <Header
              connected={connected}
              page={navPage}
              tab={tab}
              openTab={openTab}
              showPage={showPage}
              onPanel={setPanel}
              onWallet={() => {
                setMoveIn(false);
                setPanel('wallet');
              }}
              onConnect={openWallet}
            />

            <AnimatePresence mode="wait" initial={false}>
              <m.div key={routeKey(route)} className="route" {...routeMotion}>
                <RouteEntered path={path}>
                  <main
                    className={
                      onApp
                        ? 'stage orn-host'
                        : route.kind === 'home'
                          ? 'home-main'
                          : route.kind === 'vote'
                            ? 'page page--vote'
                            : route.kind === 'relayers'
                              ? 'page page--vote page--relayers'
                              : 'page'
                    }
                    id="main"
                    tabIndex={-1}
                  >
                    {onApp && <Ornament pattern="dots" glow className="orn--stage" />}
                    {route.kind === 'home' ? (
                      <Suspense fallback={null}>
                        <HomePage />
                      </Suspense>
                    ) : route.kind === 'legal' ? (
                      <LegalPage page={route.page} />
                    ) : route.kind === 'doc' ? (
                      <DocsPage page={route.page} />
                    ) : route.kind === 'ceremony' ? (
                      <CeremonyPage />
                    ) : route.kind === 'vote' ? (
                      <Suspense fallback={null}>
                        <VotePage view={route} onTitle={onChainTitle} />
                      </Suspense>
                    ) : route.kind === 'relayers' ? (
                      <Suspense fallback={null}>
                        <RelayersPage view={route} onTitle={onChainTitle} />
                      </Suspense>
                    ) : route.kind === 'notFound' ? (
                      <NotFound />
                    ) : (
                      <AnimatePresence mode="wait" initial={false}>
                        {page === 'portfolio' ? (
                          <m.div key="portfolio" className="stage__page" {...pageMotion}>
                            <PresenceBoundary>
                              <Priced
                                render={() => (
                                  <OpenSign.Consumer>
                                    {(openSign) => (
                                      <Portfolio
                                        onOpenPrivate={openSign ?? openWallet}
                                        onConnect={openWallet}
                                        onTab={openTab}
                                        onMoveIn={openMoveIn}
                                      />
                                    )}
                                  </OpenSign.Consumer>
                                )}
                              />
                            </PresenceBoundary>
                          </m.div>
                        ) : (
                          <m.div key="swap" className="swapcol" {...pageMotion}>
                            <PresenceBoundary>
                              <h1 className="sr-only">
                                Private {TABS.find((t) => t.id === tab)?.label ?? 'Swap'}
                              </h1>
                              <NetworkBanner />
                              <CeremonyBanner />
                              <Reveal show={!!connectError && !walletOpen}>
                                <p className="connect-err" role="alert">
                                  {connectError}
                                </p>
                              </Reveal>
                              <Reveal show={!!empty}>
                                <EmptyBalance onMoveIn={openMoveIn} />
                              </Reveal>
                              <div className="modes-bar">
                                <div
                                  className="modes"
                                  role="tablist"
                                  aria-label="Private actions"
                                  onKeyDown={onTabKey}
                                >
                                  {TABS.map((t) => (
                                    <button
                                      key={t.id}
                                      id={`tab-${t.id}`}
                                      type="button"
                                      role="tab"
                                      aria-selected={tab === t.id}
                                      aria-controls="panel"
                                      tabIndex={tab === t.id ? 0 : -1}
                                      className="modes__tab"
                                      onClick={() => setTab(t.id)}
                                    >
                                      {tab === t.id && (
                                        <SlideThumb className="modes__pill" group="modes-pill" />
                                      )}
                                      <span className="modes__label">{t.label}</span>
                                    </button>
                                  ))}
                                </div>
                                <div className="modes__tools">
                                  <Pop show={tab === 'swap'} className="modes__tool">
                                    <PriceProtection />
                                  </Pop>
                                </div>
                              </div>
                              <section
                                className="box"
                                id="panel"
                                role="tabpanel"
                                aria-labelledby={`tab-${tab}`}
                                data-swipe=""
                                {...swipe}
                                // Dims the network's figures while the next network loads; the form stays and its values crossfade.
                                data-switching={switchingTo ? '' : undefined}
                              >
                                <AutoHeight>
                                  {/* A new tab replaces the old one at once and drifts in from the side it was reached
                                  from (ux-swap.css) while AutoHeight springs the card to its height. Keyed, not wrapped
                                  in AnimatePresence: with no exit to wait for there is nothing to keep mounted, and
                                  popLayout measured the outgoing panel in the very frame of the tap. */}
                                  <div
                                    className={
                                      panelMoved ? 'box__panel box__panel--in' : 'box__panel'
                                    }
                                    data-dir={tabMove.dir || undefined}
                                    key={panelKey}
                                  >
                                    <Priced
                                      render={() =>
                                        gated ? (
                                          <PrivateGate onConnect={openWallet} />
                                        ) : tab === 'deposit' ? (
                                          <PrivateDeposit />
                                        ) : tab === 'send' ? (
                                          <PrivateSend />
                                        ) : tab === 'withdraw' ? (
                                          <PrivateWithdraw />
                                        ) : (
                                          <PrivateSwap />
                                        )
                                      }
                                    />
                                  </div>
                                </AutoHeight>
                              </section>
                              {/* An action's steps show in their own card under the trade card (StepList with outside). */}
                              <div id="trade-steps" className="trade-steps" />
                              <Intro />
                            </PresenceBoundary>
                          </m.div>
                        )}
                      </AnimatePresence>
                    )}
                  </main>
                  {route.kind !== 'home' && <Footer path={path} />}
                </RouteEntered>
              </m.div>
            </AnimatePresence>

            <TabBar
              connected={connected}
              page={navPage}
              tab={tab}
              openTab={openTab}
              onPanel={setPanel}
            />

            {panel === 'history' && (
              <Priced render={() => <HistoryPanel onClose={() => setPanel(null)} />} />
            )}
            {panel === 'wallet' && (
              <Priced
                render={() => (
                  <WalletPanel
                    onClose={() => setPanel(null)}
                    startWith={moveIn ? 'toPrivate' : null}
                  />
                )}
              />
            )}
            {panel === 'settings' && <SettingsPanel onClose={() => setPanel(null)} />}
            <ConnectWallet open={walletOpen} onClose={() => setWalletOpen(false)} />
            <Toaster />
          </div>
        </SignProvider>
      </OpenTab.Provider>
    </OpenConnect.Provider>
  );
}
