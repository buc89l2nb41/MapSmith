// Map shape checks against a game profile. They measure the built meshes (not the part params):
// triangle slopes, vertical rays, deck widths. Pure JS, same in browser and Node.
// Each item: { id, label, value, unit, limit, pass, info?, parts: [ids with problems], points: [[x,y,z] problem spots] }
import { buildScene } from './scene.js';
import { checkAsset } from './assets/registry.js';
import { sceneColliders, findGaps } from './colliders.js';
import { findOpenEdges } from './edges.js';

const DEG = 180 / Math.PI;

// ---- vertical ray index over collidable triangles (walk + solid) ----
export function makeIndex(pieces, cellSize = 2) {
  const tris = []; // [ax,ay,az,bx,by,bz,cx,cy,cz, pieceIndex]
  const grid = new Map();
  pieces.forEach((pc, pi) => {
    if (pc.role !== 'walk' && pc.role !== 'solid') return;
    const p = pc.pos;
    for (let i = 0; i < p.length; i += 9) {
      const t = tris.length;
      tris.push([p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5], p[i + 6], p[i + 7], p[i + 8], pi]);
      const x0 = Math.floor(Math.min(p[i], p[i + 3], p[i + 6]) / cellSize), x1 = Math.floor(Math.max(p[i], p[i + 3], p[i + 6]) / cellSize);
      const z0 = Math.floor(Math.min(p[i + 2], p[i + 5], p[i + 8]) / cellSize), z1 = Math.floor(Math.max(p[i + 2], p[i + 5], p[i + 8]) / cellSize);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx * 100003 + gz; let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(t); }
    }
  });
  // all hits below (x, yTop, z) down to yBottom, nearest first
  function hitsDown(x, yTop, z, yBottom) {
    const list = grid.get(Math.floor(x / cellSize) * 100003 + Math.floor(z / cellSize)) || [];
    const out = [];
    for (const t of list) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz, pi] = tris[t];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      const y = l1 * ay + l2 * by + l3 * cy;
      if (y <= yTop + 1e-6 && y >= yBottom) out.push({ y, piece: pieces[pi], tri: tris[t] });
    }
    return out.sort((a, b) => b.y - a.y);
  }
  return { hitsDown, triCount: tris.length };
}
function triSlopeDeg(t) {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2], vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return Math.acos(Math.min(1, Math.abs(ny) / l)) * DEG;
}
const r2 = (v) => +v.toFixed(2);
const pt = (x, y, z) => [r2(x), r2(y), r2(z)];

