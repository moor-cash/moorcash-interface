import { useRef, useState } from 'react';
import {
  connectSolana,
  solanaIcon,
  solanaSideOf,
  useSolanaWallet,
  useSolanaWallets,
  type StandardWallet,
} from '../lib/solanaWallet';
import { useSession } from '../lib/session';
import type { Relay } from '../swap/privacy';
import { cleanName } from '../lib/wallets';
import { CloseLinear } from './icons';
import { Overlay } from './Overlay';
import { WalletMark } from './WalletMark';
import { WalletStatus } from './WalletStatus';
import { WalletWait } from './WalletWait';

const faceOf = (wallet: StandardWallet) => ({
  id: null,
  name: cleanName(wallet.name),
  icon: solanaIcon(wallet),
});

/** Asks one Solana wallet for its account, with the dialog that waits for the answer. Render `dialog` in the page. */
export function useAskSolana({
  onConnected,
  onOther,
}: {
  onConnected?: (() => void) | undefined;
  /** The person wants another wallet than the one that was asked. */
  onOther: () => void;
}) {
  const [picked, setPicked] = useState<StandardWallet | null>(null);
  const [error, setError] = useState('');
  const attempt = useRef(0);

  const ask = async (wallet: StandardWallet) => {
    const mine = ++attempt.current;
    setPicked(wallet);
    setError('');
    try {
      await connectSolana(wallet);
      if (mine !== attempt.current) return;
      setPicked(null);
      onConnected?.();
    } catch {
      if (mine === attempt.current) setError(`${cleanName(wallet.name)} did not share an account.`);
    }
  };

  return {
    ask: (wallet: StandardWallet) => void ask(wallet),
    asking: !!picked,
    dialog: (
      <WalletWait
        open={!!picked}
        wallet={picked && faceOf(picked)}
        error={error}
        onRetry={() => picked && void ask(picked)}
        onOther={() => {
          setPicked(null);
          onOther();
        }}
        onClose={() => setPicked(null)}
      />
    ),
  };
}

/**
 * Picks the Solana wallet that pays deposits and can be paid out to. The private balance itself stays with the wallet
 * already connected. Render `dialog` in the page.
 */
export function useConnectSolana({ onConnected }: { onConnected?: (() => void) | undefined } = {}) {
  const [listing, setListing] = useState(false);
  const open = () => setListing(true);
  const wallet = useAskSolana({ onConnected, onOther: open });
  const close = () => setListing(false);
  return {
    open,
    dialog: (
      <>
        <Overlay
          open={listing}
          onClose={close}
          label="Connect a Solana wallet"
          desktop="panel"
          className="cw"
        >
          <Choices
            onClose={close}
            onPick={(picked) => {
              close();
              wallet.ask(picked);
            }}
          />
        </Overlay>
        {wallet.dialog}
      </>
    ),
  };
}

/**
 * On Solana the wallet of the private balance cannot send anything itself: without a relayer a Solana wallet has to,
 * so the form's button connects one first. Render `dialog` in the page.
 */
export function useSolanaSender(relay: Relay) {
  const { chain, payer } = useSession();
  const { open, dialog } = useConnectSolana();
  return { missing: chain === 'solana' && relay.relay === 'self' && !payer, open, dialog };
}

function Choices({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (wallet: StandardWallet) => void;
}) {
  const { walletName } = useSession();
  const connected = useSolanaWallet();
  const wallets = useSolanaWallets();
  // The wallet already in use on the other networks is the likeliest one.
  const own = solanaSideOf(walletName);
  const rows = own ? [own, ...wallets.filter((w) => w !== own)] : wallets;
  return (
    <>
      <header className="cw__head">
        <div className="cw__title">
          <h2>Connect a Solana wallet</h2>
        </div>
        <button type="button" className="cw__icon cw__close" aria-label="Close" onClick={onClose}>
          <CloseLinear size={20} aria-hidden="true" />
        </button>
      </header>
      {rows.length === 0 && (
        <p className="cw__lead">
          <b>No Solana wallet found in this browser.</b> Install one, such as Phantom or Solflare,
          then open this again.
        </p>
      )}
      <ul className="cw__wallets" aria-label="Solana wallets in this browser">
        {rows.map((wallet) => {
          const face = faceOf(wallet);
          const current = connected?.name === wallet.name;
          return (
            <li key={wallet.name}>
              <button
                type="button"
                className="cw__wallet"
                aria-current={current || undefined}
                onClick={() => (current ? onClose() : onPick(wallet))}
              >
                <WalletMark row={face} />
                <span className="cw__name">{face.name}</span>
                <WalletStatus status={current ? 'connected' : 'ready'} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
