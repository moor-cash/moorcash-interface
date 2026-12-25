import { describe, expect, it } from 'vitest';

import {
  fallbackNote,
  missingFeeNote,
  feeNote,
  relayerPart,
  walletChoice,
  withdrawFeeNote,
  type Relay,
} from '../src/swap/privacy';

const base: Relay = {
  chain: 'local',
  native: 'ETH',
  relay: 'network',
  relayerId: '0xaaa',
  fee: 0.003,
  transactions: 1,
  auto: false,
  feeFrom: 0.003,
  order: null,
  fallback: null,
};

describe('fee lines', () => {
  it('names the Moor fee and the relayer fee separately', () => {
    expect(feeNote(base, { moorRate: 0.001 })).toBe(
      'Includes a 0.10% Moor fee. Relayer fee: 0.003 ETH.',
    );
  });

  it('shows the band range before an automatic pick is drawn', () => {
    const auto = { ...base, auto: true, feeFrom: 0.003, fee: 0.0035 };
    expect(feeNote(auto)).toBe('Relayer fee: 0.003–0.0035 ETH. The exact fee is in the review.');
  });

  it('has no relayer fee when the wallet sends', () => {
    expect(feeNote({ ...base, relay: 'self', fee: 0 })).toBe('No fees.');
    expect(feeNote({ ...base, relay: 'self', fee: 0 }, { moorRate: 0.002, pool: true })).toBe(
      'Includes a 0.20% Moor fee and the pool fee.',
    );
  });

  it('says why no relayer can send it, and where the wallet option is', () => {
    expect(fallbackNote({ ...base, relay: 'self', fee: 0, fallback: 'no-relayer' })).toBe(
      'No relayer is available right now. You can still send it from your wallet in the review.',
    );
    expect(fallbackNote({ ...base, relay: 'self', fee: 0, fallback: 'no-native' })).toBe(
      'No ETH in your private balance for the relayer fee. Add some, or choose to send it from your wallet in the review.',
    );
    expect(fallbackNote(base)).toBeNull();
  });

  it('puts the Moor fee of a withdrawal on the amount entered', () => {
    expect(withdrawFeeNote(base, 0.001)).toBe(
      'Moor fee: 0.10% of the amount entered. Relayer fee: 0.003 ETH.',
    );
    expect(withdrawFeeNote({ ...base, relay: 'self', fee: 0 }, 0.001)).toBe(
      'Moor fee: 0.10% of the amount entered.',
    );
  });
});

describe('what the relayers of an action take', () => {
  it('is the native coin, once per transaction, when a private note or the route pays', () => {
    const { amount, token } = relayerPart(base, 3);
    expect(amount).toBeCloseTo(0.009, 12);
    expect(token).toBe('ETH');
  });

  it('is the token that moves when the plan takes it from there', () => {
    const fee = { fromPaid: 6, onTop: 3 };
    expect(relayerPart(base, 2, { fee, token: 'USDC', plannedFee: 0.003 })).toEqual({
      amount: 9,
      token: 'USDC',
    });
  });

  it('follows the relayer drawn since the plan, and shows the band before', () => {
    const fee = { fromPaid: 7, onTop: 0 };
    const own = { fee, token: 'USDC', plannedFee: 0.0035 };
    const auto = { ...base, auto: true, feeFrom: 0.003, fee: 0.0035 };
    const undrawn = relayerPart(auto, 1, own);
    expect(undrawn.amount).toBeCloseTo(7, 9);
    expect(undrawn.from).toBeCloseTo(6, 9);
    const drawn = relayerPart({ ...auto, fee: 0.003, order: [] }, 1, own);
    expect(drawn.amount).toBeCloseTo(6, 9);
    expect(drawn.from).toBeUndefined();
  });

  it('is nothing when the wallet sends', () => {
    expect(relayerPart({ ...base, relay: 'self', fee: 0 }, 2).amount).toBe(0);
  });
});

describe('sending from the wallet', () => {
  const self = { ...base, relay: 'self' as const, fee: 0 };

  it('is never offered when a relayer sends it or self-relay was chosen in Settings', () => {
    expect(walletChoice(base, '0x1234…abcd')).toBeUndefined();
    expect(walletChoice(self, '0x1234…abcd')).toBeUndefined();
  });

  it('leaves the form alone when there is no relayer, and says when the fee cannot be paid', () => {
    expect(missingFeeNote(base, '0x1234…abcd')).toBeUndefined();
    expect(missingFeeNote({ ...self, fallback: 'no-relayer' }, '0x1234…abcd')).toBeUndefined();
    expect(missingFeeNote({ ...self, fallback: 'no-native' }, '0x1234…abcd')).toMatch(
      /^No ETH in your private balance for the relayer fee\. .*0x1234…abcd/,
    );
  });

  it('blocks with the reason and warns that the wallet gets linked', () => {
    expect(walletChoice({ ...self, fallback: 'no-relayer' }, '0x1234…abcd')).toEqual({
      reason: 'No relayer available',
      warning: 'No relayer: anyone can see 0x1234…abcd sent it.',
    });
    expect(walletChoice({ ...self, fallback: 'no-native' }, '0x1234…abcd')?.reason).toBe(
      'No private ETH for the relayer fee',
    );
  });
});
