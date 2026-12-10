// Checks and simple colliders for a map that was not made in MapSmith (a GLB from a game or another tool).
// The checks only need pieces (triangles + a role), so an outside map needs just one thing more: which mesh is
// floor and which is wall. That comes from a small rules object. Pure JS.
//
// rules = {
//   profile: 'walker_closed' | { base?: 'walker_closed', capsule: { radius, halfHeight }, stepHeight, ... },
//   default: 'solid',                       role of meshes no rule names (walk | solid | dress | skip)
//   rules: [{ node?: 'ground*', mesh?: '...', material?: '...', role: 'walk' }]     first match wins; * is a wildcard, case does not matter
// }
// A mesh that carries its role (extras.role, or a name like "walk:plank" as MapSmith bakes them) keeps it unless a rule says otherwise.
import { makeIndex } from '../scene/checks.js';
import { buildColliders, findGaps } from '../scene/colliders.js';
import { findOpenEdges } from '../scene/edges.js';

export const ROLES = ['walk', 'solid', 'dress', 'skip'];
const glob = (p) => new RegExp('^' + String(p).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');

export function checkRules(rules) {
  const errs = [];
  if (!rules || typeof rules !== 'object') return ['규칙이 없습니다. { profile, default, rules: [{ node | mesh | material, role }] } 형식입니다.'];
  if (rules.default !== undefined && !ROLES.includes(rules.default)) errs.push(`default는 ${ROLES.join(', ')} 중 하나입니다.`);
  if (rules.rules !== undefined && !Array.isArray(rules.rules)) errs.push('rules는 목록입니다.');
  (Array.isArray(rules.rules) ? rules.rules : []).forEach((r, k) => {
    if (!r || !ROLES.includes(r.role)) errs.push(`규칙 #${k + 1}: role은 ${ROLES.join(', ')} 중 하나입니다.`);
    else if (r.node === undefined && r.mesh === undefined && r.material === undefined) errs.push(`규칙 #${k + 1}: node, mesh, material 중 하나는 있어야 합니다.`);
  });
  return errs;
}

// entries (readGlb) -> { pieces, table: [{ node, material, role, by, tris, count }] }
export function assignRoles(entries, rules) {
  const list = (rules.rules || []).map((r) => ({ role: r.role, tests: ['node', 'mesh', 'material'].filter((k) => r[k] !== undefined).map((k) => [k, glob(r[k])]) }));
  const pieces = [], rows = new Map();
  for (const e of entries) {
    let role = null, by = null;
    const k = list.findIndex((r) => r.tests.every(([key, re]) => re.test(e[key])));
    if (k >= 0) { role = list[k].role; by = `규칙 #${k + 1}`; }
    else if (['walk', 'solid', 'dress'].includes(e.role)) { role = e.role; by = '파일에 적힌 역할'; }
    else { const m = /^(?:collision:)?(walk|solid|dress)(?::|$)/.exec(e.node) || /^(?:collision:)?(walk|solid|dress)(?::|$)/.exec(e.mesh); if (m) { role = m[1]; by = '이름'; } }
    if (!role) { role = rules.default || 'solid'; by = '기본'; }
    const key = `${e.node}|${e.material}|${role}|${by}`;
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { node: e.node, material: e.material, role, by, tris: 0, count: 0 }));
    row.tris += e.pos.length / 9; row.count++;
    if (role !== 'skip') pieces.push({ partId: e.node, mat: e.material || e.mesh, role, pos: e.pos });
  }
  return { pieces, table: [...rows.values()] };
}

