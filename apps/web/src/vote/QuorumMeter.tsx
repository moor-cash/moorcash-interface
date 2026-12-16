import { m } from 'motion/react';

import { Swap } from '../components/Presence';
import { pctText } from '../lib/governance';
import { SPRING } from '../lib/motion';

/**
 * Votes cast against the quorum. The track runs a quarter past the quorum, so the tick that marks it sits inside the
 * bar and a proposal well past quorum still reads as past it.
 */
export function QuorumMeter({ cast, quorum }: { cast: bigint; quorum: bigint }) {
  const scale = quorum > 0n ? (quorum * 5n) / 4n : 1n;
  const top = cast > scale ? cast : scale;
  const fill = Number((cast * 10_000n) / top) / 100;
  const tick = Number((quorum * 10_000n) / top) / 100;
  const reached = cast >= quorum;
  const text = reached ? 'Quorum reached' : `${pctText(cast, quorum)}% of the quorum reached`;
  return (
    <div className="vquorum">
      <div className="vquorum__track" aria-hidden="true">
        <m.span
          className="vquorum__fill"
          data-reached={reached || undefined}
          initial={{ width: '0%' }}
          animate={{ width: `${fill}%` }}
          transition={SPRING.soft}
        />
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
