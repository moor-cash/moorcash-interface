import { readFileSync } from 'node:fs';

import { LEAST_SAVE_WORK } from '@moor/shielded/save-work';
import { expect, it } from 'vitest';

import type { Chain } from '../src/platform';
import { MOST_READS } from '../src/server';

const settings = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');

/** The settings without their comments and last commas. */
const { vars } = JSON.parse(
  settings.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'),
) as { vars: { CHAINS: Chain[]; MOST_TRANSACTIONS: number } };

it('keeps the list of every pool the app has, and no two under one name', () => {
  expect(vars.CHAINS.map(({ id }) => id).sort((a, b) => a - b)).toEqual([1, 56, 4_663, 8_453]);
  for (const chain of vars.CHAINS) {
    expect(new URL(chain.node).host).not.toBe(new URL(chain.second).host);
    expect(chain.pool).toMatch(/^0x0{8}[\dA-Fa-f]{32}$/);
    // Else the blocks between the two would be read from a node that no longer has them.
    if (chain.older)
      expect(chain.older.after).toBeGreaterThan(chain.settledAfter + chain.mostBlocks);
  }
});

it('asks other servers less than the fifty times a run may', () => {
  const receipts = vars.CHAINS.map(({ secondTakes = Infinity }) =>
    Math.ceil(vars.MOST_TRANSACTIONS / secondTakes),
  );
  // Each reading: the newest block, three times for logs, the receipts, and the relayer's word.
  expect(MOST_READS * (4 + 1 + 1) + Math.max(...receipts)).toBeLessThan(50);
});

it('asks a device for as much work as the device does', () => {
  expect(/"WORK_BITS": (\d+)/.exec(settings)?.[1]).toBe(String(LEAST_SAVE_WORK));
});

it('lets one device load the whole list of ten million transactions at once', () => {
  const groups = (10_000_000 * 5) / 1_024;
  const files = groups / 64 + groups / 4_096;
  const limit = /"READS".*"limit": (\d+)/.exec(settings)?.[1];
  expect(Number(limit)).toBeGreaterThan(1.5 * files);
});
