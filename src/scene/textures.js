// Procedural textures (colour + normal maps) with seeded noise; no image files are downloaded. 512×512.
// genPixels(kind) is plain JS (Node writes these into bundles); makeTexture(THREE, kind) wraps them for the viewer.
// Tiling kinds repeat seamlessly; 'leafCard' is a cluster of leaves with transparency (alpha) for leaf cards.
const N = 512;
// tileable value noise (period = N / cell)
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y, cell, seed) {
  const p = N / cell, gx = x / cell, gy = y / cell, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash(((i % p) + p) % p, ((j % p) + p) % p, seed);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
}
const fbm = (x, y, cell, seed, oct = 4) => { let s = 0, a = 0.5, c = cell, t = 0; for (let o = 0; o < oct; o++) { s += a * vnoise(x, y, c, seed + o); t += a; a *= 0.5; c = Math.max(2, c / 2); } return s / t; };
const clamp = (v) => Math.max(0, Math.min(255, v));
// tileable cellular noise: distance to the nearest and second nearest feature point (cells of `cell` px)
function worley(x, y, cell, seed) {
  const p = N / cell, gx = x / cell, gy = y / cell, cx = Math.floor(gx), cy = Math.floor(gy);
  let d1 = 9, d2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const ix = cx + i, iy = cy + j, wx = ((ix % p) + p) % p, wy = ((iy % p) + p) % p;
    const fx = ix + hash(wx, wy, seed), fy = iy + hash(wx, wy, seed + 101);
    const d = Math.hypot(fx - gx, fy - gy);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return [d1, d2];
}
// volcanic set (the 'volcanic' style): colours are near-neutral so the parts' vertex colours tint them
const VOLCANIC = {
  // cooled basalt: blocky plates split by dark cracks, fine grain, a few bright mineral flecks
  basalt(x, y) {
    // warp the cells so cracks wander instead of forming tidy paving stones; crack width varies
    const wx = x + 46 * (fbm(x, y, 128, 34, 3) - 0.5), wy = y + 46 * (fbm(x, y, 128, 35, 3) - 0.5);
    const [a, b] = worley(wx, wy, 64, 31), [a2, b2] = worley(wx, wy, 32, 36), g = fbm(x, y, 16, 32, 4), fine = vnoise(x, y, 2, 33);
    const crack = Math.min(1, (b - a) * (4 + 6 * fbm(x, y, 64, 37, 2)), 0.35 + (b2 - a2) * 3);
    const h = 0.25 + 0.55 * crack * (0.7 + 0.3 * g) + 0.2 * fine;
    const t = 150 + 70 * g + 25 * fine;
    const c = crack < 0.25 ? 0.35 + crack * 2 : 1;
    return [h, [t * c, t * 0.94 * c, t * 0.9 * c]];
  },
  // ash ground: soft drifts, small pebbles and grit
  ash(x, y) {
    const drift = fbm(x, y, 96, 41, 3), grit = vnoise(x, y, 2, 42), [p1] = worley(x, y, 18, 43), peb = Math.max(0, 1 - p1 * 2.6);
    const h = 0.35 * drift + 0.25 * grit + 0.5 * peb;
    const t = 175 + 50 * drift + 30 * grit - 55 * peb * (0.5 + 0.5 * hash(Math.floor(x / 18), Math.floor(y / 18), 44));
    return [h, [t, t * 0.95, t * 0.9]];
  },
  // scoria: porous, holes and bubbly bumps (inner slope)
  scoria(x, y) {
    const [a] = worley(x, y, 22, 51), [b] = worley(x, y, 9, 52), g = fbm(x, y, 32, 53, 3);
    const hole = Math.max(0, 0.35 - a) * 2.8 + Math.max(0, 0.3 - b) * 1.6;
    const h = 0.7 - hole * 0.6 + 0.3 * g;
    const t = 165 + 60 * g - 110 * Math.min(1, hole);
    return [h, [t, t * 0.9, t * 0.85]];
  },
};

