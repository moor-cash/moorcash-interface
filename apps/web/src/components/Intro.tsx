import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_OUT } from '../lib/motion';
import { IconChip } from './IconChip';
import { GlobalBold, ShieldCheckBold } from './icons';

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
          <div className="intro__row">
            <IconChip icon={ShieldCheckBold} hue="green" size={24} />
            <p>
              <b>Private.</b> What you hold in Moor, who you pay and how much. With a relayer, also
              which wallet paid and which wallet swapped.
            </p>
          </div>
          <div className="intro__row">
            <IconChip icon={GlobalBold} hue="brand" size={24} className="ic--public" />
            <p>
              <b>Seen on chain.</b> Deposits and withdrawals, with the wallet and amount, and each
              swap&apos;s pair and size. A private transaction sent from your own wallet shows you
              as the sender.
            </p>
          </div>
          <button type="button" className="intro__ok" onClick={dismiss}>
            Got it
          </button>
        </m.aside>
      )}
    </AnimatePresence>
  );
}
