// Scene editor: parts list, pick in 3D, sliders per part, named views, notes, live sync with the server (MCP edits show up here).
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { applyOps } from '../scene/patch.js';
import { buildScene, normalizeScene } from '../scene/scene.js';
import { PARTS } from '../scene/parts.js';
import { STYLES, lookTable } from '../scene/style.js';
import { createSceneView } from '../scene/view.js';
import { runSceneChecks } from '../scene/checks.js';
import { GENERATORS, checkGeneratorSource, registerGenerator, checkAsset } from '../scene/assets/registry.js';
import { registerPart, checkPartSource } from '../scene/partgen.js';

const $ = (id) => document.getElementById(id);
const S = { scene: null, built: null, selected: null, obj: null, mode: 'move', lift: false, version: 0, profile: null, checks: null, file: null };
const profiles = {};
async function loadProfile(name) {
  if (!name) return null;
  if (!profiles[name]) profiles[name] = await fetch(`/profiles/${name}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return profiles[name];
}
const LITE = matchMedia('(pointer: coarse)').matches;
const view = createSceneView($('view'), { lite: LITE });
const controls = new OrbitControls(view.camera, view.renderer.domElement);
controls.enableDamping = true;
// hand editing: arrows to move, a ring to turn (parts and single scattered objects)
const touch = matchMedia('(pointer: coarse)').matches;
const gizmo = new TransformControls(view.camera, view.renderer.domElement);
gizmo.setSize(touch ? 1.5 : 1);
gizmo.setTranslationSnap(0.1);
gizmo.setRotationSnap(Math.PI / 72); // 2.5 degrees
view.scene.add(gizmo.getHelper());
gizmo.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value; if (!e.value) commitDrag(); });
gizmo.addEventListener('objectChange', dragMove);

function layout() { const r = $('view').getBoundingClientRect(); view.resize(r.width, r.height); }
addEventListener('resize', layout);

function rebuild(push = false) {
  S.built = buildScene(S.scene);
  S.scene = S.built.scene;
  view.load(S.showcase && S.scene.assets[S.showcase]
    ? buildScene({ ...S.scene, parts: [{ id: 'showcase', part: 'assetShowcase', params: { asset: S.showcase, variants: 5, gap: (S.showcaseGap = showcaseGap(S.showcase)) } }] })
    : S.built);
  if (S.selected && !S.obj) view.highlight(S.selected);
  if (S.obj && !objectOf(S.obj)) S.obj = null; // deleted or gone
  syncGizmo();
  renderLists();
  renderAssets();
  renderLook();
  scheduleChecks();
  document.body.dataset.hash = S.built.hash;
  document.body.dataset.ready = String(++S.version);
  if (push) { clearTimeout(rebuild.t); rebuild.t = setTimeout(() => fetch('/api/scene', { method: 'POST', body: JSON.stringify({ scene: S.scene, source: 'editor' }) }).catch(() => {}), 200); }
}

let checkTimer = 0;
function scheduleChecks() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    const prof = await loadProfile(S.scene.profile);
    if (!prof) { $('checks').innerHTML = '<div class="desc">게임 프로필이 없습니다 (장면의 profile 칸).</div>'; view.problems(); return; }
    const built = S.built;
    S.checks = runSceneChecks(S.scene, prof, built);
    if (built !== S.built) return; // rebuilt meanwhile
    const c = S.checks;
    $('checkTitle').textContent = `검사 · ${prof.label || prof.name}`;
    $('checks').innerHTML = `<div id="score" class="${c.ok ? 'ok' : 'bad'}">${c.passed} / ${c.total} 통과</div>` + c.items.map((i) => `
      <div class="ck ${i.info ? 'info' : i.pass ? 'ok' : 'bad'}"><div class="h"><span><span class="m">${i.info ? '·' : i.pass ? '✓' : '✗'}</span> ${i.label}</span><span class="v">${typeof i.value === 'number' ? i.value.toLocaleString() : i.value}${i.unit}</span></div>
      <div class="d">기준 ${i.limit}${i.detail ? ' · ' + i.detail : ''}</div></div>`).join('') + `<div class="desc">검사 ${c.ms} ms</div>`;
    view.problems([...new Set(c.items.filter((i) => !i.pass).flatMap((i) => i.parts))], c.items.filter((i) => !i.pass).flatMap((i) => i.points));
    document.body.dataset.checks = `${c.passed}/${c.total}`;
  }, 150);
}

function renderLists() {
  const st = S.built.stats;
  $('sceneName').textContent = `${S.scene.name} · 시드 ${S.scene.seed}`;
  const ss = $('styleSel');
  if (ss && ss.value !== S.scene.style) { if (!ss.options.length) ss.innerHTML = Object.entries(STYLES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join(''); ss.value = S.scene.style; }
  $('parts').innerHTML = S.scene.parts.map((p) => `<div class="part ${p.id === S.selected ? 'sel' : ''} ${p.hidden ? 'hidden' : ''}" data-id="${p.id}"><span>${p.id}</span><span class="k">${PARTS[p.part]?.label || p.part} · ${(st.perPart[p.id]?.tris || 0).toLocaleString()}△</span></div>`).join('');
  const roles = { walk: '걷는 면', solid: '막는 면', dress: '꾸미기', ref: '크기 기준' };
  $('stats').innerHTML = [
    ['부품', st.parts], ['메시 조각', st.pieces], ['삼각형 (전체)', st.tris.toLocaleString()],
    ...Object.entries(st.trisByRole).map(([k, v]) => [`  ${roles[k] || k}`, v.toLocaleString()]),
    ['짓기', `${st.buildMs} ms`], ['해시', S.built.hash], ['자리 표시', S.built.markers.length],
  ].map(([a, b]) => `<div class="stat"><span>${a}</span><span>${b}</span></div>`).join('');
  $('notes').innerHTML = S.scene.notes.map((n, k) => `<div class="note" data-k="${k}">${n.text}</div>`).join('') || '<div class="desc">아직 없습니다.</div>';
  $('info').textContent = `${S.scene.name} · 삼각형 ${st.tris.toLocaleString()} · 짓기 ${st.buildMs} ms · 해시 ${S.built.hash}`;
  renderParams();
}

function renderAssets() {
  const ids = Object.keys(S.scene.assets);
  $('assets').innerHTML = ids.length ? ids.map((id) => {
    const a = S.scene.assets[id], g = GENERATORS.get(a.gen), c = g ? checkAsset(a.gen, a.params, S.scene.style) : { ok: false, stats: null };
    const used = S.scene.parts.filter((p) => p.params?.asset === id).length;
    return `<div class="part ${id === S.selAsset ? 'sel' : ''}" data-asset="${id}"><span>${c.ok ? '✓' : '✗'} ${id}</span><span class="k">${g ? g.label : a.gen} · ${c.stats ? c.stats.tris[1] : '?'}△ · 쓰는 부품 ${used}</span></div>`;
  }).join('') : '<div class="desc">아직 없습니다.</div>';
  const id = S.selAsset, a = S.scene.assets[id], g = a && GENERATORS.get(a.gen);
  if (!g) { $('assetParams').innerHTML = ''; return; }
  const c = checkAsset(a.gen, a.params, S.scene.style);
  $('assetParams').innerHTML = `<div class="desc">${g.label} (${g.category}) — ${g.desc}${g.source !== 'builtin' ? ` · ${g.source}` : ''}</div>` +
    Object.entries(g.params).map(([k, sp]) => `<div class="row"><label>${sp.label}</label><output>${a.params[k]}${sp.unit ? ' ' + sp.unit : ''}</output><input type="range" data-ak="${k}" min="${sp.min}" max="${sp.max}" step="${sp.step}" value="${a.params[k]}" /></div>`).join('') +
    `<div class="desc">${c.items.map((i) => `${i.pass ? '✓' : '✗'} ${i.label} ${i.value}`).join(' · ')}</div>` +
    `<div style="display:flex;gap:6px;margin-top:6px"><button id="showcase">${S.showcase ? '장면으로 돌아가기' : '에셋만 보기 (모양 5가지)'}</button></div>`;
  for (const el of $('assetParams').querySelectorAll('input')) el.addEventListener('input', () => {
    a.params[el.dataset.ak] = Number(el.value);
    el.parentElement.querySelector('output').textContent = `${el.value}${g.params[el.dataset.ak].unit ? ' ' + g.params[el.dataset.ak].unit : ''}`;
    rebuild(true);
  });
  $('showcase').onclick = () => { S.showcase = S.showcase ? null : id; rebuild(); if (S.showcase) showcaseView(); else setView(Object.keys(S.scene.views)[0]); };
}
function showcaseGap(id) {
  const a = S.scene.assets[id], g = a && GENERATORS.get(a.gen);
  if (!g) return 4;
  const st = checkAsset(a.gen, a.params, S.scene.style, { seeds: [1, 2] }).stats;
  return Math.max(1, (st ? Math.max(st.height[1] * 0.6, 1) : 2) * 1.6);
}
function showcaseView() {
  // fit the camera to the asset: 5 variants in a row, gap from its footprint
  const a = S.scene.assets[S.showcase], st = a && GENERATORS.get(a.gen) ? checkAsset(a.gen, a.params, S.scene.style).stats : null;
  const H = st ? st.height[1] : 3, gap = S.showcaseGap || 4;
  const span = Math.max(H, gap * 5);
  const v = { pos: [0, H * 0.75 + span * 0.12, span * 0.95 + H], look: [0, H * 0.45, 0], fov: 45 };
  view.setView(v); controls.target.set(...v.look); controls.update();
}

function renderParams() {
  if (S.obj) return renderObject();
  const p = S.scene.parts.find((q) => q.id === S.selected);
  if (!p) { $('selTitle').textContent = '고른 부품'; $('params').innerHTML = '<div class="desc">화면이나 목록에서 부품을 누르면 값을 바꿀 수 있습니다. 나무·바위 하나를 누르면 그것만 옮기거나 지울 수 있습니다.</div>'; return; }
  const def = PARTS[p.part];
  $('selTitle').textContent = `고른 부품 · ${p.id}`;
  const rows = Object.entries(def.params).map(([k, sp]) => {
    const v = p.params[k];
    if (sp.type === 'bool') return `<div class="row"><label><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}/> ${sp.label}</label><output></output></div>`;
    if (sp.type === 'asset') return `<div class="row"><label>${sp.label}</label><output></output><select data-k="${k}" style="grid-column:1/3">${Object.keys(S.scene.assets).map((id) => `<option ${id === v ? 'selected' : ''}>${id}</option>`).join('')}</select></div>`;
    if (sp.type === 'enum') return `<div class="row"><label>${sp.label}</label><output></output><select data-k="${k}" style="grid-column:1/3">${sp.options.map((o) => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
    if (sp.type === 'part') return `<div class="row"><label>${sp.label}</label><output></output><select data-k="${k}" style="grid-column:1/3"><option value="">(없음)</option>${S.scene.parts.filter((q) => q.id !== p.id).map((q) => `<option ${q.id === v ? 'selected' : ''}>${q.id}</option>`).join('')}</select></div>`;
    return `<div class="row"><label>${sp.label}</label><output>${v}${sp.unit ? ' ' + sp.unit : ''}</output><input type="range" data-k="${k}" min="${sp.min}" max="${sp.max}" step="${sp.step}" value="${v}" /></div>`;
  }).join('');
  const nEd = Object.keys(p.edits || {}).length;
  const place = `<div class="row xyz"><label>위치 x · y · z (m), 돌림 (°)</label><output></output>${['x', 'y', 'z'].map((a, i) => `<input type="number" step="0.1" data-at="${i}" value="${+p.at[i].toFixed(2)}" />`).join('')}<input type="number" step="1" data-yaw="1" value="${+p.yaw.toFixed(1)}" /></div>`;
  const objs = def.objects ? `<div class="desc">오브젝트 ${(S.built.objects[p.id] || []).length}개 · 손으로 고친 것 ${nEd}개${nEd ? ' <button id="resetAll">모두 원래대로</button>' : ''}<br>화면에서 하나를 누르면 그것만 옮기기·돌리기·크기·지우기를 합니다.</div>` : '';
  $('params').innerHTML = `<div class="desc">${def.desc}</div>${place}${objs}${rows}<div style="margin-top:8px;display:flex;gap:6px"><button id="toggleHide">${p.hidden ? '보이기' : '숨기기'}</button></div>`;
  for (const el of $('params').querySelectorAll('input[data-at],input[data-yaw]')) el.addEventListener('change', () => {
    const at = [...$('params').querySelectorAll('input[data-at]')].map((x) => Number(x.value) || 0), yaw = Number($('params').querySelector('input[data-yaw]').value) || 0;
    apply([{ op: 'move', id: p.id, at, yaw }]);
  });
  if ($('resetAll')) $('resetAll').onclick = () => apply([{ op: 'object', id: p.id, reset: 'all' }]);
  for (const el of $('params').querySelectorAll('select')) el.addEventListener('change', () => { p.params[el.dataset.k] = el.value; rebuild(true); });
  for (const el of $('params').querySelectorAll('input[data-k]')) {
    const k = el.dataset.k;
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      p.params[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
      if (el.type !== 'checkbox') el.parentElement.querySelector('output').textContent = `${el.value}${def.params[k].unit ? ' ' + def.params[k].unit : ''}`;
      rebuild(true);
    });
  }
  $('toggleHide').onclick = () => { p.hidden = !p.hidden; rebuild(true); };
}

