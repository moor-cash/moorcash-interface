import { RelayError } from '@moor/shielded';
import { describe, expect, it } from 'vitest';

import { relayMessage } from '../src/private/localPool';

describe('what the user reads when no relayer sent it', () => {
  it('says what to do about a refused trial run, and not what the relayer calls it', () => {
    const text = relayMessage(new RelayError('simulation_failed', 'Multicall3: call failed'));
    expect(text).toBe(
      'A trial run failed, so nothing was sent. The price may have moved. Try again.',
    );
  });
});
