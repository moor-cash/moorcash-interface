import { crossingStage, type Door, type Held, type NotedCrossing } from '@moor/shielded';
import type { CrossingSide, CrossingStage } from '@moor/shielded';
import type { BridgeName } from '@moor/shielded/bridges';
import { fromBase58 } from '@moor/shielded/solana';
import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';

import type { ChainId } from '../lib/market';
import type { Done, LocalRelay, LocalToken, Progress } from './localPool';
import { FeesTooHighError } from './refusals';

/**
 * Swaps between two chains (ADR-0072), from the private balance on one to the private balance on the other or to an
 * address. Nothing about one is kept in the browser but the mark that it ended: its two accounts come from the
 * withdrawal's own notes, and the chains say where its money is. So a browser that was closed halfway goes on from there.
 */

/** Whose accounts they are: the spending key of the chain the money left. */
type Owner = { ask: bigint };

/** A withdrawal that started a crossing, as the scan found it. */
export interface NotedDeparture {
  crossing: NotedCrossing;
  token: Hex;
  /** What left the private balance. */
  amount: bigint;
  /** Unix time. */
  time?: number;
  hash?: string;
}

export type LeavingWish = {
  token: LocalToken;
  amount: bigint;
  toChain: number;
  take: Hex;
  takeDecimals: number;
  slippage: number;
};
/** What is said yes to before anything leaves. */
export interface CrossingPrice {
  bridge: BridgeName;
  /** At the other end, before it is put into a private balance there: at the price of now, and at least. */
  arrives: bigint;
  least: bigint;
  seconds: number | null;
}

/** One chain's part. Tokens and accounts are 32 bytes, so an EVM chain and Solana read alike. */
export interface CrossingEngine {
  id: ChainId;
  /** The number a crossing names this chain by. */
  chain: number;
  owner: Owner;
  door: Door;
  /** What a bridge may give back here beside the token that was sold or asked for. */
  returns: readonly Hex[];
  accountOf: (owner: Owner, salt: Hex, side: CrossingSide) => Hex;
  /** What a token of this chain is called here, and how a crossing writes it. */
  named: (token: Hex) => { token: LocalToken; decimals: number } | null;
  written: (token: LocalToken) => { take: Hex; decimals: number };
  /** False for what a stranger may have sent an account they saw, to be in the way. */
  isWorth: (token: Hex, amount: bigint) => boolean;
  /** `published` is what the relayer that goes first asks for one of its ordinary transactions. Null when no bridge goes. */
  quote: (wish: LeavingWish, published: bigint) => Promise<CrossingPrice | null>;
  leave: (
    params: {
      token: LocalToken;
      amount: bigint;
      /** From this engine's own `quote`. */
      agreed: CrossingPrice;
      slippage: number;
      to: { chain: number; take: Hex; takeDecimals: number; receiver?: Hex };
    },
    progress: Progress,
    relay?: LocalRelay | null,
  ) => Promise<
    Done & { crossing: NotedCrossing; arrives: bigint; least: bigint; seconds: number | null }
  >;
  /** Moves what waits at an account of this chain into the private balance here. `amount` is what came in. */
  putIn: (
    params: { owner: Owner; salt: Hex; side: CrossingSide; held: Held },
    progress: Progress,
  ) => Promise<{ txHash: string; amount: bigint }>;
  /** What of an amount arriving here would be in the private balance once every fee is paid. */
  left: (token: Hex, amount: bigint) => Promise<bigint>;
  noted: () => NotedDeparture[];
  /** Which crossings of this chain have ended, by their first account. */
  settled: {
    end: (account: Hex) => 'arrived' | 'back' | null;
    add: (account: Hex, end: 'arrived' | 'back') => void;
  };
}

export type CrossingSwap = {
  from: ChainId;
  to: ChainId;
  token: LocalToken;
  amount: bigint;
  take: Hex;
  takeDecimals: number;
  /** Left out for the user's own private balance there. */
  receiver?: Hex;
  slippage: number;
  /** The price the user said yes to. */
  agreed: CrossingPrice;
};

