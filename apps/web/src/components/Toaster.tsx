import { useCallback, useEffect, useEffectEvent, useRef, useState, type Ref } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { CloseLinear } from './icons';

import { chainOf } from '../lib/market';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';
import { useSession, type Toast } from '../lib/session';
import { Mark } from './Mark';
import { Swap } from './Presence';

/** How long a notice stays up while nobody is pointing at or focused on the stack. */
const LIFE_MS = 5000;
/** Never more than this many notices at once; a new one pushes the oldest out. */
const MAX_SHOWN = 3;

// Rise 12px into place, fade and settle 4px down on the way out. The exit is shorter than the enter so a dismissed
// notice is gone before the hand moves on. No scale, so the text stays sharp while it moves.
const enter = { opacity: 0, y: 12 };
const shown = { opacity: 1, y: 0, transition: { duration: DURATION.med, ease: EASE_OUT } };
const leave = { opacity: 0, y: 4, transition: { duration: DURATION.exit, ease: EASE_OUT } };

/**
 * Keeps its own copy of the session's notices so one can stay on screen while the pointer rests on the stack. The
 * session drops a notice on a fixed timer; here only new ids are taken from it, and each notice leaves on its own
 * pausable clock or when dismissed.
 */
function useNoticeStack(source: Toast[]) {
  const [state, setState] = useState({ source, list: [] as Toast[], seen: [] as number[] });
  if (state.source !== source) {
    const fresh = source.filter((t) => !state.seen.includes(t.id));
    setState({
      source,
      list: [...state.list, ...fresh].slice(-MAX_SHOWN),
      seen: [...state.seen, ...fresh.map((t) => t.id)].slice(-20),
    });
  }
  const remove = useCallback(
    (id: number) => setState((s) => ({ ...s, list: s.list.filter((t) => t.id !== id) })),
    [],
  );
  return [state.list, remove] as const;
}

/** Calls `onDone` after LIFE_MS of unpaused time; pausing keeps what is left of the clock. */
function useLifetime(paused: boolean, onDone: () => void) {
  const left = useRef(LIFE_MS);
  // Only a change in `paused` restarts the clock; a parent re-render must not.
  const done = useEffectEvent(onDone);
  useEffect(() => {
    if (paused) return;
    const start = Date.now();
    const timer = window.setTimeout(() => done(), left.current);
    return () => {
      window.clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - start));
    };
  }, [paused]);
}

function Notice({
  toast,
  paused,
  onClose,
  ref,
}: {
  toast: Toast;
  paused: boolean;
  onClose: (id: number) => void;
  ref?: Ref<HTMLDivElement>;
}) {
  const close = useCallback(() => onClose(toast.id), [onClose, toast.id]);
  useLifetime(paused, close);
  return (
    <m.div
      ref={ref}
      layout
      className={`toast toast--${toast.tone}`}
      initial={enter}
      animate={shown}
      exit={leave}
      transition={SPRING.snappy}
    >
      {/* A bang rather than a cross, so the mark can't be mistaken for the dismiss button beside it. */}
      {toast.tone === 'ok' ? (
        <Mark tone="ok" chip={28} />
      ) : (
        <Mark tone="no" chip={28} glyph="warn" />
      )}
      <span className="toast__text">{toast.text}</span>
      <button type="button" aria-label="Dismiss" onClick={close}>
        <CloseLinear size={16} aria-hidden="true" />
      </button>
      {/* Drains over the notice's life and stops with it while the stack is held. */}
      <span
        className="toast__life"
        style={{ animationDuration: `${LIFE_MS}ms` }}
        aria-hidden="true"
      />
    </m.div>
  );
}

/**
 * Short notices at the bottom of the screen for things that finish or fail while the user is looking elsewhere, and
 * the quiet "Switching to …" status while a network loads. Pointing at or focusing the stack holds every notice.
 */
export function Toaster() {
  const { toasts, dismissToast, switchingTo } = useSession();
  const [list, remove] = useNoticeStack(toasts);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // A notice that leaves from under a still pointer fires no pointerleave; an empty stack is never held.
  if (list.length === 0 && (hovered || focused)) {
    setHovered(false);
    setFocused(false);
  }
  const paused = hovered || focused;
  const close = useCallback(
    (id: number) => {
      remove(id);
      dismissToast(id);
    },
    [remove, dismissToast],
  );

  return (
    <div
      className="toasts"
      role="status"
      aria-live="polite"
      data-paused={paused || undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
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
        {list.map((t) => (
          <Notice key={t.id} toast={t} paused={paused} onClose={close} />
        ))}
      </AnimatePresence>
    </div>
  );
}
