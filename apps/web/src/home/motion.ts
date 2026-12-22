import { useEffect, useState, type RefObject } from 'react';

import { prefersReducedMotion } from '../lib/motion';

export const EASE = [0.16, 1, 0.3, 1] as const;

/** True while the element is on screen, the tab is visible and the reader allows motion. */
export function useLive(ref: RefObject<Element | null>, threshold = 0.25) {
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;
    let onScreen = false;
    const update = () => setLive(onScreen && document.visibilityState === 'visible');
    const io = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry?.isIntersecting ?? false;
        update();
      },
      { threshold },
    );
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [ref, threshold]);
  return live;
}

/** Counts up by one every `ms` while the element is on screen; stands still otherwise. */
export function useTicker(ref: RefObject<Element | null>, ms: number) {
  const live = useLive(ref, 0.2);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setTick((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [live, ms]);
  return tick;
}

/** Turns true once, the first time the element is on screen; at once when the reader prefers less motion. */
export function useSeen(ref: RefObject<Element | null>) {
  const [seen, setSeen] = useState(() => prefersReducedMotion());
  useEffect(() => {
    const el = ref.current;
    if (seen || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setSeen(true);
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}
