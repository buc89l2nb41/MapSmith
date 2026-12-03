// Asset generator registry, builder and checker.
// Agent-written generators live in assets/gen/<name>.js and use the same contract as builtin.js.
// Before one is registered it must pass a source check (no imports, IO, randomness or time) and a run check
// (style rules over several seeds, deterministic, grounded, palette only).
import { BUILTIN } from './builtin.js';
import { KIT } from './kit.js';
import { makeRng, stageSeed, fingerprint } from '../../core/rng.js';
import { STYLES } from '../style.js';

export const GENERATORS = new Map(BUILTIN.map((g) => [g.name, { ...g, source: 'builtin' }]));
export const CATEGORIES = ['tree', 'rock', 'grass', 'prop'];

export function clampAssetParams(gen, params = {}) {
  const out = {};
  for (const [k, sp] of Object.entries(gen.params)) {
    let v = Number(params[k]);
    if (!Number.isFinite(v)) v = sp.default;
    v = Math.min(sp.max, Math.max(sp.min, v));
    if (sp.step >= 1) v = Math.round(v);
    out[k] = v;
  }
  return out;
}

// One variant of an asset. seed picks the variant; same (gen, params, seed) -> same mesh.
// like: a copied generator keeps the random shapes of the one it was copied from.
export function buildAsset(genName, params, seed = 1) {
  const gen = GENERATORS.get(genName);
  if (!gen) throw new Error(`없는 생성기입니다: ${genName}`);
  const p = clampAssetParams(gen, params);
  const rng = makeRng(stageSeed(seed >>> 0, gen.like || genName));
  const out = gen.build(p, rng, KIT);
  const parts = (out?.parts || []).map((q) => ({ mat: String(q.mat), pos: Float32Array.from(q.pos), ...(q.uv && q.uv.length === (q.pos.length / 3) * 2 ? { uv: Float32Array.from(q.uv) } : {}) }));
  let tris = 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], finite = true;
  for (const q of parts) {
    tris += q.pos.length / 9;
    for (let i = 0; i < q.pos.length; i++) { const v = q.pos[i]; if (!Number.isFinite(v)) { finite = false; continue; } const a = i % 3; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  }
  return { parts, params: p, tris, bbox: { lo, hi }, finite, hash: fingerprint(...parts.map((q) => q.pos), parts.map((q) => q.mat).join(',')) };
}

