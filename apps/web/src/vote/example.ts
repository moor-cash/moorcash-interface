/**
 * The example proposal at /vote/example. Everything in this file is illustrative and made up: no proposal, account,
 * contract or vote here exists onchain. It lets people walk through a whole vote before voting opens, and every
 * screen that shows it labels it as an example. Never add it to the real proposal list or its counts.
 */
import type { Address, Hex } from 'viem';

import {
  encodeUpgrade,
  STARTING_EXECUTION_WINDOW,
  STARTING_MAX_ACTIONS,
  STARTING_PARAMETERS,
  type AccountGov,
  type LiveGov,
  type ProposalData,
  type VoteComment,
} from '../lib/governance';
import type { GovActions, OnStage } from './useGovernance';

export const EXAMPLE_TITLE = 'Upgrade the Pool to a new version';

const DAY = 86_400;
const HOUR = 3_600;
const UNIT = 10n ** 18n;

/** Placeholder keys only: every one of them is shown through its name below, never as an address. */
const fake = (n: number): Address => `0x${n.toString(16).padStart(40, '0')}`;

const GOVERNANCE = fake(0xe0);
const POOL = fake(0xe1);
const POOL_V1 = fake(0xe2);
const POOL_V2 = fake(0xe3);
const PROPOSER = fake(0xe4);
const YOU = fake(0xe5);

const VOTERS = [
  { name: 'ana.example', support: true, votes: 30_000n },
  { name: 'ben.example', support: true, votes: 22_000n },
  { name: 'chloe.example', support: true, votes: 12_000n },
  { name: 'dev.example', support: true, votes: 8_000n },
  { name: 'eli.example', support: false, votes: 11_000n },
  { name: 'fay.example', support: false, votes: 7_000n },
].map((v, i) => ({ ...v, voter: fake(0xf0 + i) }));

/** How every placeholder above reads on screen. */
export const EXAMPLE_NAMES: ReadonlyMap<string, string> = new Map([
  [GOVERNANCE, 'Governance (example)'],
  [POOL, 'Pool (example)'],
  [POOL_V1, 'pool-v1.example'],
  [POOL_V2, 'pool-v2.example'],
  [PROPOSER, 'proposer.example'],
  [YOU, 'you.example'],
  ...VOTERS.map((v) => [v.voter, v.name] as const),
]);

const BODY = `The new Pool version rounds fees on very small withdrawals in the depositor’s favor and emits one more event, so relayers can confirm a withdrawal without re-reading the whole block.

Nothing about deposits changes. The storage layout is the same, so every balance carries over as it is.

# How to check it

- Compare the new code with the current code on the explorer.
- Read the security review of the change.
- A real proposal links both here. This example has nothing to link to.`;

/** Example comments, written for this page only. ana.example changed their mind once, so one comment is older. */
function exampleComments(createdAt: number): VoteComment[] {
  const by = (name: string) => VOTERS.find((v) => v.name === name)!.voter;
  return [
    {
      voter: by('ana.example'),
      text: 'Waiting for the security review before I decide.',
      support: false,
      blockNumber: 1n,
      logIndex: 0,
      at: createdAt + 5 * HOUR,
    },
    {
      voter: by('ana.example'),
      text: 'Read the security review and the diff. The storage layout matches, so switching to For.',
      support: true,
      blockNumber: 2n,
      logIndex: 0,
      at: createdAt + 2 * DAY,
    },
    {
      voter: by('eli.example'),
      text: 'The fee change is fine, but I would rather ship it with the next relayer update.',
      support: false,
      blockNumber: 3n,
      logIndex: 0,
      at: createdAt + 2 * DAY + 6 * HOUR,
    },
  ];
}

/** The example at a mid-vote point: three days in, four to go, quorum not reached yet. Built from `now`. */
export function exampleGov(now: number): {
  live: LiveGov;
  proposal: ProposalData;
  account: AccountGov;
} {
  const createdAt = now - 3 * DAY - 2 * HOUR;
  const voteEnd = createdAt + STARTING_PARAMETERS.votingPeriod;
  const target = {
    kind: 'pool' as const,
    address: POOL,
    label: 'Pool',
    beacon: false,
    implementation: POOL_V1,
  };
  const voters = VOTERS.map((v) => ({ voter: v.voter, support: v.support, votes: v.votes * UNIT }));
  const sum = (support: boolean) =>
    voters.filter((v) => v.support === support).reduce((a, v) => a + v.votes, 0n);
  const proposal: ProposalData = {
    id: 0n,
    proposer: PROPOSER,
    token: GOVERNANCE,
    voteEnd,
    executableAt: voteEnd + STARTING_PARAMETERS.timelockDelay,
    executed: false,
    quorum: 100_000n * UNIT,
    forVotes: sum(true),
    againstVotes: sum(false),
    chainState: 'active',
    title: EXAMPLE_TITLE,
    body: BODY,
    targets: [POOL],
    calldatas: [encodeUpgrade(target, POOL_V2, null)] as Hex[],
    textOnly: false,
    createdAt,
    executedTx: null,
    voters,
    comments: exampleComments(createdAt),
  };
  const live: LiveGov = {
    config: {
      chain: 'robinhood',
      address: GOVERNANCE,
      fromBlock: 0n,
      pageSize: 1n,
      multicall: true,
    },
    parameters: STARTING_PARAMETERS,
    executionWindow: STARTING_EXECUTION_WINDOW,
    maxActions: STARTING_MAX_ACTIONS,
    // "votes" rather than a token symbol: the example says nothing about the real token.
    token: { address: GOVERNANCE, symbol: 'votes', decimals: 18, totalSupply: 0n },
    proposals: [],
    targets: [target],
    earlierTokens: [],
  };
  const account: AccountGov = {
    address: YOU,
    locked: 5_000n * UNIT,
    wallet: 0n,
    allowance: 0n,
    unlockAt: 0,
    receipts: new Map(),
    earlier: [],
  };
  return { live, proposal, account };
}

/** How long each step of the demo holds, so it reads like the real flow without a wallet. */
export const DEMO_STEP_MS = 900;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function walkThrough(onStage: OnStage) {
  await wait(DEMO_STEP_MS);
  onStage('sending');
  await wait(DEMO_STEP_MS);
}

/** Steps through each stage on a timer. No wallet, no network: nothing is signed or sent. */
export const DEMO_ACTIONS: GovActions = {
  approve: (_amount, onStage) => walkThrough(onStage),
  lock: (_amount, onStage) => walkThrough(onStage),
  unlock: (_token, _amount, onStage) => walkThrough(onStage),
  vote: (_id, _support, _comment, onStage) => walkThrough(onStage),
  execute: (_p, onStage) => walkThrough(onStage),
  propose: (_targets, _calldatas, _description, onStage) => walkThrough(onStage).then(() => 0n),
};
