import { AltArrowDownLinear, ArrowLeftLinear, ArrowRightLinear } from '../components/icons';
import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { Markdown } from '../content/Markdown';
import { DOC_GROUPS, DOC_PAGES, type DocPage } from '../content/pages';
import { Link } from '../components/Link';
import { OnThisPage } from '../components/OnThisPage';
import { PresenceBoundary, SlideThumb } from '../components/Presence';
import { DURATION, SPRING, exitTween, tween } from '../lib/motion';
import { RevealWatch } from '../lib/reveal';

// The sidebar stays put; only the article fades out and the next one rises in. Opacity and a short rise only (no
// filter), so a long page swaps without repainting; the exit is shorter than the enter so the next page never waits.
// The rise is a transform value, which MotionConfig drops under reduced motion, leaving the fade.
const articleMotion = {
  initial: { opacity: 0, y: 6 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { opacity: tween(DURATION.med), y: SPRING.soft },
  },
  exit: { opacity: 0, transition: exitTween(0.12) },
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
        <AltArrowDownLinear size={16} />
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
                    {p === page && <SlideThumb className="docs__mark" group="docs-current" />}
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
              <h1>{page.title}</h1>
              {page.description && <p className="docs__lede">{page.description}</p>}
            </header>
            <div className="prose">
              <Markdown blocks={page.blocks} />
            </div>
            <div className="toc-rail">
              {/* Docs keep the rail from two sections up, so the right column never sits empty beside short pages. */}
              <OnThisPage blocks={page.blocks} min={2} />
            </div>
            <RevealWatch k={page.slug} />
            <nav className="docs__pager" aria-label="Previous and next">
              {prev && (
                <Link className="docs__step docs__step--prev tint" href={prev.path}>
                  <span>
                    <ArrowLeftLinear size={16} aria-hidden="true" />
                    Previous
                  </span>
                  {prev.title}
                </Link>
              )}
              {next && (
                <Link className="docs__step docs__step--next tint" href={next.path}>
                  <span>
                    Next
                    <ArrowRightLinear size={16} aria-hidden="true" />
                  </span>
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
