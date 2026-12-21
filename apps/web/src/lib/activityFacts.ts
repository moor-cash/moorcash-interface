import type { Activity, ChainId } from './market';

/** Facts learned about an entry after the action ran: its hash, block, fees and who sent it. */
export type ActivityFacts = Partial<Omit<Activity, 'id' | 'chain' | 'kind' | 'scope'>>;

/**
 * The relayer that sent an action is known only in the browser that sent it; the chain scan never asks which
 * transactions are the user's. These facts are kept so the History drawer still shows them after a reload.
 */
const KEY = 'moor.activity-facts';
/** Enough for a long history; the oldest facts go first. */
const LIMIT = 300;
const KEPT = ['hash', 'block', 'sender', 'relayed', 'moorFee', 'relayerFee', 'gas'] as const;

type Saved = Record<string, ActivityFacts>;

export const factsKey = (chain: ChainId, id: string) => `${chain}:${id}`;

const pick = (facts: ActivityFacts): ActivityFacts =>
  Object.fromEntries(KEPT.filter((k) => facts[k] !== undefined).map((k) => [k, facts[k]]));

/** Storage can be blocked or hold something else under the key; then nothing is restored. */
export function loadFacts(): Map<string, ActivityFacts> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return new Map();
    return new Map(Object.entries(saved as Saved).filter(([, v]) => !!v && typeof v === 'object'));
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
