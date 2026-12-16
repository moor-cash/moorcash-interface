import { useState } from 'react';
import { m } from 'motion/react';
import { CheckCircle, X } from '@phosphor-icons/react';

import { AutoHeight } from '../components/AutoHeight';
import { Overlay } from '../components/Overlay';
import { Swap } from '../components/Presence';
import { amountText, dateTimeText, type ProposalData, type TokenInfo } from '../lib/governance';
import { SPRING } from '../lib/motion';
import { useTx } from './useTx';
import type { GovActions } from './useGovernance';
import { ErrorLine, TxButton } from '../components/chain/parts';

/** For or Against with every token you have locked; a second vote replaces the first. */
export function VoteDialog({
  open,
  onClose,
  proposal,
  token,
  locked,
  earlier,
  actions,
  demo = false,
}: {
  open: boolean;
  onClose: () => void;
  proposal: ProposalData;
  token: TokenInfo;
  locked: bigint;
  earlier: { support: boolean; votes: bigint } | null;
  actions: GovActions;
  /** The example proposal: same steps, but nothing reaches a wallet or the chain. */
  demo?: boolean;
}) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const tx = useTx();
  const amount = (v: bigint) => `${amountText(v, token.decimals)} ${token.symbol}`;
  const done = tx.phase === 'done';
  const heading = demo ? 'Vote on the example' : `Vote on proposal ${proposal.id}`;

  return (
    <Overlay open={open} onClose={onClose} label={heading} desktop="modal" className="vdlg">
      <AutoHeight spring>
        <div className="vdlg__body">
          <header className="vdlg__head">
            <h2>{heading}</h2>
            <button type="button" className="vdlg__close" aria-label="Close" onClick={onClose}>
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <Swap k={done ? 'done' : 'form'} as="div" y={6}>
            {done ? (
              <div className="vdlg__done" role="status">
                <CheckCircle size={40} weight="fill" aria-hidden="true" />
                {demo ? (
                  <p>
                    In a live vote this would send your vote: {choice ? 'For' : 'Against'} with{' '}
                    {amount(locked)}. Nothing was sent.
                  </p>
                ) : (
                  <p>
                    Vote counted: {choice ? 'For' : 'Against'} with {amount(locked)}.
                  </p>
                )}
                <button
                  type="button"
                  className="act act--sm act--quiet vbtn vbtn--wide"
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            ) : (
              <div className="vdlg__form">
                <div className="vseg" role="radiogroup" aria-label="Your vote">
                  {([true, false] as const).map((support) => (
                    <button
                      key={String(support)}
                      type="button"
                      role="radio"
                      aria-checked={choice === support}
                      className="vseg__opt"
                      data-side={support ? 'for' : 'against'}
                      disabled={tx.busy}
                      onClick={() => setChoice(support)}
                    >
                      {choice === support && (
                        <m.span
                          className="vseg__thumb"
                          layoutId="vote-choice"
                          transition={SPRING.snappy}
                          aria-hidden="true"
                        />
                      )}
                      <span className="vseg__label">{support ? 'For' : 'Against'}</span>
                    </button>
                  ))}
                </div>
                <p className="vdlg__row">
                  <span>Your voting power</span>
                  <strong>{amount(locked)}</strong>
                </p>
                {demo && (
                  <p className="vdlg__demo">
                    Example only. No wallet opens and nothing is sent; the button walks through the
                    same steps a real vote takes.
                  </p>
                )}
                <ul className="vdlg__notes">
                  <li>Your vote uses all the Moor you have locked right now.</li>
                  <li>
                    Those tokens stay locked until voting ends on {dateTimeText(proposal.voteEnd)}.
                  </li>
                  {earlier && (
                    <li>
                      This replaces your earlier vote ({earlier.support ? 'For' : 'Against'},{' '}
                      {amount(earlier.votes)}).
                    </li>
                  )}
                </ul>
                <TxButton
                  wide
                  phase={tx.phase}
                  idle={
                    choice === null ? 'Pick For or Against' : choice ? 'Vote for' : 'Vote against'
                  }
                  confirming={demo ? 'Wallet step, skipped' : undefined}
                  sending={demo ? 'Send step, nothing sent' : 'Sending vote…'}
                  done={demo ? 'Nothing sent' : 'Vote counted'}
                  disabled={choice === null}
                  onClick={() => {
                    if (choice !== null) void tx.run((s) => actions.vote(proposal.id, choice, s));
                  }}
                />
                <ErrorLine text={tx.error} />
              </div>
            )}
          </Swap>
        </div>
      </AutoHeight>
    </Overlay>
  );
}