function select(id, share = true) {
  S.selected = id; S.obj = null; view.highlight(id); syncGizmo(); renderLists(); if (id) showSel();
  if (share && !new URLSearchParams(location.search).get('clean')) fetch('/api/scene/select', { method: 'POST', body: JSON.stringify({ id, source: 'editor' }) }).catch(() => {});
}
$('assets').addEventListener('click', (e) => { const d = e.target.closest('.part'); if (d) { S.selAsset = d.dataset.asset; renderAssets(); } });
$('parts').addEventListener('click', (e) => { const d = e.target.closest('.part'); if (d) select(d.dataset.id); });
$('notes').addEventListener('click', (e) => { const d = e.target.closest('.note'); if (!d) return; const n = S.scene.notes[d.dataset.k]; if (n.parts?.[0]) select(n.parts[0]); });
{
  let down = null;
  view.renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  view.renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const r = view.renderer.domElement.getBoundingClientRect();
    if (gizmo.dragging || gizmo.axis) return; // a tap on the handles
    const hit = view.pickHit(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    if (!hit) { select(null); return; }
    const part = S.scene.parts.find((q) => q.id === hit.partId);
    if (hit.k != null && PARTS[part?.part]?.objects) selectObject(hit.partId, hit.k);
    else select(hit.partId);
  });
}
function setView(name) {
  const v = S.scene.views[name];
  if (!v) return;
  view.setView(v); controls.target.set(...v.look); controls.update();
  for (const b of $('views').children) b.classList.toggle('on', b.dataset.v === name);
}
const VIEW_LABEL = { hero: '전체', play: '게임 카메라', edge: '절벽', top: '위에서' };
function renderViews() { $('views').innerHTML = Object.keys(S.scene.views).map((k) => `<button data-v="${k}">${VIEW_LABEL[k] || k}</button>`).join(''); }
$('views').addEventListener('click', (e) => { const v = e.target.dataset.v; if (v) setView(v); });
$('save').onclick = async () => { const r = await (await fetch('/api/scene/save', { method: 'POST', body: JSON.stringify({}) })).json(); $('msg').textContent = r.error || `저장했습니다: ${r.file}`; if (r.file) { S.file = r.file; $('save').textContent = `저장 (${r.file})`; } };

