import { crossingStage, type Door, type Held, type NotedCrossing } from '@moor/shielded';
import type { CrossingSide, CrossingStage } from '@moor/shielded';
import type { BridgeName } from '@moor/shielded/bridges';
import { fromBase58 } from '@moor/shielded/solana';
import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';

import { chainOf } from '../lib/market';
import type { ChainId } from '../lib/market';
import { lastSteps } from './lastSteps';
import type { Coming, Handed, LeaveSteps } from './lastSteps';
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
  /** What that costs; null when nobody says. */
  dollars: (token: Hex, amount: bigint) => number | null;
  /**
   * `published` is what the relayer that goes first asks for one of its ordinary transactions. Null when no bridge goes.
   * `onFirst` hears a price that holds before all are in.
   */
  quote: (
    wish: LeavingWish,
    published: bigint,
    onFirst?: (price: CrossingPrice) => void,
  ) => Promise<CrossingPrice | null>;
  /** Proves what `leave` will begin with, while the form is open. Missing where that hangs on the price. */
  proveAhead?: (params: {
    token: LocalToken;
    amount: bigint;
    to: { chain: number; take: Hex; receiver?: Hex };
  }) => void;
  dropAhead?: () => void;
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
    Done & {
      crossing: NotedCrossing;
      arrives: bigint;
      least: bigint;
      seconds: number | null;
      /** Left out when no relayer sent it, or none that could send its last step as well. Fails while no node tells. */
      ends?: () => Promise<Handed>;
    }
  >;
  /** Moves what waits at an account of this chain into the private balance here. `amount` is what came in. */
  putIn: (
    params: { owner: Owner; salt: Hex; side: CrossingSide; held: Held },
    progress: Progress,
  ) => Promise<{ txHash: string; amount: bigint }>;
  /** Leaves that with the relayer of the swap while the money is still on its way; missing where none can do it. */
  waiting?: (params: {
    owner: Owner;
    salt: Hex;
    side: CrossingSide;
    coins: readonly Coming[];
    by: Handed['by'];
  }) => LeaveSteps;
  /** What an account has put into the private balance here, as far as the scan has seen. */
  deposited: (account: Hex) => Held[];
  /** Reads what the chain has new, when somebody else may have put money in. */
  readAgain: () => Promise<unknown>;
  /**
   * What of an amount arriving here would be in the private balance once every fee is paid, with the room the fee of a
   * step signed ahead has in it. `isDearer` counts the fee that is signed for a network that gets dearer meanwhile.
   */
  left: (token: Hex, amount: bigint, isDearer?: boolean) => Promise<bigint>;
  noted: () => NotedDeparture[];
  /** Which crossings of this chain have ended, by their first account. */
  settled: {
    end: (account: Hex) => 'arrived' | 'back' | null;
    add: (account: Hex, end: 'arrived' | 'back') => void;
  };
}

/** What of a swap is known before it has a price. */
export type CrossingLeaving = Pick<
  CrossingSwap,
  'from' | 'to' | 'token' | 'amount' | 'take' | 'receiver'
>;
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
  /** Found out now, and no news any more. */
  isOld?: true;
};

/** As long as a button can be kept waiting. */
const WAIT_MS = 60_000;
const POLL_MS = 1_500;
/** After this nothing comes back any more, not even from the bridge that takes longest. */
const WATCHED_SECONDS = 7 * 24 * 3_600;
/**
 * A swap has come back once the account it left holds this part of what it was sent with. A bridge keeps less than the
 * rest for itself. A little money there is somebody else's, and must not end a swap that is still under way.
 */
const BACK_SHARE = 0.25;
/** Somebody who closed the page is told how it ended when they come back within this time. */
const NEWS_SECONDS = 24 * 3_600;
/**
 * Money at the first account of a younger one may be about to leave: on Solana it stops there on its way to the bridge,
 * and another page can be the one that sends it.
 */
const LEAVING_SECONDS = 180;
/** How long money that is there is left to the relayer before the page moves it itself. */
const GRACE_MS = 15_000;

