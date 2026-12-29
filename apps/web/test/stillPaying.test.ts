import { describe, expect, it } from 'vitest';

import { NotPossibleError } from '../src/private/refusals';
import { stillPaying } from '../src/private/stillPaying';

const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

describe('Before a wallet is asked for something that took a while to prepare', () => {
  it('goes on with the wallet that was there at the press', () => {
    expect(() => stillPaying(A, { closed: false, payer: A })).not.toThrow();
    expect(() => stillPaying(A, { closed: false, payer: A.toLowerCase() })).not.toThrow();
  });

  it('stops when the private balance was locked or belongs to someone else by now', () => {
    expect(() => stillPaying(A, { closed: true, payer: A })).toThrow(NotPossibleError);
    expect(() => stillPaying(A, { closed: true, payer: A })).toThrow(/private balance was closed/);
  });

  it('stops when another wallet, or none, pays by now', () => {
    expect(() => stillPaying(A, { closed: false, payer: B })).toThrow(/wallet that pays changed/);
    expect(() => stillPaying(A, { closed: false, payer: undefined })).toThrow(NotPossibleError);
  });
});
