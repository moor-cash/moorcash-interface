import { prefersReducedMotion } from '../../lib/motion';
import { clamp } from './canvas';
import { FRAGMENT, VERTEX } from './sloganShader';

/** One word of the slogan: where it stands in the heading, and its own row in the atlas. CSS pixels. */
type Word = { text: string; x: number; y: number; w: number };

const FAMILY = 'Michroma';
// Everything below is in em. The letters are heavier than the typeface comes, and slanted.
const TRACK = 0.025;
const STROKE = 0.08;
const SLANT = 0.22;
const SPACE = 0.3;
/** How far apart the scan lines are. */
const SCAN = 0.05;
/** Air around a word in the atlas, and what it cuts out of the line it lies on. */
const INSET = 0.28;
const HALO = 0.042;
/** Room over and under the lines for accents of the letters and their tails. */
const RISE = 0.3;
const TAIL = 0.34;

const WIDE = [
  ['Money', 'Onchain'],
  ['Origin', 'Redacted'],
];
const TALL = WIDE.flat().map((word) => [word]);
/** Phones stack the four words. */
const PHONE = 768;
/** How far the second line lies over the first, and how far stacked lines are set in. */
const OVERLAP = 0.12;
const INDENT = 0.15;
/** Where the tail of the "y" ends, before the end of "Money": the second line starts there, so nothing covers it. */
const TAIL_OF_Y = 0.12;

/** The slogan is uncovered while its top crosses this stretch of the screen. */
const OPENS = 0.74;
const OPEN = 0.24;

/** Seconds from one payment to the next, and their colours, which the globe below shares. */
const LOOP = 7.6;
const PAYMENTS = [
  [0, 200, 5],
  [247, 104, 20],
  [30, 130, 255],
  [10, 178, 146],
].map((color) => color.map((v) => v / 255));

const smoother = (n: number) => {
  const k = clamp(n);
  return k ** 3 * (k * (k * 6 - 15) + 10);
};
const font = (size: number) => `400 ${size}px "${FAMILY}", "Inter Variable", sans-serif`;

/** Asks for the drawing program, and returns what waits for it: called later, once it is ready, that costs nothing. */
function compile(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return () => (gl.getProgramParameter(program, gl.LINK_STATUS) ? prepare(gl, program) : null);
}

/** Sets the program up, and returns the function that hands it a value. */
function prepare(gl: WebGL2RenderingContext, program: WebGLProgram) {
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.enable(gl.BLEND);

  const places = new Map<string, WebGLUniformLocation | null>();
  return (name: string, ...v: number[]) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    const place = places.get(name)!;
    if (v.length === 4) gl.uniform4f(place, v[0]!, v[1]!, v[2]!, v[3]!);
    else if (v.length === 3) gl.uniform3f(place, v[0]!, v[1]!, v[2]!);
    else if (v.length === 2) gl.uniform2f(place, v[0]!, v[1]!);
    else gl.uniform1f(place, v[0]!);
  };
}

/**
 * Sets the slogan's words in the heading and draws them over it.
 *
 * At first every word is one long exposure that nobody can read. Scrolling uncovers it, the first line and then the
 * second, and scrolling back covers it again. Once it is open, a payment lights its way along the first line, "Origin"
 * is covered until nothing in it can be read, and the payment comes out in "Redacted".
 *
 * The words stay in the page, under the canvas, for search and for browsers that cannot draw this: `data-drawn` on the
 * heading says the canvas has taken over.
 */
