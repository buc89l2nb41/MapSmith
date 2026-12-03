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
//   { op: 'look', values: { key: value | null } } screen look (style.js LOOK: light, bloom, fog, sky, lava, sparks); null = style's own
//   { op: 'style', style }                                       look of the whole scene (toon-warm, toon-soft, real, volcanic)
//   { op: 'object', id, k, pos?: [x, z], yaw?, s?, del?, reset? }  hand edit on one scattered object (k = object number);
//                                                       reset: true = that object back to generated, reset: 'all' = every object
// applyOps returns { scene, changes: [text], errors: [text] }. Errors skip that op but keep the others.
import { PARTS } from './parts.js';
import { STYLES, LOOK, normalizeLook, styleOf } from './style.js';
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
      } else if (o.op === 'look') {
        const st = styleOf({ ...scene, look: null });
        const next = { ...(scene.look || {}) };
        for (const [k, v] of Object.entries(o.values || {})) {
          const spec = LOOK[k];
          if (!spec) throw new Error(`없는 화면 효과입니다: ${k}. 있는 것: ${Object.keys(LOOK).join(', ')}`);
          if (!spec.when(st)) throw new Error(`${k}(${spec.label})는 이 스타일(${scene.style})에는 없습니다.`);
          if (v == null) { if (k in next) { delete next[k]; changes.push(`화면 효과: ${spec.group} ${spec.label} 원래대로`); } continue; }
          const clean = normalizeLook({ [k]: v });
          if (!clean) throw new Error(`${k} 값이 맞지 않습니다: ${v}${spec.type === 'color' ? ' (#rrggbb)' : ` (${spec.min}~${spec.max})`}`);
          next[k] = clean[k];
          changes.push(`화면 효과: ${spec.group} ${spec.label} ${scene.look?.[k] ?? spec.get(st)} → ${clean[k]}`);
        }
        if (o.reset === 'all' || o.reset === true) { if (scene.look) changes.push('화면 효과: 모두 원래대로'); delete scene.look; }
        else if (Object.keys(next).length) scene.look = next; else delete scene.look;
      } else if (o.op === 'style') {
        if (!STYLES[o.style]) throw new Error(`없는 스타일입니다: ${o.style}. 있는 스타일: ${Object.entries(STYLES).map(([k, v]) => `${k}(${v.label})`).join(', ')}`);
        if (o.style !== scene.style) { changes.push(`스타일: ${scene.style} → ${o.style}`); scene.style = o.style; }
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
      } else if (o.op === 'view' && o.del) {
        if (!scene.views[o.name]) throw new Error(`없는 각도입니다: ${o.name}`);
        if (Object.keys(scene.views).length < 2) throw new Error('마지막 각도는 지울 수 없습니다.');
        delete scene.views[o.name];
        changes.push(`각도 지움: ${o.name}`);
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
      } else if (o.op === 'object') {
        const p = find(o.id); if (!p) throw new Error(`없는 부품입니다: ${o.id}`);
        if (!PARTS[p.part]?.objects) throw new Error(`${p.id}(${PARTS[p.part]?.label || p.part})는 하나씩 고칠 오브젝트가 없습니다. 흩뿌리기·땅 덮개 부품만 됩니다.`);
        const edits = { ...(p.edits || {}) };
        if (o.reset === 'all') { const n = Object.keys(edits).length; delete p.edits; if (n) changes.push(`${p.id}: 손으로 고친 오브젝트 ${n}개를 모두 원래대로`); continue; }
        const k = Number(o.k); if (!Number.isInteger(k) || k < 0) throw new Error('k(오브젝트 번호, 0부터)가 필요합니다.');
        if (k >= (p.params.count ?? Infinity)) throw new Error(`${p.id}에는 ${k}번 오브젝트가 없습니다 (개수 ${p.params.count}).`);
        const before = edits[k];
        if (o.reset) delete edits[k];
        else if (o.del) edits[k] = { del: true };
        else {
          const e = { ...(before?.del ? {} : before || {}) };
          if (o.pos) e.pos = [Number(o.pos[0]), Number(o.pos[o.pos.length === 3 ? 2 : 1])];
          if (o.yaw !== undefined) e.yaw = Number(o.yaw);
          if (o.s !== undefined) e.s = Number(o.s);
          edits[k] = e;
        }
        p.edits = edits;
        const after = edits[k];
        const say = (e) => (!e ? '생성된 대로' : e.del ? '지움' : [e.pos && `위치 (${e.pos.map((v) => +v.toFixed(2)).join(', ')})`, e.yaw !== undefined && `돌림 ${+e.yaw.toFixed(1)}°`, e.s !== undefined && `크기 ${+e.s.toFixed(2)}배`].filter(Boolean).join(' · '));
        if (JSON.stringify(before) !== JSON.stringify(after)) changes.push(`${p.id} #${k}: ${say(before)} → ${say(after)}`);
      } else throw new Error('모르는 연산입니다. set, move, add, remove, hide, rename, note, view, asset, removeAsset, palette, style, look, object 중 하나입니다.');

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
