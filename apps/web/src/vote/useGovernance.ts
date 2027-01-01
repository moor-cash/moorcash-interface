import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAddress, type Address, type Hex } from 'viem';

import {
  GOVERNANCE,
  govRpc,
  hasCode,
  readAccount,
  readGovernance,
  share,
  type AccountGov,
  type GovStatus,
  type LiveGov,
  type ProposalData,
} from '../lib/governance';
import * as tx from '../lib/governanceTx';
import { keepAsking } from '../lib/keepAsking';
import { draftGov, pendingOf } from './pending';
import { useSession } from '../lib/session';

const REFRESH_MS = 30_000;

export type Stage = tx.TxStage;
export type OnStage = (s: Stage) => void;

/**
 * What the vote screens can do. The page passes the real wallet-backed set; tests pass their own, so no component
 * ever reaches a wallet or the network on its own.
 */
export type GovActions = {
  approve: (amount: bigint, onStage: OnStage) => Promise<void>;
  lock: (amount: bigint, onStage: OnStage) => Promise<void>;
  unlock: (token: Address, amount: bigint, onStage: OnStage) => Promise<void>;
  /** An empty comment sends a plain vote. */
  vote: (id: bigint, support: boolean, comment: string, onStage: OnStage) => Promise<void>;
  execute: (p: ProposalData, onStage: OnStage) => Promise<void>;
  propose: (
    targets: Address[],
    calldatas: Hex[],
    description: string,
    onStage: OnStage,
  ) => Promise<bigint>;
};

/** True when contract code exists at the address; used by the propose form, with or without a wallet. */
export type CodeCheck = (a: Address) => Promise<boolean>;

export const proposalThreshold = (live: LiveGov) =>
  share(live.token.totalSupply, live.parameters.proposalThresholdBps);

/** Reads Governance now, every 30 seconds after, and again whenever `reload` is called (after each transaction). */
export function useGovernance() {
  const { evmAddress, walletProvider, settings } = useSession();
  const [status, setStatus] = useState<GovStatus>(() =>
    GOVERNANCE ? { kind: 'loading' } : { kind: 'off' },
  );
  const [known, setKnown] = useState<{ of: Address; account: AccountGov } | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const rpcUrl = useRef<string | null>(null);

  useEffect(() => {
    const config = GOVERNANCE;
    if (!config) return;
    let live = true;
    const read = async () => {
      try {
        const url = await govRpc(config, settings.rpc);
        rpcUrl.current = url;
        const next = await readGovernance(config, url);
        if (live) setStatus(next);
      } catch {
        // A failed refresh keeps the last good read on screen; only a first read that fails shows the error.
        if (live)
          setStatus((s) =>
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
    if (status.kind !== 'live' || !me || !url) return;
    let live = true;
    void keepAsking(() => readAccount(status, url, me), { wanted: () => live }).then(
      (account) => live && account && setKnown({ of: me, account }),
    );
    return () => {
      live = false;
    };
  }, [status, me]);
  // What was read last stays while a later read fails: a form over the page goes away with it.
  const account = status.kind === 'live' && known && known.of === me ? known.account : null;

  const actions = useMemo((): GovActions | null => {
    const config = GOVERNANCE;
    if (!config || status.kind !== 'live' || !walletProvider || !me) return null;
    const ctx = (): tx.TxContext => ({
      config,
      provider: walletProvider,
      account: me,
      rpcUrl: rpcUrl.current ?? '',
      token: status.token,
      threshold: proposalThreshold(status),
    });
    const after = async <T>(p: Promise<T>) => {
      const out = await p;
      reload();
      return out;
    };
    return {
      approve: (amount, onStage) => after(tx.approveLock(ctx(), amount, onStage)).then(() => {}),
      lock: (amount, onStage) => after(tx.lock(ctx(), amount, onStage)).then(() => {}),
      unlock: (token, amount, onStage) =>
        after(tx.unlock(ctx(), token, amount, onStage)).then(() => {}),
      vote: (id, support, comment, onStage) =>
        after(tx.castVote(ctx(), id, support, comment, onStage)).then(() => {}),
      execute: (p, onStage) =>
        after(tx.execute(ctx(), p.id, p.targets, p.calldatas, onStage)).then(() => {}),
      propose: (targets, calldatas, description, onStage) =>
        after(tx.propose(ctx(), targets, calldatas, description, onStage)),
    };
  }, [status, walletProvider, me, reload]);

  const codeCheck = useCallback<CodeCheck>(
    async (a) => {
      // Before Governance exists a draft is still checked against the chain it will govern.
      const config = GOVERNANCE ?? draftGov(pendingOf({ kind: 'off' })).config;
      return hasCode(config, rpcUrl.current ?? (await govRpc(config, settings.rpc)), a);
    },
    [settings.rpc],
  );

  return { status, account, actions, reload, codeCheck };
}
