import { readFileSync } from 'node:fs';

import { LEAST_SAVE_WORK } from '@moor/shielded/save-work';
import { expect, it } from 'vitest';

it('asks a device for as much work as the device does', () => {
  const settings = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  expect(/"WORK_BITS": (\d+)/.exec(settings)?.[1]).toBe(String(LEAST_SAVE_WORK));
});
