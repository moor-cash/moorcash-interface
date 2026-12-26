import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { animate, motionValue } from 'motion/react';
import { prefersReducedMotion, SPRING, useReducedMotion } from '../lib/motion';

const DIGIT = /\d/;
/** The longest roll: --d-move, and the last column's delay on top. */
const ROLL_MS = 280 + 8 * 16 + 40;

type Cell = { key: string; char: string; digit: boolean; place: number };

/**
 * Keys each character by its place around the decimal point, so "9.99" to "10.00" keeps the cents columns and adds
 * a tens column on the left instead of shifting every digit one slot over. `place` counts from the right, for the
 * cascade.
 */
function cellsOf(value: string): Cell[] {
  const point = value.indexOf('.');
  const pivot = point === -1 ? value.length : point;
  return Array.from(value, (char, i) => {
    const digit = DIGIT.test(char);
    const place = i < pivot ? `i${pivot - i}` : `f${i - pivot}`;
    return { key: `${place}:${digit ? 'd' : char}`, char, digit, place: value.length - 1 - i };
  });
}

/**
 * A formatted figure whose digits roll to their new value when it changes, on the spring curve, rightmost column
 * first so the change ripples across the figure (ux-motion-base.css). Digits that keep their place stay still; a
 * digit that appears rises into its slot. The roll runs entirely in CSS transforms, so a figure updating every
 * second costs two renders per change and nothing per frame. Glyphs are drawn from data attributes, so the element's
 * text is just the value, read once by screen readers through the hidden copy. Under reduced motion it renders as
 * plain text.
 *
 * The rolling strips show only while a digit moves. At rest every glyph is ordinary text on the line's own baseline:
 * a strip parked on a digit lands on fractions of a pixel, and each digit would round to a different height.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  const reduced = useReducedMotion();
  // The previous value decides which columns are new; it updates in render, so there is no extra commit per change.
  const [seen, setSeen] = useState({ cur: value, prev: value });
  const [rolling, setRolling] = useState(false);
  if (seen.cur !== value) {
    setSeen({ cur: value, prev: seen.cur });
    setRolling(true);
  }
  useEffect(() => {
    if (!rolling) return;
    const done = window.setTimeout(() => setRolling(false), ROLL_MS);
    return () => window.clearTimeout(done);
  }, [rolling, value]);

  if (reduced)
    return (
      <span className={className} translate="no">
        {value}
      </span>
    );

  const before = new Set(cellsOf(seen.prev).map((c) => c.key));
  return (
    <span
      className={className ? `roll ${className}` : 'roll'}
      translate="no"
      data-rolling={rolling ? '' : undefined}
    >
      <span className="sr-only">{value}</span>
      <span className="roll__row" aria-hidden="true">
        {cellsOf(value).map((c) => (
          <span
            key={c.key}
            className={c.digit ? 'roll__col' : 'roll__sym'}
            data-c={c.char}
            data-enter={seen.prev !== value && !before.has(c.key) ? '' : undefined}
            style={{ '--i': Math.min(c.place, 8) } as CSSProperties}
          >
            {c.digit && (
              <span className="roll__clip">
                <span className="roll__strip" style={{ '--d': c.char } as CSSProperties} />
              </span>
            )}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * A figure that counts smoothly from its old value to the new one on a spring, for totals and percentages where
 * the size of the change matters more than which digit moved. The count runs in a motion value that writes the text
 * directly, so React renders once per change, not per frame, and a new value mid-count carries on from wherever the
 * count is. Screen readers get only the final value. Under reduced motion it jumps.
 */
export function TweenNumber({
  value,
  format,
  className,
}: {
  value: number;
  /** Turns the in-between number into text; called on every frame of the count, so keep it cheap. */
  format: (n: number) => string;
  className?: string;
}) {
  const text = useRef<HTMLSpanElement>(null);
  const formatRef = useRef(format);
  const [count] = useState(() => motionValue(value));

  useLayoutEffect(() => {
    formatRef.current = format;
    if (text.current) text.current.textContent = format(count.get());
  });

  useEffect(
    () =>
      count.on('change', (v) => {
        if (text.current) text.current.textContent = formatRef.current(v);
      }),
    [count],
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      count.jump(value);
      return;
    }
    const run = animate(count, value, SPRING.gentle);
    return () => run.stop();
  }, [count, value]);

  return (
    <span className={className ? `tween-num ${className}` : 'tween-num'}>
      <span className="sr-only">{format(value)}</span>
      <span ref={text} aria-hidden="true" />
    </span>
  );
}
