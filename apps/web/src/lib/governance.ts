import { moorGovernanceAbi, moorPoolAbi } from '@moor/contracts';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';

import { chainClient, readMany } from './chainClient';
import { bpsText, durationText } from './format';
import { LOCAL_CHAIN } from './localChain';
import type { ChainId } from './market';
import { MOOR_REGISTRY } from './registry';
import { rpcFor } from './onchain';
import { poolChain } from './poolChains';

/**
 * Moor Governance (packages/contracts/src/governance/Governance.sol, ADR-0046), read straight from the chain. The ABI
 * is the one exported from the Foundry build, so a renamed function or event breaks the type check here rather than a
 * read in production. Every figure the vote pages show comes from these reads; nothing is assumed.
 */

export { moorGovernanceAbi };

/** Proxies and the beacon Governance can upgrade (GovernedUpgradeable, OpenZeppelin's UpgradeableBeacon). */
export const governedAbi = parseAbi([
  'function governance() view returns (address)',
  'function upgradeToAndCall(address newImplementation, bytes data) payable',
  'function upgradeTo(address newImplementation)',
  'function implementation() view returns (address)',
]);

/** keccak256("eip1967.proxy.implementation") - 1: where an ERC-1967 proxy keeps its implementation. */
export const IMPLEMENTATION_SLOT =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

const BPS = 10_000n;
const DAY = 86_400;

// ---------- Deployment ----------

export type TargetKind = 'pool' | 'reserves' | 'reserve' | 'registry' | 'router' | 'adapter';
/** A governed contract the app can name. `beacon` targets are upgraded with `upgradeTo`, the rest with `upgradeToAndCall`. */
export type KnownTarget = { kind: TargetKind; address: Address; label: string; beacon: boolean };

export type GovConfig = {
  chain: ChainId;
  address: Address;
  /** Where the log scan starts: the Governance deployment block. */
  fromBlock: bigint;
  /** Blocks per eth_getLogs request. */
  pageSize: bigint;
  /** Multicall3 is deployed on every public chain Moor serves; the local Anvil chain has none. */
  multicall: boolean;
};

const env = import.meta.env;
const address = (v: unknown) =>
  typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim()) ? getAddress(v.trim()) : null;
const block = (v: unknown) =>
  typeof v === 'string' && /^\d+$/.test(v.trim()) ? BigInt(v.trim()) : null;

function readConfig(): GovConfig | null {
  if (LOCAL_CHAIN?.governance) {
    return {
      chain: 'local',
      address: getAddress(LOCAL_CHAIN.governance),
      fromBlock: 0n,
      pageSize: 2_000n,
      multicall: false,
    };
  }
  const gov = address(env.VITE_MOOR_GOVERNANCE_ROBINHOOD);
  const fromBlock = block(env.VITE_MOOR_GOVERNANCE_ROBINHOOD_BLOCK);
  if (!gov || fromBlock === null) return null;
  return { chain: 'robinhood', address: gov, fromBlock, pageSize: 100_000n, multicall: true };
}

/** Null until Governance is deployed and its address and block are set at build time: the pre-launch state. */
export const GOVERNANCE: GovConfig | null = readConfig();

/** Governance's constructor values: the rules that apply from deployment until a vote changes them. */
export const STARTING_PARAMETERS: Parameters = {
  proposalThresholdBps: 10,
  quorumBps: 1_000,
  votingPeriod: 5 * DAY,
  timelockDelay: 5 * DAY,
};
export const STARTING_EXECUTION_WINDOW = 7 * DAY;
export const STARTING_MAX_ACTIONS = 16;
/** `LAST_WORD`: votes for close this many seconds before the vote does; votes against are taken to the end. */
export const LAST_WORD = DAY / 2;

export const TARGET_LABEL: Record<TargetKind, string> = {
  pool: 'Pool',
  reserves: 'Reserves (all of them)',
  reserve: 'Reserve',
  registry: 'Relayer registry',
  router: 'Relay router',
  adapter: 'Swap adapter',
};

