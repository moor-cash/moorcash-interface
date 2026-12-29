import { describe, expect, it } from 'vitest';

import { avatarStyle } from '../src/lib/avatar';

const hues = (address: string) =>
  [...avatarStyle(address).background.matchAll(/oklch\([\d.]+ [\d.]+ (\d+)\)/g)].map((m) => m[1]);

describe('the mark of a wallet', () => {
  it('stays what it was for an EVM address', () => {
    expect(avatarStyle('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266').background).toBe(
      'linear-gradient(229deg, oklch(0.82 0.11 87), oklch(0.62 0.14 241))',
    );
  });

  it('differs between Solana addresses, which are no hex', () => {
    const addresses = [
      'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR',
      'ChGy6uQFYxvtAunK5SPkpivUn4BR4nkj7th3fwukGET3',
      'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs',
      'HfNzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs',
      'zzzzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs',
    ];
    expect(new Set(addresses.map((a) => hues(a).join())).size).toBe(addresses.length);
  });
});
