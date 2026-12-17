import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';

import type { Icon } from './icons';
import { Link } from './Link';

type Tone = 'lime' | 'neutral';

type Base = {
  label: ReactNode;
  icon: Icon;
  sublabel?: ReactNode;
  /** `lime` is the portfolio's action tile; `neutral` keeps the same shape on the calm surface. */
  tone?: Tone;
  className?: string;
};

type ButtonTile = Base &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> & { href?: undefined };
type LinkTile = Base &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children' | 'className'> & { href: string };

/**
 * The portfolio's action tile, shared: the label reads first from the top-left and a solid round glyph sits in the
 * bottom-right corner. A button by default; pass `href` for a destination. Styles live in ux-tiles.css.
 */
export function ActionTile(props: ButtonTile | LinkTile) {
  const { label, icon: Glyph, sublabel, tone, className, ...rest } = props;
  const cls = `atile${className ? ` ${className}` : ''}`;
  const body = (
    <>
      <span className="atile__text">
        <span className="atile__label">{label}</span>
        {sublabel && <span className="atile__sub">{sublabel}</span>}
      </span>
      <span className="atile__disc" aria-hidden="true">
        <Glyph size={20} className="atile__glyph" />
      </span>
    </>
  );

  if (rest.href !== undefined) {
    return (
      <Link {...rest} href={rest.href} className={cls} data-tone={tone}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" {...rest} className={cls} data-tone={tone}>
      {body}
    </button>
  );
}
