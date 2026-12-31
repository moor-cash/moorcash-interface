import {
  TREE_HEAD_BYTES,
  advance,
  fromBase58,
  legacyMessage,
  readTree,
  signedTransaction,
  solanaRpc,
} from '@moor/shielded/solana';

import { HASHES, keep } from './keep';
import { keyOf } from './key';

interface Env {
  /** Nodes of the network, the first one first, with commas between them. */
  NODES: string;
  PROGRAM: string;
  TREE: string;
  /** A secret: the key of the wallet that pays, as Solana's own tools write it. It holds only what fees take. */
  KEEPER_KEY?: string;
}

/** The most one transaction may use, which is about what eight hashes take. */
const UNITS = 1_400_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** There is no way in from outside: this Worker has no address and only its clock starts it. */
export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.KEEPER_KEY || !env.PROGRAM) return;
    const key = await keyOf(env.KEEPER_KEY);
    const rpc = solanaRpc(env.NODES.split(','));
    const [program, tree] = [fromBase58(env.PROGRAM), fromBase58(env.TREE)];
    const step = advance({ ref: { program, tree } }, HASHES);

    await keep({
      sleep,
      read: async () => {
        const account = await rpc.account(tree, { offset: 0, length: TREE_HEAD_BYTES });
        if (!account || account.owner !== program)
          throw new Error('the node does not have the tree');
        return readTree(account.data);
      },
      send: async (count) => {
        const { blockhash } = await rpc.blockhash();
        await Promise.all(
          Array.from({ length: count }, async (_, i) => {
            // Two payments alike within one block count as one, so each asks for a unit less than the one before.
            const message = legacyMessage({
              payer: key.address,
              instructions: [step],
              blockhash,
              limits: { units: UNITS - i },
            });
            await rpc
              .send(signedTransaction(message, [await key.sign(message)]))
              .catch(() => undefined);
          }),
        );
      },
    });
  },
};
