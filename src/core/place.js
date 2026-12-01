// River, places (POIs), roads, water, splat weights, scatter. All seeded, all in place on the height array.
import { makeRng, stageSeed, hash32 } from './rng.js';
import { fbm, smoothstep, lerp, clamp } from './noise.js';
import { radial, lakeCentre, gradeMap, sampleH } from './terrain.js';
import { astar } from './path.js';

export const POI_TYPES = {
  village: { label: '마을', r: 16 },
  tower: { label: '탑', r: 8 },
  cave: { label: '동굴', r: 8 },
  shore: { label: '호숫가', r: 9 },
  camp: { label: '야영지', r: 8 },
};
export const FOOTPRINT = { pine: 0.6, round: 0.6, bush: 0.8, rock: 1.0 };

const toNorm = (res, x) => (x / (res - 1)) * 2 - 1;
const toCell = (res, n) => ((n + 1) / 2) * (res - 1);

function chaikin(pts, iters = 2) {
  let p = pts;
  for (let k = 0; k < iters; k++) {
    if (p.length < 3) return p;
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1];
      q.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    q.push(p.at(-1));
    p = q;
  }
  return p;
}
function resample(pts, step) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const L = Math.hypot(bx - ax, by - ay);
    let t = step - carry;
    while (t <= L) { out.push([ax + (bx - ax) * (t / L), ay + (by - ay) * (t / L)]); t += step; }
    carry = L - (t - step);
  }
  const last = pts.at(-1);
  if (Math.hypot(out.at(-1)[0] - last[0], out.at(-1)[1] - last[1]) > step * 0.3) out.push(last);
  return out;
}
const cellsToPts = (res, cells) => cells.map((i) => [i % res, (i / res) | 0]);

// Visit every cell within radius (cells) of each polyline point; cb(i, distCells, k)
function stamp(res, pts, rad, cb) {
  const R = Math.ceil(rad);
  for (let k = 0; k < pts.length; k++) {
    const [px, py] = pts[k];
    const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(res - 1, Math.ceil(px + R));
    const y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(res - 1, Math.ceil(py + R));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - px, y - py);
      if (d <= rad) cb(y * res + x, d, k);
    }
  }
}

// ---------- river ----------
export function carveRiver(h, spec, surf) {
  const { res, cell, seed } = spec;
  const H = spec.terrain.height;
  if (!spec.water.river || spec.water.level <= 0) return null;
  const rng = makeRng(stageSeed(seed, 'river'));
  const [lx, ly] = lakeCentre(seed);
  const goal = Math.round(toCell(res, ly)) * res + Math.round(toCell(res, lx));
  let best = -1, bestH = -Infinity;
  for (let k = 0; k < 64; k++) {
    const cx = rng.range(-0.85, 0.85), cy = rng.range(-0.85, 0.85);
    const rr = radial(cx, cy);
    if (rr < 0.6 || rr > 0.8) continue;
    if (cx * lx + cy * ly > 0) continue; // opposite side from the lake
    const i = Math.round(toCell(res, cy)) * res + Math.round(toCell(res, cx));
    const v = h[i] + rng.range(0, H * 0.05);
    if (v > bestH) { bestH = v; best = i; }
  }
  if (best < 0) return null;
  const r = astar(res, best, goal, (i, j, len) => {
    const up = (h[j] - h[i]) / cell;
    return len * (1 + 80 * Math.max(0, up) + 0.3 * (h[j] / H));
  }, 1);
  if (!r) return null;
  const pts = resample(chaikin(cellsToPts(res, r.cells), 3), 0.5);
  // monotonic bed along the path
  const depth = 1.8;
  const bed = new Float32Array(pts.length);
  let m = Infinity;
  for (let k = 0; k < pts.length; k++) { m = Math.min(m, sampleH(h, res, pts[k][0], pts[k][1])); bed[k] = m - depth; }
  const target = new Float32Array(h.length).fill(Infinity);
  const ws = new Float32Array(h.length).fill(-Infinity);
  const bank = 5 / cell;
  stamp(res, pts, (2 + 3.5) / cell + bank, (i, d, k) => {
    const t = k / (pts.length - 1);
    const hw = (2 + 3.5 * t) / cell;
    const dd = d / hw;
    let z;
    if (dd < 1) z = bed[k] + dd * dd * depth;
    else z = lerp(bed[k] + depth, h[i], smoothstep(hw, hw + bank, d));
    if (z < target[i]) target[i] = z;
    if (dd < 0.95) ws[i] = Math.max(ws[i], bed[k] + depth * 0.72);
  });
  for (let i = 0; i < h.length; i++) {
    if (target[i] < h[i]) h[i] = target[i];
    if (ws[i] > -Infinity) surf[i] = Math.max(Number.isNaN(surf[i]) ? -Infinity : surf[i], ws[i]);
  }
  return pts;
}

