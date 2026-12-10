// Simple colliders (turned boxes and circles) measured from the built meshes, for games that do not collide
// against triangle meshes. Pure JS, same in browser and Node.
//
// How: every object (a connected chunk of a static piece, or one placed asset) is cut to the body band
// (floor + stepHeight .. floor + capsule height). What is left in the band is grouped into connected clusters; each
// cluster gets the smaller of its tightest box and tightest circle, if that shape is really filled (cover): the
// cross-section of the object at a few heights is sampled inside the shape. A ring wall or an L-shaped block is not
// a box, so it is listed in `left` (mesh collision only) instead of being forced into one.
//
// shape = { kind: 'box', px, pz, yaw_deg, hx, hz, y0, y1, part, src, cover } | { kind: 'circle', px, pz, r, y0, y1, part, src, cover }
//   box: centre (px, pz), half sizes hx, hz along its own axes, turned yaw_deg around +Y (same turn as instances.json):
//        world -> box:  lx = c*dx - s*dz,  lz = s*dx + c*dz   (c = cos yaw, s = sin yaw, dx = x - px, dz = z - pz)
//   src: 'static' | 'instance' (then `of`: 'asset#variant', `k`: instance number)
//   loose: true  an instance whose band slice is not filled by the shape (cover below minCover); it has no mesh collision
//                to fall back on, so the shape is still written

const Q = 1000; // vertices closer than 1 mm are the same point
export const COLLIDER_DEFAULTS = {
  minCover: 0.75,     // a shape must be this full of the object, or it is not written (static) / marked loose (instance)
  minSide: 0.1,       // smaller than this on its long side: ignored
  minHeight: 0.1,     // reaches less than this into the band: ignored (a root, a curb you step over)
  overhead: 0.5,      // a cluster that hangs (does not start at the band's bottom) counts only if its underside is below this part of the band; above it you walk under (branch, sign)
  thin: 0.05, grid: 12, heights: 6, passMinHeight: 0.5,
};
const r3 = (v) => +v.toFixed(3);

// ---------- cutting ----------
function clipY(poly, y, above) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = above ? a[1] >= y : a[1] <= y, ib = above ? b[1] >= y : b[1] <= y;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (y - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t]); }
  }
  return out;
}
// triangles (soup) cut to y0..y1 -> polygons [[x, y, z], ...]
function clipBand(pos, y0, y1) {
  const out = [];
  for (let i = 0; i < pos.length; i += 9) {
    const lo = Math.min(pos[i + 1], pos[i + 4], pos[i + 7]), hi = Math.max(pos[i + 1], pos[i + 4], pos[i + 7]);
    if (hi <= y0 || lo >= y1) continue;
    let poly = [[pos[i], pos[i + 1], pos[i + 2]], [pos[i + 3], pos[i + 4], pos[i + 5]], [pos[i + 6], pos[i + 7], pos[i + 8]]];
    if (lo < y0) poly = clipY(poly, y0, true);
    if (hi > y1 && poly.length) poly = clipY(poly, y1, false);
    if (poly.length >= 2) out.push(poly);
  }
  return out;
}
// polygons that share a vertex belong together; returns lists of polygon numbers, in first-seen order
function groups(count, vertsOf) {
  const parent = Int32Array.from({ length: count }, (_, i) => i), seen = new Map();
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let p = 0; p < count; p++) vertsOf(p, (x, y, z) => {
    // two numbers instead of a string key: (x, z) picks a column, y is looked up inside it
    const k = (Math.round(x * Q) + 2e6) * 4e6 + Math.round(z * Q) + 2e6, iy = Math.round(y * Q);
    let col = seen.get(k);
    if (!col) seen.set(k, (col = []));
    for (let i = 0; i < col.length; i += 2) if (col[i] === iy) { const a = find(col[i + 1]), b = find(p); if (a !== b) parent[b] = a; return; }
    col.push(iy, p);
  });
  const by = new Map();
  for (let p = 0; p < count; p++) { const r = find(p); let g = by.get(r); if (!g) by.set(r, (g = [])); g.push(p); }
  return [...by.values()];
}
// where the triangles cross the plane y = h: segments [x1, z1, x2, z2], turned so the triangle's outside is on one side
function section(pos, h) {
  const segs = [];
  for (let i = 0; i < pos.length; i += 9) {
    const ys = [pos[i + 1], pos[i + 4], pos[i + 7]];
    if (Math.min(...ys) >= h || Math.max(...ys) <= h) continue;
    const pts = [];
    for (let e = 0; e < 3; e++) {
      const a = i + e * 3, b = i + ((e + 1) % 3) * 3;
      if ((pos[a + 1] > h) === (pos[b + 1] > h)) continue;
      const t = (h - pos[a + 1]) / (pos[b + 1] - pos[a + 1]);
      pts.push(pos[a] + (pos[b] - pos[a]) * t, pos[a + 2] + (pos[b + 2] - pos[a + 2]) * t);
    }
    if (pts.length !== 4) continue;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2], vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    if ((pts[2] - pts[0]) * nz - (pts[3] - pts[1]) * nx < 0) segs.push(pts[2], pts[3], pts[0], pts[1]); else segs.push(pts[0], pts[1], pts[2], pts[3]);
  }
  return segs;
}
// is (x, z) inside the cross-section? odd crossings, or a winding number that is not zero (overlapping solids)
function inSection(segs, x, z) {
  let odd = false, wind = 0;
  for (let i = 0; i < segs.length; i += 4) {
    const z1 = segs[i + 1], z2 = segs[i + 3];
    if ((z1 > z) === (z2 > z)) continue;
    if (segs[i] + ((z - z1) / (z2 - z1)) * (segs[i + 2] - segs[i]) > x) { odd = !odd; wind += z2 > z1 ? 1 : -1; }
  }
  return odd || wind !== 0;
}

