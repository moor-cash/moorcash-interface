import { useEffect, type RefObject } from 'react';

/**
 * One highlight that glides from row to row under the mouse, instead of every row fading its own in and out: the eye
 * follows it down the list. `glow` is an absolutely placed element inside the list; rows are the list's `li[data-row]`.
 */
export function useRowGlow(
  list: RefObject<HTMLElement | null>,
  glow: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const root = list.current;
    if (!root || !enabled) return;
    const hide = () => {
      if (glow.current) delete glow.current.dataset.on;
    };
    const over = (e: PointerEvent) => {
      const el = glow.current;
      if (!el || e.pointerType !== 'mouse') return;
      const row = (e.target as Element).closest<HTMLElement>('li[data-row]');
      if (!row || row.querySelector('.tpick__row:disabled')) {
        hide();
        return;
      }
      // Coming in from outside, it fades in where the pointer is rather than flying there from its last row.
      const arriving = el.dataset.on === undefined;
      if (arriving) el.dataset.arriving = '';
      el.style.translate = `0 ${row.offsetTop}px`;
      el.style.height = `${row.offsetHeight}px`;
      if (arriving) {
        void el.offsetHeight;
        delete el.dataset.arriving;
      }
      el.dataset.on = '';
    };
    root.addEventListener('pointerover', over);
    root.addEventListener('pointerleave', hide);
    return () => {
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerleave', hide);
    };
  }, [list, glow, enabled]);
}
