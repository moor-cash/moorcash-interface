import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useLocalAction } from '../src/lib/localAction';

const session = vi.hoisted(() => ({
  localPool: {},
  syncLocal: vi.fn(() => Promise.resolve(0)),
}));
vi.mock('../src/lib/session', async (original) => ({
  ...(await original<object>()),
  useSession: () => session,
}));

describe('a payment that ends without an answer', () => {
  it('still brings the balance up to date, since it may have gone through', async () => {
    const { result } = renderHook(() => useLocalAction());
    const lost = new Error('the relayer never confirmed it');
    await act(async () => {
      await expect(result.current.run(() => Promise.reject(lost), null)).rejects.toBe(lost);
    });
    expect(session.syncLocal).toHaveBeenCalledTimes(1);
  });
});
