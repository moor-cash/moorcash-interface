import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AltArrowRightLinear,
  ArrowLeftLinear,
  ArrowRightUpLinear,
  CloseLinear,
  WalletBold,
} from './icons';
import { Link } from './Link';
import { exitTween, SLIDE_VIEW, SPRING, tween } from '../lib/motion';
import { AutoHeight } from './AutoHeight';
import { Reveal, Swap } from './Presence';
import { Overlay } from './Overlay';
import { WalletMark } from './WalletMark';
import { WalletWait } from './WalletWait';
import { MARKS } from './walletMarks';
import { LOCAL_CHAIN } from '../lib/localChain';
import type { Eip1193 } from '../lib/onchain';
import { useSession } from '../lib/session';
import { useAnnouncedWallets, walletRows } from '../lib/wallets';

const STATUS_TEXT = { connected: 'Connected', ready: 'Detected', install: 'Install' } as const;

/** Where a wallet stands; a row ready to pick also shows a chevron on hover, so the whole row reads as the button. */
function WalletStatus({
  status,
  waiting = null,
}: {
  status: keyof typeof STATUS_TEXT;
  waiting?: string | null;
}) {
  return (
    <>
      <span className="cw__status" data-status={waiting ? 'waiting' : status}>
        {waiting && <span className="spin spin--sm" aria-hidden="true" />}
        {waiting ?? STATUS_TEXT[status]}
      </span>
      {status === 'ready' && !waiting && (
        <AltArrowRightLinear className="cw__go" size={16} aria-hidden="true" />
      )}
    </>
  );
}

type Pick = { wallet: Parameters<typeof WalletMark>[0]['row']; provider: Eip1193 };

/**
 * The Connect Wallet dialog: a panel under the header on larger screens, a bottom sheet on phones. Wallets found in
 * this browser come first. Picking one hands over to a dialog in the middle of the page that waits for that wallet,
 * says so if it refuses, and closes itself once it connects.
 */
export function ConnectWallet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { connect, connected, connecting, connectError, walletProvider } = useSession();
  const [picked, setPicked] = useState<Pick | null>(null);
  const ask = ({ wallet, provider }: Pick) => {
    setPicked({ wallet, provider });
    connect(provider, wallet.name);
  };
  const close = () => {
    setPicked(null);
    onClose();
  };
  const done = !!picked && !connecting && connected && walletProvider === picked.provider;
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (done) latest.current();
  }, [done]);

  return (
    <>
      <Overlay
        open={open && !picked}
        onClose={close}
        label="Connect a wallet"
        desktop="panel"
        className="cw"
      >
        <ConnectBody onClose={close} onPick={ask} />
      </Overlay>
      <WalletWait
        open={open && !!picked}
        wallet={picked?.wallet ?? null}
        error={connecting || done ? '' : connectError || 'Your wallet did not share an account.'}
        onRetry={() => picked && ask(picked)}
        onOther={() => setPicked(null)}
        onClose={close}
      />
    </>
  );
}

