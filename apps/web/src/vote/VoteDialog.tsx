import { memo, useEffect, useId, useState } from 'react';
import { m } from 'motion/react';
import { CloseLinear } from '../components/icons';

import { AutoHeight } from '../components/AutoHeight';
import { Mark } from '../components/Mark';
import { Overlay } from '../components/Overlay';
import { Swap } from '../components/Presence';
import {
  amountText,
  commentBytes,
  forVotesOpen,
  LAST_WORD,
  MAX_COMMENT_BYTES,
  type ProposalData,
  type TokenInfo,
} from '../lib/governance';
import { useNow } from '../components/chain/useNow';
import { utcDateTimeText } from './time';
import { SPRING, usePhone } from '../lib/motion';
import { useTx } from './useTx';
import { CHECK_HOLD_MS, DEMO_STAGES } from '../components/chain/useTx';
import type { GovActions } from './useGovernance';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';

/** For or Against with every token you have locked; a second vote replaces the first. */
export const VoteDialog = memo(function VoteDialog({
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
  const id = useId();
  const [choice, setChoice] = useState<boolean | null>(null);
  const [comment, setComment] = useState('');
  const tx = useTx();
  const words = comment.trim();
  const bytes = commentBytes(words);
  const tooLong = bytes > MAX_COMMENT_BYTES;
  const amount = (v: bigint) => `${amountText(v, token.decimals)} ${token.symbol}`;
  const [done, setDone] = useState(false);
  if (done && tx.phase !== 'done') setDone(false);
  useEffect(() => {
    if (tx.phase !== 'done') return;
    const t = window.setTimeout(() => setDone(true), CHECK_HOLD_MS);
    return () => window.clearTimeout(t);
  }, [tx.phase]);
  // A phone sheet already sizes itself to its content; an eased height inside it would only add layout work.
  const phone = usePhone();
  const forOpen = forVotesOpen(proposal, useNow());
  const heading = demo ? 'Vote on the example' : `Vote on proposal ${proposal.id}`;

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={heading}
      desktop="modal"
      className="vdlg vdlg--vote"
    >
      <AutoHeight off={phone}>
        <div className="vdlg__body">
          <header className="vdlg__head">
            <h2>{heading}</h2>
            <button type="button" className="vdlg__close" aria-label="Close" onClick={onClose}>
              <CloseLinear size={20} aria-hidden="true" />
            </button>
          </header>
          <Swap k={done ? 'done' : 'form'} as="div" y={6}>
            {done ? (
              <div className="vdlg__done" role="status">
                <Mark tone="ok" chip={48} />
                {demo ? (
                  <p>
                    In a live vote this would send your vote: {choice ? 'For' : 'Against'} with{' '}
                    {amount(locked)}
                    {words && ', with your comment'}. Nothing was sent.
                  </p>
                ) : (
                  <p>
                    Vote counted: {choice ? 'For' : 'Against'} with {amount(locked)}
                    {words && ', with your comment'}.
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
                  {/* One thumb that slides on a transform, so picking a side never measures layout inside the sheet. */}
                  {choice !== null && (
                    <span className="vseg__track" aria-hidden="true">
                      <m.span
                        className="vseg__slot"
                        initial={false}
                        animate={{ x: choice ? '0%' : '100%' }}
                        transition={SPRING.snappy}
                      >
                        <span className="vseg__thumb" />
                      </m.span>
                    </span>
                  )}
                  {([true, false] as const).map((support) => (
                    <button
                      key={String(support)}
                      type="button"
                      role="radio"
                      aria-checked={choice === support}
                      className="vseg__opt"
                      data-side={support ? 'for' : 'against'}
                      disabled={tx.busy || tx.phase === 'done' || (support && !forOpen)}
                      onClick={() => setChoice(support)}
                    >
                      <span className="vseg__label">{support ? 'For' : 'Against'}</span>
                    </button>
                  ))}
                </div>
                <label className="vfield" htmlFor={`${id}-comment`}>
                  <span className="vfield__label">
                    Comment (optional)
                    <span className="vfield__count" data-over={tooLong || undefined}>
                      {bytes}/{MAX_COMMENT_BYTES} bytes
                    </span>
                  </span>
                  <textarea
                    id={`${id}-comment`}
                    className="vfield__area"
                    rows={3}
                    placeholder="Why you voted this way. Public and permanent."
                    value={comment}
                    disabled={tx.busy || tx.phase === 'done'}
                    aria-invalid={tooLong || undefined}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </label>
                <p className="vdlg__row">
                  Your voting power
                  <strong>{amount(locked)}</strong>
                </p>
                {demo && (
                  <p className="vdlg__demo">
                    <Mark tone="info" chip={24} />
                    <span>Example only. Nothing is sent and no wallet opens.</span>
                  </p>
                )}
                <ul className="vdlg__notes">
                  <li>Your vote uses all the Moor you have locked right now.</li>
                  <li>
                    {forOpen
                      ? `Votes for close on ${utcDateTimeText(proposal.voteEnd - LAST_WORD)}, 12 hours before votes against.`
                      : 'Votes for have closed. Votes against are taken until voting ends.'}
                  </li>
                  <li>
                    Those tokens stay locked until {utcDateTimeText(proposal.executableAt)}, whether
                    or not the proposal passes.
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
                    tooLong
                      ? 'Shorten your comment'
                      : choice === null
                        ? 'Pick For or Against'
                        : choice
                          ? 'Vote for'
                          : 'Vote against'
                  }
                  done={demo ? 'Nothing sent' : 'Vote counted'}
                  disabled={choice === null || tooLong || (choice && !forOpen)}
                  onClick={() => {
                    if (choice !== null && !tooLong)
                      void tx.run(
                        (s) => actions.vote(proposal.id, choice, words, s),
                        demo ? DEMO_STAGES : undefined,
                      );
                  }}
                />
                <ErrorLine text={tx.error} />
                <TxSteps txs={[tx]} />
              </div>
            )}
          </Swap>
        </div>
      </AutoHeight>
    </Overlay>
  );
});
