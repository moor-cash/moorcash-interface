import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AltArrowDownLinear, CheckLinear } from '../components/icons';

import { DURATION, EASE_EXIT } from '../lib/motion';

type Option<T extends string> = { id: T; label: string };

/** The menu grows out of its trigger on the app's menu curve, and leaves faster than it came. */
const MENU_EASE = [0.16, 1, 0.3, 1] as const;
const MENU_MOTION = {
  initial: { opacity: 0, y: -4, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.med, ease: MENU_EASE } },
  exit: { opacity: 0, y: -2, scale: 0.98, transition: { duration: 0.14, ease: EASE_EXIT } },
};

/**
 * The list's sort order, in the app's own control language instead of the OS select. Arrow keys move between the
 * options, Enter or Space picks one, and Escape or a click elsewhere closes the menu and hands focus back.
 */
export function SortMenu<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.id === value) ?? options[0];

  const items = () =>
    Array.from(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    const picked = items().find((el) => el.getAttribute('aria-checked') === 'true');
    (picked ?? items()[0])?.focus();
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      e.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="rl-sortmenu" ref={root}>
      <button
        ref={button}
        type="button"
        className="rl-sortmenu__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${label}: ${current?.label ?? ''}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span>{current?.label}</span>
        <AltArrowDownLinear size={16} className="rl-sortmenu__caret" aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          <m.div
            id={menuId}
            role="menu"
            aria-label={label}
            className="rl-sortmenu__panel"
            {...MENU_MOTION}
            onKeyDown={onMenuKey}
          >
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={o.id === value}
                className="rl-sortmenu__opt"
                onClick={() => {
                  onChange(o.id);
                  close();
                }}
              >
                {o.label}
                {o.id === value && <CheckLinear size={16} aria-hidden="true" />}
              </button>
            ))}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
