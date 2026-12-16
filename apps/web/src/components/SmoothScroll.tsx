import { useEffect } from 'react';
import type Lenis from 'lenis';

import { useFinePointer, useReducedMotion } from '../lib/motion';

/**
 * Eased wheel scrolling for mouse and trackpad users. Touch keeps the platform's own scrolling, which is already
 * smooth, and reduced motion keeps the native 1:1 scroll. Lenis loads only when it will be used.
 */
export function SmoothScroll() {
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!fine || reduced) return;
    let lenis: Lenis | null = null;
    let cancelled = false;
    // Programmatic jumps (a new page, a hash link) must land at once, not glide from wherever inertia was.
    const settle = () => lenis?.scrollTo(window.scrollY, { immediate: true, force: true });
    void import('lenis').then(({ default: LenisScroll }) => {
      if (cancelled) return;
      lenis = new LenisScroll({
        autoRaf: true,
        lerp: 0.12,
        smoothWheel: true,
        syncTouch: false,
        allowNestedScroll: true,
        stopInertiaOnNavigate: true,
      });
    });
    window.addEventListener('popstate', settle);
    window.addEventListener('moor:navigate', settle);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', settle);
      window.removeEventListener('moor:navigate', settle);
      lenis?.destroy();
    };
  }, [fine, reduced]);
  return null;
}