const DEG = 180 / Math.PI, r2 = (v) => +v.toFixed(2);
// The same kind of result as runSceneChecks, for pieces from anywhere.
export function checkPieces(pieces, profile) {
  const t0 = globalThis.performance ? performance.now() : 0;
  const P = profile, idx = makeIndex(pieces), items = [];
  const add = (o) => items.push({ parts: [], points: [], ...o });
  const walkTris = pieces.filter((p) => p.role === 'walk').reduce((s, p) => s + p.pos.length / 9, 0);
  {
    let maxDeg = 0, maxPart = null, over = 0, area = 0;
    const bad = new Set();
    for (const pc of pieces) {
      if (pc.role !== 'walk') continue;
      const p = pc.pos;
      for (let i = 0; i < p.length; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, deg = Math.acos(Math.min(1, Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1))) * DEG;
        if (deg > 80) continue; // upright faces of a floor mesh (curb sides) are not floor
        const a = Math.abs(ny) / 2;
        area += a;
        if (deg > P.walkableDeg) { over += a; bad.add(pc.partId); }
        if (deg > maxDeg) { maxDeg = deg; maxPart = pc.partId; }
      }
    }
    add({ id: 'walk_slope', label: '걷는 면 최대 경사', value: r2(maxDeg), unit: '°', limit: `≤ ${P.walkableDeg}`, pass: walkTris > 0 && maxDeg <= P.walkableDeg, parts: [...bad].slice(0, 20), detail: walkTris ? `가장 가파른 곳: ${maxPart ?? '없음(모두 평평함)'} · 기준 넘는 면적 ${r2(over)} m² / ${r2(area)} m²` : '걷는 면(walk)이 없습니다. 규칙에서 바닥 메시에 role: "walk"를 줍니다' });
  }
  const col = buildColliders({ statics: pieces, floorAt: (x, yTop, z, yBottom) => { const h = idx.hitsDown(x, yTop, z, yBottom).find((q) => q.piece.role === 'walk'); return h ? h.y : null; } }, P);
  const body = 2 * P.capsule.radius, gaps = findGaps(col.shapes, body), judge = !!P.gap?.judge, st = col.stats;
  add({ id: 'gaps', label: `몸이 못 지나가는 좁은 틈${judge ? '' : ' (참고)'}`, value: gaps.length, unit: '곳', limit: `틈 ${r2(body)} m 이상이거나 막힘`, pass: judge ? gaps.length === 0 : true, ...(judge ? {} : { info: true }), parts: [...new Set(gaps.flatMap((g) => g.parts))].slice(0, 20), points: gaps.map((g) => g.at), detail: `단순 충돌체 ${st.shapes}개(상자 ${st.boxes}, 원 ${st.circles}) 사이를 잼${gaps.length ? ` · 가장 좁은 틈 ${Math.min(...gaps.map((g) => g.gap))} m` : ''}${st.left ? ` · 상자·원으로 못 나타낸 막는 덩어리 ${st.left}개` : ''}` });
  add({ id: 'uncollided', label: '몸 높이에 보이는데 막지 않는 것 (참고)', value: col.passThrough.length, unit: '개', limit: '일부러 그런 것만', pass: true, info: true, parts: [...new Set(col.passThrough.map((q) => q.part))].slice(0, 20), points: col.passThrough.slice(0, 40).map((q) => [q.at[0], q.y0, q.at[1]]), detail: col.passThrough.length ? '꾸밈(dress) 역할이라 충돌체를 만들지 않았습니다' : '없음' });
  let edges = null;
  if (P.edge?.mode === 'blocked') {
    edges = findOpenEdges({ scene: { parts: [] }, instances: [], pieces }, P, idx, col.shapes);
    add({ id: 'edge_closed', label: '맵 끝이 보이는 것으로 막힘', value: edges.closed, unit: `/${edges.ends}`, limit: '전부', pass: edges.ends > 0 && edges.open.length === 0, parts: [...new Set(edges.open.map((o) => o.part))].slice(0, 20), points: edges.open.slice(0, 300).map((o) => o.at), detail: `걷는 면이 끝나는 곳 ${edges.ends}곳(간격 ${edges.step} m)을 몸 높이에서 잼 · 열린 곳 ${edges.open.length}${edges.seenOnly ? ` (그중 ${edges.seenOnly}곳은 꾸밈만 있어 보이지만 지나감)` : ''}` });
  }
  const judged = items.filter((i) => !i.info);
  return { profile: P.name, ok: judged.every((i) => i.pass), passed: judged.filter((i) => i.pass).length, total: judged.length, items, colliders: col, gaps, edges, ms: globalThis.performance ? +(performance.now() - t0).toFixed(1) : 0 };
}

