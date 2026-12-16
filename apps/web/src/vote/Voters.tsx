import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { AutoHeight } from '../components/AutoHeight';
import { Swap } from '../components/Presence';
import { amountText, type TokenInfo, type Voter } from '../lib/governance';
import { rowVariants, SPRING } from '../lib/motion';
import { VoterName } from './names';

const PAGE = 20;

/** Who voted, from each voter's latest VoteCast. Votes are public and tied to the wallet that cast them. */
export function Voters({ voters, token }: { voters: readonly Voter[]; token: TokenInfo }) {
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
                      <VoterName address={v.voter} />
                      <span>
                        {amountText(v.votes, token.decimals)} {token.symbol}
                      </span>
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
