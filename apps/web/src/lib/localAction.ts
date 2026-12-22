import { useState } from 'react';
import { useSession, type ActivityFacts, type NewActivity } from './session';
import { chainOf, paid, relayerOf, type ChainId } from './market';
import type { Relay, RelayerPart } from '../swap/privacy';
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
  const { localPool, syncLocal, refreshBalance, record, annotate, notify, walletAddress } =
    useSession();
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
    // The last transaction's facts; a missing receipt only leaves the block and gas out.
    const receipt = await localPool.receipt(result.txHash).catch(() => null);
    if (receipt && !localPool.hasScanned(receipt.block))
      notify('The new balance shows in about a minute.');
    const scanned = scannedPast(localPool, syncLocal, receipt?.block);
    // Nothing waits on this: the action is done, and the balance catches up on its own.
    scanned.catch(() => undefined);
    if (!entry) return;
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
      if (result.waiting)
        record({ ...sent, ...entry, status: 'Pending' }, waitingEntryId(result.waiting));
      else record({ ...sent, ...entry });
      return;
    }
    const { engine, facts, fallback } = entry;
    scanned
      .then(() => {
        const id = engine(localPool);
        if (id && id !== before) annotate(localPool.chain, id, { ...sent, ...facts });
        else if (fallback) record({ ...sent, ...facts, ...fallback });
      })
      .catch(() => undefined);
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

const RESCAN_MS = 3_000;
/** Failed scans in a row before giving up: an RPC that is down, or a private balance locked in the meantime. */
const RESCAN_TRIES = 5;

/** Scans until `block` is in, which on a chain read behind its head is a while after the transaction landed. */
async function scannedPast(pool: LocalPool, sync: () => Promise<number>, block?: number) {
  let failures = 0;
  while (block !== undefined && !pool.hasScanned(block)) {
    await new Promise((resolve) => setTimeout(resolve, RESCAN_MS));
    try {
      await sync();
      failures = 0;
    } catch (e) {
      failures += 1;
      if (failures === RESCAN_TRIES) throw e;
    }
  }
}

/** The history entry of a withdrawal that waits at `account`, so finishing it can complete the entry. */
export const waitingEntryId = (account: string) => `waiting-${account.toLowerCase()}`;

/** The relayer fees an action pays, for its history entry; nothing when the wallet sends it. */
export const relayerFeeFacts = (relay: Relay, part: RelayerPart): ActivityFacts =>
  relay.relay === 'network' ? { relayerFee: paid(part.amount, part.token) } : {};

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