function ConnectBody({ onClose, onPick }: { onClose: () => void; onPick: (pick: Pick) => void }) {
  const { connected, connectError, walletProvider } = useSession();

  const announced = useAnnouncedWallets();
  const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const rows = walletRows(announced, legacy, connected ? walletProvider : null);
  const found = rows.filter((row) => !!row.provider);
  const others = rows.filter((row) => !row.provider && !!(row.id && MARKS[row.id]) && row.site);
  const testWallet = import.meta.env.DEV && !!LOCAL_CHAIN;
  // With nothing found in this browser the install list is all there is, so it opens straight on it. Wallets announce
  // themselves just after the first render, so until the user picks a view it follows what has been found.
  const hasFound = found.length > 0 || testWallet;
  const [chosen, setView] = useState<'main' | 'other' | null>(null);
  const view = chosen ?? (hasFound ? 'main' : 'other');
  const dir = view === 'other' ? 1 : -1;
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (view === 'other' && hasFound) back.current?.focus();
  }, [view, hasFound]);

  const [loadingTest, setLoadingTest] = useState(false);
  const [testError, setTestError] = useState('');

  const pickTestWallet = async () => {
    if (!LOCAL_CHAIN) return;
    setLoadingTest(true);
    setTestError('');
    try {
      const { createTestWallet } = await import('../dev/testWallet');
      onPick({
        wallet: { id: null, name: 'Local test wallet', icon: null },
        provider: createTestWallet(LOCAL_CHAIN),
      });
    } catch {
      // Seen when the dev server restarts under an open page: the chunk is gone until a reload.
      setTestError('The test wallet didn’t load. Reload the page and try again.');
    } finally {
      setLoadingTest(false);
    }
  };

  const testConnected = import.meta.env.DEV && connected && !!walletProvider?.isMoorTestWallet;
  const title = view === 'other' && hasFound ? 'Other wallets' : 'Connect a wallet';

  return (
    <>
      <header className="cw__head">
        <AnimatePresence initial={false}>
          {view === 'other' && hasFound && (
            <m.button
              type="button"
              ref={back}
              className="cw__icon cw__back"
              aria-label="Back"
              onClick={() => setView('main')}
              initial={{ opacity: 0, x: -8 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { default: SPRING.snappy, opacity: tween(0.16) },
              }}
              exit={{ opacity: 0, x: -6, transition: exitTween(0.1) }}
            >
              <ArrowLeftLinear size={20} aria-hidden="true" />
            </m.button>
          )}
        </AnimatePresence>
        <Swap k={title} as="div" className="cw__title" x={8 * dir} y={0}>
          <h2 id="cw-title">{title}</h2>
        </Swap>
        <button type="button" className="cw__icon cw__close" aria-label="Close" onClick={onClose}>
          <CloseLinear size={20} aria-hidden="true" />
        </button>
      </header>

      <AutoHeight className="cw__frame">
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          {view === 'main' ? (
            <m.ul
              key="main"
              className="cw__wallets"
              aria-label="Wallets in this browser"
              custom={dir}
              variants={SLIDE_VIEW}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {testWallet && (
                <li>
                  <button
                    type="button"
                    className="cw__wallet"
                    aria-current={testConnected || undefined}
                    data-waiting={loadingTest || undefined}
                    disabled={loadingTest}
                    onClick={() => void pickTestWallet()}
                  >
                    <span className="cw__letter" aria-hidden="true">
                      T
                    </span>
                    <span className="cw__name">
                      Local test wallet
                      <small>Dev build, account A</small>
                    </span>
                    <WalletStatus
                      status={testConnected ? 'connected' : 'ready'}
                      waiting={loadingTest ? 'Opening…' : null}
                    />
                  </button>
                </li>
              )}
              {found.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    className="cw__wallet"
                    aria-current={row.status === 'connected' || undefined}
                    onClick={() => {
                      if (row.status === 'connected') onClose();
                      else if (row.provider) onPick({ wallet: row, provider: row.provider });
                    }}
                  >
                    <WalletMark row={row} />
                    <span className="cw__name">{row.name}</span>
                    <WalletStatus status={row.status} />
                  </button>
                </li>
              ))}
              {others.length > 0 && (
                <li>
                  <button
                    type="button"
                    className="cw__wallet cw__more"
                    onClick={() => setView('other')}
                  >
                    <span className="cw__tile cw__tile--more ic--brand" aria-hidden="true">
                      <WalletBold size={24} />
                    </span>
                    <span className="cw__name">Other wallets</span>
                    <AltArrowRightLinear className="cw__chev" size={20} aria-hidden="true" />
                  </button>
                </li>
              )}
            </m.ul>
          ) : (
            <m.div
              key="other"
              custom={dir}
              variants={SLIDE_VIEW}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {!hasFound && (
                <p className="cw__lead">
                  <b>No wallet found in this browser.</b> Install one below to continue.
                </p>
              )}
              {/* An install suggestion needs the wallet's real logo; without one it is left out rather than drawn. */}
              <ul className="cw__wallets" aria-label="Wallets to install">
                {others.map((row) => (
                  <li key={row.key}>
                    <a
                      className="cw__wallet"
                      href={row.site!}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Install ${row.name} (opens in a new tab)`}
                    >
                      <WalletMark row={row} />
                      <span className="cw__name">{row.name}</span>
                      <span className="cw__status" data-status="install">
                        Install
                        <ArrowRightUpLinear size={16} aria-hidden="true" />
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </m.div>
          )}
        </AnimatePresence>
      </AutoHeight>

      <Reveal show={!!(connectError || testError)}>
        <p className="cw__err" role="alert">
          {connectError || testError}
        </p>
      </Reveal>
      <p className="cw__terms">
        By connecting a wallet, you agree to Moor’s{' '}
        <Link href="/terms-of-use" onClick={onClose}>
          Terms of Use
        </Link>{' '}
        and{' '}
        <Link href="/privacy-policy" onClick={onClose}>
          Privacy Policy
        </Link>
        .
      </p>
    </>
  );
}
