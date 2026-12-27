import { Fragment, useEffect, useRef, useState } from 'react';

import { usePhone } from '../lib/motion';
import { AltArrowDownLinear, ChatRoundDotsBold, LightbulbBold } from './icons';
import { Link } from './Link';
import { TIPS_HREF } from './navItems';
import { NetworkLink } from './NetworkLink';
import { Reveal } from './Presence';

const SUPPORT_URL = 'https://github.com/moor-cash';

const PAGES = [
  { label: 'Privacy Policy', href: '/privacy-policy' },
  { label: 'Terms of Use', href: '/terms-of-use' },
  { label: 'Guide', href: '/docs' },
];

/** The link to the page on screen. */
const currentHref = (path: string) =>
  PAGES.find(({ href }) => path === href || path.startsWith(`${href}/`))?.href;

/** Which release this is, so that someone reporting a problem can say. */
function Version() {
  return (
    <span className="sitefoot__version">
      <span className="sr-only">Version </span>
      <span aria-hidden="true">v</span>
      {import.meta.env.VITE_MOOR_VERSION}
    </span>
  );
}

/** Longer than the links take to open. */
const FOLLOW_MS = 600;

/** A phone keeps Network and the version in the row; the pages open under it. */
function PhoneFooter({ path }: { path: string }) {
  const current = currentHref(path);
  const [open, setOpen] = useState(false);
  const foot = useRef<HTMLElement>(null);
  // The footer ends the page, so what opens under it would stay out of sight; the page scrolls down with it.
  useEffect(() => {
    const el = foot.current;
    if (!open || !el || typeof ResizeObserver === 'undefined') return;
    const grown = new ResizeObserver(() =>
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' }),
    );
    grown.observe(el);
    const opened = setTimeout(() => grown.disconnect(), FOLLOW_MS);
    return () => {
      clearTimeout(opened);
      grown.disconnect();
    };
  }, [open]);
  return (
    <footer className="sitefoot sitefoot--phone" ref={foot}>
      <nav aria-label="Footer">
        <div className="sitefoot__row">
          <NetworkLink />
          <Version />
          <button
            type="button"
            className="sitefoot__more"
            aria-label="More links"
            aria-expanded={open}
            aria-controls="footer-pages"
            onClick={() => setOpen(!open)}
          >
            <AltArrowDownLinear size={16} aria-hidden="true" />
          </button>
        </div>
        <Reveal show={open}>
          <ul id="footer-pages" className="sitefoot__pages">
            {PAGES.map(({ label, href }) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={href === current ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Reveal>
      </nav>
    </footer>
  );
}

/** One thin row: Network and the pages on the left, Tips and Support on the right, with the version over them. */
export function Footer({ path }: { path: string }) {
  const phone = usePhone();
  if (phone) return <PhoneFooter path={path} />;
  const current = currentHref(path);
  return (
    <footer className="sitefoot">
      <nav className="sitefoot__legal" aria-label="Footer">
        <NetworkLink />
        {PAGES.map(({ label, href }) => (
          <Fragment key={href}>
            <span className="sitefoot__bar" aria-hidden="true" />
            <Link href={href} aria-current={href === current ? 'page' : undefined}>
              {label}
            </Link>
          </Fragment>
        ))}
      </nav>
      <div className="sitefoot__help">
        <Link href={TIPS_HREF}>
          <LightbulbBold className="ic-glyph ic--amber" size={16} aria-hidden="true" />
          Tips
        </Link>
        <Link href={SUPPORT_URL}>
          <ChatRoundDotsBold className="ic-glyph ic--blue" size={16} aria-hidden="true" />
          Support
          <span className="sr-only"> (opens in a new tab)</span>
        </Link>
      </div>
      <Version />
    </footer>
  );
}
