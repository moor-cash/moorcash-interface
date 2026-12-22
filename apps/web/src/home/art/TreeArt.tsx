import { useRef } from 'react';

import { useTicker } from '../motion';

/** Levels drawn, of the real tree's 32. */
const DEPTH = 6;
const LEAVES = 2 ** DEPTH;
const RADIUS = 70;
/** How long one note's proof stays up, in ms; the climb itself is timed in tech.css. */
const TURN = 4200;

type Point = [x: number, y: number];

/** A point on ring `level`; the root's ring is the centre. */
function polar(level: number, turn: number): Point {
  const r = (RADIUS * level) / DEPTH;
  const a = turn * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
}
const turnOf = (level: number, i: number) => (i + 0.5) / 2 ** level;
const at = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** From node `i` of a level in to its parent, leaving and arriving along the spokes. */
function climb(level: number, i: number) {
  const own = turnOf(level, i);
  const parent = level === 1 ? own : turnOf(level - 1, i >> 1);
  const [near, far] = [polar(level - 0.5, own), polar(level - 0.5, parent)];
  return `C${at(near)} ${at(far)} ${at(polar(level - 1, parent))}`;
}

const BRANCHES = Array.from({ length: DEPTH }, (_, n) => n + 1)
  .flatMap((level) =>
    Array.from(
      { length: 2 ** level },
      (_, i) => `M${at(polar(level, turnOf(level, i)))}${climb(level, i)}`,
    ),
  )
  .join('');
const RIM = Array.from({ length: LEAVES }, (_, i) => polar(DEPTH, turnOf(DEPTH, i)));

/** One note's way to the root, and the neighbour it is hashed with at each level. */
function proofOf(leaf: number) {
  const steps = Array.from({ length: DEPTH }, (_, n) => ({ level: DEPTH - n, i: leaf >> n }));
  return {
    note: polar(DEPTH, turnOf(DEPTH, leaf)),
    path: `M${at(polar(DEPTH, turnOf(DEPTH, leaf)))}${steps.map((s) => climb(s.level, s.i)).join('')}`,
    siblings: steps.map((s) => polar(s.level, turnOf(s.level, s.i ^ 1))),
  };
}

/** The hash tree seen from above: notes around the rim, the root in the middle, and one note at a time proven. */
export function TreeArt() {
  const ref = useRef<SVGSVGElement>(null);
  const leaf = (21 + useTicker(ref, TURN) * 27) % LEAVES;
  const { note, path, siblings } = proofOf(leaf);
  return (
    <svg ref={ref} viewBox="-76 -76 152 152" className="art-tree" aria-hidden="true">
      <path d={BRANCHES} />
      {RIM.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.1" />
      ))}
      <g key={leaf}>
        {siblings.map(([x, y], n) => (
          <circle
            key={n}
            cx={x}
            cy={y}
            r="2.4"
            data-part="sibling"
            style={{ animationDelay: `${n * 0.2}s` }}
          />
        ))}
        <path d={path} pathLength="1" data-part="path" />
        <circle cx={note[0]} cy={note[1]} r="3.2" data-part="note" />
        <circle r="8.5" data-part="ring" />
      </g>
      <circle r="4.4" data-part="root" />
    </svg>
  );
}
