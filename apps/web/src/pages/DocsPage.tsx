import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { Markdown } from '../content/Markdown';
import { DOC_GROUPS, DOC_PAGES, type DocPage } from '../content/pages';
import { Link } from '../components/Link';
import { OnThisPage } from '../components/OnThisPage';
import { PresenceBoundary } from '../components/Presence';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';

// The sidebar stays put; only the article fades out and the next one rises in.
const articleMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};

export function DocsPage({ page }: { page: DocPage }) {
  const [navOpen, setNavOpen] = useState(false);
  // The phone menu closes on every new page.
  const [shown, setShown] = useState(page);
  if (shown !== page) {
    setShown(page);
    setNavOpen(false);
  }
  const index = DOC_PAGES.indexOf(page);
  const prev = DOC_PAGES[index - 1];
  const next = DOC_PAGES[index + 1];

  return (
    <div className="docs">
      <button
        type="button"
        className="docs__toggle"
        aria-expanded={navOpen}
        aria-controls="docs-nav"
        onClick={() => setNavOpen((v) => !v)}
      >
        <span>
          <span className="docs__toggle-label">Docs</span>
          {page.title}
        </span>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path
            d="M3 4.5 6 7.5 9 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <nav id="docs-nav" className={`docs__nav${navOpen ? ' is-open' : ''}`} aria-label="Docs">
        {DOC_GROUPS.map((group) => (
          <div key={group.label || 'main'} className="docs__group">
            {/* Ungrouped pages come first; naming them too keeps both lists on the same footing. */}
            <h2>{group.label || 'Guide'}</h2>
            <ul>
              {group.pages.map((p) => (
                <li key={p.slug}>
                  <Link href={p.path} aria-current={p === page ? 'page' : undefined}>
                    {p === page && (
                      <m.span
                        className="docs__mark"
                        layoutId="docs-current"
                        transition={SPRING.snappy}
                        aria-hidden="true"
                      />
                    )}
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <AnimatePresence mode="wait" initial={false}>
        <m.article key={page.slug} className="docs__body" {...articleMotion}>
          <PresenceBoundary>
            <header className="docs__head">
              {page.group && <p className="docs__eyebrow">{page.group}</p>}
              <h1>{page.title}</h1>
              {page.description && <p className="docs__lede">{page.description}</p>}
            </header>
            <div className="prose">
              <Markdown blocks={page.blocks} />
            </div>
            <div className="toc-rail">
              <OnThisPage blocks={page.blocks} />
            </div>
            <nav className="docs__pager" aria-label="Previous and next">
              {prev && (
                <Link className="docs__step docs__step--prev tint" href={prev.path}>
                  <span>Previous</span>
                  {prev.title}
                </Link>
              )}
              {next && (
                <Link className="docs__step docs__step--next tint" href={next.path}>
                  <span>Next</span>
                  {next.title}
                </Link>
              )}
            </nav>
          </PresenceBoundary>
        </m.article>
      </AnimatePresence>
    </div>
  );
}
