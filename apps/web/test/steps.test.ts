import { describe, expect, it } from 'vitest';

import { stepsFromNotes } from '../src/components/steps';

describe('progress steps', () => {
  it('turns notes into rows, grouping by prefix and dropping repeats', () => {
    expect(
      stepsFromNotes([
        'Combining notes (1 of 2): Preparing proof',
        'Combining notes (1 of 2): Proving',
        'Combining notes (2 of 2): Proving',
        'Preparing proof…',
        'Proving',
        'Proving',
        'Sending through relayer 0x9965…a4dc',
        'Waiting for the network.',
        'Syncing your balance',
      ]),
    ).toEqual([
      { label: 'Combining notes (1 of 2)', detail: 'Proving' },
      { label: 'Combining notes (2 of 2)', detail: 'Proving' },
      { label: 'Preparing proof', detail: '' },
      { label: 'Proving', detail: '' },
      { label: 'Sending through relayer 0x9965…a4dc', detail: '' },
      { label: 'Waiting for the network', detail: '' },
      { label: 'Syncing your balance', detail: '' },
    ]);
  });
});
