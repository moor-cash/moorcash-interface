import { Link } from './Link';

/** The header logo: the mark alone, leading home. */
export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Moor home">
      <img
        className="brand__ghost"
        decoding="async"
        src="/brand/moor-ghost-96.webp"
        alt=""
        width={44}
        height={44}
      />
    </Link>
  );
}
