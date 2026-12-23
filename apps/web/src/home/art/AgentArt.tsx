import { useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { EASE, useTicker } from '../motion';
import './agent.css';
import { clamp, randoms, smooth, useCanvas } from './canvas';

/* The Relayer Agent's two jobs: transactions passing through it, then what it checks about itself each minute. */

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

const STEPS = [
  ['Receives', 'a private transaction'],
  ['Checks', 'that it will go through'],
  ['Sends', 'it and pays the gas'],
  ['Earns', 'the fee it carries'],
] as const;
/** Seconds a transaction spends in each step: quickest while it is sent, slowing as it settles at the far end. */
const STAYS = [2.8, 2.8, 1.5, 4.4];
const CROSSING = STAYS.reduce((sum, s) => sum + s, 0);
const PER_SECOND = 36;
const ROWS = 9;

const noise = (i: number) => NOISE[((i % 997) + 997) % 997]!;

/** The step a transaction is in at `age`, and how far through it. */
function stage(age: number) {
  let left = age;
  let i = 0;
  while (i < STAYS.length - 1 && left >= STAYS[i]!) left -= STAYS[i++]!;
  return { i, through: clamp(left / STAYS[i]!) };
}

/**
 * Transactions crossing the board: they come in scattered, fall into rows once checked, turn green as they are sent and
 * pack together at the end. A few fail the check and go no further; none come in while the agent is paused.
 */
function Stream({ minute }: { minute: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef({ minute, at: 0 });
  const lead = useRef<number | null>(null);
  useCanvas(ref, ({ ctx, w, h, t, still, color }) => {
    if (last.current.minute !== minute) last.current = { minute, at: t };
    // The board's clock ticks once a second and never quite evenly; following it loosely keeps the stream smooth.
    const target = minute + (still ? 0 : clamp(t - last.current.at)) - t;
    lead.current =
      lead.current === null || still ? target : lead.current + (target - lead.current) * 0.12;
    const now = t + lead.current;

    const [edge, plain, fine, warn] = [
      color('--hm-edge'),
      color('--hm-mute'),
      color('--art-green'),
      color('--art-orange'),
    ];
    const step = w / STEPS.length;
    ctx.fillStyle = edge;
    for (let i = 1; i < STEPS.length; i++) ctx.fillRect(Math.round(i * step), 0, 1, h);

    const size = w < 480 ? 2 : 3;
    const row = (h - size) / (ROWS - 1);
    const rate = w < 480 ? PER_SECOND / 2 : PER_SECOND;
    const newest = Math.floor(now * rate);
    for (let k = newest; k > newest - CROSSING * rate; k--) {
      const born = k / rate;
      if (isHigh(Math.floor(born)) || isDown(Math.floor(born))) continue;
      const age = now - born;
      const { i, through } = stage(age);
      const fails = noise(k * 11) < 0.06;
      if (fails && i > 1) continue;

      const eased = i === 3 ? 1 - (1 - through) ** 1.9 : through;
      const x = (i + eased) * step;
      const loose = noise(k * 7) * (h - size);
      const lane = ((k * 5) % ROWS) * row;
      const tidy = i === 0 ? 0 : i === 1 ? smooth(through * 2) : 1;
      const y = loose + (lane - loose) * tidy;

      ctx.globalAlpha =
        clamp(age * 1.5) *
        (i < 2 ? 0.8 : 1) *
        (fails && i === 1 ? 1 - smooth(through * 1.6) : 1) *
        (i === 3 ? 1 - smooth((through - 0.82) / 0.18) : 1);
      ctx.fillStyle = i >= 2 ? fine : fails && i === 1 ? warn : plain;
      const trail = i === 2 ? Math.sin(through * Math.PI) * step * 0.1 : 0;
      ctx.beginPath();
      ctx.roundRect(x - trail, y, size + trail, size, size / 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });
  return <canvas ref={ref} />;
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
      <header>
        <span>Sends transactions</span>
        <b data-paused={paused || undefined}>{paused ? 'Paused' : 'Relaying'}</b>
      </header>
      <div className="ag__stream">
        <Stream minute={minute} />
        <ol>
          {STEPS.map(([lead, rest]) => (
            <li key={lead}>
              <b>{lead}</b> {rest}
            </li>
          ))}
        </ol>
      </div>
      <header>
        <span>Checks itself every minute</span>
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
