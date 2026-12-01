// 2D gradient noise from integer hashes. No trig, so results are identical everywhere.
import { hash32 } from './rng.js';

// 16 unit-ish gradient directions (precomputed constants, not computed with trig).
const G = [
  [1, 0], [0.9239, 0.3827], [0.7071, 0.7071], [0.3827, 0.9239],
  [0, 1], [-0.3827, 0.9239], [-0.7071, 0.7071], [-0.9239, 0.3827],
  [-1, 0], [-0.9239, -0.3827], [-0.7071, -0.7071], [-0.3827, -0.9239],
  [0, -1], [0.3827, -0.9239], [0.7071, -0.7071], [0.9239, -0.3827],
];
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Returns roughly -1..1
export function gnoise(seed, x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const g00 = G[hash32(seed, xi, yi) & 15], g10 = G[hash32(seed, xi + 1, yi) & 15];
  const g01 = G[hash32(seed, xi, yi + 1) & 15], g11 = G[hash32(seed, xi + 1, yi + 1) & 15];
  const n00 = g00[0] * xf + g00[1] * yf;
  const n10 = g10[0] * (xf - 1) + g10[1] * yf;
  const n01 = g01[0] * xf + g01[1] * (yf - 1);
  const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);
  const u = fade(xf), v = fade(yf);
  const a = n00 + (n10 - n00) * u, b = n01 + (n11 - n01) * u;
  return (a + (b - a) * v) * 1.414;
}

export function fbm(seed, x, y, octaves = 5, lac = 2, gain = 0.5) {
  let s = 0, amp = 1, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    s += amp * gnoise(seed + o * 1013, x * f, y * f);
    norm += amp; amp *= gain; f *= lac;
  }
  return s / norm;
}

// Ridged: sharp crests, 0..1
export function ridged(seed, x, y, octaves = 5) {
  let s = 0, amp = 0.5, f = 1, w = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(gnoise(seed + o * 7919, x * f, y * f));
    n *= n; n *= w;
    w = Math.min(1, Math.max(0, n * 2));
    s += n * amp; norm += amp; amp *= 0.5; f *= 2;
  }
  return s / norm;
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
