import { useId, type ReactNode, type SVGProps } from 'react';

type Glyph = (props: SVGProps<SVGSVGElement>) => ReactNode;

/**
 * Solid 20px glyphs whose inner gaps and cut-outs are 2px wide and sit on whole pixels. The stock glyphs for these
 * shapes (stacked layers, a coin stack, a $ coin, a clock) use 1px gaps, which land between two pixel columns at 20px,
 * get half filled and read as broken edges on a 1x screen. Cut-outs are masks, so they show whatever sits behind.
 */
function glyph(name: string, body: (mask: string) => ReactNode): Glyph {
  function Bold(props: SVGProps<SVGSVGElement>) {
    const mask = useId();
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
        data-slot="icon"
        {...props}
      >
        {body(mask)}
      </svg>
    );
  }
  Bold.displayName = name;
  return Bold;
}

/** Three stacked layers: a solid top sheet and two chevrons, 2px apart. */
export const LayersMini = glyph('LayersMini', () => (
  <>
    <path d="M10 1l8 4-8 4-8-4z" />
    <path
      d="M2 9.5l8 4 8-4M2 14l8 4 8-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>
));

/** A stack of three coins seen from the side, each 4px tall with a 2px gap. */
export const CoinStackMini = glyph('CoinStackMini', () => (
  <>
    <rect x={3} y={2} width={14} height={4} rx={2} />
    <rect x={3} y={8} width={14} height={4} rx={2} />
    <rect x={3} y={14} width={14} height={4} rx={2} />
  </>
));

/** A coin with a $ cut through its face. */
export const DollarCoinMini = glyph('DollarCoinMini', (mask) => (
  <>
    <mask id={mask}>
      <circle cx={10} cy={10} r={9} fill="#fff" />
      <path
        d="M12.6 7.4c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2s1.1 1.6 2.6 2 2.6.8 2.6 2-1.1 2-2.6 2c-1.1 0-2.1-.5-2.6-1.4M10 4v12"
        fill="none"
        stroke="#000"
        strokeWidth={1.75}
        strokeLinecap="round"
      />
    </mask>
    <circle cx={10} cy={10} r={9} mask={`url(#${mask})`} />
  </>
));

/** A clock face with its hands cut out at 2px. */
export const ClockMini = glyph('ClockMini', (mask) => (
  <>
    <mask id={mask}>
      <circle cx={10} cy={10} r={9} fill="#fff" />
      <path
        d="M10 5v5l3 2"
        fill="none"
        stroke="#000"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </mask>
    <circle cx={10} cy={10} r={9} mask={`url(#${mask})`} />
  </>
));

/** A solid circle with a mark cut through it in a 2px stroke, so the cut never thins to a half-filled pixel. */
function cutCircle(name: string, cut: ReactNode): Glyph {
  return glyph(name, (mask) => (
    <>
      <mask id={mask}>
        <circle cx={10} cy={10} r={9} fill="#fff" />
        <g fill="none" stroke="#000" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          {cut}
        </g>
      </mask>
      <circle cx={10} cy={10} r={9} mask={`url(#${mask})`} />
    </>
  ));
}

export const CheckCircleMini = cutCircle('CheckCircleMini', <path d="M6 10.5l2.5 2.5L14 7.5" />);
export const XCircleMini = cutCircle('XCircleMini', <path d="M7 7l6 6m0-6l-6 6" />);
export const ExclamationCircleMini = cutCircle(
  'ExclamationCircleMini',
  <>
    <path d="M10 5.5v5" />
    <circle cx={10} cy={14} r={0.5} />
  </>,
);
export const InformationCircleMini = cutCircle(
  'InformationCircleMini',
  <>
    <circle cx={10} cy={6} r={0.5} />
    <path d="M10 9.5v5" />
  </>,
);
