import { useEffect, useRef } from 'react';
import createGlobe from 'cobe';

import { useLive } from '../motion';
import { clamp, randoms, useCanvas } from './canvas';
import { Logo, type LogoName } from './frame';

type Place = [lat: number, lon: number];
type Vector = [x: number, y: number, z: number];
type Route = { from: Place; to: Place; color: string; token?: LogoName };

const GREEN = '0 200 5';
const ROSE = '255 62 110';
const AZURE = '30 130 255';
const TEAL = '10 178 146';
const ORANGE = '247 104 20';

/** Example payments all the way around the globe; the amounts stay hidden, as they do in the pool. */
const ROUTES: Route[] = [
  { from: [40.7, -74], to: [51.5, 0], token: 'usdc', color: GREEN },
  { from: [35.7, 139.7], to: [1.35, 103.8], color: TEAL },
  { from: [-23.5, -46.6], to: [14.7, -17.4], color: ROSE },
  { from: [25.2, 55.3], to: [48.2, 16.4], color: AZURE },
  { from: [37.8, -122.4], to: [21.3, -157.9], token: 'uni', color: ROSE },
  { from: [22.3, 114.2], to: [19, 72.9], token: 'usdg', color: AZURE },
  { from: [64.1, -21.9], to: [45.5, -73.6], token: 'usdt', color: TEAL },
  { from: [-33.9, 151.2], to: [13.8, 100.5], color: ORANGE },
  { from: [19.4, -99.1], to: [38.7, -9.1], token: 'dai', color: ORANGE },
  { from: [28.6, 77.2], to: [55.8, 37.6], token: 'eth', color: ROSE },
  { from: [30, 31.2], to: [6.5, 3.4], color: AZURE },
  { from: [37.6, 127], to: [61.2, -149.9], token: 'wbtc', color: ORANGE },
  { from: [34, -118.2], to: [4.7, -74.1], color: GREEN },
  { from: [-26.2, 28], to: [-6.2, 106.8], color: GREEN },
];

/** Matches --globe in art.css. */
const SIZE = 800;
/** cobe draws its globe at 0.8 of the half-width. */
const REACH = (SIZE / 2) * 0.8;
const THETA = 0.32;
const TAU = Math.PI * 2;
const rad = (deg: number) => (deg * Math.PI) / 180;
const rgb = (color: string, alpha: number) => `rgb(${color} / ${alpha})`;

/** One turn of the globe, and the longitude it starts from. */
const SPIN = 26_000;
const START = rad(-18);
const phi = (now: number) => 1.5 * Math.PI - START + (now / SPIN) * TAU;

/** Where a place is by the rotation cobe applies, in globe radii; z is above zero on the near side. */
function locate([lat, lon]: Place, turn: number): Vector {
  const x = Math.cos(rad(lat)) * Math.cos(turn + rad(lon));
  const depth = -Math.cos(rad(lat)) * Math.sin(turn + rad(lon));
  return [
    x,
    Math.cos(THETA) * Math.sin(rad(lat)) - Math.sin(THETA) * depth,
    Math.sin(THETA) * Math.sin(rad(lat)) + Math.cos(THETA) * depth,
  ];
}
const onCanvas = ([x, y, z]: Vector) => ({
  x: SIZE / 2 + x * REACH,
  y: SIZE / 2 - y * REACH,
  z,
  hidden: z < 0 && Math.hypot(x, y) < 1,
});

/** The way from one place to another, over the ground: longer ways climb higher. */
function pathOf(from: Vector, to: Vector) {
  const sum = from.map((v, i) => v + to[i]!) as Vector;
  const length = Math.hypot(...sum) || 1;
  const top = 1.16 + (1 - length / 2) * 0.7;
  const peak = sum.map((v) => (v / length) * top) as Vector;
  return (t: number) =>
    onCanvas(
      from.map((v, i) => (1 - t) ** 2 * v + 2 * (1 - t) * t * peak[i]! + t ** 2 * to[i]!) as Vector,
    );
}

