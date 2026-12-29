import { useContext, useState } from 'react';

import { useSession } from '../lib/session';
import { OpenConnect } from '../swap/connect';
import { useConnectSolana } from './ConnectSolana';
import { ConnectWallet } from './ConnectWallet';

/** Adds an EVM wallet beside the Solana one a private balance belongs to. Render `dialog` in the page. */
export function useConnectEvm() {
  const [listing, setListing] = useState(false);
  return {
    open: () => setListing(true),
    dialog: <ConnectWallet open={listing} onClose={() => setListing(false)} beside />,
  };
}

/**
 * The wallet that pays when an action is `needed` to come from one: a deposit, and whatever no relayer sends. A person
 * may have connected none of the right kind: on Solana only a Solana wallet can pay, elsewhere only an EVM one. The
 * form's button then connects it first. Render `dialog` in the page.
 */
export function usePayingWallet(needed: boolean) {
  const { chain, connected, payer } = useSession();
  const solana = useConnectSolana();
  const evm = useConnectEvm();
  const { open, dialog } = chain === 'solana' ? solana : evm;
  return {
    missing: needed && connected && !payer,
    label: chain === 'solana' ? 'Connect a Solana wallet' : 'Connect an EVM wallet',
    open,
    dialog,
  };
}

/**
 * The EVM wallet, for a page about a contract on an EVM chain: voting and the relayer registry. Beside a Solana wallet
 * it is one more wallet; for a person with none it is the usual way in. Render `dialog` in the page.
 */
export function useEvmWallet() {
  const { connected, solanaOwns, evmAddress } = useSession();
  const openConnect = useContext(OpenConnect) ?? (() => {});
  const { open, dialog } = useConnectEvm();
  return { connected: !!evmAddress, connect: connected && solanaOwns ? open : openConnect, dialog };
}
