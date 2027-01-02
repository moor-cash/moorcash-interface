import type { Activity, ChainId } from './market';

/** Facts learned about an entry after the action ran: its hash, block, fees and who sent it. */
export type ActivityFacts = Partial<Omit<Activity, 'id' | 'chain' | 'scope'>>;

/**
 * The relayer that sent an action is known only in the browser that sent it; the chain scan never asks which
 * transactions are the user's. These facts are kept so the History drawer still shows them after a reload.
 */
const KEY = 'moor.activity-facts';
/** Enough for a long history; the oldest facts go first. */
const LIMIT = 300;
const KEPT = [
  // A payment to a wallet is a withdrawal onchain, whether it was made as one or as a send.
  'kind',
  'hash',
  'block',
  'sender',
  'relayed',
  'received',
  'moorFee',
  'relayerFee',
  'gas',
] as const;

type Saved = Record<string, ActivityFacts>;

/** Keyed by the entry's id, or by the transaction's hash while the scan has not given it an id. */
export const factsKey = (chain: ChainId, id: string) => `${chain}:${id}`;

/** One entry among those of every network: each network numbers its own from zero. */
export const entryKey = (a: Pick<Activity, 'chain' | 'id'>) => factsKey(a.chain, a.id);

/** The history entry of a withdrawal that waits at `account`, so finishing it can complete the entry. */
export const waitingEntryId = (account: string) => `waiting-${account.toLowerCase()}`;

const pick = (facts: ActivityFacts): ActivityFacts =>
  Object.fromEntries(KEPT.filter((k) => facts[k] !== undefined).map((k) => [k, facts[k]]));

const isAmount = (v: unknown) =>
  typeof v === 'object' && v !== null && typeof (v as { amount?: unknown }).amount === 'number';
const EXPECTED: Record<(typeof KEPT)[number], (v: unknown) => boolean> = {
  kind: (v) => typeof v === 'string',
  hash: (v) => typeof v === 'string',
  block: Number.isFinite,
  sender: (v) => typeof v === 'string',
  relayed: (v) => typeof v === 'boolean',
  received: isAmount,
  moorFee: isAmount,
  relayerFee: isAmount,
  gas: isAmount,
};
/** A fact of the wrong kind would break the list at every visit from then on. */
const sound = (facts: ActivityFacts): ActivityFacts =>
  Object.fromEntries(KEPT.filter((k) => EXPECTED[k](facts[k])).map((k) => [k, facts[k]]));

/** Storage can be blocked or hold something else under the key; then nothing is restored. */
export function loadFacts(): Map<string, ActivityFacts> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return new Map();
    return new Map(
      Object.entries(saved as Saved)
        .filter(([, v]) => !!v && typeof v === 'object')
        .map(([k, v]) => [k, sound(v)]),
    );
  } catch {
    return new Map();
  }
}

export function saveFacts(all: ReadonlyMap<string, ActivityFacts>) {
  const kept = [...all].slice(-LIMIT).map(([k, v]) => [k, pick(v)] as const);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage blocked or full: the facts last for this visit only.
  }
}

/**
 * Saved facts for an entry the chain scan found, unless they belong to another transaction: a restarted local chain
 * reuses the same leaf positions, so the same id can name a new transaction.
 */
export function factsFor(
  facts: ActivityFacts | undefined,
  onchain: { hash?: string | undefined; block: number },
): ActivityFacts | undefined {
  if (!facts) return undefined;
  if (onchain.hash && facts.hash) {
    return onchain.hash.toLowerCase() === facts.hash.toLowerCase() ? facts : undefined;
  }
  return facts.block === undefined || facts.block === onchain.block ? facts : undefined;
}

/**
 * The recorded entries with the scan's deposits and withdrawals put in, and its other entries on `chain` taken out for
 * the caller to list anew. One recorded a moment ago gives way to the scan's own but lends it its id, so a row or
 * detail on screen stays the same one.
 */
export function withTransfers(list: Activity[], transfers: Activity[], chain: ChainId): Activity[] {
  const here = list.filter((a) => a.chain === chain);
  const idOf = (t: Activity) => here.find((a) => a.hash && a.hash === t.hash)?.id ?? t.id;
  const found = transfers.map((t) => ({ ...t, id: idOf(t) }));
  const ids = new Set(found.map((t) => t.id));
  const relisted = (a: Activity) =>
    a.chain === chain && (/^(sent|recv|swap|move)-/.test(a.id) || ids.has(a.id));
  return [...found, ...list.filter((a) => !relisted(a))];
}

/**
 * The list with an action that just ran put on top. When the scan was quicker and lists the same transaction already,
 * its row stays and only takes the id, so one action never shows twice.
 */
export function withRecorded(list: Activity[], entry: Activity): Activity[] {
  const known = list.findIndex(
    (a) => !!a.hash && a.hash === entry.hash && a.chain === entry.chain && a.kind === entry.kind,
  );
  if (known < 0) return [entry, ...list];
  return list.map((a, i) => (i === known ? { ...a, id: entry.id } : a));
}
