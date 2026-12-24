import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { AnimatePresence, m, PresenceContext, usePresence } from 'motion/react';
import {
  cssEase,
  DURATION,
  exitTween,
  HoldSize,
  prefersReducedMotion,
  SLIDE_VIEW,
  tween,
  useFollowSize,
  useHoldSize,
} from '../lib/motion';

/**
 * Small presence helpers shared by the app, so every swap of content, every row that comes and goes and every
 * label change moves the same way. MotionConfig reducedMotion="user" (App.tsx) already drops the movement and keeps
 * the fades for anyone who asked for less motion. Reveal, FadeRow and Pop run in CSS (ux-motion-base.css), where the
 * global reduced-motion rule covers them; the size followers check for it themselves.
 */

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
  /** Seconds the new content takes to settle. */
  enter?: number;
  /** Seconds the old content takes to leave; keep it shorter than `enter`. */
  exit?: number;
  /** Keep the first paint still; set to true when the content itself is new on screen. */
  initial?: boolean;
  /** Pixels of blur on the crossfade, which melts one label into the next. Defaults to 2 for text, 0 for blocks. */
  blur?: number;
};

type Dir = { x: number; y: number; scale: number; exit: number; blur: number };

/**
 * Crossfades content keyed by `k`: the new copy settles on a spring, the old one leaves on a shorter tween the
 * other way. The leaving copy is popped out of the flow at once, so the box takes the new content's size straight
 * away and AutoHeight (or AutoWidth) eases it there. A key that changes again mid-swap retargets without a jump.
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
  blur,
}: SwapProps) {
  const M = as === 'div' ? m.div : m.span;
  const dir: Dir = { x, y, scale, exit, blur: blur ?? (as === 'span' ? 2 : 0) };
  const settle = Math.max(enter, 0.18);
  useHoldSize();
  return (
    <AnimatePresence mode="popLayout" initial={initial} custom={dir}>
      <M
        key={k}
        className={className ? `swap ${className}` : 'swap'}
        custom={dir}
        variants={swapVariants}
        initial="from"
        animate="shown"
        exit="gone"
        transition={{
          default: { type: 'spring', visualDuration: settle, bounce: 0 },
          opacity: tween(enter),
          filter: tween(enter),
        }}
      >
        {children}
      </M>
    </AnimatePresence>
  );
}

const blurOf = (px: number) => (px ? { filter: `blur(${px}px)` } : {});
const swapVariants = {
  from: ({ x, y, scale, blur }: Dir) => ({ opacity: 0, x, y, scale, ...blurOf(blur) }),
  shown: ({ blur }: Dir) => ({
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    // A resting filter would make the label a containing block and a layer of its own; drop it once settled.
    ...(blur ? { filter: 'blur(0px)', transitionEnd: { filter: 'none' } } : {}),
  }),
  gone: ({ x, y, scale, exit, blur }: Dir) => ({
    opacity: 0,
    x: -x,
    y: -y,
    scale,
    ...blurOf(blur),
    transition: exitTween(exit),
  }),
};

/**
 * Views that take turns in one frame, a dialog's steps or a menu and what it opens: the next slides in from the side it
 * lies on (`dir` is 1 onward, -1 back) while the one left behind fades under it. AutoHeight around them eases the frame.
 */
export function SlideViews({
  k,
  dir,
  children,
}: {
  k: string | number;
  dir: number;
  children: ReactNode;
}) {
  useHoldSize();
  return (
    <AnimatePresence mode="popLayout" initial={false} custom={dir}>
      <m.div
        key={k}
        custom={dir}
        variants={SLIDE_VIEW}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        <PresenceBoundary>{children}</PresenceBoundary>
      </m.div>
    </AnimatePresence>
  );
}

type Phase = 'still' | 'enter' | 'shown' | 'leave';

/**
 * The CSS side of a presence: AnimatePresence only keeps the leaving copy mounted (no layout measuring, no per-frame
 * JS), while the stylesheet runs the motion off `data-phase`. Content present on the first paint is marked `still`
 * so it does not animate in, matching AnimatePresence's initial={false}. CSS transitions reverse from wherever they
 * are, so a block shown again mid-exit turns around smoothly.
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

// Each matches the longest transition of its phase in ux-motion-base.css (--d-move, --d-base, --d-exit, --d-fast).
const ms = (s: number) => Math.round(s * 1000);
const REVEAL_ENTER_MS = ms(DURATION.move);
const REVEAL_EXIT_MS = ms(DURATION.med);
const FADE_ROW_ENTER_MS = ms(DURATION.med);
const FADE_ROW_EXIT_MS = ms(DURATION.exit);
const POP_ENTER_MS = ms(DURATION.med);
const POP_EXIT_MS = ms(DURATION.fast);

/**
 * Shows and hides a block by growing its height from zero on a spring curve, so whatever sits below slides instead
 * of jumping, while the content drifts down into place. Overflow is clipped only while it moves, so focus rings are
 * never cut at rest. The height runs as a CSS grid-template-rows transition (0fr to 1fr), so no frame of it costs a
 * React render or a layout read.
 */
export function Reveal({
  show,
  children,
  className,
  as = 'div',
}: {
  show: boolean;
  children: ReactNode;
  className?: string | undefined;
  as?: 'div' | 'li';
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <RevealBlock className={className} as={as}>
          {children}
        </RevealBlock>
      )}
    </AnimatePresence>
  );
}

const inFlow = (el: Element) => {
  const { display, position } = getComputedStyle(el);
  return display !== 'none' && position !== 'absolute' && position !== 'fixed';
};

