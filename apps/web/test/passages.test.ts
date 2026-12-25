import { describe, expect, it } from 'vitest';

import { passagesFor } from '../src/content/pages';

const sources = import.meta.glob<string>('../src/content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('passages about usernames', () => {
  it('keeps the side that is true of the build', () => {
    const text =
      'a\n\n<!-- with usernames -->\n\non\n\n<!-- without usernames -->\n\noff\n\n<!-- end -->\n\nb\n\n<!-- with usernames -->\n\nmore\n\n<!-- end -->\n';
    expect(passagesFor(text, true).match(/\w+/g)).toEqual(['a', 'on', 'b', 'more']);
    expect(passagesFor(text, false).match(/\w+/g)).toEqual(['a', 'off', 'b']);
  });

  it.each(Object.entries(sources))('%s mentions them only where they are on', (_, source) => {
    expect(passagesFor(source, false)).not.toMatch(/username|<!--/i);
    expect(passagesFor(source, true)).not.toContain('<!--');
  });
});
