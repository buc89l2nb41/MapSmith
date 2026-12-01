// The only things an asset generator gets: geometry builders, a transform helper, merging, and the seeded rng
// passed to build(). Generators must not import anything else, read files, use the network, Date or Math.random.
import { box, cylinder, cone, blob, lathe, disc, torus, mat, applyMat } from '../geom.js';

const place = (piece, m) => ({ ...piece, pos: applyMat(m, piece.pos) });
function merge(list) {
  const pos = [], anyUv = list.some((p) => p.uv);
  const uv = anyUv ? [] : null;
  for (const p of list) { pos.push(...p.pos); if (anyUv) { if (p.uv) uv.push(...p.uv); else for (let i = 0; i < p.pos.length / 3; i++) uv.push(0, 0); } }
  return anyUv ? { pos, uv } : { pos };
}
// an upright card w×h in the XY plane, bottom middle at the origin, texture coordinates 0..1 (u right, v up).
// For leaf cards: use a material with a transparent texture; cards are seen from both sides.
function card(w, h) {
  const a = [-w / 2, 0, 0], b = [w / 2, 0, 0], c = [w / 2, h, 0], d = [-w / 2, h, 0];
  return { pos: [...a, ...b, ...c, ...a, ...c, ...d], uv: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1] };
}

export const KIT = Object.freeze({
  box, cylinder, cone, blob, lathe, disc, torus, card,
  mat: Object.freeze({ ...mat }),
  place, merge,
  lerp: (a, b, t) => a + (b - a) * t,
  clamp: (x, a, b) => Math.max(a, Math.min(b, x)),
  // trs([x,y,z], [rx,ry,rz], [sx,sy,sz]) then place(piece, m)
  at: (piece, t = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) => place(piece, mat.trs(t, r, s)),
});
