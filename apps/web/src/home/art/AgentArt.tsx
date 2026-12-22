import { useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { EASE, useTicker } from '../motion';
import './agent.css';
import { clamp, randoms, useCanvas } from './canvas';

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
/** Minutes on the board's clock a transaction takes from one step to the next. */
const STEP_TIME = 1.5;
const CROSSING = STEP_TIME * (STEPS.length - 1);
/** Room for a step's ring at the canvas edge. */
const NODE = 8;

/** Whether a transaction came in that minute. None do while the agent is paused or not answering. */
const arrives = (minute: number) =>
  !isHigh(minute) && !isDown(minute) && NOISE[(((minute * 13) % 997) + 997) % 997]! < 0.62;

/** Along the track in steps: a short stop at each one, then on to the next. */
function along(age: number) {
  const step = Math.min(Math.floor(age / STEP_TIME), STEPS.length - 1);
  const moving = clamp((age / STEP_TIME - step - 0.35) / 0.65);
  return Math.min(step + moving * moving * (3 - 2 * moving), STEPS.length - 1);
}

/** Transactions crossing the four steps, on the same clock as the checks below. */
function Track({ minute }: { minute: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef({ minute, at: 0 });
  useCanvas(ref, ({ ctx, w, h, t, still, color }) => {
    if (last.current.minute !== minute) last.current = { minute, at: t };
    const now = minute + (still ? 0 : clamp(t - last.current.at));
    const gap = w / STEPS.length;
    const y = h / 2;
    const [line, fine] = [color('--hm-edge'), color('--art-green')];
    ctx.fillStyle = line;
    ctx.fillRect(NODE, y - 0.5, gap * (STEPS.length - 1), 1);

    const lit = STEPS.map(() => 0);
    ctx.fillStyle = fine;
    for (let i = minute; i > minute - CROSSING - 2; i--) {
      if (!arrives(i)) continue;
      const age = now - i;
      const at = along(age);
      const x = NODE + at * gap;
      const nearest = Math.round(at);
      lit[nearest] = Math.max(lit[nearest]!, 1 - Math.abs(at - nearest) * 5);
      ctx.globalAlpha = clamp(age * 3) * clamp((CROSSING + 0.9 - age) * 2);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    lit.forEach((on, i) => {
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = on > 0 ? fine : line;
      ctx.beginPath();
      ctx.arc(NODE + i * gap, y, 6.5, 0, Math.PI * 2);
      ctx.stroke();
    });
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
      <div className="ag__track">
        <Track minute={minute} />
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
