// Low-poly prop meshes shared by the web viewer and the GLB exporter.
// Each part: { positions: number[], color: [r,g,b] } in metres, Y up, origin at the ground. Flat shaded (no shared verts).

function cone(r, y0, y1, sides, off = 0) {
  const p = [];
  for (let k = 0; k < sides; k++) {
    const a0 = ((k + off) / sides) * Math.PI * 2, a1 = ((k + 1 + off) / sides) * Math.PI * 2;
    const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r, x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
    p.push(x0, y0, z0, 0, y1, 0, x1, y0, z1); // side
    p.push(x0, y0, z0, x1, y0, z1, 0, y0, 0); // base
  }
  return p;
}
function prism(r, y0, y1, sides) {
  const p = [];
  for (let k = 0; k < sides; k++) {
    const a0 = (k / sides) * Math.PI * 2, a1 = ((k + 1) / sides) * Math.PI * 2;
    const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r, x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
    p.push(x0, y0, z0, x0, y1, z0, x1, y1, z1, x0, y0, z0, x1, y1, z1, x1, y0, z1);
    p.push(x0, y1, z0, 0, y1, 0, x1, y1, z1);
  }
  return p;
}
// Icosahedron, optionally squashed / jittered by a fixed table so it looks hand-made.
const ICO_V = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  return v.map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; });
})();
const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
const JIT = [0.92, 1.08, 0.97, 1.05, 0.9, 1.1, 1.0, 0.94, 1.06, 0.96, 1.03, 0.91];
function blob(rx, ry, rz, cy, jit = 0) {
  const v = ICO_V.map(([x, y, z], i) => { const j = 1 + (JIT[i] - 1) * jit; return [x * rx * j, y * ry * j + cy, z * rz * j]; });
  const p = [];
  for (const [a, b, c] of ICO_F) p.push(...v[a], ...v[b], ...v[c]);
  return p;
}

export const PROPS = {
  pine: [
    { name: 'trunk', positions: prism(0.25, 0, 1.6, 5), color: [0.36, 0.25, 0.17] },
    { name: 'crown', positions: [...cone(2.0, 1.2, 4.6, 7), ...cone(1.5, 3.2, 6.2, 7, 0.5), ...cone(0.95, 4.9, 7.6, 7)], color: [0.16, 0.36, 0.22] },
  ],
  round: [
    { name: 'trunk', positions: prism(0.28, 0, 2.2, 5), color: [0.4, 0.28, 0.18] },
    { name: 'crown', positions: blob(2.3, 2.0, 2.3, 3.9, 1), color: [0.33, 0.55, 0.22] },
  ],
  bush: [{ name: 'leaves', positions: blob(1.0, 0.7, 1.0, 0.45, 1), color: [0.27, 0.48, 0.2] }],
  rock: [{ name: 'stone', positions: blob(1.0, 0.65, 0.85, 0.25, 1), color: [0.5, 0.5, 0.48] }],
};

// Ground detail: grass tuft (5 crossed blades) and a small flower. Kept tiny in triangle count.
function blades(n, h, w, lean) {
  const p = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + k * 0.7, ca = Math.cos(a), sa = Math.sin(a);
    const r = 0.12 + (k % 3) * 0.06, bx = ca * r, bz = sa * r;
    const px = -sa * w, pz = ca * w, hh = h * (0.75 + (k % 2) * 0.35);
    p.push(bx - px, 0, bz - pz, bx + px, 0, bz + pz, bx + ca * lean, hh, bz + sa * lean);
  }
  return p;
}
export const DETAIL_PROPS = {
  grass: [{ name: 'blades', positions: blades(5, 0.55, 0.06, 0.12), color: [0.36, 0.6, 0.24] }],
  flower: [
    { name: 'stem', positions: blades(3, 0.4, 0.025, 0.05), color: [0.3, 0.55, 0.22] },
    { name: 'petals', positions: blob(0.09, 0.06, 0.09, 0.45, 1), color: [0.95, 0.85, 0.35] },
  ],
};

export const propTris = (type) => PROPS[type].reduce((s, p) => s + p.positions.length / 9, 0);