/** The space a parent that stacks its children puts between this one and the rest. */
function gapAround(el: Element) {
  const parent = el.parentElement;
  if (!parent) return 0;
  const { display, flexDirection, rowGap } = getComputedStyle(parent);
  const stacks =
    display.endsWith('grid') || (display.endsWith('flex') && /^col/.test(flexDirection));
  if (!stacks || ![...parent.children].some((c) => c !== el && inFlow(c))) return 0;
  return parseFloat(rowGap) || 0;
}

function RevealBlock({
  children,
  className,
  as,
}: {
  children: ReactNode;
  className: string | undefined;
  as: 'div' | 'li';
}) {
  const phase = usePhase(REVEAL_ENTER_MS, REVEAL_EXIT_MS);
  const block = useRef<HTMLElement>(null);
  const placed = useRef(false);
  // The parent's gap comes with the block all at once, so it is pulled back while closed and opens with the height.
  useLayoutEffect(() => {
    const el = block.current;
    if (!el || (phase !== 'enter' && phase !== 'leave')) return;
    // Reading a style gives every rendered element its first one. This block's has to be the closed state with the
    // gap already in it, so it sits the reading out.
    const first = phase === 'enter' && !placed.current;
    placed.current = true;
    if (first) el.style.display = 'none';
    el.style.setProperty('--reveal-gap', `${-gapAround(el)}px`);
    if (first) el.style.display = '';
  }, [phase]);
  const Tag = as as 'div';
  return (
    <Tag
      ref={block as RefObject<HTMLDivElement>}
      className={className ? `reveal ${className}` : 'reveal'}
      data-phase={phase}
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
  const phase = usePhase(FADE_ROW_ENTER_MS, FADE_ROW_EXIT_MS);
  return (
    <div className={className ? `fade-row ${className}` : 'fade-row'} data-phase={phase}>
      {children}
    </div>
  );
}

/** Fades, scales and unblurs a small control (a clear button, a badge, a tool) in and out where it stands. */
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
  const phase = usePhase(POP_ENTER_MS, POP_EXIT_MS);
  const Tag = as;
  return (
    <Tag className={className ? `pop ${className}` : 'pop'} data-phase={phase}>
      {children}
    </Tag>
  );
}

/**
 * Follows its content's width on a spring, for pills whose label changes length. The content is measured at its
 * natural width, so a crossfade inside it never stretches or squeezes the text.
 */
export function AutoWidth({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const hold = useFollowSize(outer, inner, 'width');
  return (
    <span
      ref={outer}
      className={className}
      style={{ display: 'inline-flex', position: 'relative' }}
    >
      <span ref={inner} className="autow__inner">
        <HoldSize.Provider value={hold}>{children}</HoldSize.Provider>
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

type Rect = { x: number; y: number; w: number; h: number };
const thumbs = new Map<string, Rect & { root: Element }>();

/**
 * The marker of a segmented control or tab row (a selection pill, a theme switch's thumb). It mounts inside the
 * chosen option and glides over from where the group's last thumb stood, as one Web Animation on translate and size
 * with the spring curve. A second pick mid-glide starts from where the marker is on screen at that moment, worked
 * out from the running animation's progress, so quick clicks chain without a jump. The reads wait for the resize
 * observer's first call, which comes after the browser has laid the frame out anyway and before it paints, so they
 * never force a layout of their own. The first thumb of a group, a keyboard move and reduced motion land at once.
 */
export function SlideThumb({
  group,
  className,
  duration = DURATION.move,
}: {
  group: string;
  className: string;
  /** Seconds the glide takes; defaults to the 280 ms move token. */
  duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let placed = false;
    let flight: { anim: Animation; from: Rect; to: Rect; root: Element } | null = null;
    const ro = new ResizeObserver(() => {
      const host = el.parentElement;
      const root = host?.offsetParent ?? host?.parentElement;
      // A later call while the glide runs would record its own frames as the resting place.
      if (!host || !root || (placed && el.getAnimations?.().length)) return;
      // Offsets ignore transforms, so a tab still easing back from its press scale does not skew the start.
      let x = 0;
      let y = 0;
      for (let n: Element | null = el; n instanceof HTMLElement && n !== root; n = n.offsetParent) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      const now = { x, y, w: el.offsetWidth, h: el.offsetHeight };
      const prev = thumbs.get(group);
      thumbs.set(group, { root, ...now });
      if (placed) return;
      placed = true;
      if (!prev || prev.root !== root || prefersReducedMotion() || typeof el.animate !== 'function')
        return;
      if (host.matches(':focus-visible')) return;
      if (prev.x === x && prev.y === y && prev.w === now.w && prev.h === now.h) return;
      const anim = el.animate(
        [
          {
            translate: `${prev.x - x}px ${prev.y - y}px`,
            width: `${prev.w}px`,
            height: `${prev.h}px`,
          },
          { translate: '0px 0px', width: `${now.w}px`, height: `${now.h}px` },
        ],
        { duration: duration * 1000, easing: cssEase('settle') },
      );
      flight = { anim, from: prev, to: now, root };
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      // Unmounting mid-glide: leave the marker's on-screen place for the next thumb to start from.
      if (flight?.anim.playState === 'running') {
        const p = Number(flight.anim.effect?.getComputedTiming().progress ?? 1);
        const mix = (a: number, b: number) => a + (b - a) * p;
        const { from, to, root } = flight;
        thumbs.set(group, {
          root,
          x: mix(from.x, to.x),
          y: mix(from.y, to.y),
          w: mix(from.w, to.w),
          h: mix(from.h, to.h),
        });
      }
    };
  }, [group, duration]);
  return <span ref={ref} className={className} aria-hidden="true" />;
}
