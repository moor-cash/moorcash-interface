import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { EASE_OUT } from '../lib/motion';
import type { MenuBar } from '../lib/menuBar';

const OPEN_DELAY = 50;
// Long enough to forgive a pointer that cuts a corner on its way into the panel.
const CLOSE_DELAY = 250;
/** Matches the 860px breakpoint where chrome.css hides the desktop nav. */
const DESKTOP = '(min-width: 861px)';

export type TriggerProps = {
  ref: Ref<HTMLButtonElement>;
  'aria-expanded': boolean;
  'aria-controls': string;
  'aria-haspopup': 'menu';
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
};

// Drops 8px into place with no scale: a large panel that grows reads as slow. Leaving is a quick fade, so the next
// menu or click never waits on it.
const DROP = {
  initial: { opacity: 0, y: -8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      y: { duration: 0.15, ease: EASE_OUT },
      opacity: { duration: 0.1, ease: EASE_OUT },
    },
  },
  exit: { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } },
};

const items = (root: HTMLElement | null) =>
  Array.from(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

/**
 * A header dropdown: opens on hover with a short intent delay, or from the keyboard with Arrow Down. Picking an item,
 * Escape, Tab past the end or a click anywhere else closes it.
 */
export function NavMenu({
  id,
  bar,
  label,
  trigger,
  className,
  panelClassName,
  children,
}: {
  id: string;
  bar: MenuBar;
  label: string;
  trigger: (props: TriggerProps, toggle: () => void) => ReactNode;
  className?: string;
  panelClassName?: string;
  children: ReactNode;
}) {
  const open = bar.open === id;
  const { setOpen, schedule } = bar;
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Set when the keyboard opened the menu, so the first item takes focus once it renders.
  const focusFirst = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    // Escape also closes a menu opened by hover, while focus is still somewhere else on the page.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || root.current?.contains(document.activeElement)) return;
      setOpen(null);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    items(panel.current)[0]?.focus();
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(null);
    if (refocus) button.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const list = items(panel.current);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (i === -1) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      if (open) list[e.key === 'ArrowUp' ? list.length - 1 : 0]?.focus();
      else {
        focusFirst.current = true;
        setOpen(id);
      }
      return;
    }
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? list.length - 1
          : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[next]?.focus();
  };

  const triggerProps: TriggerProps = {
    ref: button,
    'aria-expanded': open,
    'aria-controls': panelId,
    'aria-haspopup': 'menu',
    onKeyDown,
  };

  return (
    <div
      ref={root}
      className={`nav__group ${className ?? ''}`}
      data-open={open || undefined}
      onPointerEnter={(e) => {
        // Below the desktop layout the phone menu takes over, so a stray mouse pointer must not open these.
        if (e.pointerType !== 'mouse' || !window.matchMedia(DESKTOP).matches) return;
        // Moving across from the other menu switches at once; arriving from elsewhere waits out a brush past.
        schedule(id, bar.open && bar.open !== id ? 0 : OPEN_DELAY);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') schedule(null, CLOSE_DELAY);
      }}
      onBlur={(e) => {
        if (open && !root.current?.contains(e.relatedTarget)) setOpen(null);
      }}
    >
      {trigger(triggerProps, () => setOpen(open ? null : id))}
      <AnimatePresence>
        {open && (
          <m.div
            ref={panel}
            id={panelId}
            className={`nav__drop ${panelClassName ?? ''}`}
            role="menu"
            aria-label={label}
            onKeyDown={onKeyDown}
            onClick={(e) => {
              // A keyboard pick (detail 0) hands focus back to the trigger; a mouse pick leaves no ring behind.
              if ((e.target as HTMLElement).closest('[role="menuitem"]')) close(e.detail === 0);
            }}
            {...DROP}
          >
            {children}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
