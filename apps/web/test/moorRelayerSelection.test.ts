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
  it('draws it as often as any other relayer, whatever the two have staked', async () => {
    const { MOOR_RELAYERS } = await import('../src/lib/relayers');
    expect(MOOR_RELAYERS.robinhood).toEqual([MOOR]);

    for (const [moor, other] of [
      [1n, 3n],
      [3n, 1n],
    ] as const) {
      setStakedRelayers([relayer(OTHER, other), relayer(MOOR, moor)]);
      const bounds: bigint[] = [];
      const first = (pick: bigint) =>
        drawRelayers('robinhood', 'ETH', (bound) => {
          bounds.push(bound);
          return pick;
        })[0]?.id;
      expect([first(0n), first(1n)]).toEqual([OTHER, MOOR]);
      expect(bounds).toEqual([2n, 2n]);
    }
  });

  it('is never the default pick on a tied fee', () => {
    setStakedRelayers([relayer(OTHER, 1n), relayer(MOOR, 1n)]);
    expect(relayerOf('robinhood', 'auto', 'ETH')?.id).toBe(OTHER);
  });
});
