import { afterEach, describe, expect, it, vi } from 'vitest';

import { drawRelayers, relayerOf, setStakedRelayers, type StakedRelayer } from '../src/lib/market';
import type * as Relayers from '../src/lib/relayers';

// Made-up addresses. The mock lists one of them as Moor's, so a future change that let the list reach selection
// would show up here as a different draw.
const MOOR = '0xa000000000000000000000000000000000000001';
const OTHER = '0xb000000000000000000000000000000000000002';

vi.mock('../src/lib/relayers', async (importOriginal) => {
  const real = await importOriginal<typeof Relayers>();
  return { ...real, MOOR_RELAYERS: { ...real.MOOR_RELAYERS, robinhood: [MOOR] } };
});

const relayer = (address: string, staked: bigint): StakedRelayer => ({
  address,
  short: address.slice(0, 6),
  url: `https://${address}.test`,
  host: `${address}.test`,
  staked,
  fees: { robinhood: { ETH: 0.001 } },
});

afterEach(() => setStakedRelayers([]));

describe('selection with a relayer Moor runs', () => {
  it('draws it by stake alone, like any other relayer', async () => {
    const { MOOR_RELAYERS } = await import('../src/lib/relayers');
    expect(MOOR_RELAYERS.robinhood).toEqual([MOOR]);

    setStakedRelayers([relayer(OTHER, 3n), relayer(MOOR, 1n)]);
    // Stake 3 to 1 with OTHER first: points 0..2 land on OTHER and only point 3 on MOOR, a quarter of the draws.
    const firsts = [0n, 1n, 2n, 3n].map((p) => drawRelayers('robinhood', 'ETH', () => p)[0]?.id);
    expect(firsts).toEqual([OTHER, OTHER, OTHER, MOOR]);
  });

  it('is never the default pick on a tied fee', () => {
    setStakedRelayers([relayer(OTHER, 1n), relayer(MOOR, 1n)]);
    expect(relayerOf('robinhood', 'auto', 'ETH')?.id).toBe(OTHER);
  });
});
