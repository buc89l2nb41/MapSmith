// Bake a scene into an engine-ready set: merged static meshes per role+material with LODs, instanced assets
// (one mesh per asset variant + transforms), a simple collision mesh, palette UVs, markers, and a report.
// Pure JS: the same bake runs in Node (files) and could run in the browser.
import { buildScene } from '../scene/scene.js';
import { buildAsset } from '../scene/assets/registry.js';
import { makeIndex } from '../scene/checks.js';
import { sceneColliders } from '../scene/colliders.js';
import { STYLES, hexToRgb, styleOf, bakeColor, isGlow } from '../scene/style.js';
import { weld, cluster, soup, soupCol, bounds } from './mesh.js';
import { checkWorldUv } from './worlduv.js';

const now = () => (globalThis.performance ? performance.now() : 0);
const DEFAULT_BAKE = { lodCells: [0, 1.2, 3], assetLodRel: [0, 0.12, 0.3], collisionCell: 0.2, collisionCellSolid: 0.6, collisionMargin: 2, collisionTolerance: 0.12, probeStep: 1, lodFeatureRel: 0.5 };

// palette: one 8x8 swatch per material (+ white for vertex-coloured pieces); UV = swatch centre
export function makePalette(style, mats) {
  const keys = ['white', ...mats.filter((m) => m !== 'white')];
  const cols = 8, rows = Math.ceil(keys.length / cols), S = 8;
  const w = cols * S, h = rows * S, px = new Uint8Array(w * h * 4);
  const uv = {};
  keys.forEach((k, i) => {
    const cx = i % cols, cy = Math.floor(i / cols);
    const rgb = k === 'white' ? [1, 1, 1] : hexToRgb(bakeColor(style.materials[k] || style.materials.rock));
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const o = ((cy * S + y) * w + cx * S + x) * 4; px[o] = Math.round(rgb[0] * 255); px[o + 1] = Math.round(rgb[1] * 255); px[o + 2] = Math.round(rgb[2] * 255); px[o + 3] = 255; }
    uv[k] = [(cx * S + S / 2) / w, (cy * S + S / 2) / h];
  });
  return { width: w, height: h, pixels: px, uv, keys };
}

// Split a welded mesh into connected pieces; thin = thinnest side of the piece's box (ignoring a flat axis).
function chunks(mesh) {
  const n = mesh.pos.length / 3, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let t = 0; t < mesh.idx.length; t += 3) { const a = find(mesh.idx[t]), b = find(mesh.idx[t + 1]), c = find(mesh.idx[t + 2]); parent[b] = a; parent[find(c)] = a; }
  const groups = new Map();
  for (let t = 0; t < mesh.idx.length; t += 3) { const r = find(mesh.idx[t]); let g = groups.get(r); if (!g) groups.set(r, (g = [])); g.push(mesh.idx[t], mesh.idx[t + 1], mesh.idx[t + 2]); }
  const out = [];
  for (const ids of groups.values()) {
    const map = new Map(), P = [], I = [];
    for (const v of ids) { let k = map.get(v); if (k === undefined) { k = map.size; map.set(v, k); P.push(mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]); } I.push(k); }
    const pos = Float32Array.from(P), bx = bounds(pos);
    const ext = [0, 1, 2].map((a) => bx.hi[a] - bx.lo[a]).filter((e) => e > 1e-3).sort((x, y) => x - y);
    out.push({ pos, col: null, idx: Uint32Array.from(I), thin: ext[0] ?? 0 });
  }
  return out;
}

function lodChain(pos, col, cells) {
  const base = weld(pos, col);
  return cells.map((c) => {
    const m = c > 0 ? cluster(base, c) : base;
    return { pos: soup(m), col: soupCol(m), tris: m.idx.length / 3 };
  });
}

// Static groups: each source piece is reduced on its own, with the cell capped at `rel` x its thinnest side,
// so thin pieces (planks, piers) keep their shape while big terrain pieces take the full cell.
function lodChainPieces(items, cells, rel) {
  const welded = items.map((it) => {
    const b = bounds(it.pos);
    const thin = Math.min(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]);
    return { mesh: weld(it.pos, it.col), cap: Math.max(0, thin * rel) };
  });
  return cells.map((c) => {
    const P = [], C = [];
    let tris = 0;
    for (const w of welded) {
      const cell = Math.min(c, w.cap);
      const m = cell > 0.01 ? cluster(w.mesh, cell) : w.mesh;
      const sp = soup(m), sc = soupCol(m);
      for (let k = 0; k < sp.length; k++) P.push(sp[k]);
      if (sc) for (let k = 0; k < sc.length; k++) C.push(sc[k]);
      tris += m.idx.length / 3;
    }
    return { pos: Float32Array.from(P), col: C.length ? Float32Array.from(C) : null, tris };
  });
}

