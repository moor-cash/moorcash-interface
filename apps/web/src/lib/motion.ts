/**
 * The app's one motion system. CSS uses the matching tokens in index.css (--ease-*, --d-*); JS animations (motion,
 * Web Animations, the drawer) use the values here, so both feel the same.
 *
 * Durations sit between 140 and 320 ms: fast for hover and colour, base for small enters and popovers, move for
 * things that travel (pills, thumbs, heights), slow for sheets. Exits always run shorter than enters, so leaving never
 * holds the user up. Anything that can be interrupted (a second click mid-slide, a quote landing mid-resize) runs on a
 * spring, which keeps its velocity when the target changes instead of restarting.
 */

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import {
  animate,
  motionValue,
  type AnimationPlaybackControls,
  type Transition,
  type Variants,
} from 'motion/react';

/** Strong ease-out: answers at once, then settles. Enters, hovers, presses. Matches --ease-out. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Bottom-sheet curve: quick start, long soft landing. Matches --ease-drawer. */
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;
/** Exits: a gentle curve that never snaps at the end. Matches --ease-exit. */
export const EASE_EXIT = [0.4, 0, 0.2, 1] as const;

/**
 * A critically damped spring sampled as a CSS linear() curve, for CSS transitions and Web Animations that should
 * settle like the motion springs below. Same string as --ease-settle in index.css.
 */
export const EASE_SETTLE_CSS =
  'linear(0, 0.014 2%, 0.051 4%, 0.103 6%, 0.163 8%, 0.228 10%, 0.294 12%, 0.391 15%, 0.482 18%, 0.563 21%, 0.657 25%, 0.735 29%, 0.796 33%, 0.855 38%, 0.905 44%, 0.939 50%, 0.964 57%, 0.98 65%, 0.991 75%, 0.996 87%, 1)';

const bezier = (c: readonly number[]) => `cubic-bezier(${c.join(', ')})`;

let linearSupport: boolean | undefined;
/**
 * The CSS easing string for Web Animations: the spring curve where the browser understands linear(), the ease-out
 * cubic elsewhere. `out` and `exit` return the cubic curves directly.
 */
export function cssEase(name: 'settle' | 'out' | 'exit' = 'settle'): string {
  if (name === 'out') return bezier(EASE_OUT);
  if (name === 'exit') return bezier(EASE_EXIT);
  linearSupport ??=
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('transition-timing-function', 'linear(0, 1)');
  return linearSupport ? EASE_SETTLE_CSS : bezier(EASE_OUT);
}

/** Seconds, matching the --d-* tokens in index.css. */
export const DURATION = {
  press: 0.12,
  exit: 0.16,
  /** The trade tabs: pill slide and panel switch. */
  tab: 0.2,
  fast: 0.14,
  pop: 0.22,
  med: 0.22,
  overlay: 0.22,
  /** Pills, thumbs and heights travelling to a new place. */
  move: 0.28,
  slow: 0.32,
  /** Gap between items of a staggered list. */
  stagger: 0.03,
} as const;

/**
 * Real springs with no bounce: they read like the ease-out tweens at rest, but keep their velocity when a new target
 * arrives mid-flight, so nothing jumps or restarts.
 */
export const SPRING = {
  /** Tab pills, chips, toggles and small moves. */
  snappy: { type: 'spring', visualDuration: 0.22, bounce: 0 },
  /** Bars, steppers and larger surfaces. */
  soft: { type: 'spring', visualDuration: 0.32, bounce: 0 },
  /** Panels, sheets and content that enters from further away. */
  gentle: { type: 'spring', visualDuration: 0.36, bounce: 0 },
  /** Shared-element moves (layout, layoutId): selection pills, tab markers, reordering rows. */
  layout: { type: 'spring', visualDuration: 0.3, bounce: 0 },
  /** The one preset with a small overshoot, for playful confirmations only, never for chrome. */
  bouncy: { type: 'spring', visualDuration: 0.35, bounce: 0.15 },
} as const satisfies Record<string, Transition>;

/** Ease-out tween of the given length; opacity and colour pair with springs through this. */
export const tween = (duration: number = DURATION.med): Transition => ({
  duration,
  ease: EASE_OUT,
});
/** The exit tween: shorter than any enter. */
export const exitTween = (duration: number = DURATION.exit): Transition => ({
  duration,
  ease: EASE_EXIT,
});

