import { useId } from 'react';

import { Link } from './Link';

// The mark on a 441 × 372 grid: two ears and a base as heavy as the part above the mouth. The mouth is cut out by a
// mask rather than drawn into the outline, so it can close and open on its own.
const BODY =
  'M8 0H83Q87 0 89.8 2.8L144 57H297L351.2 2.8Q354 0 358 0H433A8 8 0 0 1 441 8V364A8 8 0 0 1 433 372H8A8 8 0 0 1 0 364V8A8 8 0 0 1 8 0Z';

/**
 * The Moor mark, lit from above so it reads as a solid: a light top fading to a darker base over the ink colour, a
 * thin highlight along the top edge, and a mouth that can blink shut. `size` is its height; the width follows the
 * 441:372 grid.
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
        <linearGradient id={`${id}sheen`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}cut`} maskUnits="userSpaceOnUse" x="0" y="0" width="441" height="372">
          <path d={BODY} fill="#fff" />
          <rect
            className="brand__mouth"
            x="83"
            y="135"
            width="275"
            height="129"
            rx="14"
            fill="#000"
          />
        </mask>
        <clipPath id={`${id}clip`}>
          <path d={BODY} />
        </clipPath>
      </defs>
      <g mask={`url(#${id}cut)`}>
        <rect width="441" height="372" />
        <rect width="441" height="372" fill={`url(#${id}shade)`} />
        <path
          d={BODY}
          fill="none"
          stroke={`url(#${id}rim)`}
          strokeWidth="18"
          clipPath={`url(#${id}clip)`}
        />
        <g transform="skewX(-18)">
          <rect
            className="brand__sheen"
            x="-160"
            y="-60"
            width="120"
            height="492"
            fill={`url(#${id}sheen)`}
          />
        </g>
      </g>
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
