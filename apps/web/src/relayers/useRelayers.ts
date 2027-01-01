import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAddress, type Address } from 'viem';

import { keepAsking } from '../lib/keepAsking';
import { rpcFor } from '../lib/onchain';
import { fetchFees, type FeeDoc } from '../lib/registry';
import {
  RELAYER_REGISTRY,
  readRegistry,
  readRelayerAccount,
  type RegistryState,
  type RelayerAccount,
} from '../lib/relayers';
import * as tx from '../lib/relayersTx';
import { useSession } from '../lib/session';
import type { TxStage } from '../lib/walletTx';

const REFRESH_MS = 30_000;

export type OnStage = (s: TxStage) => void;

/**
 * What the relayer screens can do. The page passes the real wallet-backed set; tests pass their own, so no component
 * ever reaches a wallet or the network on its own.
 */
export type RelayerActions = {
  approve: (amount: bigint, onStage: OnStage) => Promise<void>;
  register: (url: string, amount: bigint, onStage: OnStage) => Promise<void>;
  stake: (amount: bigint, onStage: OnStage) => Promise<void>;
  setUrl: (url: string, onStage: OnStage) => Promise<void>;
  requestUnstake: (amount: bigint, onStage: OnStage) => Promise<void>;
  cancelUnstake: (onStage: OnStage) => Promise<void>;
  withdraw: (onStage: OnStage) => Promise<void>;
};

/** Asks a relayer URL for its fee list, the same request the app makes before offering it. */
export type FeeProbe = (url: string) => Promise<FeeDoc | null>;

export const probeFees: FeeProbe = (url) => fetchFees(url, RELAYER_REGISTRY?.chain === 'local');

/** Reads the registry now, every 30 seconds after, and again whenever `reload` is called (after each transaction). */
export function useRelayers() {
  const { evmAddress, walletProvider, settings } = useSession();
  const [state, setState] = useState<RegistryState>(() =>
    RELAYER_REGISTRY ? { kind: 'loading' } : { kind: 'off' },
  );
  const [known, setKnown] = useState<{ of: Address; account: RelayerAccount } | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const rpcUrl = useRef<string | null>(null);

  useEffect(() => {
    const config = RELAYER_REGISTRY;
    if (!config) return;
    let live = true;
    const read = async () => {
      try {
        const url = await rpcFor(config.chain, settings.rpc || undefined);
        rpcUrl.current = url;
        const next = await readRegistry(config, url);
        if (live) setState({ kind: 'live', ...next });
      } catch {
        // A failed refresh keeps the last good read on screen; only a first read that fails shows the error.
        if (live)
          setState((s) =>
            s.kind === 'loading' || s.kind === 'error'
              ? { kind: 'error', customRpc: !!settings.rpc }
              : s,
          );
      }
    };
    void read();
    const t = setInterval(() => void read(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [settings.rpc, tick]);

  const me = evmAddress ? getAddress(evmAddress) : null;
  useEffect(() => {
    const url = rpcUrl.current;
    if (state.kind !== 'live' || !me || !url) return;
    let live = true;
    void keepAsking(() => readRelayerAccount(state, url, me), { wanted: () => live }).then(
      (account) => live && account && setKnown({ of: me, account }),
    );
    return () => {
      live = false;
    };
  }, [state, me]);
  // What was read last stays while a later read fails: a form over the page goes away with it.
  const account = state.kind === 'live' && known && known.of === me ? known.account : null;

  const actions = useMemo((): RelayerActions | null => {
    const config = RELAYER_REGISTRY;
    if (!config || state.kind !== 'live' || !walletProvider || !me) return null;
    const ctx = (): tx.RelayerTxContext => ({
      config,
      provider: walletProvider,
      account: me,
      rpcUrl: rpcUrl.current ?? '',
      token: state.rules.token,
    });
    const after = async (p: Promise<unknown>) => {
      await p;
      reload();
    };
    return {
      approve: (amount, s) => after(tx.approveStake(ctx(), amount, s)),
      register: (url, amount, s) => after(tx.register(ctx(), url, amount, s)),
      stake: (amount, s) => after(tx.addStake(ctx(), amount, s)),
      setUrl: (url, s) => after(tx.setUrl(ctx(), url, s)),
      requestUnstake: (amount, s) => after(tx.requestUnstake(ctx(), amount, s)),
      cancelUnstake: (s) => after(tx.cancelUnstake(ctx(), s)),
      withdraw: (s) => after(tx.withdraw(ctx(), s)),
    };
  }, [state, walletProvider, me, reload]);

  return { state, account, actions, reload };
}
