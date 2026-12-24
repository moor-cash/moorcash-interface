import { describe, expect, it, vi } from 'vitest';

import { orAgain } from '../src/lib/orAgain';

const no = () => Promise.reject(new Error('429'));

describe('orAgain', () => {
  it('asks no one else once there is an answer', async () => {
    const ask = vi.fn();
    await expect(orAgain(Promise.resolve(1), ask, undefined, [0, 0])).resolves.toBe(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it('takes the answer of a later try', async () => {
    const ask = vi.fn().mockImplementationOnce(no).mockResolvedValueOnce(3);
    await expect(orAgain(no(), ask, undefined, [0, 0])).resolves.toBe(3);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('asks nothing more once the answer is no longer wanted', async () => {
    const ask = vi.fn(no);
    let wanted = true;
    const answer = orAgain(no(), ask, () => wanted, [5, 5]);
    wanted = false;
    await expect(answer).rejects.toThrow('429');
    expect(ask).not.toHaveBeenCalled();
  });

  it('gives up with the last error', async () => {
    const ask = vi.fn(no);
    await expect(orAgain(no(), ask, undefined, [0, 0])).rejects.toThrow('429');
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
