import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AltArrowRightLinear,
  ArrowLeftLinear,
  ArrowRightUpLinear,
  CloseLinear,
  WalletBold,
} from './icons';
import { Link } from './Link';
import { exitTween, SPRING, tween } from '../lib/motion';
import { AutoHeight } from './AutoHeight';
import { Reveal, SlideViews, Swap } from './Presence';
import { Overlay } from './Overlay';
import { AllNetworksMark } from './AllNetworksMark';
import { useAskSolana } from './ConnectSolana';
import { ChainMark } from './Logos';
import { WalletMark } from './WalletMark';
import { WalletStatus } from './WalletStatus';
import { WalletWait } from './WalletWait';
import { MARKS } from './walletMarks';
import { LOCAL_CHAIN } from '../lib/localChain';
import type { Eip1193 } from '../lib/onchain';
import { useSession } from '../lib/session';
import {
  sameWallet,
  solanaFace,
  solanaSideOf,
  useSolanaWallet,
  useSolanaWallets,
  type StandardWallet,
} from '../lib/solanaWallet';
import { useAnnouncedWallets, walletRows } from '../lib/wallets';

const TEST_WALLET = 'Local test wallet';

type Pick = { wallet: Parameters<typeof WalletMark>[0]['row']; provider: Eip1193 };
/** A picked wallet that has a Solana account as well, and so asks which of the two to connect. */
type Both = Pick & { solana: StandardWallet };

/**
 * The Connect Wallet dialog: a panel under the header on larger screens, a bottom sheet on phones. Wallets found in
 * this browser come first; one with a Solana account too then asks which of the two to connect. The pick hands over to
 * a dialog in the middle of the page that waits for that wallet, says so if it refuses, and closes itself once it
 * connects.
 *
 * The wallet picked is the one the private balance belongs to. With `beside` it is an EVM wallet that only pays, for a
 * person whose private balance belongs to a Solana one (ADR-0070).
 */
export function ConnectWallet({
  open,
  onClose,
  beside = false,
}: {
  open: boolean;
  onClose: () => void;
  beside?: boolean;
}) {
  const {
    connect,
    connected,
    connecting,
    connectError,
    walletProvider,
    solanaOwns,
    ownWithSolana,
  } = useSession();
  const [picked, setPicked] = useState<Pick | null>(null);
  const [both, setBoth] = useState<Both | null>(null);
  const ask = ({ wallet, provider }: Pick) => {
    setPicked({ wallet, provider });
    if (beside) connect(provider, wallet.name, { beside });
    else connect(provider, wallet.name);
  };
  const close = () => {
    setPicked(null);
    setBoth(null);
    onClose();
  };
  const own = () => {
    ownWithSolana();
    close();
  };
  const solana = useAskSolana({
    onConnected: () => {
      // A wallet with no other account; or the person's balance is a Solana wallet's already, and this is a new one.
      if (!both || solanaOwns) own();
      // Without EVM there is no private balance to use yet, so the choice stays open for it.
      else if (connected) close();
    },
    onOther: () => setBoth(null),
  });
  const pick = (chosen: Pick) => {
    const side = beside ? undefined : solanaSideOf(chosen.wallet.name);
    if (side) setBoth({ ...chosen, solana: side });
    else ask(chosen);
  };
  const done =
    !!picked &&
    !connecting &&
    connected &&
    solanaOwns === beside &&
    walletProvider === picked.provider;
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
        open={open && !picked && !solana.asking}
        onClose={close}
        label={beside ? 'Connect an EVM wallet' : 'Connect a wallet'}
        desktop="panel"
        className="cw"
      >
        <ConnectBody
          beside={beside}
          both={both}
          onBack={() => setBoth(null)}
          onClose={close}
          onPick={pick}
          onEvm={ask}
          onSolana={solana.ask}
          onOwn={own}
        />
      </Overlay>
      <WalletWait
        open={open && !!picked}
        wallet={picked?.wallet ?? null}
        error={connecting || done ? '' : connectError || 'Your wallet did not share an account.'}
        onRetry={() => picked && ask(picked)}
        onOther={() => {
          setPicked(null);
          setBoth(null);
        }}
        onClose={close}
      />
      {solana.dialog}
    </>
  );
}

function KindRow({
  name,
  note,
  mark,
  connected,
  onPick,
  onClose,
}: {
  name: string;
  note: string;
  mark: ReactNode;
  connected: boolean;
  onPick: () => void;
  onClose: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="cw__wallet"
        aria-current={connected || undefined}
        onClick={connected ? onClose : onPick}
      >
        <span className="cw__kind" aria-hidden="true">
          {mark}
        </span>
        <span className="cw__name">
          {name}
          <small>{note}</small>
        </span>
        {connected ? (
          <WalletStatus status="connected" />
        ) : (
          <AltArrowRightLinear className="cw__chev" size={20} aria-hidden="true" />
        )}
      </button>
    </li>
  );
}

