import type { CSSProperties } from 'react';
import { CHIP_GLYPH, type ChipSize } from './chipSize';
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

export type { ChipSize };

type Props = {
  icon: Icon;
  hue: Hue;
  /**
   * Slot size in px, mapped to the glyph drawn. Leave it out inside an `.ic-row`, whose CSS sets `--ic` and `--ic-glyph`
   * for the glyph and the text offset.
   */
  size?: ChipSize;
  className?: string;
};

/** A content icon: the bare glyph drawn solid in its hue, with no tile behind it. */
export function IconChip({ icon: Glyph, hue, size, className }: Props) {
  const glyph = size ? `${CHIP_GLYPH[size]}px` : undefined;
  const style = glyph ? ({ '--ic': glyph, '--ic-glyph': glyph } as CSSProperties) : undefined;
  return (
    <span
      className={`ic-chip ic--${hue}${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      <Glyph px={size ? CHIP_GLYPH[size] : undefined} />
    </span>
  );
}
