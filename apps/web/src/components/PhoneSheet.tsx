import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Drawer } from '@base-ui/react/drawer';

import { returnTarget } from '../lib/hooks';
import type { OverlayProps } from './Overlay';

/**
 * The drawer registers its swipe variables as non-inherited the first time a popup mounts, and every
 * CSS.registerProperty call restyles the whole document. Registering the same definitions when this chunk loads (while
 * the page is idle) moves that restyle out of the tap; the drawer's own later call then throws and is ignored.
 */
function registerDrawerVars() {
  if (typeof CSS === 'undefined' || !('registerProperty' in CSS)) return;
  const vars: [name: string, syntax: string, initialValue: string][] = [
    ['--drawer-swipe-movement-x', '<length>', '0px'],
    ['--drawer-swipe-movement-y', '<length>', '0px'],
    ['--drawer-snap-point-offset', '<length>', '0px'],
    ['--drawer-swipe-progress', '<number>', '0'],
    ['--drawer-swipe-strength', '<number>', '1'],
  ];
  for (const [name, syntax, initialValue] of vars) {
    try {
      CSS.registerProperty({ name, syntax, inherits: false, initialValue });
    } catch {
      // Already registered.
    }
  }
}
registerDrawerVars();

/**
 * Where focus goes when the sheet closes. Safari does not focus a button that is tapped, so the page itself or a plain
 * container held focus before; the drawer would then pick the first link on the page, "Skip to content", and show it.
 * Focus had no place then, so it gets none back.
 */
function focusAfter(opener: HTMLElement | null, sheet: HTMLElement | null) {
  if (!opener || (opener.tabIndex < 0 && !opener.closest('[aria-modal="true"]'))) return false;
  return returnTarget(opener, sheet);
}

export default function PhoneSheet({
  open,
  onClose,
  label,
  className,
  onEscape,
  children,
}: OverlayProps) {
  // Our triggers are plain buttons, not Drawer.Trigger, so the sheet records where focus was before it opened.
  const returnFocus = useRef<HTMLElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) returnFocus.current = document.activeElement as HTMLElement | null;
  }, [open]);

  // The tap mounts the drawer with an empty body and the body follows in its own task, so neither task holds the
  // drawer's setup and the sheet's content together. The empty shell stays hidden (data-pending) in case a frame
  // paints between the two. The body stays until the closing slide ends.
  const [body, setBody] = useState(false);
  useEffect(() => {
    if (!open || body) return;
    const task = setTimeout(() => setBody(true));
    return () => clearTimeout(task);
  }, [open, body]);

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        // Escape and the Android back gesture (a close watcher) reach a layer inside the sheet first.
        const escape = details.reason === 'escape-key' || details.reason === 'close-watcher';
        if (escape && onEscape?.()) {
          details.cancel();
          return;
        }
        onClose();
      }}
      onOpenChangeComplete={(opened) => {
        // The sheet takes focus itself rather than its first field, so no input pulls the keyboard up. It waits for
        // the slide to finish: focusing in the opening frame forces a layout while the sheet is still mounting.
        if (opened) popup.current?.focus({ preventScroll: true });
        else setBody(false);
      }}
    >
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="ovl ovl--sheet" data-overlay="" />
          <Drawer.Viewport className="msheet-vp">
            <Drawer.Popup
              ref={popup}
              className={`msheet ${className ?? ''}`}
              data-overlay=""
              data-pending={body ? undefined : ''}
              initialFocus={false}
              finalFocus={() => focusAfter(returnFocus.current, popup.current)}
            >
              <div className="msheet__handle" aria-hidden="true" />
              <Drawer.Title className="sr-only">{label}</Drawer.Title>
              {body && children}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}

/**
 * Mounts one closed, kept-mounted drawer and drops it after a frame. Running the drawer's render path once while the
 * page is idle means the first real sheet to open does not pay for that work in the tap.
 */
export function SheetWarmup({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const frame = requestAnimationFrame(onDone);
    return () => cancelAnimationFrame(frame);
  }, [onDone]);
  return (
    <Drawer.Root open={false}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal keepMounted>
          <Drawer.Backdrop className="ovl ovl--sheet" />
          <Drawer.Viewport className="msheet-vp">
            <Drawer.Popup className="msheet" initialFocus={false}>
              <Drawer.Title className="sr-only">Warm-up</Drawer.Title>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}
