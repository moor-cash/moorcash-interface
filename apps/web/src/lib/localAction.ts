import { useState } from 'react';
import { useSession, type ActivityFacts, type NewActivity } from './session';
import { chainOf, paid, relayerOf, type ChainId } from './market';
import { swapRelayFees } from './split';
import type { Relay } from '../swap/privacy';
import type { Done, LocalPool, LocalRelay, LocalToken } from '../private/localPool';

/** A relayer charging more than the fee the user accepted, waiting for a yes or no (RelayClient's confirmFeeIncrease). */
export type FeeAsk = {
  previousFee: number;
  newFee: number;
  relayer: string;
  answer: (yes: boolean) => void;
};

/** An action the engine's own history lists (a private send, a swap): facts go onto the entry it finds there. */
export type EngineEntry = {
  /** The engine history id of the action just run, read after the sync. */
  engine: (pool: LocalPool) => string | undefined;
  facts: ActivityFacts;
  /** Recorded instead when the engine lists nothing new, as with a send to one's own Moor address. */
  fallback?: NewActivity;
};

/**
 * Runs one real action on the local chain's pool: proves and sends it, syncs the private and wallet balances, then
 * records it.
 */
export function useLocalAction() {
  const { localPool, syncLocal, refreshBalance, record, annotate, walletAddress } = useSession();
  const [done, setDone] = useState<Done | null>(null);
  const [feeAsk, setFeeAsk] = useState<FeeAsk | null>(null);
  /** `entry` null records nothing; the engine's history still shows what it can read of the action. */
  const run = async (
    act: (pool: LocalPool) => Promise<Done>,
    entry: NewActivity | EngineEntry | null,
  ) => {
    if (!localPool) throw new Error('Open your private balance first.');
    // A send to one's own Moor address is change to the engine and adds no history entry, so the newest one is
    // only this action's when it changed.
    const before = entry && 'engine' in entry ? entry.engine(localPool) : undefined;
    const result = await act(localPool);
    setDone(result);
    await syncLocal();
    refreshBalance();
    if (!entry) return;
    // The last transaction's facts; a missing receipt only leaves the block and gas out.
    const receipt = await localPool.receipt(result.txHash).catch(() => null);
    const sent: ActivityFacts = {
      hash: result.txHash,
      relayed: result.relayer !== null,
      sender: result.relayer ?? walletAddress,
      ...(receipt && {
        block: receipt.block,
        gas: paid(receipt.gas, chainOf(localPool.chain).native),
      }),
    };
    if (!('engine' in entry)) {
      record({ ...sent, ...entry });
      return;
    }
    const id = entry.engine(localPool);
    if (id && id !== before) annotate(localPool.chain, id, { ...sent, ...entry.facts });
    else if (entry.fallback) record({ ...sent, ...entry.facts, ...entry.fallback });
  };
  /** The relayers to try for one action, as the review drew them; null sends it from the wallet. */
  const relayFor = (relay: Relay): LocalRelay | null => {
    if (relay.relay !== 'network') return null;
    const order =
      relay.order ??
      [relayerOf(relay.chain, relay.relayerId, relay.native)].filter((r) => r !== null);
    // The relayer list can empty while the review is open; sending from the wallet then would skip its consent step.
    if (order.length === 0) throw new Error('No relayer can send this now. Nothing was sent.');
    return {
      order: order.map((r) => ({ address: r.id })),
      confirmFeeIncrease: (increase) =>
        new Promise<boolean>((resolve) => {
          setFeeAsk({
            ...increase,
            answer: (yes) => {
              setFeeAsk(null);
              resolve(yes);
            },
          });
        }),
    };
  };
  return {
    pool: localPool,
    run,
    relayFor,
    feeAsk,
    /** The relayer that sent the last action, as "Sent by relayer 0x9965…a4dc"; empty when the wallet sent it. */
    sentBy: done?.relayer ? sentByText(done.relayer) : '',
    /** @deprecated Always empty: result lines no longer carry the proving time. Drop it from callers. */
    proofNote: '',
  };
}

/** The relayer fees an action pays, for its history entry; nothing when the wallet sends it. */
export const relayerFeeFacts = (relay: Relay, transactions: number): ActivityFacts =>
  relay.relay === 'network'
    ? { relayerFee: paid(swapRelayFees(relay.fee, transactions), relay.native) }
    : {};

export const sentByText = (relayer: string) =>
  `Sent by relayer ${relayer.slice(0, 6)}…${relayer.slice(-4)}`;

/** The engine names tokens as the app does: 'ETH', a listed symbol or an added token's label. */
export const localToken = (s: string): LocalToken => s;

/** The Moor address prefix on a chain: the test prefix on the local chain, `moor` on a main network. */
export const moorPrefix = (chain: ChainId) => (chain === 'local' ? 'moort1' : 'moor1');

/** A quick shape check for a Moor address on `chain`; the engine checks the rest, the chain id included. */
export const moorAddressCheck = (chain: ChainId) => {
  const prefix = moorPrefix(chain);
  return (a: string) => {
    const text = a.trim();
    return text.startsWith(prefix) && /^[02-9ac-hj-np-z]{20,}$/.test(text.slice(prefix.length));
  };
};
