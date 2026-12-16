import { m } from 'motion/react';

import { SPRING } from '../lib/motion';

const pct = (part: bigint, whole: bigint) =>
  whole > 0n ? Number((part * 10_000n) / whole) / 100 : 0;

/** For and Against as one split bar; both widths grow from zero on first view and spring to each new tally. */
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
        initial={{ width: '0%' }}
        animate={{ width: `${pct(forVotes, total)}%` }}
        transition={SPRING.soft}
      />
      <m.span
        className="vbar__against"
        initial={{ width: '0%' }}
        animate={{ width: `${pct(againstVotes, total)}%` }}
        transition={SPRING.soft}
      />
    </div>
  );
}