// height + colour per pixel for each kind (h 0..1, rgb 0..255)
const KINDS = {
  grass(x, y) {
    const n = fbm(x, y, 64, 1), d = fbm(x, y, 8, 2, 2), blade = vnoise(x * 3, y, 4, 3);
    const h = 0.4 * n + 0.6 * blade;
    return [h, [105 + 60 * n + 40 * blade, 135 + 60 * n + 45 * blade, 40 + 25 * d]];
  },
  pavers(x, y) {
    // running-bond pavers 64×42 px with 4 px joints
    const row = Math.floor(y / 42), off = row % 2 ? 32 : 0, col = Math.floor((x + off) / 64);
    const lx = (x + off) % 64, ly = y % 42, j = lx < 4 || ly < 4;
    const tone = 0.75 + 0.25 * hash(col, row, 9), sp = fbm(x, y, 6, 4, 2);
    if (j) return [0.15 + 0.1 * sp, [110 + 30 * sp, 105 + 30 * sp, 95 + 25 * sp]];
    const edge = Math.min(lx - 4, 64 - lx, ly - 4, 42 - ly) / 6;
    return [0.6 + 0.3 * Math.min(1, edge) + 0.1 * sp, [200 * tone + 30 * sp, 192 * tone + 30 * sp, 178 * tone + 25 * sp]];
  },
  bark(x, y) {
    const s = fbm(x * 4, y * 0.5, 32, 5), c = fbm(x, y, 16, 6, 3);
    const h = Math.abs(Math.sin((x / N) * Math.PI * 24 + s * 6));
    return [h * 0.7 + 0.3 * c, [70 + 50 * h + 20 * c, 50 + 35 * h + 15 * c, 35 + 20 * h]];
  },
  leaf(x, y) {
    const n = fbm(x, y, 32, 7), b = vnoise(x, y, 6, 8), spots = vnoise(x, y, 3, 10);
    const h = 0.5 * n + 0.5 * b;
    return [h, [55 + 70 * n + 30 * spots, 105 + 90 * n + 25 * b, 35 + 35 * n]];
  },
  soil(x, y) { const n = fbm(x, y, 32, 11), g = vnoise(x, y, 2, 12); return [0.5 * n + 0.5 * g, [95 + 50 * n + 20 * g, 72 + 35 * n + 15 * g, 50 + 25 * n]]; },
  rock(x, y) { const n = fbm(x, y, 48, 13, 5), c = vnoise(x, y, 4, 14); return [n, [120 + 80 * n + 15 * c, 116 + 76 * n + 15 * c, 108 + 70 * n + 12 * c]]; },
  facade(x, y) {
    // window grid: 32×42 px bays, windows 20×28, light concrete frame
    const bx = x % 32, by = y % 42, win = bx > 6 && bx < 26 && by > 7 && by < 35, n = fbm(x, y, 16, 15, 2);
    if (win) { const r = hash(Math.floor(x / 32), Math.floor(y / 42), 16); return [0.2, [70 + 60 * r, 95 + 60 * r, 130 + 70 * r]]; }
    return [0.7 + 0.2 * n, [200 + 30 * n, 205 + 30 * n, 212 + 30 * n]];
  },
  metal(x, y) { const n = fbm(x, y, 8, 17, 2); return [0.5 + 0.2 * n, [60 + 30 * n, 64 + 30 * n, 72 + 30 * n]]; },
};

