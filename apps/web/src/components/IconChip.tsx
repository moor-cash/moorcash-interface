import type { CSSProperties } from 'react';
import type { Icon } from '@phosphor-icons/react';

/**
 * Hues by meaning, so one idea keeps one colour everywhere: brand/lime = wallet and portfolio, sky = swap and moving
 * tokens in or out, blue = network, relay and send, violet = governance and randomness, indigo = orders,
 * automation and settings, teal = docs and code, pink = sharing and devices, orange = burn, fees and gas, amber = waiting and
 * warnings, green = privacy, security and success, red = errors.
 */
export type Hue =
  | 'brand'
  | 'lime'
  | 'green'
  | 'teal'
  | 'sky'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'pink'
  | 'red'
  | 'orange'
  | 'amber';

type Props = {
  icon: Icon;
  hue: Hue;
  /** Box size in px. Leave it out inside an `.ic-row`, which sets `--ic` for both the chip and the text offset. */
  size?: number;
  className?: string;
};

/** A content icon: the glyph drawn filled in its hue on a soft tint of the same hue. */
export function IconChip({ icon: Glyph, hue, size, className }: Props) {
  const style = size ? ({ '--ic': `${size}px` } as CSSProperties) : undefined;
  return (
    <span
      className={`ic-chip ic--${hue}${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      <Glyph size="58%" weight="fill" />
    </span>
  );
}
