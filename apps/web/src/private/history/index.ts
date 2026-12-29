// Written by scripts/pack-history.mjs before a release.
import robinhood from './robinhood.json?url';
import type { ChainId } from '../../lib/market';

export interface Packed {
  pool: string;
  to: bigint;
  leaves: number;
  url: string;
  integrity: string;
}

export const PACKED: Partial<Record<ChainId, Packed>> = {
  robinhood: {
    pool: '0x00000000333a85a114daE0eC29c4A626caEcd1bd',
    to: 149_247_110n,
    leaves: 213,
    url: robinhood,
    integrity: 'sha384-Zz1TlnQPmchCaiBJaw5m0zArYLTZUB0oFoqmCNsez5mr/c3JL0eXhLX+grQjx2c5',
  },
};
