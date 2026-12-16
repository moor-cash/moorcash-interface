import type { CSSProperties } from 'react';
import { CHIP_GLYPH, type ChipSize } from './chipSize';
import {
  CheckCircleBold,
  ClockCircleBold,
  CloseCircleBold,
  DangerCircleBold,
  InfoCircleBold,
  type Icon,
} from './icons';

export type Tone = 'ok' | 'no' | 'warn' | 'info' | 'wait';

/** Sizes with a glyph drawn on their own grid: Heroicons micro at 16, mini at 20, Solar at 24 and 32. */
export type MarkSize = 16 | 20 | 24 | 32;

const GLYPHS: Record<Tone, Icon> = {
  ok: CheckCircleBold,
  no: CloseCircleBold,
  warn: DangerCircleBold,
  info: InfoCircleBold,
  wait: ClockCircleBold,
};

type Props = {
  tone: Tone;
  size?: MarkSize;
  /** Draw another tone's circle glyph in this tone, such as a (!) on a red error. */
  glyph?: Tone;
  /**
   * Size the mark for a list row, note or banner slot of this size; the glyph is drawn bare at the slot's mapped size.
   * Inline marks (a done check beside a value, a selected row) use `size` instead.
   */
  chip?: ChipSize;
  /** A glyph for the slot in place of the tone's circle, such as an hourglass for a count still pending. */
  icon?: Icon;
  className?: string;
};

/**
 * An icon that carries meaning: a solid circle in its tone with a check, cross, bang or i cut out of it, so the state
 * reads at a glance instead of living in a thin coloured outline. Close buttons, chevrons and decoration stay plain.
 */
export function Mark({ tone, size = 16, glyph, chip, icon, className }: Props) {
  const shape = glyph ?? tone;
  const Glyph = icon ?? GLYPHS[shape];
  const px = chip ? CHIP_GLYPH[chip] : size;
  const glyphPx = `${px}px`;
  const vars: Record<string, string> = chip
    ? { '--mark': glyphPx, '--ic': glyphPx, '--ic-glyph': glyphPx }
    : { '--mark': glyphPx };
  const style = vars as CSSProperties;
  return (
    <span
      className={`mark mark--${tone}${chip ? ' mark--chip ic-chip' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      {chip ? <Glyph px={px} /> : <Glyph size={size} />}
    </span>
  );
}
