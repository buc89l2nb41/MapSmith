// Indexed meshes for baking: weld triangle soup, simplify by vertex clustering, flat normals helpers.
// mesh = { pos: Float32Array (xyz), col: Float32Array|null (rgb, sRGB), idx: Uint32Array }

// Weld identical vertices (position + colour) within eps.
export function weld(pos, col = null, eps = 1e-4) {
  const map = new Map(), P = [], C = [], I = new Uint32Array(pos.length / 3);
  const q = (v) => Math.round(v / eps);
  for (let i = 0; i < pos.length / 3; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    let key = `${q(x)},${q(y)},${q(z)}`;
    if (col) key += `|${Math.round(col[i * 3] * 255)},${Math.round(col[i * 3 + 1] * 255)},${Math.round(col[i * 3 + 2] * 255)}`;
    let k = map.get(key);
    if (k === undefined) { k = P.length / 3; map.set(key, k); P.push(x, y, z); if (col) C.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]); }
    I[i] = k;
  }
  // drop degenerate triangles (two corners welded together, or almost no area): engines remove them on import,
  // so keeping them would make the bundle's triangle counts disagree with the engine's
  const keep = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2];
    if (a === b || b === c || a === c) continue;
    const ax = P[b * 3] - P[a * 3], ay = P[b * 3 + 1] - P[a * 3 + 1], az = P[b * 3 + 2] - P[a * 3 + 2], bx = P[c * 3] - P[a * 3], by = P[c * 3 + 1] - P[a * 3 + 1], bz = P[c * 3 + 2] - P[a * 3 + 2];
    if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) < 2e-6) continue; // area < 1 mm²
    keep.push(a, b, c);
  }
  return { pos: Float32Array.from(P), col: col ? Float32Array.from(C) : null, idx: Uint32Array.from(keep) };
}

// Vertex clustering: snap vertices to a grid of `cell` metres, average each cluster, drop collapsed triangles.
export function cluster(mesh, cell) {
  if (cell <= 0) return mesh;
  const { pos, col, idx } = mesh;
  const n = pos.length / 3, key = new Array(n), groups = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor(pos[i * 3] / cell)},${Math.floor(pos[i * 3 + 1] / cell)},${Math.floor(pos[i * 3 + 2] / cell)}`;
    key[i] = k;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { id: groups.size, sx: 0, sy: 0, sz: 0, r: 0, gg: 0, b: 0, n: 0 }));
    g.sx += pos[i * 3]; g.sy += pos[i * 3 + 1]; g.sz += pos[i * 3 + 2]; g.n++;
    if (col) { g.r += col[i * 3]; g.gg += col[i * 3 + 1]; g.b += col[i * 3 + 2]; }
  }
  const P = new Float32Array(groups.size * 3), C = col ? new Float32Array(groups.size * 3) : null;
  for (const g of groups.values()) {
    P[g.id * 3] = g.sx / g.n; P[g.id * 3 + 1] = g.sy / g.n; P[g.id * 3 + 2] = g.sz / g.n;
    if (C) { C[g.id * 3] = g.r / g.n; C[g.id * 3 + 1] = g.gg / g.n; C[g.id * 3 + 2] = g.b / g.n; }
  }
  const out = [], seen = new Set();
  for (let t = 0; t < idx.length; t += 3) {
    const a = groups.get(key[idx[t]]).id, b = groups.get(key[idx[t + 1]]).id, c = groups.get(key[idx[t + 2]]).id;
    if (a === b || b === c || a === c) continue;
    const s = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(s)) continue; // two triangles collapsed onto the same three clusters
    seen.add(s);
    out.push(a, b, c);
  }
  return { pos: P, col: C, idx: Uint32Array.from(out) };
}

export const triCount = (m) => m.idx.length / 3;

export function bounds(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { const v = pos[i + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  return { lo, hi, size: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

// Back to triangle soup (for the shape checks' ray index and for viewers).
export function soup(m) {
  const out = new Float32Array(m.idx.length * 3);
  for (let t = 0; t < m.idx.length; t++) { const v = m.idx[t]; out[t * 3] = m.pos[v * 3]; out[t * 3 + 1] = m.pos[v * 3 + 1]; out[t * 3 + 2] = m.pos[v * 3 + 2]; }
  return out;
}
export function soupCol(m) {
  if (!m.col) return null;
  const out = new Float32Array(m.idx.length * 3);
  for (let t = 0; t < m.idx.length; t++) { const v = m.idx[t]; out[t * 3] = m.col[v * 3]; out[t * 3 + 1] = m.col[v * 3 + 1]; out[t * 3 + 2] = m.col[v * 3 + 2]; }
  return out;
}
