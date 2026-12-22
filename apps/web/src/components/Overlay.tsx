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
import { AnimatePresence, m, useIsPresent } from 'motion/react';

import { useDialogFocus } from '../lib/hooks';
import { exitTween, usePhone } from '../lib/motion';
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

/**
 * A modal rises 24px from 96% while the scrim dims with it, and sinks back the way it came. Its transform is one
 * string, so the browser's compositor runs it and mounting a long list never holds a frame of it back. A corner panel hangs from the header, so it grows down out of its corner instead.
 * Both open on one long-tailed ease-out and move only transform and opacity, so the first frames never stutter on a
 * filter repaint. Both leave faster than they came, and the scrim fades with them rather than vanishing in one frame.
 */
const OPEN = { duration: 0.24, ease: [0.16, 1, 0.3, 1] } as const;
const MODAL = {
  initial: { opacity: 0, transform: 'translateY(24px) scale(0.96)' },
  animate: {
    opacity: 1,
    transform: 'translateY(0px) scale(1)',
    transition: { ...OPEN, duration: 0.36, opacity: { duration: 0.2, ease: 'easeOut' } },
  },
  exit: {
    opacity: 0,
    transform: 'translateY(16px) scale(0.975)',
    transition: { duration: 0.2, ease: [0.4, 0, 0.2, 1] },
  },
} as const;
const CORNER = {
  initial: { opacity: 0, y: -6, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1, transition: OPEN },
  exit: { opacity: 0, y: -4, scale: 0.985, transition: exitTween(0.14) },
};
const SCRIM = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.24, ease: 'easeOut' } },
  exit: { opacity: 0, transition: { duration: 0.2, ease: 'easeOut' } },
} as const;

let locks = 0;
let overflowBefore = '';

/** Holds the page still until every modal that asked for it is gone; two of them may close in either order. */
function lockScroll() {
  const { style } = document.documentElement;
  if (locks === 0) {
    overflowBefore = style.overflow;
    style.overflow = 'hidden';
  }
  locks += 1;
  return () => {
    locks -= 1;
    if (locks === 0) style.overflow = overflowBefore;
  };
}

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
    return lockScroll();
  }, [initialFocus, modal]);

  // A closing layer stays on screen for its exit; it must not catch the clicks meant for the page under it.
  const present = useIsPresent();
  return (
    <m.div
      className={`ovl ${modal ? 'ovl--modal' : 'ovl--clear'}`}
      data-overlay=""
      style={{ pointerEvents: present ? 'auto' : 'none' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {modal && <m.div className="ovl__scrim" onPointerDown={onClose} {...SCRIM} />}
      <m.div
        ref={panel}
        className={`dpanel ${modal ? 'dpanel--modal' : 'dpanel--corner'} ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        {...(modal ? MODAL : CORNER)}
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
