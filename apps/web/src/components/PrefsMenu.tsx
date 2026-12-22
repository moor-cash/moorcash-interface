import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { SlideThumb } from './Presence';
import { MenuDotsBold } from './icons';

import { focusSoon } from '../lib/hooks';
import { POPOVER } from '../lib/motion';
import { useTheme, type ThemePref } from '../theme';

// The shared popover shape on the header menus' long-tailed ease-out, so this panel opens like the ones beside it.
const PANEL = {
  ...POPOVER,
  animate: {
    ...POPOVER.animate,
    transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
  },
};

const THEMES: { id: ThemePref; label: string }[] = [
  { id: 'system', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** The theme switch, in the header's menu and in the phone sheet. */
export function ThemeRow({ id }: { id: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <div className="prefs__row">
      <span id={id}>Theme</span>
      <div className="prefs__seg" role="radiogroup" aria-labelledby={id}>
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={theme === t.id}
            onClick={() => setTheme(t.id)}
          >
            {theme === t.id && <SlideThumb className="prefs__thumb" group={id} />}
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The "more" menu beside Connect. Theme is the only preference; the line under it says what Moor never collects. */
export function PrefsMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const cancelFocus = focusSoon(() =>
      panel.current?.querySelector<HTMLElement>('[aria-checked="true"]'),
    );
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      cancelFocus();
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div
      className="prefs"
      ref={root}
      onBlur={(e) => {
        if (open && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={button}
        className="prefs__btn"
        aria-label="Preferences"
        aria-expanded={open}
        aria-controls="prefs-panel"
        onClick={() => setOpen((v) => !v)}
      >
        <MenuDotsBold size={24} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          <m.div
            ref={panel}
            id="prefs-panel"
            className="prefs__panel"
            role="group"
            aria-label="Preferences"
            {...PANEL}
          >
            <ThemeRow id="prefs-theme" />
            <p className="prefs__note">
              Moor collects no analytics and reads nothing about your device.
            </p>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
