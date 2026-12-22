import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText } from '../src/lib/copy';

afterEach(() => vi.unstubAllGlobals());

describe('copying', () => {
  it('reports what the browser did, so a button never claims a copy that failed', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('moor1abc')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('moor1abc');
    expect(await copyText('moor1abc')).toBe(false);
  });

  it('is a failure where the page has no clipboard', async () => {
    vi.stubGlobal('navigator', {});
    expect(await copyText('moor1abc')).toBe(false);
  });
});