// POI markers: simple shapes for the viewer and GLB.
function box(w, h, d, x = 0, z = 0, y0 = 0) {
  const X = [x - w / 2, x + w / 2], Y = [y0, y0 + h], Z = [z - d / 2, z + d / 2];
  const q = (a, b, c, e) => [...a, ...b, ...c, ...a, ...c, ...e];
  const P = (i, j, k) => [X[i], Y[j], Z[k]];
  return [
    ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)), ...q(P(1, 0, 0), P(0, 0, 0), P(0, 1, 0), P(1, 1, 0)),
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), ...q(P(1, 0, 1), P(1, 0, 0), P(1, 1, 0), P(1, 1, 1)),
    ...q(P(0, 1, 1), P(1, 1, 1), P(1, 1, 0), P(0, 1, 0)),
  ];
}
function roof(w, d, y0, rise, x = 0, z = 0) {
  const a = [x - w / 2, y0, z - d / 2], b = [x + w / 2, y0, z - d / 2], c = [x + w / 2, y0, z + d / 2], e = [x - w / 2, y0, z + d / 2];
  const r0 = [x - w / 2, y0 + rise, z], r1 = [x + w / 2, y0 + rise, z];
  return [...a, ...r0, ...r1, ...a, ...r1, ...b, ...e, ...c, ...r1, ...e, ...r1, ...r0, ...a, ...e, ...r0, ...b, ...r1, ...c];
}
const move = (p, dx, dz) => p.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 2 ? v + dz : v));

export const POI_MESH = {
  village: [
    { name: 'walls', positions: [...box(5, 3, 4, -5, -3), ...box(4, 2.6, 4, 5, -4), ...box(5, 3, 4, 4, 5), ...box(3.5, 2.4, 3.5, -5, 6)], color: [0.86, 0.8, 0.66] },
    { name: 'roofs', positions: [...roof(5.6, 4.6, 3, 2.2, -5, -3), ...roof(4.6, 4.6, 2.6, 1.9, 5, -4), ...roof(5.6, 4.6, 3, 2.2, 4, 5), ...roof(4, 4, 2.4, 1.7, -5, 6)], color: [0.66, 0.27, 0.2] },
    { name: 'well', positions: prism(0.9, 0, 0.9, 8), color: [0.55, 0.55, 0.55] },
  ],
  tower: [
    { name: 'stone', positions: [...prism(2.4, 0, 13, 8), ...prism(2.9, 12, 13.5, 8)], color: [0.7, 0.68, 0.62] },
    { name: 'roof', positions: cone(3.2, 13.5, 18, 8), color: [0.26, 0.33, 0.55] },
  ],
  cave: [
    { name: 'rock', positions: [...move(blob(3.6, 3.2, 2.6, 2.2, 1), 0, -1.5), ...move(blob(1.8, 2.6, 1.8, 1.2, 1), -3.2, 0), ...move(blob(1.8, 2.6, 1.8, 1.2, 1), 3.2, 0)], color: [0.42, 0.4, 0.38] },
    { name: 'mouth', positions: box(2.6, 2.8, 0.4, 0, 1.2), color: [0.05, 0.05, 0.06] },
  ],
  shore: [
    { name: 'dock', positions: [...box(2.5, 0.3, 8, 0, 0, 0.6), ...box(0.3, 1.2, 0.3, -1.1, 3.8), ...box(0.3, 1.2, 0.3, 1.1, 3.8)], color: [0.55, 0.4, 0.26] },
    { name: 'hut', positions: [...box(3, 2.2, 3, 0, -5), ...roof(3.6, 3.6, 2.2, 1.6, 0, -5)], color: [0.62, 0.48, 0.32] },
  ],
  camp: [
    { name: 'tent', positions: [...roof(3.2, 3, 0, 2.2, -1.5, 0), ...roof(2.6, 2.6, 0, 1.8, 2.2, 1.5)], color: [0.85, 0.72, 0.42] },
    { name: 'fire', positions: cone(0.6, 0, 0.9, 6), color: [0.95, 0.45, 0.15] },
  ],
};
