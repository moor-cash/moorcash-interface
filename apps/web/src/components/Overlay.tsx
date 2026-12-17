import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';

import { useDialogFocus } from '../lib/hooks';
import { DURATION, EASE_OUT, usePhone } from '../lib/motion';
import { useCountOpenOverlay } from '../lib/overlays';

export type OverlayProps = {
  open: boolean;
  onClose: () => void;
  /** The dialog's accessible name. */
  label: string;
  /**
   * How it looks above the phone breakpoint: a centred modal over a scrim, or a panel dropped from the top-right
   * corner with no scrim. Phones always get a bottom sheet.
   */
  desktop: 'modal' | 'panel';
  /** Bottom sheet at every width, for things that only exist on small screens (the header menu). */
  alwaysSheet?: boolean;
  className?: string;
  /** Focused when the dialog opens on a desktop. Phones keep focus put so the keyboard does not jump up. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Escape goes here first; returning true means a layer inside handled it and the dialog stays open. */
  onEscape?: () => boolean;
  children: ReactNode;
};

/**
 * Every Moor overlay goes through here, so all of them open, close and trap focus the same way: a draggable bottom
 * sheet on phones (Base UI Drawer), and a motion-animated modal or panel on larger screens.
 */
export function Overlay(props: OverlayProps) {
  const phone = usePhone();
  // A desktop corner panel leaves the page in view, so its clocks keep ticking beside it.
  useCountOpenOverlay(props.open && (phone || !!props.alwaysSheet || props.desktop === 'modal'));
  // Phones get the drawer's chunk while the page is idle, so the first sheet to open does not wait for it.
  const [warming, setWarming] = useState(false);
  useEffect(() => {
    if (!phone) return;
    let idle = 0;
    void loadSheet().then(() => {
      if (sheetWarmed || !('requestIdleCallback' in window)) return;
      idle = window.requestIdleCallback(() => {
        if (sheetWarmed) return;
        sheetWarmed = true;
        setWarming(true);
      });
    });
    return () => {
      if (idle) window.cancelIdleCallback(idle);
    };
  }, [phone]);
  const stopWarming = useCallback(() => setWarming(false), []);
  const warmup = warming && (
    <Suspense fallback={null}>
      <SheetWarmup onDone={stopWarming} />
    </Suspense>
  );
  // A sheet-only overlay on a wide screen (the header menu, hidden there) fetches the drawer on first open, not on load.
  const [opened, setOpened] = useState(props.open);
  if (props.open && !opened) setOpened(true);
  if (!phone && !props.alwaysSheet) return <DesktopLayer {...props} />;
  if (!phone && !opened) return null;
  // A closed sheet renders nothing, so it can wait for the drawer's chunk without a fallback.
  return (
    <Suspense fallback={null}>
      <PhoneSheet {...props} />
      {warmup}
    </Suspense>
  );
}

// The drawer and its dialog stack only matter on phones, so desktops never download them.
const loadSheet = () => import('./PhoneSheet');
const PhoneSheet = lazy(loadSheet);
const SheetWarmup = lazy(() => loadSheet().then((m) => ({ default: m.SheetWarmup })));
let sheetWarmed = false;

/** Seconds. The panel settles slightly before the 200 ms scrim fade completes. */
const PANEL_IN = 0.18;

function DesktopLayer(props: OverlayProps) {
  return createPortal(
    <AnimatePresence>{props.open && <DesktopDialog key="dialog" {...props} />}</AnimatePresence>,
    document.body,
  );
}

function DesktopDialog({
  onClose,
  label,
  desktop,
  className,
  initialFocus,
  onEscape,
  children,
}: OverlayProps) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogFocus(panel);
  const modal = desktop === 'modal';

  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>(
      'input, button:not([disabled]), a[href]',
    );
    (initialFocus?.current ?? first ?? panel.current)?.focus();
    // The page behind a modal stays put; scrollbar-gutter keeps the layout from shifting when its scrollbar goes.
    if (!modal) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = before;
    };
  }, [initialFocus, modal]);

  // The scrim fades on its own clock while the panel rises 12px a touch faster, so the panel lands before the page
  // behind finishes dimming. A modal closes in one frame, scrim and all: once someone has decided to leave, an exit
  // only holds them up. A corner panel hangs from the top, so it moves the other way and lifts 6px on a short exit.
  // No scale either way, which keeps text crisp through the move.
  const rise = modal ? 1 : -1;
  return (
    <m.div
      className={`ovl ${modal ? 'ovl--modal' : 'ovl--clear'}`}
      data-overlay=""
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {modal && (
        <m.div
          className="ovl__scrim"
          onPointerDown={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0 } }}
          transition={{ duration: DURATION.overlay, ease: EASE_OUT }}
        />
      )}
      <m.div
        ref={panel}
        className={`dpanel ${modal ? 'dpanel--modal' : 'dpanel--corner'} ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        initial={{ opacity: 0, y: 12 * rise }}
        animate={{ opacity: 1, y: 0, transition: { duration: PANEL_IN, ease: EASE_OUT } }}
        exit={
          modal
            ? { opacity: 0, transition: { duration: 0 } }
            : { opacity: 0, y: -6, transition: { duration: DURATION.fast, ease: EASE_OUT } }
        }
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          if (!onEscape?.()) onClose();
        }}
      >
        {children}
      </m.div>
    </m.div>
  );
}
