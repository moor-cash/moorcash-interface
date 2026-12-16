import { Eye } from '@phosphor-icons/react';

type Props = {
  kind: 'private' | 'public';
  size?: number;
};

const SHIELD = 'M10 2.2 3.8 4.6v4.6c0 4 2.6 7.1 6.2 8.6 3.6-1.5 6.2-4.6 6.2-8.6V4.6z';

/**
 * One mark for privacy across the app: a solid green shield with a check for private, a solid amber one with a bang
 * for public. A struck-through outline would vanish into the fill, hence the bang.
 */
export function Shield({ kind, size = 16 }: Props) {
  return (
    <svg
      className={`shield shield--${kind} shield--solid`}
      viewBox="0 0 20 20"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <path d={SHIELD} className="shield__body" strokeWidth="1.6" strokeLinejoin="round" />
      {kind === 'private' ? (
        <path className="shield__glyph" d="m7.2 9.9 2 2 3.8-4" />
      ) : (
        <>
          <path className="shield__glyph" d="M10 6.4v4.2" />
          <circle className="shield__dot" cx="10" cy="13.4" r="1.1" />
        </>
      )}
    </svg>
  );
}

/** A public balance is simply visible, not a danger, so its label gets an eye rather than the warning shield. */
export function PublicEye({ size = 16 }: { size?: number }) {
  return <Eye className="ic-glyph ic--amber" size={size} weight="fill" aria-hidden="true" />;
}
