import {
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  multicall3Abi,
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
const word = (n: bigint) => pad(toHex(n), { size: 32 });

/** A chain whose token keeps its balances in slot 0, and where the swap ends as given. */
const chain = (swap: { success: boolean; returnData: Hex }, unspent: bigint) =>
  ({
    readContract: () => Promise.resolve(0x1234567890n),
    call: ({ data }: { data: Hex }) => {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      expect(args?.[0]).toHaveLength(2);
      return Promise.resolve({
        data: encodeFunctionResult({
          abi: multicall3Abi,
          functionName: 'aggregate3',
          result: [swap, { success: true, returnData: word(unspent) }],
        }),
      });
    },
  }) as unknown as PublicClient;

const simulate = (client: PublicClient, token: Address) =>
  simulatePath(client, ADAPTER, token, 1_000n, new Uint8Array(43));
const IN = '0x00000000000000000000000000000000000000aa';

describe('a simulated route', () => {
  it('gives what the swap pays out when all of the input is spent', async () => {
    expect(await simulate(chain({ success: true, returnData: word(77n) }, 0n), IN)).toBe(77n);
  });

  it('is partial when the swap works but hands some of the input back', async () => {
    expect(await simulate(chain({ success: true, returnData: word(77n) }, 1n), IN)).toBe('partial');
  });

  it('is partial when the adapter refuses because input was left', async () => {
    const reason = encodeErrorResult({
      abi: PARTIAL,
      errorName: 'PartialFill',
      args: [1_000n, 9n],
    });
    expect(await simulate(chain({ success: false, returnData: reason }, 1_000n), IN)).toBe(
      'partial',
    );
  });

  it('is no route when the swap fails for another reason', async () => {
    expect(await simulate(chain({ success: false, returnData: '0x' }, 1_000n), IN)).toBeNull();
  });
});