const CYCLE = 7600;
const FLY = 0.26;
const REST = 0.34;
const LEAVE = 0.14;
const LAND = FLY * 0.92;
const ease = (t: number) => 1 - (1 - t) ** 3;
const glide = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);

/** Where route `i` is in its flight at `now`: the drawn stretch, and how far its landing has played, 0 to 1. */
function flight(now: number, i: number) {
  const t = (now / CYCLE + i / ROUTES.length) % 1;
  return {
    head: glide(clamp(t / FLY)),
    tail: glide(clamp((t - FLY - REST) / LEAVE)),
    landing: clamp((t - LAND) / (REST + FLY - LAND)),
    landed: t > LAND && t < FLY + REST,
  };
}

const STEPS = 56;

/** The lines in flight: a ribbon that brightens toward its head, and the light that leads it. */
function drawFlights(ctx: CanvasRenderingContext2D, now: number, turn: number) {
  ROUTES.forEach((r, i) => {
    const { head, tail } = flight(now, i);
    if (head === 0 || tail === 1) return;
    const at = pathOf(locate(r.from, turn), locate(r.to, turn));
    // One stroke for the whole line, so its translucent colour has no joints; the brighter stretches go over it.
    ctx.strokeStyle = rgb(r.color, 0.6);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let from = at(tail);
    ctx.moveTo(from.x, from.y);
    for (let s = 1; s <= STEPS; s++) {
      const to = at(tail + ((head - tail) * s) / STEPS);
      if (from.hidden || to.hidden) ctx.moveTo(to.x, to.y);
      else ctx.lineTo(to.x, to.y);
      from = to;
    }
    ctx.stroke();

    from = at(tail);
    for (let s = 1; s <= STEPS; s++) {
      const k = s / STEPS;
      const to = at(tail + (head - tail) * k);
      // A brighter stretch keeps running along the line after it has landed.
      const run = Math.max(0, 1 - Math.abs(k - ((now / 1100 + i * 0.3) % 1.3)) * 7);
      const lead = head < 1 ? k ** 3 : 0;
      const bright = Math.max(lead, run);
      if (bright > 0.02 && !from.hidden && !to.hidden) {
        ctx.strokeStyle = rgb(r.color, bright);
        ctx.lineWidth = 1.1 + lead * 1.5 + run * 0.9;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      }
      from = to;
    }
    if (head < 1 && !from.hidden) {
      ctx.fillStyle = rgb(r.color, 0.2);
      ctx.beginPath();
      ctx.arc(from.x, from.y, 7, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgb(r.color, 1);
      ctx.beginPath();
      ctx.arc(from.x, from.y, 3, 0, TAU);
      ctx.fill();
    }
  });
}

const SPARKS = 10;

/** Where payments start and land: a point on the ground, rings that open from it, and sparks thrown up. */
function drawLandings(ctx: CanvasRenderingContext2D, now: number, turn: number) {
  ROUTES.forEach((r, i) => {
    const { landed, landing, head } = flight(now, i);
    const spots = head > 0 ? [r.from, ...(landed ? [r.to] : [])] : [];
    spots.forEach((place) => {
      const p = onCanvas(locate(place, turn));
      if (p.z < 0.05) return;
      ctx.fillStyle = rgb(r.color, 1);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6, 0, TAU);
      ctx.fill();
    });
    const at = onCanvas(locate(r.to, turn));
    if (!landed || at.z < 0.05) return;
    const outward = Math.atan2(at.y - SIZE / 2, at.x - SIZE / 2);
    for (let k = 0; k < 3; k++) {
      const age = landing * 1.7 - k * 0.24;
      if (age <= 0 || age >= 1) continue;
      const size = 3 + ease(age) * 26;
      ctx.strokeStyle = rgb(r.color, (1 - age) * 0.95);
      ctx.lineWidth = 1.5 * (1 - age) + 0.4;
      ctx.beginPath();
      // The ring lies on the sphere, so it flattens toward the edge.
      ctx.ellipse(at.x, at.y, size * Math.max(at.z, 0.25), size, outward, 0, TAU);
      ctx.stroke();
    }
    const age = landing * 3.2;
    if (age >= 1) return;
    for (let k = 0; k < SPARKS; k++) {
      const a = (k / SPARKS) * TAU + i;
      const far = ease(age) * (14 + ((k * 7) % 5) * 4);
      ctx.fillStyle = rgb(r.color, 1 - age);
      ctx.beginPath();
      ctx.arc(at.x + Math.cos(a) * far, at.y + Math.sin(a) * far, 1.5 * (1 - age) + 0.3, 0, TAU);
      ctx.fill();
    }
  });
}

