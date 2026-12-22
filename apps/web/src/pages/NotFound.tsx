import { useLayoutEffect } from 'react';

import { Link } from '../components/Link';
import { Ornament } from '../components/Ornament';
import { normalizePath } from '../lib/router';

const ELSEWHERE = [
  { href: '/vote', label: 'Governance' },
  { href: '/relayers', label: 'Relayer Agent' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/docs/faq', label: 'FAQ' },
] as const;

/** Short addresses people type for the legal pages. They land on the page itself, never on this one. */
const ALIASES: Record<string, string> = {
  '/terms': '/terms-of-use',
  '/privacy': '/privacy-policy',
};

/**
 * Swaps a known short address for its page before anything paints; replacing the entry keeps Back working. Returns
 * whether a redirect is under way, so the 404 never flashes in between.
 */
function useAliasRedirect() {
  const target = ALIASES[normalizePath(window.location.pathname)];
  useLayoutEffect(() => {
    if (!target) return;
    const { search, hash } = window.location;
    window.history.replaceState(null, '', target + search + hash);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [target]);
  return target !== undefined;
}

export function NotFound() {
  if (useAliasRedirect()) return null;
  return (
    <section className="notfound orn-host" aria-labelledby="notfound-title">
      <Ornament pattern="dots" className="orn--notfound" />
      <p className="notfound__code">404</p>
      <h1 id="notfound-title">This page isn’t here</h1>
      <p>The link may be old, or the address has a typo.</p>
      <div className="notfound__links">
        <Link className="notfound__primary" href="/swap">
          Back to the app
        </Link>
        <Link className="notfound__secondary" href="/docs">
          Read the docs
        </Link>
      </div>
      <nav className="notfound__more" aria-label="Other pages">
        <span>Or try</span>
        <ul>
          {ELSEWHERE.map((l) => (
            <li key={l.href}>
              <Link href={l.href}>{l.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}
