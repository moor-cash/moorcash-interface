import { useRef } from 'react';

import { useLive, useTicker } from '../motion';
import { noise } from './noise';

/* ---- The hash: Poseidon2's 4 full, 56 partial and 4 full rounds, one bar each ---- */

const ROUNDS = 64;

export function Rounds() {
  const ref = useRef<HTMLSpanElement>(null);
  const live = useLive(ref);
  return (
    <span className="art-rounds" ref={ref} data-live={live || undefined}>
      {Array.from({ length: ROUNDS }, (_, r) => (
        <i
          key={r}
          data-full={r < 4 || r >= ROUNDS - 4 || undefined}
          style={{ animationDelay: `${r * 42}ms` }}
        />
      ))}
    </span>
  );
}

/* ---- The note: what the chain stores, unsealing into what its owner reads ---- */

const NOTES = ['1,200.00 USDC', '2.50 ETH', '398.00 DAI'];
const WIDTH = 13;

export function Cipher() {
  const ref = useRef<HTMLElement>(null);
  // Sealed for the first beats of each note, then opened a character at a time.
  const tick = useTicker(ref, 90);
  const beat = tick % 60;
  const text = NOTES[Math.floor(tick / 60) % NOTES.length]!;
  const open = Math.min(Math.max(beat - 18, 0), text.length);
  const sealed = open === text.length ? '' : noise(tick + 5, WIDTH - open);
  return (
    <code ref={ref}>
      {text.slice(0, open)}
      {sealed}
    </code>
  );
}
