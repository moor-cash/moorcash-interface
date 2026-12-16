import { ChatCircleDots } from '@phosphor-icons/react';

import { Link } from './Link';

const SUPPORT_URL = 'https://github.com/moorcash';

/** One thin row on every screen: the legal pages and Docs on the left, Support on the right. */
export function Footer({ path }: { path: string }) {
  const current = (href: string) => (path === href ? 'page' : undefined);
  const inDocs = path === '/docs' || path.startsWith('/docs/');
  return (
    <footer className="sitefoot">
      <nav className="sitefoot__legal" aria-label="Footer">
        <Link href="/privacy-policy" aria-current={current('/privacy-policy')}>
          Privacy Policy
        </Link>
        <span className="sitefoot__bar" aria-hidden="true" />
        <Link href="/terms-of-use" aria-current={current('/terms-of-use')}>
          Terms of Use
        </Link>
        <span className="sitefoot__bar" aria-hidden="true" />
        <Link href="/docs" aria-current={inDocs ? 'page' : undefined}>
          Docs
        </Link>
      </nav>
      <Link className="sitefoot__support" href={SUPPORT_URL}>
        <ChatCircleDots className="ic-glyph ic--blue" size={16} weight="fill" aria-hidden="true" />
        Support
        <span className="sr-only"> (opens in a new tab)</span>
      </Link>
    </footer>
  );
}
