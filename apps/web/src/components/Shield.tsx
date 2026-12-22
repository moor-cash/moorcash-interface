import { GlobalBold, ShieldCheckBold } from './icons';

/** Whole steps of the glyph grids (16, 20, 24), so the glyph keeps sharp edges. */
type GlyphSize = 16 | 20 | 24;

type Props = {
  kind: 'private' | 'public';
  size?: GlyphSize;
};

/**
 * One mark for privacy across the app: a green checked shield for private, a plain globe in muted ink for what sits
 * in public onchain. Public is the normal state of a wallet, so it gets no alarm colour.
 */
export function Shield({ kind, size = 16 }: Props) {
  const Glyph = kind === 'private' ? ShieldCheckBold : GlobalBold;
  return <Glyph className={`shield shield--${kind}`} size={size} />;
}
