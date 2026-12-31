import { readFileSync } from 'node:fs';

import { LEAST_SAVE_WORK } from '@moor/shielded/save-work';
import { expect, it } from 'vitest';

import type { Chain } from '../src/platform';
import { mostAsked } from '../src/list';
import { MOST_READS, MOST_REQUESTS } from '../src/server';

const settings = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');

/** The settings without their comments and last commas. */
const { vars } = JSON.parse(
  settings.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'),
) as { vars: { CHAINS: Chain[]; MOST_TRANSACTIONS: number } };

it('keeps the list of every pool the app has, and no two under one name', () => {
  expect(vars.CHAINS.map(({ id }) => id).sort((a, b) => a - b)).toEqual([1, 56, 4_663, 8_453]);
  for (const chain of vars.CHAINS) expect(chain.pool).toMatch(/^0x0{8}[\dA-Fa-f]{32}$/);
});

/** Whose node it is: the last two parts of its name. */
const operator = ({ url }: { url: string }) => new URL(url).host.split('.').slice(-2).join('.');

it('has a stand-in for every node, and for each that is read another operator’s to confirm it', () => {
  for (const { readers, checkers, settledAfter } of vars.CHAINS) {
    expect(new Set(readers.map(operator)).size).toBeGreaterThan(1);
    expect(new Set(checkers.map(operator)).size).toBeGreaterThan(1);
    for (const reader of readers) {
      // The one that confirms is told from the one that was read by its address.
      const others = checkers.filter(({ url }) => url !== reader.url);
      expect(others.map(operator)).not.toContain(operator(reader));
      expect(others.length).toBeGreaterThan(0);
      // Else it would never be asked for the newest settled blocks.
      if (reader.reach) expect(reader.reach).toBeGreaterThan(settledAfter + reader.mostBlocks);
    }
    // One that searches old logs as well, or a list that fell behind would stay behind.
    expect(readers.filter(({ reach }) => reach === undefined).length).toBeGreaterThan(1);
  }
});

it('goes on with two operators whichever one fails', () => {
  for (const { readers, checkers } of vars.CHAINS)
    for (const failed of new Set([...readers, ...checkers].map(operator))) {
      const left = (nodes: readonly { url: string }[]) =>
        nodes.map(operator).filter((o) => o !== failed);
      const pairs = left(readers).flatMap((r) => left(checkers).filter((c) => c !== r));
      expect(pairs.length, failed).toBeGreaterThan(0);
    }
});

it('asks other servers less than the fifty times a run may', () => {
  const receipts = vars.CHAINS.map(({ checkers: [{ takes = Infinity } = {}] }) =>
    Math.ceil(vars.MOST_TRANSACTIONS / takes),
  );
  // Each reading: the newest block, three times for logs, the receipts, and the relayer's word.
  expect(MOST_READS * (4 + 1 + 1) + Math.max(...receipts)).toBeLessThan(MOST_REQUESTS);
  // With every node failing the pools take turns, and even then one of them fits.
  const worst = vars.CHAINS.map((chain) => mostAsked(chain, vars.MOST_TRANSACTIONS));
  expect(Math.max(...worst)).toBeLessThanOrEqual(MOST_REQUESTS);
  expect(MOST_REQUESTS).toBeLessThanOrEqual(50);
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
