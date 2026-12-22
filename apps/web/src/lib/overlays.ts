import { useEffect } from 'react';

let openCount = 0;
let uncover = 0;
/** Longer than any overlay takes to close. */
const EXIT_MS = 320;
const closeListeners = new Set<() => void>();

/** True while a covering overlay is up. Page clocks skip their ticks then, so an open sheet never competes with them. */
export const anyOverlayOpen = () => openCount > 0;

/** Runs `listener` each time the last covering overlay closes, so a paused clock can catch up at once. */
export function onAllOverlaysClosed(listener: () => void) {
  closeListeners.add(listener);
  return () => {
    closeListeners.delete(listener);
  };
}

export function useCountOpenOverlay(open: boolean) {
  useEffect(() => {
    if (!open) return;
    openCount += 1;
    // The page's own animations rest with its clocks (index.css): left running under a dialog, they cost its list half
    // its frames on a slow machine.
    clearTimeout(uncover);
    document.documentElement.toggleAttribute('data-covered', true);
    return () => {
      openCount -= 1;
      if (openCount > 0) return;
      // Not before the dialog has finished leaving, or everything behind it starts up during its exit.
      uncover = window.setTimeout(
        () => document.documentElement.toggleAttribute('data-covered', false),
        EXIT_MS,
      );
      closeListeners.forEach((listener) => listener());
    };
  }, [open]);
}
