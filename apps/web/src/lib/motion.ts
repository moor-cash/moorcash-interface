/**
 * The app's one motion system. CSS uses the matching tokens in index.css (--ease-out, --ease-in-out, --d-fast,
 * --d-base, --d-slow, --d-exit); JS animations (motion, the Base UI drawer) use the presets here so both feel the same.
 *
 * Three durations: fast (120 ms) for hover and colour, base (200 ms) for small enters, exits and popovers, slow
 * (300 ms) for sheets and large panels. Exits run at 150 ms because leaving should never hold the user up.
 * One ease-out curve for everything that enters or responds to the pointer, one ease-in-out for things that move
 * across the screen.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Transition } from 'motion/react';

/** Strong ease-out: starts fast so the UI answers at once, then settles. Enters, hovers, presses. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Ease-in-out for elements that travel on screen (sliding pills, panels changing place). */
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
/** iOS-style drawer curve for bottom sheets: quick start, long soft landing. */
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;
/** Older names, kept so callers stay on the one ease-out curve. */
export const EASE_FAST = EASE_OUT;
export const EASE_QUICK = EASE_OUT;

/** Seconds, matching the --d-* tokens in index.css. */
export const DURATION = {
  press: 0.1,
  exit: 0.15,
  /** The trade tabs: pill slide and panel switch. */
  tab: 0.15,
  fast: 0.12,
  pop: 0.2,
  med: 0.2,
  overlay: 0.2,
  slow: 0.3,
} as const;

/**
 * Real springs with no bounce: they read like the ease-out tweens at rest, but keep their velocity when a new target
 * arrives mid-flight (a second tab click, a quote landing during a height change), so nothing jumps or restarts.
 */
export const SPRING = {
  /** Tab pills, chips and small moves. */
  snappy: { type: 'spring', visualDuration: 0.2, bounce: 0 },
  /** Bars, steppers and larger surfaces. */
  soft: { type: 'spring', visualDuration: 0.3, bounce: 0 },
  /** The one preset with a small overshoot, for playful confirmations. */
  bouncy: { type: 'spring', visualDuration: 0.35, bounce: 0.2 },
} as const satisfies Record<string, Transition>;

/**
 * Popovers, menus, listboxes and the picker's network list: in over 200 ms from 4px above at 98% size, out faster
 * over 150 ms, so the next action is never waiting on the last one's exit.
 */
export const POPOVER = {
  initial: { opacity: 0, y: -4, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.pop, ease: EASE_OUT } },
  exit: { opacity: 0, y: -4, scale: 0.98, transition: { duration: DURATION.exit, ease: EASE_OUT } },
};

/** Header dropdowns share the popover motion; the separate name stays for its callers. */
export const MENU_POPOVER = POPOVER;

export const FADE: Transition = { duration: DURATION.fast, ease: EASE_OUT };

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

/** List rows rise 10px and fade in over 200 ms, staggered 40 ms so a list reads top to bottom. Pass the index as `custom`. */
export const rowVariants = {
  initial: { opacity: 0, y: 10 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: DURATION.med, ease: EASE_OUT, delay: Math.min(i, 10) * 0.04 },
  }),
  exit: { opacity: 0, transition: { duration: DURATION.exit, ease: EASE_OUT } },
};

/** Steps of the propose flow slide 10px toward the direction of travel; the old one fades out. */
export const stepVariants = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 10 }),
  animate: { opacity: 1, x: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: DURATION.exit, ease: EASE_OUT } },
};
