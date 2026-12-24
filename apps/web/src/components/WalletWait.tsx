import { useState } from 'react';

import { AutoHeight } from './AutoHeight';
import { CloseLinear } from './icons';
import { Overlay } from './Overlay';
import { FadeRow, Swap } from './Presence';
import { WalletMark } from './WalletMark';
import type { WalletRow } from '../lib/wallets';
import '../ux-connect.css';

/** Waits for the wallet that was picked: its logo in a ring that keeps moving while the request is open. */
export function WalletWait({
  open,
  wallet,
  error,
  onRetry,
  onOther,
  onClose,
}: {
  open: boolean;
  wallet: Pick<WalletRow, 'id' | 'name' | 'icon'> | null;
  /** Why it did not connect; empty while the wallet still has the request. */
  error: string;
  onRetry: () => void;
  /** Back to the list of wallets. */
  onOther: () => void;
  onClose: () => void;
}) {
  // The dialog keeps its logo and name while it leaves.
  const [shown, setShown] = useState(wallet);
  if (wallet && wallet !== shown) setShown(wallet);
  const title = `Connect to ${shown?.name ?? 'your wallet'}`;
  const failed = !!error;
  return (
    <Overlay open={open} onClose={onClose} label={title} desktop="modal" className="cwait">
      {shown && (
        <AutoHeight>
          <div className="cwait__body">
            <button type="button" className="cwait__close" aria-label="Close" onClick={onClose}>
              <CloseLinear size={20} aria-hidden="true" />
            </button>
            <span className="cwait__mark" data-waiting={failed ? undefined : ''}>
              <WalletMark row={shown} size={48} />
            </span>
            <h2 className="cwait__title">{title}</h2>
            <Swap k={failed ? 'failed' : 'waiting'} as="div" className="cwait__text" y={4}>
              {failed ? (
                <p role="alert">{error}</p>
              ) : (
                <p role="status">Complete connection in your wallet</p>
              )}
            </Swap>
            <FadeRow show={failed} className="cwait__acts">
              <button type="button" className="act" onClick={onOther}>
                Other wallets
              </button>
              <button type="button" className="act act--primary" onClick={onRetry}>
                Try again
              </button>
            </FadeRow>
          </div>
        </AutoHeight>
      )}
    </Overlay>
  );
}
