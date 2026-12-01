// Base terrain, droplet erosion, thermal smoothing. Heights are metres in Float32Array (res*res, row = y).
import { fbm, ridged, smoothstep, clamp, lerp } from './noise.js';
import { makeRng, stageSeed } from './rng.js';

// Normalised radial distance: rounded square, 0 at centre, ~1 at the edge midpoints.
export function radial(cx, cy) {
  const len = Math.sqrt(cx * cx + cy * cy);
  const box = Math.max(Math.abs(cx), Math.abs(cy));
  return 0.45 * len + 0.55 * box;
}

// Where the lake bowl sits (normalised -1..1), chosen from the seed.
export function lakeCentre(seed) {
  const r = makeRng(stageSeed(seed, 'lake'));
  const a = r.int(8); // 8 directions, no trig
  const dirs = [[1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071], [0, -1], [0.7071, -0.7071]];
  const d = r.range(0.22, 0.36);
  return [dirs[a][0] * d, dirs[a][1] * d];
}

export function baseTerrain(spec) {
  const { res, seed } = spec;
  const T = spec.terrain;
  const H = T.height;
  const out = new Float32Array(res * res);
  const sW = stageSeed(seed, 'warp'), sF = stageSeed(seed, 'field'), sR = stageSeed(seed, 'rim'), sM = stageSeed(seed, 'mask');
  const f = 2.2 / T.scale;
  const wl = spec.water.level;
  const [lx, ly] = lakeCentre(seed);
  const lakeR = 0.16 + wl * 0.5;
  const step = 0.11; // plateau step height (fraction of H)
  // a few distinct mounds inside the field (places for towers / lookouts)
  const mr = makeRng(stageSeed(seed, 'mounds'));
  const mounds = [];
  const nM = Math.round(1 + T.hills * 3);
  for (let k = 0; k < nM * 6 && mounds.length < nM; k++) {
    const mx = mr.range(-0.6, 0.6), my = mr.range(-0.6, 0.6);
    const rr0 = radial(mx, my);
    if (rr0 < 0.22 || rr0 > 0.58) continue;
    if (Math.hypot(mx - lx, my - ly) < lakeR + 0.18) continue;
    if (mounds.some((m) => Math.hypot(m[0] - mx, m[1] - my) < 0.35)) continue;
    mounds.push([mx, my, mr.range(0.1, 0.17), mr.range(0.09, 0.16) * (0.5 + T.hills)]);
  }
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const u = x / (res - 1), v = y / (res - 1);
      const cx = u * 2 - 1, cy = v * 2 - 1;
      // domain warp
      const wx = fbm(sW, u * 2.1, v * 2.1, 4) * T.warp * 0.22;
      const wy = fbm(sW + 99, u * 2.1, v * 2.1, 4) * T.warp * 0.22;
      const pu = u + wx, pv = v + wy;
      const rr = radial(cx + wx * 0.6, cy + wy * 0.6) + fbm(sM, u * 3, v * 3, 3) * 0.08;
      const rimMask = smoothstep(0.6, 0.97, rr);
      // rolling field
      const field = fbm(sF, pu * f, pv * f, T.octaves) * 0.5 + 0.5;
      const mountains = ridged(sR, pu * f * 1.2, pv * f * 1.2, T.octaves);
      let h = 0.24 + (field - 0.5) * 0.3 * (0.3 + T.hills) + T.hills * 0.12 * smoothstep(0.6, 0.85, field);
      h -= T.basin * 0.07 * (1 - rimMask) * (1 - rr);
      for (const [mx, my, mrad, mh] of mounds) {
        const dm = Math.sqrt((cx - mx) ** 2 + (cy - my) ** 2) + fbm(sM + 3, u * 6, v * 6, 2) * 0.03;
        h += mh * (1 - smoothstep(0, mrad, dm)) * (1 - rimMask);
      }
      h += rimMask * T.rim * (0.25 + 0.6 * mountains);
      // lake bowl
      if (wl > 0) {
        const dl = Math.sqrt((cx - lx) ** 2 + (cy - ly) ** 2) + fbm(sM + 7, u * 4, v * 4, 3) * 0.06;
        const bottom = wl - 0.07;
        const k = smoothstep(0, lakeR, dl);
        h = Math.min(h, lerp(bottom, h, k * k));
      }
      // stylised terraces on high ground
      if (T.plateau > 0) {
        const t = h / step, fl = Math.floor(t), fr = t - fl;
        const stepped = (fl + lerp(fr, smoothstep(0.3, 0.7, fr), T.plateau)) * step;
        h = lerp(h, stepped, smoothstep(0.22, 0.4, h));
      }
      out[y * res + x] = clamp(h, 0, 1) * H;
    }
  }
  return out;
}

// Outer cliff wall so the playable field is closed. Applied after erosion so gullies cannot breach it.
export function edgeWall(h, spec) {
  const { res } = spec;
  const H = spec.terrain.height;
  const sW = stageSeed(spec.seed, 'wall');
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const u = x / (res - 1), v = y / (res - 1);
    // distance to the nearest edge (not the rounded radial), so walking along the wall never climbs it slowly
    const box = Math.max(Math.abs(u * 2 - 1), Math.abs(v * 2 - 1));
    const k = smoothstep(0.92, 0.965, box);
    if (k <= 0) continue;
    const n = ridged(sW, u * 7, v * 7, 4); // jagged crest
    const i = y * res + x;
    h[i] += k * H * (0.2 + 0.25 * n); // may exceed H; export uses the real maximum
  }
}

