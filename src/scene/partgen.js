// Agent-written part generators (M10): parts/gen/<name>.js, checked before they join the part catalogue.
// Contract (same spirit as asset generators, M4):
//   export default {
//     name: 'steppingStones', label: '징검돌', desc: '…',
//     params: { key: { label, min, max, step, default, unit } | { type: 'bool', label, default } | { type: 'enum', label, options, default } },
//     build(p, ctx, kit) -> { pieces: [{ mat, role: 'walk'|'solid'|'dress', pos, col?, outline? }], markers?: [{ name, pos, radius? }] }
//   }
// Pieces are in the part's local space, metres, Y up (the scene applies `at` and `yaw`). Triangles front-face counter-clockwise
// (outward/up) — walkable surfaces must face up. ctx: { rng, tint(mat, hex), info (read only), ground(x, z) -> local height of
// ground parts placed before this one (or null) }. Return surface: true to become ground for later parts (their walk pieces).
// kit: geometry + helpers below.
// No imports, files, network, Math.random or Date (same source rules as asset generators).
import { PARTS } from './parts.js';
import { STYLES } from './style.js';
import { KIT } from './assets/kit.js';
import { checkGeneratorSource } from './assets/registry.js';
import { makeRng, fingerprint } from '../core/rng.js';
import { gnoise } from '../core/noise.js';
import { makeIndex } from './checks.js';
import { applyMat } from './geom.js';

const ROLES = ['walk', 'solid', 'dress'];
const MAX_TRIS = 60000, MAX_SIZE = 400;

// geometry kit for parts: the asset kit + colour and noise helpers
export const PART_KIT = Object.freeze({
  ...KIT,
  noise: (seed, x, y) => gnoise(seed, x, y), // about -1..1, smooth
  polar: (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)],
  hex: (h) => { const n = parseInt(String(h).slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; },
  mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  // per-vertex colours from a function of the vertex position: fn(x, y, z) -> [r, g, b] (0..1, sRGB)
  paint: (piece, fn) => { const col = new Array(piece.pos.length); for (let i = 0; i < piece.pos.length; i += 3) { const c = fn(piece.pos[i], piece.pos[i + 1], piece.pos[i + 2]); col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2]; } return { ...piece, col }; },
});

export function checkPartSource(text) {
  return checkGeneratorSource(text).map((e) => e.replace('export default { name, label, category, params, build }', 'export default { name, label, desc, params, build }'));
}

function normParams(params) {
  const out = {}, errs = [];
  for (const [k, sp] of Object.entries(params || {})) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(k)) { errs.push(`params 이름은 영문으로 시작: ${k}`); continue; }
    if (sp.type === 'bool') out[k] = { type: 'bool', label: String(sp.label || k), default: !!sp.default };
    else if (sp.type === 'enum') { if (!Array.isArray(sp.options) || !sp.options.length) errs.push(`params.${k}: options 목록이 필요합니다.`); else out[k] = { type: 'enum', label: String(sp.label || k), options: sp.options.map(String), default: sp.options.includes(sp.default) ? sp.default : sp.options[0] }; }
    else if (![sp.min, sp.max, sp.step, sp.default].every(Number.isFinite) || sp.min > sp.max || sp.default < sp.min || sp.default > sp.max) errs.push(`params.${k}: min ≤ default ≤ max, step 숫자가 필요합니다.`);
    else out[k] = { type: 'number', label: String(sp.label || k), min: sp.min, max: sp.max, step: sp.step, default: sp.default, unit: String(sp.unit || '') };
  }
  return { params: out, errs };
}
const defaults = (params) => Object.fromEntries(Object.entries(params).map(([k, s]) => [k, s.default]));

// run the generator in a sandbox-like context and normalise its result
function runPart(g, params, p, seed, styleKey) {
  const style = STYLES[styleKey];
  const ctx = Object.freeze({ rng: makeRng(seed), tint: (m, hex) => hex, info: Object.freeze({}), seed, ground: () => null });
  const v = { ...defaults(params), ...p };
  const out = g.build(v, ctx, PART_KIT);
  if (!out || !Array.isArray(out.pieces)) throw new Error('build는 { pieces: [...] }를 돌려줘야 합니다.');
  return { out, style };
}

