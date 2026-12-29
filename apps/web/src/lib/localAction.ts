import { useEffect, useRef, useState } from 'react';
import { waitingEntryId } from './activityFacts';
import { busyWith } from './busy';
import { scannedPast, waitIsLong, waitText } from './catchUp';
import { LOCAL_CHAIN } from './localChain';
import { SOLANA_CHAIN } from './solanaChain';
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
 * Runs one real action on the local chain's pool: proves and sends it, and is done once it is on the chain. The private
 * and wallet balances and the history entry follow on their own.
 */
export function useLocalAction() {
  const { localPool, syncLocal, refreshBalance, record, annotate, notify, payer, expectArrival } =
    useSession();
  const [done, setDone] = useState<Done | null>(null);
  const [feeAsk, setFeeAsk] = useState<FeeAsk | null>(null);
  // Where the question goes unanswered because its form is gone, the answer is no: nobody agreed to pay more.
  const unanswered = useRef<((yes: boolean) => void) | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      unanswered.current?.(false);
    };
  }, []);
  /** `entry` null records nothing; the engine's history still shows what it can read of the action. */
  const run = async (
    act: (pool: LocalPool) => Promise<Done>,
    entry: NewActivity | EngineEntry | null,
  ) => {
    if (!localPool) throw new Error('Open your private balance first.');
    // A send to one's own Moor address is change to the engine and adds no history entry, so the newest one is
    // only this action's when it changed.
    const before = entry && 'engine' in entry ? entry.engine(localPool) : undefined;
    const result = await act(localPool).catch((e: unknown) => {
      // It can have gone through all the same, and then the balance on screen has to say so.
      void syncLocal().catch(() => 0);
      throw e;
    });
    setDone(result);
    void busyWith(readBack(localPool, result, entry, before)).catch(() => undefined);
  };
  /** Brings the balances and the history up to an action that went through. */
  const readBack = async (
    localPool: LocalPool,
    result: Done,
    entry: NewActivity | EngineEntry | null,
    before: string | undefined,
  ) => {
    // Sent already: a read that fails here must not make it look as if it was not. The scan below tries again.
    await syncLocal().catch(() => 0);
    refreshBalance();
    // The last transaction's facts; a missing receipt only leaves the block and gas out.
    const receipt = await localPool.receipt(result.txHash).catch(() => null);
    const landed = receipt?.block ?? (await localPool.head().catch(() => undefined));
    if (landed !== undefined && !localPool.hasScanned(landed)) {
      const deposited = entry && 'kind' in entry && entry.kind === 'Deposit';
      expectArrival({
        chain: localPool.chain,
        hash: result.txHash,
        block: landed,
        amount: deposited ? entry.amount.replace(/^\+/, '') : null,
      });
      // A deposit's own result line says it.
      if (!deposited && waitIsLong(localPool.chain))
        notify(`The new balance shows in ${waitText(localPool.chain)}.`);
    }
    const scanned = scannedPast(localPool, syncLocal, landed);
    // Nothing waits on this: the action is done, and the balance catches up on its own.
    scanned.catch(() => undefined);
    if (!entry) return;
    const sent: ActivityFacts = {
      hash: result.txHash,
      relayed: result.relayer !== null,
      sender: result.relayer ?? result.sender ?? payer,
      ...(receipt && {
        block: receipt.block,
        gas: paid(receipt.gas, chainOf(localPool.chain).native),
      }),
    };
    if (!('engine' in entry)) {
      if (result.waiting)
        record({ ...sent, ...entry, status: 'Pending' }, waitingEntryId(result.waiting));
      else record({ ...sent, ...entry });
      // The scan lists a deposit or withdrawal by its transaction, and after a reload that is the only record of it.
      const { kind, moorFee, relayerFee } = entry;
      annotate(localPool.chain, result.txHash, {
        ...sent,
        kind,
        ...(moorFee && { moorFee }),
        ...(relayerFee && { relayerFee }),
      });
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
          if (gone.current) return resolve(false);
          unanswered.current = resolve;
          setFeeAsk({
            ...increase,
            answer: (yes) => {
              unanswered.current = null;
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

/** Whether the browser was asked to save data. Only Chromium says; the DOM types do not have it. */
const savesData = () =>
  !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

/**
 * Fetches the proving files when a form that needs them opens. They are 37 MB on the first visit, and the action would
 * otherwise wait for them. A browser asked to save data gets them once an amount is typed.
 */
export function useProvingFiles(pool: LocalPool | null, amount: number) {
  const wanted = amount > 0 || !savesData();
  useEffect(() => {
    if (wanted) pool?.loadProver();
  }, [pool, wanted]);
}

/** The relayer fees an action pays, for its history entry; nothing when the wallet sends it. */
export const relayerFeeFacts = (relay: Relay, part: RelayerPart): ActivityFacts =>
  relay.relay === 'network' ? { relayerFee: paid(part.amount, part.token) } : {};

export const sentByText = (relayer: string) =>
  `Sent by relayer ${relayer.slice(0, 6)}…${relayer.slice(-4)}`;

/** The engine names tokens as the app does: 'ETH', a listed symbol or an added token's label. */
export const localToken = (s: string): LocalToken => s;

/** A local copy of Robinhood Chain may keep that chain's own number, and then its addresses are written like the real ones. */
const LOCAL_PREFIX = LOCAL_CHAIN?.chainId === 4663 ? 'moor1' : 'moort1';

const SOLANA_MAINNET = 101;

/** The Moor address prefix on a chain: the test prefix on a local chain, `moor` on a main network. */
export const moorPrefix = (chain: ChainId) =>
  chain === 'local'
    ? LOCAL_PREFIX
    : chain === 'solana' && SOLANA_CHAIN?.chainId !== SOLANA_MAINNET
      ? 'moort1'
      : 'moor1';

/** A quick shape check for a Moor address on `chain`; the engine checks the rest, the chain id included. */
export const moorAddressCheck = (chain: ChainId) => {
  const prefix = moorPrefix(chain);
  return (a: string) => {
    const text = a.trim();
    return text.startsWith(prefix) && /^[02-9ac-hj-np-z]{20,}$/.test(text.slice(prefix.length));
  };
};
