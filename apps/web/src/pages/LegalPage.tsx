import { ArrowUpLinear } from '../components/icons';

import { Link } from '../components/Link';
import { OnThisPage } from '../components/OnThisPage';
import { Markdown } from '../content/Markdown';
import type { LegalPage as Page } from '../content/pages';

export function LegalPage({ page }: { page: Page }) {
  return (
    <article className="legal">
      <header className="legal__head">
        <h1>{page.title}</h1>
        <p className="legal__date">Last Updated: {page.updated}</p>
      </header>
      <div className="prose">
        <Markdown blocks={page.blocks} />
      </div>
      <div className="toc-rail">
        <OnThisPage blocks={page.blocks} />
      </div>
      <p className="legal__top">
        <Link className="legal__toplink" href={page.path}>
          Back to top
          <ArrowUpLinear size={16} aria-hidden="true" />
        </Link>
      </p>
    </article>
  );
}