// ---------- places ----------
function boxMean(src, res, r) {
  // separable box blur (radius r cells)
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < res; y++) {
    let s = 0, c = 0;
    for (let x = -r; x < res + r; x++) {
      if (x + r < res && x + r >= 0) { s += src[y * res + x + r]; c++; }
      if (x - r - 1 >= 0 && x - r - 1 < res) { s -= src[y * res + x - r - 1]; c--; }
      if (x >= 0 && x < res) tmp[y * res + x] = s / c;
    }
  }
  for (let x = 0; x < res; x++) {
    let s = 0, c = 0;
    for (let y = -r; y < res + r; y++) {
      if (y + r < res && y + r >= 0) { s += tmp[(y + r) * res + x]; c++; }
      if (y - r - 1 >= 0 && y - r - 1 < res) { s -= tmp[(y - r - 1) * res + x]; c--; }
      if (y >= 0 && y < res) out[y * res + x] = s / c;
    }
  }
  return out;
}

export function choosePois(h, spec, surf) {
  const { res, cell, seed } = spec;
  const H = spec.terrain.height, wl = spec.water.level * H;
  const G = gradeMap(h, res, cell);
  const flat = boxMean(G, res, Math.max(2, Math.round(8 / cell)));
  const meanH = boxMean(h, res, Math.max(3, Math.round(30 / cell)));
  const rng = makeRng(stageSeed(seed, 'pois'));
  const W = (res - 1) * cell;
  const pois = [];
  const dry = (i) => h[i] > wl + 1.5 && !(surf[i] > h[i] - 0.5);
  const farFromAll = (x, y, minM) => pois.every((p) => Math.hypot(p.x - x, p.y - y) * cell >= minM);
  const add = (type, i) => {
    const x = i % res, y = (i / res) | 0;
    pois.push({ id: `${type}${pois.filter((p) => p.type === type).length + 1}`, type, label: POI_TYPES[type].label, x, y, r: POI_TYPES[type].r });
  };
  const scan = (stride, fn) => {
    let best = -1, bestS = Infinity;
    for (let y = 4; y < res - 4; y += stride) for (let x = 4; x < res - 4; x += stride) {
      const i = y * res + x;
      const s = fn(i, x, y, radial(toNorm(res, x), toNorm(res, y)));
      if (s < bestS) { bestS = s; best = i; }
    }
    return best;
  };
  const jit = () => rng.range(0, 0.05);
  // village: flat, central, dry, not hugging the lake
  let v = scan(2, (i, x, y, rr) => (rr > 0.42 || !dry(i) || h[i] < wl + 3 ? Infinity : flat[i] * 3 + rr * 0.6 + jit()));
  if (v < 0) v = scan(2, (i, x, y, rr) => (rr > 0.75 || !dry(i) || h[i] < wl + 2 ? Infinity : flat[i] * 3 + rr * 0.6 + jit()));
  if (v < 0) return pois;
  add('village', v);
  // tower: prominent hilltop inside the field ring
  for (let k = 0; k < spec.pois.tower; k++) {
    const t = scan(2, (i, x, y, rr) => (rr < 0.18 || rr > 0.62 || !dry(i) || !farFromAll(x, y, W * 0.18) ? Infinity : -(h[i] - meanH[i]) - h[i] * 0.15 + flat[i] * 4 + jit() * H));
    if (t >= 0) add('tower', t);
  }
  // cave: foot of the rim, flat ground, a cliff close behind
  for (let k = 0; k < spec.pois.cave; k++) {
    const c = scan(2, (i, x, y, rr) => {
      if (rr < 0.5 || rr > 0.85 || !dry(i) || flat[i] > 0.3 || meanH[i] - h[i] < 1.5 || !farFromAll(x, y, W * 0.16)) return Infinity;
      return -(meanH[i] - h[i]) + flat[i] * 20 + jit() * 10;
    });
    if (c >= 0) add('cave', c);
  }
  // shore: just above the lake
  for (let k = 0; k < spec.pois.shore; k++) {
    if (wl <= 0) break;
    const s = scan(2, (i, x, y, rr) => {
      const above = h[i] - wl;
      if (above < 0.6 || above > 3 || flat[i] > 0.15 || !farFromAll(x, y, W * 0.14)) return Infinity;
      return flat[i] * 10 + rr + jit();
    });
    if (s >= 0) add('shore', s);
  }
  // camps: remaining flat spots spread around
  for (let k = 0; k < spec.pois.camp; k++) {
    const c = scan(3, (i, x, y, rr) => (rr > 0.66 || !dry(i) || flat[i] > 0.2 || !farFromAll(x, y, W * 0.15) ? Infinity : flat[i] * 5 + jit() * 2 - Math.min(...pois.map((p) => Math.hypot(p.x - x, p.y - y))) / res));
    if (c >= 0) add('camp', c);
  }
  return pois;
}

