// Test input for M9 (not a reference from a person): a top-down sketch in the legend colours that differs from the caldera
// on purpose — one straight west–east bridge, three capes, wobbly hand-drawn edges, tree and rock dots, three spawns.
//   node tools/make-sketch-fixture.mjs  -> tools/fixtures/sketch_volcano.png (512 px = 100 m)
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { hash32 } from '../src/core/rng.js';

const S = 512, M = 100, mpp = M / S;
const png = new PNG({ width: S, height: S });
const put = (x, y, hex) => { if (x < 0 || y < 0 || x >= S || y >= S) return; const n = parseInt(hex.slice(1), 16), o = (y * S + x) * 4; png.data[o] = (n >> 16) & 255; png.data[o + 1] = (n >> 8) & 255; png.data[o + 2] = n & 255; png.data[o + 3] = 255; };
for (let i = 0; i < S * S; i++) png.data.set([255, 255, 255, 255], i * 4);
const wob = (a, k) => 1 + 0.035 * Math.sin(3 * a + k) + 0.02 * Math.sin(7 * a + 2 * k); // hand-drawn wobble
const toM = (x, y) => [(x + 0.5 - S / 2) * mpp, (y + 0.5 - S / 2) * mpp];
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const [X, Z] = toM(x, y), r = Math.hypot(X, Z), a = Math.atan2(Z, X);
  if (r < 11 * wob(a, 1)) put(x, y, '#ff5a1f');
  else if (r < 17 * wob(a, 2)) put(x, y, '#8c3a2a');
  else if (r < 24 * wob(a, 3)) put(x, y, '#d2b48c');
  // capes at 90°, 210°, 330° (deg from +X toward +Z)
  for (const deg of [90, 210, 330]) {
    const t = (deg * Math.PI) / 180, s = X * Math.cos(t) + Z * Math.sin(t), q = -X * Math.sin(t) + Z * Math.cos(t);
    if (s > 23 && s < 31 && Math.abs(q) < 1.8) put(x, y, '#8b5a2b');
  }
  // one bridge west–east across the lava
  if (Math.abs(Z) < 1.8 && Math.abs(X) < 20.5) put(x, y, '#ffd400');
}
const dot = (X, Z, hex, r) => { const cx = Math.round(X / mpp + S / 2), cy = Math.round(Z / mpp + S / 2); for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) put(cx + i, cy + j, hex); };
for (let k = 0; k < 30; k++) { const a = (hash32(k, 11) / 4294967296) * Math.PI * 2, r = 31 + (hash32(k, 12) / 4294967296) * 15; dot(r * Math.cos(a), r * Math.sin(a), '#2f8f4e', 3); }
for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2 + 0.2; dot(23 * Math.cos(a), 23 * Math.sin(a), '#7f7f7f', 2); }
for (const deg of [60, 180, 300]) { const t = (deg * Math.PI) / 180; dot(20 * Math.cos(t), 20 * Math.sin(t), '#2a7fff', 4); }
fs.mkdirSync('tools/fixtures', { recursive: true });
fs.writeFileSync('tools/fixtures/sketch_volcano.png', PNG.sync.write(png));
console.log('tools/fixtures/sketch_volcano.png (100 m wide): lava 11 m, slope 17 m, rim 24 m, bridge 41×3.6 m W–E, capes 90°/210°/330° 8×3.6 m from 23 m, 30 trees 31–46 m, 12 rocks at 23 m, 3 spawns at 20 m');