export function inkSlogan(title: HTMLElement, spans: HTMLElement[]) {
  const still = prefersReducedMotion();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  title.append(canvas);
  const gl = canvas.getContext('webgl2', { antialias: false });
  const pen = document.createElement('canvas').getContext('2d');
  let program = gl && compile(gl);
  let set: ReturnType<typeof prepare> | null = null;

  let words: Word[] = [];
  let ink = [0, 0, 0];
  let [em, cap, dpr, side, lift, row] = [0, 0, 1, 0, 0, 0];
  let laidOut = '';
  let reveal = still ? 1 : 0;
  let paying = 0;
  let openedAt: number | null = null;
  const pointer = { x: 0, y: 0, toX: 0, toY: 0, over: false, touch: 0 };

  const wordWidth = (text: string) => pen!.measureText(text).width / 100 - TRACK;

  /** Sizes the letters to the heading and gives every word its place. */
  function arrange() {
    const full = title.clientWidth;
    const tall = innerWidth <= PHONE;
    const rows = tall ? TALL : WIDE;
    pen!.font = font(100);
    pen!.letterSpacing = `${TRACK * 100}px`;
    cap = pen!.measureText('H').actualBoundingBoxAscent / 100;
    const slack = STROKE + SLANT * cap;
    const widths = new Map(rows.flat().map((text) => [text, wordWidth(text)]));
    const rowWidth = (texts: string[]) =>
      texts.reduce((sum, text) => sum + widths.get(text)!, SPACE * (texts.length - 1));
    em = tall
      ? Math.min(...rows.map((r, i) => (full * (i % 2 ? 1 - INDENT : 1)) / (rowWidth(r) + slack)))
      : full / (widths.get('Money')! - TAIL_OF_Y + rowWidth(rows[1]!) + slack);
    // Stacked lines only touch: any closer and the tails of "y" and "g" are lost.
    const step = cap * em * (tall ? 1 : 1 - OVERLAP);
    words = rows.flatMap((texts, r) => {
      let x = r % 2 ? full - (rowWidth(texts) + STROKE / 2 + SLANT * cap) * em : (STROKE / 2) * em;
      return texts.map((text) => {
        const word = { text, x, y: r * step, w: widths.get(text)! * em };
        x += word.w + SPACE * em;
        return word;
      });
    });
    title.style.height = `${step * (rows.length - 1) + cap * em}px`;
    return step * (rows.length - 1);
  }

  /** The words themselves, exactly where the canvas draws them. */
  function placeText() {
    pen!.font = font(em);
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen!.measureText('H');
    const leading = (em - up - down) / 2;
    spans.forEach((span, i) => {
      const { x, y } = words[i]!;
      const left = x + SLANT * (leading + up);
      const top = y + cap * em - leading - up;
      span.style.font = font(em);
      span.style.lineHeight = '1';
      span.style.letterSpacing = `${TRACK}em`;
      span.style.setProperty('-webkit-text-stroke-width', `${STROKE}em`);
      span.style.transform = `translate(${left}px, ${top}px) skewX(${-Math.atan(SLANT)}rad)`;
    });
    title.dataset.placed = '';
  }

  /** Paints every word once, large and sharp, for the shader to read. */
  function paintAtlas() {
    if (!gl || !set) return;
    const sheet = pen!.canvas;
    row = Math.ceil((cap + RISE + TAIL) * em * dpr);
    sheet.width = Math.ceil((Math.max(...words.map((w) => w.w)) + em * INSET * 2) * dpr);
    sheet.height = row * words.length;
    const ctx = pen!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 3;
    ctx.font = font(em);
    ctx.letterSpacing = `${TRACK * em}px`;
    words.forEach(({ text }, i) => {
      const x = em * INSET;
      const y = (i * row) / dpr + (RISE + cap) * em;
      ctx.setTransform(dpr, 0, -SLANT * dpr, dpr, SLANT * y * dpr, 0);
      for (const [color, edge] of [
        ['#f00', STROKE],
        ['#0f0', HALO * 2 + STROKE],
      ] as const) {
        ctx.fillStyle = ctx.strokeStyle = color;
        ctx.lineWidth = edge * em;
        ctx.fillText(text, x, y);
        ctx.strokeText(text, x, y);
      }
    });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
    gl.generateMipmap(gl.TEXTURE_2D);
    set('atlas', sheet.width, sheet.height);
    set('base', Math.round((RISE + cap) * em * dpr));
    set('cap', cap * em * dpr);
    set('period', Math.round(Math.max(3.5, em * SCAN) * dpr));
  }

  /** Keeps the canvas on whole pixels as the page above it changes height; between them the letters come out soft. */
  function settle() {
    const above = title.getBoundingClientRect().top + scrollY;
    lift = above - Math.floor(above - RISE * em);
    canvas.style.top = `${-lift}px`;
  }

  function layout() {
    const root = document.documentElement;
    const next = `${root.clientWidth}/${title.clientWidth}/${devicePixelRatio}`;
    if (!pen || !title.clientWidth) return;
    if (next !== laidOut) {
      laidOut = next;
      set ??= program?.() ?? null;
      dpr = Math.min(devicePixelRatio || 1, 2);
      const lines = arrange();
      placeText();
      side = title.getBoundingClientRect().left;
      const height = Math.ceil(lines + (cap + RISE + TAIL) * em);
      canvas.style.left = `${-side}px`;
      canvas.style.width = `${root.clientWidth}px`;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(root.clientWidth * dpr);
      canvas.height = Math.round(height * dpr);
      paintAtlas();
      title.toggleAttribute('data-drawn', Boolean(set));
    }
    settle();
    draw(performance.now());
  }

  /** 0 as the slogan comes up from the foot of the screen, 1 with it well in view. */
  const scrolled = () =>
    clamp(
      (innerHeight * OPENS - title.getBoundingClientRect().top) / (innerHeight * (OPENS - OPEN)),
    );

  /** What each word is doing: how far it is uncovered, how lost it is, and where the light stands on it. */
  function wordsAt(seconds: number) {
    const now = words.map((_, i) => ({
      shown: still ? 1 : clamp((reveal - 0.04 - (i % 2) * 0.08 - (i > 1 ? 0.46 : 0)) / 0.42),
      hidden: 0,
      light: -1e5,
      tint: 0,
    }));
    if (still || seconds <= 0) return now;
    const s = seconds % LOOP;
    const pass = (i: number, from: number, length: number) => {
      const p = (s - from) / length;
      if (p > -0.1 && p < 2.4) now[i]!.light = words[i]!.w * p;
    };
    pass(0, 0.15, 0.62);
    pass(1, 0.15 + 0.62 * (1 + (SPACE * em) / words[0]!.w), 0.82);
    now[2]!.hidden = smoother((s - 1.35) / 1.15) * (1 - smoother((s - 4.75) / 1.35)) * paying;
    now[2]!.tint = 0.95 * (1 - smoother((s - 1.9) / 1.5));
    pass(3, 3.1, 0.95);
    return now;
  }

  function draw(now: number) {
    if (!gl || !set || !words.length) return;
    const put = set;
    const seconds = openedAt === null ? 0 : (now - openedAt) / 1000 - 0.5;
    const pay = PAYMENTS[Math.floor(Math.max(0, seconds) / LOOP) % PAYMENTS.length]!;
    const pad = em * (words[1]!.y > 0 ? 1.2 : 1.9);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    put('view', canvas.width, canvas.height);
    put('ink', ...ink);
    put('pay', ...pay);
    put('em', em * dpr);
    put('pad', pad * dpr);
    put('shift', Math.round((pad - em * INSET) * dpr));
    put('live', paying);
    put('touch', pointer.touch);
    put('clock', still ? 1 : (now / 1000) % 1000);
    wordsAt(seconds).forEach(({ shown, hidden, light, tint }, i) => {
      const { x, y, w } = words[i]!;
      const left = Math.round((side + x - pad) * dpr);
      const top = Math.round((y + lift - RISE * em) * dpr);
      put('box', left, top, (w + pad * 2) * dpr, row);
      put('cell', 0, i * row, pen!.canvas.width, row);
      put('width', w * dpr);
      put('shown', shown);
      put('hidden', hidden);
      put('light', light * dpr);
      put('tint', tint);
      put('seed', 3 + i * 7.3);
      put('pointer', pointer.x * dpr - left, pointer.y * dpr - top);
      put('halo', 1);
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      put('halo', 0);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
  }

  function step(now: number, passed: number) {
    // Glides after the scroll position, so the steps of a mouse wheel do not show.
    reveal += (scrolled() - reveal) * (1 - Math.exp(-passed * 7));
    if (1 - reveal < 0.002) reveal = 1;
    if (reveal === 1) openedAt ??= now;
    else if (paying < 0.02) openedAt = null;
    paying += ((reveal > 0.97 ? 1 : 0) - paying) * (1 - Math.exp(-passed * 6));
    pointer.x += (pointer.toX - pointer.x) * 0.14;
    pointer.y += (pointer.toY - pointer.y) * 0.14;
    pointer.touch += (Number(pointer.over) - pointer.touch) * 0.08;
    draw(now);
  }

  function readInk() {
    const probe = document.createElement('canvas').getContext('2d');
    if (!probe) return;
    probe.fillStyle = getComputedStyle(title).color;
    probe.fillRect(0, 0, 1, 1);
    ink = [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v / 255);
    draw(performance.now());
  }

  const gone = new AbortController();
  const { signal } = gone;
  // Phones take the graphics away from pages in the background. The words show until they are back.
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      program = set = null;
      title.removeAttribute('data-drawn');
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      program = gl && compile(gl);
      laidOut = '';
      layout();
    },
    { signal },
  );
  if (!still && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    title.addEventListener(
      'pointermove',
      (e) => {
        const box = canvas.getBoundingClientRect();
        [pointer.toX, pointer.toY] = [e.clientX - box.left, e.clientY - box.top];
        if (!pointer.over && pointer.touch < 0.05)
          [pointer.x, pointer.y] = [pointer.toX, pointer.toY];
        pointer.over = true;
      },
      { signal },
    );
    title.addEventListener('pointerleave', () => (pointer.over = false), { signal });
  }

  const themes = new MutationObserver(readInk);
  // A frame later: the heading's new height changes the very box that is being watched.
  let relaying = 0;
  const size = new ResizeObserver(() => {
    cancelAnimationFrame(relaying);
    relaying = requestAnimationFrame(layout);
  });
  readInk();
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  void document.fonts
    .load(font(100))
    .catch(() => [])
    .then(() => !signal.aborted && size.observe(document.documentElement));

  return {
    /** Draws at the screen's rate until the returned function is called. */
    run() {
      let last = performance.now();
      let raf = requestAnimationFrame(function frame(now) {
        step(now, Math.min(now - last, 50) / 1000);
        last = now;
        raf = requestAnimationFrame(frame);
      });
      return () => cancelAnimationFrame(raf);
    },
    remove() {
      gone.abort();
      themes.disconnect();
      size.disconnect();
      cancelAnimationFrame(relaying);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}
