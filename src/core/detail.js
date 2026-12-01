// Ground detail (grass tufts, flowers): a density map plus a seeded scatter. Engine neutral:
// engines can use the density map with their own grass system, or the exact instances in detail.bin.
import { makeRng, stageSeed, hash32 } from './rng.js';
import { fbm, smoothstep, clamp } from './noise.js';
import { gradeMap } from './terrain.js';
import { forestAt } from './place.js';

export const DETAIL_TYPES = ['grass', 'flower'];
export const DETAIL_STRIDE = 6; // x, y, z (m), yaw (deg), scale, type index

// Uint8Array res*res*2: [grass, flower] 0..255 per cell.
export function detailDensity(h, spec, splat, rdist, water) {
  const { res, cell } = spec;
  const D = spec.detail;
  const G = gradeMap(h, res, cell);
  const sN = stageSeed(spec.seed, 'detail'), sF = stageSeed(spec.seed, 'flowers');
  const hw = spec.road.width / 2;
  const out = new Uint8Array(res * res * 2);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x;
    if (!Number.isNaN(water[i]) || rdist[i] * cell < hw + 0.6 + cell || G[i] > 0.75) continue; // + one cell: points jitter inside a cell
    const u = x / (res - 1), v = y / (res - 1);
    const grassW = splat[i * 4] / 255;
    const shade = forestAt(spec, u, v);
    const n = fbm(sN, u * 18, v * 18, 3) * 0.5 + 0.5;
    const g = clamp(grassW * (1 - 0.55 * shade) * (0.45 + 0.55 * n) * D.grass, 0, 1);
    const patch = smoothstep(0.55, 0.75, fbm(sF, u * 9, v * 9, 3) * 0.5 + 0.5);
    const f = clamp(g * patch * (1 - shade) * D.flowers * 1.6, 0, 1);
    out[i * 2] = Math.round(g * 255);
    out[i * 2 + 1] = Math.round(f * 255);
  }
  return out;
}

// Jittered grid, one draw per grid cell from hash(seed, gx, gy) so local edits do not reshuffle everything.
export function scatterDetail(h, spec, density, water) {
  const { res, cell } = spec;
  const sp = spec.detail.spacing;
  const W = (res - 1) * cell, c0 = (res - 1) / 2;
  const n = Math.floor(W / sp);
  const sD = stageSeed(spec.seed, 'detail-place');
  const buf = new Float32Array(n * n * DETAIL_STRIDE);
  let k = 0;
  for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
    const r = makeRng(hash32(sD, gx, gy));
    const cx = (gx + r.next()) * sp / cell, cy = (gy + r.next()) * sp / cell;
    const ix = Math.round(cx), iy = Math.round(cy);
    if (ix < 1 || iy < 1 || ix > res - 2 || iy > res - 2) continue;
    const i = iy * res + ix;
    const roll = r.next() * 255;
    let type = -1;
    if (roll < density[i * 2 + 1]) type = 1;
    else if (roll < density[i * 2]) type = 0;
    if (type < 0) continue;
    // bilinear ground height
    const fx = cx - Math.floor(cx), fy = cy - Math.floor(cy), j = Math.floor(cy) * res + Math.floor(cx);
    if (water && !(Number.isNaN(water[j]) && Number.isNaN(water[j + 1]) && Number.isNaN(water[j + res]) && Number.isNaN(water[j + res + 1]))) continue;
    const z = h[j] * (1 - fx) * (1 - fy) + h[j + 1] * fx * (1 - fy) + h[j + res] * (1 - fx) * fy + h[j + res + 1] * fx * fy;
    buf[k++] = (cx - c0) * cell; buf[k++] = (cy - c0) * cell; buf[k++] = z;
    buf[k++] = r.range(0, 360); buf[k++] = r.range(0.7, 1.3); buf[k++] = type;
  }
  return buf.slice(0, k);
}
