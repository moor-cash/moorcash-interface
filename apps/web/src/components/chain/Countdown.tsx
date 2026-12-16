import { useEffect, useState } from 'react';

import { Swap } from '../Presence';
import { timeLeft } from '../../lib/governance';
import { nowSeconds } from './useNow';

/** "Ends in 3 days 4 hours": ticks each minute, each second in the last hour, and crossfades every change. */
export function Countdown({
  to,
  prefix = 'Ends in',
  style = 'long',
}: {
  to: number;
  prefix?: string;
  style?: 'long' | 'short';
}) {
  const [now, setNow] = useState(nowSeconds);
  const left = to - now;
  const every = left <= 3600 ? 1000 : 60_000;
  useEffect(() => {
    const t = setInterval(() => setNow(nowSeconds()), every);
    return () => clearInterval(t);
  }, [every]);
  const text = `${prefix} ${timeLeft(left, style)}`;
  return (
    <span className="vcount">
      <Swap k={text} y={3}>
        {text}
      </Swap>
    </span>
  );
}
