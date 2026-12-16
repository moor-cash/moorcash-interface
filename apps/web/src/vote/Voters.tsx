import { useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { AutoHeight } from '../components/AutoHeight';
import { Reveal, Swap } from '../components/Presence';
import {
  amountText,
  commentsByVoter,
  dateTimeText,
  type TokenInfo,
  type VoteComment,
  type Voter,
} from '../lib/governance';
import { rowVariants, SPRING } from '../lib/motion';
import { VoterName } from './names';

const PAGE = 20;

/** One comment as plain text: React escapes it, and nothing in it is read as markup or a link. */
function CommentItem({ c, current }: { c: VoteComment; current: boolean | null }) {
  const switched = c.support !== null && current !== null && c.support !== current;
  return (
    <li className="vcomment">
      <p className="vcomment__text">{c.text}</p>
      {(c.at !== null || switched) && (
        <p className="vcomment__meta">
          {c.at !== null && (
            <time dateTime={new Date(c.at * 1000).toISOString()}>{dateTimeText(c.at)}</time>
          )}
          {c.at !== null && switched && ' · '}
          {switched && `voted ${c.support ? 'For' : 'Against'} then`}
        </p>
      )}
    </li>
  );
}

/** A voter's comments, newest first; the older ones fold away. */
export function VoterComments({
  comments,
  support,
}: {
  comments: readonly VoteComment[];
  support: boolean | null;
}) {
  const [open, setOpen] = useState(false);
  const [latest, ...older] = comments;
  if (!latest) return null;
  return (
    <div className="vcomments">
      <ul className="vcomments__list">
        <CommentItem c={latest} current={support} />
      </ul>
      {older.length > 0 && (
        <>
          <button
            type="button"
            className="vlinkbtn vcomments__more"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open
              ? 'Hide earlier comments'
              : `${older.length} earlier comment${older.length === 1 ? '' : 's'}`}
          </button>
          <Reveal show={open}>
            <ul className="vcomments__list">
              {older.map((c) => (
                <CommentItem key={`${c.blockNumber}:${c.logIndex}`} c={c} current={support} />
              ))}
            </ul>
          </Reveal>
        </>
      )}
    </div>
  );
}

/** Who voted, from each voter's latest VoteCast, with any comments they left. Votes are public and tied to the wallet that cast them. */
export function Voters({
  voters,
  comments,
  token,
}: {
  voters: readonly Voter[];
  comments: readonly VoteComment[];
  token: TokenInfo;
}) {
  const byVoter = useMemo(() => commentsByVoter(comments), [comments]);
  const [side, setSide] = useState<'for' | 'against'>('for');
  const [shown, setShown] = useState(PAGE);
  const list = voters.filter((v) => v.support === (side === 'for'));
  const counts = {
    for: voters.filter((v) => v.support).length,
    against: voters.filter((v) => !v.support).length,
  };
  return (
    <section className="vvoters" aria-labelledby="vvoters-title">
      <h2 id="vvoters-title" className="vsection__title">
        Voters
      </h2>
      <div className="vtabs" role="tablist" aria-label="Voters">
        {(['for', 'against'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            id={`voters-${s}`}
            aria-selected={side === s}
            aria-controls="voters-list"
            className="vtabs__tab"
            onClick={() => {
              setSide(s);
              setShown(PAGE);
            }}
          >
            {s === 'for' ? 'For' : 'Against'}
            <span className="vtabs__count">{counts[s]}</span>
            {side === s && (
              <m.span
                className="vtabs__line"
                layoutId="voters-tab"
                transition={SPRING.snappy}
                aria-hidden="true"
              />
            )}
          </button>
        ))}
      </div>
      <div id="voters-list" role="tabpanel" aria-labelledby={`voters-${side}`}>
        <AutoHeight>
          <Swap k={side} as="div" y={4}>
            {list.length === 0 ? (
              <p className="vvoters__empty">No votes yet.</p>
            ) : (
              <ul className="vvoters__list">
                <AnimatePresence initial={false}>
                  {list.slice(0, shown).map((v, i) => (
                    <m.li
                      key={v.voter}
                      className="vvoters__row"
                      layout="position"
                      custom={i}
                      variants={rowVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                    >
                      <div className="vvoters__line">
                        <VoterName address={v.voter} />
                        <span>
                          {amountText(v.votes, token.decimals)} {token.symbol}
                        </span>
                      </div>
                      <VoterComments
                        comments={byVoter.get(v.voter.toLowerCase()) ?? []}
                        support={v.support}
                      />
                    </m.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </Swap>
        </AutoHeight>
        {list.length > shown && (
          <button
            type="button"
            className="vlinkbtn vvoters__more"
            onClick={() => setShown(shown + PAGE)}
          >
            Show more
          </button>
        )}
      </div>
    </section>
  );
}
