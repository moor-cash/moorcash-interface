import { describe, expect, it, vi } from 'vitest';

import { gasWithRoom } from '../src/private/gasLimit';

const ME = '0x00000000000000000000000000000000000000aa';
const call = {
  to: '0x00000000000000000000000000000000000000bb',
  data: '0x1234',
  value: 0n,
} as const;

describe('the gas limit asked for', () => {
  it('leaves half as much again above the estimate', async () => {
    const estimateGas = vi.fn().mockResolvedValue(1_966_958n);
    expect(await gasWithRoom({ estimateGas }, ME, call)).toBe(2_950_437n);
    expect(estimateGas).toHaveBeenCalledWith({ account: ME, ...call });
  });

  it('is left to the wallet when the node gives no estimate', async () => {
    const estimateGas = vi.fn().mockRejectedValue(new Error('busy'));
    expect(await gasWithRoom({ estimateGas }, ME, call)).toBeUndefined();
  });
});
