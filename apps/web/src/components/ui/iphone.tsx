// The phone frame is adapted from Magic UI (MIT, github.com/magicuidesign/magicui): same outline, here in dark
// metal and with any React tree for a screen.
import type { ReactNode } from 'react';

const WIDTH = 433;
const HEIGHT = 882;
const SCREEN = { x: 21.25, y: 19.25, w: 389.5, h: 843.5, r: 55.75 };
const pct = (part: number, whole: number) => `${(part / whole) * 100}%`;

export function Iphone({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={className} style={{ position: 'relative', aspectRatio: `${WIDTH}/${HEIGHT}` }}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        fill="none"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      >
        <defs>
          <linearGradient id="iphone-metal" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#6b6a78" />
            <stop offset=".3" stopColor="#2c2b35" />
            <stop offset=".7" stopColor="#1b1a22" />
            <stop offset="1" stopColor="#5a5968" />
          </linearGradient>
        </defs>
        <g fill="url(#iphone-metal)">
          <path d="M2 73C2 32.6832 34.6832 0 75 0H357C397.317 0 430 32.6832 430 73V809C430 849.317 397.317 882 357 882H75C34.6832 882 2 849.317 2 809V73Z" />
          <path d="M0 171C0 170.448 0.447715 170 1 170H3V204H1C0.447715 204 0 203.552 0 203V171Z" />
          <path d="M1 234C1 233.448 1.44772 233 2 233H3.5V300H2C1.44772 300 1 299.552 1 299V234Z" />
          <path d="M1 319C1 318.448 1.44772 318 2 318H3.5V385H2C1.44772 385 1 384.552 1 384V319Z" />
          <path d="M430 279H432C432.552 279 433 279.448 433 280V384C433 384.552 432.552 385 432 385H430V279Z" />
        </g>
        <path
          fill="#08070c"
          d="M6 74C6 35.3401 37.3401 4 76 4H356C394.66 4 426 35.3401 426 74V808C426 846.66 394.66 878 356 878H76C37.3401 878 6 846.66 6 808V74Z"
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: pct(SCREEN.x, WIDTH),
          top: pct(SCREEN.y, HEIGHT),
          width: pct(SCREEN.w, WIDTH),
          height: pct(SCREEN.h, HEIGHT),
          borderRadius: `${pct(SCREEN.r, SCREEN.w)} / ${pct(SCREEN.r, SCREEN.h)}`,
          overflow: 'hidden',
          isolation: 'isolate',
        }}
      >
        {children}
      </div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        fill="none"
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      >
        <path
          fill="#08070c"
          d="M154 48.5C154 38.2827 162.283 30 172.5 30H259.5C269.717 30 278 38.2827 278 48.5C278 58.7173 269.717 67 259.5 67H172.5C162.283 67 154 58.7173 154 48.5Z"
        />
        <circle cx="259.5" cy="48.5" r="10.5" fill="#15141d" />
        <circle cx="259.5" cy="48.5" r="5" fill="#262a4a" />
      </svg>
    </div>
  );
}
