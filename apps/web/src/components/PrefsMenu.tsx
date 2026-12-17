import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { SlideThumb } from './Presence';
import { MenuDotsBold } from './icons';

import { focusSoon } from '../lib/hooks';
import { EASE_OUT } from '../lib/motion';
import { useTheme, type ThemePref } from '../theme';

const THEMES: { id: ThemePref; label: string }[] = [
  { id: 'system', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

// Settles 8px down into place under the button; closing is a short fade so a second click never waits on it.
const POP = {
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.16, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } },
};

/** The "more" menu beside Connect. Theme is the only preference; the line under it says what Moor never collects. */
export function PrefsMenu() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useTheme();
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
            {...POP}
          >
            <div className="prefs__row">
              <span id="prefs-theme">Theme</span>
              <div className="prefs__seg" role="radiogroup" aria-labelledby="prefs-theme">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={theme === t.id}
                    onClick={() => setTheme(t.id)}
                  >
                    {theme === t.id && <SlideThumb className="prefs__thumb" group="prefs-theme" />}
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="prefs__note">
              Moor collects no analytics and reads nothing about your device.
            </p>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
