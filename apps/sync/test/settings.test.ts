import { readFileSync } from 'node:fs';

import { LEAST_SAVE_WORK } from '@moor/shielded/save-work';
import { expect, it } from 'vitest';

const settings = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');

it('asks a device for as much work as the device does', () => {
  expect(/"WORK_BITS": (\d+)/.exec(settings)?.[1]).toBe(String(LEAST_SAVE_WORK));
});

it('lets one device load the whole list of ten million transactions at once', () => {
  const groups = (10_000_000 * 5) / 1_024;
  const files = groups / 64 + groups / 4_096;
  const limit = /"READS".*"limit": (\d+)/.exec(settings)?.[1];
  expect(Number(limit)).toBeGreaterThan(1.5 * files);
});
