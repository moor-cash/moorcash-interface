import { STATUS_URL, useMoorStatus, type MoorState } from '../lib/moorStatus';
import { ChatRoundDotsBold } from './icons';
import { Link } from './Link';

const SUPPORT_URL = 'https://github.com/moor-cash';

const STATE_WORDS: Record<MoorState, string> = {
  up: ': all systems operational',
  backup: ': working, partly on backup',
  down: ': something is down',
  unknown: '',
};

/** The dot has the colour the status page has now, and sends out a slow wave while everything works. */
function StatusLink() {
  const state = useMoorStatus();
  return (
    <Link className="sitefoot__status" href={STATUS_URL}>
      <span className="live" data-state={state} aria-hidden="true" />
      Status
      <span className="sr-only">{STATE_WORDS[state]} (opens in a new tab)</span>
    </Link>
  );
}

/** One thin row on every screen: the legal pages, Docs and Status on the left, Support on the right. */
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
        <span className="sitefoot__bar" aria-hidden="true" />
        <StatusLink />
      </nav>
      <Link className="sitefoot__support" href={SUPPORT_URL}>
        <ChatRoundDotsBold className="ic-glyph ic--blue" size={16} aria-hidden="true" />
        Support
        <span className="sr-only"> (opens in a new tab)</span>
      </Link>
    </footer>
  );
}
