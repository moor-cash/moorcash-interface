import { base58 } from '@scure/base';
import { describe, expect, it } from 'vitest';

import { fromLongBase58 } from '../src/solana/base58';

const bytes = (length: number, seed: number) =>
  Uint8Array.from({ length }, (_, i) => (i * 167 + seed * 59 + ((i * i) >> 3)) & 255);

describe('base58 of long texts', () => {
  it('reads what the usual way writes, at every length and with zeros in front', () => {
    for (let length = 0; length < 140; length++) {
      for (const zeros of [0, 1, 5]) {
        const data = bytes(length, zeros);
        data.fill(0, 0, zeros);
        expect(fromLongBase58(base58.encode(data))).toEqual(data);
      }
    }
    for (const fill of [1, 255]) {
      const data = new Uint8Array(2_640).fill(fill);
      expect(fromLongBase58(base58.encode(data))).toEqual(data);
    }
  });

  it('refuses a letter that is none', () => {
    for (const text of ['0', 'abcO', 'l111', 'a b', 'ł'])
      expect(() => fromLongBase58(text)).toThrow(TypeError);
  });

  it('is done with the longest call there can be before anybody notices', () => {
    const text = base58.encode(new Uint8Array(10_240).fill(255));
    const started = performance.now();
    fromLongBase58(text);
    expect(performance.now() - started).toBeLessThan(150);
  });
});
