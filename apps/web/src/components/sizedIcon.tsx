import type { ComponentProps, ComponentType, SVGProps } from 'react';
import type { Icon as SolarIcon } from '@solar-icons/react/lib/types';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & {
  /** Rendered width and height in px, set on the svg. */
  size?: number | undefined;
  /** The px size the surrounding CSS draws the glyph at, when the size comes from CSS rather than `size`. */
  px?: number | undefined;
};

export type Icon = ComponentType<IconProps>;

type Heroicon = ComponentType<SVGProps<SVGSVGElement>>;

/** CSS-sized slots without a `px` hint are 20px (.ic-chip and .ic-row default). */
const SLOT_DEFAULT = 20;

/**
 * One glyph at every size, each drawn on its own pixel grid: Heroicons micro (16px grid) up to 16px, mini (20px grid)
 * up to 20px, and Solar (24px grid) from 24px up. A glyph scaled off its grid lands on half pixels and reads soft.
 */
export function sized(Solar: SolarIcon, mini?: Heroicon, micro?: Heroicon): Icon {
  // strokeWidth only tunes Solar's line icons; Heroicons are filled.
  function SizedIcon({ size, px, strokeWidth, ...rest }: IconProps) {
    const drawn = size ?? px ?? SLOT_DEFAULT;
    if (!mini || drawn > 20) {
      // Solar's own props are not typed for explicit undefined, so only set what was passed.
      const solar = { ...rest, ...(size && { size }), ...(strokeWidth && { strokeWidth }) };
      return <Solar {...(solar as ComponentProps<SolarIcon>)} />;
    }
    const Hero = drawn <= 16 && micro ? micro : mini;
    // An explicit size wins over CSS, as it does for Solar; a CSS-sized slot keeps the CSS size.
    const style = size ? { ...rest.style, width: size, height: size } : rest.style;
    return <Hero width={drawn} height={drawn} {...rest} style={style} />;
  }
  SizedIcon.displayName = Solar.displayName ?? 'SizedIcon';
  return SizedIcon;
}
