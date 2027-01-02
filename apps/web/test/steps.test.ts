import { describe, expect, it } from 'vitest';

import { stepsFromNotes } from '../src/components/steps';
import { silentLine } from '../src/lib/keepAsking';

describe('progress steps', () => {
  it('turns notes into rows, grouping by prefix and dropping repeats', () => {
    expect(
      stepsFromNotes([
        'Combining your balance (1 of 2): Preparing proof',
        'Combining your balance (1 of 2): Proving',
        'Combining your balance (2 of 2): Proving',
        'Preparing proof…',
        'Proving',
        'Proving',
        'Sending through relayer 0x9965…a4dc',
        'Waiting for the network.',
        'Syncing your balance',
      ]),
    ).toEqual([
      { label: 'Combining your balance', detail: 'Proving', count: { at: 2, of: 2 } },
      { label: 'Preparing proof', detail: '' },
      { label: 'Proving', detail: '' },
      { label: 'Sending through relayer 0x9965…a4dc', detail: '' },
      { label: 'Waiting for the network', detail: '' },
      { label: 'Syncing your balance', detail: '' },
    ]);
  });

  it('shows no count for a single item', () => {
    expect(stepsFromNotes(['Combining your balance (1 of 1): About 60 seconds left'])).toEqual([
      { label: 'Combining your balance', detail: 'About 60 seconds left' },
    ]);
  });
});

describe('a network that was out of reach for a while', () => {
  const labels = (...notes: string[]) => stepsFromNotes(notes).map(({ label }) => label);
  const gone = silentLine('Base');

  it('is shown while it lasts, and is no step that was done', () => {
    expect(labels('Proving', gone, gone)).toEqual([
      'Proving',
      'Can’t reach Base right now. Moor keeps trying',
    ]);
    expect(labels(gone, 'Sending')).toEqual(['Sending']);
    expect(labels('Proving', gone, 'Proving', 'Done')).toEqual(['Proving', 'Done']);
  });
});
