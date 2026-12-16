import { useTx as useWalletTx, type TxPhase } from '../components/chain/useTx';

export type { TxPhase };

const VOTE_FAILED = 'The proposal’s change failed onchain, so nothing ran.';

/** A wallet transaction on the vote pages, with their words for an unexplained failure. */
export const useTx = () => useWalletTx(VOTE_FAILED);
