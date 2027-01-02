import { describe, expect, it } from 'vitest';
import { encodeFunctionData, getAddress, type Address } from 'viem';

import { resolveRoute } from '../src/content/pages';
import {
  amountText,
  bpsText,
  commentBytes,
  commentsByVoter,
  decodeCall,
  durationText,
  encodeRules,
  encodeUpgrade,
  moorGovernanceAbi,
  governedAbi,
  joinDescription,
  latestVotes,
  MAX_COMMENT_BYTES,
  parseRule,
  passed,
  pctText,
  sameRules,
  share,
  splitDescription,
  stateAt,
  forVotesOpen,
  LAST_WORD,
  supersededBy,
  timeLeft,
  type KnownTarget,
  type Tally,
  type VoteComment,
} from '../src/lib/governance';
import { amountShort } from '../src/lib/format';
import { revertText } from '../src/lib/governanceTx';

// Fixture addresses and numbers are made up for these tests; none of them exist onchain.
const GOV = getAddress('0x1000000000000000000000000000000000000001');
const POOL = getAddress('0x2000000000000000000000000000000000000002');
const BEACON = getAddress('0x3000000000000000000000000000000000000003');
const IMPL = getAddress('0x4000000000000000000000000000000000000004');
const STRANGER = getAddress('0x5000000000000000000000000000000000000005');
const KNOWN: KnownTarget[] = [
  { kind: 'pool', address: POOL, label: 'Pool', beacon: false },
  { kind: 'reserves', address: BEACON, label: 'Reserves (all of them)', beacon: true },
];
const DAY = 86_400;
const WINDOW = 14 * DAY;

const tally = (over: Partial<Tally> = {}): Tally => ({
  voteEnd: 1_000,
  executableAt: 1_000 + 14 * DAY,
  executed: false,
  quorum: 100n,
  forVotes: 0n,
  againstVotes: 0n,
  ...over,
});

// Governance.sol lives in moorcash/moor-core. abi.test.ts checks every call the vote pages make against the copied
// ABI. The ABI has no names for enum values, so STATES follows the ProposalState enum there by hand.
describe('the copied Governance ABI', () => {
  it('has the state() view the stage timeline reads, returning the ProposalState enum', () => {
    const state = moorGovernanceAbi.find((e) => e.type === 'function' && e.name === 'state');
    expect(state && 'outputs' in state ? state.outputs.map((o) => o.type) : []).toEqual(['uint8']);
  });
});

describe('thresholds round up from the supply, like _share', () => {
  it('rounds any remainder up', () => {
    expect(share(1_000_000n, 100)).toBe(10_000n);
    expect(share(1_000_001n, 100)).toBe(10_001n);
    expect(share(1n, 1_000)).toBe(1n);
    expect(share(0n, 1_000)).toBe(0n);
    expect(share(99_999n, 1)).toBe(10n);
  });
});

describe('proposal state', () => {
  it('is active through the last second of the vote', () => {
    expect(stateAt(tally(), 1_000, WINDOW)).toBe('active');
    expect(stateAt(tally(), 999, WINDOW)).toBe('active');
  });

  it('is defeated without quorum, or without more for than against', () => {
    expect(stateAt(tally({ forVotes: 99n, againstVotes: 50n }), 1_001, WINDOW)).toBe('defeated');
    expect(stateAt(tally({ forVotes: 60n, againstVotes: 60n }), 1_001, WINDOW)).toBe('defeated');
    expect(passed(tally({ forVotes: 100n, againstVotes: 99n }))).toBe(true);
    // Only votes for count toward the quorum of 100.
    expect(passed(tally({ forVotes: 99n, againstVotes: 30n }))).toBe(false);
  });

  it('takes votes for until 12 hours before the end', () => {
    const t = tally({ voteEnd: 5 * DAY });
    expect(forVotesOpen(t, 5 * DAY - LAST_WORD)).toBe(true);
    expect(forVotesOpen(t, 5 * DAY - LAST_WORD + 1)).toBe(false);
    const getter = moorGovernanceAbi.find((e) => e.type === 'function' && e.name === 'LAST_WORD');
    expect(getter).toBeDefined();
  });

  it('is replaced for good once a newer proposal has called one of its contracts', () => {
    const at = (id: bigint, executed: boolean, ...targets: Address[]) => ({
      id,
      executed,
      targets,
    });
    const older = at(3n, false, POOL, BEACON);
    expect(supersededBy(older, [older, at(4n, true, STRANGER)])).toBeNull();
    expect(supersededBy(older, [older, at(4n, false, POOL)])).toBeNull();
    expect(supersededBy(older, [at(2n, true, POOL), older])).toBeNull();
    const lower = BEACON.toLowerCase() as Address;
    expect(supersededBy(older, [at(5n, true, lower), at(4n, true, POOL), older])).toBe(5n);
    expect(supersededBy(at(3n, true, POOL), [at(4n, true, POOL)])).toBeNull();
  });

  it('waits out the timelock, opens the execute window, then expires', () => {
    const t = tally({ forVotes: 100n });
    expect(stateAt(t, 1_001, WINDOW)).toBe('timelocked');
    expect(stateAt(t, t.executableAt - 1, WINDOW)).toBe('timelocked');
    expect(stateAt(t, t.executableAt, WINDOW)).toBe('executable');
    expect(stateAt(t, t.executableAt + WINDOW - 1, WINDOW)).toBe('executable');
    expect(stateAt(t, t.executableAt + WINDOW, WINDOW)).toBe('expired');
  });

  it('stays executed once run, and none for an unknown id', () => {
    expect(stateAt(tally({ executed: true }), 10 ** 9, WINDOW)).toBe('executed');
    expect(stateAt(tally({ voteEnd: 0 }), 0, WINDOW)).toBe('none');
  });
});