// ---------- fitting ----------
function hull(pts) { // pts: [[x, z]], returns the convex hull counter-clockwise without repeats
  const p = [...new Map(pts.map((q) => [`${Math.round(q[0] * Q)},${Math.round(q[1] * Q)}`, q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 1e-12) lower.pop(); lower.push(q); }
  for (const q of p.slice().reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 1e-12) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
// tightest box around a hull: one side lies along a hull edge. yaw is kept in (-90, 90] and 0 wins ties.
function minRect(h) {
  let best = null;
  const tryDir = (ex, ez) => {
    const l = Math.hypot(ex, ez);
    if (l < 1e-9) return;
    ex /= l; ez /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of h) { const a = x * ex + z * ez, b = -x * ez + z * ex; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area - 1e-9) { const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2; best = { area, ex, ez, hx: (a1 - a0) / 2, hz: (b1 - b0) / 2, cx: ca * ex - cb * ez, cz: ca * ez + cb * ex }; }
  };
  tryDir(1, 0); // axis-aligned first, so straight things stay at yaw 0
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; tryDir(b[0] - a[0], b[1] - a[1]); }
  // box x axis = (ex, ez) in world; world = R(yaw) * local with X = c*lx + s*lz, Z = -s*lx + c*lz, so c = ex, s = -ez
  let yaw = (Math.atan2(-best.ez, best.ex) * 180) / Math.PI, { hx, hz } = best;
  while (yaw > 90) yaw -= 180;
  while (yaw <= -90) yaw += 180;
  if (yaw > 45 || yaw <= -45) { yaw += yaw > 0 ? -90 : 90; [hx, hz] = [hz, hx]; } // same box, smaller turn
  return { cx: best.cx, cz: best.cz, hx, hz, yaw, area: best.area };
}
// smallest circle around the hull points
function minCircle(h) {
  const circ2 = (a, b) => ({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, r: Math.hypot(a[0] - b[0], a[1] - b[1]) / 2 });
  const circ3 = (a, b, c) => {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-12) return null;
    const aa = a[0] * a[0] + a[1] * a[1], bb = b[0] * b[0] + b[1] * b[1], cc = c[0] * c[0] + c[1] * c[1];
    const x = (aa * (b[1] - c[1]) + bb * (c[1] - a[1]) + cc * (a[1] - b[1])) / d, z = (aa * (c[0] - b[0]) + bb * (a[0] - c[0]) + cc * (b[0] - a[0])) / d;
    return { x, z, r: Math.hypot(a[0] - x, a[1] - z) };
  };
  const has = (c, p) => Math.hypot(p[0] - c.x, p[1] - c.z) <= c.r + 1e-9;
  let c = { x: h[0][0], z: h[0][1], r: 0 };
  for (let i = 1; i < h.length; i++) {
    if (has(c, h[i])) continue;
    c = { x: h[i][0], z: h[i][1], r: 0 };
    for (let j = 0; j < i; j++) {
      if (has(c, h[j])) continue;
      c = circ2(h[i], h[j]);
      for (let k = 0; k < j; k++) if (!has(c, h[k])) c = circ3(h[i], h[j], h[k]) || c;
    }
  }
  return c;
}
const turn = (yawDeg) => { const a = (yawDeg * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; };

// One cluster of band polygons -> { shape (local to the object), cover, ok } or null when it is too small to matter.
function fit(polys, sectionAt, O) {
  const pts = [];
  let y0 = Infinity, y1 = -Infinity;
  for (const poly of polys) for (const v of poly) { pts.push([v[0], v[2]]); if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1]; }
  if (y1 - y0 < O.minHeight) return null;
  if (y0 > O.band[0] + (O.band[1] - O.band[0]) * O.overhead) return null;
  const h = hull(pts);
  if (h.length < 2) return null;
  const rect = minRect(h);
  if (Math.max(rect.hx, rect.hz) * 2 < O.minSide) return null;
  const [c, s] = turn(rect.yaw), heights = Array.from({ length: O.heights }, (_, k) => y0 + ((y1 - y0) * (k + 0.5)) / O.heights);
  const n = O.grid;
  if (Math.min(rect.hx, rect.hz) < O.thin) {
    // a wall, a fence, a plane: is there something in the band all along it? stations along the long side
    const long = rect.hx >= rect.hz, L = long ? rect.hx : rect.hz, T = (long ? rect.hz : rect.hx) + 0.05;
    const edges = [];
    for (const poly of polys) for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; edges.push(a[0], a[2], b[0], b[2]); }
    let hit = 0;
    for (let k = 0; k < n * 2; k++) {
      const u = ((k + 0.5) / (n * 2)) * 2 - 1, lx = long ? u * L : 0, lz = long ? 0 : u * L;
      const ax = lx + (long ? 0 : -T), az = lz + (long ? -T : 0), bx = lx + (long ? 0 : T), bz = lz + (long ? T : 0);
      const A = [rect.cx + c * ax + s * az, rect.cz - s * ax + c * az], B = [rect.cx + c * bx + s * bz, rect.cz - s * bx + c * bz];
      for (let e = 0; e < edges.length; e += 4) if (segSeg(A[0], A[1], B[0], B[1], edges[e], edges[e + 1], edges[e + 2], edges[e + 3])) { hit++; break; }
    }
    const cover = hit / (n * 2);
    return { shape: { kind: 'box', cx: rect.cx, cz: rect.cz, yaw: rect.yaw, hx: Math.max(rect.hx, O.thin / 2), hz: Math.max(rect.hz, O.thin / 2) }, y0, y1, cover, ok: cover >= O.minCover };
  }
  const circ = minCircle(h);
  // part of the shape that is inside the object at some height of the cluster (a leaning trunk fills its box bit by bit)
  const secs = heights.map(sectionAt);
  const coverOf = (inside, toWorld) => {
    let all = 0, in_ = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const u = (((i + 0.5) / n) * 2 - 1) * 0.98, v = (((j + 0.5) / n) * 2 - 1) * 0.98;
      if (!inside(u, v)) continue;
      all++;
      const [x, z] = toWorld(u, v);
      if (secs.some((segs) => inSection(segs, x + 1.3e-5, z + 0.7e-5))) in_++;
    }
    return all ? in_ / all : 0;
  };
  const cands = [
    { shape: { kind: 'circle', cx: circ.x, cz: circ.z, r: circ.r }, area: Math.PI * circ.r * circ.r, cover: coverOf((u, v) => u * u + v * v <= 0.98 * 0.98, (u, v) => [circ.x + u * circ.r, circ.z + v * circ.r]) },
    { shape: { kind: 'box', cx: rect.cx, cz: rect.cz, yaw: rect.yaw, hx: rect.hx, hz: rect.hz }, area: rect.area, cover: coverOf(() => true, (u, v) => { const lx = u * rect.hx, lz = v * rect.hz; return [rect.cx + c * lx + s * lz, rect.cz - s * lx + c * lz]; }) },
  ];
  const good = cands.filter((q) => q.cover >= O.minCover).sort((a, b) => a.area - b.area)[0];
  const pick = good || cands.sort((a, b) => b.cover - a.cover || a.area - b.area)[0];
  return { shape: pick.shape, y0, y1, cover: pick.cover, ok: !!good };
}

