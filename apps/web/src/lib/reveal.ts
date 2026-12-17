import { useEffect } from 'react';

/**
 * Blocks that rise in once, the way the home headline does, the first time they come into view. The CSS in
 * enter.css hides them only while <html> carries `reveal-on`, so without script, with reduced motion, or before this
 * runs, the page is simply there.
 */
const BLOCKS = [
  '.home .sec-head',
  '.home .home-section .home-wrap > :not(.sec-head):not(.live__grid):not(.more__grid):not(ul)',
  '.home .home-section .live__grid > *',
  '.home .home-section .more__grid > *',
  '.home .home-section .home-explore li',
  '.home .home-footer__brand',
  '.home .home-footer__cols > *',
  '.home .home-footer__bar',
  '.docs__body .prose > *',
  '.docs__body .docs__pager',
].join(',');

/** Siblings that arrive together step in one after another, this far apart. */
const STAGGER_MS = 90;
/** How much of a block must show before it arrives without crossing the usual line. */
const TAIL_RATIO = 0.9;

/** Watches the page's blocks and marks each `data-in` as it first enters the screen. Re-run when `key` changes. */
export function useReveal(key: unknown) {
  useEffect(() => {
    const root = document.documentElement;
    if (
      !('IntersectionObserver' in window) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    root.classList.add('reveal-on');
    const blocks = [...document.querySelectorAll<HTMLElement>(BLOCKS)].filter(
      (b) => !b.hasAttribute('data-in'),
    );
    // Blocks that come into view in the same frame share a parent row; they step in left to right.
    const arrive = (entries: IntersectionObserverEntry[], minRatio = 0) => {
      const arriving = entries
        .filter((e) => e.isIntersecting && e.intersectionRatio >= minRatio)
        .map((e) => e.target as HTMLElement);
      arriving.forEach((el, i) => {
        if (el.hasAttribute('data-in')) return;
        el.style.setProperty('--rd', `${i * STAGGER_MS}ms`);
        el.setAttribute('data-in', '');
        io.unobserve(el);
        tail.unobserve(el);
      });
    };
    const io = new IntersectionObserver((entries) => arrive(entries), {
      rootMargin: '0px 0px -12% 0px',
      threshold: 0.08,
    });
    // The last blocks on a page can sit inside that bottom 12% even at full scroll, so they would never cross the
    // line above and stay hidden. Seeing almost all of one is enough for them.
    const tail = new IntersectionObserver((entries) => arrive(entries, TAIL_RATIO), {
      threshold: TAIL_RATIO,
    });
    blocks.forEach((b) => {
      io.observe(b);
      tail.observe(b);
    });
    return () => {
      io.disconnect();
      tail.disconnect();
    };
  }, [key]);
}

/** Starts the reveal from inside a tree that mounts late (a page swapped in by AnimatePresence). */
export function RevealWatch({ k }: { k: unknown }) {
  useReveal(k);
  return null;
}
