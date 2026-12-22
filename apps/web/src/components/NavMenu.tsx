import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { AnimatePresence, m, useIsPresent } from 'motion/react';

import { exitTween } from '../lib/motion';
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

// Grows out of its trigger (the transform-origin in chrome.css) on a long-tailed ease-out, while the rows inside
// follow a beat behind (ux-chrome.css). Only transform and opacity move, so the compositor carries it alone. Leaving
// is a short fade, so the next menu or click never waits on it.
const DROP = {
  initial: { opacity: 0, y: -6, scale: 0.97 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
  },
  exit: { opacity: 0, y: -2, scale: 0.985, transition: exitTween(0.12) },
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
          <DropPanel
            ref={panel}
            id={panelId}
            className={`nav__drop ${panelClassName ?? ''}`}
            label={label}
            onKeyDown={onKeyDown}
            onPick={(e) => {
              // A keyboard pick (detail 0) hands focus back to the trigger; a mouse pick leaves no ring behind.
              if ((e.target as HTMLElement).closest('[role="menuitem"]')) close(e.detail === 0);
            }}
          >
            {children}
          </DropPanel>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The open panel. While it fades out it lets the pointer through, so a click meant for the page is never eaten. */
function DropPanel({
  ref,
  id,
  className,
  label,
  onKeyDown,
  onPick,
  children,
}: {
  ref: Ref<HTMLDivElement>;
  id: string;
  className: string;
  label: string;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onPick: (e: MouseEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const present = useIsPresent();
  return (
    <m.div
      ref={ref}
      id={id}
      className={className}
      role="menu"
      aria-label={label}
      style={{ pointerEvents: present ? 'auto' : 'none' }}
      onKeyDown={onKeyDown}
      onClick={onPick}
      {...DROP}
    >
      {children}
    </m.div>
  );
}