// Cut one object (triangle soup, any frame) to y0..y1 and fit every cluster.
function fitObject(pos, y0, y1, O) {
  O = { ...O, band: [y0, y1] };
  const polys = clipBand(pos, y0, y1);
  if (!polys.length) return [];
  const cache = new Map();
  const sectionAt = (h) => { const k = Math.round(h * Q); let s = cache.get(k); if (!s) cache.set(k, (s = section(pos, h))); return s; };
  const out = [];
  for (const g of groups(polys.length, (p, f) => { for (const v of polys[p]) f(v[0], v[1], v[2]); })) {
    const r = fit(g.map((p) => polys[p]), sectionAt, O);
    if (r) out.push(r);
  }
  return out;
}

/**
 * input = {
 *   statics:   [{ partId, mat, role: 'solid' | 'dress', pos }]   world space pieces that stay where they are
 *   instances: [{ partId, asset, variant, pos: [x, y, z], yaw, s }]
 *   assetMesh: (asset, variant) => { parts: [{ mat, pos, uv? }] } | null     the placed object at the origin
 *   floorAt:   (x, yTop, z, yBottom) => y | null    highest walkable floor in that height range
 * }
 * profile: capsule { radius, halfHeight }, stepHeight; profile.colliders overrides COLLIDER_DEFAULTS
 */
