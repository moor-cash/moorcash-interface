import type { ReactNode } from 'react';
import { ArrowSquareOut, Check, Copy } from '@phosphor-icons/react';

import { AutoWidth, Reveal, Swap } from '../Presence';
import { shortHex } from '../../lib/address';
import { explorerAddress } from '../../lib/governance';
import { useFlash } from '../../lib/hooks';
import type { ChainId } from '../../lib/market';
import type { TxPhase } from './useTx';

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
          void navigator.clipboard?.writeText(address);
          flash('yes', 1400);
        }}
      >
        <Swap k={copied ? 'done' : 'copy'} y={0} scale={0.7}>
          {copied ? (
            <Check size={14} weight="bold" className="ic--ok" aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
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
          <ArrowSquareOut size={14} aria-hidden="true" />
        </a>
      )}
    </span>
  );
}

/** The main button of a transaction: its label crossfades through each step and its width follows the label. */
export function TxButton({
  phase,
  idle,
  confirming = 'Confirm in your wallet',
  sending,
  done,
  disabled,
  onClick,
  tone = 'accent',
  wide = false,
}: {
  phase: TxPhase;
  idle: string;
  /** The wallet step's label; an example with no wallet names that step differently. */
  confirming?: string | undefined;
  sending: string;
  done: string;
  disabled?: boolean;
  onClick: () => void;
  tone?: 'accent' | 'quiet' | 'primary';
  wide?: boolean;
}) {
  const busy = phase === 'wallet' || phase === 'sending';
  const label =
    phase === 'wallet'
      ? confirming
      : phase === 'sending'
        ? sending
        : phase === 'done'
          ? done
          : idle;
  return (
    <button
      type="button"
      className={`act act--sm act--${tone} vbtn${wide ? ' vbtn--wide' : ''}${busy ? ' is-busy' : ''}`}
      disabled={disabled || busy || phase === 'done'}
      aria-busy={busy || undefined}
      onClick={onClick}
    >
      <AutoWidth className="vbtn__label">
        <Swap k={label} y={3} enter={0.14} exit={0.1}>
          <span className="vbtn__text">
            {busy && <span className="spin" aria-hidden="true" />}
            {phase === 'done' && (
              <Check size={16} weight="bold" className="ic--ok" aria-hidden="true" />
            )}
            {label}
          </span>
        </Swap>
      </AutoWidth>
    </button>
  );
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
  title?: string;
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

/** A plain grey chip for notes such as the pre-launch states. */
export function NoteChip({ children }: { children: string }) {
  return (
    <span className="vchip" data-tone="none">
      <Swap k={children} y={3}>
        {children}
      </Swap>
    </span>
  );
}
