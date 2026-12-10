// Where does the walkable floor end, and is that end closed by something you can see?
// For maps you walk around in (profile.edge.mode = 'blocked'): a game stops the player at the end of the map either
// with something visible that collides (a wall, a fence, a hedge of placed assets, a cliff) or with an invisible wall.
// This finds the ends that have nothing: there the game would need an invisible wall, or the player walks off.
// Pure JS, measures the built meshes like the other checks.
//
// How: standable floor is sampled on a grid (edge.step). From every sample, a step to each of the 4 neighbours either
// continues on floor (within a walkable rise, or a drop of at most fallDepth onto floor) or is an end. At an end, the
// upright rectangle between the two grid points at body height (floor + stepHeight .. floor + capsule height) is
// tested against the solid and walk triangles and the simple colliders (colliders.js). Nothing in it = open.
import { segHitsShape, shapeGrid, placedParts } from './colliders.js';

const DEG = 180 / Math.PI;
const slopeDeg = (t) => {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2], vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return Math.acos(Math.min(1, Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1))) * DEG;
};

// triangles by 2 m cell (x, z), for the curtain test
function triGrid(pieces, cell = 2) {
  const grid = new Map(), tris = [];
  for (const pc of pieces) {
    const p = pc.pos;
    for (let i = 0; i < p.length; i += 9) {
      const t = tris.length;
      tris.push({ p, i, role: pc.role });
      const x0 = Math.floor(Math.min(p[i], p[i + 3], p[i + 6]) / cell), x1 = Math.floor(Math.max(p[i], p[i + 3], p[i + 6]) / cell);
      const z0 = Math.floor(Math.min(p[i + 2], p[i + 5], p[i + 8]) / cell), z1 = Math.floor(Math.max(p[i + 2], p[i + 5], p[i + 8]) / cell);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx * 100003 + gz; let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(t); }
    }
  }
  return (x0, z0, x1, z1) => {
    const seen = new Set();
    for (let gx = Math.floor(Math.min(x0, x1) / cell); gx <= Math.floor(Math.max(x0, x1) / cell); gx++) for (let gz = Math.floor(Math.min(z0, z1) / cell); gz <= Math.floor(Math.max(z0, z1) / cell); gz++) for (const t of grid.get(gx * 100003 + gz) || []) seen.add(t);
    return [...seen].map((t) => tris[t]);
  };
}
// does the triangle pass through the upright rectangle A-B (ground plane), y0..y1?
function crossesCurtain(p, i, ax, az, bx, bz, y0, y1) {
  const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
  const side = (k) => (p[i + k] - ax) * dz - (p[i + k + 2] - az) * dx; // which side of the curtain's plane
  const d = [side(0), side(3), side(6)];
  if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) return false;
  const pts = []; // where the triangle's edges meet the plane: [t along A-B, y]
  for (let e = 0; e < 3; e++) {
    const a = e * 3, b = ((e + 1) % 3) * 3, da = d[e], db = d[(e + 1) % 3];
    if ((da > 0) === (db > 0) && da !== 0 && db !== 0) continue;
    const u = da === db ? 0 : da / (da - db);
    const x = p[i + a] + (p[i + b] - p[i + a]) * u, y = p[i + a + 1] + (p[i + b + 1] - p[i + a + 1]) * u, z = p[i + a + 2] + (p[i + b + 2] - p[i + a + 2]) * u;
    pts.push([((x - ax) * dx + (z - az) * dz) / len2, y]);
  }
  if (pts.length < 2) return false;
  let [t0, ya] = pts[0], [t1, yb] = pts[1];
  for (const q of pts) { if (q[0] < t0) [t0, ya] = q; if (q[0] > t1) [t1, yb] = q; }
  if (t1 < 0 || t0 > 1) return false;
  if (t1 - t0 > 1e-12) { // keep the part between the two grid points
    const yAt = (t) => ya + ((yb - ya) * (t - t0)) / (t1 - t0);
    const c0 = Math.max(0, t0), c1 = Math.min(1, t1);
    [ya, yb] = [yAt(c0), yAt(c1)];
  }
  return Math.max(ya, yb) >= y0 && Math.min(ya, yb) <= y1;
}

/**
 * built: buildScene result. idx: makeIndex(built.pieces). shapes: colliders (sceneColliders(...).shapes).
 * Returns { samples, ends, closed, open: [{ at: [x, y, z], part, seen }], seenOnly }.
 *   ends   places where the floor stops (sample + direction)
 *   open   ends with nothing that collides at body height; seen = dressing crosses there (visible, but you pass through)
 */
export function findOpenEdges(built, profile, idx, shapes, opts = {}) {
  const P = profile, step = opts.step || P.edge?.step || 1, tall = P.capsule.halfHeight * 2;
  const rise = Math.max(P.stepHeight, step * Math.tan(P.walkableDeg / DEG)) + 0.02; // a walkable slope climbs this much in one step
  const placed = placedParts(built);
  const fixed = built.pieces.filter((pc) => pc.role !== 'ref' && !placed.has(pc.partId));
  const near = triGrid(fixed.filter((pc) => !pc.uv));
  const shapesNear = shapeGrid(shapes);
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const pc of fixed) if (pc.role === 'walk') for (let i = 0; i < pc.pos.length; i += 3) for (let a = 0; a < 3; a++) { const v = pc.pos[i + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  if (!(hi[0] > lo[0])) return { step, samples: 0, ends: 0, closed: 0, open: [], seenOnly: 0 };
  // standable floor heights at a grid point (levels closer than 5 cm are one)
  const cache = new Map();
  const floors = (gx, gz) => {
    const k = gx * 100003 + gz;
    let f = cache.get(k);
    if (!f) {
      f = [];
      for (const h of idx.hitsDown(gx * step, hi[1] + 1, gz * step, lo[1] - 1)) if (h.piece.role === 'walk' && slopeDeg(h.tri) <= P.walkableDeg && !f.some((q) => Math.abs(q.y - h.y) < 0.05)) f.push({ y: h.y, part: h.piece.partId });
      cache.set(k, f);
    }
    return f;
  };
  const out = { step, samples: 0, ends: 0, closed: 0, open: [], seenOnly: 0 };
  for (let gx = Math.floor(lo[0] / step); gx <= Math.ceil(hi[0] / step); gx++) for (let gz = Math.floor(lo[2] / step); gz <= Math.ceil(hi[2] / step); gz++) {
    for (const f of floors(gx, gz)) {
      out.samples++;
      for (const [ix, iz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (floors(gx + ix, gz + iz).some((q) => q.y <= f.y + rise && q.y >= f.y - P.fallDepth)) continue; // the floor goes on
        out.ends++;
        const ax = gx * step, az = gz * step, bx = ax + ix * step, bz = az + iz * step, y0 = f.y + P.stepHeight, y1 = f.y + tall;
        let blocked = shapesNear(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)).some((s) => { const sh = shapes[s]; return sh.y1 > y0 && sh.y0 < y1 && segHitsShape(sh, ax, az, bx, bz); });
        let seen = false;
        if (!blocked) for (const t of near(ax, az, bx, bz)) {
          if (!crossesCurtain(t.p, t.i, ax, az, bx, bz, y0, y1)) continue;
          if (t.role === 'dress') seen = true; else { blocked = true; break; }
        }
        if (blocked) { out.closed++; continue; }
        if (seen) out.seenOnly++;
        out.open.push({ at: [+((ax + bx) / 2).toFixed(2), +f.y.toFixed(2), +((az + bz) / 2).toFixed(2)], part: f.part, seen });
      }
    }
  }
  return out;
}
