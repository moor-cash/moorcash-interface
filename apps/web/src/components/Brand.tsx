import { useId } from 'react';

import { Link } from './Link';

// The mark on a 441 × 372 grid: two ears, a rectangular mouth, and a base as heavy as the part above the mouth.
const MARK =
  'M8 0H83Q87 0 89.8 2.8L144 57H297L351.2 2.8Q354 0 358 0H433A8 8 0 0 1 441 8V364A8 8 0 0 1 433 372H8A8 8 0 0 1 0 364V8A8 8 0 0 1 8 0ZM97 135H344A14 14 0 0 1 358 149V250A14 14 0 0 1 344 264H97A14 14 0 0 1 83 250V149A14 14 0 0 1 97 135Z';

/**
 * The Moor mark, lit from above so it reads as a solid: a light top fading to a darker base over the ink colour, and a
 * thin highlight along the top edge. `size` is its height; the width follows the 441:372 grid.
 */
export function MoorMark({ size = 24 }: { size?: number }) {
  const id = useId();
  return (
    <svg
      className="brand__mark"
      viewBox="0 0 441 372"
      height={size}
      width={Math.round((size * 441) / 372)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}shade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.32" />
        </linearGradient>
        <linearGradient id={`${id}rim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.7" />
          <stop offset="0.3" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}clip`}>
          <path fillRule="evenodd" d={MARK} />
        </clipPath>
      </defs>
      <path fillRule="evenodd" d={MARK} />
      <path fillRule="evenodd" d={MARK} fill={`url(#${id}shade)`} />
      <path
        d={MARK}
        fill="none"
        stroke={`url(#${id}rim)`}
        strokeWidth="18"
        clipPath={`url(#${id}clip)`}
      />
    </svg>
  );
}

/** The header logo: the mark alone, leading home. */
export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Moor home">
      <MoorMark />
    </Link>
  );
}
