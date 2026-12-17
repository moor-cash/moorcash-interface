import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DURATION, EASE_OUT, prefersReducedMotion } from './motion';

/** A value that shows for a moment, then clears; restarting cancels the previous timer. */
export function useFlash<T>(empty: T) {
  const [value, setValue] = useState<T>(empty);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback(
    (v: T, ms = 1400) => {
      window.clearTimeout(timer.current);
      setValue(v);
      timer.current = window.setTimeout(() => setValue(empty), ms);
    },
    [empty],
  );
  return [value, flash] as const;
}

/** Runs a callback after a delay unless the component unmounts first. */
export function useLater() {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useCallback((fn: () => void, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(fn, ms);
  }, []);
}

/** Matches the --d-exit keyframe exits in index.css, so the dialog unmounts the moment its exit ends. */
const EXIT_MS = DURATION.exit * 1000;

/**
 * Plays a short exit before a pointer-driven close. Keyboard closes stay instant, and so does
 * everything when the user asks for reduced motion.
 */
export function useExit(onClose: () => void) {
  const [leaving, setLeaving] = useState(false);
  const later = useLater();
  const leave = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      return;
    }
    setLeaving(true);
    later(onClose, EXIT_MS);
  }, [onClose, later]);
  return [leaving, leave] as const;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Where focus goes once a dialog closes: its opener while that is still usable, else a dialog still open underneath
 * (the wallet panel under the sign dialog), else the page. `closing` is the dialog on its way out, if still mounted.
 */
export function returnTarget(opener: HTMLElement | null, closing?: Element | null) {
  // The opener may be gone (a "Sign to …" button once unlocked) or disabled ("Review swap" once the amount clears).
  if (opener?.isConnected && !opener.matches(':disabled')) return opener;
  const under = [...document.querySelectorAll('[aria-modal="true"]')].find(
    (d) => !closing || !(d === closing || d.contains(closing) || closing.contains(d)),
  );
  return (
    under?.querySelector<HTMLElement>(FOCUSABLE) ??
    document.querySelector<HTMLElement>('#panel .act:not(:disabled)') ??
    document.getElementById('main')
  );
}

/** Keeps Tab inside a modal panel and hands focus back to whatever opened it. */
export function useDialogFocus(panel: RefObject<HTMLElement | null>) {
  // Read during the first render, before autoFocus inside the panel moves focus away from the opener.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !panel.current) return;
      const root = panel.current;
      // Tab stops on one radio per group (the checked one), so the other radios can't be the first or last stop.
      const checkedGroups = new Set(
        [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].map(
          (r) => r.name,
        ),
      );
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) =>
          !(
            el instanceof HTMLInputElement &&
            el.type === 'radio' &&
            !el.checked &&
            checkedGroups.has(el.name)
          ),
      );
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const inside = root.contains(document.activeElement);
      // A dialog opened over this one (the sign dialog over the wallet panel) keeps Tab to itself.
      const over = document.activeElement?.closest('[aria-modal="true"]');
      if (!inside && over && root.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING)
        return;
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const el = panel.current;
    return () => {
      document.removeEventListener('keydown', onKey);
      // Checked a tick later: StrictMode re-runs this effect without removing the panel, and focus must stay inside it then.
      window.setTimeout(() => {
        if (el?.isConnected) return;
        returnTarget(opener)?.focus();
      }, 0);
    };
  }, [panel, opener]);
}

let lastPointerDown = -Infinity;
if (typeof document !== 'undefined')
  document.addEventListener(
    'pointerdown',
    () => {
      lastPointerDown = performance.now();
    },
    { capture: true, passive: true },
  );

/**
 * Moves focus into something that just opened. After a key press it moves at once, so arrow keys keep working
 * without a gap. After a tap it waits until the opening frame has painted: focusing a freshly mounted panel forces
 * its style and layout inside the tap's task, the single largest cost of opening a popover on a phone. The popover
 * is drawn at its anchor, so the scroll check is skipped as well.
 */
