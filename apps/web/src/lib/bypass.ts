/**
 * Relayers seen sending a relayed transaction straight to the Pool instead of through the registry's relay router,
 * which skips the stake burn (ADR-0043 F3). The app stops offering them on this device. Kept in localStorage, so it
 * survives a reload; it holds only public relayer addresses.
 */
const KEY = 'moor.bypassingRelayers';

const read = (): Set<string> => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return new Set(
      Array.isArray(list) ? list.filter((a): a is string => typeof a === 'string') : [],
    );
  } catch {
    return new Set();
  }
};

let bypassing = read();

export const isBypassing = (address: string) => bypassing.has(address.toLowerCase());

export function markBypassing(address: string) {
  bypassing = new Set([...bypassing, address.toLowerCase()]);
  try {
    localStorage.setItem(KEY, JSON.stringify([...bypassing]));
  } catch {
    // Storage blocked: the relayer is skipped for this visit only.
  }
}

/** Whether a relayed transaction went through the router; true when the chain has none to go through. */
export const wentThroughRouter = (to: string | null | undefined, router: string | null) =>
  router === null || (!!to && to.toLowerCase() === router.toLowerCase());

/**
 * The contract a relayed transaction has to go through: the chain's relay router, except for a swap to Solana, whose own
 * contract also pays the relayer (ADR-0058). Null when the chain has neither, and for a swap to another chain: its
 * one-time account pays the relayer, and no relayer can send that through the router (ADR-0072).
 */
export const relayedThrough = (
  tx: { solanaOrder?: { orders: { address: string } }; run?: unknown },
  router: string | null | undefined,
): string | null => (tx.run ? null : (tx.solanaOrder?.orders.address ?? router ?? null));
