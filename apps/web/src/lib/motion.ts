/**
 * The app's one motion system. CSS uses the matching tokens in index.css (--ease-out, --d-fast, --d-med, --d-slow);
 * JS animations (motion, vaul, Lenis) use the presets here so both feel the same.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Transition } from 'motion/react';

/** cubic-bezier(0.2, 0.8, 0.2, 1): quick to respond, long soft landing. */
export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;

/** Seconds, matching --d-fast, --d-med and --d-slow. */
export const DURATION = { fast: 0.16, med: 0.22, slow: 0.32 } as const;

export const SPRING = {
  /** Popovers, menus, chips: settles fast with no visible bounce. */
  snappy: { type: 'spring', visualDuration: 0.22, bounce: 0 },
  /** Sheets and dialogs: a touch slower so larger surfaces feel weighted. */
  soft: { type: 'spring', visualDuration: 0.32, bounce: 0.08 },
  /** Small objects that may overshoot a little, such as the flip arrow. */
  bouncy: { type: 'spring', visualDuration: 0.3, bounce: 0.25 },
} as const satisfies Record<string, Transition>;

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

/** List rows rise 6px and fade in, staggered 30 ms; they leave with a quick fade. Pass the row index as `custom`. */
export const rowVariants = {
  initial: { opacity: 0, y: 6 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.2, ease: EASE_OUT, delay: Math.min(i, 10) * 0.03 },
  }),
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};

/** Steps of the propose flow slide 8px toward the direction of travel; the old one only fades. */
export const stepVariants = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 8 }),
  animate: { opacity: 1, x: 0, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};
