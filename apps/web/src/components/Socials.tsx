import { DiscordLogo, GithubLogo, XLogo, type Icon } from '@phosphor-icons/react';

/** Moor's public accounts. A link without a URL yet stays hidden rather than pointing somewhere made up. */
const SOCIALS: { name: string; href: string | null; Glyph: Icon }[] = [
  { name: 'X', href: 'https://x.com/moordotcash', Glyph: XLogo },
  { name: 'Discord', href: null, Glyph: DiscordLogo },
  { name: 'GitHub', href: 'https://github.com/moorcash', Glyph: GithubLogo },
];

export function Socials({
  size = 24,
  className = 'socials',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <div className={className}>
      {SOCIALS.filter((s) => s.href).map(({ name, href, Glyph }) => (
        <a
          key={name}
          href={href!}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Moor on ${name} (opens in a new tab)`}
        >
          <Glyph size={size} weight="fill" aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}
