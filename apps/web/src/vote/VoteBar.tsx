import { m } from 'motion/react';

import { SPRING } from '../lib/motion';

const share = (part: bigint, whole: bigint) =>
  whole > 0n ? Number((part * 10_000n) / whole) / 10_000 : 0;

/**
 * For and Against as one split bar. Each side is a full-width layer scaled from its own end (For from the left,
 * Against from the right), so a new tally moves on the compositor and the two always meet at the For share.
 */
export function VoteBar({
  forVotes,
  againstVotes,
  size = 'full',
}: {
  forVotes: bigint;
  againstVotes: bigint;
  size?: 'full' | 'mini';
}) {
  const total = forVotes + againstVotes;
  return (
    <div className={`vbar vbar--${size}`} aria-hidden="true">
      <m.span
        className="vbar__for"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: share(forVotes, total) }}
        transition={SPRING.soft}
      />
      <m.span
        className="vbar__against"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: share(againstVotes, total) }}
        transition={SPRING.soft}
      />
    </div>
  );
}
