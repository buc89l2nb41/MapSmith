// Ground colour pass, after every part is built (pure JS, no trig, no Math.random).
// Walkable ground with vertex colours gets
//  1) contact shade: darker where rocks, trees, piers sit on it (objects' low vertices, 0.5 m grid, 1.6 m reach)
//  2) wear: lighter, dusty patches where people walk on and off (ctx.info.wear points from bridges, ledges ...)
// Only colours change; positions stay, so checks and collision are the same as before.
import { gnoise } from '../core/noise.js';
import { hexToRgb } from './style.js';

const CELL = 0.5, REACH = 1.6, LOW = 0.6;
const NO_SHADE = new Set(['grassBlade', 'leafCard', 'flowerPink', 'flowerYellow', 'ash', 'ember', 'lava', 'lavaGlow', 'crystal', 'lampGlow']);
const noise01 = (seed, x, y) => gnoise(seed, x, y) * 0.5 + 0.5;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function shadeGround(pieces, ctx, { dust = '#b8a690', seed = 1, terrain = new Set() } = {}) {
  const ground = pieces.filter((pc) => pc.role === 'walk' && pc.col && !NO_SHADE.has(pc.mat));
  if (!ground.length) return { shaded: 0 };
  // cells touched by the bottom of objects standing on the ground
  const occ = new Set();
  for (const pc of pieces) {
    if (pc.role === 'walk' || pc.role === 'ref' || NO_SHADE.has(pc.mat) || terrain.has(pc.partId)) continue;
    const p = pc.pos;
    for (let i = 0; i < p.length; i += 3) {
      const g = ctx.heightAt(p[i], p[i + 2]);
      if (g == null || p[i + 1] - g > LOW || p[i + 1] - g < -1.5) continue;
      occ.add(`${Math.floor(p[i] / CELL)},${Math.floor(p[i + 2] / CELL)}`);
    }
  }
  const wear = ctx.info.wear || [];
  const [dr, dg, db] = hexToRgb(dust);
  const reach = Math.ceil(REACH / CELL);
  let shaded = 0;
  for (const pc of ground) {
    const p = pc.pos, c = pc.col;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], z = p[i + 2];
      // contact shade
      let o = 0;
      if (occ.size) {
        const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
        for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
          if (!occ.has(`${cx + a},${cz + b}`)) continue;
          const d = Math.hypot((cx + a + 0.5) * CELL - x, (cz + b + 0.5) * CELL - z);
          if (d < REACH) o += (1 - d / REACH) ** 2;
        }
      }
      const ao = 1 - 0.42 * clamp01(o / 5);
      // wear
      let w = 0;
      for (const pt of wear) {
        const d = Math.hypot(x - pt.pos[0], z - pt.pos[2]);
        if (d > pt.r * 1.4) continue;
        const edge = pt.r * (0.75 + noise01(seed, x * 0.6, z * 0.6) * 0.5);
        w = Math.max(w, clamp01((edge - d) / (pt.r * 0.6)) * (pt.k ?? 0.55));
      }
      if (o > 0 || w > 0) shaded++;
      for (let k = 0; k < 3; k++) {
        const v = c[i + k] + ([dr, dg, db][k] - c[i + k]) * w;
        c[i + k] = v * ao;
      }
    }
  }
  return { shaded, occupied: occ.size, wear: wear.length };
}