// a cluster of leaves on twigs, transparent around them (for crossed leaf cards); card bottom = twig base
function leafCard() {
  const col = new Uint8ClampedArray(N * N * 4), hgt = new Float32Array(N * N);
  const put = (x, y, r, g, b, h) => { if (x < 0 || y < 0 || x >= N || y >= N) return; const i = y * N + x; col[i * 4] = r; col[i * 4 + 1] = g; col[i * 4 + 2] = b; col[i * 4 + 3] = 255; hgt[i] = h; };
  let seed = 1;
  const rnd = () => hash(seed++, 7, 77);
  // twigs from the bottom middle outwards
  const twigs = [];
  for (let t = 0; t < 7; t++) {
    const a = -Math.PI / 2 + (t / 6 - 0.5) * 2.2 + (rnd() - 0.5) * 0.3, len = N * (0.62 + rnd() * 0.25) * (1 - 0.35 * Math.abs(t / 6 - 0.5));
    twigs.push({ x0: N / 2, y0: N - 6, a, len });
    for (let s2 = 0; s2 < len; s2 += 1) { const x = N / 2 + Math.cos(a) * s2, y = N - 6 + Math.sin(a) * s2, w = 1.6 * (1 - s2 / len) + 0.5; for (let dx = -w; dx <= w; dx++) put(Math.round(x + dx), Math.round(y), 92, 70, 48, 0.4); }
  }
  // leaves along the outer part of each twig, more towards the tips
  for (let k = 0; k < 330; k++) {
    const tw = twigs[k % twigs.length], f = 0.12 + 0.88 * Math.sqrt(rnd());
    const bx = tw.x0 + Math.cos(tw.a) * tw.len * f + (rnd() - 0.5) * 60, by = tw.y0 + Math.sin(tw.a) * tw.len * f + (rnd() - 0.5) * 60;
    const L = 30 + rnd() * 30, W = L * (0.38 + rnd() * 0.12), ang = tw.a + (rnd() - 0.5) * 2.2, ca = Math.cos(ang), sa = Math.sin(ang);
    const shade = 0.75 + rnd() * 0.45, yellow = rnd() * 0.3;
    for (let y = Math.floor(by - L); y <= by + L; y++) for (let x = Math.floor(bx - L); x <= bx + L; x++) {
      const u = (x - bx) * ca + (y - by) * sa, v = -(x - bx) * sa + (y - by) * ca; // u along the leaf
      const t = u / L; if (t < -0.05 || t > 1) continue;
      const half = W * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) * 0.5; if (Math.abs(v) > half) continue;
      const vein = Math.abs(v) < 1.2 ? 0.8 : 1, edge = 1 - Math.abs(v) / (half + 0.01);
      put(x, y, (62 + 50 * yellow) * shade * vein, (118 + 40 * edge) * shade * vein, (40 + 10 * edge) * shade * vein, 0.5 + 0.5 * edge);
    }
  }
  return { col, hgt };
}

// raw pixels: { w, h, rgba (Uint8ClampedArray, sRGB), height (Float32Array 0..1), alpha: bool }
export function genPixels(kind) {
  if (kind === 'leafCard') { const { col, hgt } = leafCard(); return { w: N, h: N, rgba: col, height: hgt, alpha: true }; }
  const f = KINDS[kind] || VOLCANIC[kind];
  if (!f) return null;
  const hgt = new Float32Array(N * N), col = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [h, c] = f(x, y); const i = y * N + x; hgt[i] = h; col[i * 4] = clamp(c[0]); col[i * 4 + 1] = clamp(c[1]); col[i * 4 + 2] = clamp(c[2]); col[i * 4 + 3] = 255; }
  return { w: N, h: N, rgba: col, height: hgt, alpha: false };
}

const cache = new Map();
export function makeTexture(THREE, kind, { normalStrength = 2 } = {}) {
  const key = `${kind}|${normalStrength}`;
  if (cache.has(key)) return cache.get(key);
  const px = genPixels(kind);
  if (!px) return null;
  const hgt = px.height, col = px.rgba;
  const nrm = new Uint8ClampedArray(N * N * 4);
  const H = (x, y) => hgt[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * normalStrength, dy = (H(x, y + 1) - H(x, y - 1)) * normalStrength, l = Math.hypot(dx, dy, 1), i = (y * N + x) * 4;
    nrm[i] = 128 - (dx / l) * 127; nrm[i + 1] = 128 - (dy / l) * 127; nrm[i + 2] = 128 + (1 / l) * 127; nrm[i + 3] = 255;
  }
  const tex = (data, srgb) => { const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  const out = { map: tex(col, true), normalMap: tex(nrm, false), alpha: px.alpha };
  if (px.alpha) out.map.wrapS = out.map.wrapT = THREE.ClampToEdgeWrapping;
  cache.set(key, out);
  return out;
}
export const TEXTURE_KINDS = [...Object.keys(KINDS), ...Object.keys(VOLCANIC), 'leafCard'];
