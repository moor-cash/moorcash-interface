import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, LazyMotion, MotionConfig, m } from 'motion/react';
import { usePoolLive } from './lib/pool';
import { SessionProvider, useSession } from './lib/session';
import { PrivateGate, PrivateSend } from './swap/PrivatePanel';
import { PrivateSwap } from './swap/PrivateSwap';
import { PrivateWithdraw } from './swap/PrivateWithdraw';
import { HistoryPanel, WalletPanel } from './components/Panels';
import { SettingsPanel } from './components/SettingsPanel';
import { Header } from './components/Header';
import { Ornament } from './components/Ornament';
import { TABS, type Page, type Tab } from './components/navItems';
import { PriceProtection } from './components/PriceProtection';
import { Intro } from './components/Intro';
import { Toaster } from './components/Toaster';
import { NetworkBanner } from './components/NetworkBanner';
import { CeremonyBanner } from './components/CeremonyBanner';
import { EmptyBalance } from './components/EmptyBalance';
import { Portfolio } from './swap/Portfolio';
import { ConnectWallet } from './components/ConnectWallet';
import { Footer } from './components/Footer';
import { SmoothScroll } from './components/SmoothScroll';
import { AutoHeight } from './components/AutoHeight';
import { Pop, PresenceBoundary, Reveal } from './components/Presence';
import { OpenConnect } from './swap/connect';
import { DURATION, EASE_OUT, SPRING } from './lib/motion';
import { usePriceFeed } from './lib/prices';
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

const LOCAL_NOTE =
  'Local test chain: balances, proofs and transactions are real, on UNSAFE test keys and test tokens. Private Swap prices come from a fixed-price test router.';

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
            : 'Vote';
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

/** Each route fades out quickly and the next one rises in, so moving between pages never cuts. */
const routeMotion = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.24, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } },
};
const pageMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};
// Panels slide a few pixels toward the tab that was picked; the old one only fades, quickly.
const panelMotion = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 8 }),
  animate: { opacity: 1, x: 0, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};

/** Scrolls and moves focus for a navigation once the new page has mounted, after the old one has faded out. */
function RouteEntered({ path, children }: { path: string; children: ReactNode }) {
  useNavigationScroll(path);
  return <PresenceBoundary>{children}</PresenceBoundary>;
}

function routeKey(route: Route): string {
  return route.kind === 'legal' ? `legal:${route.page.title}` : route.kind;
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
  const { connected, unlocked, chain, connectError, privateBalance, settings, switchingTo } =
    useSession();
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
  const [tab, setTab] = useState<Tab>('swap');
  // Which way the panel slides: toward the tab picked, right or left of the one before.
  const [shownTab, setShownTab] = useState<Tab>(tab);
  const [tabDir, setTabDir] = useState(0);
  if (shownTab !== tab) {
    const ids = TABS.map((t) => t.id);
    setTabDir(Math.sign(ids.indexOf(tab) - ids.indexOf(shownTab)));
    setShownTab(tab);
  }
  useEffect(() => {
    if (route.kind === 'home') return;
    const preload = () => void loadHomePage();
    if ('requestIdleCallback' in window) window.requestIdleCallback(preload);
    else setTimeout(preload, 1500);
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
  const live = usePoolLive();
  const gated = live && !(connected && unlocked);
  // Hidden balances stay hidden: the prompt would give away that the balance is zero.
  const empty =
    live &&
    connected &&
    unlocked &&
    !settings.hideBalances &&
    Object.values(privateBalance).every((v) => !(v > 0));
  // Subscribed for the re-render: dollar values follow each price refresh.
  usePriceFeed();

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
      <div className={`app${onApp ? ' app--trade' : ''}`}>
        <SmoothScroll />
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
                          <Portfolio
                            onOpenPrivate={() => showPage('swap')}
                            onConnect={openWallet}
                            onTab={openTab}
                            onMoveIn={openMoveIn}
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
                                    <m.span
                                      className="modes__pill"
                                      layoutId="modes-pill"
                                      transition={SPRING.snappy}
                                      aria-hidden="true"
                                    />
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
                            // Dims the network's figures while the next network loads; the form stays and its values crossfade.
                            data-switching={switchingTo ? '' : undefined}
                          >
                            <AutoHeight>
                              <AnimatePresence mode="popLayout" initial={false} custom={tabDir}>
                                <m.div
                                  className="box__panel"
                                  key={`${tab}:${gated ? 'gate' : 'form'}`}
                                  custom={tabDir}
                                  variants={panelMotion}
                                  initial="initial"
                                  animate="animate"
                                  exit="exit"
                                >
                                  <PresenceBoundary>
                                    {gated ? (
                                      <PrivateGate onConnect={openWallet} />
                                    ) : tab === 'send' ? (
                                      <PrivateSend />
                                    ) : tab === 'withdraw' ? (
                                      <PrivateWithdraw />
                                    ) : (
                                      <PrivateSwap />
                                    )}
                                  </PresenceBoundary>
                                </m.div>
                              </AnimatePresence>
                            </AutoHeight>
                          </section>
                          <Intro />
                          {import.meta.env.DEV && chain === 'local' && (
                            <p className="devnote">{LOCAL_NOTE}</p>
                          )}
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

        {panel === 'history' && <HistoryPanel onClose={() => setPanel(null)} />}
        {panel === 'wallet' && (
          <WalletPanel onClose={() => setPanel(null)} startWith={moveIn ? 'toPrivate' : null} />
        )}
        {panel === 'settings' && <SettingsPanel onClose={() => setPanel(null)} />}
        <ConnectWallet open={walletOpen} onClose={() => setWalletOpen(false)} />
        <Toaster />
      </div>
    </OpenConnect.Provider>
  );
}
