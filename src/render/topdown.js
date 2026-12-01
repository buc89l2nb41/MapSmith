// Top-down map image in pure JS (no DOM): hillshade + splat colours + water + roads + props + places.
// Returns { width, height, data: Uint8ClampedArray RGBA }. Row 0 is NORTH (top of image).
import { FOOTPRINT } from '../core/place.js';

export const PALETTE = {
  grass: [92, 158, 62], grassDry: [138, 162, 78], rock: [112, 104, 96], path: [182, 152, 104], sand: [214, 196, 146],
  water: [58, 118, 170], deep: [30, 70, 120], pine: [34, 82, 50], round: [70, 120, 46], bush: [62, 104, 42], rock2: [150, 148, 140],
  snow: [236, 238, 240],
};
const POI_COLOR = { village: [240, 220, 120], tower: [120, 160, 255], cave: [80, 70, 70], shore: [120, 220, 230], camp: [255, 150, 70] };

export function groundColor(map, i, n = 0) {
  const s = map.splat, w = [s[i * 4] / 255, s[i * 4 + 1] / 255, s[i * 4 + 2] / 255, s[i * 4 + 3] / 255];
  const H = map.spec.terrain.height;
  const dry = Math.min(1, Math.max(0, map.height[i] / H * 1.4 - 0.3 + n));
  const g = PALETTE.grass.map((c, k) => c + (PALETTE.grassDry[k] - c) * dry);
  const snow = Math.max(0, Math.min(1, (map.height[i] / H - 1.02) * 8)) * w[1] * 0.9;
  const rock = PALETTE.rock.map((c, k) => c + (PALETTE.snow[k] - c) * snow);
  return [0, 1, 2].map((k) => g[k] * w[0] + rock[k] * w[1] + PALETTE.path[k] * w[2] + PALETTE.sand[k] * w[3]);
}

export function renderTopdown(map, { scale = 2, paths = null, showProps = true, base = false } = {}) {
  const { res, cell } = map;
  const h = base ? map.base : map.height;
  const W = (res - 1) * scale + 1;
  const data = new Uint8ClampedArray(W * W * 4);
  const H = map.spec.terrain.height;
  const hAt = (x, y) => {
    x = Math.max(0, Math.min(res - 1.0001, x)); y = Math.max(0, Math.min(res - 1.0001, y));
    const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = iy * res + ix;
    return h[i] * (1 - fx) * (1 - fy) + h[i + 1] * fx * (1 - fy) + h[i + res] * (1 - fx) * fy + h[i + res + 1] * fx * fy;
  };
  for (let py = 0; py < W; py++) for (let px = 0; px < W; px++) {
    const gx = px / scale, gy = (W - 1 - py) / scale; // flip so north is up
    const i = Math.round(gy) * res + Math.round(gx);
    const dx = (hAt(gx + 0.5, gy) - hAt(gx - 0.5, gy)) / cell, dy = (hAt(gx, gy + 0.5) - hAt(gx, gy - 0.5)) / cell;
    // light from north-west, high
    const nl = Math.hypot(dx, dy, 1);
    let shade = ((-dx * -0.6 + -dy * 0.5) + 1.2) / nl / 1.35;
    shade = Math.max(0.35, Math.min(1.25, shade));
    let c;
    if (base) {
      const t = h[i] / H;
      c = [70 + 150 * t, 80 + 140 * t, 90 + 120 * t];
    } else {
      c = groundColor(map, i);
      const ws = map.water[i];
      if (!Number.isNaN(ws)) {
        const depth = Math.min(1, (ws - h[i]) / 6);
        const wc = PALETTE.water.map((v, k) => v + (PALETTE.deep[k] - v) * depth);
        c = c.map((v, k) => v * 0.15 + wc[k] * 0.85);
        shade = 0.92 + shade * 0.08;
      }
    }
    const o = (py * W + px) * 4;
    data[o] = c[0] * shade; data[o + 1] = c[1] * shade; data[o + 2] = c[2] * shade; data[o + 3] = 255;
  }
  const c0 = (res - 1) / 2;
  const toPx = (wx, wy) => [(wx / cell + c0) * scale, W - 1 - (wy / cell + c0) * scale];
  const disc = (cx, cy, r, col, a = 1) => {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= W || y >= W) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const k = Math.min(1, r - d) * a, o = (y * W + x) * 4;
      for (let j = 0; j < 3; j++) data[o + j] = data[o + j] * (1 - k) + col[j] * k;
    }
  };
  if (showProps && !base) {
    for (const it of map.instances) {
      const [x, y] = toPx(it.x, it.y);
      const r = (it.type === 'pine' ? 1.9 : it.type === 'round' ? 2.3 : it.type === 'bush' ? 1 : FOOTPRINT.rock) * it.s / cell * scale;
      disc(x + r * 0.35, y + r * 0.35, r, [20, 30, 20], 0.35); // shadow
      const col = it.type === 'rock' ? PALETTE.rock2 : PALETTE[it.type];
      disc(x, y, r, col);
      disc(x - r * 0.3, y - r * 0.3, r * 0.45, col.map((v) => Math.min(255, v * 1.25)), 0.8);
    }
  }
  if (paths) for (const p of paths) {
    for (let k = 0; k < p.length; k++) { const [x, y] = [p[k][0] * scale, W - 1 - p[k][1] * scale]; disc(x, y, Math.max(1, scale * 0.6), [255, 236, 80]); }
  }
  if (!base) for (const p of map.pois) {
    const [x, y] = [p.x * scale, W - 1 - p.y * scale];
    disc(x, y, 6 * scale / 2 + 2, [20, 20, 20]);
    disc(x, y, 6 * scale / 2, POI_COLOR[p.type]);
  }
  return { width: W, height: W, data };
}
