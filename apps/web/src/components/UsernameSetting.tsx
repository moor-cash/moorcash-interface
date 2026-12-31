import {
  USERNAME_MAX,
  USERNAME_MIN,
  cleanUsername,
  isReservedUsername,
  usernameProblem,
  type UsernameProblem,
} from '@moor/shielded/username-rules';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { busyWith } from '../lib/busy';
import { chainOf } from '../lib/market';
import { WalletNetworkError, WalletSignsDifferentlyError, isUserRejection } from '../lib/onchain';
import { walletPool } from '../lib/moorWallet';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import {
  NameRefused,
  RETRY_MS,
  isNameFree,
  setUsername,
  useAddressName,
  useNames,
  usernamesOn,
  type Refusal,
} from '../lib/usernames';
import type { LocalPool } from '../private/localPool';
import { useOpenSign } from '../swap/connect';
import { UserCircleBold } from './icons';
import { InfoTip } from './InfoTip';
import { Swap } from './Presence';

const PROBLEM: Record<UsernameProblem, string> = {
  short: `Use ${USERNAME_MIN} to ${USERNAME_MAX} characters.`,
  long: `Use ${USERNAME_MIN} to ${USERNAME_MAX} characters.`,
  start: 'Start with a letter.',
  characters: 'Use letters a to z, numbers and dots.',
  dots: 'Put single dots between characters, not at the end.',
};

const TAKEN = 'Taken, or too close to one that is.';
const REFUSED: Record<Refusal, string> = {
  invalid: 'This username can’t be used.',
  reserved: 'This username is reserved.',
  taken: TAKEN,
  named: 'Your address already has a username.',
  work: 'Check the date and time on this device, then try again.',
  signature:
    'Your address could not be confirmed. Lock your private balance, open it and try again.',
  closed: 'New usernames are closed for now.',
  busy: 'Too many tries. Wait a minute and try again.',
  missing: 'Your other address no longer has this username.',
  origin: 'Usernames can’t be set from this page.',
  failed: 'Something went wrong on the username server. Try again.',
  silent: 'No answer from the username server. Try again.',
};
const reasonOf = (e: unknown) => {
  if (e instanceof NameRefused) return REFUSED[e.code] ?? REFUSED.failed;
  if (isUserRejection(e)) return 'You rejected the signature. No username was set.';
  if (e instanceof WalletSignsDifferentlyError || e instanceof WalletNetworkError) return e.message;
  return 'That didn’t work. Try again.';
};

/** The optional name of this account's Moor address, the one Portfolio shows at the top (ADR-0059). */
export function UsernameSetting({ focus = false }: { focus?: boolean }) {
  const { chain, openPools, connected } = useSession();
  const pool = walletPool(openPools, chain);
  const mine = useAddressName(pool?.chain ?? chain, pool?.mainAddress ?? null);
  const live = usePoolLive();
  const openSign = useOpenSign();
  if (!usernamesOn() || !(pool || live)) return null;
  return (
    <section className="setgroup" aria-label="Username">
      <div className="setgroup__box">
        <div className="setrow">
          <span className="setrow__name">
            <UserCircleBold size={20} className="setrow__icon" data-hue="pink" aria-hidden="true" />
            Username
            <InfoTip label="Who sees my username?">
              Whoever pays your Moor address sees it before they send. Usernames are on a public
              list, but only someone who has your address can tell which one is yours. Your public
              wallet, balance and payments stay hidden.
            </InfoTip>
          </span>
          {mine.state === 'named' ? (
            <b className="uname-set">@{mine.name}</b>
          ) : pool ? (
            <span className="setrow__soft">Optional</span>
          ) : (
            <button type="button" className="chip" onClick={openSign}>
              {connected ? 'Sign to open' : 'Connect wallet'}
            </button>
          )}
        </div>
        {pool && mine.state !== 'named' && (
          <div className="setrow__block">
            <Username key={pool.mainAddress} pool={pool} focus={focus} />
          </div>
        )}
      </div>
    </section>
  );
}

function Username({ pool, focus }: { pool: LocalPool; focus: boolean }) {
  const mine = useAddressName(pool.chain, pool.mainAddress);
  const names = useNames(pool.chain);
  if (mine.state === 'none' && names.status === 'ready')
    return names.open ? (
      <SetName pool={pool} work={names.work} focus={focus} />
    ) : (
      <p className="set__sub">{REFUSED.closed}</p>
    );
  return (
    <p className="set__sub" role="status">
      {mine.state === 'loading'
        ? 'Reading usernames…'
        : 'Usernames are unavailable. Trying again every few seconds.'}
    </p>
  );
}

