import type { OwnedNote, Scanner, ViewingKeys } from '@moor/shielded';
import { waitingMoney } from '@moor/shielded/solana';
import type { SolanaSource, WaitingMoney } from '@moor/shielded/solana';

const NOTHING: WaitingMoney = { change: new Map(), spent: new Set(), incoming: [] };

/**
 * A scan together with the transactions that wait for a root. They have happened, so they count in the figures from the
 * moment the network has them; their notes cannot be spent yet, so only the scan's own are handed out. What it tells
 * changes once a scan is through and never in the middle of one.
 */
export function countAhead(
  scanner: Scanner,
  source: SolanaSource,
  account: { keys: ViewingKeys; domain: bigint; mainDiversifier: Uint8Array },
) {
  let waiting = NOTHING;
  let lastSlot = -1n;
  let read = '';
  let changes = 0;
  const effectOf = ({ change, spent }: WaitingMoney) => [...change, ...spent].join();

  const count = () => {
    const all = source.transactions();
    lastSlot = all.at(-1)?.slot ?? -1n;
    const ahead = all.filter(({ slot }) => slot >= scanner.next);
    const now = [scanner.changes, ...ahead.map((t) => t.signature)].join();
    if (now === read) return;
    read = now;
    const before = effectOf(waiting);
    waiting = ahead.length ? waitingMoney(ahead, { ...account, notes: scanner.notes() }) : NOTHING;
    if (effectOf(waiting) !== before) changes += 1;
  };
  count();

  return {
    get tree() {
      return scanner.tree;
    },
    get changes() {
      return scanner.changes + changes;
    },
    sync: async () => {
      const result = await scanner.sync();
      count();
      return result;
    },
    /** As the scan's, with what a waiting transaction has spent already counted as spent. */
    notes: (options: { includeSpent?: boolean } = {}): OwnedNote[] => {
      if (!waiting.spent.size) return scanner.notes(options);
      const notes = scanner
        .notes({ includeSpent: true })
        .map((n) => (waiting.spent.has(n.nullifier) ? { ...n, spent: true } : n));
      return options.includeSpent ? notes : notes.filter((n) => !n.spent);
    },
    balance: (assetId: bigint) => scanner.balance(assetId) + (waiting.change.get(assetId) ?? 0n),
    /** What others have paid and waits. */
    incoming: () => Promise.resolve([...waiting.incoming]),
    /** Whether a waiting transaction moved this asset, or any. */
    moves: (assetId?: bigint) =>
      assetId === undefined ? waiting.change.size > 0 : waiting.change.has(assetId),
    /** Whether the figures count what happened in `block`. */
    isCounted: (block: bigint) => scanner.next > block || lastSlot >= block,
  };
}
