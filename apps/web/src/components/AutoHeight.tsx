import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { m } from 'motion/react';
import { DURATION, EASE_QUICK, SPRING, useReducedMotion } from '../lib/motion';

/**
 * Follows its content's height with a short ease instead of jumping, so switching tabs or opening an option grows
 * the card smoothly. Content is clipped only while the height is moving, so focus rings and the flip button's
 * ring are never cut off at rest.
 */
export function AutoHeight({
  children,
  className,
  spring = false,
  off = false,
}: {
  children: ReactNode;
  className?: string;
  /** Settle with the snappy spring instead of the ease, for dialogs whose frame already moves that way. */
  spring?: boolean;
  /** Render the content as it is, for frames that size themselves (a phone sheet). */
  off?: boolean;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');
  const [moving, setMoving] = useState(false);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const el = inner.current;
    if (off || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setHeight(entry.borderBoxSize[0]?.blockSize ?? el.offsetHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [off]);

  if (off) return children;
  return (
    <m.div
      className={className}
      initial={false}
      animate={{ height }}
      transition={
        reduced
          ? { duration: 0 }
          : spring
            ? SPRING.snappy
            : { duration: DURATION.med, ease: EASE_QUICK }
      }
      style={{ overflow: moving ? 'hidden' : 'visible' }}
      onAnimationStart={() => setMoving(true)}
      onAnimationComplete={() => setMoving(false)}
    >
      <div ref={inner} className="autoh__inner">
        {children}
      </div>
    </m.div>
  );
}
