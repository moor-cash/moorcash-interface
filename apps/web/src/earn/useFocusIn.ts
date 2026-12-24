import { useEffect, useRef } from 'react';

/**
 * Takes focus when a view replaces the one that held it, so Escape and Tab keep working inside the dialog. A field
 * asks for `fine`: on a touch screen it would open the keyboard, so there the title keeps the focus.
 */
export function useFocusIn<T extends HTMLElement>(fine = false) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!fine || window.matchMedia?.('(pointer: fine)').matches)
      ref.current?.focus({ preventScroll: true });
  }, [fine]);
  return ref;
}