const BANDS = [GREEN, ROSE, AZURE];
const SWEEP = 6400;

/** Colour for the ground dots alone: a wave from every landing, and a band that sweeps across now and then. */
function drawTint(ctx: CanvasRenderingContext2D, now: number, turn: number) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  const pass = Math.floor(now / SWEEP);
  const x = ((now % SWEEP) / SWEEP) * SIZE * 1.9 - SIZE * 0.35;
  const color = BANDS[pass % BANDS.length]!;
  const band = ctx.createLinearGradient(x - 110, 0, x + 40, 60);
  band.addColorStop(0, rgb(color, 0));
  band.addColorStop(0.75, rgb(color, 0.95));
  band.addColorStop(1, rgb(color, 0));
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, SIZE, SIZE);

  ROUTES.forEach((r, i) => {
    const { landed, landing } = flight(now, i);
    const at = onCanvas(locate(r.to, turn));
    if (!landed || at.z < 0.05) return;
    const outer = 14 + ease(landing) * 120;
    const wave = ctx.createRadialGradient(0, 0, Math.max(0, outer - 70), 0, 0, outer);
    wave.addColorStop(0, rgb(r.color, 0));
    wave.addColorStop(0.7, rgb(r.color, 1 - landing ** 2));
    wave.addColorStop(1, rgb(r.color, 0));
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(Math.atan2(at.y - SIZE / 2, at.x - SIZE / 2));
    ctx.scale(Math.max(at.z, 0.25), 1);
    ctx.fillStyle = wave;
    ctx.fillRect(-outer, -outer, outer * 2, outer * 2);
    ctx.restore();
  });
}

/** Screen pixels a label needs on either side of its place, and the part of the globe it may stand on. */
const LABEL = { left: 40, right: { wide: 214, narrow: 176 }, top: 130, bottom: 320 };