// ---------- picture from above (north = -Z is up, +X is right) ----------
const COL = { bg: [24, 26, 30], dress: [58, 84, 62], walk: [128, 150, 112], solid: [96, 98, 112], wall: [60, 62, 74], shape: [255, 176, 32], left: [255, 96, 64], gap: [255, 64, 255], open: [255, 48, 48], seen: [255, 224, 64], bar: [255, 255, 255] };
export const TOP_LEGEND = '위가 북(−Z), 오른쪽이 +X. 연두 = 걷는 면, 회색 = 막는 면, 짙은 초록 = 꾸밈, 주황 테두리 = 단순 충돌체(상자·원), 주황빨강 X = 상자·원으로 못 나타낸 막는 덩어리, 분홍 점 = 몸이 못 지나가는 좁은 틈, 빨간 점 = 맵 끝이 열린 곳, 노란 점 = 열렸는데 꾸밈만 있는 곳, 왼쪽 아래 흰 줄 = 10 m';
export function topView(pieces, res, { maxPx = 1024, margin = 4 } = {}) {
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  const grow = (pc) => { for (let i = 0; i < pc.pos.length; i += 3) { lo = [Math.min(lo[0], pc.pos[i]), Math.min(lo[1], pc.pos[i + 2])]; hi = [Math.max(hi[0], pc.pos[i]), Math.max(hi[1], pc.pos[i + 2])]; } };
  const walks = pieces.filter((p) => p.role === 'walk');
  (walks.length ? walks : pieces).forEach(grow);
  if (!(hi[0] > lo[0])) { lo = [-10, -10]; hi = [10, 10]; }
  lo = [lo[0] - margin, lo[1] - margin]; hi = [hi[0] + margin, hi[1] + margin];
  const s = Math.min(maxPx / (hi[0] - lo[0]), maxPx / (hi[1] - lo[1]), 24), W = Math.max(16, Math.round((hi[0] - lo[0]) * s)), H = Math.max(16, Math.round((hi[1] - lo[1]) * s));
  const px = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { px[i * 4] = COL.bg[0]; px[i * 4 + 1] = COL.bg[1]; px[i * 4 + 2] = COL.bg[2]; px[i * 4 + 3] = 255; }
  const X = (x) => (x - lo[0]) * s, Y = (z) => (z - lo[1]) * s;
  const dot = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; };
  const line = (x0, y0, x1, y1, c) => { const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))); if (n > 8 * (W + H)) return; for (let k = 0; k <= n; k++) dot(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, c); };
  const blob = (x, y, r, c) => { for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (i * i + j * j <= r * r + 1) dot(x + i, y + j, c); };
  const tri = (ax, ay, bx, by, cx, cy, c) => {
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      if (l1 >= -0.01 && l2 >= -0.01 && l1 + l2 <= 1.01) dot(x, y, c);
    }
  };
  for (const role of ['walk', 'dress', 'solid']) for (const pc of pieces) {
    if (pc.role !== role) continue;
    const p = pc.pos;
    for (let i = 0; i < p.length; i += 9) {
      const a = [X(p[i]), Y(p[i + 2])], b = [X(p[i + 3]), Y(p[i + 5])], c = [X(p[i + 6]), Y(p[i + 8])];
      tri(...a, ...b, ...c, COL[role]);
      if (role === 'solid') { line(...a, ...b, COL.wall); line(...b, ...c, COL.wall); line(...c, ...a, COL.wall); } // upright walls are only lines from above
    }
  }
  for (const sh of res.colliders.shapes) {
    if (sh.kind === 'circle') { const n = 48; for (let k = 0; k < n; k++) { const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2; line(X(sh.px + Math.cos(a0) * sh.r), Y(sh.pz + Math.sin(a0) * sh.r), X(sh.px + Math.cos(a1) * sh.r), Y(sh.pz + Math.sin(a1) * sh.r), COL.shape); } continue; }
    const a = (sh.yaw_deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const lx = u * sh.hx, lz = v * sh.hz; return [X(sh.px + c * lx + sn * lz), Y(sh.pz - sn * lx + c * lz)]; });
    for (let k = 0; k < 4; k++) line(...q[k], ...q[(k + 1) % 4], COL.shape);
  }
  for (const l of res.colliders.left) { const x = X(l.at[0]), y = Y(l.at[1]); line(x - 5, y - 5, x + 5, y + 5, COL.left); line(x - 5, y + 5, x + 5, y - 5, COL.left); }
  for (const o of res.edges?.open || []) blob(X(o.at[0]), Y(o.at[2]), 2, o.seen ? COL.seen : COL.open);
  for (const g of res.gaps) blob(X(g.at[0]), Y(g.at[2]), 3, COL.gap);
  for (let k = 0; k < 2; k++) line(8, H - 8 - k, 8 + 10 * s, H - 8 - k, COL.bar);
  return { width: W, height: H, pixels: px, pxPerM: +s.toFixed(3), origin_m: [r2(lo[0]), r2(lo[1])] };
}
