import type { PaidName } from '@moor/shielded';
import { usernameLook } from '@moor/shielded/username-rules';

import { chainOf } from './market';
import { useSession } from './session';
import { useAddressName, type AddressName } from './usernames';

/** What a form says about the Moor address typed into it, so the person can tell it is the right one (ADR-0059). */
export type RecipientCheck = {
  /** The username the address carries, without the @. */
  name: string | null;
  hint: string;
  tone: 'error' | undefined;
  /** It is not an address this payment can go to. */
  wrong: boolean;
  /** Still finding out, for a few seconds at most. */
  waiting: boolean;
  /** This name was paid before at another address, so the person has to confirm. */
  clash: boolean;
};

const TYPO = 'This address has a mistake in it. Copy it again.';
const FAILED = 'Usernames are unavailable right now.';
const elsewhere = (network: string) => `This address is for another network, not ${network}.`;

/** Every fixed line that can show, so the form keeps one height. */
export const recipientHints = (network: string) => [TYPO, FAILED, elsewhere(network)];

const day = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const thisYear = at.getUTCFullYear() === new Date().getUTCFullYear();
  return at.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(!thisYear && { year: 'numeric' }),
  });
};

/** An address without a username gets no hint: having one is optional, and most addresses have none. */
export function checkRecipient(
  found: AddressName,
  address: string,
  network: string,
  paidNames: PaidName[],
): RecipientCheck | null {
  if (found.state === 'off') return null;
  const name = found.state === 'named' ? found.name : null;
  const say = (hint: string, more: Partial<RecipientCheck> = {}): RecipientCheck => ({
    name,
    hint,
    tone: undefined,
    wrong: false,
    waiting: false,
    clash: false,
    ...more,
  });
  if (found.state === 'typo') return say(TYPO, { tone: 'error', wrong: true });
  if (found.state === 'elsewhere') return say(elsewhere(network), { tone: 'error', wrong: true });
  if (found.state === 'loading') return say('', { waiting: true });
  if (found.state === 'failed') return say(FAILED);
  if (name && !paidNames.some((p) => p.address === address)) {
    const other = paidNames
      .filter((p) => usernameLook(p.name) === usernameLook(name))
      .sort((a, b) => b.time - a.time)[0];
    if (other)
      return say(`Not the address you paid on ${day(other.time)}. Ask them first.`, {
        tone: 'error',
        clash: true,
      });
  }
  return say('');
}

/** Null without an address, and where usernames are not in use. */
export function useRecipient(address: string | null): RecipientCheck | null {
  const { chain, paidNames } = useSession();
  const found = useAddressName(chain, address);
  if (!address) return null;
  return checkRecipient(found, address, chainOf(chain).name, paidNames[chain] ?? []);
}

/** The name an address had when it was paid: the first one kept from then on. */
export function nameWhenPaid(
  paidNames: readonly PaidName[],
  address: string,
  time: number | undefined,
): string | null {
  const kept = paidNames.filter((p) => p.address === address).sort((a, b) => a.time - b.time);
  return (kept.find((p) => p.time >= (time ?? Infinity)) ?? kept.at(-1))?.name ?? null;
}
