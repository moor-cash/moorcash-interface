import { afterEach, describe, expect, it, vi } from 'vitest';

import { firstAnswer, keepAsking } from '../src/lib/keepAsking';

const no = () => Promise.reject(new Error('429'));
const never = () => new Promise<never>(() => {});
const wanted = () => true;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('keepAsking', () => {
  it('asks once when there is an answer', async () => {
    const ask = vi.fn(() => Promise.resolve(1));
    const onMiss = vi.fn();
    await expect(keepAsking(ask, { wanted, onMiss })).resolves.toBe(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(onMiss).not.toHaveBeenCalled();
  });

  it('does not give up while the connection is gone', async () => {
    let tries = 0;
    const ask = () => (++tries < 40 ? no() : Promise.resolve('back'));
    const onMiss = vi.fn();
    await expect(keepAsking(ask, { wanted, onMiss, waits: [0] })).resolves.toBe('back');
    expect(onMiss).toHaveBeenCalledTimes(39);
  });

  it('asks a first time before the caller counts as current', async () => {
    let current = false;
    const answer = keepAsking(() => Promise.resolve(1), { wanted: () => current });
    current = true;
    await expect(answer).resolves.toBe(1);
  });

  it('asks nothing more once the answer is no longer wanted', async () => {
    let on = true;
    const ask = vi.fn(() => {
      on = false;
      return no();
    });
    await expect(keepAsking(ask, { wanted: () => on, waits: [0] })).resolves.toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks at once when the connection comes back', async () => {
    const ask = vi.fn().mockImplementationOnce(no).mockResolvedValueOnce(2);
    const answer = keepAsking(ask, { wanted, waits: [60_000] });
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve));
    window.dispatchEvent(new Event('online'));
    await expect(answer).resolves.toBe(2);
  });

  it('leaves the nodes alone behind a hidden tab', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const ask = vi.fn().mockImplementationOnce(no).mockResolvedValueOnce(2);
    const answer = keepAsking(ask, { wanted, waits: [0] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ask).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await expect(answer).resolves.toBe(2);
  });
});

describe('firstAnswer', () => {
  it('leaves the second node alone when the first answers', async () => {
    const second = vi.fn(never);
    await expect(firstAnswer([() => Promise.resolve(1), second])).resolves.toBe(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('asks the second node when the first refuses', async () => {
    await expect(firstAnswer([no, () => Promise.resolve(2)])).resolves.toBe(2);
  });

  it('asks the second node when the first stays silent', async () => {
    vi.useFakeTimers();
    const second = vi.fn(() => Promise.resolve(2));
    const answer = firstAnswer<number>([never, second], 2_500);
    await vi.advanceTimersByTimeAsync(2_499);
    expect(second).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe(2);
  });

  it('fails when every node did', async () => {
    await expect(firstAnswer([no, no])).rejects.toThrow('429');
  });
});