function loop() { requestAnimationFrame(loop); controls.update(); view.setFocus(controls.target); view.render(); }

// ---------- hand editing ----------
const objectOf = (o) => o && (S.built?.objects[o.partId] || []).find((x) => x.k === o.k);
const partOf = (id) => S.scene.parts.find((q) => q.id === id);
function selectObject(partId, k) {
  S.selected = partId; S.obj = { partId, k }; view.highlight(null); syncGizmo(); renderLists(); // only the lifted object gets the yellow outline
  showSel();
  if (!new URLSearchParams(location.search).get('clean')) fetch('/api/scene/select', { method: 'POST', body: JSON.stringify({ id: partId, source: 'editor' }) }).catch(() => {});
}
let drag = null;
function syncGizmo() {
  gizmo.detach(); view.drop(); view.mark(null); drag = null;
  if (S.showcase || S.mode === 'look' || !S.built) return renderTools();
  if (S.obj) {
    const o = objectOf(S.obj); if (!o) return renderTools();
    const pivot = view.lift(S.obj.partId, S.obj.k, o.pos);
    const g0 = view.groundAt(o.pos[0], o.pos[2]);
    drag = { kind: 'object', pivot, o, g0 };
    view.mark(o.pos, Math.max(0.6, o.s));
  } else if (S.selected && partOf(S.selected) && !partOf(S.selected).hidden) {
    const p = partOf(S.selected);
    const pivot = view.partPivot(p.id); if (!pivot) return renderTools();
    drag = { kind: 'part', pivot, p, c: pivot.position.toArray() };
  } else return renderTools();
  gizmo.setMode(S.mode === 'turn' ? 'rotate' : 'translate');
  gizmo.setSpace('world');
  gizmo.showX = S.mode !== 'turn'; gizmo.showZ = S.mode !== 'turn'; gizmo.showY = S.mode === 'turn' || (S.lift && drag.kind === 'part');
  gizmo.attach(drag.pivot);
  renderTools();
}
function dragMove() {
  if (!drag) return;
  const pv = drag.pivot;
  if (drag.kind === 'object' && S.mode !== 'turn') { // stay on the ground
    const g = view.groundAt(pv.position.x, pv.position.z);
    pv.position.y = drag.o.pos[1] + ((g ?? drag.g0 ?? 0) - (drag.g0 ?? g ?? 0));
    view.mark([pv.position.x, pv.position.y, pv.position.z], Math.max(0.6, drag.o.s));
  }
  $('msg').textContent = S.mode === 'turn' ? `돌림 ${deg(pv.rotation.y)}°` : `위치 ${pv.position.x.toFixed(1)}, ${pv.position.z.toFixed(1)}`;
}
const deg = (r) => +(((((r * 180) / Math.PI) % 360) + 360) % 360).toFixed(1);
function commitDrag() {
  if (!drag) return;
  const pv = drag.pivot, r2 = (v) => +v.toFixed(2);
  if (drag.kind === 'object') {
    const o = drag.o;
    if (S.mode === 'turn') apply([{ op: 'object', id: S.obj.partId, k: o.k, yaw: o.yaw + deg(pv.rotation.y) }]);
    else apply([{ op: 'object', id: S.obj.partId, k: o.k, pos: [r2(pv.position.x), r2(pv.position.z)] }]);
  } else {
    // pivot moved by t and turned by r around its start c: new at = c + t + R(r)(at - c), new yaw = yaw + r
    const p = drag.p, c = drag.c, r = pv.rotation.y, cs = Math.cos(r), sn = Math.sin(r);
    const dx = p.at[0] - c[0], dz = p.at[2] - c[2];
    const at = [r2(pv.position.x + cs * dx + sn * dz), r2(p.at[1] + pv.position.y - c[1]), r2(pv.position.z - sn * dx + cs * dz)];
    const yaw = +((((p.yaw + (r * 180) / Math.PI) % 360) + 540) % 360 - 180).toFixed(1);
    const op = { op: 'move', id: p.id };
    if (at.some((v, i) => Math.abs(v - p.at[i]) > 1e-3)) op.at = at;
    if (Math.abs(yaw - p.yaw) > 0.05) op.yaw = yaw;
    if (op.at || op.yaw !== undefined) apply([op]); else syncGizmo();
  }
}
// apply ops here (instant) and on the server (history for undo, other screens, the agent's files)
// screen look ("화면 효과"): light, bloom, fog, sky, lava, sparks. Dragging previews in the view only;
// letting go sends one 'look' op (undoable, saved with the scene). Values that apply depend on the style.
let lookKey = '';
function renderLook() {
  const t = lookTable(S.scene), key = JSON.stringify([S.scene.style, S.scene.look || {}]);
  const n = Object.values(t).filter((x) => x.changed).length;
  $('lookCount').textContent = n ? `· 바꾼 것 ${n}개` : '';
  if (key === lookKey) return;
  lookKey = key;
  let html = '', group = '';
  for (const [k, x] of Object.entries(t)) {
    if (k === 'ao' && LITE) continue; // phones draw without ambient occlusion
    if (x.group !== group) { group = x.group; html += `<h3>${group}</h3>`; }
    const reset = x.changed ? `<button class="r" data-reset="${k}" title="스타일 값 ${x.base}">↺</button>` : '';
    html += x.type === 'color'
      ? `<div class="row ${x.changed ? 'changed' : ''}"><label>${x.label} ${reset}</label><input type="color" data-k="${k}" value="${x.value}"></div>`
      : `<div class="row ${x.changed ? 'changed' : ''}"><label>${x.label} ${reset}</label><output>${x.value}</output><input type="range" data-k="${k}" min="${x.min}" max="${x.max}" step="${x.step}" value="${x.value}"></div>`;
  }
  html += `<div style="margin-top:8px"><button id="lookReset" ${n ? '' : 'disabled'}>화면 효과 모두 원래대로</button></div>`;
  $('look').innerHTML = html;
}
let lookPreview = null;
$('look').addEventListener('input', (e) => {
  const k = e.target.dataset.k; if (!k) return;
  const v = e.target.type === 'range' ? Number(e.target.value) : e.target.value;
  const out = e.target.parentElement.querySelector('output'); if (out) out.textContent = v;
  lookPreview = { ...(S.scene.look || {}), [k]: v };
  requestAnimationFrame(() => { if (lookPreview) view.load({ ...S.built, scene: { ...S.built.scene, look: lookPreview } }); });
});
$('look').addEventListener('change', (e) => {
  const k = e.target.dataset.k; if (!k) return;
  lookPreview = null;
  apply([{ op: 'look', values: { [k]: e.target.type === 'range' ? Number(e.target.value) : e.target.value } }]);
});
$('look').addEventListener('click', (e) => {
  if (e.target.dataset.reset) apply([{ op: 'look', values: { [e.target.dataset.reset]: null } }]);
  else if (e.target.id === 'lookReset') apply([{ op: 'look', reset: 'all' }]);
});

