import type { ChainId } from '../../lib/market';
import robinhood from './robinhood/parts.json';

/** A part of a pool's history that comes with the app: whole blocks, up to `to`. */
export interface PackedFile {
  to: bigint;
  /** The notes the pool had by then, and the root of its tree. */
  leaves: number;
  root: bigint;
  url: string;
  integrity: string;
}

// Never put into the script as a data: URL, which the site's own policy does not let it fetch.
const urls = import.meta.glob<string>('./*/*.bin', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});

const history = (chain: ChainId, { pool, parts }: typeof robinhood) => ({
  pool,
  parts: parts.map(({ to, leaves, root, integrity }, i): PackedFile => ({
    to: BigInt(to),
    leaves,
    root: BigInt(root),
    url: urls[`./${chain}/${i}.bin`]!,
    integrity,
  })),
});

/** Written by scripts/pack-history.mjs before a release. */
export const PACKED: Partial<Record<ChainId, { pool: string; parts: readonly PackedFile[] }>> = {
  robinhood: history('robinhood', robinhood),
};
