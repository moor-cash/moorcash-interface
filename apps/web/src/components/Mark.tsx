import type { CSSProperties, ReactNode } from 'react';
import type { Icon } from '@phosphor-icons/react';

export type Tone = 'ok' | 'no' | 'warn' | 'info' | 'wait';

const GLYPHS: Record<Tone, ReactNode> = {
  ok: <path className="mark__line" d="m6.2 10.4 2.6 2.6 5-5.4" />,
  no: <path className="mark__line" d="M7.3 7.3l5.4 5.4M12.7 7.3l-5.4 5.4" />,
  warn: (
    <>
      <path className="mark__line" d="M10 5.6v5.2" />
      <circle className="mark__dot" cx="10" cy="14.2" r="1.3" />
    </>
  ),
  info: (
    <>
      <circle className="mark__dot" cx="10" cy="5.9" r="1.3" />
      <path className="mark__line" d="M10 9.2v5.2" />
    </>
  ),
  wait: <circle className="mark__line" cx="10" cy="10" r="3.4" />,
};

type Props = {
  tone: Tone;
  size?: number;
  /** A Phosphor glyph to draw in the disc instead of the tone's own check, cross, bang or i. */
  icon?: Icon;
  className?: string;
};

/**
 * An icon that carries meaning: a solid disc in its tone with the glyph in the on-colour, so the state reads at a
 * glance instead of living in a thin coloured outline. Close buttons, chevrons and decoration stay plain outlines.
 */
export function Mark({ tone, size = 16, icon: Glyph, className }: Props) {
  return (
    <span
      className={`mark mark--${tone}${className ? ` ${className}` : ''}`}
      style={{ '--mark': `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {Glyph ? (
        <Glyph size={Math.round(size * 0.62)} weight="bold" />
      ) : (
        <svg viewBox="0 0 20 20" width={size} height={size}>
          {GLYPHS[tone]}
        </svg>
      )}
    </span>
  );
}
