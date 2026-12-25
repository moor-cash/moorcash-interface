import { Fragment, useEffect, useRef, useState } from 'react';

import { usePhone } from '../lib/motion';
import { STATUS_URL, useMoorStatus, type MoorState } from '../lib/moorStatus';
import { AltArrowDownLinear, ChatRoundDotsBold, LightbulbBold } from './icons';
import { Link } from './Link';
import { TIPS_HREF } from './navItems';
import { Reveal } from './Presence';

const SUPPORT_URL = 'https://github.com/moor-cash';

const STATE_WORDS: Record<MoorState, string> = {
  up: ': all systems operational',
  backup: ': working, partly on backup',
  down: ': something is down',
  unknown: '',
};

/** Bars lit in each state, the way a phone shows its signal. */
const LIT: Record<MoorState, number> = { up: 3, backup: 2, down: 1, unknown: 0 };

function SignalBars({ state }: { state: MoorState }) {
  return (
    <svg className="signal" data-state={state} width={16} height={16} aria-hidden="true">
      {[5, 9, 13].map((height, i) => (
        <rect
          key={height}
          className={i < LIT[state] ? 'signal__lit' : undefined}
          x={1 + i * 5}
          y={15 - height}
          width={4}
          height={height}
          rx={1.25}
        />
      ))}
    </svg>
  );
}

/** Opens the status page, and shows what it says now. */
function NetworkLink() {
  const state = useMoorStatus();
  return (
    <Link href={STATUS_URL}>
      <SignalBars state={state} />
      Network
      <span className="sr-only">{STATE_WORDS[state]} (opens in a new tab)</span>
    </Link>
  );
}

const PAGES = [
  { label: 'Privacy Policy', href: '/privacy-policy' },
  { label: 'Terms of Use', href: '/terms-of-use' },
  { label: 'Docs', href: '/docs' },
];

const isCurrent = (href: string, path: string) =>
  path === href || path.startsWith(`${href}/`) ? 'page' : undefined;

/** Longer than the links take to open. */
const FOLLOW_MS = 600;

/** A phone keeps Network in the row; the pages open under it. */
function PhoneFooter({ path }: { path: string }) {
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
                  aria-current={isCurrent(href, path)}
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

/** One thin row: Network and the pages on the left, Tips and Support on the right. */
export function Footer({ path }: { path: string }) {
  const phone = usePhone();
  if (phone) return <PhoneFooter path={path} />;
  return (
    <footer className="sitefoot">
      <nav className="sitefoot__legal" aria-label="Footer">
        <NetworkLink />
        {PAGES.map(({ label, href }) => (
          <Fragment key={href}>
            <span className="sitefoot__bar" aria-hidden="true" />
            <Link href={href} aria-current={isCurrent(href, path)}>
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
    </footer>
  );
}
