// Map spec: defaults, ranges, presets. Changing the meaning of a field bumps FORMAT_VERSION.
export const FORMAT_VERSION = 1;
export const RES_OPTIONS = [127, 253, 505]; // 63*n+1, sizes Unreal landscapes accept directly

export const DEFAULT_SPEC = {
  format: FORMAT_VERSION,
  name: 'field',
  seed: 1234,
  res: 253,
  cell: 2,            // metres per grid cell
  terrain: { height: 90, scale: 1, octaves: 6, warp: 0.6, basin: 0.65, rim: 0.85, plateau: 0.35, hills: 0.5 },
  erosion: { droplets: 1.2, strength: 0.5, thermal: 0.5 },
  water: { level: 0.12, river: true },
  pois: { tower: 1, cave: 1, shore: 1, camp: 2 },
  road: { width: 4, maxGrade: 0.16 },
  scatter: { forest: 0.45, spacing: 5, rocks: 0.5 },
  detail: { grass: 0.8, flowers: 0.5, spacing: 1.5 },
  budget: { instances: 6000, tris: 400000, detail: 80000 },
};

// [min, max, step] for every numeric leaf. Used to clamp input and to build editor sliders.
export const RANGES = {
  seed: [0, 99999, 1],
  cell: [1, 4, 0.5],
  'terrain.height': [20, 200, 1],
  'terrain.scale': [0.4, 2.5, 0.05],
  'terrain.octaves': [2, 8, 1],
  'terrain.warp': [0, 1.5, 0.05],
  'terrain.basin': [0, 1, 0.05],
  'terrain.rim': [0, 1.5, 0.05],
  'terrain.plateau': [0, 1, 0.05],
  'terrain.hills': [0, 1, 0.05],
  'erosion.droplets': [0, 4, 0.1],
  'erosion.strength': [0, 1.5, 0.05],
  'erosion.thermal': [0, 1, 0.05],
  'water.level': [0, 0.4, 0.01],
  'pois.tower': [0, 3, 1],
  'pois.cave': [0, 3, 1],
  'pois.shore': [0, 2, 1],
  'pois.camp': [0, 6, 1],
  'road.width': [2, 10, 0.5],
  'road.maxGrade': [0.1, 0.6, 0.01],
  'scatter.forest': [0, 1, 0.05],
  'scatter.spacing': [2.5, 12, 0.5],
  'scatter.rocks': [0, 1, 0.05],
  'detail.grass': [0, 1, 0.05],
  'detail.flowers': [0, 1, 0.05],
  'detail.spacing': [1, 6, 0.1],
  'budget.instances': [100, 50000, 100],
  'budget.detail': [0, 300000, 1000],
  'budget.tris': [10000, 2000000, 10000],
};

export const LABELS = {
  seed: '시드', cell: '칸 크기 (m)',
  'terrain.height': '최대 높이 (m)', 'terrain.scale': '지형 크기', 'terrain.octaves': '세밀함', 'terrain.warp': '휘어짐',
  'terrain.basin': '가운데 들판', 'terrain.rim': '둘레 산', 'terrain.plateau': '계단 지형', 'terrain.hills': '들판 언덕',
  'erosion.droplets': '침식 물방울 (칸당)', 'erosion.strength': '침식 세기', 'erosion.thermal': '무너짐 다듬기',
  'water.level': '수면 높이', 'water.river': '강',
  'pois.tower': '탑', 'pois.cave': '동굴', 'pois.shore': '호숫가', 'pois.camp': '야영지',
  'road.width': '길 폭 (m)', 'road.maxGrade': '길 낼 때 경사 한도',
  'scatter.forest': '숲 비율', 'scatter.spacing': '나무 간격 (m)', 'scatter.rocks': '바위 양',
  'detail.grass': '풀 밀도', 'detail.flowers': '꽃 밀도', 'detail.spacing': '풀 간격 (m)',
  'budget.instances': '인스턴스 예산', 'budget.detail': '풀·꽃 예산', 'budget.tris': '삼각형 예산',
};

export const PRESETS = {
  field: { name: 'field', seed: 1234 },
  highlands: { name: 'highlands', seed: 2718, terrain: { height: 140, plateau: 0.7, rim: 1.1, hills: 0.8, basin: 0.5 }, water: { level: 0.08 }, scatter: { forest: 0.3, rocks: 0.9 } },
  lakeland: { name: 'lakeland', seed: 777, terrain: { height: 70, basin: 0.85, hills: 0.35, plateau: 0.15 }, water: { level: 0.22 }, pois: { shore: 2, camp: 3 }, scatter: { forest: 0.6 } },
  woods: { name: 'woods', seed: 4242, terrain: { height: 80, hills: 0.7 }, scatter: { forest: 0.8, spacing: 5 }, pois: { camp: 4 }, budget: { instances: 9000 } },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function merge(base, patch) {
  const out = structuredClone(base);
  if (!isObj(patch)) return out;
  for (const [k, v] of Object.entries(patch)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : structuredClone(v);
  return out;
}

export const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
export function setPath(o, p, v) {
  const ks = p.split('.'); let t = o;
  for (const k of ks.slice(0, -1)) t = t[k] ??= {};
  t[ks.at(-1)] = v;
}

// Fill defaults, clamp ranges, snap res. Returns a fresh object; never throws.
export function normalizeSpec(input) {
  const s = merge(DEFAULT_SPEC, input || {});
  s.format = FORMAT_VERSION;
  s.name = String(s.name || 'map').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'map';
  for (const [p, [lo, hi, step]] of Object.entries(RANGES)) {
    let v = Number(getPath(s, p));
    if (!Number.isFinite(v)) v = getPath(DEFAULT_SPEC, p);
    v = Math.min(hi, Math.max(lo, v));
    if (step >= 1) v = Math.round(v);
    setPath(s, p, v);
  }
  s.res = RES_OPTIONS.reduce((b, r) => (Math.abs(r - s.res) < Math.abs(b - s.res) ? r : b), RES_OPTIONS[1]);
  s.water.river = !!s.water.river;
  return s;
}

export function validateSpec(input) {
  const errs = [];
  if (input && typeof input !== 'object') errs.push('spec는 객체여야 합니다.');
  if (input?.res != null && !RES_OPTIONS.includes(Number(input.res))) errs.push(`res는 ${RES_OPTIONS.join(', ')} 중 하나입니다.`);
  for (const [p, [lo, hi]] of Object.entries(RANGES)) {
    const v = getPath(input || {}, p);
    if (v != null && (!Number.isFinite(Number(v)) || v < lo || v > hi)) errs.push(`${p}는 ${lo}~${hi} 사이여야 합니다 (받은 값 ${v}).`);
  }
  return errs;
}