describe('a later vote replaces the earlier one', () => {
  const A = getAddress('0xa000000000000000000000000000000000000001');
  const B = getAddress('0xb000000000000000000000000000000000000002');

  it("keeps each voter's last VoteCast by block, then log index", () => {
    const voters = latestVotes([
      { voter: A, support: true, votes: 10n, blockNumber: 5n, logIndex: 0 },
      { voter: B, support: false, votes: 30n, blockNumber: 6n, logIndex: 1 },
      { voter: A, support: false, votes: 25n, blockNumber: 7n, logIndex: 0 },
      { voter: B, support: true, votes: 40n, blockNumber: 6n, logIndex: 2 },
    ]);
    expect(voters).toEqual([
      { voter: B, support: true, votes: 40n },
      { voter: A, support: false, votes: 25n },
    ]);
  });

  it('treats the same address in any case as one voter', () => {
    const voters = latestVotes([
      { voter: A, support: true, votes: 1n, blockNumber: 1n, logIndex: 0 },
      {
        voter: A.toLowerCase() as Address,
        support: false,
        votes: 2n,
        blockNumber: 2n,
        logIndex: 0,
      },
    ]);
    expect(voters).toHaveLength(1);
    expect(voters[0]?.support).toBe(false);
  });
});

describe('vote comments', () => {
  // The ABI carries the MAX_COMMENT_LENGTH getter but not its value: Governance.sol in moor-core sets it to 1,000.
  it('matches the contract limit the ABI exposes', () => {
    const getter = moorGovernanceAbi.find(
      (e) => e.type === 'function' && e.name === 'MAX_COMMENT_LENGTH',
    );
    expect(getter && 'outputs' in getter ? getter.outputs.map((o) => o.type) : []).toEqual([
      'uint256',
    ]);
    const tooLong = moorGovernanceAbi.find(
      (e) => e.type === 'error' && e.name === 'CommentTooLong',
    );
    expect(tooLong && 'inputs' in tooLong ? tooLong.inputs.map((i) => i.type) : []).toEqual([
      'uint256',
    ]);
    expect(MAX_COMMENT_BYTES).toBe(1_000);
  });

  it('counts UTF-8 bytes, the way the contract measures a comment', () => {
    expect(commentBytes('')).toBe(0);
    expect(commentBytes('Yes')).toBe(3);
    // A Vietnamese letter with two marks (ồ) takes three bytes; one mark (ý) or "Đ" takes two.
    expect(commentBytes('Đồng ý')).toBe(10);
    expect(commentBytes('ồ'.repeat(333))).toBe(999);
    expect(commentBytes('ồ'.repeat(334))).toBeGreaterThan(MAX_COMMENT_BYTES);
  });

  it('keeps every comment, grouped by voter in any case, newest first', () => {
    const c = (voter: string, blockNumber: bigint, logIndex: number): VoteComment => ({
      voter: getAddress(voter),
      text: `${blockNumber}:${logIndex}`,
      support: true,
      blockNumber,
      logIndex,
      at: null,
    });
    const a = '0xa000000000000000000000000000000000000001';
    const grouped = commentsByVoter([c(a, 1n, 0), c(a, 3n, 0), c(a, 3n, 4), c(STRANGER, 2n, 0)]);
    expect(grouped.get(a)?.map((x) => x.text)).toEqual(['3:4', '3:0', '1:0']);
    expect(grouped.get(STRANGER.toLowerCase())).toHaveLength(1);
  });
});

