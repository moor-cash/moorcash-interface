import { EyeBold, ShieldCheckBold, ShieldWarningBold } from './icons';

/** Whole steps of Solar's 24px grid, so the shield keeps sharp edges. */
type GlyphSize = 16 | 20 | 24;

type Props = {
  kind: 'private' | 'public';
  size?: GlyphSize;
};

/**
 * One mark for privacy across the app: a solid green shield with a check cut out for private, a solid amber one with a
 * bang for public.
 */
export function Shield({ kind, size = 16 }: Props) {
  const Glyph = kind === 'private' ? ShieldCheckBold : ShieldWarningBold;
  return <Glyph className={`shield shield--${kind}`} size={size} />;
}

/** A public balance is simply visible, not a danger, so its label gets an eye rather than the warning shield. */
export function PublicEye({ size = 16 }: { size?: GlyphSize }) {
  return <EyeBold className="ic-glyph ic--amber" size={size} />;
}