export function buildColliders(input, profile, opts = {}) {
  const t0 = globalThis.performance ? performance.now() : 0;
  const O = { ...COLLIDER_DEFAULTS, ...(profile.colliders || {}), ...opts };
  const step = profile.stepHeight, tall = profile.capsule.halfHeight * 2, radius = profile.capsule.radius;
  const shapes = [], left = [], passThrough = [];

  for (const pc of input.statics || []) {
    if ((pc.role !== 'solid' && pc.role !== 'dress') || pc.uv) continue;
    const pos = pc.pos, nt = pos.length / 9;
    let foot = Infinity;
    for (let i = 1; i < pos.length; i += 3) if (pos[i] < foot) foot = pos[i];
    for (const g of groups(nt, (t, f) => { for (let k = 0; k < 9; k += 3) f(pos[t * 9 + k], pos[t * 9 + k + 1], pos[t * 9 + k + 2]); })) {
      const chunk = new Float32Array(g.length * 9);
      let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      g.forEach((t, n) => { for (let k = 0; k < 9; k++) { const v = pos[t * 9 + k]; chunk[n * 9 + k] = v; const a = k % 3; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; } });
      // the floor this chunk stands on (looked up at its centre and halfway to its corners): the lowest walkable height
      // within the chunk's own height; if there is none, the floor below it (a branch, a sign on a pole: the band is
      // down there, so a thing up in the air gets no collider); off the floor altogether, the underside of the whole piece
      // (a tree outside the walkable area: its branches are measured from the foot of its trunk)
      let floor = null, below = null;
      const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
      for (const [u, v] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
        if (!input.floorAt) break;
        const x = cx + u * (hi[0] - lo[0]) / 2, z = cz + v * (hi[2] - lo[2]) / 2;
        const y = input.floorAt(x, hi[1], z, lo[1] - 1);
        if (y != null) { if (floor == null || y < floor) floor = y; continue; }
        const d = input.floorAt(x, lo[1] - 1, z, lo[1] - 1000);
        if (d != null && (below == null || d > below)) below = d;
      }
      floor ??= below;
      const onFloor = floor != null;
      if (!onFloor) floor = foot;
      for (const r of fitObject(chunk, floor + step, floor + tall, O)) {
        const s = r.shape, at = [r3(s.cx), r3(s.cz)];
        const size = s.kind === 'circle' ? [r3(s.r * 2), r3(s.r * 2)] : [r3(s.hx * 2), r3(s.hz * 2)];
        if (pc.role === 'dress') { // seen at body height but nothing stops you: worth a look when it stands on walkable floor
          if (r.ok && onFloor && r.y1 - r.y0 >= O.passMinHeight && Math.max(...size) >= radius * 2) passThrough.push({ part: pc.partId, mat: pc.mat, at, size_m: size, y0: r3(r.y0), y1: r3(r.y1) });
          continue;
        }
        if (!r.ok) { left.push({ part: pc.partId, mat: pc.mat, at, size_m: size, cover: +r.cover.toFixed(2) }); continue; }
        shapes.push(out(s, 1, 0, 0, 0, r.y0, r.y1, { part: pc.partId, src: 'static', cover: +r.cover.toFixed(2) }));
      }
    }
  }

  (input.instances || []).forEach((it, k) => {
    const mesh = input.assetMesh && input.assetMesh(it.asset, it.variant);
    if (!mesh) return;
    const solid = mesh.parts.filter((q) => !q.uv); // leaf cards do not stop a body
    if (!solid.length) return;
    let n = 0;
    for (const q of solid) n += q.pos.length;
    const pos = new Float32Array(n);
    n = 0;
    for (const q of solid) { pos.set(q.pos, n); n += q.pos.length; }
    for (const r of fitObject(pos, step / it.s, tall / it.s, { ...O, minHeight: O.minHeight / it.s, minSide: O.minSide / it.s, thin: O.thin / it.s }))
      shapes.push(out(r.shape, it.s, it.pos[0], it.pos[2], it.yaw, it.pos[1] + r.y0 * it.s, it.pos[1] + r.y1 * it.s, { part: it.partId, src: 'instance', of: `${it.asset}#${it.variant}`, k, cover: +r.cover.toFixed(2), ...(r.ok ? {} : { loose: true }) }));
  });

  const boxes = shapes.filter((s) => s.kind === 'box').length;
  return {
    capsule: { radius, height: tall }, band_m: [step, tall],
    shapes, left, passThrough,
    stats: { shapes: shapes.length, boxes, circles: shapes.length - boxes, fromStatic: shapes.filter((s) => s.src === 'static').length, fromInstances: shapes.filter((s) => s.src === 'instance').length, loose: shapes.filter((s) => s.loose).length, left: left.length, passThrough: passThrough.length, ms: globalThis.performance ? +(performance.now() - t0).toFixed(1) : 0 },
  };
}
// object-space shape -> world shape. The object is scaled by sc, turned yaw degrees around +Y, then moved to (px, pz).
function out(s, sc, px, pz, yaw, y0, y1, extra) {
  const [c, sn] = turn(yaw), lx = s.cx * sc, lz = s.cz * sc;
  const base = { px: r3(px + c * lx + sn * lz), pz: r3(pz - sn * lx + c * lz) };
  if (s.kind === 'circle') return { kind: 'circle', ...base, r: r3(s.r * sc), y0: r3(y0), y1: r3(y1), ...extra };
  let y = s.yaw + yaw;
  y = ((y % 360) + 360) % 360;
  if (y > 180) y -= 360;
  return { kind: 'box', ...base, yaw_deg: +y.toFixed(2), hx: r3(s.hx * sc), hz: r3(s.hz * sc), y0: r3(y0), y1: r3(y1), ...extra };
}