// look of the whole scene (toon / volcanic ...): one op, undoable like the others
$('styleSel')?.addEventListener('change', (e) => apply([{ op: 'style', style: e.target.value }]));

function apply(ops) {
  const r = applyOps(S.scene, ops);
  if (r.errors.length) $('msg').textContent = r.errors.join(' / ');
  if (!r.changes.length) { syncGizmo(); return; }
  S.scene = r.scene;
  rebuild();
  $('msg').textContent = r.changes.join(' · ');
  fetch('/api/scene/patch', { method: 'POST', body: JSON.stringify({ ops, source: 'editor', select: S.selected }) }).catch(() => {});
}
// phone: when the sheet is open, show the picked thing's values
const showSel = () => { if ($('left').classList.contains('open')) $('selTitle').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
function renderObject() {
  const o = objectOf(S.obj), p = partOf(S.obj.partId);
  $('selTitle').textContent = `고른 오브젝트 · ${p.id} #${S.obj.k}`;
  if (!o) { $('params').innerHTML = ''; return; }
  $('params').innerHTML = `<div class="desc">${o.asset} (모양 ${o.variant}) · 위치 ${o.pos.map((v) => v.toFixed(1)).join(', ')}${o.edited ? ' · <b>손으로 고침</b>' : ''}</div>
    <div class="row"><label>돌림</label><output>${o.yaw}°</output><input type="range" id="oYaw" min="0" max="360" step="1" value="${o.yaw}" /></div>
    <div class="row"><label>크기</label><output>${o.s}배</output><input type="range" id="oS" min="0.2" max="5" step="0.05" value="${o.s}" /></div>
    <div class="btns"><button id="oDel">지우기</button>${o.edited ? '<button id="oReset">원래대로</button>' : ''}<button id="oPart">부품 전체 고르기</button></div>
    <div class="desc">끌어서 옮기면 땅 높이에 맞춰 섭니다. 이 고침은 장면 파일의 ${p.id}.edits에 남고, 굽기에도 그대로 들어갑니다.</div>`;
  const live = (id, f) => { const el = $(id); el.addEventListener('input', () => { el.parentElement.querySelector('output').textContent = f(el.value); }); };
  live('oYaw', (v) => `${v}°`); live('oS', (v) => `${v}배`);
  $('oYaw').addEventListener('change', () => apply([{ op: 'object', id: p.id, k: o.k, yaw: Number($('oYaw').value) }]));
  $('oS').addEventListener('change', () => apply([{ op: 'object', id: p.id, k: o.k, s: Number($('oS').value) }]));
  $('oDel').onclick = () => { const k = o.k; S.obj = null; apply([{ op: 'object', id: p.id, k, del: true }]); };
  if ($('oReset')) $('oReset').onclick = () => apply([{ op: 'object', id: p.id, k: o.k, reset: true }]);
  $('oPart').onclick = () => select(p.id);
}
function renderTools() {
  const what = S.obj ? `${S.obj.partId} #${S.obj.k}` : S.selected || '';
  $('tools').innerHTML = `<button data-m="look" class="${S.mode === 'look' ? 'on' : ''}">보기</button><button data-m="move" class="${S.mode === 'move' ? 'on' : ''}">옮기기</button><button data-m="turn" class="${S.mode === 'turn' ? 'on' : ''}">돌리기</button>`
    + `<button data-a="lift" class="${S.lift ? 'on' : ''}" title="부품을 위아래로도 옮김">높이</button><button data-a="undo">되돌리기</button>`
    + (S.obj ? '<button data-a="del">지우기</button>' : '') + (what ? `<span class="what">${what}</span>` : '');
}
$('tools').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.m) { S.mode = b.dataset.m; syncGizmo(); }
  if (b.dataset.a === 'lift') { S.lift = !S.lift; syncGizmo(); }
  if (b.dataset.a === 'undo') undo();
  if (b.dataset.a === 'del' && S.obj) { const { partId, k } = S.obj; S.obj = null; apply([{ op: 'object', id: partId, k, del: true }]); }
});
async function undo() { const r = await fetch('/api/scene/undo', { method: 'POST', body: '{}' }).then((x) => x.json()).catch(() => null); $('msg').textContent = r?.undone ? '되돌렸습니다.' : r?.message || '되돌리지 못했습니다.'; }
addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if (e.key === 'w' || e.key === 'W') { S.mode = 'move'; syncGizmo(); }
  if (e.key === 'e' || e.key === 'E') { S.mode = 'turn'; syncGizmo(); }
  if (e.key === 'q' || e.key === 'Q') { S.mode = 'look'; syncGizmo(); }
  if (e.key === 'Escape') select(null);
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.obj) { const { partId, k } = S.obj; S.obj = null; apply([{ op: 'object', id: partId, k, del: true }]); }
});
// phone: panels become a bottom sheet with tabs
$('tabs').addEventListener('click', (e) => {
  const t = e.target.closest('button')?.dataset.t; if (!t) return;
  const opening = !$(t).classList.contains('open');
  for (const id of ['left', 'right']) $(id).classList.toggle('open', id === t && opening);
  for (const b of $('tabs').children) b.classList.toggle('on', $(b.dataset.t).classList.contains('open'));
  if (t === 'left' && opening && (S.obj || S.selected)) $('selTitle').scrollIntoView({ block: 'start' }); // show the picked thing first
  document.body.classList.toggle('sheet', opening); layout();
});

