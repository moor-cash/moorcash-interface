import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem } from './address';
import type { ChainId } from './market';

/** How wallets are written on one kind of chain, for a field that takes one. */
export type WalletWriting = {
  /** What is wrong with `text`, for the line under the field; null when it is a wallet. */
  problem: (text: string) => string | null;
  /** The one spelling of a wallet that is shown and sent. */
  spell: (text: string) => string;
  placeholder: string;
  tip: string;
  /** Everything `problem` can say, so the line keeps its height. */
  problems: string[];
};

const PRIVATE_INSTEAD =
  'It receives the tokens in public. To keep them private, use Send with a Moor address instead.';

const evm: WalletWriting = {
  problem: (text) => {
    const problem = evmAddressProblem(text);
    return problem && EVM_ADDRESS_HINT[problem];
  },
  spell: getAddress,
  placeholder: 'Any 0x address',
  tip: `Any 0x wallet. ${PRIVATE_INSTEAD}`,
  problems: Object.values(EVM_ADDRESS_HINT),
};

/** What a glance at the letters cannot say, the engine does: see `useRecipient` (swap/recipient.ts). */
export const SOLANA_ADDRESS_HINT = {
  format: 'A Solana address is 32 to 44 letters and digits.',
  notWallet: 'No wallet has this address. Look for a typo, and don’t use a token account.',
  program: 'This is the address of a token or a program, not of a wallet.',
};

const solana: WalletWriting = {
  problem: (text) =>
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) ? null : SOLANA_ADDRESS_HINT.format,
  spell: (text) => text,
  placeholder: 'Any Solana address',
  tip: `Any Solana wallet. ${PRIVATE_INSTEAD}`,
  problems: Object.values(SOLANA_ADDRESS_HINT),
};

export const walletWriting = (chain: ChainId): WalletWriting => (chain === 'solana' ? solana : evm);