/** What the user ends up with: at the price of now, and at least. */
export type CrossingQuote = { agreed: CrossingPrice; gets: bigint; least: bigint };

/**
 * `crossing` goes on by itself. `sent` left for an address, where it has not been seen. `back` is in the private balance
 * it came from.
 */
export type CrossingState = 'arrived' | 'back' | 'sent' | 'crossing';
export type CrossingDone = Done & {
  /** Its first account, which names it from then on. */
  id: Hex;
  state: CrossingState;
  /** What came in, or came back, or is expected to arrive, and how much of it. */
  got: Hex;
  amount: bigint;
};

export type OpenCrossing = {
  id: Hex;
  from: ChainId;
  to: ChainId;
  state: CrossingStage;
  token: Hex;
  amount: bigint;
  take: Hex;
  time?: number;
  hash?: string;
};
export type EndedCrossing = Omit<OpenCrossing, 'state'> & {
  end: 'arrived' | 'back';
  got: Hex;
  amount: bigint;
};

/** As long as a button can be kept waiting. */
const WAIT_MS = 60_000;
const POLL_MS = 1_500;
/** After this nothing comes back any more, not even from the bridge that takes longest. */
const WATCHED_SECONDS = 7 * 24 * 3_600;
/**
 * Money at the first account of a younger one may be about to leave: on Solana it stops there on its way to the bridge,
 * and another page can be the one that sends it.
 */
const LEAVING_SECONDS = 180;

