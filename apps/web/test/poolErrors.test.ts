import { moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import {
  BaseError,
  encodeAbiParameters,
  encodeErrorResult,
  InternalRpcError,
  RpcRequestError,
  type Hex,
} from 'viem';
import { describe, expect, it } from 'vitest';

import { depositLimit, poolError } from '../src/private/poolErrors';
import { runErrorText } from '../src/swap/inlineRun';

/** A node's answer to a call the contracts refuse: the revert data sits on the cause. */
const refusal = (data: Hex) =>
  new BaseError(`Execution reverted with reason: custom error ${data}.`, {
    cause: Object.assign(new Error('execution reverted'), { data }),
  });

const aboveCap = encodeErrorResult({
  abi: moorReserveAbi,
  errorName: 'DepositAboveCap',
  args: [4_849_985_333_000_000_000_000n, 100n * 10n ** 18n],
});

describe('pool errors', () => {
  it('words a deposit above the cap, which the reserve raises rather than the pool', () => {
    expect(aboveCap.startsWith('0xd60713b9')).toBe(true);
    expect(poolError(refusal(aboveCap))).toBe(
      'That is more than one deposit can be. Nothing was sent.',
    );
  });

  it('words an error of the pool itself', () => {
    const data = encodeErrorResult({ abi: moorPoolAbi, errorName: 'UnknownRoot', args: [1n] });
    expect(poolError(refusal(data))).toMatch(/^The pool moved on/);
  });

  it('names an error it has no words for, and leaves other failures alone', () => {
    const data = encodeErrorResult({ abi: moorReserveAbi, errorName: 'NoSwapPending' });
    expect(poolError(refusal(data))).toBe('The pool refused it (NoSwapPending). Nothing was sent.');
    expect(poolError(refusal('0x12345678'))).toBeNull();
    expect(poolError(new Error('offline'))).toBeNull();
  });

  it('gives a reason that came as plain text, a token’s or the router’s, in words', () => {
    const plain = (reason: string): Hex =>
      `0x08c379a0${encodeAbiParameters([{ type: 'string' }], [reason]).slice(2)}`;
    expect(poolError(refusal(plain('transfer amount exceeds balance')))).toBe(
      'transfer amount exceeds balance',
    );
    expect(poolError(refusal(plain('Too little received')))).toMatch(
      /^The price moved below your minimum/,
    );
    expect(poolError(refusal(plain('')))).toBe('The pool refused it. Nothing was sent.');
  });

  it('refuses an amount above the cap by name, and takes one at the cap', () => {
    const cap = 100n * 10n ** 18n;
    expect(depositLimit(cap + 1n, cap, 18, 'ETH')).toBe(
      'One deposit can be up to 100 ETH. Enter a smaller amount.',
    );
    expect(depositLimit(cap, cap, 18, 'ETH')).toBeNull();
    expect(depositLimit(300_000_000_000n, 250_000_000_000n, 6, 'USDC')).toBe(
      'One deposit can be up to 250,000 USDC. Enter a smaller amount.',
    );
  });

  it('never shows raw revert data under the button', () => {
    expect(runErrorText(refusal(aboveCap))).toBe(
      'The network refused this transaction. Nothing was sent.',
    );
    expect(runErrorText(new Error('The transaction failed onchain.'))).toBe(
      'The transaction failed onchain.',
    );
  });

  it('says so when the wallet could not reach the network, and does not claim nothing was sent', () => {
    const limited = new RpcRequestError({
      body: {},
      error: { code: 429, message: 'Rate Limit Hit' },
      url: 'https://node.example',
    });
    const text = runErrorText(new BaseError('RPC Request failed.', { cause: limited }));
    expect(text).toMatch(/^Can’t reach the network right now/);
    expect(text).not.toMatch(/Nothing was sent/);
    // The app's own words, which know that nothing left yet, stay as they are.
    const own = new Error('Can’t reach Base right now. Nothing was sent.', { cause: limited });
    expect(runErrorText(own)).toBe('Can’t reach Base right now. Nothing was sent.');
    expect(runErrorText(new InternalRpcError(new Error('-32603')))).not.toMatch(/reach/);
  });
});
