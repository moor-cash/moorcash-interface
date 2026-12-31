import type { UsernameRecord } from '@moor/shielded/username';
import { useEffect, useState, useSyncExternalStore } from 'react';

import type { LocalPool } from '../private/localPool';
import type { ChainId } from './market';
import { NETWORKS } from './onchain';

/**
 * Optional usernames for Moor addresses (ADR-0059). The whole list of a chain is read and searched here, so no request
 * says whose address is being looked up, and each name's signature is checked against the address before it is shown.
 * A payment always follows the address; the name only helps a person check it.
 */

/** Unset, the app has no usernames and shows nothing about them. */
const server = () => (import.meta.env.VITE_MOOR_NAMES_URL ?? '').replace(/\/+$/, '');
export const usernamesOn = () => server() !== '';

const FRESH_MS = 5 * 60_000;
export const RETRY_MS = 10_000;
const READ_TIMEOUT_MS = 6_000;
const WRITE_TIMEOUT_MS = 15_000;

export type NameList =
  | { status: 'loading' | 'failed' }
  | {
      status: 'ready';
      records: UsernameRecord[];
      /** Whether new names are taken at the moment. */
      open: boolean;
      /** The computing a sign-up asks for, in bits. */
      work: number;
    };

const LOADING: NameList = { status: 'loading' };
const lists = new Map<ChainId, { list: NameList; at: number }>();
const reading = new Map<ChainId, Promise<void>>();
const listeners = new Set<() => void>();

/** The names set in this visit. The list can come from a copy some minutes old, which would not have them yet. */
const justSet = new Map<string, { chain: ChainId; record: UsernameRecord; until: number }>();

function show(chain: ChainId, list: NameList) {
  lists.set(chain, { list, at: Date.now() });
  listeners.forEach((l) => l());
}

function withMine(chain: ChainId, records: UsernameRecord[]): UsernameRecord[] {
  const mine = [...justSet.values()].filter((c) => c.chain === chain && c.until > Date.now());
  const tags = new Set(mine.map((c) => c.record.tag));
  return [...records.filter((r) => !tags.has(r.tag)), ...mine.map((c) => c.record)];
}

function added(chain: ChainId, record: UsernameRecord) {
  justSet.set(record.tag, { chain, record, until: Date.now() + 2 * FRESH_MS });
  const known = lists.get(chain)?.list;
  if (known?.status === 'ready') show(chain, { ...known, records: withMine(chain, known.records) });
}

type Page = { names: [string, string, string][]; more: boolean; open: boolean; work: number };

const isPage = (v: unknown): v is Page => {
  const page = v as Partial<Page> | null;
  return (
    !!page &&
    Array.isArray(page.names) &&
    page.names.every(
      (n) => Array.isArray(n) && n.length === 3 && n.every((part) => typeof part === 'string'),
    ) &&
    typeof page.more === 'boolean' &&
    typeof page.open === 'boolean' &&
    typeof page.work === 'number'
  );
};

/** The server is asked for no more pages than this, whatever it answers. */
const MAX_PAGES = 200;