export function focusSoon(target: () => HTMLElement | null | undefined): () => void {
  const run = () => target()?.focus({ preventScroll: true });
  if (performance.now() - lastPointerDown > 1000) {
    run();
    return () => {};
  }
  let timer = 0;
  const frame = requestAnimationFrame(() => {
    timer = window.setTimeout(run);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/**
 * A button that opens a list of choices. Opening focuses the current choice, arrow keys move between
 * choices, and Escape or picking one hands focus back to the button.
 */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[data-choice]:not(:disabled)') ?? []),
    ];
    const search = root.current?.querySelector<HTMLInputElement>('[data-search]');
    const current =
      items().find((b) => {
        const c = b.getAttribute('aria-current');
        return c !== null && c !== 'false';
      }) ?? items()[0];
    const cancelFocus = focusSoon(() => search ?? current);
    // A review sheet opened from inside the popover sits on top; clicks and Escape there belong to the sheet.
    const onTop = () => !!document.querySelector('.sheet');
    const onDown = (e: MouseEvent) => {
      if (!onTop() && !root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (onTop()) return;
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const list = items();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      // In the search box Home and End move the text cursor; Up and Down step into the list.
      if (i === -1 && (e.key === 'Home' || e.key === 'End')) return;
      e.preventDefault();
      if (i === -1) {
        list[e.key === 'ArrowUp' ? list.length - 1 : 0]?.focus();
        return;
      }
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? list.length - 1
            : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      list[next]?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      cancelFocus();
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);
  return { open, setOpen, root, trigger, pick };
}

/** The value once it has held still for `ms`, so a warning tied to typing waits for a pause instead of flickering per key. */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(value, settled)) return;
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, settled, ms]);
  return settled;
}
/**
 * Eases `outer` to the size `inner` takes, each time it changes. The move is one Web Animation from the old size to
 * the new, started from the resize observer: no React state, so nothing re-renders while it runs, and the observer
 * reads the size it is handed instead of measuring the page.
 */
export function useSizeFollow(
  outer: RefObject<HTMLElement | null>,
  inner: RefObject<HTMLElement | null>,
  axis: 'width' | 'height',
  off = false,
) {
  useLayoutEffect(() => {
    const box = outer.current;
    const el = inner.current;
    if (off || !box || !el || typeof ResizeObserver === 'undefined') return;
    let last = -1;
    let anim: Animation | null = null;
    const stop = () => {
      anim?.cancel();
      anim = null;
      // Height clips while it moves so content never spills past the frame; at rest focus rings must not be cut.
      if (axis === 'height') box.style.overflow = '';
      delete box.dataset.sizing;
    };
    const ro = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];
      const next = size
        ? axis === 'width'
          ? size.inlineSize
          : size.blockSize
        : axis === 'width'
          ? el.offsetWidth
          : el.offsetHeight;
      const prev = last;
      last = next;
      if (prev < 0 || prev === next) return;
      // Mid-move, start from where the box is now, so a second change bends the motion instead of jumping.
      const from = anim ? parseFloat(getComputedStyle(box)[axis]) || prev : prev;
      stop();
      if (prefersReducedMotion() || typeof box.animate !== 'function') return;
      // A Reveal or a nested follower inside is already easing its own height; following it frame by frame is the
      // smooth path, and a second animation on top would restart every frame and trail it.
      if (
        axis === 'height' &&
        el.querySelector('.reveal[data-phase="enter"], .reveal[data-phase="leave"], [data-sizing]')
      )
        return;
      if (axis === 'height') box.style.overflow = 'hidden';
      box.dataset.sizing = '';
      const running = box.animate(
        { [axis]: [`${from}px`, `${next}px`] },
        { duration: DURATION.med * 1000, easing: `cubic-bezier(${EASE_OUT.join(', ')})` },
      );
      running.onfinish = () => {
        if (anim === running) stop();
      };
      anim = running;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      stop();
    };
  }, [outer, inner, axis, off]);
}
