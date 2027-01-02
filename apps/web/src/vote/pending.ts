import { zeroAddress, type Address } from 'viem';

import {
  namedTargets,
  STARTING_EXECUTION_WINDOW,
  STARTING_MAX_ACTIONS,
  STARTING_PARAMETERS,
  type GovConfig,
  type GovStatus,
  type LiveGov,
  type Parameters,
} from '../lib/governance';

/** Voting isn't open yet: no Governance deployed, or Governance with no token set. */
export type PendingGov = {
  /** Null until Governance is deployed. */
  config: GovConfig | null;
  /** Read from the contract once it is deployed; its constructor values before that. */
  parameters: Parameters;
  executionWindow: number;
  maxActions: number;
  targets: LiveGov['targets'];
  fromChain: boolean;
};

export function pendingOf(status: Extract<GovStatus, { kind: 'off' | 'noToken' }>): PendingGov {
  if (status.kind === 'noToken')
    return {
      config: status.config,
      parameters: status.parameters,
      executionWindow: status.executionWindow,
      maxActions: status.maxActions,
      targets: status.targets,
      fromChain: true,
    };
  return {
    config: null,
    parameters: STARTING_PARAMETERS,
    executionWindow: STARTING_EXECUTION_WINDOW,
    maxActions: STARTING_MAX_ACTIONS,
    targets: namedTargets('robinhood'),
    fromChain: false,
  };
}

/**
 * What the propose flow drafts against before voting opens: the real rules and the contracts the app knows by name.
 * There is no token and no proposal yet, so those stay empty, and the flow never shows them in this state.
 */
export function draftGov(p: PendingGov): LiveGov {
  // Before deployment there is no Governance address; a rules change only needs one to be encoded, never shown.
  const address: Address = p.config?.address ?? zeroAddress;
  const chain = p.config?.chain ?? 'robinhood';
  return {
    config: p.config ?? { chain, address, fromBlock: 0n, pageSize: 1n, multicall: true },
    parameters: p.parameters,
    executionWindow: p.executionWindow,
    maxActions: p.maxActions,
    token: { address: zeroAddress, symbol: '', decimals: 18, totalSupply: 0n },
    proposals: [],
    targets: p.targets,
    earlierTokens: [],
  };
}
