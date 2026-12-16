import type { ReactNode, SVGProps } from 'react';

type Glyph = (props: SVGProps<SVGSVGElement>) => ReactNode;

/**
 * Line glyphs drawn for the exact grid they render on (20 or 16), with a 2px stroke whose points sit on whole
 * pixels so straight runs fill whole pixel columns. Heroicons' thin glyphs use 1.5px bars centred on whole pixels,
 * which always land on two half-filled columns and read soft at 100%.
 * `crisp` turns off anti-aliasing for glyphs made only of straight lines, so they stay sharp on scaled displays too.
 */
function line(grid: 16 | 20, d: string, crisp = false): Glyph {
  return function LineGlyph(props) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${grid} ${grid}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap={crisp ? 'square' : 'round'}
        strokeLinejoin={crisp ? 'miter' : 'round'}
        shapeRendering={crisp ? 'crispEdges' : undefined}
        aria-hidden="true"
        data-slot="icon"
        {...props}
      >
        <path d={d} />
      </svg>
    );
  };
}

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

export const PlusMini = line(20, 'M10 4v12M4 10h12', true);
export const PlusMicro = line(16, 'M8 3v10M3 8h10', true);
export const Bars3Mini = line(20, 'M4 5h12M4 10h12M4 15h12', true);
export const Bars3Micro = line(16, 'M3 4h10M3 8h10M3 12h10', true);

export const ChevronDownMini = line(20, 'M6 8l4 4 4-4');
export const ChevronDownMicro = line(16, 'M4 6l4 4 4-4');
export const ChevronRightMini = line(20, 'M8 6l4 4-4 4');
export const ChevronRightMicro = line(16, 'M6 4l4 4-4 4');

export const ArrowLeftMini = line(20, 'M16 10H4M9 5l-5 5 5 5');
export const ArrowLeftMicro = line(16, 'M13 8H3M7 4L3 8l4 4');
export const ArrowRightMini = line(20, 'M4 10h12M11 5l5 5-5 5');
export const ArrowRightMicro = line(16, 'M3 8h10M9 4l4 4-4 4');
export const ArrowUpMini = line(20, 'M10 16V4M5 9l5-5 5 5');
export const ArrowUpMicro = line(16, 'M8 13V3M4 7l4-4 4 4');
export const ArrowDownMini = line(20, 'M10 4v12M5 11l5 5 5-5');
export const ArrowDownMicro = line(16, 'M8 3v10M4 9l4 4 4-4');
export const ArrowUpRightMini = line(20, 'M6 14l8-8M7 6h7v7');
export const ArrowUpRightMicro = line(16, 'M4 12l8-8M5 4h7v7');

export const ArrowsUpDownMini = line(20, 'M6 16V4M3 7l3-3 3 3M14 4v12M11 13l3 3 3-3');
export const ArrowsUpDownMicro = line(16, 'M4 13V3M2 5l2-2 2 2M12 3v10M10 11l2 2 2-2');
// Two paths that cross on the way over, the usual "random order" mark, unlike the parallel swap arrows.
export const ShuffleMini = line(20, 'M3 6h3l8 8h3M3 14h3l8-8h3M15 4l2 2-2 2M15 12l2 2-2 2');
export const ShuffleMicro = line(16, 'M2 4h2l8 8h2M2 12h2l8-8h2M12 2l2 2-2 2M12 10l2 2-2 2');

export const MagnifyingGlassMini = line(20, `${circle(9, 9, 5)}M13 13l4 4`);
export const MagnifyingGlassMicro = line(16, `${circle(7, 7, 4)}M10 10l4 4`);
export const XMarkMini = line(20, 'M5 5l10 10M15 5L5 15');
export const XMarkMicro = line(16, 'M4 4l8 8M12 4l-8 8');
export const CheckMini = line(20, 'M4 10l4 4 8-8');
export const CheckMicro = line(16, 'M3 8l3 3 7-7');

// A price target for limit orders: a ring, four ticks and the point it is aimed at.
export const CrosshairMini = line(
  20,
  `${circle(10, 10, 6)}M10 2v3M10 15v3M2 10h3M15 10h3${circle(10, 10, 1)}`,
);
export const CrosshairMicro = line(
  16,
  `${circle(8, 8, 5)}M8 1v2M8 13v2M1 8h2M13 8h2${circle(8, 8, 0.5)}`,
);

export const ArrowsRightLeftMini = line(20, 'M4 6h12M13 3l3 3-3 3M16 14H4M7 11l-3 3 3 3');
export const ArrowsRightLeftMicro = line(16, 'M3 4h10M11 2l2 2-2 2M13 12H3M5 10l-2 2 2 2');
export const ArrowDownTrayMini = line(20, 'M10 3v9M6 8l4 4 4-4M4 13v3h12v-3');
export const ArrowDownTrayMicro = line(16, 'M8 2v8M5 7l3 3 3-3M3 11v2h10v-2');
export const ArrowUpTrayMini = line(20, 'M10 12V3M6 7l4-4 4 4M4 13v3h12v-3');
export const ArrowUpTrayMicro = line(16, 'M8 10V2M5 5l3-3 3 3M3 11v2h10v-2');
export const AdjustmentsHorizontalMini = line(
  20,
  `M3 6h2M9 6h8${circle(7, 6, 2)}M3 14h8M15 14h2${circle(13, 14, 2)}`,
);
export const AdjustmentsHorizontalMicro = line(
  16,
  `M2 4h2M8 4h6${circle(6, 4, 2)}M2 12h6M12 12h2${circle(10, 12, 2)}`,
);