export function flattenPads(h, spec, pois, keep = false) {
  const { res, cell } = spec;
  for (const p of pois) {
    const r = p.r / cell, sh = Math.max(3, p.r * 0.9) / cell;
    let s = 0, c = 0;
    stamp(res, [[p.x, p.y]], r * 0.6, (i) => { s += h[i]; c++; });
    const z = keep && p.z != null ? p.z : s / c;
    p.z = z;
    // second pass (after roads) only resets the pad itself; the shoulder already carries the road grade
    if (keep) stamp(res, [[p.x, p.y]], r, (i) => { h[i] = z; });
    else stamp(res, [[p.x, p.y]], r + sh, (i, d) => { const w = 1 - smoothstep(r, r + sh, d); h[i] = lerp(h[i], z, w); });
  }
}

// ---------- roads ----------
export function buildRoads(h, spec, pois, surf) {
  const { res, cell } = spec;
  const H = spec.terrain.height, wl = spec.water.level * H;
  const hw = spec.road.width / 2 / cell, sh = 3 / cell;
  const maxG = spec.road.maxGrade;
  const onRoad = new Uint8Array(h.length);
  const roads = [];
  const village = pois.find((p) => p.type === 'village');
  if (!village) return roads;
  const vi = village.y * res + village.x;
  const targets = pois.filter((p) => p !== village).sort((a, b) => Math.hypot(a.x - village.x, a.y - village.y) - Math.hypot(b.x - village.x, b.y - village.y));
  for (const t of targets) {
    const ti = t.y * res + t.x;
    const r = astar(res, vi, ti, (i, j, len) => {
      if (h[j] < wl + 0.4) return Infinity;
      const wet = surf[j] > h[j];
      const g = Math.abs(h[j] - h[i]) / (len * cell);
      let c = len * (1 + 30 * g * g + (g > maxG ? 3000 * (g - maxG) : 0));
      if (wet) c += len * 25;
      if (onRoad[j]) c *= 0.35;
      return c;
    }, 0.5);
    if (!r) { t.unreachableByRoad = true; continue; }
    let pts = resample(chaikin(cellsToPts(res, r.cells), 3), 0.5);
    // drop the part that runs along an existing road (shared trunk), keep a little overlap
    let startK = 0;
    for (let k = 0; k < pts.length; k++) { const i = Math.round(pts[k][1]) * res + Math.round(pts[k][0]); if (onRoad[i]) startK = k; else if (k > startK + 1) break; }
    startK = Math.max(0, startK - 4);
    // smoothed height profile, ends pinned
    const z = pts.map(([x, y]) => sampleH(h, res, x, y));
    const z0 = z[0], z1 = z.at(-1);
    for (let it = 0; it < 6; it++) {
      const c = z.slice();
      for (let k = 1; k < z.length - 1; k++) { let s = 0, n = 0; for (let o = -6; o <= 6; o++) { const q = k + o; if (q >= 0 && q < z.length) { s += c[q]; n++; } } z[k] = s / n; }
      z[0] = z0; z[z.length - 1] = z1;
    }
    // points on any pad stay exactly at pad height (the pad is reset after all roads)
    // points on an existing road keep that road's surface (and are not carved again)
    const shared = pts.map(([x, y]) => onRoad[Math.round(y) * res + Math.round(x)] === 1);
    const pin = pts.map(([x, y], k) => {
      for (const p of pois) if (Math.hypot(p.x - x, p.y - y) * cell <= p.r + 0.5 * cell) return p.z;
      return shared[k] ? sampleH(h, res, x, y) : NaN;
    });
    for (let k = 0; k < z.length; k++) if (!Number.isNaN(pin[k])) z[k] = pin[k];
    // grade limit by cut and fill: forward pass from the start, backward pass from the end
    const gl = maxG * 0.5 * cell; // metres per point (points are 0.5 cell apart)
    for (let it = 0; it < 3; it++) {
      for (let k = 1; k < z.length; k++) if (Number.isNaN(pin[k])) z[k] = clamp(z[k], z[k - 1] - gl, z[k - 1] + gl);
      for (let k = z.length - 2; k >= 0; k--) if (Number.isNaN(pin[k])) z[k] = clamp(z[k], z[k + 1] - gl, z[k + 1] + gl);
    }
    const tz = new Float32Array(h.length).fill(NaN), td = new Float32Array(h.length).fill(Infinity);
    const own = [], ownZ = [];
    for (let k = 0; k < pts.length; k++) if (!shared[k]) { own.push(pts[k]); ownZ.push(z[k]); }
    stamp(res, own, hw + 0.75 + sh, (i, d, k) => { if (d < td[i]) { td[i] = d; tz[i] = ownZ[k]; } });
    for (let i = 0; i < h.length; i++) {
      if (Number.isNaN(tz[i])) continue;
      const w = 1 - smoothstep(hw + 0.75, hw + 0.75 + sh, td[i]); // flat core is a little wider than the road so samples stay on it
      if (onRoad[i]) continue; // never re-carve an earlier road
      h[i] = lerp(h[i], tz[i], w);
      if (td[i] <= hw) { onRoad[i] = 1; if (surf[i] > -Infinity) surf[i] = NaN; } // road crossing a river becomes a causeway
    }
    roads.push({ to: t.id, pts: pts.slice(startK).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]), z: z.slice(startK).map((v) => +v.toFixed(3)) });
  }
  return roads;
}

