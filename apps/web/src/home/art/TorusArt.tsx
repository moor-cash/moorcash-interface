import { useRef } from 'react';

import { useSeen } from '../motion';
import { clamp, useCanvas } from './canvas';

/* An elliptic curve's points form a torus over the complex numbers. This one is woven from lines that wind around it. */

const TAU = Math.PI * 2;
const LINES = 54;
const STEPS = 72;
const TUBE = 0.46;
const TILT = 0.98;
const SHADES = 5;
const TONES = ['--art-green', '--art-teal', '--art-azure'];
const COMETS = 7;
const TAIL = 16;

/** The point `u` of the way along line `i`, as x, y and depth. */
function wind(i: number, u: number, t: number): [number, number, number] {
  const a = u * TAU;
  const b = a + (i / LINES) * TAU + t * 0.32;
  const r = 1 + TUBE * Math.cos(b);
  const [x, y, z] = [r * Math.cos(a + t * 0.12), r * Math.sin(a + t * 0.12), TUBE * Math.sin(b)];
  const lean = TILT + Math.sin(t * 0.3) * 0.1;
  return [x, y * Math.cos(lean) - z * Math.sin(lean), y * Math.sin(lean) + z * Math.cos(lean)];
}

export function TorusArt() {
  const ref = useRef<HTMLCanvasElement>(null);
  useCanvas(ref, ({ ctx, w, h, t, color }) => {
    // Fits the widest and tallest the torus gets as it tilts.
    const unit = Math.min(w / 3.03, h / 2.45);
    const px = (p: [number, number, number]) => w / 2 + p[0] * unit * (1 + p[2] * 0.1);
    const py = (p: [number, number, number]) => h / 2 + p[1] * unit * (1 + p[2] * 0.1);
    ctx.lineCap = 'round';

    const paths = Array.from({ length: TONES.length * SHADES }, () => new Path2D());
    for (let i = 0; i < LINES; i++) {
      // Three broad bands of colour, a third of the weave each.
      const tone = Math.floor((i / LINES) * TONES.length);
      let from = wind(i, 0, t);
      for (let s = 1; s <= STEPS; s++) {
        const to = wind(i, s / STEPS, t);
        const near = clamp(((from[2] + to[2]) / 2 + 1.3) / 2.6);
        const path = paths[tone * SHADES + Math.min(SHADES - 1, Math.floor(near * SHADES))]!;
        path.moveTo(px(from), py(from));
        path.lineTo(px(to), py(to));
        from = to;
      }
    }
    const [far, close] = [Number(color('--far')), Number(color('--near'))];
    paths.forEach((path, i) => {
      const near = (i % SHADES) / (SHADES - 1);
      ctx.strokeStyle = color(TONES[Math.floor(i / SHADES)]!);
      ctx.globalAlpha = far + near ** 2 * (close - far);
      ctx.lineWidth = 0.7 + near * 0.55;
      ctx.stroke(path);
    });

    for (let c = 0; c < COMETS; c++) {
      const line = c * Math.floor(LINES / COMETS);
      const head = (t * 0.085 + c / COMETS) % 1;
      ctx.strokeStyle = color('--ink');
      for (let s = 0; s < TAIL; s++) {
        const [a, b] = [wind(line, head - s * 0.006, t), wind(line, head - (s + 1) * 0.006, t)];
        ctx.globalAlpha = (1 - s / TAIL) ** 2 * clamp((a[2] + 0.7) / 1.4) * 0.9;
        ctx.lineWidth = 2.4 * (1 - s / TAIL) + 0.4;
        ctx.beginPath();
        ctx.moveTo(px(a), py(a));
        ctx.lineTo(px(b), py(b));
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  });
  return <canvas ref={ref} className="art-torus" />;
}

/** The two curves as levels: the one Moor uses, and the one many systems still run on. */
export function LevelBars() {
  const ref = useRef<HTMLDListElement>(null);
  const seen = useSeen(ref);
  return (
    <dl ref={ref} className="art-levels">
      {[
        { curve: 'BLS12-381', level: '128-bit-class', bits: 128 },
        { curve: 'BN254', level: 'about 100-bit', bits: 100 },
      ].map((l) => (
        <div key={l.curve} data-ours={l.bits === 128 || undefined}>
          <dt>{l.curve}</dt>
          <dd>{l.level}</dd>
          <dd aria-hidden="true">
            <span style={{ transform: `scaleX(${seen ? l.bits / 128 : 0})` }} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