describe('time left', () => {
  it('reads days and hours, then minutes, then seconds in the last hour', () => {
    expect(timeLeft(3 * DAY + 4 * 3600 + 59)).toBe('3 days 4 hours');
    expect(timeLeft(DAY)).toBe('1 day');
    expect(timeLeft(2 * 3600 + 60)).toBe('2 hours 1 minute');
    expect(timeLeft(12 * 60 + 5)).toBe('12 minutes 5 seconds');
    expect(timeLeft(1)).toBe('1 second');
    expect(timeLeft(-30)).toBe('0 seconds');
  });

  it('has a short form for list rows', () => {
    expect(timeLeft(3 * DAY + 4 * 3600, 'short')).toBe('3d 4h');
    expect(timeLeft(5 * 3600, 'short')).toBe('5h');
    expect(timeLeft(90, 'short')).toBe('1m');
    expect(timeLeft(0, 'short')).toBe('0s');
  });

  it('names whole-day durations in days', () => {
    expect(durationText(7 * DAY)).toBe('7 days');
    expect(durationText(DAY)).toBe('1 day');
    expect(durationText(36 * 3600)).toBe('36 hours');
  });
});

describe('numbers', () => {
  it('shows basis points and shares without trailing zeros', () => {
    expect(bpsText(100)).toBe('1');
    expect(bpsText(1_000)).toBe('10');
    expect(bpsText(1_050)).toBe('10.5');
    expect(bpsText(1)).toBe('0.01');
    expect(pctText(1n, 3n)).toBe('33.33');
    expect(pctText(5n, 0n)).toBe('0');
  });

  it('groups token amounts without going through floats', () => {
    expect(amountText(1_234_567_890_000_000_000_000_000n, 18)).toBe('1,234,567.89');
    expect(amountText(5n * 10n ** 17n, 18)).toBe('0.5');
    expect(amountText(1n, 18)).toBe('<0.01');
    expect(amountText(0n, 18)).toBe('0');
  });

  it('shortens large amounts, and never up', () => {
    const short = (whole: bigint) => amountShort(whole * 10n ** 18n, 18);
    expect(short(1_000_000n)).toBe('1M');
    expect(short(1_250_000n)).toBe('1.25M');
    expect(short(999_999n)).toBe('999.99K');
    expect(short(25_000n)).toBe('25K');
    expect(short(9_999n)).toBe('9,999');
    expect(short(1_000_000_000n)).toBe('1B');
    expect(amountShort(5n * 10n ** 17n, 18)).toBe('0.5');
  });
});

describe('descriptions', () => {
  it('takes the first line, without "# ", as the title', () => {
    expect(splitDescription('# Raise the quorum\n\nWhy it matters.\nMore.')).toEqual({
      title: 'Raise the quorum',
      body: 'Why it matters.\nMore.',
    });
    expect(splitDescription('Just a title')).toEqual({ title: 'Just a title', body: '' });
    expect(splitDescription(joinDescription(' A ', ' B '))).toEqual({ title: 'A', body: 'B' });
  });
});

describe('calls', () => {
  const ctx = { governance: GOV, known: KNOWN };

  it('reads a proxy upgrade with and without a setup call', () => {
    const data = encodeUpgrade(KNOWN[0]!, IMPL, null);
    expect(decodeCall(POOL, data, ctx)).toMatchObject({
      kind: 'upgrade',
      implementation: IMPL,
      setup: null,
    });
    const withSetup = encodeUpgrade(KNOWN[0]!, IMPL, '0xabcdef');
    const call = decodeCall(POOL, withSetup, ctx);
    expect(call).toMatchObject({ kind: 'upgrade', setup: '0xabcdef' });
    expect(call.kind === 'upgrade' && call.contract?.kind).toBe('pool');
  });

  it('upgrades a beacon with upgradeTo', () => {
    const data = encodeUpgrade(KNOWN[1]!, IMPL, null);
    expect(data.slice(0, 10)).toBe(
      encodeFunctionData({ abi: governedAbi, functionName: 'upgradeTo', args: [IMPL] }).slice(
        0,
        10,
      ),
    );
    expect(decodeCall(BEACON, data, ctx)).toMatchObject({ kind: 'upgrade', implementation: IMPL });
  });

  it('reads rule and token changes only when Governance is the target', () => {
    const rules = {
      proposalThresholdBps: 200,
      quorumBps: 1_500,
      votingPeriod: 5 * DAY,
      timelockDelay: 20 * DAY,
    };
    expect(decodeCall(GOV, encodeRules(rules), ctx)).toEqual({ kind: 'rules', parameters: rules });
    const setToken = encodeFunctionData({
      abi: moorGovernanceAbi,
      functionName: 'setToken',
      args: [IMPL],
    });
    expect(decodeCall(GOV, setToken, ctx)).toEqual({ kind: 'token', token: IMPL });
    expect(decodeCall(STRANGER, setToken, ctx).kind).toBe('unknown');
  });

  it('marks anything else unknown, with its selector', () => {
    expect(decodeCall(STRANGER, '0xdeadbeef00', ctx)).toMatchObject({
      kind: 'unknown',
      selector: '0xdeadbeef',
    });
    expect(decodeCall(GOV, '0x12', ctx).kind).toBe('unknown');
  });

  it('flags an upgrade of a contract the app does not know', () => {
    const call = decodeCall(STRANGER, encodeUpgrade(KNOWN[0]!, IMPL, null), ctx);
    expect(call.kind === 'upgrade' && call.contract).toBeNull();
  });
});