// Distance (cells) from each cell to the nearest road polyline, capped at `cap`.
export function roadDistance(res, roads, cap) {
  const d = new Float32Array(res * res).fill(cap);
  for (const r of roads) stamp(res, r.pts, cap, (i, dist) => { if (dist < d[i]) d[i] = dist; });
  return d;
}

// ---------- water ----------
export function waterSurface(h, spec, surf) {
  const wl = spec.water.level * spec.terrain.height;
  const out = new Float32Array(h.length).fill(NaN);
  let n = 0;
  for (let i = 0; i < h.length; i++) {
    let s = NaN;
    if (wl > 0 && h[i] < wl) s = wl;
    if (surf[i] > h[i] + 0.05 && !(s >= surf[i])) s = surf[i];
    out[i] = s;
    if (!Number.isNaN(s)) n++;
  }
  return { surf: out, count: n };
}

// ---------- splat ----------
export function splatWeights(h, spec, pois, rdist, water) {
  const { res, cell } = spec;
  const H = spec.terrain.height, wl = spec.water.level * H;
  const G = gradeMap(h, res, cell);
  const hw = spec.road.width / 2 / cell;
  const sN = stageSeed(spec.seed, 'splat');
  const out = new Uint8Array(res * res * 4);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x;
    const n = fbm(sN, x / res * 9, y / res * 9, 3);
    let path = 1 - smoothstep(hw * 0.6, hw + 1.2 / cell, rdist[i] + n * 0.6);
    for (const p of pois) {
      const d = Math.hypot(p.x - x, p.y - y) * cell;
      path = Math.max(path, (1 - smoothstep(p.r * 0.55, p.r * 1.05, d + n * 2)) * 0.9);
    }
    let rock = smoothstep(0.55, 0.85, G[i] + n * 0.12) + smoothstep(0.78, 0.95, h[i] / H + n * 0.05) * 0.8;
    rock = clamp(rock, 0, 1);
    const wet = !Number.isNaN(water[i]);
    let sand = wl > 0 ? 1 - smoothstep(0.3, 1.3, h[i] - wl + n * 0.6) : 0;
    if (wet) sand = Math.max(sand, 0.9);
    sand = clamp(sand, 0, 1);
    const p = path, r = rock * (1 - p), s = sand * (1 - p - r);
    const P = Math.round(p * 255), R = Math.round(r * 255), S = Math.max(0, Math.round(s * 255));
    const Gr = Math.max(0, 255 - P - R - S);
    out[i * 4] = Gr; out[i * 4 + 1] = R; out[i * 4 + 2] = P; out[i * 4 + 3] = 255 - Gr - R - P;
  }
  return out;
}

