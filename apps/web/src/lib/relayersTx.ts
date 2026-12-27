import { erc20Abi, type Address } from 'viem';

import { dateTimeText } from './format';
import type { Eip1193 } from './onchain';
import { moorRelayersAbi, type RegistryConfig, type StakeToken } from './relayers';
import { sendTx, type TxRequest, type TxStage } from './walletTx';

/**
 * Relayer registry transactions from the connected wallet: allow the stake token, register, add stake, change the
 * URL, request or cancel an unstake, and withdraw. Each one switches network, dry-runs, sends and waits (walletTx).
 */

export type RelayerTxContext = {
  config: RegistryConfig;
  provider: Eip1193;
  account: Address;
  rpcUrl: string;
  token: StakeToken;
};

export const REGISTRY_FAILED = 'The registry refused this transaction, so nothing changed.';

/** Token reverts that mean the wallet is short of the token or of the allowance it gave. */
const SHORT_TOKEN = new Set([
  'ERC20InsufficientBalance',
  'ERC20InsufficientAllowance',
  'TokenCallFailed',
]);

/** The registry's revert, by name, as something a person can act on. */
export function relayerRevertText(
  name: string | undefined,
  args: readonly unknown[],
  symbol: string,
  reason?: string,
): string {
  switch (name) {
    case 'AlreadyRegistered':
      return 'This wallet is already registered. Manage it from the Relayer Agent page.';
    case 'NotRegistered':
      return "This wallet isn't registered as a relayer.";
    case 'InvalidUrl':
      return 'The registry refused this URL. Use 1 to 256 characters with no spaces.';
    case 'ZeroAmount':
      return 'Enter an amount above zero.';
    case 'NothingReceived':
      return 'No tokens arrived. Check the token allowance and your balance.';
    case 'InsufficientStake':
      return 'That is more than you have staked.';
    case 'NothingPending':
      return 'Nothing is waiting to be withdrawn.';
    case 'StillLocked': {
      const until = args[0] as bigint | number | undefined;
      return until !== undefined
        ? `Your stake unlocks on ${dateTimeText(Number(until))}.`
        : REGISTRY_FAILED;
    }
  }
  if (
    (name && SHORT_TOKEN.has(name)) ||
    (reason && /exceeds (balance|allowance)|insufficient/i.test(reason))
  )
    return `Your wallet doesn't hold enough ${symbol}.`;
  return REGISTRY_FAILED;
}

const send = (ctx: RelayerTxContext, request: TxRequest, onStage: (s: TxStage) => void) =>
  sendTx(
    { target: ctx.config, provider: ctx.provider, account: ctx.account, rpcUrl: ctx.rpcUrl },
    request,
    onStage,
    (name, args, reason) => relayerRevertText(name, args, ctx.token.symbol, reason),
    REGISTRY_FAILED,
  );

const reg = (ctx: RelayerTxContext) => ({ address: ctx.config.address, abi: moorRelayersAbi });

/** Lets the registry take exactly `amount` of the stake token; never an unlimited allowance. */
export const approveStake = (
  ctx: RelayerTxContext,
  amount: bigint,
  onStage: (s: TxStage) => void,
) =>
  send(
    ctx,
    {
      address: ctx.token.address,
      abi: erc20Abi,
      functionName: 'approve',
      args: [ctx.config.address, amount],
    },
    onStage,
  );

export const register = (
  ctx: RelayerTxContext,
  url: string,
  amount: bigint,
  onStage: (s: TxStage) => void,
) => send(ctx, { ...reg(ctx), functionName: 'register', args: [url, amount] }, onStage);

export const addStake = (ctx: RelayerTxContext, amount: bigint, onStage: (s: TxStage) => void) =>
  send(ctx, { ...reg(ctx), functionName: 'stake', args: [amount] }, onStage);

export const setUrl = (ctx: RelayerTxContext, url: string, onStage: (s: TxStage) => void) =>
  send(ctx, { ...reg(ctx), functionName: 'setUrl', args: [url] }, onStage);

export const requestUnstake = (
  ctx: RelayerTxContext,
  amount: bigint,
  onStage: (s: TxStage) => void,
) => send(ctx, { ...reg(ctx), functionName: 'requestUnstake', args: [amount] }, onStage);

export const cancelUnstake = (ctx: RelayerTxContext, onStage: (s: TxStage) => void) =>
  send(ctx, { ...reg(ctx), functionName: 'cancelUnstake', args: [] }, onStage);

export const withdraw = (ctx: RelayerTxContext, onStage: (s: TxStage) => void) =>
  send(ctx, { ...reg(ctx), functionName: 'withdraw', args: [] }, onStage);

/** Every registry function the relayer pages call; the ABI test checks each against RelayerRegistry.sol. */
export const REGISTRY_CALLS = [
  'register',
  'stake',
  'setUrl',
  'requestUnstake',
  'cancelUnstake',
  'withdraw',
  'stakeToken',
  'minStake',
  'keepStake',
  'unstakeDelay',
  'router',
  'relayerCount',
  'relayerAt',
  'relayerInfo',
  'activeRelayers',
  'isActive',
] as const;
