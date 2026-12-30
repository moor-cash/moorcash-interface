import { readFileSync } from 'node:fs';

import { decodeFunctionData, getAddress, hexToBytes, numberToHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';

import {
  BLS12_381_R,
  IncrementalMerkleTree,
  domainValue,
  nativeAssetId,
  noteCommitment,
  noteCommitmentFromOwner,
  outputRho,
  publicSignalsOf,
} from '@moor/circuits';
import { moorPoolAbi } from '@moor/contracts';

import {
  MemoryStore,
  Scanner,
  TransactionBuilder,
  encryptNote,
  evmChain,
  loadScanKernel,
  newPaymentAddress,
  noteFinder,
  tokenAssetId,
} from '../src/index';
import type {
  PoolContext,
  PoolEvent,
  PoolEventSource,
  PreparedTransaction,
  Prover,
  ScannerOptions,
  ShieldedKeys,
  ViewingKeys,
} from '../src/index';

export const chain = evmChain(31337n);
export const POOL = getAddress('0x00000000000000000000000000000000000000aa');
export const USDC = getAddress('0x00000000000000000000000000000000000000cc');
export const DAI = getAddress('0x00000000000000000000000000000000000000dd');
export const WETH = getAddress('0x00000000000000000000000000000000000000ee');
export const domain = domainValue(1, 31337n, new Uint8Array(32).fill(1));
export const feeAsset = nativeAssetId(1, 31337n);
export const usdcAsset = tokenAssetId(chain, USDC);
export const daiAsset = tokenAssetId(chain, DAI);
export const poolContext: PoolContext = {
  address: POOL,
  chain,
  domain,
  feeAsset,
  wrappedNative: WETH,
};

/** Proves nothing: returns the witness's public signals, so the builder's own checks and encoding run. */
export const stubProver: Prover = {
  prove: (input) =>
    Promise.resolve({
      proof: {
        pi_a: ['1', '2'],
        pi_b: [
          ['3', '4'],
          ['5', '6'],
        ],
        pi_c: ['7', '8'],
        protocol: 'groth16',
        curve: 'bls12381',
      },
      publicSignals: publicSignalsOf(input),
    }),
};

let kernel: ReturnType<typeof loadScanKernel> | undefined;
export const compiledKernel = () =>
  (kernel ??= loadScanKernel(readFileSync(new URL('../src/scan-kernel.wasm', import.meta.url))));

/** The way the app looks for notes, on this thread. */
export const quickFinder = (keys: Pick<ViewingKeys, 'ivk' | 'ovk'>) =>
  noteFinder(keys, compiledKernel);

const randomField = () =>
  BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}`) %
  BLS12_381_R;

const assetOf = (token: Address) =>
  getAddress(token) === zeroAddress ? feeAsset : tokenAssetId(chain, token);

/**
 * A pool that logs what Pool.transact and Pool.swap would: three nullifiers, SwapExecuted on a swap, five commitments,
 * and the surplus note when a swap pays above minOut; one block per transaction. `fund` mints notes out of thin air;
 * `include` lands a PreparedTransaction exactly as built, a swap at `swapRate` (output per input, as a fraction).
 */
/** The deposit label of every note `fund` makes unless told otherwise. */
export const FUND_LABEL = 0x5eedn;

/** Who sends every transaction on the fake chain: the depositor, or the relayer that gets the fee. */
export const SUBMITTER: Address = '0x5555555555555555555555555555555555555555';

type SettledExt = {
  token: Address;
  recipient: Address;
  extAmount: bigint;
  moorFee: bigint;
  relayerFee: bigint;
  refund: bigint;
};
type ReserveLog = { token: Address; amount: bigint } & (
  { move: 'deposited' | 'paid'; account: Address } | { move: 'fee' }
);

export class FakeChain implements PoolEventSource {
  readonly log: PoolEvent[] = [];
  readonly tree = new IncrementalMerkleTree();
  block = 10n;
  /** eth_getLogs-style calls served, with their ranges. */
  readonly requests: [bigint, bigint][] = [];
  /** Every call the scanner made, in order, as a wallet's RPC provider would see it. */
  readonly calls: string[] = [];
  private readonly roots = new Set<bigint>();
  swapRate: [bigint, bigint] = [1n, 1n];

  /**
   * Funds `keys` with notes of [value, asset_id] or [value, asset_id, label]; the label defaults to FUND_LABEL, as if
   * every note came from one deposit.
   */
  fund(keys: ViewingKeys, notes: ([bigint, bigint] | [bigint, bigint, bigint])[]): void {
    for (let i = 0; i < notes.length; i += 5) {
      const nullifiers: [bigint, bigint, bigint] = [randomField(), randomField(), randomField()];
      const outputs: ([bigint, bigint] | [bigint, bigint, bigint])[] = notes.slice(i, i + 5);
      while (outputs.length < 5) outputs.push([0n, feeAsset]);
      const ciphertexts: Uint8Array[] = [];
      const commitments = outputs.map(([value, assetId, label], j) => {
        const to = newPaymentAddress(keys);
        const note = {
          value,
          assetId,
          owner: to.ownerD,
          rho: outputRho(nullifiers, j),
          rseed: crypto.getRandomValues(new Uint8Array(32)),
          label: label ?? FUND_LABEL,
        };
        ciphertexts.push(encryptNote({ note, recipient: to, domain, ovk: new Uint8Array(32) }));
        return noteCommitment(domain, note);
      });
      this.append(nullifiers, commitments, ciphertexts);
    }
  }

  include(tx: PreparedTransaction): void {
    const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: tx.data });
    if (functionName === 'swap') {
      const [proof, ext, swapData, ciphertexts, surplusCiphertext] = args;
      const amountIn = -ext.extAmount;
      const amountOut = (amountIn * this.swapRate[0]) / this.swapRate[1];
      if (amountOut < swapData.minOut) throw new Error('Too little received');
      const surplus = amountOut - swapData.minOut;
      const assetOut = assetOf(swapData.tokenOut);
      this.append(
        proof.nullifiers,
        proof.commitments,
        ciphertexts.map((c) => hexToBytes(c)),
        {
          swap: {
            tokenIn: ext.token,
            tokenOut: swapData.tokenOut,
            amountIn,
            amountOut,
            minOut: swapData.minOut,
            swapFee: ext.moorFee,
          },
          ...(surplus > 0n && {
            surplus: {
              value: surplus,
              assetId: assetOut,
              commitment: noteCommitmentFromOwner(domain, surplus, assetOut, swapData.surplusP),
              ciphertext: surplusCiphertext,
            },
          }),
        },
      );
      return;
    }
    const [proof, ext, ciphertexts] = args as unknown as [
      { nullifiers: readonly bigint[]; commitments: readonly bigint[] },
      SettledExt,
      readonly `0x${string}`[],
    ];
    this.append(
      proof.nullifiers,
      proof.commitments,
      ciphertexts.map((c) => hexToBytes(c)),
    );
    this.settle(ext);
  }

  /** What the reserves log after a transaction's outputs, in the order `Pool._settle` moves the funds. */
  private settle({ token, recipient, extAmount, moorFee, relayerFee, refund }: SettledExt): void {
    const last = this.log.at(-1)!;
    let logIndex = last.logIndex;
    const add = (event: ReserveLog) => {
      if (event.amount === 0n) return;
      this.log.push({
        type: 'reserve',
        blockNumber: last.blockNumber,
        blockTimestamp: FakeChain.timeOf(last.blockNumber),
        transactionHash: FakeChain.hashOf(last.blockNumber),
        logIndex: ++logIndex,
        ...event,
      });
    };
    if (extAmount !== 0n) {
      add(
        extAmount < 0n
          ? { move: 'paid', token, account: recipient, amount: -extAmount }
          : { move: 'deposited', token, account: SUBMITTER, amount: extAmount },
      );
      add({ move: 'fee', token, amount: moorFee });
    }
    add({ move: 'paid', token: zeroAddress, account: SUBMITTER, amount: relayerFee });
    add({ move: 'paid', token: zeroAddress, account: recipient, amount: refund });
  }

  private append(
    nullifiers: readonly bigint[],
    commitments: readonly bigint[],
    ciphertexts: Uint8Array[],
    swap?: {
      swap: {
        tokenIn: Address;
        tokenOut: Address;
        amountIn: bigint;
        amountOut: bigint;
        minOut: bigint;
        swapFee: bigint;
      };
      surplus?: { value: bigint; assetId: bigint; commitment: bigint; ciphertext: Hex };
    },
  ): void {
    this.block += 1n;
    const blockTimestamp = FakeChain.timeOf(this.block);
    const transactionHash = FakeChain.hashOf(this.block);
    let logIndex = 0;
    for (const nullifier of nullifiers) {
      this.log.push({
        type: 'nullifier',
        blockNumber: this.block,
        blockTimestamp,
        transactionHash,
        logIndex: logIndex++,
        nullifier,
      });
    }
    if (swap) {
      this.log.push({
        type: 'swap',
        blockNumber: this.block,
        blockTimestamp,
        transactionHash,
        logIndex: logIndex++,
        ...swap.swap,
      });
    }
    commitments.forEach((commitment, j) => {
      this.log.push({
        type: 'commitment',
        blockNumber: this.block,
        blockTimestamp,
        transactionHash,
        logIndex: logIndex++,
        leafIndex: this.tree.insert(commitment),
        commitment,
        ciphertext: ciphertexts[j]!,
      });
    });
    if (swap?.surplus) {
      const { value, assetId, commitment, ciphertext } = swap.surplus;
      this.log.push({
        type: 'surplus',
        blockNumber: this.block,
        blockTimestamp,
        transactionHash,
        logIndex: logIndex++,
        leafIndex: this.tree.insert(commitment),
        commitment,
        value,
        assetId,
        ciphertext: hexToBytes(ciphertext),
      });
    }
    this.roots.add(this.tree.root);
  }

  static timeOf(blockNumber: bigint): bigint {
    return 1_700_000_000n + blockNumber * 2n;
  }

  /** One transaction per block here, so the block number stands in for its hash. */
  static hashOf(blockNumber: bigint): Hex {
    return numberToHex(blockNumber, { size: 32 });
  }

  latestBlock(): Promise<bigint> {
    this.calls.push('latestBlock');
    return Promise.resolve(this.block);
  }

  events(fromBlock: bigint, toBlock: bigint): Promise<PoolEvent[]> {
    this.requests.push([fromBlock, toBlock]);
    this.calls.push(`events ${fromBlock}-${toBlock}`);
    return Promise.resolve(
      this.log.filter((e) => e.blockNumber >= fromBlock && e.blockNumber <= toBlock),
    );
  }

  isKnownRoot(root: bigint): Promise<boolean> {
    this.calls.push('isKnownRoot');
    return Promise.resolve(this.roots.has(root));
  }
}

/** An account with 3,000 USDC in two notes and 1 ETH on this chain, read to the end. */
export async function accountOn<C extends FakeChain>(
  source: C,
  keys: ShieldedKeys,
  options: Partial<ScannerOptions> = {},
) {
  source.fund(keys, [
    [1_000_000_000n, usdcAsset],
    [2_000_000_000n, usdcAsset],
    [10n ** 18n, feeAsset],
  ]);
  const store = new MemoryStore();
  const scanner = await Scanner.open({
    ...{ confirmations: 0n, keys, domain, source, store },
    ...options,
  });
  await scanner.sync();
  const builder = new TransactionBuilder({
    keys,
    pool: poolContext,
    scanner,
    prover: stubProver,
  });
  return { source, store, scanner, builder };
}
