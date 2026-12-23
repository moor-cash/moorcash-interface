import { erc20Abi, parseEventLogs, type Address, type Hex } from 'viem';

import {
  amountText,
  dateTimeText,
  moorGovernanceAbi,
  MAX_COMMENT_BYTES,
  type GovConfig,
  type TokenInfo,
} from './governance';
import type { Eip1193 } from './onchain';
import { sendTx, TxError, TxRejected, type TxRequest, type TxStage } from './walletTx';

/**
 * Governance transactions from the connected wallet: lock (after an allowance), unlock, propose, vote and execute.
 * Each one is dry-run first, so a refusal shows in plain words before the wallet asks anything, then sent and
 * waited on. A wallet on another network is asked to switch first.
 */

export type { TxStage };
/** The shared wallet errors, under the names the vote pages already use. */
export { TxError as GovTxError, TxRejected as GovTxRejected };

const FAILED = "The proposal's change failed onchain, so nothing ran.";

export type TxContext = {
  config: GovConfig;
  provider: Eip1193;
  account: Address;
  rpcUrl: string;
  token: TokenInfo | null;
  /** The locked amount proposing needs, for the BelowProposalThreshold message. */
  threshold?: bigint;
};

/** The contract's revert, by name, as something a person can act on. */
export function revertText(
  name: string | undefined,
  args: readonly unknown[],
  ctx: Pick<TxContext, 'token' | 'threshold'>,
) {
  const symbol = ctx.token?.symbol ?? 'Moor';
  switch (name) {
    case 'NoToken':
      return "Voting isn't open yet: no token is set.";
    case 'BelowProposalThreshold': {
      const needed = (args[1] as bigint | undefined) ?? ctx.threshold;
      return needed !== undefined && ctx.token
        ? `You need ${amountText(needed, ctx.token.decimals)} ${symbol} locked to propose.`
        : 'You need more tokens locked to propose.';
    }
    case 'StillLocked': {
      const until = args[0] as bigint | undefined;
      return until !== undefined
        ? `Your tokens are held by a vote until ${dateTimeText(Number(until))}.`
        : 'Your tokens are held by a vote.';
    }
    case 'NoVotes':
      return 'Lock Moor first; your vote counts what you have locked.';
    case 'VotingClosed':
      return 'Voting on this proposal has ended.';
    case 'NotExecutable':
      return "This proposal can't run right now.";
    case 'InsufficientLocked':
      return 'That is more than you have locked.';
    case 'ZeroAmount':
      return 'Enter an amount above zero.';
    case 'InvalidActions':
      return 'A proposal can make up to 16 changes, each with its own call.';
    case 'CommentTooLong': {
      const length = args[0] as bigint | undefined;
      return `A comment can be up to ${amountText(BigInt(MAX_COMMENT_BYTES), 0)} bytes${
        length !== undefined ? `; this one is ${amountText(length, 0)}` : ''
      }. Shorten it and vote again.`;
    }
    default:
      return FAILED;
  }
}

const send = (ctx: TxContext, request: TxRequest, onStage: (s: TxStage) => void) =>
  sendTx(
    { target: ctx.config, provider: ctx.provider, account: ctx.account, rpcUrl: ctx.rpcUrl },
    request,
    onStage,
    (name, args) => revertText(name, args, ctx),
    FAILED,
  );

const gov = (ctx: TxContext) => ({ address: ctx.config.address, abi: moorGovernanceAbi });

/** Step 1 of locking: lets Governance take exactly `amount` of the token. */
export const approveLock = (ctx: TxContext, amount: bigint, onStage: (s: TxStage) => void) =>
  send(
    ctx,
    {
      address: ctx.token!.address,
      abi: erc20Abi,
      functionName: 'approve',
      args: [ctx.config.address, amount],
    },
    onStage,
  );

export const lock = (ctx: TxContext, amount: bigint, onStage: (s: TxStage) => void) =>
  send(ctx, { ...gov(ctx), functionName: 'lock', args: [amount] }, onStage);

export const unlock = (
  ctx: TxContext,
  token: Address,
  amount: bigint,
  onStage: (s: TxStage) => void,
) => send(ctx, { ...gov(ctx), functionName: 'unlock', args: [token, amount] }, onStage);

/** An empty comment sends a plain castVote, so a vote without words costs no more gas. */
export const castVote = (
  ctx: TxContext,
  id: bigint,
  support: boolean,
  comment: string,
  onStage: (s: TxStage) => void,
) =>
  send(
    ctx,
    comment
      ? { ...gov(ctx), functionName: 'castVoteWithComment', args: [id, support, comment] }
      : { ...gov(ctx), functionName: 'castVote', args: [id, support] },
    onStage,
  );

export const execute = (
  ctx: TxContext,
  id: bigint,
  targets: readonly Address[],
  calldatas: readonly Hex[],
  onStage: (s: TxStage) => void,
) => send(ctx, { ...gov(ctx), functionName: 'execute', args: [id, targets, calldatas] }, onStage);

/** Submits a proposal and returns its id, read from the ProposalCreated event. Empty lists make a text-only proposal. */
export async function propose(
  ctx: TxContext,
  targets: readonly Address[],
  calldatas: readonly Hex[],
  description: string,
  onStage: (s: TxStage) => void,
): Promise<bigint> {
  const receipt = await send(
    ctx,
    { ...gov(ctx), functionName: 'propose', args: [targets, calldatas, description] },
    onStage,
  );
  const [created] = parseEventLogs({
    abi: moorGovernanceAbi,
    eventName: 'ProposalCreated',
    logs: receipt.logs,
  });
  if (!created)
    throw new TxError('The proposal was sent, but its id could not be read. Reload the page.');
  return created.args.id;
}
