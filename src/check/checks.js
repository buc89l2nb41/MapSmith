// Checker: measures the generated map and judges it. Pure JS, shared by browser and Node.
import { gradeMap, sampleH } from '../core/terrain.js';
import { astar, flood } from '../core/path.js';
import { FOOTPRINT } from '../core/place.js';
import { propTris, POI_MESH } from '../core/props.js';
import { DETAIL_STRIDE } from '../core/detail.js';

export const WALK_DEG = 35;
const WALK_GRADE = 0.7002; // tan(35 deg)
const deg = (g) => +(Math.atan(g) * 180 / Math.PI).toFixed(1);

// Terrain step for export so terrain + props fit the triangle budget.
export function exportPlan(map) {
  const props = map.instances.reduce((s, it) => s + propTris(it.type), 0)
    + map.pois.reduce((s, p) => s + POI_MESH[p.type].reduce((a, part) => a + part.positions.length / 9, 0), 0);
  for (const step of [1, 2, 4]) {
    const n = Math.floor((map.res - 1) / step);
    const terrain = n * n * 2;
    if (terrain + props <= map.spec.budget.tris || step === 4) return { step, terrainTris: terrain, propTris: props, total: terrain + props };
  }
}

export function runChecks(map) {
  const { res, cell, spec } = map;
  const h = map.height;
  const water = map.water;
  const wet = (i) => !Number.isNaN(water[i]);
  const G = gradeMap(h, res, cell);
  const items = [];
  const add = (id, label, value, limit, pass, unit = '', extra = {}) => items.push({ id, label, value, limit, pass: !!pass, unit, ...extra });

  // walkable ratio
  let land = 0, walk = 0;
  for (let i = 0; i < h.length; i++) if (!wet(i)) { land++; if (G[i] <= WALK_GRADE) walk++; }
  const walkRatio = land ? walk / land : 0;
  add('walkable', `걸을 수 있는 땅 (경사 ${WALK_DEG}° 이하)`, +(walkRatio * 100).toFixed(1), '≥ 60', walkRatio >= 0.6, '%');

  // reach from the village on foot
  const village = map.pois.find((p) => p.type === 'village');
  const stepOk = (i, j) => {
    if (wet(j)) return false;
    const dx = Math.abs((i % res) - (j % res)), dy = Math.abs(((i / res) | 0) - ((j / res) | 0));
    return Math.abs(h[j] - h[i]) / (Math.hypot(dx, dy) * cell) <= WALK_GRADE;
  };
  const paths = [];
  const routes = [];
  let reached = 0;
  const others = map.pois.filter((p) => p !== village);
  let seen = null;
  if (village) {
    const vi = village.y * res + village.x;
    seen = flood(res, vi, stepOk);
    for (const p of others) {
      const pi = p.y * res + p.x;
      if (!seen[pi]) { routes.push({ to: p.id, label: p.label, ok: false }); continue; }
      const r = astar(res, vi, pi, (i, j, len) => (stepOk(i, j) ? len * cell : Infinity), cell);
      if (!r) { routes.push({ to: p.id, label: p.label, ok: false }); continue; }
      reached++;
      paths.push(r.cells.map((i) => [i % res, (i / res) | 0]));
      routes.push({ to: p.id, label: p.label, ok: true, metres: +r.cost.toFixed(1) });
    }
  }
  add('reach', '마을에서 걸어서 닿는 장소', reached, `${others.length}개 전부`, village && reached === others.length, '개', { routes });

  // road grade
  let maxG = 0, roadLen = 0;
  for (const r of map.roads) {
    const z = r.pts.map(([x, y]) => sampleH(h, res, x, y));
    // grade over ~4 m of path length (arc length, not chord, so tight bends do not inflate it)
    const s = [0];
    for (let k = 1; k < r.pts.length; k++) s.push(s[k - 1] + Math.hypot(r.pts[k][0] - r.pts[k - 1][0], r.pts[k][1] - r.pts[k - 1][1]) * cell);
    for (let k = 0, j = 0; k < r.pts.length; k++) {
      while (j < r.pts.length - 1 && s[j] - s[k] < 4) j++;
      const ds = s[j] - s[k];
      if (ds >= 2) maxG = Math.max(maxG, Math.abs(z[j] - z[k]) / ds);
    }
    for (let k = 0; k + 1 < r.pts.length; k++) roadLen += Math.hypot(r.pts[k + 1][0] - r.pts[k][0], r.pts[k + 1][1] - r.pts[k][1]) * cell;
  }
  add('road_grade', '길 최대 경사', deg(maxG), '≤ 12', map.roads.length === 0 || deg(maxG) <= 12, '°', { roadMetres: Math.round(roadLen) });

  // pad flatness
  let padMax = 0;
  for (const p of map.pois) {
    const R = Math.floor(p.r * 0.6 / cell);
    for (let y = p.y - R; y <= p.y + R; y++) for (let x = p.x - R; x <= p.x + R; x++) {
      if (x < 0 || y < 0 || x >= res || y >= res || Math.hypot(x - p.x, y - p.y) > R) continue;
      padMax = Math.max(padMax, G[y * res + x]);
    }
  }
  add('poi_flat', '장소 자리 최대 경사', deg(padMax), '≤ 6', deg(padMax) <= 6, '°');

  // nothing standing on the road (independent of the raster used by scatter)
  const hwM = spec.road.width / 2;
  const B = 8, bucket = new Map();
  const c0 = (res - 1) / 2;
  for (const r of map.roads) for (const [x, y] of r.pts) {
    const wx = (x - c0) * cell, wy = (y - c0) * cell, k = `${Math.floor(wx / B)},${Math.floor(wy / B)}`;
    (bucket.get(k) || bucket.set(k, []).get(k)).push([wx, wy]);
  }
  let blocked = 0;
  for (const it of map.instances) {
    const lim = hwM + FOOTPRINT[it.type] * it.s;
    const bx = Math.floor(it.x / B), by = Math.floor(it.y / B);
    let hit = false;
    for (let dy = -2; dy <= 2 && !hit; dy++) for (let dx = -2; dx <= 2 && !hit; dx++) {
      for (const [px, py] of bucket.get(`${bx + dx},${by + dy}`) || []) if (Math.hypot(px - it.x, py - it.y) < lim) { hit = true; break; }
    }
    if (hit) blocked++;
  }
  add('road_clear', '길을 막는 나무·바위', blocked, '0', blocked === 0, '개');

  // ground detail: budget, and nothing growing on roads or in water
  const det = map.detail || new Float32Array(0);
  let detOn = 0;
  for (let k = 0; k < det.length; k += DETAIL_STRIDE) {
    const x = det[k], y = det[k + 1];
    const gx = Math.round(x / cell + c0), gy = Math.round(y / cell + c0);
    if (wet(gy * res + gx)) { detOn++; continue; }
    const bx = Math.floor(x / B), by = Math.floor(y / B);
    let hit = false;
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) {
      for (const [px, py] of bucket.get(`${bx + dx},${by + dy}`) || []) if (Math.hypot(px - x, py - y) < hwM) { hit = true; break; }
    }
    if (hit) detOn++;
  }
  const detCount = det.length / DETAIL_STRIDE;
  add('detail', `풀·꽃 (길·물 위 ${detOn}개)`, detCount, `≤ ${spec.budget.detail}, 길·물 위 0`, detCount <= spec.budget.detail && detOn === 0, '개');

  // enclosed: border cells reachable on foot from the village
  let border = 0, out = 0;
  for (let k = 0; k < res; k++) for (const i of [k, (res - 1) * res + k, k * res, k * res + res - 1]) { border++; if (seen && seen[i]) out++; }
  const enclosed = border ? 1 - out / border : 0;
  add('enclosed', '맵 가장자리가 막힌 비율', +(enclosed * 100).toFixed(1), '≥ 90', enclosed >= 0.9, '%');

  // water ratio
  const wr = map.waterCells / h.length;
  add('water_ratio', '물 비율', +(wr * 100).toFixed(1), '1 ~ 30', wr >= 0.01 && wr <= 0.3, '%');

  // budgets
  add('instances', '나무·바위 인스턴스', map.instances.length, `≤ ${spec.budget.instances}`, map.instances.length <= spec.budget.instances, '개');
  const plan = exportPlan(map);
  add('tris', `삼각형 (지형 ${plan.step}칸 간격 + 소품)`, plan.total, `≤ ${spec.budget.tris}`, plan.total <= spec.budget.tris, '개', { plan });

  const passed = items.filter((x) => x.pass).length;
  return { ok: passed === items.length, passed, total: items.length, items, paths, routes };
}
