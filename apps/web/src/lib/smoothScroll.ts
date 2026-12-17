import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

/**
 * Wheel and trackpad scrolling of the page glides on one Lenis instance driven by its own rAF loop. Touch keeps the
 * browser's native scrolling (syncTouch off), so a phone or tablet with no fine pointer gets no instance at all, and
 * neither does anyone who asked the system for reduced motion. The page still scrolls the window itself, so sticky
 * headers, IntersectionObserver reveals, scroll restoration and focus scrolling all see ordinary scroll events.
 */
const REDUCED = '(prefers-reduced-motion: reduce)';
// Any fine pointer counts: a laptop with a touchscreen still has a trackpad worth smoothing.
const FINE_POINTER = '(any-pointer: fine)';

let lenis: Lenis | null = null;
let stopWatchingLock: (() => void) | null = null;

/** Overlay.tsx locks the page by setting overflow: hidden on <html>; the glide pauses for as long as that holds. */
function followPageLock(instance: Lenis) {
  const root = document.documentElement;
  const sync = () => {
    if (root.style.overflow === 'hidden') instance.stop();
    else instance.start();
  };
  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['style'] });
  sync();
  return () => observer.disconnect();
}

/** A jump the app makes itself (a new page, Back, a heading link) must not be overwritten by a glide still running. */
const settle = () => lenis?.reset();

function create() {
  if (lenis) return;
  lenis = new Lenis({
    autoRaf: true,
    lerp: 0.12,
    smoothWheel: true,
    syncTouch: false,
    // Drawers, the token list and every other inner scroller keep native scrolling and never chain into the page.
    allowNestedScroll: true,
    stopInertiaOnNavigate: true,
    anchors: false,
  });
  stopWatchingLock = followPageLock(lenis);
  window.addEventListener('popstate', settle);
  window.addEventListener('hashchange', settle);
}

function destroy() {
  stopWatchingLock?.();
  stopWatchingLock = null;
  window.removeEventListener('popstate', settle);
  window.removeEventListener('hashchange', settle);
  lenis?.destroy();
  lenis = null;
}

/** Call once at startup. Follows the reduced-motion and pointer preferences live, without a reload. */
export function startSmoothScroll() {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const reduced = window.matchMedia(REDUCED);
  const fine = window.matchMedia(FINE_POINTER);
  const apply = () => (fine.matches && !reduced.matches ? create() : destroy());
  reduced.addEventListener('change', apply);
  fine.addEventListener('change', apply);
  apply();
}

/** Drops any glide in progress, for code that jumps the page itself. */
export function settleSmoothScroll() {
  settle();
}
