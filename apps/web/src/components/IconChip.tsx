import type { CSSProperties } from 'react';
import type { Icon } from './icons';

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

/** Chip box sizes in px. Each maps to a glyph size that is a whole step of Solar's 24px grid, so edges stay sharp. */
export type ChipSize = 24 | 28 | 32 | 40 | 48;

const GLYPH: Record<ChipSize, number> = { 24: 16, 28: 16, 32: 20, 40: 24, 48: 24 };

type Props = {
  icon: Icon;
  hue: Hue;
  /**
   * Box size in px. Leave it out inside an `.ic-row`, whose CSS sets `--ic` and `--ic-glyph` for the chip and the text
   * offset.
   */
  size?: ChipSize;
  className?: string;
};

/** A content icon: the glyph drawn solid in its hue on a soft tint of the same hue, centred by the grid. */
export function IconChip({ icon: Glyph, hue, size, className }: Props) {
  const style = size
    ? ({ '--ic': `${size}px`, '--ic-glyph': `${GLYPH[size]}px` } as CSSProperties)
    : undefined;
  return (
    <span
      className={`ic-chip ic--${hue}${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      <Glyph />
    </span>
  );
}
