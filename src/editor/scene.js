// Scene editor: parts list, pick in 3D, sliders per part, named views, notes, live sync with the server (MCP edits show up here).
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildScene, normalizeScene } from '../scene/scene.js';
import { PARTS } from '../scene/parts.js';
import { createSceneView } from '../scene/view.js';
import { runSceneChecks } from '../scene/checks.js';
import { GENERATORS, checkGeneratorSource, registerGenerator, checkAsset } from '../scene/assets/registry.js';
import { registerPart, checkPartSource } from '../scene/partgen.js';

const $ = (id) => document.getElementById(id);
const S = { scene: null, built: null, selected: null, version: 0, profile: null, checks: null };
const profiles = {};
async function loadProfile(name) {
  if (!name) return null;
  if (!profiles[name]) profiles[name] = await fetch(`/profiles/${name}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return profiles[name];
}
const view = createSceneView($('view'));
const controls = new OrbitControls(view.camera, view.renderer.domElement);
controls.enableDamping = true;

function layout() { const r = $('view').getBoundingClientRect(); view.resize(r.width, r.height); }
addEventListener('resize', layout);

function rebuild(push = false) {
  S.built = buildScene(S.scene);
  S.scene = S.built.scene;
  view.load(S.showcase && S.scene.assets[S.showcase]
    ? buildScene({ ...S.scene, parts: [{ id: 'showcase', part: 'assetShowcase', params: { asset: S.showcase, variants: 5, gap: (S.showcaseGap = showcaseGap(S.showcase)) } }] })
    : S.built);
  if (S.selected) view.highlight(S.selected);
  renderLists();
  renderAssets();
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
  $('sceneName').textContent = `${S.scene.name} · 스타일 ${S.scene.style} · 시드 ${S.scene.seed}`;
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
  const p = S.scene.parts.find((q) => q.id === S.selected);
  if (!p) { $('selTitle').textContent = '고른 부품'; return; }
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
  $('params').innerHTML = `<div class="desc">${def.desc}</div>${rows}<div style="margin-top:8px;display:flex;gap:6px"><button id="toggleHide">${p.hidden ? '보이기' : '숨기기'}</button></div>`;
  for (const el of $('params').querySelectorAll('select')) el.addEventListener('change', () => { p.params[el.dataset.k] = el.value; rebuild(true); });
  for (const el of $('params').querySelectorAll('input')) {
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
  S.selected = id; view.highlight(id); renderLists();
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
    const id = view.pick(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    if (id) select(id);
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
$('save').onclick = async () => { const r = await (await fetch('/api/scene/save', { method: 'POST', body: JSON.stringify({}) })).json(); $('msg').textContent = r.error || `저장했습니다: ${r.file}`; };

function loop() { requestAnimationFrame(loop); controls.update(); view.render(); }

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
let briefTimer = null;
const briefSoon = () => { clearTimeout(briefTimer); briefTimer = setTimeout(() => loadBrief().catch(() => {}), 300); };

function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'scene' && ev.source !== 'editor') { S.scene = normalizeScene(ev.scene); if (ev.select) S.selected = ev.select; rebuild(); renderViews(); }
    if (ev.type === 'scene-view' && ev.view) setView(ev.view);
    if (ev.type === 'scene-select') select(ev.id, false);
    if (ev.type === 'generators') loadUserGens().then(() => rebuild());
    if (ev.type === 'brief' || ev.type === 'scene') briefSoon();
  };
}

// handle for scripts and tests
window.mapsmithScene = {
  S, select: (id) => select(id, false), setView, rebuild,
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
const r0 = await fetch('/api/scene').then((r) => r.json()).catch(() => null);
const q = new URLSearchParams(location.search);
S.scene = normalizeScene(r0?.scene || { name: 'empty', parts: [] });
renderViews();
rebuild();
setView(q.get('view') || Object.keys(S.scene.views)[0]);
if (q.get('select')) select(q.get('select'));
listen();
briefSoon();
loop();
