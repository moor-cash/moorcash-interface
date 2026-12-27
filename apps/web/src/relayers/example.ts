import { getAddress } from 'viem';

import { NETWORKS } from '../lib/onchain';
import type { FeeDoc } from '../lib/registry';
import type { LiveRegistry, RelayerAccount, RelayerRow } from '../lib/relayers';
import type { RelayerActions } from './useRelayers';

/**
 * An illustrative relayer for /relayers/example, so people can see a relayer page and the owner's panel before any
 * real relayer exists. Every value here is made up: nothing is read from a chain, the host uses the reserved
 * `.example` name, and the actions below send nothing. Each screen that shows it carries an "Example" label, and
 * it never enters the real list's counts or summary.
 */

export const EXAMPLE_PATH = '/relayers/example';

export const EXAMPLE_NOTE = 'This is an example, not a real relayer. Nothing here is onchain.';
export const DEMO_SENT_NOTE =
  'In a live registry this would send the transaction. Nothing was sent.';

const UNIT = 10n ** 18n;
const DAY = 86_400;

const ADDRESS = getAddress('0x1111111111111111111111111111111111111111');
const URL = 'https://relayer.example';
const STAKED = 25_000n * UNIT;
const PENDING = 2_000n * UNIT;

export const EXAMPLE_REGISTRY: LiveRegistry = {
  config: {
    chain: 'robinhood',
    address: getAddress('0x2222222222222222222222222222222222222222'),
    multicall: false,
    fromBlock: null,
    pageSize: 1n,
    moorRun: [],
  },
  rules: {
    token: {
      address: getAddress('0x3333333333333333333333333333333333333333'),
      symbol: 'STAKE',
      decimals: 18,
    },
    minStake: 10_000n * UNIT,
    keepStake: 9_000n * UNIT,
    unstakeDelay: 4 * DAY,
    router: null,
    burnBps: null,
  },
  relayers: [],
  total: 1,
  scanned: 1,
  totalActiveStake: 100_000n * UNIT,
  relays: null,
};

/** One of four, had there been any. */
export const EXAMPLE_CHANCE = 0.25;

export type ExampleUnstake = 'waiting' | 'ready';

/** The example as a list row and as its owner's account, with the pending unstake either still waiting or ready. */
export function exampleRelayer(unstake: ExampleUnstake, now: number) {
  const unlockAt = unstake === 'waiting' ? now + 2 * DAY + 5 * 3600 : now - 3600;
  const row: RelayerRow = {
    address: ADDRESS,
    url: URL,
    host: 'relayer.example',
    https: true,
    staked: STAKED,
    pending: PENDING,
    unlockAt,
    index: 0,
    status: 'active',
    bypassing: false,
  };
  const account: RelayerAccount = {
    address: ADDRESS,
    registered: true,
    url: URL,
    active: true,
    staked: STAKED,
    pending: PENDING,
    unlockAt,
    wallet: 5_000n * UNIT,
    allowance: 0n,
  };
  return { row, account };
}

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const token = (chain: keyof typeof NETWORKS, symbol: string) =>
  (NETWORKS[chain].tokens as Record<string, { address: string }>)[symbol]!.address.toLowerCase();

/** A sample fee list in the format relayers publish at /fees. */
export const EXAMPLE_FEES: FeeDoc = {
  [String(NETWORKS.robinhood.chainId)]: {
    [NATIVE]: 300_000_000_000_000n,
    [token('robinhood', 'USDG')]: 1_000_000n,
  },
  [String(NETWORKS.base.chainId)]: {
    [NATIVE]: 200_000_000_000_000n,
    [token('base', 'USDC')]: 750_000n,
  },
};

const DEMO_STEP_MS = 700;

/** Walks the button through its sending step and stops there; no wallet, no request, no transaction. */
const walk = (onStage: (s: 'sending') => void) => {
  onStage('sending');
  return new Promise<void>((resolve) => setTimeout(resolve, DEMO_STEP_MS));
};

export const demoActions: RelayerActions = {
  approve: (_amount, onStage) => walk(onStage),
  register: (_url, _amount, onStage) => walk(onStage),
  stake: (_amount, onStage) => walk(onStage),
  setUrl: (_url, onStage) => walk(onStage),
  requestUnstake: (_amount, onStage) => walk(onStage),
  cancelUnstake: (onStage) => walk(onStage),
  withdraw: (onStage) => walk(onStage),
};

/** The example's fee list as the fee reader would hand it over. */
export const exampleProbe = () => Promise.resolve(EXAMPLE_FEES);
