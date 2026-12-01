// Tiny geometry kit in pure JS (no three.js) so parts build the same meshes in the browser and in Node.
// Everything is triangle soup, Y up, metres. A piece = { pos: number[], col?: number[] }.

// ---- 4x4 matrices (column-major like three.js) ----
export const mat = {
  ident: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  },
  t: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  s: (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  ry: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
  rx: (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
  rz: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
  // translate * rotY * rotX * rotZ * scale
  trs(t = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
    return [mat.t(...t), mat.ry(r[1]), mat.rx(r[0]), mat.rz(r[2]), mat.s(...s)].reduce((a, b) => mat.mul(a, b));
  },
};
export function applyMat(m, pos) {
  const o = new Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    o[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    o[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    o[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return o;
}

const tri = (p, a, b, c) => p.push(...a, ...b, ...c);
const quad = (p, a, b, c, d) => { tri(p, a, b, c); tri(p, a, c, d); };

// ---- primitives ----
export function box(w, h, d) {
  const x = w / 2, y = h / 2, z = d / 2, p = [];
  const v = (i, j, k) => [i ? x : -x, j ? y : -y, k ? z : -z];
  quad(p, v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1));
  quad(p, v(1, 0, 0), v(0, 0, 0), v(0, 1, 0), v(1, 1, 0));
  quad(p, v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0));
  quad(p, v(1, 0, 1), v(1, 0, 0), v(1, 1, 0), v(1, 1, 1));
  quad(p, v(0, 1, 1), v(1, 1, 1), v(1, 1, 0), v(0, 1, 0));
  quad(p, v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1));
  return { pos: p };
}

// centred on y = 0 like three.js CylinderGeometry
export function cylinder(rTop, rBot, h, seg = 8, caps = true) {
  const p = [], y0 = -h / 2, y1 = h / 2;
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    const b0 = [Math.cos(a0) * rBot, y0, Math.sin(a0) * rBot], b1 = [Math.cos(a1) * rBot, y0, Math.sin(a1) * rBot];
    const t0 = [Math.cos(a0) * rTop, y1, Math.sin(a0) * rTop], t1 = [Math.cos(a1) * rTop, y1, Math.sin(a1) * rTop];
    quad(p, b0, t0, t1, b1);
    if (caps) { tri(p, [0, y1, 0], t1, t0); tri(p, [0, y0, 0], b0, b1); }
  }
  return { pos: p };
}
export const cone = (r, h, seg = 8) => cylinder(0.0001, r, h, seg, true);

// low-poly blob: icosahedron (detail 0) with optional jitter from rnd()
const T = (1 + Math.sqrt(5)) / 2;
const ICO_V = [[-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0], [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T], [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1]].map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; });
const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
export function blob(rx, ry = rx, rz = rx, rnd = null, jitter = 0) {
  const v = ICO_V.map(([x, y, z]) => { const j = rnd ? 1 + (rnd() - 0.5) * 2 * jitter : 1; return [x * rx * j, y * ry * j, z * rz * j]; });
  const p = [];
  for (const [a, b, c] of ICO_F) tri(p, v[a], v[b], v[c]);
  return { pos: p };
}

// surface of revolution: profile [[r, y], ...] inner to outer; deform(x, y, z, r, a) -> [x, y, z]; color(r, y, x, z) -> [r, g, b]
export function lathe(profile, seg, { deform = null, color = null } = {}) {
  const rows = [];
  for (let s = 0; s <= seg; s++) {
    const a = (s / seg) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
    rows.push(profile.map(([r, y]) => {
      let v = [c * r, y, sn * r];
      if (deform) v = deform(v[0], v[1], v[2], r, a);
      return { v, c: color ? color(r, y, v[0], v[2]) : null };
    }));
  }
  const p = [], col = [];
  const push = (q) => { p.push(...q.v); if (color) col.push(...q.c); };
  for (let s = 0; s < seg; s++) for (let k = 0; k < profile.length - 1; k++) {
    const a = rows[s][k], b = rows[s + 1][k], c = rows[s + 1][k + 1], d = rows[s][k + 1];
    push(a); push(c); push(d); push(a); push(b); push(c); // front = left of the profile direction (up / outward for inner-to-outer)
  }
  return color ? { pos: p, col } : { pos: p };
}

// flat disc in the XZ plane at y = 0, subdivided in rings so vertex colours do not streak
export function disc(r, rings, seg, color = null) {
  const pt = (i, k) => { const rr = (i / rings) * r, a = (k / seg) * Math.PI * 2; return [Math.cos(a) * rr, 0, Math.sin(a) * rr]; };
  const p = [], col = [];
  const put = (v) => { p.push(...v); if (color) col.push(...color(v[0], v[2])); };
  for (let i = 0; i < rings; i++) for (let k = 0; k < seg; k++) {
    const a = pt(i, k), b = pt(i, k + 1), c = pt(i + 1, k + 1), d = pt(i + 1, k);
    if (i > 0) { put(a); put(b); put(c); }
    put(a); put(c); put(d); // faces +Y
  }
  return color ? { pos: p, col } : { pos: p };
}

export function torus(R, r, seg = 16, tube = 6) {
  const p = [];
  const at = (i, j) => { const u = (i / seg) * Math.PI * 2, v = (j / tube) * Math.PI * 2; return [(R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u)]; };
  for (let i = 0; i < seg; i++) for (let j = 0; j < tube; j++) quad(p, at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)); // faces out of the tube
  return { pos: p };
}

export const tris = (piece) => piece.pos.length / 9;
