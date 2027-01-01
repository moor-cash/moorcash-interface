import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const notify = vi.fn();
vi.mock('../src/lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof Session>()),
  useSession: () => ({ notify }),
}));

const { clearSent, useInlineRun } = await import('../src/swap/inlineRun');

describe('the steps under a button', () => {
  const steps = async (task: Parameters<ReturnType<typeof useInlineRun>['start']>[0]) => {
    const { result } = renderHook(() => useInlineRun());
    act(() => result.current.start(task));
    await waitFor(() => expect(result.current.phase).toBe('done'));
    return result.current.steps.map((s) => s.label);
  };

  it('end on Done, and the toast says what was done', async () => {
    expect(await steps(() => Promise.resolve('Swapped 1 ETH.'))).toEqual(['Done']);
    expect(notify).toHaveBeenLastCalledWith('Swapped 1 ETH.');
  });

  it('end on what is still going on, where the money has not arrived', async () => {
    const task = () => Promise.resolve({ text: 'It’s on its way.', last: 'On its way' });
    expect(await steps(task)).toEqual(['On its way']);
    expect(notify).toHaveBeenLastCalledWith('It’s on its way.');
  });

  it('say by themselves that the wallet was told no, with no sentence next to them', async () => {
    const { result } = renderHook(() => useInlineRun());
    act(() =>
      result.current.start((progress) => {
        progress('Proving');
        progress('Confirm in your wallet');
        return Promise.reject(Object.assign(new Error('User rejected'), { code: 4001 }));
      }),
    );
    await waitFor(() => expect(result.current.outcome).toBe('failed'));
    expect(result.current.steps.map((s) => s.label)).toEqual([
      'Proving',
      'Rejected in your wallet',
    ]);
    expect(result.current.error).toBe('');
  });
});

describe('what is typed while an action runs', () => {
  it('stays for the next one, and what the action was for goes', () => {
    expect(clearSent('0.5')('0.5')).toBe('');
    expect(clearSent('0.5')('2')).toBe('2');
  });
});