/** Contracts the app knows by name on the Governance chain, before checking that each answers to this Governance. */
function candidateTargets(chain: ChainId): Omit<KnownTarget, 'label'>[] {
  const out: Omit<KnownTarget, 'label'>[] = [];
  const add = (kind: TargetKind, a: string | null | undefined, beacon = false) => {
    const checked = address(a);
    if (checked) out.push({ kind, address: checked, beacon });
  };
  if (chain === 'local') {
    add('pool', LOCAL_CHAIN?.pool);
    add('registry', LOCAL_CHAIN?.registry);
    return out;
  }
  add('pool', poolChain('robinhood')?.pool);
  add('registry', MOOR_REGISTRY);
  add('router', env.VITE_MOOR_RELAY_ROUTER_ROBINHOOD);
  add('adapter', env.VITE_MOOR_SWAP_ADAPTER_ROBINHOOD);
  add('reserves', env.VITE_MOOR_RESERVE_BEACON_ROBINHOOD, true);
  return out;
}

/** The contracts a draft proposal can name before there is a Governance that could confirm which answer to it. */
export const namedTargets = (chain: ChainId): LiveGov['targets'] =>
  candidateTargets(chain).map((c) => ({ ...c, label: TARGET_LABEL[c.kind], implementation: null }));

const withCode = async (client: PublicClient, c: Omit<KnownTarget, 'label'>) => ({
  ...c,
  label: TARGET_LABEL[c.kind],
  implementation: await readImplementation(client, c).catch(() => null),
});

// ---------- Pure rules (mirrors of Governance.sol, unit-tested) ----------

export type ProposalState =
  | 'none'
  | 'active'
  | 'defeated'
  | 'timelocked'
  | 'executable'
  | 'expired'
  | 'executed'
  /** Only here: the contract refuses the execution but its `state` does not say so. */
  | 'superseded';

/** Governance.ProposalState, in declaration order. */
export const STATES: readonly ProposalState[] = [
  'none',
  'active',
  'defeated',
  'timelocked',
  'executable',
  'expired',
  'executed',
];

export type Tally = {
  voteEnd: number;
  executableAt: number;
  executed: boolean;
  quorum: bigint;
  forVotes: bigint;
  againstVotes: bigint;
};

/** `_share`: `bps` of `supply`, rounded up, so a threshold is never below its share. */
export const share = (supply: bigint, bps: number) => (supply * BigInt(bps) + BPS - 1n) / BPS;

/** Only votes for count toward the quorum, so a vote against can never be what makes a proposal pass. */
export const passed = (t: Pick<Tally, 'forVotes' | 'againstVotes' | 'quorum'>) =>
  t.forVotes > t.againstVotes && t.forVotes >= t.quorum;

export const forVotesOpen = (t: Pick<Tally, 'voteEnd'>, now: number) =>
  now <= t.voteEnd - LAST_WORD;

/** `state(id)` at a given second, so the page moves on when a deadline passes between reads. */
export function stateAt(t: Tally, now: number, executionWindow: number): ProposalState {
  if (t.voteEnd === 0) return 'none';
  if (t.executed) return 'executed';
  if (now <= t.voteEnd) return 'active';
  if (!passed(t)) return 'defeated';
  if (now < t.executableAt) return 'timelocked';
  if (now < t.executableAt + executionWindow) return 'executable';
  return 'expired';
}

type Run = { id: bigint; executed: boolean; targets: readonly Address[] };

/**
 * The newest proposal that already ran and called one of this one's contracts. A proposal older than that can never
 * run, so it cannot undo what the newer one did.
 */
export function supersededBy(p: Run, all: readonly Run[]): bigint | null {
  if (p.executed) return null;
  const targets = new Set(p.targets.map((t) => t.toLowerCase()));
  const newer = all.filter(
    (o) => o.executed && o.id > p.id && o.targets.some((t) => targets.has(t.toLowerCase())),
  );
  return newer.length ? newer.reduce((a, b) => (b.id > a.id ? b : a)).id : null;
}

/** The state a proposal of the live list is shown in. */
export function shownState(live: LiveGov, p: ProposalData, now: number): ProposalState {
  const state = stateAt(p, now, live.executionWindow);
  const waiting = state === 'timelocked' || state === 'executable';
  return waiting && supersededBy(p, live.proposals) !== null ? 'superseded' : state;
}

export const isOpen = (s: ProposalState) =>
  s === 'active' || s === 'timelocked' || s === 'executable';

export type VoteEvent = {
  voter: Address;
  support: boolean;
  votes: bigint;
  blockNumber: bigint;
  logIndex: number;
};
export type Voter = { voter: Address; support: boolean; votes: bigint };

