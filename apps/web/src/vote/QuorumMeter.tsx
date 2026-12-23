import { m } from 'motion/react';

import { Swap } from '../components/Presence';
import { pctText } from '../lib/governance';
import { SPRING } from '../lib/motion';

/**
 * Votes for, measured against the quorum. The track runs a quarter past the quorum, so the tick that marks it sits inside the
 * bar and a proposal well past quorum still reads as past it.
 */
export function QuorumMeter({ votes, quorum }: { votes: bigint; quorum: bigint }) {
  const scale = quorum > 0n ? (quorum * 5n) / 4n : 1n;
  const top = votes > scale ? votes : scale;
  const fill = Number((votes * 10_000n) / top) / 10_000;
  const tick = Number((quorum * 10_000n) / top) / 100;
  const reached = votes >= quorum;
  const text = reached ? 'Quorum reached' : `${pctText(votes, quorum)}% of the quorum reached`;
  return (
    <div className="vquorum">
      <div className="vquorum__track" aria-hidden="true">
        {/* The fill scales on the compositor; the clip keeps the track's rounded ends while the tick hangs past it. */}
        <span className="vquorum__clip">
          <m.span
            className="vquorum__fill"
            data-reached={reached || undefined}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: fill }}
            transition={SPRING.soft}
          />
        </span>
        <span className="vquorum__tick" style={{ left: `${tick}%` }}>
          <span className="vquorum__ticklabel">Quorum</span>
        </span>
      </div>
      <p className="vquorum__text">
        <Swap k={text}>{text}</Swap>
      </p>
    </div>
  );
}
