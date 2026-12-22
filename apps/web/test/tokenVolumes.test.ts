import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { parseVolumes, volumeUrl } from '../src/lib/tokenVolumes';
import { ROBINHOOD_TOKENS } from '../src/lib/robinhoodTokens';
import { NETWORKS } from '../src/lib/onchain';
import { ROBINHOOD_UNISWAP } from '../src/lib/robinhoodVenues';

const row = (address: string, h24: unknown) => ({
  attributes: { address: address.toLowerCase(), volume_usd: { h24: h24 as string } },
});

describe('token volumes', () => {
  it('asks for every listed token in one request the service accepts', () => {
    const list = volumeUrl('robinhood').split('/').pop()!.split(',');
    expect(list).toContain(ROBINHOOD_UNISWAP.weth.toLowerCase());
    for (const t of ROBINHOOD_TOKENS) expect(list).toContain(t.address.toLowerCase());
    expect(list.length).toBeLessThanOrEqual(30);
  });

  it('reads a native coin through its wrapped token and leaves out what it cannot read', () => {
    const usdg = NETWORKS.robinhood.tokens.USDG!.address;
    const nvda = NETWORKS.robinhood.tokens.NVDA!.address;
    expect(
      parseVolumes('robinhood', {
        data: [
          row(ROBINHOOD_UNISWAP.weth, '118.5'),
          row(usdg, null),
          row(nvda, 'x'),
          row('0x1111111111111111111111111111111111111111', '9'),
        ],
      }),
    ).toEqual({ ETH: { volume: 118.5, tvl: null } });
    expect(parseVolumes('robinhood', {})).toEqual({});
  });
});

describe('listed Robinhood Chain tokens', () => {
  it('have checksummed addresses, each listed once', () => {
    for (const t of ROBINHOOD_TOKENS) expect(t.address).toBe(getAddress(t.address));
    expect(new Set(ROBINHOOD_TOKENS.map((t) => t.address)).size).toBe(ROBINHOOD_TOKENS.length);
    expect(new Set(ROBINHOOD_TOKENS.map((t) => t.symbol)).size).toBe(ROBINHOOD_TOKENS.length);
  });
});
