import type { CSSProperties } from 'react';
import {
  CheckCircleBold,
  ClockCircleBold,
  CloseCircleBold,
  DangerCircleBold,
  InfoCircleBold,
  type Icon,
} from './icons';

export type Tone = 'ok' | 'no' | 'warn' | 'info' | 'wait';

/** Whole steps of Solar's 24px grid, so the disc and its glyph keep sharp edges. */
export type MarkSize = 16 | 20 | 24 | 32;

const TONE_GLYPH: Record<Tone, Icon> = {
  ok: CheckCircleBold,
  no: CloseCircleBold,
  warn: DangerCircleBold,
  info: InfoCircleBold,
  wait: ClockCircleBold,
};

/** A custom glyph sits inside a drawn disc, so it is a grid step smaller than the disc. */
const DISC_GLYPH: Record<MarkSize, number> = { 16: 16, 20: 16, 24: 20, 32: 24 };

type Props = {
  tone: Tone;
  size?: MarkSize;
  /** Draw another tone's circle glyph in this tone, such as a (!) on a red error. */
  glyph?: Tone;
  /** A Solar glyph to draw on a solid disc in the tone instead of a circle glyph. */
  icon?: Icon;
  className?: string;
};

/**
 * An icon that carries meaning: a solid circle in its tone with the check, cross, bang or i cut out of it, so the state
 * reads at a glance instead of living in a thin coloured outline. Close buttons, chevrons and decoration stay plain.
 */
export function Mark({ tone, size = 16, glyph, icon: Glyph, className }: Props) {
  const Circle = TONE_GLYPH[glyph ?? tone];
  return (
    <span
      className={`mark mark--${tone}${Glyph ? ' mark--disc' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--mark': `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {Glyph ? <Glyph size={DISC_GLYPH[size]} /> : <Circle size={size} />}
    </span>
  );
}
