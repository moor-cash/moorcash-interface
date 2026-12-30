import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus, useExit } from '../lib/hooks';
import { fmt, type Symbol } from '../lib/market';

type Props = {
  /** What the fee is paid in: the chain's coin, or the token it comes out of. */
  unit: Symbol;
  /** The fee the user accepted for this transaction, per transaction. */
  previousFee: number;
  newFee: number;
  /** Short address of the relayer that would charge the new fee. */
  relayer: string;
  onContinue: () => void;
  onCancel: () => void;
};

/**
 * Asked when a transaction goes on at a higher fee than the one accepted: the relayer failed and the next in the drawn
 * order charges more, or gas has risen and the same one asks for more (ADR-0029 S2, RelayClient's confirmFeeIncrease).
 * The wallet goes on only after a yes; an equal or lower fee never asks.
 */
export function FeeIncrease({ unit, previousFee, newFee, relayer, onContinue, onCancel }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogFocus(panel);
  const [leaving, leave] = useExit(onCancel);
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  // Escape stops here the same way the button does, with the same short exit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') leaveRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return createPortal(
    <div
      className="sheet sheet--ask"
      role="presentation"
      data-leaving={leaving || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leave();
      }}
      // Asked from inside another dialog, the key would reach that one before the document.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        leave();
      }}
    >
      <div
        className="sheet__panel"
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="fee-up-title"
        aria-describedby="fee-up-text"
      >
        <header className="sheet__head">
          <h2 id="fee-up-title">Sending this now costs more</h2>
        </header>
        <p className="sheet__lead" id="fee-up-text">
          The fee you accepted no longer gets it sent. Either gas went up, or the next relayer in
          line charges more.
        </p>
        <dl className="sheet__rows">
          <div>
            <dt>Fee you accepted</dt>
            <dd>
              {fmt(previousFee, 6)} {unit}
            </dd>
          </div>
          <div className="is-strong">
            <dt>New fee</dt>
            <dd>
              {fmt(newFee, 6)} {unit}
            </dd>
          </div>
          <div>
            <dt>Relayer</dt>
            <dd className="mono">{relayer}</dd>
          </div>
        </dl>
        <button type="button" className="act act--primary" onClick={onContinue}>
          Pay {fmt(newFee, 6)} {unit} and continue
        </button>
        <button type="button" className="act act--quiet" onClick={leave} autoFocus>
          Stop here
        </button>
        <p className="sheet__gas">If you stop, nobody else is asked to send it.</p>
      </div>
    </div>,
    document.body,
  );
}