// parts whose pieces are copies of placed assets (they are instances, not fixed meshes)
export const placedParts = (built) => new Set([...built.scene.parts.filter((p) => p.part === 'scatter' || p.part === 'groundCover').map((p) => p.id), ...built.instances.map((i) => i.partId)]);

// Colliders of a built scene (buildScene result). idx: makeIndex(pieces) from checks.js.
export function sceneColliders(built, profile, idx, opts = {}) {
  const { scene, pieces, instances } = built;
  const placed = placedParts(built);
  const cover = new Set(scene.parts.filter((p) => p.part === 'groundCover').map((p) => p.id)); // grass and flowers: never in the way
  return buildColliders({
    statics: pieces.filter((pc) => !placed.has(pc.partId)),
    instances: instances.filter((i) => !cover.has(i.partId)),
    assetMesh: built.assetMesh,
    floorAt: (x, yTop, z, yBottom) => { const h = idx.hitsDown(x, yTop, z, yBottom).find((q) => q.piece.role === 'walk'); return h ? h.y : null; },
  }, profile, opts);
}

// ---------- measuring between shapes ----------
function segSeg(ax, az, bx, bz, cx, cz, dx, dz) {
  const o = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = o(cx, cz, dx, dz, ax, az), d2 = o(cx, cz, dx, dz, bx, bz), d3 = o(ax, az, bx, bz, cx, cz), d4 = o(ax, az, bx, bz, dx, dz);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (px, pz, qx, qz, rx, rz) => Math.min(px, qx) - 1e-9 <= rx && rx <= Math.max(px, qx) + 1e-9 && Math.min(pz, qz) - 1e-9 <= rz && rz <= Math.max(pz, qz) + 1e-9;
  return (Math.abs(d1) < 1e-12 && on(cx, cz, dx, dz, ax, az)) || (Math.abs(d2) < 1e-12 && on(cx, cz, dx, dz, bx, bz)) || (Math.abs(d3) < 1e-12 && on(ax, az, bx, bz, cx, cz)) || (Math.abs(d4) < 1e-12 && on(ax, az, bx, bz, dx, dz));
}
const corners = (b) => { const [c, s] = turn(b.yaw_deg); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const lx = u * b.hx, lz = v * b.hz; return [b.px + c * lx + s * lz, b.pz - s * lx + c * lz]; }); };
// core outline + radius: a box is 4 corners with radius 0, a circle is its centre with radius r
const outline = (sh) => (sh.kind === 'circle' ? { p: [[sh.px, sh.pz]], r: sh.r } : { p: corners(sh), r: 0 });
function ptSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l)) : 0;
  return [ax + dx * t, az + dz * t];
}
export function pointInShape(sh, x, z, grow = 0) {
  const dx = x - sh.px, dz = z - sh.pz;
  if (sh.kind === 'circle') return dx * dx + dz * dz < (sh.r + grow) ** 2;
  const [c, s] = turn(sh.yaw_deg), lx = c * dx - s * dz, lz = s * dx + c * dz;
  return Math.abs(lx) < sh.hx + grow && Math.abs(lz) < sh.hz + grow;
}
// gap between two shapes on the ground plane (0 when they touch or overlap) and the two closest points
export function shapeGap(A, B) {
  const a = outline(A), b = outline(B);
  let best = Infinity, pa = null, pb = null;
  const scan = (P, Qp, flip) => {
    for (const p of P) for (let i = 0; i < Qp.length; i++) {
      const q0 = Qp[i], q1 = Qp[(i + 1) % Qp.length], q = ptSeg(p[0], p[1], q0[0], q0[1], q1[0], q1[1]), d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < best) { best = d; [pa, pb] = flip ? [q, p] : [p, q]; }
    }
  };
  scan(a.p, b.p, false); scan(b.p, a.p, true);
  // overlapping cores (box in box, crossing boxes): no gap
  if (a.p.length > 1 && b.p.length > 1) {
    if (a.p.some((p) => pointInShape(B, p[0], p[1])) || b.p.some((p) => pointInShape(A, p[0], p[1]))) return { gap: 0, at: pa };
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (segSeg(...a.p[i], ...a.p[(i + 1) % 4], ...b.p[j], ...b.p[(j + 1) % 4])) return { gap: 0, at: pa };
  } else if (a.p.length > 1 ? pointInShape(A, b.p[0][0], b.p[0][1]) : b.p.length > 1 && pointInShape(B, a.p[0][0], a.p[0][1])) return { gap: 0, at: pa };
  const gap = Math.max(0, best - a.r - b.r);
  // the two surface points: move from the core points towards each other by the radii
  const d = best || 1, ux = (pb[0] - pa[0]) / d, uz = (pb[1] - pa[1]) / d;
  const sa = [pa[0] + ux * a.r, pa[1] + uz * a.r], sb = [pb[0] - ux * b.r, pb[1] - uz * b.r];
  return { gap, at: [(sa[0] + sb[0]) / 2, (sa[1] + sb[1]) / 2] };
}
// does the ground-plane segment a-b touch the shape?
export function segHitsShape(sh, ax, az, bx, bz) {
  if (pointInShape(sh, ax, az) || pointInShape(sh, bx, bz)) return true;
  if (sh.kind === 'circle') { const q = ptSeg(sh.px, sh.pz, ax, az, bx, bz); return Math.hypot(q[0] - sh.px, q[1] - sh.pz) < sh.r; }
  const p = corners(sh);
  for (let i = 0; i < 4; i++) if (segSeg(ax, az, bx, bz, ...p[i], ...p[(i + 1) % 4])) return true;
  return false;
}
const reach = (sh) => (sh.kind === 'circle' ? sh.r : Math.hypot(sh.hx, sh.hz));
// shapes by 4 m cell, to find neighbours without comparing every pair
export function shapeGrid(shapes, cell = 4) {
  const grid = new Map();
  shapes.forEach((sh, i) => {
    const r = reach(sh);
    for (let gx = Math.floor((sh.px - r) / cell); gx <= Math.floor((sh.px + r) / cell); gx++) for (let gz = Math.floor((sh.pz - r) / cell); gz <= Math.floor((sh.pz + r) / cell); gz++) { const k = gx * 100003 + gz; let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(i); }
  });
  // shape numbers whose cells touch the box x0..x1, z0..z1
  return (x0, z0, x1, z1) => {
    const seen = new Set();
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) for (const i of grid.get(gx * 100003 + gz) || []) seen.add(i);
    return [...seen];
  };
}
// Places where a body cannot pass between two colliders but could look like it can: 0 < gap < body width, the two
// shapes share body height, and the middle of the gap is not inside a third shape.
export function findGaps(shapes, bodyWidth, minGap = 0.1) { // under 0.1 m nobody takes it for a way through (a wall set 5 cm off a house)
  const near = shapeGrid(shapes), out = [];
  shapes.forEach((A, i) => {
    const r = reach(A) + bodyWidth;
    for (const j of near(A.px - r, A.pz - r, A.px + r, A.pz + r)) {
      if (j <= i) continue;
      const B = shapes[j];
      if (A.y1 <= B.y0 || B.y1 <= A.y0) continue;
      const g = shapeGap(A, B);
      if (g.gap <= minGap || g.gap >= bodyWidth - 0.005) continue;
      if (near(g.at[0], g.at[1], g.at[0], g.at[1]).some((k) => k !== i && k !== j && pointInShape(shapes[k], g.at[0], g.at[1]))) continue;
      out.push({ gap: r3(g.gap), at: [r3(g.at[0]), r3(Math.max(A.y0, B.y0)), r3(g.at[1])], parts: [...new Set([A.part, B.part])] });
    }
  });
  return out;
}
