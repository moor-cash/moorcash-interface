import * as contracts from '@moor/contracts';
import { erc20Abi, multicall3Abi, type Abi } from 'viem';
import { describe, expect, it } from 'vitest';

import { governedAbi } from '../src/lib/governance';

// The contract ABIs are copied from moorcash/moor-core (packages/contracts/src/index.ts). When a copy drops or renames
// something the app still calls, this fails before a user hits a revert or an empty read.

const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const names = (abi: Abi, type: 'function' | 'event') =>
  abi.filter((e) => e.type === type).map((e) => ('name' in e ? e.name : ''));

const copied = Object.values(contracts) as Abi[];

/** Function and event names in ABIs the app writes inline, such as the Uniswap quoter's. */
const inline = Object.values(sources).flatMap((code) =>
  [
    ...code.matchAll(/type: '(?:function|event)',\s*name: '(\w+)'/g),
    // The text form parseAbi reads: 'function curve() view returns (address)'.
    ...code.matchAll(/'(?:function|event) (\w+)\(/g),
  ].map((m) => m[1]!),
);

const known = new Set([
  ...copied.flatMap((abi) => [...names(abi, 'function'), ...names(abi, 'event')]),
  ...names(erc20Abi, 'function'),
  ...names(erc20Abi, 'event'),
  ...names(multicall3Abi, 'function'),
  ...names(governedAbi, 'function'),
  ...inline,
]);

const used = (key: 'functionName' | 'eventName') =>
  Object.entries(sources).flatMap(([file, code]) =>
    [...code.matchAll(new RegExp(`${key}: '(\\w+)'`, 'g'))].map((m) => ({ file, name: m[1]! })),
  );

describe('every contract call in the app is in an ABI it ships', () => {
  it('finds the calls it checks', () => {
    expect(copied.length).toBeGreaterThan(0);
    expect(used('functionName').length).toBeGreaterThan(20);
  });

  it('calls only functions an ABI declares', () => {
    for (const { file, name } of used('functionName'))
      expect(known, `${name} in ${file}`).toContain(name);
  });

  it('reads only events an ABI declares', () => {
    for (const { file, name } of used('eventName'))
      expect(known, `${name} in ${file}`).toContain(name);
  });

  it('finds the events it reads by name in the copied ABIs', () => {
    const events = new Set(copied.flatMap((abi) => names(abi, 'event')));
    for (const name of ['ProposalCreated', 'VoteCast', 'TokenSet', 'Relayed'])
      expect(events, name).toContain(name);
  });
});