// Check a generator over defaults, each number at its min and max, and three seeds.
export function checkPart(g, params, styleKey = 'toon-warm') {
  const items = [];
  const add = (id, label, pass, value, limit) => items.push({ id, label, pass: !!pass, value, limit });
  const cases = [{ label: '기본값', p: {}, seed: 1 }, { label: '기본값 시드 2', p: {}, seed: 2 }, { label: '기본값 시드 3', p: {}, seed: 3 }];
  for (const [k, s] of Object.entries(params)) if (s.type === 'number') { cases.push({ label: `${k}=${s.min}`, p: { [k]: s.min }, seed: 1 }); cases.push({ label: `${k}=${s.max}`, p: { [k]: s.max }, seed: 1 }); }
  else if (s.type === 'bool') cases.push({ label: `${k}=${!s.default}`, p: { [k]: !s.default }, seed: 1 });
  const style = STYLES[styleKey];
  let maxTris = 0, maxSize = 0, minSize = Infinity, badRole = null, badMat = null, badNum = null, badCol = null, empty = null, down = 0, probes = 0, err = null;
  const sig = (out) => fingerprint(...out.pieces.map((pc) => Float32Array.from(pc.pos)));
  for (const c of cases) {
    let out;
    try { out = runPart(g, params, c.p, c.seed, styleKey).out; } catch (e) { err = `${c.label}: ${e.message || e}`; break; }
    if (!out.pieces.length) { empty = c.label; continue; }
    let tris = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const pc of out.pieces) {
      if (!ROLES.includes(pc.role)) badRole = `${c.label}: ${pc.role}`;
      if (!style.materials[pc.mat]) badMat = `${c.label}: ${pc.mat}`;
      if (!pc.pos || pc.pos.length % 9 || !pc.pos.length) badNum = `${c.label}: pos 길이 ${pc.pos?.length}`;
      for (let i = 0; i < (pc.pos?.length || 0); i++) { const x = pc.pos[i]; if (!Number.isFinite(x)) { badNum = `${c.label}: 숫자가 아님`; break; } const a = i % 3; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
      if (pc.col && (pc.col.length !== pc.pos.length || ![...pc.col].every((x) => Number.isFinite(x) && x >= 0 && x <= 1))) badCol = `${c.label}: col은 pos와 같은 길이, 0~1`;
      tris += (pc.pos?.length || 0) / 9;
    }
    maxTris = Math.max(maxTris, tris);
    const ext = [0, 1, 2].map((a) => hi[a] - lo[a]);
    maxSize = Math.max(maxSize, ...ext); minSize = Math.min(minSize, Math.max(...ext));
    // walkable surfaces seen from above must face up (engines trace one-sided)
    const walk = out.pieces.filter((pc) => pc.role === 'walk');
    if (walk.length && !badNum) {
      const idx = makeIndex(out.pieces.map((pc) => ({ ...pc, partId: 'x', pos: Float32Array.from(pc.pos) })));
      const step = Math.max(0.25, Math.max(ext[0], ext[2]) / 40);
      for (let x = lo[0]; x <= hi[0]; x += step) for (let z = lo[2]; z <= hi[2]; z += step) {
        const h = idx.hitsDown(x, hi[1] + 1, z, lo[1] - 1)[0];
        if (!h || h.piece.role !== 'walk') continue;
        probes++;
        const t = h.tri, ax = t[3] - t[0], az = t[5] - t[2], bx = t[6] - t[0], bz = t[8] - t[2];
        if (az * bx - ax * bz <= 0) down++;
      }
    }
  }
  add('runs', `실행 (${cases.length}가지 값)`, !err, err || '오류 없음', '오류 없음');
  if (err) return { ok: false, items };
  let same = true;
  try { same = sig(runPart(g, params, {}, 1, styleKey).out) === sig(runPart(g, params, {}, 1, styleKey).out); } catch { same = false; }
  add('deterministic', '같은 값·시드면 같은 모양', same, same ? '같음' : '다름', '같음');
  add('pieces', '조각이 있음', !empty, empty ? `${empty}에서 조각 없음` : '있음', '모든 경우 1개 이상');
  add('numbers', '좌표가 유한한 숫자, 삼각형 단위', !badNum, badNum || '맞음', '9의 배수, 유한');
  add('colours', '꼭짓점 색', !badCol, badCol || '맞음', 'pos와 같은 길이, 0~1');
  add('roles', '역할', !badRole, badRole || '맞음', ROLES.join('/'));
  add('palette', '스타일 재질만', !badMat, badMat || '맞음', Object.keys(style.materials).join(', '));
  add('tris', '삼각형 (가장 많은 경우)', maxTris <= MAX_TRIS, maxTris, `≤ ${MAX_TRIS}`);
  add('size', '크기 (가장 큰 변)', maxSize <= MAX_SIZE && minSize >= 0.05, `${minSize.toFixed(2)}~${maxSize.toFixed(1)} m`, `0.05~${MAX_SIZE} m`);
  add('walkUp', '걷는 면이 위를 봄', down === 0, probes ? `${probes}곳 중 아래를 보는 면 ${down}` : '걷는 면 없음', '0');
  return { ok: items.every((i) => i.pass), items };
}

