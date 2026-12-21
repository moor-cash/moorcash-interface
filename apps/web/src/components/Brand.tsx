import { Link } from './Link';

/** The header wordmark, leading home. The drawn mark is being redesigned, so the name stands alone for now. */
export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Moor home">
      <span className="brand__word">moor</span>
    </Link>
  );
}
