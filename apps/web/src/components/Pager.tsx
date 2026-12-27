import { pageSteps } from '../lib/pages';
import { AltArrowRightLinear } from './icons';
import './pager.css';

export function Pager({
  page,
  pages,
  label,
  note,
  onPage,
}: {
  page: number;
  pages: number;
  label: string;
  /** Which rows are on screen, as "26–50 of 60". */
  note: string;
  onPage: (page: number) => void;
}) {
  if (pages === 1) return <p className="pager pager__note">{note}</p>;
  return (
    <nav className="pager" aria-label={label}>
      <span className="pager__note" aria-live="polite">
        {note}
      </span>
      <div className="pager__pages">
        <button
          type="button"
          className="pager__btn pager__btn--back"
          aria-label="Previous page"
          disabled={page === 1}
          onClick={() => onPage(page - 1)}
        >
          <AltArrowRightLinear size={16} aria-hidden="true" />
        </button>
        {pageSteps(page, pages).map((n, i) =>
          n === null ? (
            <span key={`gap-${i}`} className="pager__gap" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              className="pager__btn"
              aria-label={`Page ${n}`}
              aria-current={n === page ? 'page' : undefined}
              onClick={() => onPage(n)}
            >
              {n}
            </button>
          ),
        )}
        <button
          type="button"
          className="pager__btn"
          aria-label="Next page"
          disabled={page === pages}
          onClick={() => onPage(page + 1)}
        >
          <AltArrowRightLinear size={16} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
