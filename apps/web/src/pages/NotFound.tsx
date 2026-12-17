import { ArrowRightLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Ornament } from '../components/Ornament';

const ELSEWHERE = [
  { href: '/vote', label: 'Governance' },
  { href: '/relayers', label: 'Relayers' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/docs/faq', label: 'FAQ' },
] as const;

export function NotFound() {
  return (
    <section className="notfound orn-host" aria-labelledby="notfound-title">
      <Ornament pattern="grid" glow className="orn--notfound" />
      <p className="notfound__code">404</p>
      <h1 id="notfound-title">This page isn’t here</h1>
      <p>The link may be old, or the address has a typo.</p>
      <div className="notfound__links">
        <Link className="notfound__primary" href="/swap">
          Back to the app
        </Link>
        <Link className="notfound__secondary" href="/docs">
          Read the docs
          <ArrowRightLinear size={16} aria-hidden="true" />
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
