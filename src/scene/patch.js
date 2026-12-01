// Scene edits as a list of small operations. Pure JS: the editor server (MCP) and the MakerHub plugin share it.
//   { op: 'set',    id, params: { key: value } }          change part values (clamped to the part's range)
//   { op: 'move',   id, at?: [x,y,z], yaw?: deg }
//   { op: 'add',    part, id?, params?, at?, yaw?, after? } add a part (after = id to insert behind; default end)
//   { op: 'remove', id }
//   { op: 'hide',   id, hidden: true|false }
//   { op: 'rename', id, to }
//   { op: 'note',   text, parts?: [ids] }                  keep a design decision with the map
//   { op: 'view',   name, pos, look, fov? }                add or change a named camera
//   { op: 'asset',  id, gen?, params? }                    add or change a map asset (params merge; gen needed for a new one)
//   { op: 'removeAsset', id }
//   { op: 'palette', colors: { material: '#rrggbb' | null } }  set (or with null, remove) material colour overrides
// applyOps returns { scene, changes: [text], errors: [text] }. Errors skip that op but keep the others.
import { PARTS } from './parts.js';
import { STYLES } from './style.js';
import { normalizeScene, clampParam } from './scene.js';
import { GENERATORS, clampAssetParams, generatorCatalog } from './assets/registry.js';

const fmt = (v) => (typeof v === 'number' ? +v.toFixed(3) : JSON.stringify(v));

