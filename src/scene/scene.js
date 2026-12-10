// Scene description (JSON) -> meshes. Pure JS, same result in browser and Node.
//
// scene = {
//   format: 1, name, units: 'm', style: 'toon-warm', seed,
//   parts: [{ id, part, params: {...}, at: [x, y, z], yaw: deg, edits? }],   // order matters: later parts may query earlier ones
//     edits (scatter, groundCover): hand edits per object number k = { k: { pos: [x, z] world, yaw, s } | { del: true } }
//   views: { name: { pos: [x,y,z], look: [x,y,z], fov } },
//   notes: [{ text, parts?: [ids] }]                                   // design decisions, kept with the map
// }
// A built piece = { partId, mat, role, outline, pos: Float32Array, col?: Float32Array }
// role: 'walk' (standable surface), 'solid' (blocks, not meant to stand), 'dress' (no collision), 'ref' (preview only, never exported)
import { PARTS } from './parts.js';
import { mat, applyMat } from './geom.js';
import { makeRng, stageSeed, fingerprint } from '../core/rng.js';
import { STYLES, DEFAULT_STYLE, bakeColor, normalizeLook } from './style.js';
import { GENERATORS, clampAssetParams, buildAsset } from './assets/registry.js';
import { shadeGround } from './groundshade.js';

export const SCENE_FORMAT = 1;

