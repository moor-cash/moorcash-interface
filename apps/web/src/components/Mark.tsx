import { useId, type CSSProperties, type ReactNode } from 'react';
import { CHIP_GLYPH, type ChipSize } from './chipSize';
import { ClockCircleBold, type Icon } from './icons';

export type Tone = 'ok' | 'no' | 'warn' | 'info' | 'wait';

/** Whole steps of Solar's 24px grid, so the glyph keeps sharp edges. */
export type MarkSize = 16 | 20 | 24 | 32;

/*
 * The check, cross, bang and i are cut out of the circle with a 2.25 stroke. Solar's own circle glyphs cut them with
 * a 1.5 stroke, which at 16-20px (and on screens scaled to 125%) falls under two device pixels and reads as jagged.
 */
const CUTS: Record<Exclude<Tone, 'wait'>, ReactNode> = {
  ok: <path d="M8 12.4l2.7 2.7L16 9.6" />,
  no: <path d="M9.2 9.2l5.6 5.6m0-5.6l-5.6 5.6" />,
  warn: (
    <>
      <path d="M12 7.6v5.2" />
      <circle cx="12" cy="16.1" r="1.25" fill="#000" stroke="none" />
    </>
  ),
  info: (
    <>
      <path d="M12 11.2v5.2" />
      <circle cx="12" cy="7.9" r="1.25" fill="#000" stroke="none" />
    </>
  ),
};

function CutCircle({ cut, px }: { cut: Exclude<Tone, 'wait'>; px: string }) {
  const id = useId();
  return (
    <svg width={px} height={px} viewBox="0 0 24 24" aria-hidden="true">
      <mask id={id}>
        <circle cx="12" cy="12" r="10" fill="#fff" />
        <g
          fill="none"
          stroke="#000"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {CUTS[cut]}
        </g>
      </mask>
      <circle cx="12" cy="12" r="10" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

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
 * An icon that carries meaning: a solid circle in its tone with the check, cross, bang or i cut out of it, so the state
 * reads at a glance instead of living in a thin coloured outline. Close buttons, chevrons and decoration stay plain.
 */
export function Mark({ tone, size = 16, glyph, chip, icon, className }: Props) {
  const shape = glyph ?? tone;
  const Glyph = icon ?? (shape === 'wait' ? ClockCircleBold : null);
  const glyphPx = `${chip ? CHIP_GLYPH[chip] : size}px`;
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
      {Glyph ? (
        chip ? (
          <Glyph />
        ) : (
          <Glyph size={size} />
        )
      ) : (
        <CutCircle cut={shape as Exclude<Tone, 'wait'>} px={glyphPx} />
      )}
    </span>
  );
}