export function applyOps(input, ops) {
  const scene = normalizeScene(structuredClone(input));
  const changes = [], errors = [];
  const find = (id) => scene.parts.find((p) => p.id === id);
  for (const [k, o] of (ops || []).entries()) {
    const tag = `#${k + 1} ${o?.op}`;
    try {
      if (!o || typeof o !== 'object') throw new Error('연산은 객체여야 합니다.');
      if (o.op === 'set') {
        const p = find(o.id); if (!p) throw new Error(`없는 부품입니다: ${o.id}`);
        const def = PARTS[p.part];
        for (const [key, v] of Object.entries(o.params || {})) {
          const spec = def.params[key];
          if (!spec) { errors.push(`${tag}: ${p.id}에 ${key} 값이 없습니다. 쓸 수 있는 값: ${Object.keys(def.params).join(', ')}`); continue; }
          const before = p.params[key], after = clampParam(spec, v);
          if (spec.type === 'number' && after !== Number(v)) errors.push(`${tag}: ${p.id}.${key} = ${v}는 범위 ${spec.min}~${spec.max} 밖이라 ${after}로 맞췄습니다.`);
          p.params[key] = after;
          if (before !== after) changes.push(`${p.id}.${key}: ${fmt(before)} → ${fmt(after)}`);
        }
      } else if (o.op === 'move') {
        const p = find(o.id); if (!p) throw new Error(`없는 부품입니다: ${o.id}`);
        if (o.at) { const at = o.at.slice(0, 3).map(Number); changes.push(`${p.id}.at: [${p.at}] → [${at}]`); p.at = at; }
        if (o.yaw !== undefined) { changes.push(`${p.id}.yaw: ${p.yaw} → ${Number(o.yaw)}`); p.yaw = Number(o.yaw); }
      } else if (o.op === 'add') {
        const def = PARTS[o.part]; if (!def) throw new Error(`없는 부품 종류입니다: ${o.part}. 쓸 수 있는 부품: ${Object.keys(PARTS).join(', ')}`);
        let id = String(o.id || `${o.part}_${scene.parts.length + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        while (find(id)) id += '_2';
        const params = {};
        for (const [key, spec] of Object.entries(def.params)) params[key] = clampParam(spec, o.params?.[key]);
        const part = { id, part: o.part, params, at: (o.at || [0, 0, 0]).map(Number), yaw: Number(o.yaw) || 0 };
        const after = o.after ? scene.parts.findIndex((p) => p.id === o.after) : -1;
        if (after >= 0) scene.parts.splice(after + 1, 0, part); else scene.parts.push(part);
        changes.push(`추가: ${id} (${def.label})`);
      } else if (o.op === 'remove') {
        const i = scene.parts.findIndex((p) => p.id === o.id); if (i < 0) throw new Error(`없는 부품입니다: ${o.id}`);
        scene.parts.splice(i, 1); changes.push(`삭제: ${o.id}`);
      } else if (o.op === 'hide') {
        const p = find(o.id); if (!p) throw new Error(`없는 부품입니다: ${o.id}`);
        p.hidden = !!o.hidden; if (!p.hidden) delete p.hidden;
        changes.push(`${o.id}: ${o.hidden ? '숨김' : '보임'}`);
      } else if (o.op === 'rename') {
        const p = find(o.id); if (!p) throw new Error(`없는 부품입니다: ${o.id}`);
        const to = String(o.to).replace(/[^a-zA-Z0-9_-]/g, '_'); if (find(to)) throw new Error(`이미 있는 id입니다: ${to}`);
        for (const n of scene.notes) if (n.parts) n.parts = n.parts.map((x) => (x === p.id ? to : x));
        changes.push(`이름: ${p.id} → ${to}`); p.id = to;
      } else if (o.op === 'palette') {
        const known = STYLES[scene.style].materials;
        scene.palette = { ...(scene.palette || {}) };
        for (const [k, v] of Object.entries(o.colors || {})) {
          if (!known[k]) throw new Error(`스타일에 없는 재질입니다: ${k}. 있는 재질: ${Object.keys(known).join(', ')}`);
          if (v == null) { delete scene.palette[k]; changes.push(`색: ${k} 원래대로`); continue; }
          if (!/^#[0-9a-fA-F]{6}$/.test(String(v))) throw new Error(`색은 #rrggbb 형식입니다: ${k}=${v}`);
          scene.palette[k] = String(v).toLowerCase();
          changes.push(`색: ${k} ${known[k].color} → ${scene.palette[k]}`);
        }
      } else if (o.op === 'note') {
        if (!o.text) throw new Error('note에는 text가 필요합니다.');
        scene.notes.push(o.parts ? { text: String(o.text), parts: o.parts } : { text: String(o.text) });
        changes.push(`결정 기록: ${o.text}`);
      } else if (o.op === 'view') {
        if (!o.name || !o.pos || !o.look) throw new Error('view에는 name, pos, look이 필요합니다.');
        scene.views[o.name] = { pos: o.pos.map(Number), look: o.look.map(Number), fov: Number(o.fov) || 40 };
        changes.push(`각도: ${o.name}`);
      } else if (o.op === 'asset') {
        const id = String(o.id || '').replace(/[^a-zA-Z0-9_-]/g, '_'); if (!id) throw new Error('asset에는 id가 필요합니다.');
        const cur = scene.assets[id];
        const genName = o.gen || cur?.gen; const gen = GENERATORS.get(genName);
        if (!gen) throw new Error(`없는 생성기입니다: ${genName}. 쓸 수 있는 생성기: ${[...GENERATORS.keys()].join(', ')}`);
        const merged = { ...(cur && cur.gen === genName ? cur.params : {}), ...(o.params || {}) };
        for (const [k, v] of Object.entries(o.params || {})) {
          const sp = gen.params[k];
          if (!sp) { errors.push(`${tag}: ${genName}에 ${k} 값이 없습니다. 쓸 수 있는 값: ${Object.keys(gen.params).join(', ')}`); delete merged[k]; continue; }
          if (Number(v) < sp.min || Number(v) > sp.max) errors.push(`${tag}: ${id}.${k} = ${v}는 범위 ${sp.min}~${sp.max} 밖이라 잘라 냈습니다.`);
        }
        const next = { gen: genName, params: clampAssetParams(gen, merged) };
        if (!cur) changes.push(`에셋 추가: ${id} (${gen.label})`);
        else for (const k of Object.keys(next.params)) if (next.params[k] !== cur.params[k]) changes.push(`에셋 ${id}.${k}: ${fmt(cur.params[k])} → ${fmt(next.params[k])}`);
        if (cur && cur.gen !== genName) changes.push(`에셋 ${id}: 생성기 ${cur.gen} → ${genName}`);
        scene.assets[id] = next;
      } else if (o.op === 'removeAsset') {
        if (!scene.assets[o.id]) throw new Error(`없는 에셋입니다: ${o.id}`);
        const users = scene.parts.filter((p) => Object.values(p.params || {}).includes(o.id)).map((p) => p.id);
        if (users.length) throw new Error(`쓰는 부품이 있어 지울 수 없습니다: ${users.join(', ')}`);
        delete scene.assets[o.id]; changes.push(`에셋 삭제: ${o.id}`);
      } else throw new Error('모르는 연산입니다. set, move, add, remove, hide, rename, note, view, asset, removeAsset 중 하나입니다.');

    } catch (e) {
      errors.push(`${tag}: ${e.message}`);
    }
  }
  return { scene: normalizeScene(scene), changes, errors };
}

// Part catalogue for agents: what exists and the ranges of each value.
export function partCatalog() {
  return {
    parts: Object.fromEntries(Object.entries(PARTS).map(([k, d]) => [k, { label: d.label, desc: d.desc, params: d.params, ...(d.source ? { source: d.source } : {}) }])),
    generators: generatorCatalog(),
  };
}
