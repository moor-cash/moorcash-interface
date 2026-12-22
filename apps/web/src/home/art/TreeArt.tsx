import { useRef } from 'react';

import { useTicker } from '../motion';

/** Levels drawn, of the real tree's 32. */
const DEPTH = 4;
const LEAVES = 2 ** DEPTH;
/** The size of the round bars two rows down, so every row of the list is as tall as the next. */
const WIDTH = 168;
const HEIGHT = 48;
const INSET = 5;
/** Neighbours are marked this far along their branch, clear of the note right beside the first one. */
const MARK = 10;
/** How long one note's proof stays up, in ms; the climb itself is timed in tech.css. */
const TURN = 4200;

type Point = [x: number, y: number];

/** Node `i` of a level: the notes stand on the left, level `DEPTH`, and the root on the right, level 0. */
const node = (level: number, i: number): Point => [
  INSET + ((WIDTH - INSET * 2) * (DEPTH - level)) / DEPTH,
  ((i + 0.5) * HEIGHT) / 2 ** level,
];

/** From node `i` of a level to its parent: along, across to meet its neighbour, along again. */
function climb(level: number, i: number) {
  const [x] = node(level, i);
  const [parentX, parentY] = node(level - 1, i >> 1);
  return `H${(x + parentX) / 2}V${parentY}H${parentX}`;
}

const BRANCHES = Array.from({ length: DEPTH }, (_, n) => n + 1)
  .flatMap((level) =>
    Array.from({ length: 2 ** level }, (_, i) => `M${node(level, i).join(' ')}${climb(level, i)}`),
  )
  .join('');
const NOTES = Array.from({ length: LEAVES }, (_, i) => node(DEPTH, i));
const [ROOT_X, ROOT_Y] = node(0, 0);

/** One note's way to the root, and the neighbour it is hashed with at each level. */
function proofOf(leaf: number) {
  const steps = Array.from({ length: DEPTH }, (_, n) => ({ level: DEPTH - n, i: leaf >> n }));
  return {
    note: node(DEPTH, leaf),
    path: `M${node(DEPTH, leaf).join(' ')}${steps.map((s) => climb(s.level, s.i)).join('')}`,
    siblings: steps.map(({ level, i }): Point => {
      const [x, y] = node(level, i ^ 1);
      return [x + MARK, y];
    }),
  };
}

/** The hash tree on its side: notes down the left, the root on the right, and one note at a time proven. */
export function TreeArt() {
  const ref = useRef<SVGSVGElement>(null);
  const leaf = (5 + useTicker(ref, TURN) * 7) % LEAVES;
  const { note, path, siblings } = proofOf(leaf);
  return (
    <svg ref={ref} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="art-tree" aria-hidden="true">
      <path d={BRANCHES} />
      {NOTES.map(([x, y]) => (
        <circle key={y} cx={x} cy={y} r="1" />
      ))}
      <g key={leaf}>
        <path d={path} pathLength="1" data-part="path" />
        {siblings.map(([x, y], n) => (
          <circle
            key={n}
            cx={x}
            cy={y}
            r="2"
            data-part="sibling"
            style={{ animationDelay: `${n * 0.3}s` }}
          />
        ))}
        <circle cx={note[0]} cy={note[1]} r="2.6" data-part="note" />
      </g>
      <circle cx={ROOT_X} cy={ROOT_Y} r="3.6" data-part="root" />
    </svg>
  );
}
