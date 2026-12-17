import { useLayoutEffect, useRef, type RefObject } from 'react';

import { cssEase, DURATION, prefersReducedMotion, staggerDelay } from './motion';

/** Rows this far outside the visible part of the scroller still animate, so nothing pops at the edges. */
const MARGIN = 120;
/** New rows rise this far into their slot. */
const RISE = 6;

const flights = new WeakMap<HTMLElement, Animation>();

/** The y part of a computed `translate` ("none", "0px", "0px 12.5px"). */
function translateY(el: HTMLElement): number {
  const parts = getComputedStyle(el).translate.split(' ');
  return parts.length > 1 ? parseFloat(parts[1] ?? '0') || 0 : 0;
}

/**
 * Glides the rows of a list to their new places when it is filtered or reordered, instead of letting them jump.
 * Every item marked `data-flip="<stable key>"` is measured by offsetTop (which ignores transforms) after each change
 * of `version`. A row that moved plays one Web Animation on `translate` from its old place; a row that is new rises
 * into its slot, a few at a time. A change that lands mid-glide starts from where the row is on screen at that
 * moment, so fast typing never makes the list jump. Only rows near the visible part of the scroller animate, so a
 * long list costs one layout read (which the browser does before painting anyway) and a handful of animations.
 * The rows must share one offsetParent, so give the list `position: relative`.
 */
export function useListFlip(
  list: RefObject<HTMLElement | null>,
  version: unknown,
  scroller?: RefObject<HTMLElement | null>,
) {
  const tops = useRef<{ root: HTMLElement; at: Map<string, number> } | null>(null);
  useLayoutEffect(() => {
    const root = list.current;
    if (!root) return;
    const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-flip]'));
    // A list element that was swapped for a new one starts over: its rows arrive with the new block's own motion.
    const prev = tops.current?.root === root ? tops.current.at : null;
    const next = new Map<string, number>();
    for (const el of rows) next.set(el.dataset.flip ?? '', el.offsetTop);
    tops.current = { root, at: next };
    if (!prev || prefersReducedMotion() || typeof root.animate !== 'function') return;

    const view = scroller?.current ?? root;
    const box = root.getBoundingClientRect();
    const seen = view.getBoundingClientRect();
    const shift = view === root ? root.scrollTop : 0;
    const lo = seen.top - box.top + shift - MARGIN;
    const hi = seen.bottom - box.top + shift + MARGIN;
    const near = (y: number) => y >= lo && y <= hi;

    // Every read before any write, so the measuring costs one layout.
    const plans: { el: HTMLElement; from: number | null }[] = [];
    const landed: Animation[] = [];
    for (const el of rows) {
      const now = next.get(el.dataset.flip ?? '') ?? 0;
      const was = prev.get(el.dataset.flip ?? '');
      const running = flights.get(el);
      const showing = running?.playState === 'running' ? translateY(el) : 0;
      if (was === undefined) {
        if (near(now)) plans.push({ el, from: null });
        continue;
      }
      const from = was + showing - now;
      // Already where it belongs on screen, or far out of view: it just lands.
      if (Math.abs(from) < 0.5 || !(near(now) || near(was))) {
        if (running) landed.push(running);
        continue;
      }
      plans.push({ el, from });
    }
    for (const anim of landed) anim.cancel();

    let entering = 0;
    const easing = cssEase('settle');
    for (const { el, from } of plans) {
      flights.get(el)?.cancel();
      const anim =
        from === null
          ? el.animate(
              [
                { opacity: 0, translate: `0 ${RISE}px` },
                { opacity: 1, translate: '0 0' },
              ],
              {
                duration: DURATION.med * 1000,
                delay: staggerDelay(entering++, 0.02, 8) * 1000,
                easing,
                fill: 'backwards',
              },
            )
          : el.animate([{ translate: `0 ${from}px` }, { translate: '0 0' }], {
              duration: DURATION.move * 1000,
              easing,
            });
      flights.set(el, anim);
    }
  }, [list, scroller, version]);
}
