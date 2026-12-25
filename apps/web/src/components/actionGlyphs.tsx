import type { IconProps } from './sizedIcon';

/**
 * A solid paper plane for Send, drawn in-house on a 24px grid so it sits with the other solid action glyphs
 * (round arrow down, round arrow up, round transfer) at the same weight.
 */
export function SendPlaneFilled({ size, px, ...rest }: IconProps) {
  const drawn = size ?? px ?? 24;
  return (
    <svg
      width={drawn}
      height={drawn}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path
        d="M20.6 3.4a1.3 1.3 0 0 0-1.38-.3L3.9 8.9a1.3 1.3 0 0 0 .04 2.45l6.2 2.05a.6.6 0 0 1 .38.38l2.06 6.2a1.3 1.3 0 0 0 2.45.04L20.9 4.78a1.3 1.3 0 0 0-.3-1.38Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Two arrows passing each other, for Trade: round ends, and strokes as heavy as the solid glyphs beside it. */
export function TradeArrows({ size, px, ...rest }: IconProps) {
  const drawn = size ?? px ?? 24;
  return (
    <svg
      width={drawn}
      height={drawn}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d="M4 8h15.5M15.75 4.25 19.5 8l-3.75 3.75M20 16H4.5M8.25 12.25 4.5 16l3.75 3.75" />
    </svg>
  );
}
