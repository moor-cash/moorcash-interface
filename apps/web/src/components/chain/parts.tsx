import { copyText } from '../../lib/copy';
import { useEffect, useState, type ReactNode } from 'react';
import { CopyLinear, SquareArrowRightUpLinear } from '../icons';

import { Mark } from '../Mark';
import { AutoWidth, Reveal, Swap } from '../Presence';
import { RunMark } from '../RunMark';
import { StepList } from '../StepList';
import { shortHex } from '../../lib/address';
import { explorerAddress } from '../../lib/governance';
import { useFlash } from '../../lib/hooks';
import type { ChainId } from '../../lib/market';
import { txSteps, type Tx, type TxPhase } from './useTx';

/** A short address with copy and, where the chain has one, an explorer link. */
export function Addr({ address, chain }: { address: string; chain: ChainId }) {
  const [copied, flash] = useFlash('');
  const href = explorerAddress(chain, address);
  return (
    <span className="vaddr">
      <code title={address}>{shortHex(address)}</code>
      <button
        type="button"
        className="vaddr__btn"
        aria-label={copied ? 'Copied' : `Copy ${address}`}
        onClick={() => {
          void copyText(address).then((ok) => ok && flash('yes', 1400));
        }}
      >
        <Swap k={copied ? 'done' : 'copy'} y={0} scale={0.7}>
          {copied ? <Mark tone="ok" size={16} /> : <CopyLinear size={16} aria-hidden="true" />}
        </Swap>
      </button>
      {href && (
        <a
          className="vaddr__btn"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="View on the explorer"
        >
          <SquareArrowRightUpLinear size={16} aria-hidden="true" />
        </a>
      )}
    </span>
  );
}

/** How long the green check stays on the button before it settles on the done label. */
const DONE_MS = 3000;

/**
 * The main button of a transaction. While it runs it shows only a spinner over its hidden label, so it keeps its
 * width; when it lands the spinner closes into a check on green, then settles on the `done` label. The steps go in
 * a TxSteps list under it.
 */
export function TxButton({
  phase,
  idle,
  done,
  disabled,
  onClick,
  tone = 'accent',
  wide = false,
}: {
  phase: TxPhase;
  idle: string;
  done: string;
  disabled?: boolean;
  onClick: () => void;
  tone?: 'accent' | 'quiet' | 'primary';
  wide?: boolean;
}) {
  const busy = phase === 'wallet' || phase === 'sending';
  const [settled, setSettled] = useState(false);
  const [seen, setSeen] = useState(phase);
  if (seen !== phase) {
    setSeen(phase);
    setSettled(false);
  }
  useEffect(() => {
    if (phase !== 'done') return;
    const t = window.setTimeout(() => setSettled(true), DONE_MS);
    return () => window.clearTimeout(t);
  }, [phase]);
  const checked = phase === 'done' && !settled;
  // The label under the check stays the action's, so nothing new flashes in if the form moves on right after.
  const label = phase === 'done' && settled ? done : idle;
  const run = busy || checked;
  return (
    <button
      type="button"
      className={`act act--sm act--${tone} vbtn${wide ? ' vbtn--wide' : ''}${busy ? ' act--run is-busy' : ''}${checked ? ' act--run act--done' : ''}`}
      disabled={disabled || busy || phase === 'done'}
      aria-busy={busy || undefined}
      aria-label={busy ? 'Working' : checked ? done : undefined}
      onClick={onClick}
    >
      <span className="vbtn__run">
        <AutoWidth className={run ? 'vbtn__label is-hidden' : 'vbtn__label'}>
          <Swap k={label} y={3} enter={0.14} exit={0.1}>
            <span className="vbtn__text">{label}</span>
          </Swap>
        </AutoWidth>
        {run && <RunMark state={busy ? 'running' : 'done'} size={20} />}
      </span>
    </button>
  );
}

/** The steps of one transaction, or of an allowance and the action after it, listed under their button. */
export function TxSteps({ txs }: { txs: Tx[] }) {
  const { steps, state } = txSteps(...txs);
  return <StepList steps={steps} state={state} className="vsteps" />;
}

export function ErrorLine({ text }: { text: string }) {
  return (
    <Reveal show={!!text}>
      <p className="verr" role="alert">
        {text}
      </p>
    </Reveal>
  );
}

export function Card({
  title,
  children,
  className,
}: {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`vcard${className ? ` ${className}` : ''}`}>
      {title && <h2 className="vcard__title">{title}</h2>}
      {children}
    </section>
  );
}

/** A plain grey chip for notes such as the pre-launch states; `example` draws the dashed outline of anything made up. */
export function NoteChip({
  children,
  tone = 'none',
}: {
  children: string;
  tone?: 'none' | 'example';
}) {
  return (
    <span className="vchip" data-tone={tone}>
      <Swap k={children} y={3}>
        {children}
      </Swap>
    </span>
  );
}