async function readAll(chain: ChainId): Promise<NameList> {
  const records: UsernameRecord[] = [];
  for (let n = 0; n < MAX_PAGES; n++) {
    const res = await fetch(`${server()}/v1/names/${NETWORKS[chain].chainId}?page=${n}`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      // Asks whether the copy the browser has is still right, and downloads it again only when it is not.
      cache: 'no-cache',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Usernames ${res.status}`);
    const page: unknown = await res.json();
    if (!isPage(page)) throw new Error('Unreadable list of usernames');
    records.push(...page.names.map(([name, tag, signature]) => ({ name, tag, signature })));
    if (!page.more)
      return {
        status: 'ready',
        records: withMine(chain, records),
        open: page.open,
        work: page.work,
      };
  }
  throw new Error('The list of usernames does not end');
}

/** Reads a chain's list unless the one here is recent. A list that could not be read again is not kept as current. */
export function readNames(chain: ChainId): Promise<void> {
  const known = lists.get(chain);
  const age = Date.now() - (known?.at ?? 0);
  if (known?.list.status === 'ready' && age < FRESH_MS) return Promise.resolve();
  const running = reading.get(chain);
  if (running) return running;
  // A form opened hours later waits for the new list; one that stays open keeps its own on screen meanwhile.
  if (known?.list.status === 'ready' && age > 2 * FRESH_MS) show(chain, LOADING);
  const run = readAll(chain)
    .catch((): NameList => ({ status: 'failed' }))
    .then((list) => {
      reading.delete(chain);
      show(chain, list);
    });
  reading.set(chain, run);
  return run;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** A chain's names, read again as they age, and every few seconds while the server does not answer. */
export function useNames(chain: ChainId, wanted = true): NameList {
  const list = useSyncExternalStore(subscribe, () => lists.get(chain)?.list ?? LOADING);
  useEffect(() => {
    if (!wanted || !usernamesOn()) return;
    let timer = 0;
    let gone = false;
    const read = () =>
      void readNames(chain).then(() => {
        if (gone) return;
        const ready = lists.get(chain)?.list.status === 'ready';
        timer = window.setTimeout(read, ready ? FRESH_MS : RETRY_MS);
      });
    read();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [chain, wanted]);
  return list;
}

export type AddressName =
  /** `off`: usernames are not in use here. `failed`: the list could not be read, which is not the same as `none`. */
  | { state: 'off' | 'loading' | 'failed' | 'none' | 'typo' | 'elsewhere' }
  | { state: 'named'; name: string };

const OFF: AddressName = { state: 'off' };
const WAIT: AddressName = { state: 'loading' };

async function look(list: NameList, chain: ChainId, address: string): Promise<AddressName> {
  const { addressKind, nameOf, refOf } = await import('./usernameCheck');
  const here = refOf(chain, NETWORKS[chain].chainId);
  const kind = addressKind(address, here);
  if (kind !== 'here') return { state: kind };
  if (list.status !== 'ready') return { state: list.status };
  const name = nameOf(list.records, address, here);
  return name ? { state: 'named', name } : { state: 'none' };
}

/** The name `address` carries on `chain`. The list is read as soon as the form asking for it opens. */
export function useAddressName(chain: ChainId, address: string | null, wanted = true): AddressName {
  const list = useNames(chain, wanted);
  const [found, setFound] = useState<{ key: string; name: AddressName } | null>(null);
  const key = `${chain} ${address}`;
  useEffect(() => {
    if (!address || !usernamesOn()) return;
    let gone = false;
    void look(list, chain, address)
      .catch((): AddressName => ({ state: 'failed' }))
      .then((name) => {
        if (!gone) setFound({ key: `${chain} ${address}`, name });
      });
    return () => {
      gone = true;
    };
  }, [list, chain, address]);
  if (!address || !usernamesOn()) return OFF;
  return found?.key === key ? found.name : WAIT;
}

/** The server's reasons for turning a request down, plus `silent` when it gave no answer. */
export type Refusal =
  | 'invalid'
  | 'reserved'
  | 'taken'
  | 'named'
  | 'work'
  | 'signature'
  | 'closed'
  | 'busy'
  | 'missing'
  | 'origin'
  | 'failed'
  | 'silent';

export class NameRefused extends Error {
  constructor(readonly code: Refusal) {
    super(code);
  }
}

async function ask(path: string, body?: object): Promise<unknown> {
  let answer: unknown;
  let ok: boolean;
  try {
    const res = await fetch(`${server()}${path}`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(body ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS),
      ...(body && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    ok = res.ok;
    answer = await res.json();
  } catch {
    throw new NameRefused('silent');
  }
  if (ok) return answer;
  const { error } = (answer ?? {}) as { error?: unknown };
  throw new NameRefused(typeof error === 'string' ? (error as Refusal) : 'failed');
}

/** Whether nobody has the name, or one that reads like it. The server decides again when the name is set. */
export async function isNameFree(name: string): Promise<boolean> {
  const answer = (await ask(`/v1/free/${encodeURIComponent(name)}`)) as { free?: unknown };
  return answer.free === true;
}

type Signer = Pick<LocalPool, 'chain' | 'mainAddress' | 'signUsername' | 'confirmKeys'>;

/** Sets a name on this account's Moor address, for good; `from` is its pool on another chain, where the name is set already. */
export async function setUsername(
  pool: Signer,
  name: string,
  bits: number,
  from?: Signer,
): Promise<void> {
  // A name is for good and invites payments, so the wallet has to be able to open this address again.
  await pool.confirmKeys();
  const address = pool.mainAddress;
  const { workFor, tagOf } = await import('./usernameCheck');
  const work = await workFor(name, address, bits);
  const signature = pool.signUsername({ action: 'claim', name });
  await ask('/v1/claim', {
    name,
    address,
    signature,
    work,
    ...(from && {
      from: from.mainAddress,
      fromSignature: from.signUsername({ action: 'add', name, newAddress: address }),
    }),
  });
  added(pool.chain, { name, tag: tagOf(address), signature });
}
