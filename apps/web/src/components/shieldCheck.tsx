import type { IconProps } from './sizedIcon';

/**
 * The privacy shield: a solid shield in the current colour with a white check cut into it. Drawn on one 24px grid with
 * a stroked check, so it stays crisp from 14px up and takes any tone (green for private, the callout's colour elsewhere).
 */
const SHIELD =
  'M12 1.75c-.36 0-.71.09-1.02.27C8.9 3.18 6.6 3.86 4.2 4.1a1.5 1.5 0 0 0-1.35 1.5V11c0 5.2 3.6 9.2 8.4 11.2.48.2 1.02.2 1.5 0 4.8-2 8.4-6 8.4-11.2V5.6a1.5 1.5 0 0 0-1.35-1.5c-2.4-.24-4.7-.92-6.78-2.08A2.07 2.07 0 0 0 12 1.75Z';

export function ShieldCheckFilled({ size, px, className, ...rest }: IconProps) {
  const drawn = size ?? px ?? 20;
  return (
    <svg
      className={className ? `shieldmark ${className}` : 'shieldmark'}
      width={size ?? drawn}
      height={size ?? drawn}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={SHIELD} fill="currentColor" />
      <path
        d="m8.4 11.4 2.85 2.5 4.95-5.2"
        stroke="#fff"
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The same solid shield with a white exclamation, for cautions; it takes the caution's colour. */
export function ShieldWarningFilled({ size, px, ...rest }: IconProps) {
  const drawn = size ?? px ?? 20;
  return (
    <svg
      width={size ?? drawn}
      height={size ?? drawn}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={SHIELD} fill="currentColor" />
      <path d="M12 7.4v5.2" stroke="#fff" strokeWidth={2.25} strokeLinecap="round" />
      <circle cx="12" cy="16.1" r="1.3" fill="#fff" />
    </svg>
  );
}
