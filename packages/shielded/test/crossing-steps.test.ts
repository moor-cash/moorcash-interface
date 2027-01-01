import {
  decodeFunctionData,
  encodePacked,
  getAddress,
  multicall3Abi,
  pad,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { arrivalSteps, departureSteps, feeLeft, restTo, sentTogether } from '../src/crossing-steps';
import type { Arrival, Departure } from '../src/crossing-steps';
import { payingSteps } from '../src/bridges/pay';
import { AccountModel } from './account-model';

const at = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
const [ACCOUNT, ROUTER, WRAPPED, STABLE, OTHER] = [at(1), at(2), at(3), at(4), at(5)];
const [BRIDGE, POOL, RESERVE, SOMEBODY, SENDER] = [at(11), at(12), at(13), at(14), at(15)];
const venue = { router: ROUTER, wrappedNative: WRAPPED };
const path = (from: Address, to: Address): Hex =>
  encodePacked(['address', 'uint24', 'address'], [from, 500, to]);
const worth = new Map([
  [WRAPPED, 2000n],
  [STABLE, 1n],
  [OTHER, 10n],
]);
const model = () => new AccountModel({ account: ACCOUNT, ...venue, worth });
const FEE = 30n;
const FIXED = 50n;

/** Follows a departure to the bridge, whose call is a stand-in that takes what it may. */
function depart(
  d: Omit<Departure, 'venue' | 'account' | 'fee' | 'fixed'>,
  paid = d.amount,
  { fee, fixed } = { fee: FEE, fixed: FIXED },
) {
  const { steps, given, spend } = departureSteps({ venue, account: ACCOUNT, fee, fixed, ...d });
  const account = model();
  account.add(d.token, paid);
  const ask = {
    fromChain: 8453,
    toChain: 1,
    give: pad(d.give),
    take: pad(at(9)),
    takeDecimals: 6,
    amount: given,
    sender: pad(ACCOUNT),
    receiver: pad(at(8)),
    arrival: pad(at(8)),
  };
  const call = { target: BRIDGE, data: '0x12345678' as Hex, fixed, parts: [] };
  account.run([...steps, ...payingSteps(ask, spend, call)], fee);
  const [bridge, ...more] = account.reached;
  expect(more).toEqual([]);
  expect(account.standing()).toEqual([]);
  return { given, bridge: bridge!, account };
}

describe('a departure', () => {
  it('hands the native coin over without the fee and the fixed part', () => {
    const { given, bridge, account } = depart({
      token: zeroAddress,
      give: zeroAddress,
      amount: 1000n,
    });
    expect(given).toBe(1000n - FEE - FIXED);
    expect(bridge.value).toBe(given + FIXED);
    expect(account.of(zeroAddress)).toBe(0n);
  });

  it('wraps the native coin for a bridge that takes only tokens', () => {
    const { given, bridge, account } = depart({ token: zeroAddress, give: WRAPPED, amount: 1000n });
    expect(given).toBe(920n);
    expect([bridge.value, bridge.allowed.get(WRAPPED)]).toEqual([FIXED, 920n]);
    expect([account.of(zeroAddress), account.of(WRAPPED)]).toEqual([0n, 0n]);
  });

  it('sells the native coin for the stablecoin and hands over all the sale brings', () => {
    const minimum = 920n * 1990n;
    const { given, bridge, account } = depart({
      token: zeroAddress,
      give: STABLE,
      amount: 1000n,
      forGive: { path: path(WRAPPED, STABLE), minimum },
    });
    expect(given).toBe(minimum);
    expect(bridge.allowed.get(STABLE)).toBe(920n * 2000n);
    expect([account.of(zeroAddress), account.of(WRAPPED), account.of(STABLE)]).toEqual([
      0n,
      0n,
      0n,
    ]);
  });

  it.each([
    ['as the native coin', zeroAddress],
    ['as it is', WRAPPED],
  ])('takes the fees out of the wrapped native coin and hands the rest over %s', (_, give) => {
    const { given, bridge, account } = depart({ token: WRAPPED, give, amount: 1000n });
    expect(given).toBe(920n);
    expect(give === WRAPPED ? bridge.allowed.get(WRAPPED) : bridge.value - FIXED).toBe(920n);
    expect([account.of(zeroAddress), account.of(WRAPPED)]).toEqual([0n, 0n]);
  });

  it('sells just enough of the stablecoin for the fees and hands over the rest', () => {
    const { given, bridge, account } = depart({
      token: STABLE,
      give: STABLE,
      amount: 1_000_000n,
      forNative: { path: path(STABLE, WRAPPED), sold: 162_000n },
    });
    expect(given).toBe(1_000_000n - 162_000n);
    expect([bridge.value, bridge.allowed.get(STABLE)]).toEqual([FIXED, given]);
    // One unit more than the fees came out of the sale.
    expect([account.of(STABLE), account.of(zeroAddress)]).toEqual([0n, 1n]);
  });

  it('sells nothing for fees nobody takes, as when the own wallet sends it over a bridge without a fixed part', () => {
    const none = { fee: 0n, fixed: 0n };
    const stable = { token: STABLE, give: STABLE, amount: 1_000_000n };
    expect(depart(stable, stable.amount, none).given).toBe(stable.amount);
    const forGive = { path: path(OTHER, STABLE), minimum: 9_900n };
    const sold = depart({ token: OTHER, give: STABLE, amount: 1_000n, forGive }, 1_000n, none);
    expect(sold.given).toBe(9_900n);
    expect(sold.account.of(OTHER)).toBe(0n);
  });

  it('sells another token twice, for the fees and for the stablecoin', () => {
    const { given, bridge, account } = depart({
      token: OTHER,
      give: STABLE,
      amount: 100_000n,
      forNative: { path: path(OTHER, WRAPPED), sold: 16_000n },
      forGive: { path: path(OTHER, STABLE), minimum: 830_000n },
    });
    expect(given).toBe(830_000n);
    expect(bridge.allowed.get(STABLE)).toBe(840_000n);
    expect([account.of(OTHER), account.of(STABLE)]).toEqual([0n, 0n]);
  });

  it.each([
    ['the native coin', zeroAddress],
    ['the wrapped native coin', WRAPPED],
  ])('sells another token once when it leaves as %s', (_, give) => {
    const { given, bridge, account } = depart({
      token: OTHER,
      give,
      amount: 100_000n,
      forGive: { path: path(OTHER, WRAPPED), minimum: 480n },
    });
    expect(given).toBe(480n - FEE - FIXED);
    expect(give === WRAPPED ? bridge.allowed.get(WRAPPED) : bridge.value - FIXED).toBe(420n);
    expect([account.of(OTHER), account.of(WRAPPED), account.of(zeroAddress)]).toEqual([0n, 0n, 0n]);
  });

  it('does nothing while its money is not there', () => {
    for (const d of [
      { token: zeroAddress, give: zeroAddress, amount: 1000n },
      { token: WRAPPED, give: WRAPPED, amount: 1000n },
      {
        token: OTHER,
        give: STABLE,
        amount: 100_000n,
        forNative: { path: path(OTHER, WRAPPED), sold: 16_000n },
        forGive: { path: path(OTHER, STABLE), minimum: 830_000n },
      },
    ]) {
      expect(() => depart(d, 0n)).toThrow();
    }
  });

  it('is not written when the fees leave nothing, or when a sale it needs is missing', () => {
    const of = (d: Omit<Departure, 'venue' | 'account' | 'fee' | 'fixed'>) => () =>
      departureSteps({ venue, account: ACCOUNT, fee: FEE, fixed: FIXED, ...d });
    expect(of({ token: zeroAddress, give: zeroAddress, amount: 80n })).toThrow('fees');
    expect(of({ token: zeroAddress, give: STABLE, amount: 1000n })).toThrow('sale');
    expect(of({ token: STABLE, give: STABLE, amount: 1000n })).toThrow('sale');
    expect(
      of({
        token: STABLE,
        give: STABLE,
        amount: 1000n,
        forNative: { path: path(STABLE, WRAPPED), sold: 1000n },
      }),
    ).toThrow('fees');
  });

  it('is not written along a path that starts or ends elsewhere', () => {
    const wrong = (sale: Hex) => () =>
      departureSteps({
        venue,
        account: ACCOUNT,
        fee: FEE,
        fixed: FIXED,
        token: zeroAddress,
        give: STABLE,
        amount: 1000n,
        forGive: { path: sale, minimum: 1n },
      });
    expect(wrong(path(OTHER, STABLE))).toThrow('path');
    expect(wrong(path(WRAPPED, OTHER))).toThrow('path');
  });
});

describe('an arrival', () => {
  const arrive = (
    a: Omit<Arrival, 'venue' | 'account' | 'fee'>,
    end: 'pool' | 'address',
    extra = 0n,
  ) => {
    const arrival = { venue, account: ACCOUNT, fee: FEE, ...a };
    const left = feeLeft(arrival);
    const native = a.token === zeroAddress;
    const steps = arrivalSteps(
      arrival,
      end === 'address'
        ? { to: SOMEBODY }
        : {
            deposit: { to: POOL, data: '0xabcdef01', value: native ? left : 0n },
            // The reserve is what takes the token, in the Pool's name.
            ...(!native && { reserve: RESERVE }),
          },
    );
    const account = model();
    account.add(a.token, a.amount + extra);
    account.run(steps, FEE);
    return { left, steps, account, last: account.reached.at(-1)! };
  };

  it('deposits the native coin less the fee', () => {
    const { left, account, last } = arrive({ token: zeroAddress, amount: 1000n }, 'pool');
    expect([left, last.target, last.value]).toEqual([970n, POOL, 970n]);
    expect(account.of(zeroAddress)).toBe(0n);
  });

  it('allows the reserve exactly what the deposit takes', () => {
    const { left, steps, account } = arrive(
      {
        token: STABLE,
        amount: 1_000_000n,
        forNative: { path: path(STABLE, WRAPPED), sold: 62_000n },
      },
      'pool',
    );
    expect(left).toBe(938_000n);
    expect(steps.at(-1)).toMatchObject({ target: POOL, value: 0n, data: '0xabcdef01', fills: [] });
    const approval = steps.at(-2)!;
    expect(approval.target).toBe(STABLE);
    expect(approval.data).toContain(RESERVE.slice(2).toLowerCase());
    expect(approval.data).toContain(left.toString(16));
    expect(account.of(zeroAddress)).toBe(1n);
  });

  it('deposits all of a coin that came with the native coin its fee takes', () => {
    const arrival: Arrival = {
      ...{ venue, account: ACCOUNT, fee: FEE, token: STABLE, amount: 1_000_000n },
      forNative: 'held',
    };
    expect(feeLeft(arrival)).toBe(1_000_000n);
    const deposit = { to: POOL, data: '0xabcdef01' as Hex, value: 0n };
    const account = model();
    account.add(STABLE, 1_000_000n);
    account.add(zeroAddress, 500n);
    account.run(arrivalSteps(arrival, { deposit, reserve: RESERVE }), FEE);
    expect(account.reached.at(-1)).toMatchObject({ target: POOL });
    expect(account.of(zeroAddress)).toBe(500n - FEE);
  });

  it('leaves nothing behind once the rest of the sale went to whoever sent it', () => {
    const arrival: Arrival = {
      ...{ venue, account: ACCOUNT, fee: FEE, token: STABLE, amount: 1_000_000n },
      forNative: { path: path(STABLE, WRAPPED), sold: 62_000n },
    };
    const account = model();
    account.add(STABLE, 1_000_000n);
    account.run([...arrivalSteps(arrival, { to: SOMEBODY }), restTo(SENDER, FEE)], FEE);
    expect(account.reached.at(-1)).toMatchObject({ target: SENDER, value: 1n });
    expect([account.of(STABLE), account.of(zeroAddress)]).toEqual([0n, 0n]);
  });

  it('unwraps the fee out of the wrapped native coin', () => {
    const { left, account } = arrive({ token: WRAPPED, amount: 1000n }, 'address');
    expect(left).toBe(970n);
    expect([account.of(WRAPPED), account.of(zeroAddress)]).toEqual([0n, 0n]);
  });

  it.each([
    ['the native coin', { token: zeroAddress, amount: 1000n }, 970n],
    [
      'a token',
      {
        token: STABLE,
        amount: 1_000_000n,
        forNative: { path: path(STABLE, WRAPPED), sold: 62_000n },
      },
      938_000n,
    ],
  ])('sends all there is of %s to an address', (_, a, left) => {
    const { account, last } = arrive(a, 'address', 7n);
    expect(last.value).toBe(left + 7n);
    expect(a.token === zeroAddress ? last.target : getAddress(`0x${last.data.slice(34, 74)}`)).toBe(
      SOMEBODY,
    );
    expect(account.of(a.token)).toBe(0n);
  });

  it('is not written when the fee leaves nothing or its sale is missing', () => {
    const base = { venue, account: ACCOUNT, fee: FEE };
    expect(() => feeLeft({ ...base, token: zeroAddress, amount: 30n })).toThrow('fee');
    expect(() => feeLeft({ ...base, token: STABLE, amount: 1000n })).toThrow('sale');
  });
});

it('sends a withdrawal and the order it pays for in one transaction, or neither', () => {
  const calls = [
    { to: POOL, data: '0x01' as Hex },
    { to: BRIDGE, data: '0x02' as Hex },
  ];
  const { to, data } = sentTogether(calls);
  expect(to).toBe('0xcA11bde05977b3631167028862bE2a173976CA11');
  const { functionName, args } = decodeFunctionData({ abi: multicall3Abi, data });
  expect(functionName).toBe('aggregate3');
  expect(args[0]).toEqual(
    calls.map(({ to: target, data: callData }) => ({ target, allowFailure: false, callData })),
  );
});
