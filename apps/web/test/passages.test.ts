import { describe, expect, it } from 'vitest';

import { passagesFor } from '../src/content/pages';

const sources = import.meta.glob<string>('../src/content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const NOTHING = { usernames: false, 'swaps to solana': false };
const EVERYTHING = { usernames: true, 'swaps to solana': true };

describe('passages that depend on the build', () => {
  const text =
    'a\n\n<!-- with usernames -->\n\non\n\n<!-- without usernames -->\n\noff\n\n<!-- end -->\n\nb\n\n<!-- with swaps to solana -->\n\nmore\n\n<!-- end -->\n';

  it.each([
    [NOTHING, ['a', 'off', 'b']],
    [EVERYTHING, ['a', 'on', 'b', 'more']],
    [{ ...NOTHING, usernames: true }, ['a', 'on', 'b']],
    [{ ...NOTHING, 'swaps to solana': true }, ['a', 'off', 'b', 'more']],
  ])('keep the side that is true with %o', (has, words) => {
    expect(passagesFor(text, has).match(/\w+/g)).toEqual(words);
  });

  it.each(Object.entries(sources))('%s says only what the build has', (_, source) => {
    expect(passagesFor(source, NOTHING)).not.toMatch(/username|debridge|<!--/i);
    expect(passagesFor(source, EVERYTHING)).not.toContain('<!--');
  });

  it.each(Object.entries(sources))('%s leaves no chain out of where Moor is live', (_, source) => {
    for (const [sentence] of source.matchAll(/\b(?:live|runs) on [^.]*Robinhood Chain,[^.]*\./g))
      for (const chain of ['Base', 'Ethereum', 'BNB Chain', 'Solana'])
        expect(sentence).toContain(chain);
  });

  it('say who carries a swap to Solana wherever that matters', () => {
    const naming = Object.keys(sources).filter((path) =>
      passagesFor(sources[path]!, EVERYTHING).includes('deBridge'),
    );
    for (const page of ['how-to-use-moor', 'fees', 'security', 'privacy-policy', 'terms-of-use'])
      expect(naming.join()).toContain(page);
  });
});
