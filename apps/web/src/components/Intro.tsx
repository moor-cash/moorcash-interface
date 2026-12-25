import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_OUT } from '../lib/motion';

const KEY = 'moor.intro.seen';

/** Shown once on a device, under the card: what Moor hides and what stays public. */
export function Intro() {
  const [show, setShow] = useState(() => {
    try {
      return localStorage.getItem(KEY) !== '1';
    } catch {
      return true;
    }
  });
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      // Storage blocked: the note shows again next visit.
    }
    setShow(false);
  };

  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.aside
          className="intro"
          aria-label="What stays private"
          exit={{ opacity: 0, height: 0, marginTop: 0 }}
          transition={{ duration: DURATION.med, ease: EASE_OUT }}
        >
          <dl className="intro__list">
            <dt>Hidden</dt>
            <dd>Who gets a private payment, and how much.</dd>
            <dt>Public</dt>
            <dd>
              Deposits, withdrawals and swap amounts. Your wallet too, if you send without a
              relayer.
            </dd>
          </dl>
          <button type="button" className="intro__ok" onClick={dismiss}>
            Got it
          </button>
        </m.aside>
      )}
    </AnimatePresence>
  );
}
