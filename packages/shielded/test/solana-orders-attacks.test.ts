import {
  concatHex,
  decodeFunctionData,
  encodeFunctionData,
  encodePacked,
  getAddress,
  keccak256,
  numberToHex,
  toHex,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { moorPoolAbi, moorSolanaOrdersAbi } from '@moor/contracts';

import {
  SOL_MINT,
  accountImplementationOf,
  deriveShieldedKeys,
  newSolanaOrder,
  parseSolanaOrderMemos,
  solanaOrderAddress,
  solanaOrderId,
  solanaOrderMemos,
  solanaOrderRefund,
  solanaOrderTerms,
} from '../src/index';
import type { NotedOrder, SolanaOrderParams, SolanaOrderTerms } from '../src/index';
import { DAI, USDC, WETH, chain } from './fake-chain';

/**
 * Attacks and accidents around an order to Solana, on the wallet's side: an address or a signature that differs from
 * the contract's, memos that were damaged or mixed up, a refund used somewhere else, and what two orders give away.
 */
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const CONTRACT = getAddress('0x00000000000000000000000000000000000000d1');
const orders = {
  address: CONTRACT,
  accountImplementation: accountImplementationOf(CONTRACT),
  wrappedNative: WETH,
  stable: USDC,
};
const hop = (fee: number, ...tokens: Address[]): Hex =>
  concatHex(tokens.flatMap((t, i) => (i === 0 ? [t] : [numberToHex(fee, { size: 3 }), t])));
const params: SolanaOrderParams = {
  orders,
  spending: alice.spending,
  token: DAI,
  paidOut: 10n ** 18n,
  fee: 10n ** 15n,
  maxBridgeFee: 10n ** 15n,
  feeSale: { sold: 10n ** 16n, path: hop(3000, DAI, WETH) },
  stablePath: hop(3000, DAI, USDC),
  minStable: 900_000n,
  takeToken: SOL_MINT,
  minTake: 6_000_000n,
  receiver: `0x${'5a'.repeat(32)}`,
};
const padded = (memos: Uint8Array[]) =>
  memos.map((memo) => {
    const full = new Uint8Array(64);
    full.set(memo);
    return full;
  });

/** The order test/MoorSolanaOrdersAttacks.t.sol (SolanaOrdersWalletVectorTest) carries out with the real contract. */
describe('the wallet and the contract', () => {
  const CHAIN_ID = 84_532;
  const STABLE = getAddress('0xfCd11287d18E31dE3E003a4DA27397b943510cBf');
  const WRAPPED = getAddress('0x08BCb022491380dEa9442B9B708bD27223906af6');
  const ACCOUNT = '0xf1772ce938BC656E6A91e84DffdbFc844f098366';
  const REFUND_CALL = '0x12ca61639732e1922356a52ef7ccfcd1a32bc56a02979757af3fae45ef94ff98';
  const BRIDGE_FEE = 10n ** 15n;
  const there = { ...orders, wrappedNative: WRAPPED, stable: STABLE };
  const noted: NotedOrder = {
    contract: CONTRACT,
    token: STABLE,
    takeToken: SOL_MINT,
    receiver: keccak256(toHex('a wallet on Solana')),
    salt: keccak256(toHex('salt')),
    fee: 2n * 10n ** 15n,
    maxBridgeFee: BRIDGE_FEE,
    soldForNative: 8_000_000n,
    minStable: 990_000_000n,
    minTake: 4_950_000_000n,
    nativeHops: numberToHex(500, { size: 3 }),
    stableHops: '0x',
  };
  const terms = solanaOrderTerms(noted, there, alice.spending);
  const ciphertexts = [0n, 1n, 2n, 3n, 4n].map((i) =>
    encodePacked(['string', 'uint256'], ['note ', i]),
  );
  const nullifier = BigInt('0x000a0e1a4903455732c5686da689155f73ef3e53eeace39a325d3d5ce9dc31c4');
  const deposit = encodeFunctionData({
    abi: moorPoolAbi,
    functionName: 'transact',
    args: [
      {
        proof: `0x${'00'.repeat(512)}`,
        root: BigInt('0x0e9287f8e79e6be5ab24001b38c6fefe3571f85601ae0c1c08100479d842a41d'),
        nullifiers: [nullifier, nullifier + 1n, nullifier + 2n],
        commitments: [
          BigInt('0x0429ce777c74e4e8d5537cee8c135c6d4faf1c1002b317bd3bc39a369b779d94'),
          BigInt('0x1e477183df6e4b67826fd06ecd7b8180cc77a0d12b607c8331ce6f0df09ffab5'),
          BigInt('0x62978485d58bb6439a4e350579611356dee87411f997105ce73fd190f6ad2ba1'),
          BigInt('0x1ba99fbc76638d475af1a78439e0113d7d0ccb3042ec0b7bd272bb18e42e93fe'),
          BigInt('0x3cc1ab5367eb54567d7ee27de4b2721732d8d02b50f159d5c08f6a64b1b1e060'),
        ],
        assocRoot: 0n,
      },
      {
        recipient: zeroAddress,
        relayer: zeroAddress,
        extAmount: 992_000_000n,
        relayerFee: 0n,
        refund: 0n,
        moorFee: 1_488_000n,
        deadline: 3_601n,
        token: STABLE,
        ciphertextHashes: ciphertexts.map((c) => keccak256(c)) as never,
        swapDataHash: `0x${'00'.repeat(32)}`,
      },
      ciphertexts as never,
    ],
  });
  const refund = (
    change: { chainId?: number; contract?: Address; terms?: SolanaOrderTerms } = {},
  ) =>
    solanaOrderRefund({
      chainId: CHAIN_ID,
      contract: CONTRACT,
      terms,
      spending: alice.spending,
      tx: { data: deposit },
      fee: BRIDGE_FEE,
      deadline: 3_601n,
      ...change,
    });

  it('agree on the address the money waits at', () => {
    expect(solanaOrderId(terms)).toBe(
      '0xfba2c853d1983289312eb1ee827f594e5af6409d0231f513e1d1e8611e657d4b',
    );
    expect(solanaOrderAddress(there, terms)).toBe(ACCOUNT);
  });

  it('agree on the call that brings it back', async () => {
    expect(keccak256((await refund()).data)).toBe(REFUND_CALL);
  });

  it('have no signature in common with another chain, contract or order', async () => {
    const signed = async (change: Parameters<typeof refund>[0]) => {
      const { args } = decodeFunctionData({
        abi: moorSolanaOrdersAbi,
        data: (await refund(change)).data,
      });
      return (args as readonly unknown[] | undefined)?.[6];
    };
    const other = { ...terms, minTake: terms.minTake - 1n };
    const all = await Promise.all([
      signed({}),
      signed({ chainId: 8_453 }),
      signed({ contract: DAI }),
      signed({ terms: other }),
    ]);
    expect(new Set(all).size).toBe(4);
  });
});

describe('damaged memos', () => {
  const terms = newSolanaOrder(params);
  const memos = padded(solanaOrderMemos(CONTRACT, terms));
  /** The same numbers on every run. */
  const noise = (() => {
    let seed = 7;
    return (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  })();

  it('never stop the scan and never make up an order', () => {
    for (let round = 0; round < 3_000; round++) {
      const count = 1 + noise(5);
      const garbage = Array.from({ length: count }, (_, i) => {
        const memo = Uint8Array.from({ length: 64 }, () => noise(256));
        memo[0] = 0xf2;
        memo[1] = (i << 4) | count;
        return memo;
      });
      const read = parseSolanaOrderMemos(garbage);
      // Whatever it reads belongs to a contract that is not Moor's, so the app leaves it out.
      if (read) expect(() => solanaOrderTerms(read, orders, alice.spending)).toThrow('another');
    }
  });

  it('read back as other terms, and so another address, when one bit of them changed', () => {
    const account = solanaOrderAddress(orders, terms);
    const used = solanaOrderMemos(CONTRACT, terms).map((m) => m.length);
    for (let round = 0; round < 500; round++) {
      const at = noise(memos.length);
      const byte = 2 + noise(used[at]! - 2);
      const changed = memos.map((m) => m.slice());
      changed[at]![byte]! ^= 1 << noise(8);
      const read = parseSolanaOrderMemos(changed);
      if (!read || read.contract !== CONTRACT) continue;
      const back = solanaOrderTerms(read, orders, alice.spending);
      expect(solanaOrderAddress(orders, back)).not.toBe(account);
    }
  });

  it('of two orders are not read as one', () => {
    const second = padded(solanaOrderMemos(CONTRACT, newSolanaOrder(params)));
    expect(parseSolanaOrderMemos([...memos, ...second])).toBeUndefined();
    expect(parseSolanaOrderMemos([...memos, memos[0]!])).toBeUndefined();
    expect(parseSolanaOrderMemos(memos.slice(0, -1))).toBeUndefined();
  });

  it('refuse an amount they would have to cut short', () => {
    for (const field of ['fee', 'maxBridgeFee', 'soldForNative', 'minStable'] as const) {
      expect(() => solanaOrderMemos(CONTRACT, { ...terms, [field]: 1n << 128n })).toThrow();
    }
    expect(() => solanaOrderMemos(CONTRACT, { ...terms, minTake: 1n << 64n })).toThrow();
  });
});

describe('what two orders of one account share', () => {
  it('is only what the user chose', () => {
    const [a, b] = [newSolanaOrder(params), newSolanaOrder(params)];
    const same = (Object.keys(a) as (keyof SolanaOrderTerms)[]).filter((k) => a[k] === b[k]);
    expect(same).not.toContain('salt');
    expect(same).not.toContain('orderKey');
    expect(same).not.toContain('refundKey');
  });
});

describe('terms the contract would refuse or could not place', () => {
  it('a wallet of all zeros is refused, as the contract would', () => {
    // It is the system program, and a point on the curve as well.
    expect(() => newSolanaOrder({ ...params, receiver: SOL_MINT })).toThrow();
  });

  it('an amount next to the largest is refused, since a better sale would no longer fit', () => {
    // minTake * give / minStable passes 64 bits as soon as the sale brings one unit more than its least.
    expect(() => newSolanaOrder({ ...params, minTake: (1n << 64n) - 1n })).toThrow();
  });
});
