import { AnimatePresence, m } from 'motion/react';
import { ExclamationMark, X } from '@phosphor-icons/react';

import { chainOf } from '../lib/market';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';
import { useSession } from '../lib/session';
import { Mark } from './Mark';
import { Swap } from './Presence';

const enter = { opacity: 0, y: 12, scale: 0.98 };
const shown = { opacity: 1, y: 0, scale: 1 };
const leave = { opacity: 0, scale: 0.98, transition: { duration: DURATION.fast, ease: EASE_OUT } };

/**
 * Short notices at the bottom of the screen for things that finish or fail while the user is looking elsewhere, and
 * the quiet "Switching to …" status while a network loads.
 */
export function Toaster() {
  const { toasts, dismissToast, switchingTo } = useSession();
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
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
              <Mark tone="ok" size={20} />
            ) : (
              <Mark tone="no" size={20} icon={ExclamationMark} />
            )}
            <span className="toast__text">{t.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
              <X size={14} weight="bold" aria-hidden="true" />
            </button>
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
