import { useEffect, useRef, type RefObject } from 'react';

import { useLive } from '../motion';

export type Frame = {
  ctx: CanvasRenderingContext2D;
  /** CSS pixels. */
  w: number;
  h: number;
  /** Seconds on the drawing's own clock, which stops while it is off screen. */
  t: number;
  /** True when nothing may move: transitions should be drawn finished. */
  still: boolean;
  /** A colour token of the page, following the theme. */
  color: (token: string) => string;
};

/** Where the clock starts, so a still drawing is already under way. */
const START = 4;

/** Runs `draw` on a canvas that keeps its own size, at the screen's rate while it is on screen. */
export function useCanvas(ref: RefObject<HTMLCanvasElement | null>, draw: (f: Frame) => void) {
  const latest = useRef(draw);
  const clock = useRef(START);
  const paint = useRef<((still: boolean) => void) | null>(null);
  const live = useLive(ref, 0.05);

  useEffect(() => {
    latest.current = draw;
    if (!live) paint.current?.(true);
  });

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const style = getComputedStyle(canvas);
    const color = (token: string) => style.getPropertyValue(token).trim();
    let [w, h] = [0, 0];
    paint.current = (still) => {
      if (!w || !h) return;
      const dpr = canvas.width / w;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      latest.current({ ctx, w, h, t: clock.current, still, color });
    };
    const size = new ResizeObserver(() => {
      [w, h] = [canvas.clientWidth, canvas.clientHeight];
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      paint.current?.(true);
    });
    size.observe(canvas);
    return () => {
      size.disconnect();
      paint.current = null;
    };
  }, [ref]);

  useEffect(() => {
    if (!live) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function frame(now) {
      clock.current += Math.min(now - last, 64) / 1000;
      last = now;
      paint.current?.(false);
      raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [live]);
}

export const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
export const smooth = (n: number) => {
  const k = clamp(n);
  return k * k * (3 - 2 * k);
};

/** Repeatable numbers in [0, 1), so a drawing is the same on every visit. */
export function randoms(n: number, seed = 1) {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 48_271) % 2_147_483_647;
    return s / 2_147_483_647;
  });
}
