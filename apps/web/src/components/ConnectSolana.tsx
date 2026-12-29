import { useState } from 'react';
import {
  connectSolana,
  solanaIcon,
  useSolanaWallet,
  useSolanaWallets,
  type StandardWallet,
} from '../lib/solanaWallet';
import { cleanName } from '../lib/wallets';
import { AltArrowRightLinear, CloseLinear } from './icons';
import { Overlay } from './Overlay';
import { Reveal } from './Presence';
import { WalletMark } from './WalletMark';

/** Picks the Solana wallet that pays deposits. The private balance itself stays with the wallet already connected. */
export function ConnectSolana({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      label="Connect a Solana wallet"
      desktop="panel"
      className="cw"
    >
      <Choices onClose={onClose} />
    </Overlay>
  );
}

function Choices({ onClose }: { onClose: () => void }) {
  const wallets = useSolanaWallets();
  const connected = useSolanaWallet();
  const [asking, setAsking] = useState<StandardWallet | null>(null);
  const [error, setError] = useState('');

  const pick = async (wallet: StandardWallet) => {
    setAsking(wallet);
    setError('');
    try {
      await connectSolana(wallet);
      onClose();
    } catch {
      setError(`${cleanName(wallet.name)} did not share an account.`);
    } finally {
      setAsking(null);
    }
  };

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
      {wallets.length === 0 && (
        <p className="cw__lead">
          <b>No Solana wallet found in this browser.</b> Install one, such as Phantom or Solflare,
          then open this again.
        </p>
      )}
      <ul className="cw__wallets" aria-label="Solana wallets in this browser">
        {wallets.map((wallet) => {
          const name = cleanName(wallet.name);
          const current = connected?.name === wallet.name;
          const waiting = asking === wallet;
          return (
            <li key={wallet.name}>
              <button
                type="button"
                className="cw__wallet"
                aria-current={current || undefined}
                disabled={asking !== null}
                onClick={() => (current ? onClose() : void pick(wallet))}
              >
                <WalletMark row={{ id: null, name, icon: solanaIcon(wallet) }} />
                <span className="cw__name">{name}</span>
                <span
                  className="cw__status"
                  data-status={waiting ? 'waiting' : current ? 'connected' : 'ready'}
                >
                  {waiting && <span className="spin spin--sm" aria-hidden="true" />}
                  {waiting ? 'Opening…' : current ? 'Connected' : 'Detected'}
                </span>
                {!current && !waiting && (
                  <AltArrowRightLinear className="cw__go" size={16} aria-hidden="true" />
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <Reveal show={!!error}>
        <p className="cw__err" role="alert">
          {error}
        </p>
      </Reveal>
    </>
  );
}
