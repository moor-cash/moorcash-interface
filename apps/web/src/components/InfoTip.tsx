import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { termLabel } from './termLabel';
import { exitTween, SPRING, tween } from '../lib/motion';

type Tone = 'info' | 'caution';

type Props = {
  /** The explanation. Plain text or inline text formatting; it is not interactive, so no links. */
  children: ReactNode;
  /** Accessible name of the (?) button, such as "What is a Moor address?". */
  label: string;
  /** info draws a quiet (?); caution draws an amber (!) for things that can cost money or privacy. */
  tone?: Tone | undefined;
  className?: string | undefined;
  /** Drawn in place of the (?), for a tip that hangs off a small labelled pill instead of a term. */
  face?: ReactNode;
};

type Place = { top: number; left: number; side: 'top' | 'bottom'; originX: number };

const GAP = 8;
const EDGE = 8;
const HOVER_OPEN_MS = 80;
const HOVER_CLOSE_MS = 120;

/** Above the trigger when there is room, otherwise below; always kept 8px inside the viewport. */
function place(trigger: DOMRect, bubble: { width: number; height: number }): Place {
  const vw = document.documentElement.clientWidth;
  const above = trigger.top - GAP - bubble.height;
  const side = above >= EDGE ? 'top' : 'bottom';
  const top = side === 'top' ? above : trigger.bottom + GAP;
  const centre = trigger.left + trigger.width / 2;
  const left = Math.min(Math.max(centre - bubble.width / 2, EDGE), vw - bubble.width - EDGE);
  return { top, left, side, originX: centre - left };
}

/**
 * A small (?) or (!) next to a term. On a mouse it opens on hover or keyboard focus; on touch a tap opens it and a
 * second tap, a tap elsewhere or Escape closes it. A click on desktop pins it open the same way. Screen readers get
 * the text as the button's description, so it is read without opening anything.
 */
export function InfoTip({ children, label, tone = 'info', className, face }: Props) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<Place | null>(null);

  const clearTimer = () => window.clearTimeout(timer.current);
  const close = useCallback(() => {
    clearTimer();
    setOpen(false);
    setPinned(false);
  }, []);
  const later = (fn: () => void, ms: number) => {
    clearTimer();
    timer.current = window.setTimeout(fn, ms);
  };

  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    const bubble = bubbleRef.current;
    if (!trigger || !bubble) return;
    // Its laid-out size: the rect of a bubble still growing into place is a little too small.
    const size = { width: bubble.offsetWidth, height: bubble.offsetHeight };
    setPos(place(trigger.getBoundingClientRect(), size));
  }, []);

  // Measured before paint, so the bubble never shows a frame at its old spot.
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || bubbleRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [open, close, measure]);

  useEffect(() => clearTimer, []);

  const hoverIn = (e: ReactPointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    later(() => setOpen(true), HOVER_OPEN_MS);
  };
  const hoverOut = (e: ReactPointerEvent) => {
    if (e.pointerType !== 'mouse' || pinned) return;
    later(() => setOpen(false), HOVER_CLOSE_MS);
  };

  const style: { top: number; left: number; transformOrigin?: string; visibility?: 'hidden' } = pos
    ? {
        top: pos.top,
        left: pos.left,
        transformOrigin: `${pos.originX}px ${pos.side === 'top' ? '100%' : '0%'}`,
      }
    : { top: 0, left: 0, visibility: 'hidden' };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`itip itip--${tone}${className ? ` ${className}` : ''}`}
        aria-label={label}
        aria-describedby={id}
        data-open={open || undefined}
        onPointerEnter={hoverIn}
        onPointerLeave={hoverOut}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => {
          if (!pinned) close();
        }}
        onClick={() => {
          clearTimer();
          if (open && pinned) close();
          else {
            setOpen(true);
            setPinned(true);
          }
        }}
        onKeyDown={(e) => {
          // Escape closes the tip without also closing a dialog the tip sits in.
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            close();
          }
        }}
      >
        {/* Drawn, not typed: a font's ? sits wherever its metrics put it, off the disc's centre. */}
        {face ?? (
          <svg
            className="itip__glyph"
            viewBox="0 0 12 12"
            width="12"
            height="12"
            aria-hidden="true"
          >
            {tone === 'caution' ? (
              <>
                <path d="M6 3.2v3.6" />
                <circle cx={6} cy={9} r={0.8} />
              </>
            ) : (
              <>
                <path d="M4.6 4.7a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.8.6-.8 1.1v.2" />
                <circle cx={6} cy={9.1} r={0.8} />
              </>
            )}
          </svg>
        )}
      </button>
      <span id={id} hidden>
        {children}
      </span>
      {createPortal(
        <AnimatePresence>
          {open && (
            <m.div
              ref={bubbleRef}
              className={`itip-pop itip-pop--${tone}`}
              style={style}
              aria-hidden="true"
              // Grows out of the (?) it points at (the transform-origin above), on a spring with no overshoot.
              initial={{ opacity: 0, scale: 0.96, y: pos?.side === 'bottom' ? -3 : 3 }}
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
                transition: { default: SPRING.snappy, opacity: tween(0.14) },
              }}
              exit={{ opacity: 0, scale: 0.98, transition: exitTween(0.1) }}
              onPointerEnter={(e) => e.pointerType === 'mouse' && clearTimer()}
              onPointerLeave={hoverOut}
            >
              {children}
            </m.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

type TermProps = {
  children: ReactNode;
  /** The explanation shown by the (?). */
  tip: ReactNode;
  /** Accessible name of the (?); defaults to termLabel(term) when the term is plain text. */
  label?: string | undefined;
  tone?: Tone | undefined;
  className?: string | undefined;
};

/**
 * A label with its (?) attached. The no-break space keeps the icon on the same line as the last word, so it never
 * wraps onto a line of its own.
 */
export function Term({ children, tip, label, tone, className }: TermProps) {
  const name = label ?? (typeof children === 'string' ? termLabel(children) : 'More about this');
  const icon = (
    <InfoTip label={name} tone={tone}>
      {tip}
    </InfoTip>
  );
  // Chrome will still break before an inline-block after a no-break space, so the last word and the icon share a
  // nowrap box instead.
  if (typeof children === 'string') {
    const cut = children.trimEnd().lastIndexOf(' ');
    return (
      <span className={className ? `term ${className}` : 'term'}>
        {cut > 0 && children.slice(0, cut + 1)}
        <span className="term__tail">
          {children.slice(cut + 1).trimEnd()}
          {'\u00a0'}
          {icon}
        </span>
      </span>
    );
  }
  return (
    <span className={className ? `term ${className}` : 'term'}>
      {children}
      {'\u00a0'}
      {icon}
    </span>
  );
}