/**
 * Popovers, menus and listboxes: rise 6px from 96% size into place on a spring, fade over 180 ms, leave in 140 ms.
 * The scale grows from the transform-origin the popover's CSS gives it, so a menu opens out of its trigger.
 */
export const POPOVER = {
  initial: { opacity: 0, y: -6, scale: 0.96 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { default: SPRING.snappy, opacity: tween(0.18) },
  },
  exit: { opacity: 0, y: -4, scale: 0.98, transition: exitTween(0.14) },
};

/** Content arriving on the page or in a card: rises 8px and fades in, leaves by fading up 4px. */
export const fadeRise = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { default: SPRING.gentle, opacity: tween(0.24) } },
  exit: { opacity: 0, y: -4, transition: exitTween() },
} satisfies Variants;

/** Delay in seconds for the i-th item of a list; capped so a long list never makes the last row wait. */
export function staggerDelay(i: number, step: number = DURATION.stagger, cap = 10): number {
  return Math.min(Math.max(i, 0), cap) * step;
}

/** List rows rise 8px and fade in, staggered 30 ms so a list reads top to bottom. Pass the index as `custom`. */
export const rowVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      default: { ...SPRING.soft, delay: staggerDelay(i) },
      opacity: { ...tween(0.22), delay: staggerDelay(i) },
    },
  }),
  exit: { opacity: 0, transition: exitTween() },
};

/** Steps of a multi-step flow slide 12px toward the direction of travel; the old one fades out. */
export const stepVariants = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 12 }),
  animate: { opacity: 1, x: 0, transition: { default: SPRING.soft, opacity: tween(0.2) } },
  exit: { opacity: 0, transition: exitTween() },
};

function mediaStore(query: string) {
  // Test environments and very old browsers have no matchMedia; treat the query as unmatched there.
  const list = () => (typeof window.matchMedia === 'function' ? window.matchMedia(query) : null);
  const subscribe = (onChange: () => void) => {
    const mq = list();
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  };
  const get = () => list()?.matches ?? false;
  return { subscribe, get };
}

const reduced = mediaStore('(prefers-reduced-motion: reduce)');
const finePointer = mediaStore('(hover: hover) and (pointer: fine)');
const phone = mediaStore('(max-width: 640px)');
const tabBar = mediaStore('(max-width: 860px)');
const wide = mediaStore('(min-width: 1024px)');

/** True at phone widths, where overlays become bottom sheets. Matches the 640px breakpoint in the CSS. */
export function usePhone(): boolean {
  return useSyncExternalStore(phone.subscribe, phone.get, () => false);
}

/** True where the tab bar takes the place of the header's links. Matches the 860px breakpoint in the CSS. */
export function useTabBar(): boolean {
  return useSyncExternalStore(tabBar.subscribe, tabBar.get, () => false);
}

/** True where the home page sets its sections side by side. */
export function useWide(): boolean {
  return useSyncExternalStore(wide.subscribe, wide.get, () => false);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && reduced.get();
}

/** True when the user asked the system for less motion; follows changes live. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(reduced.subscribe, reduced.get, () => false);
}

/** True for a mouse or trackpad; false on phones and tablets. */
export function useFinePointer(): boolean {
  return useSyncExternalStore(finePointer.subscribe, finePointer.get, () => false);
}

/** Travel time for a size change: short hops settle quickly, tall panels take a little longer, never past 340 ms. */
const sizeDuration = (distance: number) => Math.min(0.22 + distance / 2400, 0.34);

/** A block inside that eases its own height. One on its way out with a popped view no longer counts. */
const EASING =
  ':is(.reveal[data-phase="enter"], .reveal[data-phase="leave"], [data-sizing="height"])' +
  ':not([data-motion-pop-id] *)';

/**
 * Makes `outer` follow the natural size of `inner` on one axis with a spring, so a card grows and shrinks instead of
 * jumping. The size lives in a motion value that writes the style directly, so no frame of it re-renders React, and
 * a change that lands mid-flight retargets the running spring with its current velocity instead of restarting it.
 * Height clips only while it moves, so focus rings are never cut at rest; once settled the inline size is cleared
 * and the box follows its content natively again.
 *
 * Returns what to hand down as HoldSize.
 */