// brief panel (M8): steps, the next confirmation and what is still missing, decisions and rejected ideas
const STAGE_ORDER = ['concept', 'blockout', 'refine', 'bake', 'done'];
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function loadBrief() {
  const r = await fetch(`/api/brief?name=${encodeURIComponent(S.scene.name)}`);
  if (!r.ok) { $('brief').innerHTML = '<div class="desc">이 장면에는 브리프가 없습니다. 에이전트가 brief_start로 시작합니다.</div>'; return; }
  const { brief: b, guide: g } = await r.json();
  const at = STAGE_ORDER.indexOf(b.stage);
  const titles = { concept: '① 컨셉 듣기', blockout: '② 블록아웃', refine: '③ 장면 다듬기', bake: '④ 굽기·묶음', done: '끝' };
  const gateAfter = { blockout: ['concept', '확정 A: 컨셉'], refine: ['bake', '확정 B: 굽기'] };
  let html = '';
  for (const [k, id] of STAGE_ORDER.entries()) {
    html += `<div class="stg ${k < at ? 'past' : k === at ? 'now' : ''}">${titles[id]}</div>`;
    const ga = gateAfter[id];
    if (ga) {
      const done = b.gates[ga[0]];
      html += `<div class="gate ${done ? 'ok' : ''}">${done ? '✓' : '◇'} ${ga[1]}${done ? ` — "${esc(done.quote)}"` : ''}</div>`;
    }
  }
  const todo = g.todo.filter((t) => !t.done).slice(0, 3);
  if (todo.length) html += `<div class="desc" style="margin-top:6px">할 일: ${todo.map((t) => esc(t.text)).join(' · ')}</div>`;
  if (g.gate && !g.gate.ready) html += `<div class="desc">${esc(g.gate.label)} 전에: ${g.gate.missing.map(esc).join(' · ')}</div>`;
  for (const d of b.decisions.slice(-4)) html += `<div class="bnote">✔ ${esc(d.text)}${d.why ? ` <span class="why">— ${esc(d.why)}</span>` : ''}</div>`;
  for (const d of b.rejected.slice(-3)) html += `<div class="bnote">✘ ${esc(d.text)}${d.why ? ` <span class="why">— ${esc(d.why)}</span>` : ''}</div>`;
  $('brief').innerHTML = html;
}
// "여기 없는 것 만들기": text goes to the server, Claude on this PC builds it into the open scene (server/ask.mjs)
let askAt = 0;
function renderAsk(a) {
  if (!a) return;
  askAt = Date.now() - (a.seconds || 0) * 1000;
  const mins = () => { const s = Math.round((Date.now() - askAt) / 1000); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`; };
  $('askLog').innerHTML = a.messages.map((m) => `<div class="${m.who}">${esc(m.text)}</div>`).join('')
    + (a.running ? `<div class="now">${esc(a.doing)}… <span id="askSec">${mins()}</span></div>` : a.error ? `<div class="err">${esc(a.error)}</div>` : '');
  $('askLog').scrollTop = 1e6;
  clearInterval(renderAsk.t);
  if (a.running) renderAsk.t = setInterval(() => { if ($('askSec')) $('askSec').textContent = mins(); }, 1000);
  $('askText').placeholder = a.messages.length ? '이어서 말하기: 더 크게, 색을 파랗게…' : '예: 가운데에 부서진 배를 놓아줘\n예: 4명이 서로 밀어내는 얼어붙은 호수 맵';
  $('askGo').disabled = a.running || !a.available;
  $('mapSel').disabled = a.running;
  $('askStop').hidden = !a.running;
  $('askRevert').hidden = !a.canRevert;
  $('askHint').textContent = a.available ? '이 PC에 로그인된 Claude가 만들고, Claude 사용량을 씁니다.' : '이 PC에서 Claude를 찾지 못했습니다. Claude 데스크톱 앱이나 Claude Code를 설치하고 로그인해 주세요.';
}
const askPost = async (p, b = {}) => {
  const r = await fetch(`/api/ask${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((x) => x.json()).catch(() => ({ error: 'MapSmith 서버에 연결하지 못했습니다.' }));
  if (r.error && !r.messages) { $('askHint').textContent = r.error; return false; }
  renderAsk(r);
  return true;
};
$('askGo').onclick = async () => {
  const text = $('askText').value.trim();
  if (!text) { $('askHint').textContent = '무엇을 만들지 적어 주세요.'; $('askText').focus(); return; }
  $('askGo').disabled = true;
  if (await askPost('', { text, newMap: document.querySelector('[name=askWhere]:checked').value === 'new' })) {
    $('askText').value = '';
    document.querySelector('[name=askWhere][value=here]').checked = true; // follow-ups go to the map that was just made
  } else $('askGo').disabled = false;
};
$('askText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('askGo').disabled) $('askGo').click(); });
$('askStop').onclick = () => askPost('/stop');
$('askRevert').onclick = () => askPost('/revert');

// map picker: the files in scenes/
async function loadMaps() {
  const r = await fetch('/api/scenes').then((x) => x.json()).catch(() => null);
  if (!r) return;
  const open = S.scene.name, list = r.scenes.some((m) => m.name === open) ? r.scenes : [...r.scenes, { name: open, title: S.scene.title || open, file: '' }];
  $('mapSel').innerHTML = list.map((m) => `<option value="${esc(m.file)}" ${m.name === open ? 'selected' : ''}>맵: ${esc(m.title)}</option>`).join('');
}
$('mapSel').addEventListener('change', async (e) => {
  if (!e.target.value) return;
  const r = await fetch('/api/scene/open', { method: 'POST', body: JSON.stringify({ file: e.target.value }) }).then((x) => x.json()).catch(() => ({ error: '맵을 열지 못했습니다.' }));
  $('msg').textContent = r.error || '맵을 열었습니다. [되돌리기]를 누르면 이전 맵으로 돌아갑니다.';
  if (r.error) loadMaps();
});
// another map is open now: its own camera, file name and address
async function mapChanged() {
  setView(Object.keys(S.scene.views)[0]);
  const u = new URL(location.href); u.searchParams.delete('file'); history.replaceState(null, '', u);
  const r = await fetch('/api/scene').then((x) => x.json()).catch(() => null);
  if (r?.file) { S.file = r.file; $('save').textContent = `저장 (${r.file})`; }
  loadMaps();
  fetch('/api/ask').then((x) => x.json()).then(renderAsk).catch(() => {});
}

let briefTimer = null;
const briefSoon = () => { clearTimeout(briefTimer); briefTimer = setTimeout(() => loadBrief().catch(() => {}), 300); };

const CLEAN = new URLSearchParams(location.search).has('clean');
function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'scene' && ev.source !== 'editor') {
      const other = ev.scene.name !== S.scene.name;
      S.scene = normalizeScene(ev.scene); if (ev.select) S.selected = ev.select; rebuild(); renderViews();
      if (other && !CLEAN) mapChanged();
    }
    if (ev.type === 'ask') { renderAsk(ev.state); if (!ev.state.running) loadMaps(); }
    if (ev.type === 'scene-view' && ev.view) setView(ev.view);
    if (ev.type === 'scene-select') select(ev.id, false);
    if (ev.type === 'generators') loadUserGens().then(() => rebuild());
    if (ev.type === 'brief' || ev.type === 'scene') briefSoon();
  };
}