function SetName({ pool, work, focus }: { pool: LocalPool; work: number; focus: boolean }) {
  const { openPools } = useSession();
  const [typed, setTyped] = useState('');
  const [asking, setAsking] = useState<{ name: string; from?: LocalPool } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const name = cleanUsername(typed);
  const problem = name ? usernameProblem(name) : null;
  const reserved = !problem && !!name && isReservedUsername(name);
  const free = useFree(name && !problem && !reserved ? name : null);

  const set = async (chosen: string, from?: LocalPool) => {
    setBusy(true);
    setRefused('');
    try {
      await busyWith(setUsername(pool, chosen, work, from));
    } catch (e) {
      setRefused(reasonOf(e));
      setAsking(null);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (free === 'free') setAsking({ name });
  };

  const wrong = problem
    ? PROBLEM[problem]
    : reserved
      ? REFUSED.reserved
      : free === 'taken'
        ? TAKEN
        : '';
  const line =
    refused ||
    wrong ||
    (free === 'free' && `@${name} is free.`) ||
    (free === 'silent' && 'No answer from the username server. Trying again…') ||
    (free === 'checking' && 'Checking…') ||
    'You set it once, and it stays for good.';
  if (asking)
    return (
      <ForGood
        name={asking.name}
        busy={busy}
        onSet={() => void set(asking.name, asking.from)}
        onBack={() => setAsking(null)}
      />
    );
  return (
    <>
      {openPools
        .filter((other) => other.chain !== pool.chain)
        .map((other) => (
          <UseHere
            key={other.chain}
            here={pool}
            other={other}
            onUse={(chosen) => {
              setRefused('');
              setAsking({ name: chosen, from: other });
            }}
          />
        ))}
      <form className="set__row" onSubmit={submit}>
        <span className="uname">
          <span className="uname__at" aria-hidden="true">
            @
          </span>
          <input
            className="field"
            name="moor-username"
            placeholder="yourname"
            maxLength={USERNAME_MAX + 2}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="Username"
            autoFocus={focus}
            aria-describedby="username-line"
            aria-invalid={!!wrong}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setRefused('');
            }}
          />
        </span>
        <button type="submit" className="chip chip--solid" disabled={free !== 'free'}>
          Set username
        </button>
      </form>
      <p
        id="username-line"
        className={refused || (wrong && problem !== 'short') ? 'set__err' : 'set__sub'}
        role="status"
      >
        {line}
      </p>
    </>
  );
}

/** A name cannot be changed or taken off again, so it is set only after a second press. */
function ForGood({
  name,
  busy,
  onSet,
  onBack,
}: {
  name: string;
  busy: boolean;
  onSet: () => void;
  onBack: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <div className="uname-ask">
      <b className="uname-set">@{name}</b>
      <p className="set__sub">You can’t change or remove it later.</p>
      <div className="set__chips">
        <button type="button" className="chip" disabled={busy} onClick={onSet}>
          <Swap k={busy ? 'busy' : 'set'} y={0} enter={0.14} exit={0.1}>
            {busy ? 'Setting…' : `Set @${name} for good`}
          </Swap>
        </button>
        <button ref={back} type="button" className="chip" disabled={busy} onClick={onBack}>
          Go back
        </button>
      </div>
    </div>
  );
}

const TYPING_MS = 400;

/** Whether the server would give the name out: asked once the person stops typing, and again while it is silent. */
function useFree(name: string | null): 'checking' | 'free' | 'taken' | 'silent' | null {
  const [answer, setAnswer] = useState<{ name: string; is: 'free' | 'taken' | 'silent' } | null>(
    null,
  );
  useEffect(() => {
    if (!name) return;
    let gone = false;
    let timer = 0;
    const ask = async () => {
      const is = await isNameFree(name).then(
        (free) => (free ? 'free' : 'taken'),
        () => 'silent' as const,
      );
      if (gone) return;
      setAnswer({ name, is });
      if (is === 'silent') timer = window.setTimeout(() => void ask(), RETRY_MS);
    };
    timer = window.setTimeout(() => void ask(), TYPING_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [name]);
  if (!name) return null;
  return answer?.name === name ? answer.is : 'checking';
}

/** Offers the name this account has on another chain. A separate press, because it links the two addresses. */
function UseHere({
  here,
  other,
  onUse,
}: {
  here: LocalPool;
  other: LocalPool;
  onUse: (name: string) => void;
}) {
  const there = useAddressName(other.chain, other.mainAddress);
  if (there.state !== 'named') return null;
  return (
    <>
      <p className="set__sub">
        You are @{there.name} on {chainOf(other.chain).name}. Using it on {chainOf(here.chain).name}{' '}
        too lets anyone with both addresses see that they are yours.
      </p>
      <button type="button" className="act act--sm act--quiet" onClick={() => onUse(there.name)}>
        Use @{there.name} here too
      </button>
    </>
  );
}