export function useFollowSize(
  outer: RefObject<HTMLElement | null>,
  inner: RefObject<HTMLElement | null>,
  axis: 'width' | 'height',
  off = false,
) {
  const follow = useRef<((next: number) => void) | null>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const el = inner.current;
    if (off || !box || !el || typeof ResizeObserver === 'undefined') return;
    const size = motionValue(0);
    let step = 0;
    let bound = (v: number) => v;
    const write = (v: number) => {
      box.style[axis] = `${step ? bound(Math.round(v / step) * step) : v}px`;
    };
    const unsubscribe = size.on('change', write);
    let last = -1;
    let run: AnimationPlaybackControls | null = null;
    const settle = () => {
      run?.stop();
      run = null;
      box.style[axis] = '';
      if (axis === 'height') box.style.overflow = '';
      delete box.dataset.sizing;
    };
    const to = (next: number) => {
      const prev = last;
      last = next;
      if (prev < 0 || Math.abs(next - prev) < 1) return;
      if (prefersReducedMotion()) return settle();
      // A Reveal or a nested follower inside is already easing its own height; following it frame by frame is the
      // smooth path, and a second spring on top would be retargeted every frame and trail behind it. One that starts
      // mid-move only bends the move: letting go of the box there would drop it to its final height at once.
      if (axis === 'height' && !run && el.querySelector(EASING)) return;
      const from = run ? size.get() : prev;
      if (axis === 'height') {
        // Between whole pixels each line of text rounds its own way and the lines shiver against each other. A dialog
        // centred on the screen moves by half of every change, so there it takes two at a time.
        step = box.closest('.ovl--modal, .sheet') ? 2 : 1;
        bound = next > from ? (v) => Math.min(v, next) : (v) => Math.max(v, next);
        box.style.overflow = 'clip';
      }
      if (!run) {
        size.jump(prev);
        // A jump to the value it already holds tells nobody, and the box would show its new size for a frame.
        write(prev);
      }
      box.dataset.sizing = axis;
      const current = animate(size, next, {
        type: 'spring',
        bounce: 0,
        visualDuration: sizeDuration(Math.abs(next - from)),
        restDelta: 0.5,
      });
      run = current;
      void current.finished.then(() => {
        if (run === current) settle();
      });
    };
    follow.current = to;
    const ro = new ResizeObserver(([entry]) => {
      const measured = entry?.borderBoxSize[0];
      if (!measured) to(naturalSize(el, axis));
      else to(axis === 'width' ? measured.inlineSize : measured.blockSize);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      follow.current = null;
      settle();
      unsubscribe();
    };
  }, [outer, inner, axis, off]);

  return useCallback(() => {
    const el = inner.current;
    if (el?.querySelector('[data-motion-pop-id]')) follow.current?.(naturalSize(el, axis));
  }, [inner, axis]);
}

/** From the nearest box that follows its content's size: makes it start a move now, from the size it had. */
export const HoldSize = createContext<(() => void) | null>(null);

/**
 * For whatever lets a view leave through AnimatePresence's popLayout. That puts the leaving view back where it stood by
 * how far the commit moved it, so the frame around it must hold its old size by then: a dialog centred on its new size
 * would throw the view by half the difference. The frame's own observer speaks only once the next one is laid out.
 */
export function useHoldSize() {
  const hold = useContext(HoldSize);
  useLayoutEffect(() => hold?.());
}

/** To the fraction the observer reports, and free of any scale on the way in, unlike a bounding box. */
const naturalSize = (el: HTMLElement, axis: 'width' | 'height') =>
  parseFloat(getComputedStyle(el)[axis]) || 0;

/**
 * Views that take turns inside one dialog: the next slides 16px the way you are going (`custom` is 1 onward, -1 back)
 * on a spring; the one left behind moves half as far, faster.
 */
export const SLIDE_VIEW = {
  initial: (dir: number) => ({ opacity: 0, x: 16 * dir }),
  animate: { opacity: 1, x: 0, transition: { default: SPRING.soft, opacity: tween(0.2) } },
  exit: (dir: number) => ({ opacity: 0, x: -8 * dir, transition: exitTween(0.12) }),
};