// handle for scripts and tests
window.mapsmithScene = {
  S, select: (id) => select(id, false), selectObject, setView, rebuild, apply, setMode: (m) => { S.mode = m; syncGizmo(); }, gizmo, view, controls,
  caption(who, text, tool = '') {
    const c = document.getElementById('caption');
    if (!text) { c.style.display = 'none'; return; }
    c.innerHTML = '<span class="who">' + who + '</span>' + text + (tool ? '<span class="tool">' + tool + '</span>' : '');
    c.style.display = 'block';
  },
  load(scene) { S.scene = normalizeScene(scene); S.showcase = null; renderViews(); rebuild(); setView(Object.keys(S.scene.views)[0]); },
  showcase(id) { S.showcase = id || null; S.selAsset = id || S.selAsset; rebuild(); if (id) showcaseView(); },
  reloadGenerators: () => loadUserGens().then(() => rebuild()),
  idPass: (on) => view.setIdMode(on), // material id colours for measuring rendered colours (ref_palette)
};

if (new URLSearchParams(location.search).get('clean')) document.body.classList.add('clean');
async function loadUserParts() {
  const list = await fetch('/api/parts/user').then((r) => r.json()).catch(() => ({ files: [] }));
  for (const f of list.files || []) {
    try {
      const text = await fetch(`/parts/gen/${f}`).then((r) => r.text());
      if (checkPartSource(text).length) continue;
      const mod = await import(`/parts/gen/${f}?v=${Date.now()}`);
      registerPart(mod, { source: `parts/gen/${f}` });
    } catch (e) { console.warn('part', f, e); }
  }
}
async function loadUserGens() {
  await loadUserParts();
  const list = await fetch('/api/assets/user').then((r) => r.json()).catch(() => ({ files: [] }));
  for (const f of list.files || []) {
    try {
      const text = await fetch(`/assets/gen/${f}`).then((r) => r.text());
      if (checkGeneratorSource(text).length) continue;
      const mod = await import(`/assets/gen/${f}?v=${Date.now()}`);
      registerGenerator(mod, { source: `assets/gen/${f}` });
    } catch (e) { console.warn('generator', f, e); }
  }
}
await loadUserGens();
layout();
const q = new URLSearchParams(location.search);
let r0 = q.get('file')
  ? await fetch('/api/scene/open', { method: 'POST', body: JSON.stringify({ file: q.get('file') }) }).then((r) => r.json()).catch(() => null)
  : await fetch('/api/scene').then((r) => r.json()).catch(() => null);
if (r0?.error) { $('msg').textContent = r0.error; r0 = await fetch('/api/scene').then((r) => r.json()).catch(() => null); } // e.g. busy making something: show the open map
if (r0?.file) { S.file = r0.file; $('save').textContent = `저장 (${r0.file})`; }
S.scene = normalizeScene(r0?.scene || { name: 'empty', parts: [] });
renderViews();
rebuild();
setView(q.get('view') || Object.keys(S.scene.views)[0]);
if (q.get('select')) select(q.get('select'));
listen();
loadMaps();
fetch('/api/ask').then((r) => r.json()).then(renderAsk).catch(() => {});
briefSoon();
loop();