/** A VoteComment, with the side of the VoteCast sent in the same transaction when it was found. */
export type VoteComment = {
  voter: Address;
  text: string;
  support: boolean | null;
  blockNumber: bigint;
  logIndex: number;
  /** Block time; null if the block could not be read. */
  at: number | null;
};

/** Governance.MAX_COMMENT_LENGTH: the contract counts a comment's UTF-8 bytes, not its characters. */
export const MAX_COMMENT_BYTES = 1_000;

const utf8 = new TextEncoder();
export const commentBytes = (text: string) => utf8.encode(text).length;

/** Each voter's comments, newest first. A later vote replaces the vote, but every comment stays in the log. */
export function commentsByVoter(comments: readonly VoteComment[]): Map<string, VoteComment[]> {
  const out = new Map<string, VoteComment[]>();
  for (const c of comments) {
    const key = c.voter.toLowerCase();
    out.set(key, [...(out.get(key) ?? []), c]);
  }
  for (const list of out.values())
    list.sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? b.logIndex - a.logIndex
        : a.blockNumber > b.blockNumber
          ? -1
          : 1,
    );
  return out;
}

/** A later vote by the same voter replaces the earlier one: keep each voter's last VoteCast, largest first. */
export function latestVotes(events: readonly VoteEvent[]): Voter[] {
  const last = new Map<string, VoteEvent>();
  for (const e of events) {
    const key = e.voter.toLowerCase();
    const seen = last.get(key);
    if (
      !seen ||
      e.blockNumber > seen.blockNumber ||
      (e.blockNumber === seen.blockNumber && e.logIndex > seen.logIndex)
    )
      last.set(key, e);
  }
  return [...last.values()]
    .map(({ voter, support, votes }) => ({ voter, support, votes }))
    .sort((a, b) => (a.votes === b.votes ? 0 : a.votes > b.votes ? -1 : 1));
}

