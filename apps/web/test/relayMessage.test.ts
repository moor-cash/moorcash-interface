import { RelayError, type RelayerListing } from '@moor/shielded';
import { describe, expect, it } from 'vitest';

import { failoverStep, relayMessage } from '../src/private/localPool';

describe('what the user reads when no relayer sent it', () => {
  it('says what to do about a refused trial run, and not what the relayer calls it', () => {
    const text = relayMessage(new RelayError('simulation_failed', 'Multicall3: call failed'));
    expect(text).toBe(
      'A trial run failed, so nothing was sent. The price may have moved. Try again.',
    );
  });
});

describe('the step shown when the next relayer is asked', () => {
  const relayer: RelayerListing = {
    ...{ address: '0x649b000000000000000000000000000000000113', url: '', feeByChain: {} },
  };
  const step = (code: 'conflict' | 'paused') =>
    failoverStep({ type: 'failover', relayer, error: new RelayError(code, '') });

  it('says that a relayer did not send it', () => {
    expect(step('paused')).toBe('Relayer 0x649b…0113 did not send it');
  });
  it('does not say so of one that is at it, as with the last step of a swap it was left with', () => {
    expect(step('conflict')).toBe('Relayer 0x649b…0113 is sending it already');
  });
});
