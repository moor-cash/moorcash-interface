/** Draws one word from the atlas `slogan.ts` paints: the letters in red, a wider copy that cuts them out in green. */

export const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 view;
uniform vec4 box;
out vec2 at;
void main() {
  at = corner * box.zw;
  vec2 p = (box.xy + at) / view * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0, 1);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
out vec4 colour;
uniform sampler2D glyphs;
uniform vec2 atlas, pointer;
uniform vec4 cell;
uniform vec3 ink, pay;
uniform float clock, live, em, pad, shift, base, cap, period, width;
uniform float shown, hidden, light, tint, touch, seed;
uniform bool halo;

float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise(float x) {
  float i = floor(x), f = fract(x);
  return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f));
}
float ease(float p) { p = clamp(p, 0.0, 1.0); return 1.0 - pow(1.0 - p, 2.4); }
float swell(float p) { p = clamp(p, 0.0, 1.0); return p * p * (3.0 - 2.0 * p); }

vec2 glyph(vec2 p, float lod) {
  p.x -= shift;
  vec2 edge = step(vec2(0), p) * step(p, cell.zw);
  return textureLod(glyphs, (cell.xy + p) / atlas, lod).rg * edge.x * edge.y;
}

// Even lines counted from the baseline; the gaps between them widen on the way down.
float scan(float y, float spread) {
  float line = floor((y - base) / period), phase = y - base - line * period;
  float down = clamp(((line + 0.5) * period + cap * mix(0.66, 1.7, spread)) / (cap * 0.95), 0.0, 1.0);
  float gap = period * 0.62 * down;
  float solid = clamp(min(phase - gap, period - phase) + 0.5, 0.0, 1.0);
  return mix(1.0, solid, smoothstep(0.0, 0.9, gap));
}

void main() {
  float along = (at.x - pad) / width, row = at.y / em;
  float grain = 0.3 + 0.7 * noise(row * 9.0 + seed + clock * 0.4)
    * noise(row * 31.0 + seed * 3.0 - clock * 0.25) * 1.9;
  float arrive = ease(shown * 1.6 - clamp(along, 0.0, 1.0) * 0.6);
  float lost = swell(hidden * 1.5 - (1.0 - along) * 0.5);
  float near = touch * exp(-dot(at - pointer, at - pointer) / (em * em * 0.32));
  // How far each row is dragged sideways: this is what covers a word.
  float reach = em * grain * ((1.0 - arrive) * 1.9 + lost * 1.5 + near * 0.62);
  vec2 cover = vec2(0);
  if (reach < 0.6) cover = glyph(at, 0.0);
  else {
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float lod = clamp(log2(reach / 20.0), 0.0, 2.4), total = 0.0;
    for (int i = 0; i < 40; i++) {
      float t = (float(i) + jitter) / 20.0 - 1.0, w = 1.0 - abs(t) * 0.92;
      cover += glyph(vec2(at.x + t * reach, at.y), lod) * w;
      total += w;
    }
    cover /= total;
    cover = mix(cover, clamp(cover * 1.35, 0.0, 1.0), clamp(reach / (em * 0.5), 0.0, 1.0));
  }
  float veiled = max(lost, 1.0 - arrive);
  if (halo) {
    colour = vec4(cover.g * (1.0 - veiled * 0.8));
    return;
  }
  float behind = light - (at.x - pad);
  float lit = behind < 0.0 ? exp(behind / (em * 0.05)) : exp(-behind / (em * 0.95));
  colour = vec4(mix(ink, pay, clamp(max(lit, tint * lost) * live, 0.0, 1.0)), 1)
    * cover.r * scan(at.y, veiled);
}`;
