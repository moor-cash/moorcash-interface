import { useEffect, useState } from 'react';

import { Swap } from '../Presence';
import { timeLeft } from '../../lib/governance';
import { anyOverlayOpen, onAllOverlaysClosed } from '../../lib/overlays';
import { nowSeconds } from './useNow';

/** "Ends in 3 days 4 hours": ticks each minute, each second in the last hour, and crossfades every change. */
export function Countdown({
  to,
  prefix = 'Ends in',
  suffix = '',
  style = 'long',
}: {
  to: number;
  prefix?: string;
  /** Words after the time, for a value that reads as a label: "3 days 4 hours left". */
  suffix?: string;
  style?: 'long' | 'short';
}) {
  const [now, setNow] = useState(nowSeconds);
  const left = to - now;
  const every = left <= 3600 ? 1000 : 60_000;
  useEffect(() => {
    const t = setInterval(() => {
      if (!anyOverlayOpen()) setNow(nowSeconds());
    }, every);
    return () => clearInterval(t);
  }, [every]);
  // Ticks skipped under an overlay would otherwise leave a stale time showing until the next interval.
  useEffect(() => onAllOverlaysClosed(() => setNow(nowSeconds())), []);
  const text = [prefix, timeLeft(left, style), suffix].filter(Boolean).join(' ');
  return (
    <span className="vcount">
      <Swap k={text} y={3}>
        {text}
      </Swap>
    </span>
  );
}
