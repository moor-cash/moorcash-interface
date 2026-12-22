import { useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { EASE, useTicker } from '../motion';
import './agent.css';
import { clamp, randoms, useCanvas } from './canvas';

/* The relayer agent at work: one mark a minute for each thing it checks, and what it did about the bad ones. */

const NOISE = randoms(997, 5);
/** Where the shown hour starts, and the minutes in which gas is high or the relayer stops answering. */
const START = 9 * 60 + 41;
const LOOP = 40;
const isHigh = (minute: number) => minute % LOOP >= 12 && minute % LOOP < 17;
const isDown = (minute: number) => minute % LOOP === 31;

const CHECKS: {
  name: string;
  fine: string;
  bad?: { is: (minute: number) => boolean; label: string };
}[] = [
  { name: 'Fees answer over https', fine: 'Answering', bad: { is: isDown, label: 'No answer' } },
  { name: 'Latest sends confirmed', fine: 'Confirmed' },
  { name: 'Gas under the limit', fine: 'Under', bad: { is: isHigh, label: 'Too high' } },
  { name: 'Gas wallet funded', fine: 'Funded' },
  { name: 'Stake above the minimum', fine: 'Above' },
];

const clock = (minute: number) => {
  const total = (START + minute) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** What the agent did in a minute, if anything. */
function deed(minute: number) {
  if (isHigh(minute) && !isHigh(minute - 1)) return 'Gas above the limit. Relaying paused.';
  if (!isHigh(minute) && isHigh(minute - 1)) return 'Gas back under the limit. Relaying again.';
  if (isDown(minute)) return 'The relayer stopped answering. Restarted.';
  if (isDown(minute - 1)) return 'Answering again.';
  return null;
}

function lastDeeds(minute: number, count: number) {
  const found: { minute: number; text: string }[] = [];
  for (let i = minute; i > minute - 2 * LOOP && found.length < count; i--) {
    const text = deed(i);
    if (text) found.push({ minute: i, text });
  }
  return found;
}

const PITCH = 9;

/** One check over the last hour, sliding left as minutes pass. */
function Lane({ row, minute }: { row: number; minute: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef({ minute, at: 0 });
  useCanvas(ref, ({ ctx, w, h, t, still, color }) => {
    if (last.current.minute !== minute) last.current = { minute, at: t };
    const slide = still ? 1 : clamp((t - last.current.at) / 0.6);
    const bad = CHECKS[row]!.bad;
    const [fine, warn] = [color('--art-green'), color('--art-orange')];
    const count = Math.ceil(w / PITCH) + 1;
    for (let i = 0; i < count; i++) {
      const then = minute - i;
      const x = w - 3 - (i - (1 - slide)) * PITCH;
      const isBad = bad?.is(then) ?? false;
      const level = 0.42 + NOISE[(((then * 7 + row * 131) % 997) + 997) % 997]! * 0.3;
      const height = h * (isBad ? 1 : level) * (i === 0 ? slide : 1);
      ctx.globalAlpha = clamp(x / (w * 0.4)) * (isBad || i === 0 ? 1 : 0.62);
      ctx.fillStyle = isBad ? warn : fine;
      ctx.beginPath();
      ctx.roundRect(x, h - height, 3, height, 1.5);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });
  return <canvas ref={ref} />;
}

export function AgentArt() {
  const ref = useRef<HTMLDivElement>(null);
  const minute = useTicker(ref, 1000) + 2 * LOOP + 6;
  const paused = isHigh(minute);
  return (
    <div ref={ref} className="ag" aria-hidden="true">
      <header data-paused={paused || undefined}>
        <span>{paused ? 'Paused' : 'Relaying'}</span>
        <code>{clock(minute)}</code>
      </header>
      <ul>
        {CHECKS.map((c, row) => {
          const isBad = c.bad?.is(minute) ?? false;
          return (
            <li key={c.name} data-bad={isBad || undefined}>
              <span>{c.name}</span>
              <Lane row={row} minute={minute} />
              <b>{isBad ? c.bad!.label : c.fine}</b>
            </li>
          );
        })}
      </ul>
      <div className="ag__log">
        <AnimatePresence initial={false} mode="popLayout">
          {lastDeeds(minute, 3).map((d) => (
            <m.p
              key={d.minute}
              layout
              initial={{ opacity: 0, y: -14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: EASE }}
            >
              <code>{clock(d.minute)}</code>
              {d.text}
            </m.p>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
