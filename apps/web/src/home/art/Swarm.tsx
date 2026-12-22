import { useRef } from 'react';
import type { MotionValue } from 'motion/react';

import { clamp, randoms, smooth, useCanvas } from './canvas';

/* One swarm of dots in three shapes: the pool, the circuit and the chain. */

const SIDE = 14;
const N = SIDE ** 3;
const TAU = Math.PI * 2;

const LATE = randoms(N, 7);
const DRIFT = randoms(N * 3, 11);
/** The dots that stand for your deposit. */
const YOURS = Uint8Array.from(LATE, (r) => (r > 0.955 ? 1 : 0));

/* The pool: rings with the same spacing between dots, so outer rings hold more. */
const RINGS = 24;
const POOL = (() => {
  const radius = new Float32Array(N);
  const angle = new Float32Array(N);
  const radii = Array.from({ length: RINGS }, (_, i) => 0.16 + (i / (RINGS - 1)) * 1.44);
  const total = radii.reduce((a, b) => a + b, 0);
  let [n, share] = [0, 0];
  radii.forEach((r) => {
    share += (r / total) * N;
    const end = Math.min(N, Math.round(share));
    const count = end - n;
    for (let k = 0; n < end; n++, k++) {
      radius[n] = r;
      angle[n] = (k / count) * TAU;
    }
  });
  return { radius, angle };
})();

/* The chain: blocks drawn as the shells of small cubes. */
const BLOCKS = 5;
const SHELL = 10;
const CHAIN = (() => {
  const shell: [number, number, number][] = [];
  const at = (i: number) => (i / (SHELL - 1)) * 2 - 1;
  for (let x = 0; x < SHELL; x++)
    for (let y = 0; y < SHELL; y++)
      for (let z = 0; z < SHELL; z++)
        if ([x, y, z].some((v) => v === 0 || v === SHELL - 1)) shell.push([at(x), at(y), at(z)]);
  const points = new Float32Array(N * 3);
  const block = new Uint8Array(N);
  for (let n = 0; n < N; n++) {
    const b = n % BLOCKS;
    // Blocks take their shell's points in a scattered order, so each is evenly covered.
    const [x, y, z] = shell[(Math.floor(n / BLOCKS) * 191) % shell.length]!;
    points.set([(b - (BLOCKS - 1) / 2) * 0.74 + x * 0.25, y * 0.25, z * 0.25], n * 3);
    block[n] = b;
  }
  return { points, block };
})();

const at = new Float32Array(3);

/** Puts dot `n` of a shape into `at`, turned to where the shape is at time `t`. */
function place(shape: number, n: number, t: number) {
  if (shape === 0) {
    const r = POOL.radius[n]!;
    const a = POOL.angle[n]! + (t * 0.16) / (0.35 + r);
    at[0] = Math.cos(a) * r;
    at[1] = -0.05 + Math.sin(r * 7.5 - t * 2.1) * 0.055;
    at[2] = Math.sin(a) * r;
    return;
  }
  const unit = (i: number) => (i / (SIDE - 1) - 0.5) * 1.22;
  const [x, y, z, turn] =
    shape === 1
      ? [
          unit(n % SIDE),
          unit(Math.floor(n / SIDE) % SIDE),
          unit(Math.floor(n / SIDE ** 2)),
          0.6 + t * 0.22,
        ]
      : [
          CHAIN.points[n * 3]!,
          CHAIN.points[n * 3 + 1]!,
          CHAIN.points[n * 3 + 2]!,
          -0.42 + Math.sin(t * 0.35) * 0.14,
        ];
  at[0] = x * Math.cos(turn) + z * Math.sin(turn);
  at[1] = y;
  at[2] = z * Math.cos(turn) - x * Math.sin(turn);
}

/** How strongly a dot is lit at `p` steps in: the pool's crests, a plane sweeping the circuit, the newest block. */
function light(shape: number, n: number, t: number, p: number) {
  if (shape === 0) return Math.max(0, Math.sin(POOL.radius[n]! * 7.5 - t * 2.1)) ** 6 * 0.8;
  if (shape === 1) {
    const layer = (n % SIDE) + (Math.floor(n / SIDE) % SIDE) * 0.35;
    const sweep = (p - 1.15) * 34 - 2;
    return Math.exp(-((layer - sweep) ** 2) / 5);
  }
  // Blocks are checked one after another, up to the newest.
  return (
    smooth((p - 2.2 - CHAIN.block[n]! * 0.1) / 0.12) * (CHAIN.block[n] === BLOCKS - 1 ? 1 : 0.25)
  );
}

