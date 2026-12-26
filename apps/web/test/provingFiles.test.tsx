import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useProvingFiles } from '../src/lib/localAction';
import type { LocalPool } from '../src/private/localPool';

const open = (amount: number) => {
  const loadProver = vi.fn();
  const pool = { loadProver } as unknown as LocalPool;
  const hook = renderHook(
    (p: { pool: LocalPool | null; amount: number }) => useProvingFiles(p.pool, p.amount),
    { initialProps: { pool: null as LocalPool | null, amount } },
  );
  return { loadProver, pool, ...hook };
};
const connection = (saveData: boolean) =>
  Object.defineProperty(navigator, 'connection', { value: { saveData }, configurable: true });

describe('fetching the proving files', () => {
  afterEach(() => void Reflect.deleteProperty(navigator, 'connection'));

  it('starts as soon as the form has a private balance to work with', () => {
    const { loadProver, pool, rerender } = open(0);
    expect(loadProver).not.toHaveBeenCalled();
    rerender({ pool, amount: 0 });
    expect(loadProver).toHaveBeenCalledTimes(1);
  });

  it('waits for an amount where the browser is asked to save data', () => {
    connection(true);
    const { loadProver, pool, rerender } = open(0);
    rerender({ pool, amount: 0 });
    expect(loadProver).not.toHaveBeenCalled();
    rerender({ pool, amount: 1 });
    expect(loadProver).toHaveBeenCalledTimes(1);
  });
});