export function runSceneChecks(input, profile, built = null) {
  const t0 = globalThis.performance ? performance.now() : 0;
  built ||= buildScene(input);
  const { scene, pieces, markers } = built;
  const P = profile;
  const cap = P.capsule;
  const hazard = new Set(P.hazardMaterials || []);
  const idx = makeIndex(pieces);
  const items = [];
  const add = (o) => items.push({ parts: [], points: [], ...o });

  // 1. walkable slope on standable surfaces (vertical faces of slabs and planks are not floors)
  {
    let maxDeg = 0, maxPart = null, over = 0, area = 0;
    const bad = new Set();
    for (const pc of pieces) {
      if (pc.role !== 'walk' || hazard.has(pc.mat)) continue;
      const p = pc.pos;
      for (let i = 0; i < p.length; i += 9) {
        const t = Array.from(p.subarray(i, i + 9));
        const deg = triSlopeDeg(t);
        if (deg > 80) continue;
        const ux = t[3] - t[0], uz = t[5] - t[2], vx = t[6] - t[0], vz = t[8] - t[2];
        const a = Math.abs(ux * vz - uz * vx) / 2; // projected area
        area += a;
        if (deg > P.walkableDeg) { over += a; bad.add(pc.partId); }
        if (deg > maxDeg) { maxDeg = deg; maxPart = pc.partId; }
      }
    }
    add({ id: 'walk_slope', label: '걷는 면 최대 경사', value: r2(maxDeg), unit: '°', limit: `≤ ${P.walkableDeg}`, pass: maxDeg <= P.walkableDeg, parts: [...bad], detail: `가장 가파른 곳: ${maxPart} · 기준 넘는 면적 ${r2(over)} m² / ${r2(area)} m²` });
  }

  // 2. decks wide enough for N capsules side by side (measured across the deck)
  {
    const need = P.abreast.count * 2 * cap.radius + (P.abreast.count + 1) * P.abreast.edgeMargin;
    const rows = [];
    for (const part of scene.parts) {
      if (part.hidden || !P.abreast.parts.includes(part.part)) continue;
      // part space -> world is mat.ry(yaw): X = c*x + s*z, Z = -s*x + c*z, so across (local z) = s*X + c*Z
      const a = (part.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      let lo = Infinity, hi = -Infinity;
      for (const pc of pieces) {
        if (pc.partId !== part.id || pc.role !== 'walk') continue;
        for (let i = 0; i < pc.pos.length; i += 3) {
          const x = pc.pos[i] - part.at[0], z = pc.pos[i + 2] - part.at[2];
          const across = s * x + c * z;
          lo = Math.min(lo, across); hi = Math.max(hi, across);
        }
      }
      if (hi > lo) rows.push({ id: part.id, width: r2(hi - lo) });
    }
    const narrow = rows.filter((r) => r.width < need - 1e-6);
    const minW = rows.length ? Math.min(...rows.map((r) => r.width)) : null;
    // no bridge-type parts in the profile or in the scene: nothing to measure, so it is information, not a failure
    if (!P.abreast.parts.length || !rows.length) add({ id: 'abreast', label: `다리 위 ${P.abreast.count}명 나란히`, value: null, unit: '', limit: `≥ ${r2(need)}`, pass: true, info: true, parts: [], detail: P.abreast.parts.length ? `잴 부품(${P.abreast.parts.join(', ')})이 장면에 없습니다` : '이 프로필은 나란히 서기를 재지 않습니다' });
    else add({ id: 'abreast', label: `다리 위 장작 ${P.abreast.count}명 나란히`, value: minW, unit: 'm', limit: `≥ ${r2(need)}`, pass: rows.length > 0 && narrow.length === 0, parts: narrow.map((r) => r.id), detail: rows.map((r) => `${r.id} ${r.width} m`).join(' · ') + ` (캡슐 지름 ${2 * cap.radius} m × ${P.abreast.count} + 가장자리 여유 ${P.abreast.edgeMargin} m × ${P.abreast.count + 1})` });
  }

  // 3. spawns stand on safe, walkable floor (capsule footprint all on floor, not hazard, within step height)
  {
    const spawns = markers.filter((m) => m.name === 'spawn');
    const bad = [], pts = [];
    for (const m of spawns) {
      const [x, y, z] = m.pos;
      const probes = [[0, 0]];
      for (let k = 0; k < 8; k++) probes.push([Math.cos((k * Math.PI) / 4) * cap.radius, Math.sin((k * Math.PI) / 4) * cap.radius]);
      let ok = true;
      for (const [dx, dz] of probes) {
        const h = idx.hitsDown(x + dx, y + cap.halfHeight, z + dz, y - P.fallDepth)[0];
        if (!h || h.piece.role !== 'walk' || hazard.has(h.piece.mat) || Math.abs(h.y - y) > P.stepHeight || triSlopeDeg(h.tri) > P.walkableDeg) { ok = false; pts.push(pt(x + dx, y, z + dz)); break; }
      }
      if (!ok) bad.push(m.partId);
    }
    const needSpawns = P.requireSpawns !== false;
    if (!needSpawns && !spawns.length) add({ id: 'spawn_safe', label: '스폰 자리가 안전한 바닥 위', value: 0, unit: '/0', limit: '스폰이 있으면 전부', pass: true, info: true, parts: [], points: [], detail: '이 프로필은 스폰 자리가 없어도 됩니다' });
    else add({ id: 'spawn_safe', label: '스폰 자리가 안전한 바닥 위', value: spawns.length - bad.length, unit: `/${spawns.length}`, limit: '전부', pass: spawns.length > 0 && bad.length === 0, parts: bad, points: pts, detail: spawns.length ? `캡슐 둘레 9곳을 아래로 재서 걷는 면·스텝 ${P.stepHeight} m 안·위험 재질 아님` : '스폰 자리(spawnPoint)가 없습니다' });
  }

  // 4. falling off really falls: nothing to land on within fallDepth outside the rim, beside ledges, beside bridges (only hazard allowed)
  {
    const probes = []; // [x, yStart, z, what, partId, hazardOk]
    const cr = scene.parts.find((p) => p.part === 'craterRing' && !p.hidden);
    if (cr) {
      const R = cr.params.rimOuterR + cap.radius + 0.3, n = Math.max(12, Math.round((2 * Math.PI * R) / P.fallProbe.outsideRimStep));
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; probes.push([cr.at[0] + Math.cos(a) * R, cr.at[1] + cr.params.rimZ + 0.3, cr.at[2] + Math.sin(a) * R, '림 바깥', cr.id, false]); }
    }
    const off = cap.radius + P.fallProbe.ledgeOffset;
    for (const p of scene.parts) {
      if (p.hidden) continue;
      if (p.part === 'ledge') {
        const a = (p.params.deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
        const at = (along, side) => [p.at[0] + ca * along - sa * side, p.at[2] + sa * along + ca * side];
        const y = p.at[1] + p.params.topZ + 0.3;
        for (let d = p.params.startR + 0.5; d <= p.params.startR + p.params.length; d += 1) for (const side of [-1, 1]) { const [x, z] = at(d, side * (p.params.width / 2 + off)); probes.push([x, y, z, '곶 옆', p.id, false]); }
        for (const side of [-0.5, 0, 0.5]) { const [x, z] = at(p.params.startR + p.params.length + off, side * p.params.width); probes.push([x, y, z, '곶 끝', p.id, false]); }
      }
      if (p.part === 'bridge') {
        const a = (p.yaw * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
        const half = p.params.length / 2;
        for (let d = -half + 1; d <= half - 1; d += 1.5) for (const side of [-1, 1]) {
          const lx = d, lz = side * (p.params.width / 2 + off);
          const x = p.at[0] + ca * lx + sa * lz, z = p.at[2] - sa * lx + ca * lz;
          if (cr && Math.hypot(x - cr.at[0], z - cr.at[2]) > cr.params.lavaR - 0.3) continue; // over the inner slope you land and slide into the lava, by design
          probes.push([x, p.at[1] + p.params.deckZ + 0.3, z, '다리 옆', p.id, true]);
        }
      }
    }
    const fails = [], parts = new Set(), counts = {};
    for (const [x, y, z, what, id, hazardOk] of probes) {
      counts[what] = (counts[what] || 0) + 1;
      // first surface you could actually stand on (steeper than walkable does not catch you; you keep sliding)
      const h = idx.hitsDown(x, y, z, y - P.fallDepth).find((q) => triSlopeDeg(q.tri) <= P.walkableDeg);
      if (!h) continue;
      if (y - 0.3 - h.y <= P.stepHeight && h.piece.role === 'walk') { counts[what]--; continue; } // floor continues here (e.g. a ledge leaves the rim): not an edge
      if (hazardOk && hazard.has(h.piece.mat)) continue;
      fails.push({ what, id, by: h.piece.partId, p: pt(x, h.y, z), drop: r2(y - 0.3 - h.y) });
      parts.add(id); parts.add(h.piece.partId);
    }
    const byWhat = Object.entries(counts).map(([w, n]) => `${w} ${n - fails.filter((f) => f.what === w).length}/${n}`).join(' · ');
    add({ id: 'fall_void', label: `떨어지면 ${P.fallDepth} m 안에 바닥 없음`, value: probes.length - fails.length, unit: `/${probes.length}`, limit: '전부', pass: fails.length === 0, parts: [...parts], points: fails.map((f) => f.p), detail: byWhat + (fails.length ? ` · 걸리는 것: ${[...new Set(fails.map((f) => `${f.what}→${f.by} (${f.drop} m 아래)`))].slice(0, 4).join(', ')}` : '') + ' · 다리 옆(용암 위)은 용암에 떨어지는 것만 허용, 안쪽 경사 위는 미끄러져 용암으로 가므로 제외' });
  }

  // 5. size of the standable area (information: how far apart players can be)
  {
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const pc of pieces) if (pc.role === 'walk' && !hazard.has(pc.mat)) for (let i = 0; i < pc.pos.length; i += 3) { lo = [Math.min(lo[0], pc.pos[i]), Math.min(lo[1], pc.pos[i + 2])]; hi = [Math.max(hi[0], pc.pos[i]), Math.max(hi[1], pc.pos[i + 2])]; }
    const d = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
    add({ id: 'play_size', label: '걷는 면 최대 폭 (참고)', value: r2(d), unit: 'm', limit: `기준 맵 ${P.maxPlayDiameter}`, pass: true, info: true, detail: '판정이 아니라 참고 값입니다 (곶이 있으면 커짐).' });
  }

  // 6. every map asset follows the style rules (triangles, size, grounded, palette, deterministic)
  {
    const ids = Object.keys(scene.assets || {});
    const bad = [], notes = [];
    for (const id of ids) {
      const c = checkAsset(scene.assets[id].gen, scene.assets[id].params, scene.style);
      if (!c.ok) { bad.push(id); notes.push(`${id}: ${c.items.filter((i) => !i.pass).map((i) => `${i.label} ${i.value} (기준 ${i.limit})`).join(', ')}`); }
    }
    const users = scene.parts.filter((p) => p.params && bad.includes(p.params.asset)).map((p) => p.id);
    add({ id: 'assets', label: '에셋이 스타일 규칙에 맞음', value: ids.length - bad.length, unit: `/${ids.length}`, limit: '전부', pass: bad.length === 0, parts: users, detail: bad.length ? notes.join(' · ') : '삼각형·높이·바닥 폭·땅에 붙음·팔레트·같은 시드 같은 모양' });
  }

  // 7. triangle budget (exported pieces only)
  {
    const tris = pieces.filter((pc) => pc.role !== 'ref').reduce((s, pc) => s + pc.pos.length / 9, 0);
    add({ id: 'tris', label: '삼각형 (내보낼 것)', value: tris, unit: '개', limit: `≤ ${P.budget.tris}`, pass: tris <= P.budget.tris });
  }

  // 8. simple colliders (boxes and circles at body height): gaps a body cannot pass, and things you see but walk through.
  //    Information unless the profile says gap.judge (a forest is full of narrow gaps; a street should have none).
  const col = sceneColliders(built, P, idx);
  {
    const body = 2 * cap.radius, gaps = findGaps(col.shapes, body), judge = !!P.gap?.judge;
    const st = col.stats;
    add({ id: 'gaps', label: `몸이 못 지나가는 좁은 틈${judge ? '' : ' (참고)'}`, value: gaps.length, unit: '곳', limit: `틈 ${body} m 이상이거나 막힘`, pass: judge ? gaps.length === 0 : true, ...(judge ? {} : { info: true }), parts: [...new Set(gaps.flatMap((g) => g.parts))], points: gaps.map((g) => g.at), detail: `단순 충돌체 ${st.shapes}개(상자 ${st.boxes}, 원 ${st.circles}) 사이를 잼${gaps.length ? ` · 가장 좁은 틈 ${Math.min(...gaps.map((g) => g.gap))} m` : ''}${st.left ? ` · 상자·원으로 못 나타낸 막는 덩어리 ${st.left}개는 메시 충돌만 있음` : ''}${st.loose ? ` · 모양이 헐거운 것 ${st.loose}개` : ''}` });
    const pt3 = col.passThrough;
    add({ id: 'uncollided', label: '몸 높이에 보이는데 막지 않는 것 (참고)', value: pt3.length, unit: '개', limit: '일부러 그런 것만', pass: true, info: true, parts: [...new Set(pt3.map((q) => q.part))], points: pt3.slice(0, 40).map((q) => [q.at[0], q.y0, q.at[1]]), detail: pt3.length ? '꾸밈(dress) 역할이라 충돌이 없습니다. 덤불처럼 지나가도 되는 것이면 그대로 둡니다.' : '없음' });
  }

  // 9. maps you walk around in (profile.edge.mode 'blocked'): the end of the floor is closed by something you can see
  if (P.edge?.mode === 'blocked') {
    const e = findOpenEdges(built, P, idx, col.shapes);
    add({ id: 'edge_closed', label: '맵 끝이 보이는 것으로 막힘', value: e.closed, unit: `/${e.ends}`, limit: '전부', pass: e.open.length === 0, parts: [...new Set(e.open.map((o) => o.part))], points: e.open.slice(0, 300).map((o) => o.at), detail: `걷는 면이 끝나는 곳 ${e.ends}곳(간격 ${e.step} m)을 몸 높이에서 잼 · 열린 곳 ${e.open.length}${e.seenOnly ? ` (그중 ${e.seenOnly}곳은 꾸밈만 있어 보이지만 지나감)` : ''}${e.open.length ? ' · 열린 곳은 게임이 보이지 않는 벽을 세우거나 플레이어가 밖으로 나갑니다. 담·울타리·절벽·촘촘한 나무처럼 막는 것을 세웁니다' : ''}` });
  }

  const judged = items.filter((i) => !i.info);
  return { profile: P.name, ok: judged.every((i) => i.pass), passed: judged.filter((i) => i.pass).length, total: judged.length, items, ms: globalThis.performance ? +(performance.now() - t0).toFixed(1) : 0, collidableTris: idx.triCount, colliders: col.stats };
}
