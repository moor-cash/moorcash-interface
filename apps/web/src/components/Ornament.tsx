type Pattern = 'dots' | 'grid' | 'contour';

type Props = {
  pattern?: Pattern | undefined;
  /** Adds a faint lime bloom under the pattern. */
  glow?: boolean | undefined;
  className?: string | undefined;
};

/**
 * Decorative texture on the page itself, behind a hero or a page's content, never on a card or other raised
 * surface. The parent needs the `orn-host` class so the ornament sits behind its content. Hidden from assistive tech, and from anyone who asked the system
 * for less transparency or more contrast.
 */
export function Ornament({ pattern = 'dots', glow = false, className }: Props) {
  const extra = className ? ` ${className}` : '';
  return (
    <>
      {glow && <span className={`orn orn--glow${extra}`} aria-hidden="true" />}
      <span className={`orn orn--${pattern}${extra}`} aria-hidden="true" />
    </>
  );
}
