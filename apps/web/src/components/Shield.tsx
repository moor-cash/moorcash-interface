import { GlobalBold, LockKeyholeMinimalisticBold } from './icons';

/** Whole steps of Solar's 24px grid, so the glyph keeps sharp edges. */
type GlyphSize = 16 | 20 | 24;

type Props = {
  kind: 'private' | 'public';
  size?: GlyphSize;
};

/**
 * One mark for privacy across the app, the way wallets show it: a green lock for private, a blue globe for what is
 * public onchain.
 */
export function Shield({ kind, size = 16 }: Props) {
  const Glyph = kind === 'private' ? LockKeyholeMinimalisticBold : GlobalBold;
  return <Glyph className={`shield shield--${kind}`} size={size} />;
}

/** A public balance label: the same globe, without the shield's button and lime-box overrides. */
export function PublicMark({ size = 16 }: { size?: GlyphSize }) {
  return <GlobalBold className="ic-glyph ic--blue" size={size} />;
}
