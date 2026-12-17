import { useEffect } from 'react';

let openCount = 0;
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
    return () => {
      openCount -= 1;
      if (openCount === 0) closeListeners.forEach((listener) => listener());
    };
  }, [open]);
}
