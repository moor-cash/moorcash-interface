import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, m, PresenceContext, type Transition } from 'motion/react';
import { DURATION, EASE_OUT, EASE_QUICK, useReducedMotion } from '../lib/motion';

/**
 * Small presence helpers shared by the app, so every swap of content, every row that comes and goes and every
 * label change moves the same way. MotionConfig reducedMotion="user" (App.tsx) already drops the movement and keeps
 * the fades for anyone who asked for less motion; the height animations below check for it themselves, since height
 * is not a transform.
 */

const enterT = (duration: number): Transition => ({ duration, ease: EASE_OUT });

type SwapProps = {
  /** Changing the key crossfades the old content out and the new content in. */
  k: string | number;
  children: ReactNode;
  className?: string | undefined;
  as?: 'span' | 'div';
  /** Pixels the new content rises from; the old one leaves the other way. Negative reverses the direction. */
  y?: number;
  x?: number;
  /** Starting scale of the new content, for logos and badges. */
  scale?: number;
  enter?: number;
  exit?: number;
  /** Keep the first paint still; set to true when the content itself is new on screen. */
  initial?: boolean;
};

/**
 * Crossfades content keyed by `k`. The leaving copy is popped out of the flow at once, so the box takes the new
 * content's size straight away and AutoHeight (or a width transition) eases it there.
 */
export function Swap({
  k,
  children,
  className,
  as = 'span',
  y = 4,
  x = 0,
  scale = 1,
  enter = DURATION.med,
  exit = 0.12,
  initial = false,
}: SwapProps) {
  const M = as === 'div' ? m.div : m.span;
  return (
    <AnimatePresence mode="popLayout" initial={initial} custom={{ x, y, scale, exit }}>
      <M
        key={k}
        className={className ? `swap ${className}` : 'swap'}
        custom={{ x, y, scale, exit }}
        variants={swapVariants}
        initial="from"
        animate="shown"
        exit="gone"
        transition={enterT(enter)}
      >
        {children}
      </M>
    </AnimatePresence>
  );
}

type Dir = { x: number; y: number; scale: number; exit: number };
const swapVariants = {
  from: ({ x, y, scale }: Dir) => ({ opacity: 0, x, y, scale }),
  shown: { opacity: 1, x: 0, y: 0, scale: 1 },
  gone: ({ x, y, scale, exit }: Dir) => ({
    opacity: 0,
    x: -x,
    y: -y,
    scale,
    transition: enterT(exit),
  }),
};

/**
 * Shows and hides a block by growing its height from zero, so whatever sits below slides instead of jumping.
 * Overflow is clipped only while it moves, so focus rings are never cut at rest.
 */
export function Reveal({
  show,
  children,
  className,
  as = 'div',
  gap = 0,
}: {
  show: boolean;
  children: ReactNode;
  className?: string | undefined;
  as?: 'div' | 'li';
  /** The parent's row gap, pulled back while the block is closed so the gap grows with it instead of jumping. */
  gap?: number;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement & HTMLLIElement>(null);
  const M = as === 'li' ? m.li : m.div;
  // Height runs on Uniswap's quick curve both ways, as their HeightAnimator does.
  const height: Transition = reduced
    ? { duration: 0 }
    : { duration: DURATION.med, ease: EASE_QUICK };
  // Under reduced motion the height snaps once the fade is over, rather than while the text is still visible.
  const closeT: Transition = reduced ? { duration: 0, delay: 0.12 } : height;
  return (
    <AnimatePresence initial={false}>
      {show && (
        <M
          className={className}
          // flow-root keeps the children's margins inside the measured height, so nothing shifts when clipping ends.
          style={{ display: 'flow-root' }}
          // clip, not hidden: a hidden box is a scroll container, so focusing an input inside it mid-open scrolls the
          // content up and leaves it cut off.
          initial={{ height: 0, marginTop: -gap, opacity: 0, overflow: 'clip' }}
          // Once open, hand the height back to the content, so a row that appears inside later (a gas nudge, a fee line)
          // grows the block instead of being clipped by the height measured at open.
          onAnimationComplete={(def) => {
            if (
              typeof def !== 'object' ||
              Array.isArray(def) ||
              !('height' in def) ||
              def.height !== 'auto'
            )
              return;
            const el = ref.current;
            if (el) {
              el.style.height = 'auto';
              el.style.overflow = 'visible';
            }
          }}
          ref={ref}
          animate={{
            height: 'auto',
            marginTop: 0,
            opacity: 1,
            transitionEnd: { overflow: 'visible' },
            transition: { height, marginTop: height, opacity: enterT(DURATION.med) },
          }}
          exit={{
            height: 0,
            marginTop: -gap,
            opacity: 0,
            overflow: 'clip',
            transition: {
              height: closeT,
              marginTop: closeT,
              opacity: enterT(0.12),
            },
          }}
        >
          {children}
        </M>
      )}
    </AnimatePresence>
  );
}

/**
 * Shows and hides a row with a short fade and lift, without animating its height. For rows inside sheets and
 * dialogs: the frame around them already follows its content, and a second height animation inside it makes both
 * measure layout on every frame.
 */
export function FadeRow({
  show,
  children,
  className,
}: {
  show: boolean;
  children: ReactNode;
  className?: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.div
          className={className}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0, transition: enterT(DURATION.med) }}
          exit={{ opacity: 0, transition: enterT(0.12) }}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** Fades and scales a small control (a clear button, a badge, a tool) in and out where it stands. */
export function Pop({
  show,
  children,
  className,
  as = 'span',
}: {
  show: boolean;
  children: ReactNode;
  className?: string | undefined;
  as?: 'span' | 'div';
}) {
  const M = as === 'div' ? m.div : m.span;
  return (
    <AnimatePresence initial={false}>
      {show && (
        <M
          className={className}
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1, transition: enterT(DURATION.fast) }}
          exit={{ opacity: 0, scale: 0.9, transition: enterT(0.1) }}
        >
          {children}
        </M>
      )}
    </AnimatePresence>
  );
}

/**
 * Follows its content's width with a short ease, for pills whose label changes length. The content is measured at
 * its natural width, so a crossfade inside it never stretches or squeezes the text.
 */
export function AutoWidth({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number | 'auto'>('auto');
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.borderBoxSize[0]?.inlineSize ?? el.offsetWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <m.span
      className={className}
      initial={false}
      animate={{ width }}
      transition={reduced ? { duration: 0 } : { type: 'spring', visualDuration: 0.22, bounce: 0 }}
      style={{ display: 'inline-flex', position: 'relative' }}
    >
      <span ref={inner} className="autow__inner">
        {children}
      </span>
    </m.span>
  );
}

/**
 * Goes just inside a keyed child of an AnimatePresence with initial={false}. Motion hands that "skip the entry"
 * flag to every descendant for as long as the child lives, so without this a quote, row or badge that appears
 * minutes later on a page you landed on directly would snap in instead of animating. The child's own fade still
 * runs: only what mounts inside it is freed.
 */
export function PresenceBoundary({ children }: { children: ReactNode }) {
  return <PresenceContext.Provider value={null}>{children}</PresenceContext.Provider>;
}
