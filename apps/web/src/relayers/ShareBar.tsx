import { m } from 'motion/react';

import { DURATION, EASE_OUT, useReducedMotion } from '../lib/motion';

/** A thin bar for a relayer's chance of being picked: it grows from empty on first paint, then eases to each new value. */
export function ShareBar({ share, wide = false }: { share: number; wide?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <span className={`rl-bar${wide ? ' rl-bar--wide' : ''}`} aria-hidden="true">
      <m.span
        className="rl-bar__fill"
        initial={reduce ? false : { scaleX: 0 }}
        animate={{ scaleX: Math.min(Math.max(share, 0), 1) }}
        transition={reduce ? { duration: 0 } : { duration: DURATION.slow, ease: EASE_OUT }}
      />
    </span>
  );
}