const PITCH = 0.46;
const [SIN, COS] = [Math.sin(PITCH), Math.cos(PITCH)];
const SHADES = 5;
const TONES = ['--ink', '--art-green', '--art-orange'];

/** How far either side of a step's edge the swarm is between two shapes. */
const CHANGE = 0.3;

/** The swarm, shaped by how far the page has scrolled through its three steps. */
export function Swarm({ progress, step }: { progress: MotionValue<number>; step: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const eased = useRef(0);
  const lean = useRef({ x: 0, to: 0 });

  useCanvas(ref, ({ ctx, w, h, t: clock, still, color }) => {
    // Trailing the scroll a little rounds off the steps of a mouse wheel.
    eased.current += (progress.get() * 3 - eased.current) * 0.14;
    const p = still ? step + 0.5 : eased.current;
    const to = p < 1.5 ? 1 : 2;
    const from = to - 1;
    const change = clamp((p - to + CHANGE) / (2 * CHANGE));
    // Scrolling turns the shapes; left alone they barely move.
    const t = clock * 0.3 + p * 3.2;
    lean.current.x += (lean.current.to - lean.current.x) * 0.06;
    const [sinY, cosY] = [Math.sin(lean.current.x), Math.cos(lean.current.x)];
    const unit = Math.min(w / 4.2, h / 1.72);
    // Dots shrink with the drawing, so it stays as airy on a phone.
    const dot = clamp(unit / 200, 0.55, 1);
    const paths = Array.from({ length: TONES.length * SHADES }, () => new Path2D());

    for (let n = 0; n < N; n++) {
      place(to, n, t);
      let [x, y, z] = [at[0]!, at[1]!, at[2]!];
      const k = smooth((change - LATE[n]! * 0.45) / 0.55);
      if (k < 1) {
        place(from, n, t);
        // Each dot bows out on its own side on the way, so the swarm opens like a cloud.
        const bow = Math.sin(k * Math.PI) * 0.55;
        x = at[0]! + (x - at[0]!) * k + (DRIFT[n * 3]! - 0.5) * bow;
        y = at[1]! + (y - at[1]!) * k + (DRIFT[n * 3 + 1]! - 0.5) * bow;
        z = at[2]! + (z - at[2]!) * k + (DRIFT[n * 3 + 2]! - 0.5) * bow;
      }
      const yours = from === 0 && YOURS[n] === 1 && k < 0.6;
      if (yours) y += (1 - smooth((p - 0.05 - (LATE[n]! - 0.955) * 7) / 0.28)) * 0.75;

      const [xr, zr] = [x * cosY + z * sinY, z * cosY - x * sinY];
      const depth = y * SIN + zr * COS;
      const near = 1 / (1 - depth * 0.16);
      const px = w / 2 + xr * unit * near;
      const py = h / 2 - (y * COS - zr * SIN) * unit * near;

      const lit = light(k < 0.5 ? from : to, n, t, p);
      const tone = yours ? 2 : lit > 0.3 ? 1 : 0;
      const shade = clamp((depth + 1.3) / 2.6) * 0.75 + (tone ? 0.35 : 0);
      const size =
        dot * (0.8 + clamp((depth + 1.3) / 2.6) * 0.95 + lit * 0.7) * (tone === 2 ? 1.7 : 1);
      const path = paths[tone * SHADES + Math.min(SHADES - 1, Math.floor(shade * SHADES))]!;
      path.moveTo(px + size, py);
      path.arc(px, py, size, 0, TAU);
    }

    paths.forEach((path, i) => {
      ctx.fillStyle = color(TONES[Math.floor(i / SHADES)]!);
      ctx.globalAlpha = 0.16 + ((i % SHADES) / (SHADES - 1)) * 0.84;
      ctx.fill(path);
    });
    ctx.globalAlpha = 1;
  });

  return (
    <canvas
      ref={ref}
      className="art-swarm"
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        lean.current.to = ((e.clientX - box.left) / box.width - 0.5) * 0.7;
      }}
      onPointerLeave={() => {
        lean.current.to = 0;
      }}
    />
  );
}