export function bakeScene(input, profile, opts = {}) {
  const t0 = now();
  const B = { ...DEFAULT_BAKE, ...(profile?.bake || {}), ...opts };
  if (!B.worldUV) delete B.worldUV; // off: the report and every file stay exactly as before
  const wuErr = checkWorldUv(B.worldUV);
  if (wuErr) throw new Error(wuErr);
  const built = buildScene(input);
  const { scene, pieces, markers, instances } = built;
  const style = styleOf(scene);
  const glowSet = new Set(Object.entries(style.materials).filter(([, m]) => isGlow(m)).map(([k]) => k));
  const scatterIds = new Set([...scene.parts.filter((p) => p.part === 'scatter').map((p) => p.id), ...instances.map((i) => i.partId)]); // parts whose pieces are instanced

  // before: what the editor draws (each piece is a mesh; outlined pieces add an ink hull mesh)
  const exported = pieces.filter((pc) => pc.role !== 'ref');
  const before = {
    meshes: exported.length,
    drawCalls: exported.length + exported.filter((pc) => pc.outline).length,
    tris: exported.reduce((s, pc) => s + pc.pos.length / 9, 0),
  };

  // 1. static meshes: everything except scatter instances, merged per role + material (+ vertex colour or not)
  const groups = new Map();
  for (const pc of exported) {
    if (scatterIds.has(pc.partId)) continue;
    const key = `${pc.role}|${pc.mat}|${pc.col ? 'vc' : 'flat'}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { role: pc.role, mat: pc.mat, vc: !!pc.col, items: [], parts: new Set() }));
    g.items.push({ pos: Float32Array.from(pc.pos), col: pc.col ? Float32Array.from(pc.col) : null });
    g.parts.add(pc.partId);
  }
  const statics = [...groups.values()].map((g) => ({
    name: `${g.role}:${g.mat}${g.vc ? ':vc' : ''}`, role: g.role, mat: g.mat, glow: glowSet.has(g.mat), vertexColor: g.vc, parts: [...g.parts],
    lods: lodChainPieces(g.items, B.lodCells, B.lodFeatureRel),
  }));

  // 2. instanced assets: one mesh set per (asset, variant) + transforms
  const kit = new Map();
  for (const it of instances) {
    const key = `${it.asset}#${it.variant}`;
    if (!kit.has(key)) {
      const a = scene.assets[it.asset];
      const am = buildAsset(a.gen, a.params, (scene.seed * 7919 + it.variant) >>> 0); // same seed rule as the scene build
      const size = bounds(am.parts.flatMap((q) => [...q.pos])).size || 1;
      kit.set(key, { asset: it.asset, variant: it.variant, gen: a.gen, size, meshes: am.parts.map((q) => ({ mat: q.mat, glow: glowSet.has(q.mat), tex: style.materials[q.mat]?.tex === 'leafCard' ? 'leafCard' : null, lods: q.uv ? B.assetLodRel.map(() => ({ pos: q.pos, col: null, uv: q.uv, tris: q.pos.length / 9 })) : lodChain(q.pos, null, B.assetLodRel.map((r) => r * size)) })), transforms: [] });
    }
    kit.get(key).transforms.push({ pos: it.pos, yaw: it.yaw, s: it.s, part: it.partId });
  }

  // 3. collision: walk + solid static surfaces only (no dressing, no instances). Only what a player can reach:
  //    triangles that touch the walkable area's footprint (+ margin) and are not deeper than the fall depth below it.
  let wlo = [Infinity, Infinity, Infinity], whi = [-Infinity, -Infinity, -Infinity];
  for (const pc of exported) if (pc.role === 'walk') for (let i = 0; i < pc.pos.length; i += 3) for (let a = 0; a < 3; a++) { wlo[a] = Math.min(wlo[a], pc.pos[i + a]); whi[a] = Math.max(whi[a], pc.pos[i + a]); }
  const M = B.collisionMargin, floorY = wlo[1] - (profile?.fallDepth ?? 8);
  const reach = (p, i) => {
    for (let k = 0; k < 9; k += 3) { const x = p[i + k], y = p[i + k + 1], z = p[i + k + 2]; if (x >= wlo[0] - M && x <= whi[0] + M && z >= wlo[2] - M && z <= whi[2] + M && y >= floorY) return true; }
    return false;
  };
  const coll = { walk: [], solid: [] };
  let dropped = 0;
  for (const pc of exported) {
    if ((pc.role !== 'walk' && pc.role !== 'solid') || scatterIds.has(pc.partId) || (B.dropCollision || []).includes(pc.role)) continue; // dropCollision: tests only
    const kept = [];
    for (let i = 0; i < pc.pos.length; i += 9) { if (pc.role === 'walk' || reach(pc.pos, i)) for (let k = 0; k < 9; k++) kept.push(pc.pos[i + k]); else dropped++; }
    if (kept.length) coll[pc.role].push(Float32Array.from(kept));
  }
  // simplified per connected chunk (one plank, one ring...), with the cell capped at lodFeatureRel x the chunk's thinnest
  // side (flat chunks: thinnest horizontal side). One shared 0.2 m cell collapsed planks of a 2.8 m bridge and left holes.
  const collision = ['walk', 'solid'].map((role) => {
    const P = [];
    let tris = 0;
    for (const pos of coll[role]) for (const part of chunks(weld(pos))) {
      const cell = Math.min(role === 'walk' ? B.collisionCell : B.collisionCellSolid, part.thin * B.lodFeatureRel);
      const m = cell > 0.01 ? cluster(part, cell) : part;
      const sp = soup(m);
      for (let k = 0; k < sp.length; k++) P.push(sp[k]);
      tris += m.idx.length / 3;
    }
    return { name: `collision:${role}`, role, pos: Float32Array.from(P), tris };
  });

  // 4. does collision match what you see? probe the walkable area from above, compare first standable hits
  const visIdx = makeIndex(exported.filter((pc) => !scatterIds.has(pc.partId)));
  const colIdx = makeIndex(collision.map((c) => ({ role: c.role, pos: c.pos, mat: c.role, partId: c.name })));
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const pc of exported) if (pc.role === 'walk') for (let i = 0; i < pc.pos.length; i += 3) { lo = [Math.min(lo[0], pc.pos[i]), Math.min(lo[1], pc.pos[i + 2])]; hi = [Math.max(hi[0], pc.pos[i]), Math.max(hi[1], pc.pos[i + 2])]; }
  let probes = 0, holes = 0, maxDev = 0, sumDev = 0;
  const worst = [], standing = [];
  for (let x = lo[0]; x <= hi[0]; x += B.probeStep) for (let z = lo[1]; z <= hi[1]; z += B.probeStep) {
    const v = visIdx.hitsDown(x, 100, z, -100)[0];
    if (!v || v.piece.role !== 'walk') continue;
    probes++;
    const c = colIdx.hitsDown(x, v.y + 2, z, v.y - 2).sort((a, b) => Math.abs(a.y - v.y) - Math.abs(b.y - v.y))[0];
    if (!c) { holes++; if (worst.length < 8) worst.push({ at: [+x.toFixed(2), +v.y.toFixed(2), +z.toFixed(2)], hole: true }); continue; }
    standing.push([+x.toFixed(3), +c.y.toFixed(3), +z.toFixed(3)]);
    const d = Math.abs(c.y - v.y);
    sumDev += d;
    if (d > maxDev) maxDev = d;
    if (d > B.collisionTolerance && worst.length < 8) worst.push({ at: [+x.toFixed(2), +v.y.toFixed(2), +z.toFixed(2)], dev: +d.toFixed(3) });
  }
  const over = worst.filter((w) => !w.hole).length;
  // evenly spread subset of standing points, for engine-side checks (trace down, expect this height)
  const sampleN = 64, standSamples = standing.length <= sampleN ? standing : Array.from({ length: sampleN }, (_, k) => standing[Math.floor(((k + 0.5) * standing.length) / sampleN)]);
  const collisionMatch = { probes, holes, maxDevM: +maxDev.toFixed(3), meanDevM: probes ? +(sumDev / Math.max(1, probes - holes)).toFixed(4) : 0, tolerance: B.collisionTolerance, pass: holes === 0 && maxDev <= B.collisionTolerance, worst };

  // 4b. simple colliders: boxes and circles at body height, for games without mesh collision. Placed assets
  //     (trees, rocks, houses) are not in the collision mesh at all, so this is their only collision.
  const colliders = profile?.capsule ? sceneColliders(built, profile, makeIndex(exported)) : null;

  // 5. palette
  const mats = [...new Set([...statics.filter((s) => !s.vertexColor).map((s) => s.mat), ...[...kit.values()].flatMap((k) => k.meshes.map((m) => m.mat))])].sort();
  const palette = makePalette(style, mats);

  // 6. markers (names + positions only; no behaviour). Scene metres (Y up, glTF axes); engine axis maps are in docs/BUNDLE.md.
  const outMarkers = markers.map((m) => ({ name: m.name, part: m.partId, pos_m: m.pos, ...(m.team != null ? { team: m.team } : {}), ...(m.radius != null ? { radius_m: m.radius } : {}) }));

  // 7. report
  const lodTris = B.lodCells.map((_, l) => statics.reduce((s, st) => s + st.lods[l].tris, 0) + [...kit.values()].reduce((s, k) => s + k.transforms.length * k.meshes.reduce((a, m) => a + m.lods[l].tris, 0), 0));
  const after = {
    staticMeshes: statics.length,
    instanceGroups: [...kit.values()].reduce((s, k) => s + k.meshes.length, 0),
    instances: instances.length,
    drawCalls: statics.length + [...kit.values()].reduce((s, k) => s + k.meshes.length, 0),
    trisPerLod: lodTris,
    collisionTris: collision.reduce((s, c) => s + c.tris, 0),
    collisionDroppedTris: dropped,
    paletteBytes: palette.width * palette.height * 4,
    materials: mats.length,
    ...(colliders ? { colliders: colliders.stats.shapes } : {}),
  };
  return {
    scene, hash: built.hash,
    statics, kit: [...kit.values()], collision, colliders, palette, markers: outMarkers, standSamples, style,
    report: { scene: scene.name, hash: built.hash, profile: profile?.name || null, settings: B, before, after, collisionMatch, ms: +(now() - t0).toFixed(1) },
  };
}
