import { useEffect, useState } from 'react';

export const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The clock in seconds, re-read every `everyMs`. */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const t = setInterval(() => setNow(nowSeconds()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}
