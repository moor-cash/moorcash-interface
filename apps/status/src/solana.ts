import { FRESH_MS, ask, firstThatWorks, rpc } from './ask';
import type { Part, Result } from './parts';

export interface SolanaSettings {
  /** The nodes the app asks, in its order (apps/web/src/lib/solanaChain.ts). */
  nodes: string[];
  relayer: string;
  program: string;
  tree: string;
  /** Who pays for Moor's transactions there. Both are filled up by hand. */
  wallets: { relayer: string; keeper: string };
}

/** Moor's pool on Solana. */
export const SOLANA: SolanaSettings = {
  nodes: [
    'https://solana-rpc.publicnode.com',
    'https://solana-rpc.blockreq.com/v1/rpc/public',
    'https://solana.api.pocket.network',
  ],
  relayer: 'https://solana-relay.moor.cash',
  program: '9zNEdxZpHtnZeiQs8RqcN4DGjZmKVthP8kvXYW2pprJq',
  tree: 'Grt6d2aHz627UYswL9nppnuXsdnaYyz1x3kttNAEhAhC',
  wallets: {
    relayer: '6Ns1Pq6GotyGd7DGQ1qUD8CPUiHjf7hBWmTgtteZ2vK3',
    keeper: 'EhXdQKW497x2m4SQyV6vgpDVMpJG2t38TseyxDhYH9oa',
  },
};

/** The account every node keeps the time of its newest block in, and where in it. */
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const CLOCK_BYTES = 40;
const UNIX_TIME_AT = 32;

/** Where in the tree's account its two counts are (`readTree` in packages/shielded). */
const TREE_HEAD_BYTES = 112;
const INSERTED_AT = 40;
const QUEUED_AT = 48;
/** The pool takes no swaps with more notes waiting than this, and nothing at all with twice as many. */
const HALF_FULL = 512n;

/** In lamports. About a thousand payments of the relayer, and as many rounds of the keeper, are left at this point. */
const LOW = { relayer: 100_000_000, keeper: 10_000_000 };

interface Account {
  data: [string, string];
  owner: string;
  lamports: number;
}

async function account(node: string, address: string, length: number): Promise<Account | null> {
  const encoding = { encoding: 'base64', dataSlice: { offset: 0, length } };
  const result = (await rpc(node, 'getAccountInfo', [address, encoding])) as
    { value: Account | null } | undefined;
  if (!result) throw new Error(`${node} did not say`);
  return result.value;
}

const view = ({ data: [text] }: Account) =>
  new DataView(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)).buffer);

async function followsSolana(node: string) {
  const clock = await account(node, CLOCK, CLOCK_BYTES);
  const seconds = clock && view(clock).getBigInt64(UNIX_TIME_AT, true);
  return seconds !== null && Date.now() - Number(seconds) * 1000 < FRESH_MS;
}

/** What the first node that knows gives. Null when none does: silence of the nodes is a part of its own. */
async function firstAnswer<T>(nodes: string[], read: (node: string) => Promise<T | null>) {
  for (const node of nodes) {
    const answer = await read(node).catch(() => null);
    if (answer !== null) return answer;
  }
  return null;
}

const upIf = (works: boolean): Result => (works ? 'up' : 'down');

export function solanaParts(settings: SolanaSettings): { seen: Part[]; unseen: Part[] } {
  const { nodes, relayer, program, tree, wallets } = settings;
  if (!tree) return { seen: [], unseen: [] };

  const wallet = (whose: keyof typeof LOW, name: string): Part => ({
    id: `solana-${whose}-wallet`,
    name,
    check: () =>
      firstAnswer(nodes, async (node) =>
        upIf(((await account(node, wallets[whose], 0))?.lamports ?? 0) >= LOW[whose]),
      ),
  });

  return {
    seen: [
      { id: 'solana', name: 'Solana nodes', check: () => firstThatWorks(nodes, followsSolana) },
    ],
    unseen: [
      {
        id: 'solana-relayer',
        name: 'Solana relayer',
        check: async () => {
          const { ready, paused } = (await (await ask(`${relayer}/health`)).json()) as {
            ready?: boolean;
            paused?: boolean;
          };
          return upIf(ready === true && !paused);
        },
      },
      {
        id: 'solana-tree',
        name: 'Solana pool: more than 512 notes wait, so swaps stop',
        check: () =>
          firstAnswer(nodes, async (node) => {
            const head = await account(node, tree, TREE_HEAD_BYTES);
            if (head?.owner !== program) return null;
            const counts = view(head);
            const waiting =
              counts.getBigUint64(QUEUED_AT, true) - counts.getBigUint64(INSERTED_AT, true);
            return upIf(waiting <= HALF_FULL);
          }),
      },
      wallet('relayer', 'Solana relayer wallet: below 0.1 SOL, fill it up'),
      wallet('keeper', 'Solana keeper wallet: below 0.01 SOL, fill it up'),
    ],
  };
}
