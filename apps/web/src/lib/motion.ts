/**
 * The app's one motion system. CSS uses the matching tokens in index.css (--ease-out, --d-fast, --d-med, --d-slow);
 * JS animations (motion, the Base UI drawer) use the presets here so both feel the same.
 *
 * Values follow Uniswap's web curve table (packages/tailwind/src/animations/curves.ts in Uniswap/interface @675b2c9,
 * GPL-3.0-or-later): short tweens on transform and opacity, no overshoot. Their springs render as these beziers on web.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Transition } from 'motion/react';

/** Uniswap's "fast" curve: presses, tab pills, dialogs. */
export const EASE_FAST = [0.17, 0.67, 0.45, 1] as const;
/** Uniswap's "quick" curve: height changes and larger moves. */
export const EASE_QUICK = [0.25, 0.46, 0.45, 0.94] as const;
/** CSS ease-out, which Uniswap uses for popovers and enter/exit presets. */
export const EASE_OUT = [0, 0, 0.58, 1] as const;
/** CSS ease-in-out, used for overlays, sheets and presses. */
export const EASE_IN_OUT = [0.42, 0, 0.58, 1] as const;

/** Seconds, matching the --d-* tokens. */
export const DURATION = {
  press: 0.08,
  exit: 0.08,
  fast: 0.1,
  pop: 0.15,
  med: 0.2,
  overlay: 0.3,
  slow: 0.3,
} as const;

/**
 * Named after Uniswap's spring presets. On web they render as tweens, so these are tweens too; the names stay so
 * every caller keeps working.
 */
export const SPRING = {
  /** Tab pills, chips and small moves: Uniswap's "fast", 100 ms. */
  snappy: { duration: DURATION.fast, ease: EASE_FAST },
  /** Bars, steppers and larger surfaces: Uniswap's "quick", 200 ms. */
  soft: { duration: DURATION.med, ease: EASE_QUICK },
  /** Uniswap's "semiBouncy", the one curve with a small overshoot. */
  bouncy: { duration: 0.35, ease: [0.25, 1.25, 0.5, 1] },
} as const satisfies Record<string, Transition>;

/** Popovers, menus and listboxes open and close the same way: 150 ms ease-out, 10px, no scale. */
export const POPOVER = {
  initial: { opacity: 0, y: -10 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.pop, ease: EASE_OUT } },
  exit: { opacity: 0, y: -10, transition: { duration: DURATION.pop, ease: EASE_OUT } },
};

/** Uniswap's header dropdowns (company menu, preferences) use Tailwind's ease-out curve instead of the CSS one. */
const EASE_OUT_MENU = [0, 0, 0.2, 1] as const;
export const MENU_POPOVER = {
  initial: POPOVER.initial,
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.pop, ease: EASE_OUT_MENU } },
  exit: { opacity: 0, y: -10, transition: { duration: DURATION.pop, ease: EASE_OUT_MENU } },
};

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

/** List rows rise 10px and fade in over 200 ms, staggered 40 ms as in Uniswap's hover reveal. Pass the index as `custom`. */
export const rowVariants = {
  initial: { opacity: 0, y: 10 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: DURATION.med, ease: EASE_OUT, delay: Math.min(i, 10) * 0.04 },
  }),
  exit: { opacity: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
};

/** Steps of the propose flow slide 10px toward the direction of travel; the old one fades out. */
export const stepVariants = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 10 }),
  animate: { opacity: 1, x: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
};
