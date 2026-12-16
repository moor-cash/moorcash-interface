import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';

import { useDialogFocus } from '../lib/hooks';
import { DURATION, EASE_OUT, SPRING, usePhone } from '../lib/motion';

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
 * sheet on phones (vaul), and a motion-animated modal or panel on larger screens.
 */
export function Overlay(props: OverlayProps) {
  const phone = usePhone();
  // A sheet-only overlay on a wide screen (the header menu, hidden there) fetches vaul on first open, not on load.
  const [opened, setOpened] = useState(props.open);
  if (props.open && !opened) setOpened(true);
  if (!phone && !props.alwaysSheet) return <DesktopLayer {...props} />;
  if (!phone && !opened) return null;
  // A closed sheet renders nothing, so it can wait for vaul's chunk without a fallback.
  return (
    <Suspense fallback={null}>
      <PhoneSheet {...props} />
    </Suspense>
  );
}

// vaul and its dialog stack only matter on phones, so desktops never download them.
const PhoneSheet = lazy(() => import('./PhoneSheet'));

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

  return (
    <m.div
      className={`ovl ${modal ? 'ovl--modal' : 'ovl--clear'}`}
      data-overlay=""
      data-lenis-prevent=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: DURATION.fast, ease: EASE_OUT } }}
      transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <m.div
        ref={panel}
        className={`dpanel ${modal ? 'dpanel--modal' : 'dpanel--corner'} ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        initial={{ opacity: 0, scale: 0.97, y: modal ? 8 : -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{
          opacity: 0,
          scale: 0.98,
          y: modal ? 4 : -4,
          transition: { duration: DURATION.fast, ease: EASE_OUT },
        }}
        transition={SPRING.soft}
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
