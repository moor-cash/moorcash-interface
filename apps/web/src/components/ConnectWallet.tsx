import { useEffect, useRef, useState, type ComponentType } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AltArrowRightLinear,
  ArrowLeftLinear,
  ArrowRightUpLinear,
  CloseLinear,
  WalletBold,
} from './icons';
import { Link } from './Link';
import WalletCoinbase from '@web3icons/react/icons/wallets/WalletCoinbase';
import WalletMetamask from '@web3icons/react/icons/wallets/WalletMetamask';
import WalletOkx from '@web3icons/react/icons/wallets/WalletOkx';
import WalletPhantom from '@web3icons/react/icons/wallets/WalletPhantom';
import WalletRabby from '@web3icons/react/icons/wallets/WalletRabby';
import WalletTrust from '@web3icons/react/icons/wallets/WalletTrust';
import TokenBNB from '@web3icons/react/icons/tokens/TokenBNB';
import { exitTween, SPRING, tween } from '../lib/motion';
import { AutoHeight } from './AutoHeight';
import { Reveal, Swap } from './Presence';
import { Overlay } from './Overlay';
import { LOCAL_CHAIN } from '../lib/localChain';
import type { Eip1193 } from '../lib/onchain';
import { useSession } from '../lib/session';
import { useAnnouncedWallets, walletRows, type WalletId, type WalletRow } from '../lib/wallets';

type IconProps = {
  size?: number;
  variant?: 'branded';
  className?: string;
  'aria-hidden'?: boolean;
};

// Bundled marks for the wallets web3icons covers. Binance Wallet and Brave Wallet use the icon they announce, or a letter.
const MARKS: Partial<Record<WalletId, ComponentType<IconProps>>> = {
  metamask: WalletMetamask,
  rabby: WalletRabby,
  coinbase: WalletCoinbase,
  phantom: WalletPhantom,
  okx: WalletOkx,
  trust: WalletTrust,
  // Binance Wallet's mark is the Binance logo.
  binance: TokenBNB,
};

const STATUS_TEXT = { connected: 'Connected', ready: 'Detected', install: 'Install' } as const;

const TEST_KEY = 'local-test';

function WalletIcon({ row }: { row: Pick<WalletRow, 'id' | 'name' | 'icon'> }) {
  // A CSP that blocks data: images fails the announced icon; the letter takes its place.
  const [broken, setBroken] = useState(false);
  const Mark = row.id ? MARKS[row.id] : undefined;
  if (Mark)
    return <Mark size={40} variant="branded" className={`logo logo--${row.id}`} aria-hidden />;
  if (row.icon && !broken)
    return (
      <img
        className="logo cw__img"
        src={row.icon}
        width={40}
        height={40}
        alt=""
        onError={() => setBroken(true)}
      />
    );
  return (
    <span className="cw__letter" aria-hidden="true">
      {row.name.charAt(0).toUpperCase()}
    </span>
  );
}

/** The connected wallet's mark, the same one its row in the wallet list shows. */
export function ConnectedWalletMark() {
  const { walletProvider, walletName } = useSession();
  const announced = useAnnouncedWallets();
  const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const row = walletProvider
    ? walletRows(announced, legacy, walletProvider).find((r) => r.status === 'connected')
    : undefined;
  return <WalletIcon row={row ?? { id: null, name: walletName || 'Wallet', icon: null }} />;
}

/** Where a wallet stands; a row ready to pick also shows a chevron on hover, so the whole row reads as the button. */
function WalletStatus({
  status,
  waiting,
}: {
  status: keyof typeof STATUS_TEXT;
  waiting: string | null;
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

/**
 * The Connect Wallet dialog: a panel under the header on larger screens, a bottom sheet on phones. Wallets found in
 * this browser come first; it closes itself once the picked wallet connects.
 */
export function ConnectWallet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Overlay open={open} onClose={onClose} label="Connect a wallet" desktop="panel" className="cw">
      <ConnectBody onClose={onClose} />
    </Overlay>
  );
}

// The two lists slide sideways: Other wallets comes in from the right, Back returns from the left.
// The two views slide 16px toward the way you are going on a spring; the one left behind moves half as far, faster.
const viewMotion = {
  initial: (dir: number) => ({ opacity: 0, x: 16 * dir }),
  animate: { opacity: 1, x: 0, transition: { default: SPRING.soft, opacity: tween(0.2) } },
  exit: (dir: number) => ({ opacity: 0, x: -8 * dir, transition: exitTween(0.12) }),
};

function ConnectBody({ onClose }: { onClose: () => void }) {
  const { connect, connected, connecting, connectError, walletProvider } = useSession();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  const announced = useAnnouncedWallets();
  const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const rows = walletRows(announced, legacy, connected ? walletProvider : null);
  const found = rows.filter((row) => !!row.provider);
  const others = rows.filter((row) => !row.provider && !!(row.id && MARKS[row.id]) && row.site);
  const testWallet = import.meta.env.DEV && !!LOCAL_CHAIN;
  // With nothing found in this browser the install list is all there is, so it opens straight on it.
  const hasFound = found.length > 0 || testWallet;
  const [view, setView] = useState<'main' | 'other'>(hasFound ? 'main' : 'other');
  const dir = view === 'other' ? 1 : -1;
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (view === 'other' && hasFound) back.current?.focus();
  }, [view, hasFound]);

  // The last wallet picked here. While its request is open the rows wait; once it connects the dialog closes.
  const [picked, setPicked] = useState<{ key: string; provider: Eip1193 } | null>(null);
  const [loadingTest, setLoadingTest] = useState(false);
  const [testError, setTestError] = useState('');
  const busy = connecting || loadingTest;
  const waiting = (key: string) =>
    busy && (picked?.key === key || (loadingTest && key === TEST_KEY));
  useEffect(() => {
    if (!connecting && connected && picked && walletProvider === picked.provider)
      closeRef.current();
  }, [picked, connecting, connected, walletProvider]);

  const pick = (key: string, provider: Eip1193, name?: string) => {
    setPicked({ key, provider });
    connect(provider, name);
  };

  const pickTestWallet = async () => {
    if (!LOCAL_CHAIN) return;
    setLoadingTest(true);
    setTestError('');
    try {
      const { createTestWallet } = await import('../dev/testWallet');
      pick(TEST_KEY, createTestWallet(LOCAL_CHAIN));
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
              variants={viewMotion}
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
                    data-waiting={waiting(TEST_KEY) || undefined}
                    disabled={busy}
                    onClick={() => void pickTestWallet()}
                  >
                    <span className="cw__letter" aria-hidden="true">
                      T
                    </span>
                    <span className="cw__name">
                      Local test wallet
                      <small>Dev build, Anvil account A</small>
                    </span>
                    <WalletStatus
                      status={testConnected ? 'connected' : 'ready'}
                      waiting={waiting(TEST_KEY) ? 'Opening…' : null}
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
                    data-waiting={waiting(row.key) || undefined}
                    disabled={busy}
                    onClick={() => {
                      if (row.status === 'connected') onClose();
                      else if (row.provider) pick(row.key, row.provider, row.name);
                    }}
                  >
                    <WalletIcon row={row} />
                    <span className="cw__name">{row.name}</span>
                    <WalletStatus
                      status={row.status}
                      waiting={waiting(row.key) ? 'Check your wallet' : null}
                    />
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
              variants={viewMotion}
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
                      <WalletIcon row={row} />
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
