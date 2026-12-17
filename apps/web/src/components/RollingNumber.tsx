import { useState, type CSSProperties } from 'react';
import { useReducedMotion } from '../lib/motion';

const DIGIT = /\d/;

type Cell = { key: string; char: string; digit: boolean };

/**
 * Keys each character by its place around the decimal point, so "9.99" to "10.00" keeps the cents columns and adds
 * a tens column on the left instead of shifting every digit one slot over.
 */
function cellsOf(value: string): Cell[] {
  const point = value.indexOf('.');
  const pivot = point === -1 ? value.length : point;
  return Array.from(value, (char, i) => {
    const digit = DIGIT.test(char);
    const place = i < pivot ? `i${pivot - i}` : `f${i - pivot}`;
    return { key: `${place}:${digit ? 'd' : char}`, char, digit };
  });
}

/**
 * A formatted figure whose digits roll to their new value when it changes (220 ms ease-out, see ux-motion.css).
 * Digits that keep their place stay still; a digit that appears fades up into its slot. Glyphs are drawn from data
 * attributes, so the element's text is just the value, read once by screen readers through the hidden copy. Under
 * reduced motion it renders as plain text.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  const reduced = useReducedMotion();
  // The previous value decides which columns are new; it updates in render, so there is no extra commit per change.
  const [seen, setSeen] = useState({ cur: value, prev: value });
  if (seen.cur !== value) setSeen({ cur: value, prev: seen.cur });

  if (reduced) return <span className={className}>{value}</span>;

  const before = new Set(cellsOf(seen.prev).map((c) => c.key));
  return (
    <span className={className ? `roll ${className}` : 'roll'}>
      <span className="sr-only">{value}</span>
      <span className="roll__row" aria-hidden="true">
        {cellsOf(value).map((c) => (
          <span
            key={c.key}
            className={c.digit ? 'roll__col' : 'roll__sym'}
            data-c={c.char}
            data-enter={seen.prev !== value && !before.has(c.key) ? '' : undefined}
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