const FORBIDDEN = [
  [/\bimport\b/, 'import (필요한 것은 build의 세 번째 인자 kit에 있습니다)'], [/\brequire\s*\(/, 'require'], [/\bfetch\s*\(/, 'fetch'],
  [/\beval\s*\(|\bFunction\s*\(/, 'eval/Function'], [/\bprocess\b/, 'process'], [/\bglobalThis\b|\bwindow\b|\bdocument\b/, '전역 객체'],
  [/Math\.random/, 'Math.random (build의 rng를 씁니다)'], [/\bDate\b|performance\.now/, '시간'], [/\bXMLHttpRequest\b|\bWebSocket\b/, '네트워크'],
];
// Static check of an agent-written generator file. Returns a list of problems (empty = ok).
export function checkGeneratorSource(text) {
  const errs = [];
  const code = text.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [re, what] of FORBIDDEN) if (re.test(code)) errs.push(`쓰면 안 되는 것: ${what}`);
  if (!/export\s+default\s*\{/.test(code)) errs.push('export default { name, label, category, params, build } 형식이어야 합니다.');
  if (text.length > 20000) errs.push('파일이 너무 큽니다 (20 KB 이하).');
  return errs;
}

// Run check against the style's rules for the generator's category, over several seeds.
export function checkAsset(genName, params, styleKey, { seeds = [1, 2, 3, 4, 5] } = {}) {
  const gen = GENERATORS.get(genName);
  const style = STYLES[styleKey];
  const items = [];
  const add = (id, label, pass, value, limit) => items.push({ id, label, pass: !!pass, value, limit });
  if (!gen) return { ok: false, items: [{ id: 'exists', label: '생성기', pass: false, value: genName, limit: '등록된 이름' }] };
  const rules = style.assetRules[gen.category];
  if (!rules) return { ok: false, items: [{ id: 'category', label: '분류', pass: false, value: gen.category, limit: CATEGORIES.join(', ') }] };
  const runs = [];
  try { for (const s of seeds) runs.push(buildAsset(genName, params, s)); } catch (e) { add('runs', '실행', false, String(e.message || e), '오류 없음'); return { ok: false, items }; }
  const again = buildAsset(genName, params, seeds[0]);
  add('deterministic', '같은 시드 = 같은 모양', again.hash === runs[0].hash, again.hash === runs[0].hash ? '같음' : '다름', '같음');
  add('finite', '숫자가 모두 유한함', runs.every((r) => r.finite), runs.every((r) => r.finite) ? '예' : 'NaN/Infinity 있음', '예');
  const maxTris = Math.max(...runs.map((r) => r.tris)), minTris = Math.min(...runs.map((r) => r.tris));
  add('tris', '삼각형 (변형 중 최대)', maxTris > 0 && maxTris <= rules.maxTris, maxTris, `1 ~ ${rules.maxTris}`);
  const heights = runs.map((r) => r.bbox.hi[1] - Math.min(0, r.bbox.lo[1]));
  const feet = runs.map((r) => Math.max(r.bbox.hi[0] - r.bbox.lo[0], r.bbox.hi[2] - r.bbox.lo[2]));
  const hMin = Math.min(...heights), hMax = Math.max(...heights), fMin = Math.min(...feet), fMax = Math.max(...feet);
  add('height', '높이 범위', hMin >= rules.height[0] && hMax <= rules.height[1], `${hMin.toFixed(2)}~${hMax.toFixed(2)} m`, `${rules.height[0]}~${rules.height[1]} m`);
  add('footprint', '바닥 폭 범위', fMin >= rules.footprint[0] && fMax <= rules.footprint[1], `${fMin.toFixed(2)}~${fMax.toFixed(2)} m`, `${rules.footprint[0]}~${rules.footprint[1]} m`);
  // lowest point near the ground: may sink a little (max 0.1 m or 10% of height), may not float more than 0.05 m
  const lows = runs.map((r, i) => ({ y: r.bbox.lo[1], sink: Math.max(0.1, heights[i] * 0.1) }));
  add('grounded', '바닥에 붙음 (가장 낮은 점)', lows.every((l) => l.y >= -l.sink - 1e-6 && l.y <= 0.05), `${Math.min(...lows.map((l) => l.y)).toFixed(2)}~${Math.max(...lows.map((l) => l.y)).toFixed(2)} m`, '뜨지 않음(≤ 0.05 m), 묻힘 ≤ 0.1 m 또는 높이의 10%');
  const mats = [...new Set(runs.flatMap((r) => r.parts.map((q) => q.mat)))];
  const bad = mats.filter((m) => !style.materials[m]);
  add('palette', '스타일 팔레트 재질만', bad.length === 0, bad.length ? `없는 재질: ${bad.join(', ')}` : mats.join(', '), Object.keys(style.materials).length + '개 중');
  return { ok: items.every((i) => i.pass), items, stats: { category: gen.category, tris: [minTris, maxTris], height: [hMin, hMax], materials: mats } };
}

export function generatorCatalog() {
  return [...GENERATORS.values()].map((g) => ({ name: g.name, label: g.label, category: g.category, desc: g.desc, source: g.source, params: g.params }));
}

// Register a loaded module (agent-written). Returns { ok, errors, check }.
export function registerGenerator(mod, { source = 'user', styleKey = 'toon-warm' } = {}) {
  const g = mod?.default || mod;
  const errs = [];
  if (!g || typeof g !== 'object') errs.push('export default 객체가 없습니다.');
  else {
    if (!/^[a-zA-Z][a-zA-Z0-9]{1,31}$/.test(g.name || '')) errs.push('name은 영문으로 시작하는 2~32자 (영문·숫자)');
    if (!CATEGORIES.includes(g.category)) errs.push(`category는 ${CATEGORIES.join(', ')} 중 하나`);
    if (typeof g.build !== 'function') errs.push('build(p, rng, kit) 함수가 필요합니다.');
    for (const [k, sp] of Object.entries(g.params || {})) if (![sp.min, sp.max, sp.step, sp.default].every(Number.isFinite) || sp.min > sp.max) errs.push(`params.${k}: min, max, step, default 숫자가 필요합니다.`);
    if (GENERATORS.get(g.name)?.source === 'builtin') errs.push(`기본 생성기 이름과 겹칩니다: ${g.name}`);
    else if (GENERATORS.has(g.name) && GENERATORS.get(g.name).source !== source) errs.push(`다른 파일(${GENERATORS.get(g.name).source})이 쓰는 이름입니다: ${g.name}`);
  }
  if (errs.length) return { ok: false, errors: errs };
  const prev = GENERATORS.get(g.name);
  GENERATORS.set(g.name, { ...g, params: g.params || {}, source });
  const check = checkAsset(g.name, {}, styleKey);
  if (!check.ok) { if (prev) GENERATORS.set(g.name, prev); else GENERATORS.delete(g.name); return { ok: false, errors: check.items.filter((i) => !i.pass).map((i) => `${i.label}: ${i.value} (기준 ${i.limit})`), check }; }
  return { ok: true, errors: [], check };
}
