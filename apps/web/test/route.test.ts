import { createPublicClient, custom, RpcRequestError, type Address } from 'viem';
import { describe, expect, it } from 'vitest';

import { unanswered } from '../src/lib/keepAsking';
import { UNISWAP } from '../src/lib/uniswapVenues';
import { bestRoute } from '../src/private/route';

const TOKEN: Address = '0x00000000000000000000000000000000000000f1';

/** The best route between ETH and a token while every node answers each question with this error. */
const routeWhile = (code: number, message: string) => {
  const venue = UNISWAP.robinhood;
  const request = () =>
    Promise.reject(
      new RpcRequestError({ body: {}, url: 'https://node.example', error: { code, message } }),
    );
  const client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
  return bestRoute(client, venue, venue.weth, TOKEN, 10n ** 15n);
};

describe('a route', () => {
  it.each([
    [3, 'execution reverted'],
    [-32000, 'execution reverted'],
    [-32000, 'out of gas'],
    [-32000, 'invalid opcode: INVALID'],
    [-32602, 'invalid params'],
  ])('is missing when the chain turns every pool down (%i %s)', async (code, message) => {
    expect(await routeWhile(code, message)).toBeNull();
  });

  it.each([
    [-32000, 'execution aborted (timeout = 5s)'],
    [-32000, 'header not found'],
    [-32000, 'missing trie node 0x12'],
    [-32001, 'block not found'],
    [-32002, 'resource unavailable'],
    [-32011, 'no backend is healthy'],
    [19, 'Temporary internal error. Please retry'],
  ])('is still unknown when the node failed at the question (%i %s)', async (code, message) => {
    const failed: unknown = await routeWhile(code, message).catch((e: unknown) => e);
    expect(unanswered(failed)).toBe(true);
  });
});