/** Private payments crossing a dotted globe. It draws only while it is on screen. */
export function PaymentsGlobe({ scale = 1 }: { scale?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLCanvasElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const draw = useRef<((now: number) => void) | null>(null);
  const clock = useRef(2600);
  const live = useLive(host, 0.1);

  useEffect(() => {
    const box = ink.current;
    const over = sky.current;
    const ctx = over?.getContext('2d');
    const wash = tint.current?.getContext('2d');
    if (!box || !over || !ctx || !wash) return;
    // cobe wraps its canvas in a node of its own, so both are made here and removed together.
    const mount = document.createElement('div');
    const canvas = document.createElement('canvas');
    mount.append(canvas);
    box.prepend(mount);
    const ratio = Math.min((window.devicePixelRatio || 1) * scale, 2);
    over.width = SIZE * ratio;
    over.height = SIZE * ratio;
    let globe: ReturnType<typeof createGlobe>;
    try {
      globe = createGlobe(canvas, {
        width: SIZE,
        height: SIZE,
        devicePixelRatio: ratio,
        phi: phi(clock.current),
        theta: THETA,
        dark: 0,
        diffuse: 1,
        shading: 0,
        mapSamples: Math.round(26_000 * scale),
        mapBrightness: 3.4,
        mapFade: 0.12,
        baseColor: [1, 1, 1],
        mapColor: [0, 0, 0],
        glowColor: [1, 1, 1],
        markerColor: [0, 0, 0],
        markers: [],
      });
    } catch {
      // No WebGL: the section keeps its specks and copy.
      mount.remove();
      return;
    }
    draw.current = (now) => {
      const turn = phi(now);
      globe.update({ phi: turn });
      drawTint(wash, now, turn);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);
      drawFlights(ctx, now, turn);
      drawLandings(ctx, now, turn);
      // The section shows less than the whole globe; a label that would cross its edge waits for the next flight.
      const zoom = host.current?.currentCSSZoom ?? 1;
      const right = scale > 1 ? LABEL.right.wide : LABEL.right.narrow;
      const half = (host.current?.parentElement?.clientWidth ?? SIZE) / zoom / 2;
      const shown: { x: number; y: number }[] = [];
      ROUTES.forEach((r, i) => {
        const label = labels.current[i];
        if (!label) return;
        const at = onCanvas(locate(r.to, turn));
        const fits =
          at.x > SIZE / 2 - half + LABEL.left / zoom &&
          at.x < SIZE / 2 + half - right / zoom &&
          at.y > LABEL.top &&
          at.y < LABEL.bottom;
        label.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
        const free = shown.every(
          (s) => Math.abs(s.x - at.x) > LABEL.right.wide / zoom || Math.abs(s.y - at.y) > 64 / zoom,
        );
        const on = flight(now, i).landed && at.z > 0.25 && fits && free;
        if (on) shown.push(at);
        label.toggleAttribute('data-on', on);
      });
    };
    draw.current(clock.current);
    canvas.dataset.ready = '';
    return () => {
      draw.current = null;
      globe.destroy();
      mount.remove();
    };
  }, [scale]);

  useEffect(() => {
    if (!live) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function frame(t) {
      clock.current += Math.min(t - last, 64);
      last = t;
      draw.current?.(clock.current);
      raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [live]);

  return (
    <div ref={host} className="art-globe" style={{ zoom: scale }}>
      <div ref={ink} className="art-globe__ink">
        <canvas ref={tint} width={SIZE} height={SIZE} className="art-globe__tint" />
      </div>
      <canvas ref={sky} className="art-globe__sky" />
      {ROUTES.map(
        (r, i) =>
          r.token && (
            <div
              key={r.token}
              ref={(n) => {
                labels.current[i] = n;
              }}
              className="art-label"
              style={{ color: `rgb(${r.color})` }}
            >
              <div>
                <i className="art-label__stem" />
                <p>
                  <Logo name={r.token} size={30} />
                  <span>
                    <b>{r.token.toUpperCase()}</b>
                    <small>Amount hidden</small>
                  </span>
                  <span className="art-label__seal">
                    {Array.from({ length: 12 }, (_, k) => (
                      <i key={k} style={{ animationDelay: `${((k * 5) % 12) * -0.17}s` }} />
                    ))}
                  </span>
                </p>
              </div>
            </div>
          ),
      )}
    </div>
  );
}

const SPECKS = 240;
const SCATTER = randoms(SPECKS * 4, 23);

/** Dark specks around the globe that twinkle and drift. None are drawn where the globe stands. */
export function Specks({ globe }: { globe: { y: number; radius: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useCanvas(ref, ({ ctx, w, h, t, color }) => {
    ctx.fillStyle = color('--ink');
    // A narrow screen has less sky, so it holds fewer of them.
    const count = SPECKS * clamp(w / 1200, 0.35, 1);
    for (let i = 0; i < count; i++) {
      const size = SCATTER[i * 4 + 2]!;
      const phase = SCATTER[i * 4 + 3]! * TAU;
      const x = (SCATTER[i * 4]! * w + t * (2 + size * 5)) % w;
      const y = SCATTER[i * 4 + 1]! * h;
      const clear = (Math.hypot(x - w / 2, y - globe.y) - globe.radius) / 30;
      if (clear <= 0) continue;
      const light = 0.5 + 0.5 * Math.sin(t * (0.7 + size) + phase);
      ctx.globalAlpha = (0.2 + light * 0.65) * Math.min(1, clear) * Math.min(1, (h - y) / 160);
      ctx.beginPath();
      ctx.arc(x, y, 0.7 + size ** 3 * 1.7, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });
  return <canvas ref={ref} className="art-specks" />;
}
