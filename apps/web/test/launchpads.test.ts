import {
  BaseError,
  encodeErrorResult,
  HttpRequestError,
  InternalRpcError,
  pad,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { describe, expect, it } from 'vitest';

import { simulatePath } from '../src/private/launchpads';

const ADAPTER = '0x00000000000000000000000000000000000000ad';
const PARTIAL = parseAbi(['error PartialFill(uint256 expected, uint256 taken)']);

/** A chain whose token keeps its balances in slot 0, and where the swap ends as given. */
const chain = (swap: () => Hex) =>
  ({
    readContract: () => Promise.resolve(0x1234567890n),
    call: ({ to }: { to: Address }) => {
      expect(to).toBe(ADAPTER);
      return Promise.resolve().then(() => ({ data: swap() }));
    },
  }) as unknown as PublicClient;

/** A node's answer to a call that reverted with `data`. */
const refused = (data: Hex) => () => {
  throw new BaseError('execution reverted', {
    cause: Object.assign(new BaseError('reverted'), { data }),
  });
};

const simulate = (client: PublicClient, token: Address) =>
  simulatePath(client, ADAPTER, token, 1_000n, new Uint8Array(43));
const IN = '0x00000000000000000000000000000000000000aa';

describe('a simulated route', () => {
  it('gives what the swap pays out', async () => {
    expect(
      await simulate(
        chain(() => pad(toHex(77n), { size: 32 })),
        IN,
      ),
    ).toBe(77n);
  });

  it('is partial when the adapter refuses because input was left', async () => {
    const reason = encodeErrorResult({
      abi: PARTIAL,
      errorName: 'PartialFill',
      args: [1_000n, 9n],
    });
    expect(await simulate(chain(refused(reason)), IN)).toBe('partial');
  });

  it('is no route when the swap fails for another reason', async () => {
    expect(await simulate(chain(refused('0x')), IN)).toBeNull();
  });

  it('is an error, and no verdict on the route, when the node does not answer', async () => {
    const busy = new BaseError('call failed', {
      cause: new HttpRequestError({ url: 'https://node.example', status: 429 }),
    });
    await expect(
      simulate(
        chain(() => {
          throw busy;
        }),
        IN,
      ),
    ).rejects.toBe(busy);
    const broken = new BaseError('call failed', {
      cause: new InternalRpcError(new Error('no state')),
    });
    await expect(
      simulate(
        chain(() => {
          throw broken;
        }),
        IN,
      ),
    ).rejects.toBe(broken);
    const silent = { readContract: () => Promise.reject(busy) } as unknown as PublicClient;
    await expect(simulate(silent, '0x00000000000000000000000000000000000000bb')).rejects.toBe(busy);
  });
});
