import { expect, it } from 'vitest';

import * as entry from '../src/worker';

it('exports only the server: Cloudflare refuses to start with anything else', () => {
  expect(Object.keys(entry)).toEqual(['default']);
});