export function crossings({
  engines,
  waitMs = WAIT_MS,
  pollMs = POLL_MS,
  graceMs = GRACE_MS,
  isClosed = () => false,
}: {
  /** The private balances that are open. */
  engines: () => readonly CrossingEngine[];
  waitMs?: number;
  pollMs?: number;
  graceMs?: number;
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
  const isWatched = ({ time }: NotedDeparture) =>
    time === undefined || Date.now() / 1_000 - time < WATCHED_SECONDS;
  const isBack = ({ noted, from }: Ours, held: readonly Held[]) => {
    const sent = from.dollars(noted.token, noted.amount);
    const back = held.map(({ token, amount }) => from.dollars(token, amount));
    if (sent === null || back.includes(null) || !isWatched(noted)) return true;
    return back.reduce<number>((sum, one) => sum + one!, 0) >= sent * BACK_SHARE;
  };
  /** Where it is now. `least` is known to whoever just sent it, and leaves no room for a stranger's coins. */
  const look = (crossing: Ours, least?: bigint) => {
    const { noted, from, to, id } = crossing;
    const { salt, takeToken, receiver } = noted.crossing;
    return crossingStage({
      isBack: (held) => isBack(crossing, held),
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

  const accountAt = ({ noted, from, to, id }: Ours, side: CrossingSide) =>
    side === 'departure' ? id : to.accountOf(from.owner, noted.crossing.salt, 'arrival');
  const depositedBy = (crossing: Ours, side: CrossingSide) =>
    (side === 'arrival' ? crossing.to : crossing.from).deposited(accountAt(crossing, side));
  const isHome = (crossing: Ours) => {
    const home = depositedBy(crossing, 'departure');
    return home.length > 0 && isBack(crossing, home);
  };
  /** Writes down that it ended there, with what came of it. */
  const ended = ({ noted, from, id }: Ours, side: CrossingSide, got: readonly Held[]) => {
    // A bridge that gives money back may add the native coin it took as its own fee.
    const isMain = ({ token }: Held) =>
      side === 'arrival' ? token === noted.crossing.takeToken.toLowerCase() : token !== zeroHash;
    const { token } = got.find(isMain) ?? got[0]!;
    const end = side === 'arrival' ? ('arrived' as const) : ('back' as const);
    from.settled.add(id, end);
    const amount = got.reduce((sum, one) => (one.token === token ? sum + one.amount : sum), 0n);
    return { end, got: token, amount };
  };

  /** Puts coins that wait at an end of it into the private balance there, but those that cost more than they bring. */
  const putIn = async (
    { noted, from, to }: Ours,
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
        if (!(e instanceof FeesTooHighError)) throw e;
        tooLittle = e;
      }
    }
    return { got, tooLittle };
  };
  /** Puts what waits at an end of it into the private balance there, which ends it. */
  const collect = async (
    crossing: Ours,
    side: CrossingSide,
    held: readonly Held[],
    progress: Progress,
  ) => {
    // Of a swap that an earlier page or the relayer put in, this is the rest.
    const before = [...depositedBy(crossing, side)];
    const { got, tooLittle } = await putIn(crossing, side, held, progress);
    // What a bridge adds to the money can be worth less than fetching it. The money itself cannot be passed over.
    if (got.length === 0) throw tooLittle;
    return ended(crossing, side, [...before, ...got]);
  };
  /** What a bridge brought beyond the amount the relayer's step was signed for. */
  const restOf = async (crossing: Ours, progress: Progress) => {
    const { stage, held } = await look(crossing);
    return stage === 'arrived' ? (await putIn(crossing, 'arrival', held, progress)).got : [];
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

  /** The side whose account has passed its money on, with nobody here having seen to it. */
  const passedOn = (crossing: Ours, stage: CrossingStage, wasBack = false): CrossingSide | null => {
    if (stage === 'done') return 'arrival';
    const isGone = stage === 'crossing' || stage === 'sent';
    return isGone && (wasBack || isHome(crossing)) ? 'departure' : null;
  };

  const follow = async (
    crossing: Ours,
    { arrives, least }: { arrives: bigint; least: bigint },
    had: bigint | null,
    steps: ReturnType<typeof lastSteps>,
    progress: Progress,
  ): Promise<{ state: CrossingState; got: Hex; amount: bigint }> => {
    const { noted, from, to, id } = crossing;
    const { takeToken, receiver } = noted.crossing;
    const until = Date.now() + waitMs;
    let stage: CrossingStage = 'unknown';
    let wasBack = false;
    let leftSince: number | null = null;
    /** What the swap adds where it was sent: less than the bridge brings, as the relayer there is paid out of it. */
    let brings: bigint | null = receiver === zeroHash ? null : arrives;
    /** Whether money that is there is still the relayer's to move. */
    const isLeftTo = (side: CrossingSide) => {
      const has = steps.has(side);
      if (!has) return false;
      if (has === 'soon' || leftSince === null) leftSince = Date.now();
      return Date.now() - leftSince < graceMs;
    };
    // Once at least, so that what is said about it was seen.
    do {
      try {
        const now = await look(crossing, least);
        stage = now.stage;
        const side = sideOf(stage);
        wasBack ||= stage === 'returned';
        if (side)
          progress(
            side === 'arrival' ? 'Adding it to your private balance' : 'Bringing the money back',
          );
        if (side && !isLeftTo(side)) {
          const { end, ...rest } = await collect(crossing, side, now.held, progress);
          return { state: end, ...rest };
        }
        const end = passedOn(crossing, stage, wasBack);
        if (end) {
          const ran = await steps.ran(end);
          if (ran.length === 0) await (end === 'arrival' ? to : from).readAgain();
          const got = ran.length > 0 ? ran : depositedBy(crossing, end);
          if (got.length > 0) {
            const more = end === 'arrival' ? await restOf(crossing, progress) : [];
            const { end: state, ...rest } = ended(crossing, end, [...got, ...more]);
            return { state, ...rest };
          }
        }
        if (had !== null && stage === 'sent') {
          const [there] = await to.door.held(receiver, [takeToken]);
          const more = there!.amount - had;
          if (more >= least) {
            from.settled.add(id, 'arrived');
            return { state: 'arrived', got: takeToken, amount: more };
          }
        }
        brings ??= await to.left(takeToken, arrives);
      } catch {
        // A node or a relayer that does not answer now may in a moment, and the money stays where it is.
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    } while (Date.now() < until && !isClosed());
    return {
      ...{ state: stage === 'sent' ? 'sent' : 'crossing', got: takeToken },
      amount: brings ?? arrives,
    };
  };

  /** What the relayer can do for the two ends of a swap. */
  const handedOver = ({ noted, from, to }: Ours, ends: Handed) => {
    const { salt, receiver, takeToken: token } = noted.crossing;
    const arrival = receiver === zeroHash;
    // A page that only half the swap could do without is one that has to stay open.
    if (arrival && !to.waiting) return {};
    const { by, arrives: amounts, mayBringMore: mayBeMore = false } = ends;
    const at = { owner: from.owner, salt, by };
    return {
      ...(arrival && {
        arrival: to.waiting!({ ...at, side: 'arrival', coins: [{ token, amounts, mayBeMore }] }),
      }),
      ...(ends.returns.length > 0 &&
        from.waiting && {
          departure: from.waiting({ ...at, side: 'departure', coins: ends.returns }),
        }),
    };
  };

  /** Shown or sent by this page, so whoever looks at it is told how they end. */
  const followed = new Set<Hex>();

  /** Everything that may still move, newest first, with what the chains say; a chain that is silent says nothing. */
  const unsettled = async () => {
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
        return { crossing, ...now, end: passedOn(crossing, now.stage) };
      }),
    );
    return found.sort(
      (a, b) => (b.crossing.noted.time ?? Infinity) - (a.crossing.noted.time ?? Infinity),
    );
  };
  /** Ended before this page was opened, and not just now: whoever looks knows it, or sees it in the history. */
  const isOld = ({ id, noted: { time } }: Ours) =>
    !followed.has(id) && (time === undefined || Date.now() / 1_000 - time > NEWS_SECONDS);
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

    /**
     * How a swap that left from this account ended, by what is in the balances already. The rest of a bridge's fee can
     * still be on its way then, so nothing is settled by this.
     */
    endOf: (chain: ChainId, account: Hex): 'arrived' | 'back' | null => {
      const from = engines().find((e) => e.id === chain);
      const noted = from
        ?.noted()
        .find((n) => from.accountOf(from.owner, n.crossing.salt, 'departure') === account);
      const one = from && noted && ours(from, noted);
      if (!one) return null;
      const asked = noted.crossing.takeToken.toLowerCase();
      if (depositedBy(one, 'arrival').some(({ token }) => token === asked)) return 'arrived';
      return isHome(one) ? 'back' : null;
    },

    /** What a swap brings when all is paid, with what it has to be agreed on. Null when no bridge goes there now. */
    quote: async (
      { from, to, receiver, ...wish }: Omit<CrossingSwap, 'agreed'>,
      published: bigint,
      onFirst?: (quote: CrossingQuote) => void,
    ): Promise<CrossingQuote | null> => {
      const there = engineOf(to);
      const left = (amount: bigint, isDearer?: boolean) =>
        receiver ? amount : there.left(wish.take, amount, isDearer);
      const brings = async (agreed: CrossingPrice): Promise<CrossingQuote> => {
        const [gets, least] = await Promise.all([left(agreed.arrives), left(agreed.least, true)]);
        return { agreed, gets, least };
      };
      const agreed = await engineOf(from).quote(
        { ...wish, toChain: there.chain },
        published,
        // What fails here fails for the best price too, which says so.
        onFirst && ((first) => void brings(first).then(onFirst, () => undefined)),
      );
      return agreed && brings(agreed);
    },

    /**
     * Proves the withdrawal of a filled-in swap before the press. One at a time: the next one or `dropAhead` stops the
     * last. Nothing leaves this device before the press.
     */
    proveAhead: ({ from, to, token, amount, take, receiver }: CrossingLeaving) => {
      const { chain } = engineOf(to);
      engineOf(from).proveAhead?.({
        ...{ token, amount, to: { chain, take, ...(receiver && { receiver }) } },
      });
    },
    dropAhead: () => engines().forEach((engine) => engine.dropAhead?.()),

    swap: async (
      params: CrossingSwap,
      progress: Progress,
      relay?: LocalRelay | null,
      /** The relayer has all that is left to do, so the page is not needed any more. */
      onKept: () => void = () => undefined,
    ): Promise<CrossingDone> => {
      const [from, to] = [engineOf(params.from), engineOf(params.to)];
      const { token, amount, agreed, slippage, take, takeDecimals, receiver } = params;
      const before = receiver && (await to.door.held(receiver, [take]).catch(() => null));
      const {
        crossing,
        arrives,
        least,
        seconds: _,
        ends,
        ...done
      } = await from.leave(
        {
          ...{ token, amount, agreed, slippage },
          to: { chain: to.chain, take, takeDecimals, ...(receiver && { receiver }) },
        },
        progress,
        relay,
      );
      const left = ours(from, {
        ...{ crossing, token: from.written(token).take, amount, hash: done.txHash },
      })!;
      busy.add(left.id);
      sentOn.add(left.id);
      followed.add(left.id);
      progress(`Crossing to ${chainOf(to.id).name}`);
      const steps = lastSteps(async () => (ends ? handedOver(left, await ends()) : {}), {
        isOver: () => isClosed() || from.settled.end(left.id) !== null,
        onKept,
      });
      try {
        const had = before?.[0]?.amount ?? null;
        const end = await follow(left, { arrives, least }, had, steps, progress);
        return { ...done, id: left.id, ...end };
      } finally {
        busy.delete(left.id);
      }
    },

    /** Every crossing whose money is not where it was sent. One to an address counts as sent once it left. */
    open: async (): Promise<OpenCrossing[]> =>
      (await unsettled())
        .filter(
          ({ crossing, stage, end }) => stage !== 'sent' && (!end || followed.has(crossing.id)),
        )
        .map(({ crossing, stage, end }) => {
          followed.add(crossing.id);
          return {
            ...shown(crossing),
            state: end || isLeaving(crossing, stage) ? 'crossing' : stage,
          };
        }),

    /** Puts whatever has arrived or come back into the private balance, and says what ended. */
    finish: async (progress: Progress = () => undefined): Promise<EndedCrossing[]> => {
      const over: EndedCrossing[] = [];
      for (const { crossing, stage, held, end } of await unsettled()) {
        const side = sideOf(stage);
        const { id, from } = crossing;
        // What came of it is said once the scan has seen it.
        const got = end ? depositedBy(crossing, end) : [];
        if (end && got.length > 0)
          over.push({
            ...{ ...shown(crossing), ...ended(crossing, end, got) },
            ...(isOld(crossing) && { isOld: true as const }),
          });
        if (!side || isLeaving(crossing, stage)) continue;
        if (busy.has(id) || from.settled.end(id)) continue;
        busy.add(id);
        try {
          over.push({ ...shown(crossing), ...(await collect(crossing, side, held, progress)) });
        } catch (e) {
          // What is left after the relayer's step can be worth less than its fee. Anything else is tried again.
          const got = e instanceof FeesTooHighError ? depositedBy(crossing, side) : [];
          if (got.length > 0) ended(crossing, side, got);
        } finally {
          busy.delete(id);
        }
      }
      return over;
    },
  };
}