export function crossings({
  engines,
  waitMs = WAIT_MS,
  pollMs = POLL_MS,
  isClosed = () => false,
}: {
  /** The private balances that are open. */
  engines: () => readonly CrossingEngine[];
  waitMs?: number;
  pollMs?: number;
  isClosed?: () => boolean;
}) {
  const engineOf = (id: ChainId) => {
    const found = engines().find((e) => e.id === id);
    if (!found) throw new Error('The private balance on that chain is not open.');
    return found;
  };
  /** Being followed or put in right now, which nothing else may do as well. */
  const busy = new Set<Hex>();

  type Ours = { noted: NotedDeparture; from: CrossingEngine; to: CrossingEngine; id: Hex };
  const ours = (from: CrossingEngine, noted: NotedDeparture): Ours | null => {
    const { salt, toChain } = noted.crossing;
    const to = engines().find((e) => e.chain === toChain);
    return to ? { noted, from, to, id: from.accountOf(from.owner, salt, 'departure') } : null;
  };

  const distinct = (tokens: readonly Hex[]) => [
    ...new Set(tokens.map((t) => t.toLowerCase() as Hex)),
  ];
  /** Where it is now. `least` is known to whoever just sent it, and leaves no room for a stranger's coins. */
  const look = ({ noted, from, to, id }: Ours, least?: bigint) => {
    const { salt, takeToken, receiver } = noted.crossing;
    return crossingStage({
      departure: { door: from.door, account: id, tokens: distinct([...from.returns, noted.token]) },
      arrival: {
        ...{ door: to.door, account: to.accountOf(from.owner, salt, 'arrival') },
        tokens: distinct([...to.returns, takeToken]),
      },
      toOneself: receiver === zeroHash,
      worth: (side, { token, amount }) => {
        if (side === 'departure') return from.isWorth(token, amount);
        const isAsked = token === takeToken.toLowerCase();
        return least !== undefined && isAsked ? amount >= least : to.isWorth(token, amount);
      },
    });
  };

  /** Puts what waits at an end of it into the private balance there. */
  const collect = async (
    { noted, from, to, id }: Ours,
    side: CrossingSide,
    held: readonly Held[],
    progress: Progress,
  ) => {
    const at = side === 'arrival' ? to : from;
    const got: Held[] = [];
    let tooLittle: unknown;
    for (const one of held) {
      const put = { owner: from.owner, salt: noted.crossing.salt, side, held: one };
      try {
        got.push({ token: one.token, amount: (await at.putIn(put, progress)).amount });
      } catch (e) {
        // What a bridge adds to the money can be worth less than fetching it. The money itself cannot be passed over.
        if (!(e instanceof FeesTooHighError)) throw e;
        tooLittle = e;
      }
    }
    if (got.length === 0) throw tooLittle;
    // A bridge that gives money back may add the native coin it took as its own fee.
    const isMain = ({ token }: Held) =>
      side === 'arrival' ? token === noted.crossing.takeToken.toLowerCase() : token !== zeroHash;
    const { token, amount } = got.find(isMain) ?? got[0]!;
    const end = side === 'arrival' ? ('arrived' as const) : ('back' as const);
    from.settled.add(id, end);
    return { end, got: token, amount };
  };
  /** When this page first saw one that the chain gives no time for. */
  const seen = new Map<Hex, number>();
  /** Sent on by this page, which so knows that nothing is left to do for them. */
  const sentOn = new Set<Hex>();
  const isLeaving = ({ id, noted: { time } }: Ours, stage: CrossingStage) => {
    if (sideOf(stage) !== 'departure' || sentOn.has(id)) return false;
    const now = Date.now() / 1_000;
    if (!seen.has(id)) seen.set(id, now);
    return now - (time ?? seen.get(id)!) < LEAVING_SECONDS;
  };
  const sideOf = (stage: CrossingStage): CrossingSide | null =>
    stage === 'arrived'
      ? 'arrival'
      : stage === 'returned' || stage === 'waiting'
        ? 'departure'
        : null;

  const follow = async (
    crossing: Ours,
    { arrives, least }: { arrives: bigint; least: bigint },
    had: bigint | null,
    progress: Progress,
  ): Promise<{ state: CrossingState; got: Hex; amount: bigint }> => {
    const { noted, from, to, id } = crossing;
    const { takeToken, receiver } = noted.crossing;
    const until = Date.now() + waitMs;
    let stage: CrossingStage = 'unknown';
    // Once at least, so that what is said about it was seen.
    do {
      try {
        const now = await look(crossing, least);
        stage = now.stage;
        const side = sideOf(stage);
        if (side) {
          progress(
            side === 'arrival' ? 'Adding it to your private balance' : 'Bringing the money back',
          );
          const { end, ...rest } = await collect(crossing, side, now.held, progress);
          return { state: end, ...rest };
        }
        if (had !== null && stage === 'sent') {
          const [there] = await to.door.held(receiver, [takeToken]);
          const more = there!.amount - had;
          if (more >= least) {
            from.settled.add(id, 'arrived');
            return { state: 'arrived', got: takeToken, amount: more };
          }
        }
      } catch {
        // A node or a relayer that does not answer now may in a moment, and the money stays where it is.
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    } while (Date.now() < until && !isClosed());
    return { state: stage === 'sent' ? 'sent' : 'crossing', got: takeToken, amount: arrives };
  };

  /** Everything that may still move, newest first, with what the chains say; a chain that is silent says nothing. */
  const unsettled = async () => {
    const isWatched = ({ time }: NotedDeparture) =>
      time === undefined || Date.now() / 1_000 - time < WATCHED_SECONDS;
    const all = engines().flatMap((from) =>
      from
        .noted()
        .flatMap((noted) => ours(from, noted) ?? [])
        .filter(({ id, noted }) => {
          const toOneself = noted.crossing.receiver === zeroHash;
          return !from.settled.end(id) && !busy.has(id) && (toOneself || isWatched(noted));
        }),
    );
    const found = await Promise.all(
      all.map(async (crossing) => {
        const now = await look(crossing).catch(() => ({ stage: 'unknown' as const, held: [] }));
        // Put in from another device.
        if (now.stage === 'done') crossing.from.settled.add(crossing.id, 'arrived');
        return { crossing, ...now };
      }),
    );
    return found
      .filter(({ stage }) => stage !== 'done')
      .sort((a, b) => (b.crossing.noted.time ?? Infinity) - (a.crossing.noted.time ?? Infinity));
  };
  const shown = ({ id, from, to, noted }: Ours) => ({
    ...{ id, from: from.id, to: to.id, token: noted.token, amount: noted.amount },
    take: noted.crossing.takeToken,
    ...(noted.time !== undefined && { time: noted.time }),
    ...(noted.hash && { hash: noted.hash }),
  });

  return {
    named: (chain: ChainId, token: Hex) =>
      engines()
        .find((e) => e.id === chain)
        ?.named(token) ?? null,
    written: (chain: ChainId, token: LocalToken) => engineOf(chain).written(token),
    /** An address as its chain writes it, in the 32 bytes a crossing has for it. */
    wordOf: (chain: ChainId, address: string): Hex =>
      chain === 'solana' ? fromBase58(address) : pad(address.toLowerCase() as Hex),
    isOpen: (chain: ChainId) => engines().some((e) => e.id === chain),
    /** The swap a one-time account of a chain is an end of, so what it puts in there can be told from a deposit. */
    endAt: (chain: ChainId, account: Hex) => {
      const at = account.toLowerCase();
      for (const from of engines())
        for (const noted of from.noted()) {
          const one = ours(from, noted);
          if (!one) continue;
          const { to, id } = one;
          const arrival = () => to.accountOf(from.owner, noted.crossing.salt, 'arrival');
          const side =
            from.id === chain && id.toLowerCase() === at
              ? ('departure' as const)
              : to.id === chain && arrival().toLowerCase() === at
                ? ('arrival' as const)
                : null;
          if (side) return { from: from.id, to: to.id, side };
        }
      return null;
    },

    /** What a swap brings when all is paid, with what it has to be agreed on. Null when no bridge goes there now. */
    quote: async (
      { from, to, receiver, ...wish }: Omit<CrossingSwap, 'agreed'>,
      published: bigint,
    ): Promise<CrossingQuote | null> => {
      const there = engineOf(to);
      const agreed = await engineOf(from).quote({ ...wish, toChain: there.chain }, published);
      if (!agreed) return null;
      const left = (amount: bigint) => (receiver ? amount : there.left(wish.take, amount));
      const [gets, least] = await Promise.all([left(agreed.arrives), left(agreed.least)]);
      return { agreed, gets, least };
    },

    swap: async (
      params: CrossingSwap,
      progress: Progress,
      relay?: LocalRelay | null,
    ): Promise<CrossingDone> => {
      const [from, to] = [engineOf(params.from), engineOf(params.to)];
      const { token, amount, agreed, slippage, take, takeDecimals, receiver } = params;
      const before = receiver && (await to.door.held(receiver, [take]).catch(() => null));
      const {
        crossing,
        arrives,
        least,
        seconds: _,
        ...done
      } = await from.leave(
        {
          ...{ token, amount, agreed, slippage },
          to: { chain: to.chain, take, takeDecimals, ...(receiver && { receiver }) },
        },
        progress,
        relay,
      );
      const left = ours(from, { crossing, token: take, amount, hash: done.txHash })!;
      busy.add(left.id);
      sentOn.add(left.id);
      try {
        progress('Crossing');
        const had = before?.[0]?.amount ?? null;
        return { ...done, id: left.id, ...(await follow(left, { arrives, least }, had, progress)) };
      } finally {
        busy.delete(left.id);
      }
    },

    /** Every crossing whose money is not where it was sent. One to an address counts as sent once it left. */
    open: async (): Promise<OpenCrossing[]> =>
      (await unsettled())
        .filter(({ stage }) => stage !== 'sent')
        .map(({ crossing, stage }) => ({
          ...shown(crossing),
          state: isLeaving(crossing, stage) ? 'crossing' : stage,
        })),

    /** Puts whatever has arrived or come back into the private balance, and says what ended. */
    finish: async (progress: Progress = () => undefined): Promise<EndedCrossing[]> => {
      const ended: EndedCrossing[] = [];
      for (const { crossing, stage, held } of await unsettled()) {
        const side = sideOf(stage);
        const { id, from } = crossing;
        if (!side || isLeaving(crossing, stage)) continue;
        if (busy.has(id) || from.settled.end(id)) continue;
        busy.add(id);
        try {
          ended.push({ ...shown(crossing), ...(await collect(crossing, side, held, progress)) });
        } catch {
          // It stays where it is, and the next look tries again.
        } finally {
          busy.delete(id);
        }
      }
      return ended;
    },
  };
}