function ConnectBody({
  beside,
  both,
  onBack,
  onClose,
  onPick,
  onEvm,
  onSolana,
  onOwn,
}: {
  beside: boolean;
  both: Both | null;
  onBack: () => void;
  onClose: () => void;
  onPick: (pick: Pick) => void;
  onEvm: (pick: Pick) => void;
  onSolana: (wallet: StandardWallet) => void;
  /** The private balance is to belong to the Solana wallet that is connected. */
  onOwn: () => void;
}) {
  const { connected, connectError, walletProvider, solanaOwns } = useSession();
  const solana = useSolanaWallet();
  const solanaWallets = useSolanaWallets();
  // The EVM wallet this dialog is about: the owner of the private balance, or the one beside a Solana owner.
  const evm = connected && solanaOwns === beside ? walletProvider : null;

  const announced = useAnnouncedWallets();
  const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const rows = walletRows(announced, legacy, evm);
  const found = rows.filter((row) => !!row.provider);
  const others = rows.filter((row) => !row.provider && !!(row.id && MARKS[row.id]) && row.site);
  const testWallet = import.meta.env.DEV && !!LOCAL_CHAIN;
  const solanaOnly = beside
    ? []
    : solanaWallets.filter(
        ({ name }) =>
          !found.some((row) => sameWallet(row.name, name)) && !(testWallet && name === TEST_WALLET),
      );
  // With nothing found in this browser the install list is all there is, so it opens straight on it. Wallets announce
  // themselves just after the first render, so until the user picks a view it follows what has been found.
  const hasFound = found.length > 0 || testWallet || solanaOnly.length > 0;
  const [chosen, setView] = useState<'main' | 'other' | null>(null);
  const list = chosen ?? (hasFound ? 'main' : 'other');
  const view = both ? 'both' : list;
  const inner = view === 'both' || (view === 'other' && hasFound);
  const dir = view === 'main' ? -1 : 1;
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (inner) back.current?.focus();
  }, [view, inner]);

  const [loadingTest, setLoadingTest] = useState(false);
  const [testError, setTestError] = useState('');

  const pickTestWallet = async () => {
    if (!LOCAL_CHAIN) return;
    setLoadingTest(true);
    setTestError('');
    try {
      const { createTestWallet } = await import('../dev/testWallet');
      onPick({
        wallet: { id: null, name: TEST_WALLET, icon: null },
        provider: createTestWallet(LOCAL_CHAIN),
      });
    } catch {
      // Seen when the dev server restarts under an open page: the chunk is gone until a reload.
      setTestError('The test wallet didn’t load. Reload the page and try again.');
    } finally {
      setLoadingTest(false);
    }
  };

  const testConnected = import.meta.env.DEV && !!evm?.isMoorTestWallet;
  const title = both
    ? `Connect ${both.wallet.name}`
    : inner
      ? 'Other wallets'
      : beside
        ? 'Connect an EVM wallet'
        : 'Connect a wallet';

  return (
    <>
      <header className="cw__head">
        <AnimatePresence initial={false}>
          {inner && (
            <m.button
              type="button"
              ref={back}
              className="cw__icon cw__back"
              aria-label="Back"
              onClick={() => (both ? onBack() : setView('main'))}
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
        <SlideViews k={view} dir={dir}>
          {both ? (
            <ul className="cw__wallets" aria-label={`What to connect in ${both.wallet.name}`}>
              <KindRow
                name="EVM"
                note="For your private balance"
                mark={<AllNetworksMark size={40} />}
                connected={evm === both.provider}
                onPick={() => onEvm(both)}
                onClose={onClose}
              />
              <KindRow
                name="Solana"
                note={solanaOwns ? 'For your private balance' : 'For swaps to Solana'}
                mark={<ChainMark id="solana" size={40} />}
                connected={solana?.name === both.solana.name}
                onPick={() => onSolana(both.solana)}
                onClose={onClose}
              />
              {!connected && solana?.name === both.solana.name && (
                <li>
                  <button type="button" className="cw__wallet" onClick={onOwn}>
                    <span className="cw__tile cw__tile--more ic--brand" aria-hidden="true">
                      <WalletBold size={24} />
                    </span>
                    <span className="cw__name">
                      Use its Solana account
                      <small>If this wallet has no EVM account</small>
                    </span>
                    <AltArrowRightLinear className="cw__chev" size={20} aria-hidden="true" />
                  </button>
                </li>
              )}
            </ul>
          ) : view === 'main' ? (
            <ul className="cw__wallets" aria-label="Wallets in this browser">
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
                      {TEST_WALLET}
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
                      if (row.status === 'connected' && (beside || !solanaSideOf(row.name)))
                        onClose();
                      else if (row.provider) onPick({ wallet: row, provider: row.provider });
                    }}
                  >
                    <WalletMark row={row} />
                    <span className="cw__name">{row.name}</span>
                    <WalletStatus status={row.status} />
                  </button>
                </li>
              ))}
              {solanaOnly.map((wallet) => {
                const face = solanaFace(wallet);
                const current = solanaOwns && solana?.name === wallet.name;
                return (
                  <li key={wallet.name}>
                    <button
                      type="button"
                      className="cw__wallet"
                      aria-current={current || undefined}
                      onClick={() => (current ? onClose() : onSolana(wallet))}
                    >
                      <WalletMark row={face} />
                      <span className="cw__name">{face.name}</span>
                      <WalletStatus status={current ? 'connected' : 'ready'} />
                    </button>
                  </li>
                );
              })}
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
            </ul>
          ) : (
            <>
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
            </>
          )}
        </SlideViews>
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