// Register a checked generator into PARTS. Builtin names cannot be replaced; a failed new version keeps the old one.
export function registerPart(mod, { source = 'user', styleKey = 'toon-warm' } = {}) {
  const g = mod?.default || mod;
  const errs = [];
  if (!g || typeof g !== 'object') errs.push('export default 객체가 없습니다.');
  else {
    if (!/^[a-zA-Z][a-zA-Z0-9]{1,31}$/.test(g.name || '')) errs.push('name은 영문으로 시작하는 2~32자 (영문·숫자)');
    if (typeof g.build !== 'function') errs.push('build(p, ctx, kit) 함수가 필요합니다.');
    if (PARTS[g.name] && !PARTS[g.name].source) errs.push(`기본 부품 이름과 겹칩니다: ${g.name}`);
    else if (PARTS[g.name] && PARTS[g.name].source !== source) errs.push(`다른 파일(${PARTS[g.name].source})이 쓰는 이름입니다: ${g.name}`);
  }
  if (errs.length) return { ok: false, errors: errs };
  const { params, errs: pe } = normParams(g.params);
  if (pe.length) return { ok: false, errors: pe };
  const check = checkPart(g, params, styleKey);
  if (!check.ok) return { ok: false, errors: check.items.filter((i) => !i.pass).map((i) => `${i.label}: ${i.value} (기준 ${i.limit})`), check };
  PARTS[g.name] = {
    label: String(g.label || g.name), desc: String(g.desc || ''), params, source,
    build(p, ctx) {
      const ground = (x, z) => { const w = applyMat(ctx.world, [x, 0, z]); const h = ctx.heightAt(w[0], w[2]); return h == null ? null : h - ctx.at[1]; };
      const safe = Object.freeze({ rng: ctx.rng, tint: (m, hex) => ctx.tint(m, hex), info: Object.freeze({ ...(ctx.info || {}) }), seed: ctx.seed, ground });
      const out = g.build(p, safe, PART_KIT);
      if (out.surface) { // this part's walkable pieces become ground for later parts (scatter, paths)
        const walk = (out.pieces || []).filter((pc) => pc.role === 'walk' && pc.pos?.length).map((pc) => ({ role: 'walk', mat: pc.mat, partId: 'g', pos: Float32Array.from(applyMat(ctx.world, pc.pos)) }));
        if (walk.length) { const idx = makeIndex(walk); ctx.register((x, z) => idx.hitsDown(x, 1e4, z, -1e4)[0]?.y ?? null); }
      }
      return { pieces: (out.pieces || []).filter((pc) => ROLES.includes(pc.role) && pc.pos?.length), markers: (out.markers || []).filter((m) => m && Array.isArray(m.pos)).map((m) => ({ name: String(m.name || g.name), pos: m.pos.slice(0, 3).map(Number), ...(Number.isFinite(m.radius) ? { radius: m.radius } : {}) })) };
    },
  };
  return { ok: true, errors: [], check };
}

export const userParts = () => Object.entries(PARTS).filter(([, d]) => d.source).map(([k, d]) => ({ name: k, label: d.label, source: d.source }));
