/**
 * A history-API router for the few pages the app has (the swap screen, docs, the legal pages). It keeps no state of
 * its own: the current path is read from `location`, so back, forward and reload all agree with what is shown.
 */

import { startTransition, useEffect, useLayoutEffect, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';

import { prefersReducedMotion } from './motion';
import { settleSmoothScroll } from './smoothScroll';
import { trimTrailingSlashes } from './text';

const NAVIGATE = 'moor:navigate';

/** `/docs/fees/` and `/docs/fees` are the same page; the root stays `/`. */
export function normalizePath(pathname: string): string {
  return trimTrailingSlashes(pathname) || '/';
}

const currentPath = () => normalizePath(window.location.pathname);

/** How a new page comes in: faded by the app, or not at all, on the first load and when the browser animates it. */
export type Entrance = 'fade' | 'none';

/** The browser's animation between the home page and the app, while it is running. */
let crossing: ViewTransition | null = null;

const canCross = (from: string, to: string) =>
  (from === '/') !== (to === '/') &&
  typeof document.startViewTransition === 'function' &&
  !prefersReducedMotion();

/**
 * Goes between the home page and the app as one movement: the swap card glides from its place on one page to its place
 * on the other while the rest changes around it (index.css, "Crossing").
 */
function cross() {
  const root = document.documentElement;
  const card = document.querySelector('.hx-card > .box, .swapcol > .box');
  const box = card?.getBoundingClientRect();
  // A card that is scrolled away would fly in from off screen; the new one fades in on its own instead.
  if (box && (box.bottom < 80 || box.top > window.innerHeight - 80))
    card?.toggleAttribute('data-away', true);
  root.dataset.crossing = '';
  const run = document.startViewTransition(async () => {
    window.dispatchEvent(new Event(NAVIGATE));
    // A page whose code is still arriving is empty at first. Timers run in here; animation frames do not.
    for (let i = 0; i < 25 && !document.getElementById('main')?.firstElementChild; i++)
      await new Promise((r) => setTimeout(r, 16));
  });
  crossing = run;
  run.ready.catch(() => {});
  const done = () => {
    if (crossing !== run) return;
    crossing = null;
    delete root.dataset.crossing;
  };
  run.finished.then(done, done);
}

/**
 * The current path, normalized; re-renders on every navigation, back and forward included. An in-app navigation
 * renders the new page as a transition, so a heavy page is built in slices and the old one keeps animating instead
 * of freezing on the click. Back and forward render at once, so the browser restores scroll onto the right page.
 */
export function useNavigation(): { path: string; entrance: Entrance } {
  const [at, setAt] = useState<{ path: string; entrance: Entrance }>(() => ({
    path: currentPath(),
    entrance: 'none',
  }));
  useEffect(() => {
    const move = (entrance: Entrance) => {
      const path = currentPath();
      setAt((was) => (was.path === path ? was : { path, entrance }));
    };
    const now = () => move('fade');
    const later = () => {
      // The browser takes its picture of the new page when this returns, so the page has to be there.
      if (crossing) flushSync(() => move('none'));
      else startTransition(now);
    };
    window.addEventListener('popstate', now);
    window.addEventListener(NAVIGATE, later);
    // A navigation between the first render and this effect would otherwise be missed.
    now();
    return () => {
      window.removeEventListener('popstate', now);
      window.removeEventListener(NAVIGATE, later);
    };
  }, []);
  return at;
}

/** How long a new page may take to show the heading its link names; a first visit on a phone still loads the page then. */
const HEADING_WAIT_MS = 5000;

/**
 * The heading in the address the app was opened at. The browser looks for it before the page is drawn and finds
 * nothing. A reload keeps the reader's own place, so that one stays with the browser.
 */
function openedAtHeading(): string | null {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return (entry?.type === 'navigate' && window.location.hash.slice(1)) || null;
}

/** Where the next rendered page should scroll to: its top, a heading id, or nowhere (back and forward). */
let pendingScroll = openedAtHeading();

function headingOf(hash: string) {
  if (!hash) return null;
  try {
    return document.getElementById(decodeURIComponent(hash));
  } catch {
    // Anyone can type an address whose % is no valid escape.
    return null;
  }
}

/** Text rises into place as it comes on screen; this is where the heading comes to rest, which the rise does not move. */
function restingTop(heading: HTMLElement) {
  let top = 0;
  for (let el: Element | null = heading; el instanceof HTMLElement; el = el.offsetParent)
    top += el.offsetTop;
  return top - (parseFloat(getComputedStyle(heading).scrollMarginTop) || 0);
}

function scrollToHash(hash: string) {
  settleSmoothScroll();
  const target = headingOf(hash);
  window.scrollTo(0, target ? restingTop(target) : 0);
}

/**
 * Moves to an in-app path. A new page starts at the top, or at the heading its hash names; back and forward leave the
 * browser's own scroll restoration alone.
 */
export function navigate(to: string) {
  const url = new URL(to, window.location.href);
  const hash = url.hash.slice(1);
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    if (url.hash !== window.location.hash)
      window.history.pushState(null, '', url.hash || url.pathname);
    scrollToHash(hash);
    return;
  }
  const from = currentPath();
  window.history.pushState(null, '', url.pathname + url.search + url.hash);
  pendingScroll = hash;
  if (canCross(from, currentPath())) cross();
  else window.dispatchEvent(new Event(NAVIGATE));
}

/**
 * The link that was clicked is usually gone after the page changes, which drops focus to `<body>`. Moving it to the
 * heading the hash names, or else to `#main`, lets keyboard users carry on from the new page and has screen readers
 * announce it.
 */
function focusNewPage(hash: string) {
  const target = headingOf(hash) ?? document.getElementById('main');
  if (!target) return;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

/**
 * Call once, in the component that renders the page for `path`: scrolls and moves focus after the new page is on
 * screen. Back and forward leave both alone.
 */
export function useNavigationScroll(path: string) {
  useLayoutEffect(() => {
    if (pendingScroll === null) return;
    const hash = pendingScroll;
    pendingScroll = null;
    scrollToHash(hash);
    focusNewPage(hash);
    if (!hash || headingOf(hash)) return;
    // A docs page comes in once the last one has faded out, so its heading can be a moment late.
    const arrival = new MutationObserver(() => {
      if (!headingOf(hash)) return;
      stop();
      scrollToHash(hash);
      focusNewPage(hash);
    });
    const giveUp = setTimeout(() => stop(), HEADING_WAIT_MS);
    const stop = () => {
      arrival.disconnect();
      clearTimeout(giveUp);
    };
    arrival.observe(document.body, { childList: true, subtree: true });
    return stop;
  }, [path]);
}

/** True when a click on a link should be left to the browser: new tab, new window, download, or another origin. */
export function leaveToBrowser(e: MouseEvent<HTMLAnchorElement>): boolean {
  const a = e.currentTarget;
  return (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    (a.target !== '' && a.target !== '_self') ||
    a.hasAttribute('download') ||
    a.origin !== window.location.origin
  );
}

/** Click handler for any same-origin link: navigates in place instead of reloading the page. */
export function followLink(e: MouseEvent<HTMLAnchorElement>) {
  if (leaveToBrowser(e)) return;
  e.preventDefault();
  navigate(e.currentTarget.getAttribute('href') ?? '/');
}