// Fill defaults and clamp params against each part's definition. Unknown parts are kept but reported.
export function normalizeScene(input) {
  const s = structuredClone(input || {});
  s.format = SCENE_FORMAT;
  s.name = String(s.name || 'scene').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  s.units = 'm';
  s.style = STYLES[s.style] ? s.style : DEFAULT_STYLE;
  if (s.profile != null) s.profile = String(s.profile).replace(/[^a-zA-Z0-9_-]/g, '');
  s.seed = Number.isFinite(Number(s.seed)) ? Math.round(Number(s.seed)) : 1;
  s.parts = (s.parts || []).map((p, k) => {
    const def = PARTS[p.part];
    const out = { id: String(p.id || `${p.part}_${k}`), part: p.part, params: {}, at: (p.at || [0, 0, 0]).slice(0, 3).map(Number), yaw: Number(p.yaw) || 0 };
    if (p.hidden) out.hidden = true;
    const edits = normalizeEdits(p.edits);
    if (edits) out.edits = edits;
    if (!def) { out.params = p.params || {}; return out; }
    for (const [key, spec] of Object.entries(def.params)) out.params[key] = clampParam(spec, p.params?.[key]);
    return out;
  });
  // the map's asset library: { id: { gen, params } }; scatter parts refer to these ids
  const assets = {};
  for (const [id, a] of Object.entries(s.assets || {})) {
    const key = String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const gen = GENERATORS.get(a && a.gen);
    assets[key] = gen ? { gen: a.gen, params: clampAssetParams(gen, a.params) } : { gen: a && a.gen, params: (a && a.params) || {} };
  }
  s.assets = assets;
  // material colour overrides (only known materials, #rrggbb)
  const pal = {};
  for (const [k, v] of Object.entries(s.palette || {})) if (STYLES[s.style].materials[k] && /^#[0-9a-fA-F]{6}$/.test(String(v))) pal[k] = String(v).toLowerCase();
  if (Object.keys(pal).length) s.palette = pal; else delete s.palette;
  // screen look values (light, bloom, fog, sky, lava, sparks): look only, not part of the hash
  const look = normalizeLook(s.look);
  if (look) s.look = look; else delete s.look;
  s.views = s.views || {};
  s.notes = s.notes || [];
  return s;
}

// hand edits on single scattered objects: keys are object numbers, values { pos: [x, z], yaw, s } or { del: true }
export function normalizeEdits(input) {
  if (!input || typeof input !== 'object') return null;
  const r3 = (v) => +Number(v).toFixed(3), out = {};
  for (const [key, v] of Object.entries(input)) {
    const k = Number(key);
    if (!Number.isInteger(k) || k < 0 || k > 99999 || !v || typeof v !== 'object') continue;
    if (v.del) { out[k] = { del: true }; continue; }
    const o = {};
    if (Array.isArray(v.pos) && v.pos.length >= 2 && Number.isFinite(Number(v.pos[0])) && Number.isFinite(Number(v.pos[1]))) o.pos = [r3(v.pos[0]), r3(v.pos[1])];
    if (v.yaw !== undefined && Number.isFinite(Number(v.yaw))) o.yaw = +((((Number(v.yaw) % 360) + 360) % 360).toFixed(1));
    if (v.s !== undefined && Number.isFinite(Number(v.s))) o.s = r3(Math.min(20, Math.max(0.05, Number(v.s))));
    if (Object.keys(o).length) out[k] = o;
  }
  return Object.keys(out).length ? out : null;
}

export function clampParam(spec, v) {
  if (spec.type === 'bool') return v === undefined ? spec.default : !!v;
  if (spec.type === 'asset') return v == null ? spec.default : String(v).replace(/[^a-zA-Z0-9_-]/g, '_');
  if (spec.type === 'part') return v == null ? spec.default : String(v).replace(/[^a-zA-Z0-9_-]/g, '_');
  if (spec.type === 'enum') return spec.options.includes(v) ? v : spec.default;
  let n = Number(v);
  if (!Number.isFinite(n)) n = spec.default;
  n = Math.min(spec.max, Math.max(spec.min, n));
  if (spec.step >= 1) n = Math.round(n);
  return n;
}

export function validateScene(input) {
  const errs = [];
  const ids = new Set();
  for (const [id, a] of Object.entries((input && input.assets) || {})) if (!GENERATORS.has(a && a.gen)) errs.push(`에셋 ${id}: 없는 생성기입니다: ${a && a.gen}`);
  for (const p of input?.parts || []) {
    if (!PARTS[p.part]) errs.push(`없는 부품입니다: ${p.part} (${p.id})`);
    if (ids.has(p.id)) errs.push(`부품 id가 겹칩니다: ${p.id}`);
    ids.add(p.id);
    const def = PARTS[p.part];
    if (def) for (const [k, v] of Object.entries(p.params || {})) {
      const spec = def.params[k];
      if (!spec) { errs.push(`${p.id}: 없는 값입니다: ${k}`); continue; }
      if (spec.type === 'number' && (v < spec.min || v > spec.max)) errs.push(`${p.id}.${k}는 ${spec.min}~${spec.max} 사이여야 합니다 (받은 값 ${v}).`);
      if (spec.type === 'asset' && v && !(input.assets && input.assets[v])) errs.push(`${p.id}.${k}: 장면에 없는 에셋입니다: ${v}`);
    }
  }
  return errs;
}

// Build every part. ctx lets later parts ask about earlier ones (ground height, rim radius ...).
export function buildScene(input) {
  const scene = normalizeScene(input);
  const t0 = globalThis.performance ? performance.now() : 0;
  const ctx = {
    seed: scene.seed,
    surfaces: [], // { heightAt(x, z) -> y | null } in world space, registered by terrain-like parts
    heightAt(x, z) { let best = null; for (const s of this.surfaces) { const y = s(x, z); if (y != null && (best == null || y > best)) best = y; } return best; },
    info: {},     // shared facts, e.g. info.crater = { lavaR, rimZ, ... }
    assetCache: new Map(),
    // vertex colour of material `mat` with the scene's palette override applied: the hex is scaled by override / style colour
    tint(mat, hex) {
      const over = scene.palette?.[mat], base = bakeColor(STYLES[scene.style].materials[mat]); // textured volcanic ground: its plain colour is the reference
      if (!over || !base) return hex;
      const ch = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      const b = ch(base), o = ch(over), c = ch(hex);
      return '#' + c.map((v, k) => Math.max(0, Math.min(255, Math.round(v * (o[k] + 8) / (b[k] + 8))))).map((v) => v.toString(16).padStart(2, '0')).join('');
    },
    // one variant of a scene asset (cached): { parts: [{ mat, pos }], tris }
    asset(id, variant = 1) {
      const a = scene.assets[id];
      if (!a || !GENERATORS.has(a.gen)) return null;
      const key = `${id}#${variant}`;
      if (!this.assetCache.has(key)) this.assetCache.set(key, buildAsset(a.gen, a.params, (scene.seed * 7919 + variant) >>> 0));
      return this.assetCache.get(key);
    },
  };
  const instances = [];
  const pieces = [];
  // is (x, z) within d metres of an earlier part's geometry? (vertices on a 1 m grid, built once per part)
  const nearCache = new Map();
  ctx.nearPart = (id, x, z, d) => {
    if (!id) return false;
    let g = nearCache.get(id);
    if (!g) {
      g = new Map();
      for (const pc of pieces) if (pc.partId === id && pc.role !== 'dress') for (let i = 0; i < pc.pos.length; i += 3) { const k = `${Math.floor(pc.pos[i])},${Math.floor(pc.pos[i + 2])}`; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(pc.pos[i], pc.pos[i + 2]); }
      nearCache.set(id, g);
    }
    const r = Math.ceil(d) + 1, cx = Math.floor(x), cz = Math.floor(z);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { const a = g.get(`${cx + i},${cz + j}`); if (a) for (let t = 0; t < a.length; t += 2) if ((a[t] - x) ** 2 + (a[t + 1] - z) ** 2 <= d * d) return true; }
    return false;
  };
  const markers = [];
  const perPart = {};
  const terrainParts = new Set(); // parts that registered ground height (their own pieces do not shade the ground)
  const objects = {}; // partId -> [{ k, asset, variant, pos, yaw, s, edited }] for hand editing
  for (const p of scene.parts) {
    const def = PARTS[p.part];
    if (!def || p.hidden) continue;
    const rng = makeRng(stageSeed(scene.seed, p.id));
    const world = mat.trs(p.at, [0, (p.yaw * Math.PI) / 180, 0]);
    const out = def.build(p.params, { ...ctx, asset: ctx.asset.bind(ctx), rng, world, at: p.at, yaw: p.yaw, edits: p.edits || {}, register: (f) => { terrainParts.add(p.id); ctx.surfaces.push(f); }, info: ctx.info, seed: stageSeed(scene.seed, p.id) });
    let tris = 0;
    for (const pc of out.pieces || []) {
      const pos = new Float32Array(applyMat(world, pc.pos)); // parts build in local space
      const piece = { partId: p.id, mat: pc.mat, role: pc.role || 'solid', outline: pc.outline !== false && pc.role !== 'ref', pos };
      if (pc.col) piece.col = new Float32Array(pc.col);
      if (pc.uv && pc.uv.length === (pos.length / 3) * 2) piece.uv = new Float32Array(pc.uv);
      if (pc.inst) piece.inst = pc.inst; // [object k, triangles, ...] in triangle order (for picking one object)
      pieces.push(piece);
      tris += pos.length / 9;
    }
    for (const it of out.instances || []) instances.push({ partId: p.id, ...it });
    if (out.objects) objects[p.id] = out.objects;
    for (const m of out.markers || []) markers.push({ partId: p.id, ...m, pos: applyMat(world, m.pos).map((v) => +v.toFixed(3)) });
    perPart[p.id] = { part: p.part, tris, pieces: (out.pieces || []).length };
  }
  // ground colour: contact shade under objects, worn patches where people step on and off
  const shade = shadeGround(pieces, ctx, { terrain: terrainParts, dust: ctx.tint('path', STYLES[scene.style].materials.path?.color || '#b8a690'), seed: scene.seed });
  const stats = {
    shade,
    parts: Object.keys(perPart).length,
    pieces: pieces.length,
    tris: pieces.reduce((s, pc) => s + pc.pos.length / 9, 0),
    trisByRole: pieces.reduce((o, pc) => { o[pc.role] = (o[pc.role] || 0) + pc.pos.length / 9; return o; }, {}),
    perPart,
    buildMs: globalThis.performance ? +(performance.now() - t0).toFixed(1) : 0,
  };
  const hash = fingerprint(JSON.stringify(scene.parts), JSON.stringify(scene.assets), ...(scene.style !== DEFAULT_STYLE ? [`style:${scene.style}`] : []), ...(scene.palette ? [JSON.stringify(scene.palette)] : []), ...pieces.flatMap((pc) => (pc.col ? [pc.pos, pc.col] : [pc.pos])));
  stats.instances = instances.length;
  return { scene, pieces, markers, instances, objects, stats, hash, assetMesh: (id, variant) => ctx.asset(id, variant) };
}
