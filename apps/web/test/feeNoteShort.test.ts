import { describe, expect, it } from 'vitest';

import { feeTopUp } from '../src/lib/market';
import { FeeNoteShort, planProblem, smallerAmountHelps } from '../src/private/feeNoteShort';

const ETH = 10n ** 18n;
const FEE = ETH / 1000n;

describe('a relayer fee with no note to come from', () => {
  it('knows that one note can never pay both the amount and the fee', () => {
    expect(smallerAmountHelps([], FEE)).toBe(false);
    expect(smallerAmountHelps([ETH], FEE)).toBe(false);
    expect(smallerAmountHelps([ETH, FEE - 1n, 5n], FEE)).toBe(false);
  });

  it('knows that a smaller amount frees the second note, in any order', () => {
    expect(smallerAmountHelps([FEE, ETH], FEE)).toBe(true);
    expect(smallerAmountHelps([ETH, ETH], FEE)).toBe(true);
  });

  it('offers a deposit only when nothing else helps', () => {
    const add = planProblem(new FeeNoteShort(false, 'ETH'), 'Can’t swap this amount');
    expect(add.label).toBe('Deposit a little more ETH');
    expect(add.deposit).toBe(true);
    const less = planProblem(new FeeNoteShort(true, 'BNB'), 'Can’t swap this amount');
    expect(less.label).toBe('Use a little less BNB');
    expect(less.deposit).toBe(false);
    expect(add.note).not.toBe(less.note);
  });

  it('keeps a long reason out of the button', () => {
    const long = 'Not enough in your private balance for that.';
    expect(planProblem(new Error(long), 'Can’t send this amount')).toEqual({
      label: 'Can’t send this amount',
      note: long,
      deposit: false,
    });
    expect(planProblem(new Error('Too small.'), 'x')).toEqual({
      label: 'Too small.',
      note: null,
      deposit: false,
    });
    expect(planProblem('odd', 'Can’t send this amount').label).toBe('Can’t send this amount');
  });

  it('suggests about $5 of the coin, or three fees when that is more', () => {
    expect(feeTopUp(0.0001, 2500)).toBeCloseTo(0.002, 12);
    expect(feeTopUp(0.003, 2500)).toBeCloseTo(0.009, 12);
    expect(feeTopUp(0.001, null)).toBeCloseTo(0.003, 12);
  });
});