/** A proposal's description: its first line (without a leading `# `) is the title, the rest the body. */
export function splitDescription(description: string): { title: string; body: string } {
  const text = description.replace(/\r\n?/g, '\n').trim();
  const nl = text.indexOf('\n');
  const first = nl === -1 ? text : text.slice(0, nl);
  return {
    title: first.replace(/^#\s+/, '').trim(),
    body: nl === -1 ? '' : text.slice(nl + 1).trim(),
  };
}

export const joinDescription = (title: string, body: string) =>
  `# ${title.trim()}\n\n${body.trim()}`;

// ---------- Formatting ----------

export {
  amountText,
  bpsText,
  dateText,
  dateTimeText,
  durationText,
  explorerAddress,
  explorerTx,
  pctText,
  timeLeft,
} from './format';

// ---------- Parameters and the rules form ----------

export type Parameters = {
  proposalThresholdBps: number;
  quorumBps: number;
  votingPeriod: number;
  timelockDelay: number;
};

export type RuleField = keyof Parameters;

/** Bounds from `_setParameters`, in the units the form shows: percent or days. */
export const RULE_BOUNDS: Record<RuleField, { min: number; max: number; unit: '%' | 'days' }> = {
  proposalThresholdBps: { min: 0.01, max: 5, unit: '%' },
  quorumBps: { min: 0.01, max: 30, unit: '%' },
  votingPeriod: { min: 5, max: 30, unit: 'days' },
  timelockDelay: { min: 5, max: 90, unit: 'days' },
};

export const RULE_LABEL: Record<RuleField, string> = {
  proposalThresholdBps: 'Proposal threshold',
  quorumBps: 'Quorum',
  votingPeriod: 'Voting period',
  timelockDelay: 'Timelock',
};

/** A parameter in the form's units: percent for the two shares, days for the two durations. */
export const ruleValue = (p: Parameters, field: RuleField) =>
  RULE_BOUNDS[field].unit === '%' ? p[field] / 100 : p[field] / DAY;

export const ruleText = (p: Parameters, field: RuleField) =>
  RULE_BOUNDS[field].unit === '%' ? `${bpsText(p[field])}%` : durationText(p[field]);

/** The form's text for one rule to the contract's unit, or a problem to show under the field. */
export function parseRule(
  field: RuleField,
  text: string,
): { value: number; problem: null } | { value: null; problem: string } {
  const { min, max, unit } = RULE_BOUNDS[field];
  const n = Number(text.trim());
  if (!text.trim() || !Number.isFinite(n) || n < min || n > max)
    return { value: null, problem: `Must be between ${min} and ${max}.` };
  const value = unit === '%' ? Math.round(n * 100) : Math.round(n * DAY);
  return { value, problem: null };
}

export const sameRules = (a: Parameters, b: Parameters) =>
  (Object.keys(RULE_BOUNDS) as RuleField[]).every((f) => a[f] === b[f]);

// ---------- Calls: encoding for proposals, decoding for voters ----------

export type DecodedCall =
  | {
      kind: 'upgrade';
      target: Address;
      contract: KnownTarget | null;
      implementation: Address;
      /** The setup call run by `upgradeToAndCall`; null when there is none or the beacon form is used. */
      setup: Hex | null;
    }
  | { kind: 'rules'; parameters: Parameters }
  | { kind: 'token'; token: Address }
  | { kind: 'unknown'; target: Address; selector: Hex; data: Hex };

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function decodeCall(
  target: Address,
  data: Hex,
  ctx: { governance: Address; known: readonly KnownTarget[] },
): DecodedCall {
  const unknown: DecodedCall = {
    kind: 'unknown',
    target,
    selector: data.slice(0, 10) as Hex,
    data,
  };
  if (sameAddress(target, ctx.governance)) {
    try {
      const call = decodeFunctionData({ abi: moorGovernanceAbi, data });
      if (call.functionName === 'setParameters') {
        const [p] = call.args;
        return {
          kind: 'rules',
          parameters: {
            proposalThresholdBps: p.proposalThresholdBps,
            quorumBps: p.quorumBps,
            votingPeriod: p.votingPeriod,
            timelockDelay: p.timelockDelay,
          },
        };
      }
      if (call.functionName === 'setToken') return { kind: 'token', token: call.args[0] };
    } catch {
      return unknown;
    }
    return unknown;
  }
  try {
    const call = decodeFunctionData({ abi: governedAbi, data });
    const contract = ctx.known.find((k) => sameAddress(k.address, target)) ?? null;
    if (call.functionName === 'upgradeToAndCall') {
      const [implementation, setup] = call.args;
      return {
        kind: 'upgrade',
        target,
        contract,
        implementation,
        setup: setup === '0x' ? null : setup,
      };
    }
    if (call.functionName === 'upgradeTo')
      return { kind: 'upgrade', target, contract, implementation: call.args[0], setup: null };
  } catch {
    return unknown;
  }
  return unknown;
}

export const encodeUpgrade = (target: KnownTarget, implementation: Address, setup: Hex | null) =>
  target.beacon
    ? encodeFunctionData({ abi: governedAbi, functionName: 'upgradeTo', args: [implementation] })
    : encodeFunctionData({
        abi: governedAbi,
        functionName: 'upgradeToAndCall',
        args: [implementation, setup ?? '0x'],
      });

export const encodeRules = (p: Parameters) =>
  encodeFunctionData({ abi: moorGovernanceAbi, functionName: 'setParameters', args: [p] });

// ---------- Reads ----------

export type TokenInfo = { address: Address; symbol: string; decimals: number; totalSupply: bigint };

export type ProposalData = Tally & {
  id: bigint;
  proposer: Address;
  token: Address;
  /** The state the contract reported at the last read. */
  chainState: ProposalState;
  title: string;
  body: string;
  targets: Address[];
  calldatas: Hex[];
  /** No calls: passing it changes nothing onchain, and executing it only marks it executed. */
  textOnly: boolean;
  /** Block time of ProposalCreated; null if its log was not found. */
  createdAt: number | null;
  executedTx: Hex | null;
  voters: Voter[];
  comments: VoteComment[];
};

export type LiveGov = {
  config: GovConfig;
  parameters: Parameters;
  executionWindow: number;
  maxActions: number;
  token: TokenInfo;
  proposals: ProposalData[];
  /** Governed contracts that answered `governance()` with this Governance, with their current implementation. */
  targets: (KnownTarget & { implementation: Address | null })[];
  /** Tokens set before the current one, oldest first. */
  earlierTokens: Address[];
};

export type GovStatus =
  | { kind: 'off' }
  | { kind: 'loading' }
  | { kind: 'error'; customRpc: boolean }
  | {
      kind: 'noToken';
      config: GovConfig;
      parameters: Parameters;
      executionWindow: number;
      maxActions: number;
      targets: LiveGov['targets'];
    }
  | ({ kind: 'live' } & LiveGov);

export type AccountGov = {
  address: Address;
  locked: bigint;
  wallet: bigint;
  allowance: bigint;
  /** Seconds; tokens can be unlocked once the clock is past it. */
  unlockAt: number;
  receipts: Map<string, { support: boolean; votes: bigint }>;
  earlier: { token: Address; symbol: string; decimals: number; locked: bigint }[];
};

export const govClient = (config: GovConfig, rpcUrl: string): PublicClient =>
  chainClient(config, rpcUrl);

export const govRpc = (config: GovConfig, override: string) =>
  rpcFor(config.chain, override || undefined);

type Created = {
  id: bigint;
  targets: Address[];
  calldatas: Hex[];
  description: string;
  blockNumber: bigint;
};

/** Everything from the logs, cached per Governance so a refresh only scans the blocks since the last one. */
type LogCache = {
  scannedTo: bigint;
  created: Map<string, Created>;
  votes: Map<string, VoteEvent[]>;
  comments: Map<string, Omit<VoteComment, 'at'>[]>;
  executed: Map<string, Hex>;
  tokens: Address[];
  blockTimes: Map<bigint, number>;
};
const caches = new Map<string, LogCache>();

const createdEvent = moorGovernanceAbi.find(
  (e) => e.type === 'event' && e.name === 'ProposalCreated',
)!;
const voteEvent = moorGovernanceAbi.find((e) => e.type === 'event' && e.name === 'VoteCast')!;
const commentEvent = moorGovernanceAbi.find((e) => e.type === 'event' && e.name === 'VoteComment')!;
const executedEvent = moorGovernanceAbi.find(
  (e) => e.type === 'event' && e.name === 'ProposalExecuted',
)!;
const tokenSetEvent = moorGovernanceAbi.find((e) => e.type === 'event' && e.name === 'TokenSet')!;

async function scanLogs(client: PublicClient, config: GovConfig): Promise<LogCache> {
  const key = `${config.chain}:${config.address}`;
  const cache: LogCache = caches.get(key) ?? {
    scannedTo: config.fromBlock - 1n,
    created: new Map(),
    votes: new Map(),
    comments: new Map(),
    executed: new Map(),
    tokens: [],
    blockTimes: new Map(),
  };
  const head = await client.getBlockNumber();
  for (let from = cache.scannedTo + 1n; from <= head; from += config.pageSize) {
    const to = from + config.pageSize - 1n > head ? head : from + config.pageSize - 1n;
    const logs = await client.getLogs({
      address: config.address,
      events: [createdEvent, voteEvent, commentEvent, executedEvent, tokenSetEvent],
      fromBlock: from,
      toBlock: to,
      strict: true,
    });
    // castVoteWithComment emits VoteCast then VoteComment in one transaction, so both land in the same page.
    const sides = new Map<string, boolean>();
    for (const log of logs) {
      if (log.eventName === 'ProposalCreated') {
        const a = log.args;
        cache.created.set(a.id.toString(), {
          id: a.id,
          targets: [...a.targets],
          calldatas: [...a.calldatas],
          description: a.description,
          blockNumber: log.blockNumber,
        });
      } else if (log.eventName === 'VoteCast') {
        const a = log.args;
        const list = cache.votes.get(a.id.toString()) ?? [];
        list.push({
          voter: a.voter,
          support: a.support,
          votes: a.votes,
          blockNumber: log.blockNumber,
          logIndex: log.logIndex,
        });
        cache.votes.set(a.id.toString(), list);
        sides.set(`${log.transactionHash}:${a.id}:${a.voter.toLowerCase()}`, a.support);
      } else if (log.eventName === 'VoteComment') {
        const a = log.args;
        const list = cache.comments.get(a.id.toString()) ?? [];
        list.push({
          voter: a.voter,
          text: a.comment,
          support: sides.get(`${log.transactionHash}:${a.id}:${a.voter.toLowerCase()}`) ?? null,
          blockNumber: log.blockNumber,
          logIndex: log.logIndex,
        });
        cache.comments.set(a.id.toString(), list);
      } else if (log.eventName === 'ProposalExecuted') {
        cache.executed.set(log.args.id.toString(), log.transactionHash);
      } else if (log.eventName === 'TokenSet') {
        cache.tokens.push(log.args.token);
      }
    }
    cache.scannedTo = to;
  }
  // Only a fully scanned range is kept, so a failed page is read again next time.
  caches.set(key, cache);
  const missing = [...cache.created.values()]
    .map((c) => c.blockNumber)
    .filter((b) => !cache.blockTimes.has(b));
  await Promise.all(
    [...new Set(missing)].map(async (b) => {
      const blk = await client.getBlock({ blockNumber: b });
      cache.blockTimes.set(b, Number(blk.timestamp));
    }),
  );
  // A comment without its time still shows, so these reads may fail without failing the page.
  const commentBlocks = [...cache.comments.values()]
    .flat()
    .map((c) => c.blockNumber)
    .filter((b) => !cache.blockTimes.has(b));
  await Promise.all(
    [...new Set(commentBlocks)].map((b) =>
      client
        .getBlock({ blockNumber: b })
        .then((blk) => cache.blockTimes.set(b, Number(blk.timestamp)))
        .catch(() => undefined),
    ),
  );
  return cache;
}

type RawParameters = {
  proposalThresholdBps: number;
  quorumBps: number;
  votingPeriod: number;
  timelockDelay: number;
};
type RawProposal = {
  proposer: Address;
  token: Address;
  voteEnd: bigint;
  executableAt: bigint;
  executed: boolean;
  quorum: bigint;
  forVotes: bigint;
  againstVotes: bigint;
};

const toParameters = (p: RawParameters): Parameters => ({
  proposalThresholdBps: Number(p.proposalThresholdBps),
  quorumBps: Number(p.quorumBps),
  votingPeriod: Number(p.votingPeriod),
  timelockDelay: Number(p.timelockDelay),
});

async function readTargets(client: PublicClient, config: GovConfig): Promise<LiveGov['targets']> {
  const candidates = candidateTargets(config.chain);
  // Per-token Reserve proxies are found through the pool, when the deployment gives each Reserve its own proxy.
  const pool = candidates.find((c) => c.kind === 'pool');
  const tokens =
    config.chain === 'local'
      ? [LOCAL_CHAIN?.usdc, LOCAL_CHAIN?.dai].filter((t): t is `0x${string}` => !!t)
      : (poolChain('robinhood')?.tokens.map((t) => t.address) ?? []);
  if (pool) {
    const reserves = await Promise.all(
      tokens.map((t) =>
        client
          .readContract({
            address: pool.address,
            abi: moorPoolAbi,
            functionName: 'reserveOf',
            args: [t],
          })
          .catch(() => null),
      ),
    );
    reserves.forEach((v) => {
      if (v && v !== zeroAddress)
        candidates.push({ kind: 'reserve', address: getAddress(v), beacon: false });
    });
  }
  const checked = await Promise.all(
    candidates.map(async (c) => {
      const governor = await client
        .readContract({ address: c.address, abi: governedAbi, functionName: 'governance' })
        .catch(() => null);
      // The beacon has no governance(); its owner is checked by the upgrade itself, so it is listed as configured.
      if (!c.beacon && (!governor || !sameAddress(governor, config.address))) return null;
      return withCode(client, c);
    }),
  );
  return checked.filter((c): c is NonNullable<typeof c> => c !== null);
}

export async function readImplementation(
  client: PublicClient,
  target: Pick<KnownTarget, 'address' | 'beacon'>,
): Promise<Address | null> {
  if (target.beacon)
    return client.readContract({
      address: target.address,
      abi: governedAbi,
      functionName: 'implementation',
    });
  const word = await client.getStorageAt({ address: target.address, slot: IMPLEMENTATION_SLOT });
  if (!word || /^0x0*$/.test(word)) return null;
  return getAddress(`0x${word.slice(-40)}`);
}

export async function readGovernance(config: GovConfig, rpcUrl: string): Promise<GovStatus> {
  const client = govClient(config, rpcUrl);
  const gov = { address: config.address, abi: moorGovernanceAbi };
  const [token, rawParams, count, window, maxActions] = (await readMany(client, config, [
    { ...gov, functionName: 'token' },
    { ...gov, functionName: 'parameters' },
    { ...gov, functionName: 'proposalCount' },
    { ...gov, functionName: 'EXECUTION_WINDOW' },
    { ...gov, functionName: 'MAX_ACTIONS' },
  ])) as [Address, RawParameters, bigint, bigint, bigint];
  const parameters = toParameters(rawParams);
  const executionWindow = Number(window);
  if (token === zeroAddress)
    return {
      kind: 'noToken',
      config,
      parameters,
      executionWindow,
      maxActions: Number(maxActions),
      targets: await Promise.all(candidateTargets(config.chain).map((c) => withCode(client, c))),
    };

  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
  const erc20 = { address: token, abi: erc20Abi };
  const [reads, logs, targets] = await Promise.all([
    readMany(client, config, [
      { ...erc20, functionName: 'symbol' },
      { ...erc20, functionName: 'decimals' },
      { ...erc20, functionName: 'totalSupply' },
      ...ids.flatMap((id) => [
        { ...gov, functionName: 'proposal', args: [id] },
        { ...gov, functionName: 'state', args: [id] },
      ]),
    ]),
    scanLogs(client, config),
    readTargets(client, config),
  ]);
  const [symbol, decimals, totalSupply] = reads as [string, number, bigint];
  const proposals = ids.map((id, i): ProposalData => {
    const raw = reads[3 + i * 2] as RawProposal;
    const created = logs.created.get(id.toString());
    const { title, body } = splitDescription(created?.description ?? '');
    return {
      id,
      proposer: raw.proposer,
      token: raw.token,
      voteEnd: Number(raw.voteEnd),
      executableAt: Number(raw.executableAt),
      executed: raw.executed,
      quorum: raw.quorum,
      forVotes: raw.forVotes,
      againstVotes: raw.againstVotes,
      chainState: STATES[Number(reads[4 + i * 2])] ?? 'none',
      title,
      body,
      targets: created?.targets ?? [],
      calldatas: created?.calldatas ?? [],
      textOnly: created !== undefined && created.targets.length === 0,
      createdAt: created ? (logs.blockTimes.get(created.blockNumber) ?? null) : null,
      executedTx: logs.executed.get(id.toString()) ?? null,
      voters: latestVotes(logs.votes.get(id.toString()) ?? []),
      comments: (logs.comments.get(id.toString()) ?? []).map((c) => ({
        ...c,
        at: logs.blockTimes.get(c.blockNumber) ?? null,
      })),
    };
  });
  return {
    kind: 'live',
    config,
    parameters,
    executionWindow,
    maxActions: Number(maxActions),
    token: { address: token, symbol, decimals: Number(decimals), totalSupply },
    proposals: proposals.reverse(),
    targets,
    earlierTokens: [...new Set(logs.tokens.filter((t) => !sameAddress(t, token)))] as Address[],
  };
}

export async function readAccount(live: LiveGov, rpcUrl: string, me: Address): Promise<AccountGov> {
  const { config, token, proposals, earlierTokens } = live;
  const client = govClient(config, rpcUrl);
  const gov = { address: config.address, abi: moorGovernanceAbi };
  const reads = await readMany(client, config, [
    { ...gov, functionName: 'lockedBalance', args: [token.address, me] },
    { ...gov, functionName: 'unlockAt', args: [me] },
    { address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [me] },
    {
      address: token.address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [me, config.address],
    },
    ...proposals.map((p) => ({ ...gov, functionName: 'receipt', args: [p.id, me] })),
    ...earlierTokens.flatMap((t) => [
      { ...gov, functionName: 'lockedBalance', args: [t, me] },
      { address: t, abi: erc20Abi, functionName: 'symbol' },
      { address: t, abi: erc20Abi, functionName: 'decimals' },
    ]),
  ]);
  const receipts = new Map<string, { support: boolean; votes: bigint }>();
  proposals.forEach((p, i) => {
    const r = reads[4 + i] as { hasVoted: boolean; support: boolean; votes: bigint };
    if (r.hasVoted) receipts.set(p.id.toString(), { support: r.support, votes: r.votes });
  });
  const base = 4 + proposals.length;
  const earlier = earlierTokens
    .map((t, i) => ({
      token: t,
      locked: reads[base + i * 3] as bigint,
      symbol: reads[base + i * 3 + 1] as string,
      decimals: Number(reads[base + i * 3 + 2]),
    }))
    .filter((e) => e.locked > 0n);
  return {
    address: me,
    locked: reads[0] as bigint,
    unlockAt: Number(reads[1]),
    wallet: reads[2] as bigint,
    allowance: reads[3] as bigint,
    receipts,
    earlier,
  };
}

/** True when there is contract code at `a`, for the new-implementation field. */
export async function hasCode(config: GovConfig, rpcUrl: string, a: Address) {
  const code = await govClient(config, rpcUrl).getCode({ address: a });
  return !!code && code !== '0x';
}
