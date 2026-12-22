import { describe, expect, it } from 'vitest';

import { pageSteps } from '../src/lib/pages';

describe('pager', () => {
  it('shows the ends and the pages beside the current one', () => {
    expect(pageSteps(1, 2)).toEqual([1, 2]);
    expect(pageSteps(1, 9)).toEqual([1, 2, null, 9]);
    expect(pageSteps(5, 9)).toEqual([1, null, 4, 5, 6, null, 9]);
    expect(pageSteps(9, 9)).toEqual([1, null, 8, 9]);
  });

  it('shows a page rather than a gap one page wide', () => {
    expect(pageSteps(4, 9)).toEqual([1, 2, 3, 4, 5, null, 9]);
    expect(pageSteps(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });
});
