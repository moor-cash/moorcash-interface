import { describe, expect, it } from 'vitest';

import { isBypassing, markBypassing, relayedThrough, wentThroughRouter } from '../src/lib/bypass';

describe('relayers that send around the relay router', () => {
  const router = '0x00000000000000000000000000000000000000bB';

  it('counts a relay through the router, or any relay where there is no router', () => {
    expect(wentThroughRouter('0x00000000000000000000000000000000000000bb', router)).toBe(true);
    expect(wentThroughRouter('0x00000000000000000000000000000000000000aa', router)).toBe(false);
    expect(wentThroughRouter(null, router)).toBe(false);
    expect(wentThroughRouter('0x00000000000000000000000000000000000000aa', null)).toBe(true);
  });

  it('expects a swap to Solana to go through the contract that places its order', () => {
    const orders = '0x00000000000000000000000000000000000000cC';
    const swap = { solanaOrder: { orders: { address: orders } } };
    expect(wentThroughRouter(orders.toLowerCase(), relayedThrough(swap, router))).toBe(true);
    expect(wentThroughRouter(router, relayedThrough(swap, router))).toBe(false);
    expect(relayedThrough({}, router)).toBe(router);
    expect(relayedThrough({}, null)).toBeNull();
  });

  it('expects nothing of a swap to another chain, which every relayer sends past the router', () => {
    const run = { contract: '0x00000000000000000000000000000000000000dD', data: '0x12' };
    expect(relayedThrough({ run }, router)).toBeNull();
  });

  it('remembers a bypassing relayer whatever the case of its address', () => {
    const relayer = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
    expect(isBypassing(relayer)).toBe(false);
    markBypassing(relayer);
    expect(isBypassing(relayer.toLowerCase())).toBe(true);
  });
});