// Bilinear height + gradient at fractional grid position (cell units for x/y, metres for h).
function hg(h, res, x, y) {
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy;
  const i = iy * res + ix;
  const a = h[i], b = h[i + 1], c = h[i + res], d = h[i + res + 1];
  return {
    h: a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy,
    gx: (b - a) * (1 - fy) + (d - c) * fy,
    gy: (c - a) * (1 - fx) + (d - b) * fx,
  };
}

// Droplet hydraulic erosion. Works in cell units (height / cell), so it behaves the same at any cell size.
export function erode(hM, spec, signal) {
  const { res, cell } = spec;
  const E = spec.erosion;
  const n = Math.round(E.droplets * res * res);
  if (n <= 0 || E.strength <= 0) return 0;
  const h = new Float32Array(hM.length);
  for (let i = 0; i < h.length; i++) h[i] = hM[i] / cell;
  const rng = makeRng(stageSeed(spec.seed, 'erosion'));
  const inertia = 0.05, capF = 4, minCap = 0.01, dep = 0.3, ers = 0.3 * E.strength, evap = 0.02, grav = 4, maxSteps = 32;
  // brush radius 2
  const R = 2, bo = [], bw = [];
  let ws = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= R) { bo.push([dx, dy]); const w = 1 - d / (R + 0.5); bw.push(w); ws += w; }
  }
  for (let k = 0; k < bw.length; k++) bw[k] /= ws;
  const lim = res - 2;
  for (let d = 0; d < n; d++) {
    if (signal && (d & 16383) === 0 && signal.aborted) throw new Error('cancelled');
    let x = rng.range(1, lim), y = rng.range(1, lim);
    let dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
    for (let s = 0; s < maxSteps; s++) {
      const nx = x | 0, ny = y | 0, fx = x - nx, fy = y - ny;
      const cur = hg(h, res, x, y);
      dx = dx * inertia - cur.gx * (1 - inertia);
      dy = dy * inertia - cur.gy * (1 - inertia);
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-9) break;
      dx /= len; dy /= len;
      x += dx; y += dy;
      if (x < 1 || y < 1 || x >= lim || y >= lim) break;
      const dh = hg(h, res, x, y).h - cur.h;
      const cap = Math.max(-dh * speed * water * capF, minCap);
      const i = ny * res + nx;
      if (sed > cap || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sed) : (sed - cap) * dep;
        sed -= amt;
        h[i] += amt * (1 - fx) * (1 - fy); h[i + 1] += amt * fx * (1 - fy);
        h[i + res] += amt * (1 - fx) * fy; h[i + res + 1] += amt * fx * fy;
      } else {
        const amt = Math.min((cap - sed) * ers, -dh);
        for (let k = 0; k < bo.length; k++) {
          const ex = nx + bo[k][0], ey = ny + bo[k][1];
          if (ex < 0 || ey < 0 || ex >= res || ey >= res) continue;
          const j = ey * res + ex;
          const w = amt * bw[k];
          const take = h[j] < w ? h[j] : w;
          h[j] -= take; sed += take;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed - dh * grav));
      water *= 1 - evap;
    }
  }
  for (let i = 0; i < h.length; i++) hM[i] = h[i] * cell;
  return n;
}

// Thermal smoothing: move material from cells steeper than the talus slope.
export function thermal(h, spec) {
  const { res, cell } = spec;
  const iters = Math.round(spec.erosion.thermal * 12);
  const talus = 0.9 * cell; // metres of drop per cell (~42 deg)
  const delta = new Float32Array(h.length);
  const nb = [1, -1, res, -res];
  for (let it = 0; it < iters; it++) {
    delta.fill(0);
    for (let y = 1; y < res - 1; y++) for (let x = 1; x < res - 1; x++) {
      const i = y * res + x;
      for (const o of nb) {
        const d = h[i] - h[i + o];
        if (d > talus) { const m = (d - talus) * 0.12; delta[i] -= m; delta[i + o] += m; }
      }
    }
    for (let i = 0; i < h.length; i++) h[i] += delta[i];
  }
  return iters;
}

// Grade (rise over run, metres/metres) from central differences.
export function gradeMap(h, res, cell) {
  const g = new Float32Array(h.length);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const x0 = x > 0 ? x - 1 : x, x1 = x < res - 1 ? x + 1 : x;
    const y0 = y > 0 ? y - 1 : y, y1 = y < res - 1 ? y + 1 : y;
    const gx = (h[y * res + x1] - h[y * res + x0]) / ((x1 - x0) * cell);
    const gy = (h[y1 * res + x] - h[y0 * res + x]) / ((y1 - y0) * cell);
    g[y * res + x] = Math.sqrt(gx * gx + gy * gy);
  }
  return g;
}

export function sampleH(h, res, x, y) {
  x = clamp(x, 0, res - 1.0001); y = clamp(y, 0, res - 1.0001);
  return hg(h, res, x, y).h;
}
