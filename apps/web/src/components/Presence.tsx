import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { AnimatePresence, m, PresenceContext, usePresence, type Transition } from 'motion/react';
import { DURATION, EASE_OUT, prefersReducedMotion } from '../lib/motion';
import { useSizeFollow } from '../lib/hooks';

/**
 * Small presence helpers shared by the app, so every swap of content, every row that comes and goes and every
 * label change moves the same way. MotionConfig reducedMotion="user" (App.tsx) already drops the movement and keeps
 * the fades for anyone who asked for less motion. Reveal, FadeRow and Pop run in CSS (index.css, "Presence helpers"),
 * where the global reduced-motion rule covers them; the size followers check for it themselves.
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
type Phase = 'still' | 'enter' | 'shown' | 'leave';

/**
 * The CSS side of a presence: AnimatePresence only keeps the leaving copy mounted (no layout measuring, no per-frame
 * JS), while the stylesheet runs the motion off `data-phase`. Content present on the first paint is marked `still`
 * so it does not animate in, matching AnimatePresence's initial={false}.
 */
function usePhase(enterMs: number, exitMs: number): Phase {
  const [present, safeToRemove] = usePresence();
  const ctx = useContext(PresenceContext);
  const [entered, setEntered] = useState(() => ctx?.initial === false);
  const [first] = useState(entered);

  useEffect(() => {
    if (!present) {
      const t = window.setTimeout(() => safeToRemove?.(), exitMs);
      return () => clearTimeout(t);
    }
    if (entered) return;
    // Only clears the clip once the block has grown; the content itself never re-renders for it.
    const t = window.setTimeout(() => setEntered(true), enterMs);
    return () => clearTimeout(t);
  }, [present, safeToRemove, entered, enterMs, exitMs]);

  if (!present) return 'leave';
  if (first) return 'still';
  return entered ? 'shown' : 'enter';
}

const REVEAL_ENTER_MS = 200;
const REVEAL_EXIT_MS = 200;

/**
 * Shows and hides a block by growing its height from zero, so whatever sits below slides instead of jumping.
 * Overflow is clipped only while it moves, so focus rings are never cut at rest. The height runs as a CSS
 * grid-template-rows transition (0fr to 1fr), so no frame of it costs a React render or a layout read.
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
  return (
    <AnimatePresence initial={false}>
      {show && (
        <RevealBlock className={className} as={as} gap={gap}>
          {children}
        </RevealBlock>
      )}
    </AnimatePresence>
  );
}

function RevealBlock({
  children,
  className,
  as,
  gap,
}: {
  children: ReactNode;
  className: string | undefined;
  as: 'div' | 'li';
  gap: number;
}) {
  const phase = usePhase(REVEAL_ENTER_MS, REVEAL_EXIT_MS);
  const Tag = as;
  return (
    <Tag
      className={className ? `reveal ${className}` : 'reveal'}
      data-phase={phase}
      style={gap ? ({ '--reveal-gap': `${-gap}px` } as CSSProperties) : undefined}
    >
      <div className="reveal__in">{children}</div>
    </Tag>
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
      {show && <FadeRowBlock className={className}>{children}</FadeRowBlock>}
    </AnimatePresence>
  );
}

function FadeRowBlock({
  children,
  className,
}: {
  children: ReactNode;
  className: string | undefined;
}) {
  const phase = usePhase(200, 120);
  return (
    <div className={className ? `fade-row ${className}` : 'fade-row'} data-phase={phase}>
      {children}
    </div>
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
  return (
    <AnimatePresence initial={false}>
      {show && (
        <PopBlock className={className} as={as}>
          {children}
        </PopBlock>
      )}
    </AnimatePresence>
  );
}

function PopBlock({
  children,
  className,
  as,
}: {
  children: ReactNode;
  className: string | undefined;
  as: 'span' | 'div';
}) {
  const phase = usePhase(120, 100);
  const Tag = as;
  return (
    <Tag className={className ? `pop ${className}` : 'pop'} data-phase={phase}>
      {children}
    </Tag>
  );
}

/**
 * Follows its content's width with a short ease, for pills whose label changes length. The content is measured at
 * its natural width, so a crossfade inside it never stretches or squeezes the text. The width runs as one Web
 * Animation from the old size to the new, started from the resize observer, so no React render takes part in it.
 */
export function AutoWidth({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useSizeFollow(outer, inner, 'width');
  return (
    <span
      ref={outer}
      className={className}
      style={{ display: 'inline-flex', position: 'relative' }}
    >
      <span ref={inner} className="autow__inner">
        {children}
      </span>
    </span>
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

const thumbs = new Map<string, { root: Element; x: number; y: number; w: number; h: number }>();

/**
 * The marker of a segmented control or tab row (the grey tab pill, a theme switch's thumb). It mounts inside the
 * chosen option and slides over from where the group's last thumb stood, as one Web Animation on translate and
 * size. Motion's layoutId did the same by measuring every projected element on each change. Here the reads wait for
 * the resize observer's first call, which comes after the browser has laid the frame out anyway and before it
 * paints, so they never force a layout of their own. The first thumb of a group, a keyboard move and reduced motion
 * land at once.
 */
export function SlideThumb({
  group,
  className,
  duration = DURATION.med,
}: {
  group: string;
  className: string;
  /** Seconds the slide takes; defaults to the base 200 ms. */
  duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let placed = false;
    const ro = new ResizeObserver(() => {
      const host = el.parentElement;
      const root = host?.offsetParent ?? host?.parentElement;
      // A later call while the slide runs would record its own frames as the resting place.
      if (!host || !root || (placed && el.getAnimations?.().length)) return;
      // Offsets ignore transforms, so a tab still easing back from its press scale does not skew the start.
      let x = 0;
      let y = 0;
      for (let n: Element | null = el; n instanceof HTMLElement && n !== root; n = n.offsetParent) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      const now = { root, x, y, w: el.offsetWidth, h: el.offsetHeight };
      const prev = thumbs.get(group);
      thumbs.set(group, now);
      if (placed) return;
      placed = true;
      if (!prev || prev.root !== root || prefersReducedMotion() || typeof el.animate !== 'function')
        return;
      if (host.matches(':focus-visible')) return;
      if (prev.x === x && prev.y === y && prev.w === now.w && prev.h === now.h) return;
      el.animate(
        [
          {
            translate: `${prev.x - x}px ${prev.y - y}px`,
            width: `${prev.w}px`,
            height: `${prev.h}px`,
          },
          { translate: '0px 0px', width: `${now.w}px`, height: `${now.h}px` },
        ],
        { duration: duration * 1000, easing: `cubic-bezier(${EASE_OUT.join(', ')})` },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [group, duration]);
  return <span ref={ref} className={className} aria-hidden="true" />;
}
