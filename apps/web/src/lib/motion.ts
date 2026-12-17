/**
 * The app's one motion system. CSS uses the matching tokens in index.css (--ease-*, --d-*); JS animations (motion,
 * Web Animations, the drawer) use the values here, so both feel the same.
 *
 * Durations sit between 140 and 320 ms: fast for hover and colour, base for small enters and popovers, move for
 * things that travel (pills, thumbs, heights), slow for sheets. Exits always run shorter than enters, so leaving never
 * holds the user up. Anything that can be interrupted (a second click mid-slide, a quote landing mid-resize) runs on a
 * spring, which keeps its velocity when the target changes instead of restarting.
 */

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import {
  animate,
  motionValue,
  stagger,
  type AnimationPlaybackControls,
  type Transition,
  type Variants,
} from 'motion/react';

/** Strong ease-out: answers at once, then settles. Enters, hovers, presses. Matches --ease-out. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Ease-in-out for looping or symmetric motion. Matches --ease-in-out. */
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
/** Bottom-sheet curve: quick start, long soft landing. Matches --ease-drawer. */
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;
/** Exits: a gentle curve that never snaps at the end. Matches --ease-exit. */
export const EASE_EXIT = [0.4, 0, 0.2, 1] as const;
/** Older names, kept so callers stay on the one ease-out curve. */
export const EASE_FAST = EASE_OUT;
export const EASE_QUICK = EASE_OUT;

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

export const FADE: Transition = { duration: DURATION.fast, ease: EASE_OUT };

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

/** Header dropdowns share the popover motion; the separate name stays for its callers. */
export const MENU_POPOVER = POPOVER;

/**
 * Scale-in for a popover anchored to its trigger: pass where the trigger sits relative to the panel, as fractions
 * (x: 0 left, 1 right; y: 0 top, 1 bottom). Use when the panel's CSS does not set a transform-origin itself.
 */
export function popFrom(originX = 0.5, originY = 0) {
  return {
    initial: { opacity: 0, scale: 0.95, originX, originY },
    animate: {
      opacity: 1,
      scale: 1,
      transition: { default: SPRING.snappy, opacity: tween(0.18) },
    },
    exit: { opacity: 0, scale: 0.97, transition: exitTween(0.14) },
  };
}

/** Content arriving on the page or in a card: rises 8px and fades in, leaves by fading up 4px. */
export const fadeRise = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { default: SPRING.gentle, opacity: tween(0.24) } },
  exit: { opacity: 0, y: -4, transition: exitTween() },
} satisfies Variants;

/** Dialogs and cards that appear in place: a 97% scale and fade, no travel. */
export const scaleIn = {
  initial: { opacity: 0, scale: 0.97 },
  animate: { opacity: 1, scale: 1, transition: { default: SPRING.soft, opacity: tween(0.2) } },
  exit: { opacity: 0, scale: 0.98, transition: exitTween() },
} satisfies Variants;

/** Phone bottom sheets: slide up from below on a spring, leave down on the drawer curve. */
export const sheetSlide = {
  initial: { y: '100%' },
  animate: { y: 0, transition: SPRING.gentle },
  exit: { y: '100%', transition: { duration: 0.24, ease: EASE_DRAWER } },
} satisfies Variants;

/** Backdrops behind sheets and dialogs. */
export const scrimFade = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: tween(DURATION.med) },
  exit: { opacity: 0, transition: exitTween() },
} satisfies Variants;

/** Delay in seconds for the i-th item of a list; capped so a long list never makes the last row wait. */
export function staggerDelay(i: number, step: number = DURATION.stagger, cap = 10): number {
  return Math.min(Math.max(i, 0), cap) * step;
}

/**
 * Parent variants that stagger children using the same `initial`/`animate` labels as fadeRise. Put it on the list
 * with initial="initial" animate="animate" and leave those props off the items so they inherit the labels.
 */
export function staggerList(step: number = DURATION.stagger, delay = 0) {
  return {
    initial: {},
    animate: { transition: { delayChildren: stagger(step, { startDelay: delay }) } },
  } satisfies Variants;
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

/** True at phone widths, where overlays become bottom sheets. Matches the 640px breakpoint in the CSS. */
export function usePhone(): boolean {
  return useSyncExternalStore(phone.subscribe, phone.get, () => false);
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

/**
 * Marks each child of the returned element with `data-in` as it scrolls into view, so cards reveal one by one as
 * they arrive rather than as a whole grid that may still be off screen. Touch screens and reduced motion skip the
 * reveal entirely (the CSS only hides children on a fine pointer), so nothing ever looks empty mid-scroll.
 */
export function useRevealChildren<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = Array.from(root.children) as HTMLElement[];
    const showAll = () => items.forEach((el) => el.setAttribute('data-in', ''));
    if (typeof IntersectionObserver === 'undefined' || !finePointer.get() || reduced.get()) {
      showAll();
      return;
    }
    root.setAttribute('data-reveal', '');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute('data-in', '');
          io.unobserve(entry.target);
        }
      },
      // Fires a little before the card is on screen, so it is already fading in as it arrives.
      { rootMargin: '0px 0px 10% 0px', threshold: 0 },
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return ref;
}

/** Travel time for a size change: short hops settle quickly, tall panels take a little longer, never past 340 ms. */
const sizeDuration = (distance: number) => Math.min(0.22 + distance / 2400, 0.34);

/**
 * Makes `outer` follow the natural size of `inner` on one axis with a spring, so a card grows and shrinks instead of
 * jumping. The size lives in a motion value that writes the style directly, so no frame of it re-renders React, and
 * a change that lands mid-flight retargets the running spring with its current velocity instead of restarting it.
 * Height clips only while it moves, so focus rings are never cut at rest; once settled the inline size is cleared
 * and the box follows its content natively again.
 */
export function useFollowSize(
  outer: RefObject<HTMLElement | null>,
  inner: RefObject<HTMLElement | null>,
  axis: 'width' | 'height',
  off = false,
) {
  useLayoutEffect(() => {
    const box = outer.current;
    const el = inner.current;
    if (off || !box || !el || typeof ResizeObserver === 'undefined') return;
    const size = motionValue(0);
    const unsubscribe = size.on('change', (v) => {
      box.style[axis] = `${v}px`;
    });
    let last = -1;
    let run: AnimationPlaybackControls | null = null;
    const settle = () => {
      run?.stop();
      run = null;
      box.style[axis] = '';
      if (axis === 'height') box.style.overflow = '';
      delete box.dataset.sizing;
    };
    const ro = new ResizeObserver(([entry]) => {
      const measured = entry?.borderBoxSize[0];
      const next = measured
        ? axis === 'width'
          ? measured.inlineSize
          : measured.blockSize
        : axis === 'width'
          ? el.offsetWidth
          : el.offsetHeight;
      const prev = last;
      last = next;
      if (prev < 0 || prev === next) return;
      if (prefersReducedMotion()) return settle();
      // A Reveal or a nested follower inside is already easing its own height; following it frame by frame is the
      // smooth path, and a second spring on top would be retargeted every frame and trail behind it.
      if (
        axis === 'height' &&
        el.querySelector('.reveal[data-phase="enter"], .reveal[data-phase="leave"], [data-sizing]')
      )
        return settle();
      const from = run ? size.get() : prev;
      if (!run) size.jump(prev);
      if (axis === 'height') box.style.overflow = 'clip';
      box.dataset.sizing = '';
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
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      settle();
      unsubscribe();
    };
  }, [outer, inner, axis, off]);
}
