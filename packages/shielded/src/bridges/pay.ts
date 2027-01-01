import { encodeFunctionData, erc20Abi, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';

import { AS_VALUE } from '../accounts';
import type { AccountFill, AccountStep } from '../accounts';
import { evmAddress, isNative } from './ask';
import type { BridgeAsk, BridgeSpend } from './ask';

const APPROVED_AMOUNT = 36n;

/** An amount in a bridge's call that is the amount given, or a fixed share of it. */
export interface Part {
  offset: bigint;
  /** What stands there when exactly `ask.amount` is given. */
  amount: bigint;
}

/** The steps that hand the money to a bridge: an approval and its call, or the call alone with the native coin in it. */
export function payingSteps(
  ask: BridgeAsk,
  spend: BridgeSpend,
  call: { target: Address; data: Hex; fixed?: bigint; parts: readonly Part[] },
): AccountStep[] {
  const { target, data, fixed = 0n } = call;
  const native = isNative(ask.give);
  const token = native ? zeroAddress : evmAddress(ask.give);
  const keep = native ? (spend.keepNative ?? 0n) : 0n;
  const given = { numerator: 1n, denominator: 1n, minimum: ask.amount };

  const fills: AccountFill[] = spend.follows
    ? call.parts.map(({ offset, amount }) => ({
        token,
        keep: native ? keep + fixed : 0n,
        ...(amount === ask.amount
          ? given
          : { numerator: amount, denominator: ask.amount, minimum: amount }),
        offset,
      }))
    : [];
  if (native) {
    const value = ask.amount + fixed;
    return [
      {
        target,
        value: spend.follows ? 0n : value,
        data,
        fills: spend.follows
          ? [{ token, keep, ...given, minimum: value, offset: AS_VALUE }, ...fills]
          : [],
      },
    ];
  }
  const approval: AccountStep = {
    target: token,
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [target, ask.amount],
    }),
    fills: spend.follows ? [{ token, keep: 0n, ...given, offset: APPROVED_AMOUNT }] : [],
  };
  return [approval, { target, value: fixed, data, fills }];
}
