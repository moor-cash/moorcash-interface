import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useCrossings } from '../src/lib/useCrossings';
import { Chain } from './fakeCrossings';

const loads = vi.hoisted(() => ({ asked: 0 }));
vi.mock('../src/private/crossings', async (original) => {
  if (loads.asked++ === 0) throw new Error('the connection is gone');
  return original();
});

it('loads the swaps between networks again when the connection was gone', async () => {
  const engines = [new Chain('base', 8453).engine(), new Chain('bnb', 56).engine()];
  const { result } = renderHook(() => useCrossings(engines, vi.fn()));
  await waitFor(() => expect(result.current).not.toBe(null), { timeout: 4_000 });
  expect(loads.asked).toBe(2);
});
