import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { CrossingEngine, EndedCrossing, OpenCrossing, crossings } from '../private/crossings';
import { watchCrossings } from './arrivals';
import { keepPage } from './busy';
import { chainOf, fmt } from './market';
import { fromUnits } from './units';

export type Crossings = ReturnType<typeof crossings>;
export type CrossingsHere = {
  swaps: Crossings;
  /** Those whose money is not where it was sent yet. */
  underWay: readonly OpenCrossing[];
  /** Looks at once: a swap was just left to go on by itself. */
  lookAgain: () => void;
};

const NONE: readonly OpenCrossing[] = [];

/** What a notice says about a swap that ended while nobody was asked anything. */
export function endedText(
  { from, to, end, got, amount }: EndedCrossing,
  named: Crossings['named'],
  hidden: boolean,
): string {
  const at = end === 'arrived' ? to : from;
  const coin = hidden ? null : named(at, got);
  const what = coin && `${fmt(fromUnits(amount, coin.decimals))} ${coin.token}`;
  return end === 'arrived'
    ? `${what ?? 'Your swap'} received on ${chainOf(at).name}`
    : `The swap to ${chainOf(to).name} didn’t go through. ${what ?? 'The money'} is back in your private balance on ${chainOf(at).name}.`;
}

/**
 * The swaps between the networks whose private balance is open. What arrives or comes back is put into the balance
 * without anyone asking, also for one that an earlier visit left on its way.
 */
export function useCrossings(
  engines: readonly CrossingEngine[],
  onEnded: (ended: EndedCrossing[]) => void,
): CrossingsHere | null {
  const latest = useRef(engines);
  useLayoutEffect(() => {
    latest.current = engines;
  }, [engines]);
  const [swaps, setSwaps] = useState<Crossings | null>(null);
  const isOpen = engines.length > 0;
  useEffect(() => {
    if (!isOpen || swaps) return;
    let live = true;
    import('../private/crossings').then(
      (engine) => {
        if (!live) return;
        const here = { engines: () => latest.current, isClosed: () => latest.current.length === 0 };
        setSwaps(engine.crossings(here));
      },
      // The page lost its connection; the next balance to open asks again.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [isOpen, engines, swaps]);

  const [underWay, setUnderWay] = useState(NONE);
  const [asked, setAsked] = useState(0);
  const waits = underWay.length > 0;
  const ended = useEffectEvent(onEnded);
  useEffect(() => {
    if (!swaps || engines.length === 0) return;
    return watchCrossings(
      async () => {
        const done = await keepPage(swaps.finish());
        return { done, open: await swaps.open() };
      },
      waits,
      ({ done, open }) => {
        setUnderWay(open.length > 0 ? open : NONE);
        if (done.length > 0) ended(done);
      },
    );
  }, [swaps, engines, waits, asked]);
  const lookAgain = useCallback(() => setAsked((n) => n + 1), []);
  return useMemo(
    () => (swaps && isOpen ? { swaps, underWay, lookAgain } : null),
    [swaps, isOpen, underWay, lookAgain],
  );
}