describe('rules form', () => {
  it('keeps values within the contract bounds', () => {
    expect(parseRule('quorumBps', '10')).toEqual({ value: 1_000, problem: null });
    expect(parseRule('proposalThresholdBps', '0.01')).toEqual({ value: 1, problem: null });
    expect(parseRule('quorumBps', '0')).toEqual({
      value: null,
      problem: 'Must be between 0.01 and 30.',
    });
    expect(parseRule('votingPeriod', '31').problem).toBe('Must be between 5 and 30.');
    expect(parseRule('timelockDelay', '1').problem).toBe('Must be between 5 and 90.');
    expect(parseRule('timelockDelay', '14')).toEqual({ value: 14 * DAY, problem: null });
    expect(parseRule('votingPeriod', 'abc').problem).toBe('Must be between 5 and 30.');
  });

  it('knows when nothing changes', () => {
    const p = {
      proposalThresholdBps: 100,
      quorumBps: 1_000,
      votingPeriod: 7 * DAY,
      timelockDelay: 14 * DAY,
    };
    expect(sameRules(p, { ...p })).toBe(true);
    expect(sameRules(p, { ...p, quorumBps: 1_001 })).toBe(false);
  });
});

describe('revert copy', () => {
  const token = { address: GOV, symbol: 'TEST', decimals: 18, totalSupply: 0n };

  it('turns each revert into words', () => {
    expect(revertText('NoToken', [], { token })).toBe("Voting isn't open yet: no token is set.");
    expect(revertText('BelowProposalThreshold', [0n, 5n * 10n ** 18n], { token })).toBe(
      'You need 5 TEST locked to propose.',
    );
    expect(revertText('NoVotes', [], { token })).toBe(
      'Lock Moor first; your vote counts what you have locked.',
    );
    expect(revertText('VotingClosed', [1n], { token })).toBe('Voting on this proposal has ended.');
    expect(revertText('NotExecutable', [1n, 2], { token })).toBe(
      "This proposal can't run right now.",
    );
    expect(revertText('ActionFailed', [0n], { token })).toBe(
      "The proposal's change failed onchain, so nothing ran.",
    );
    expect(revertText('StillLocked', [86_400n], { token })).toMatch(
      /^Your tokens are held by a vote until /,
    );
    expect(revertText('CommentTooLong', [1_204n], { token })).toBe(
      'A comment can be up to 1,000 bytes; this one is 1,204. Shorten it and vote again.',
    );
  });
});

describe('vote routes', () => {
  it('maps the list, a proposal, the propose flow and anything else under /vote', () => {
    expect(resolveRoute('/vote')).toEqual({ kind: 'vote', view: 'list' });
    expect(resolveRoute('/governance')).toEqual({ kind: 'vote', view: 'list' });
    expect(resolveRoute('/vote/new')).toEqual({ kind: 'vote', view: 'new' });
    expect(resolveRoute('/vote/12')).toEqual({ kind: 'vote', view: 'proposal', id: 12n });
    expect(resolveRoute('/vote/0')).toEqual({ kind: 'vote', view: 'missing' });
    expect(resolveRoute('/vote/abc')).toEqual({ kind: 'vote', view: 'missing' });
    expect(resolveRoute('/vote/12345678901')).toEqual({ kind: 'vote', view: 'missing' });
  });
});
