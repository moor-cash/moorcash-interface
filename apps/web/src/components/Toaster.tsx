import { AnimatePresence, m } from 'motion/react';
import { CloseLinear } from './icons';

import { chainOf } from '../lib/market';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';
import { useSession } from '../lib/session';
import { Mark } from './Mark';
import { Swap } from './Presence';

// Rise 10px into place, sink 6px on the way out. The exit is shorter than the enter so a dismissed notice is gone
// before the hand moves on. No scale, so the text stays sharp while it moves.
const enter = { opacity: 0, y: 10 };
const shown = { opacity: 1, y: 0, transition: { duration: DURATION.med, ease: EASE_OUT } };
const leave = { opacity: 0, y: 6, transition: { duration: DURATION.fast, ease: EASE_OUT } };

/**
 * Short notices at the bottom of the screen for things that finish or fail while the user is looking elsewhere, and
 * the quiet "Switching to …" status while a network loads.
 */
export function Toaster() {
  const { toasts, dismissToast, switchingTo } = useSession();
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence initial={false} mode="popLayout">
        {switchingTo && (
          <m.div
            key="switching"
            layout
            className="toast toast--status"
            initial={enter}
            animate={shown}
            exit={leave}
            transition={SPRING.snappy}
          >
            <span className="toast__spin" aria-hidden="true" />
            <Swap k={switchingTo} y={0} enter={0.12} exit={0.1}>
              Switching to {chainOf(switchingTo).name}
            </Swap>
          </m.div>
        )}
        {toasts.map((t) => (
          <m.div
            key={t.id}
            layout
            className={`toast toast--${t.tone}`}
            initial={enter}
            animate={shown}
            exit={leave}
            transition={SPRING.snappy}
          >
            {/* A bang rather than a cross, so the mark can't be mistaken for the dismiss button beside it. */}
            {t.tone === 'ok' ? (
              <Mark tone="ok" chip={28} />
            ) : (
              <Mark tone="no" chip={28} glyph="warn" />
            )}
            <span className="toast__text">{t.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
              <CloseLinear size={16} aria-hidden="true" />
            </button>
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
