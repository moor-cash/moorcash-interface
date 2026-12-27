import { amountText, dateTimeText, durationText } from '../lib/format';
import { fmt, usd, usdOf, type Symbol } from '../lib/market';
import type { LiveRegistry, RegistryRules, RelayerAccount, RelayerStatus } from '../lib/relayers';
import type { HealthRead } from './hooks';

/** Pure rules behind the relayer screens' warnings and hints, kept apart from the components so they are unit-tested. */

/** What a relayer says of itself, when there is no registry to say more. */
export type AnswerStatus = 'online' | 'stopped' | 'silent';

export type ChipStatus = RelayerStatus | 'ready' | AnswerStatus;

export const STATUS_LABEL: Record<ChipStatus, string> = {
  active: 'Active',
  below: 'Below minimum',
  leaving: 'Unstaking',
  ready: 'Ready to withdraw',
  online: 'Online',
  stopped: 'Not sending',
  silent: 'No answer',
};

/** Null while the first answer is on its way. */
export function healthStatus(read: HealthRead): AnswerStatus | null {
  if (read.kind === 'loading') return null;
  if (read.kind === 'fail') return 'silent';
  return read.ready ? 'online' : 'stopped';
}

export const coinText = (amount: number, token: Symbol) => `${fmt(amount, 8)} ${token}`;

/** A relayer's fee in dollars, or in its own coin while that has no price. */
export function feeText(fee: number, token: Symbol) {
  const dollars = usdOf(fee, token);
  if (dollars === null) return coinText(fee, token);
  return dollars < 0.01 ? '<$0.01' : usd(dollars);
}

/** The amount typed, cleaned to digits and one dot, cut to the token's decimals. */
export function cleanAmount(text: string, decimals: number) {
  const t = text.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const [whole = '', ...rest] = t.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, decimals)}` : whole;
}

/** What an unstake of `amount` would do, as the warnings the dialog shows. Pure, so it is unit-tested. */
export function unstakeWarnings(
  account: Pick<RelayerAccount, 'staked' | 'pending'>,
  rules: Pick<RegistryRules, 'minStake' | 'unstakeDelay' | 'token'>,
  amount: bigint,
  now: number,
): { drop: string | null; restart: string | null; when: string } {
  const after = account.staked - amount;
  const { symbol, decimals } = rules.token;
  const wait = durationText(rules.unstakeDelay);
  return {
    drop:
      account.staked >= rules.minStake && after < rules.minStake
        ? 'You’ll drop under the minimum and stop being offered from the moment this lands.'
        : null,
    restart:
      account.pending > 0n
        ? `You already have ${amountText(account.pending, decimals)} ${symbol} waiting. A new request restarts the wait for all of it: ${wait} again from when this lands.`
        : null,
    when: `You can withdraw it ${wait} after this lands, around ${dateTimeText(now + rules.unstakeDelay)}. Until then you can cancel.`,
  };
}

/** The hint under the stake field for `amount`; `block` stops registering. Pure, so it is unit-tested. */
export function stakeHint(
  amount: bigint,
  minStake: bigint,
  wallet: bigint,
  token: { symbol: string; decimals: number },
): { text: string; block: boolean } {
  const min = `${amountText(minStake, token.decimals)} ${token.symbol}`;
  if (amount > wallet)
    return {
      text: `Your wallet holds ${amountText(wallet, token.decimals)} ${token.symbol}.`,
      block: true,
    };
  if (amount >= minStake) return { text: 'You’ll be listed as soon as this lands.', block: false };
  if (amount > 0n)
    return {
      text: `Below the ${min} minimum: you’ll be registered but not offered until you add more.`,
      block: false,
    };
  return {
    text: 'You can register now and stake later. You won’t be offered until you reach the minimum.',
    block: false,
  };
}

/** Each burn takes from the stake, so a relayer this close to the minimum is warned. */
const HEADROOM_NUM = 11n;
const HEADROOM_DEN = 10n;

export function relayerWarnings(
  account: Pick<RelayerAccount, 'staked' | 'url'>,
  live: Pick<LiveRegistry, 'rules'>,
  https: boolean,
): { below: string | null; headroom: string | null; https: string | null } {
  const { minStake, token, router } = live.rules;
  const active = account.staked >= minStake;
  return {
    below: active
      ? null
      : `Your stake is under the ${amountText(minStake, token.decimals)} ${token.symbol} minimum, so the app doesn’t offer you. Add ${amountText(minStake - account.staked, token.decimals)} ${token.symbol} to be listed again.`,
    headroom:
      active && router && account.staked * HEADROOM_DEN < minStake * HEADROOM_NUM
        ? 'Each relay burns part of your stake. You’re within 10% of the minimum.'
        : null,
    https: https ? null : 'Your URL isn’t https, so the app can’t reach you. Change it.',
  };
}

/** An amount as plain digits for an input field: no grouping, every decimal kept. */
export const plainAmount = (v: bigint, decimals: number) =>
  amountText(v, decimals, decimals).replace(/,/g, '');