// ---------- scatter ----------
// Forest cover 0..1 at normalised (u, v). Shared by trees and ground detail.
export function forestAt(spec, u, v) {
  const m = clamp(fbm(stageSeed(spec.seed, 'forest'), u * 2.6, v * 2.6, 4) * 1.4 + 0.5, 0, 1);
  return smoothstep(1 - spec.scatter.forest - 0.05, 1 - spec.scatter.forest + 0.05, m);
}

export function scatter(h, spec, pois, rdist, water) {
  const { res, cell, seed } = spec;
  const S = spec.scatter;
  const H = spec.terrain.height, wl = spec.water.level * H;
  const G = gradeMap(h, res, cell);
  const hwM = spec.road.width / 2;
  const sF = stageSeed(seed, 'forest'), sP = stageSeed(seed, 'place');
  const W = (res - 1) * cell, c0 = (res - 1) / 2;
  const out = [];
  const ok = (cx, cy, foot) => {
    if (cx < 1 || cy < 1 || cx > res - 2 || cy > res - 2) return false;
    const i = Math.round(cy) * res + Math.round(cx);
    if (!Number.isNaN(water[i]) || h[i] < wl + 1) return false;
    if (rdist[i] * cell < hwM + foot + 0.8) return false;
    for (const p of pois) if (Math.hypot(p.x - cx, p.y - cy) * cell < p.r + foot + 2) return false;
    return true;
  };
  const put = (type, cx, cy, s, yaw) => out.push({ type, x: +((cx - c0) * cell).toFixed(3), y: +((cy - c0) * cell).toFixed(3), z: +sampleH(h, res, cx, cy).toFixed(3), yaw: +yaw.toFixed(1), s: +s.toFixed(3) });
  // trees and bushes on a jittered grid
  const sp = S.spacing;
  const n = Math.floor(W / sp);
  for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
    const r = makeRng(hash32(sP, gx, gy));
    const cx = (gx + r.next()) * sp / cell, cy = (gy + r.next()) * sp / cell;
    const u = cx / (res - 1), v = cy / (res - 1);
    const forest = forestAt(spec, u, v);
    const i = Math.round(cy) * res + Math.round(cx);
    if (i < 0 || i >= h.length) continue;
    const roll = r.next();
    if (G[i] > 0.55) continue;
    const high = h[i] / H;
    if (roll < forest * 0.95 || roll < 0.012) {
      const type = high > 0.42 || r.next() < 0.25 * forest ? 'pine' : 'round';
      const s = r.range(0.8, 1.35);
      if (ok(cx, cy, FOOTPRINT[type] * s)) put(type, cx, cy, s, r.range(0, 360));
    } else if (forest > 0.02 && roll < forest * 0.95 + 0.3) {
      const s = r.range(0.7, 1.2);
      if (ok(cx, cy, FOOTPRINT.bush * s)) put('bush', cx, cy, s, r.range(0, 360));
    }
  }
  // rocks prefer slopes
  const rs = 7, rn = Math.floor(W / rs), sR = stageSeed(seed, 'rocks');
  for (let gy = 0; gy < rn; gy++) for (let gx = 0; gx < rn; gx++) {
    const r = makeRng(hash32(sR, gx, gy));
    const cx = (gx + r.next()) * rs / cell, cy = (gy + r.next()) * rs / cell;
    const i = Math.round(cy) * res + Math.round(cx);
    if (i < 0 || i >= h.length) continue;
    const p = S.rocks * (smoothstep(0.3, 0.8, G[i]) * 0.55 + 0.04);
    if (r.next() >= p) continue;
    const s = r.range(0.6, 2.2);
    if (ok(cx, cy, FOOTPRINT.rock * s)) put('rock', cx, cy, s, r.range(0, 360));
  }
  return out;
}
