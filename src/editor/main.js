// MapSmith editor: split before/after 3D view, live sliders, checker panel, server sync.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PROPS, POI_MESH, DETAIL_PROPS } from '../core/props.js';
import { DETAIL_TYPES, DETAIL_STRIDE } from '../core/detail.js';
import { normalizeSpec, getPath, setPath, RANGES, LABELS, PRESETS, RES_OPTIONS } from '../core/spec.js';

const $ = (id) => document.getElementById(id);
const LEFT = 270, RIGHT = 300;
const S = { spec: normalizeSpec(PRESETS.field), data: null, split: 0.5, busy: false, pending: null, jobId: 0, version: 0, drafting: false, lastFull: null };

// ---------- renderer / scenes ----------
const view = $('view');
view.style.left = LEFT + 'px'; view.style.right = RIGHT + 'px';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
view.appendChild(renderer.domElement);
const camera = new THREE.PerspectiveCamera(42, 1, 1, 6000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;

function makeScene(sky) {
  const sc = new THREE.Scene();
  sc.background = new THREE.Color(sky);
  sc.fog = new THREE.Fog(sky, 700, 2200);
  sc.add(new THREE.HemisphereLight(0xcfe6ff, 0x4a5a3a, 0.9));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
  sun.position.set(-300, 420, 260);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc2 = sun.shadow.camera; sc2.left = -380; sc2.right = 380; sc2.top = 380; sc2.bottom = -380; sc2.near = 10; sc2.far = 1400;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
  sc.add(sun);
  return sc;
}
const before = makeScene(0x9fb4c8);
const after = makeScene(0x9cc8ee);
const groups = { before: new THREE.Group(), after: new THREE.Group() };
before.add(groups.before); after.add(groups.after);

function dispose(g) {
  g.traverse((o) => { o.geometry?.dispose(); if (o.material) [].concat(o.material).forEach((m) => m.dispose()); });
  g.clear();
}

function gridGeometry(res, cell, heights, colors) {
  const n = res * res, c0 = (res - 1) / 2;
  const pos = new Float32Array(n * 3);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x;
    pos[i * 3] = (x - c0) * cell; pos[i * 3 + 1] = heights(i); pos[i * 3 + 2] = -(y - c0) * cell;
  }
  const idx = new Uint32Array((res - 1) * (res - 1) * 6);
  let o = 0;
  for (let y = 0; y < res - 1; y++) for (let x = 0; x < res - 1; x++) {
    const a = y * res + x, b = a + 1, c = a + res, d = c + 1;
    // alternate the diagonal for a less striped look
    if ((x + y) & 1) { idx[o++] = a; idx[o++] = b; idx[o++] = c; idx[o++] = b; idx[o++] = d; idx[o++] = c; }
    else { idx[o++] = a; idx[o++] = b; idx[o++] = d; idx[o++] = a; idx[o++] = d; idx[o++] = c; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (colors) g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

function partGeometry(part) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.positions), 3));
  g.computeVertexNormals();
  return g;
}
// Diorama sides: walls from the terrain edge down to a base.
function skirt(res, cell, h, color) {
  const c0 = (res - 1) / 2, y0 = -12, pos = [];
  const P = (x, y) => [(x - c0) * cell, h[y * res + x], -(y - c0) * cell];
  const edges = [];
  for (let k = 0; k < res - 1; k++) edges.push([[k, 0], [k + 1, 0]], [[k + 1, res - 1], [k, res - 1]], [[0, k + 1], [0, k]], [[res - 1, k], [res - 1, k + 1]]);
  for (const [[ax, ay], [bx, by]] of edges) {
    const a = P(ax, ay), b = P(bx, by);
    pos.push(...a, a[0], y0, a[2], ...b, ...b, a[0], y0, a[2], b[0], y0, b[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide }));
}
const srgb = (c) =>new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);

function build(d) {
  dispose(groups.before); dispose(groups.after);
  const { res, cell } = d;
  // before: clay terrain from the raw noise
  const H = d.spec.terrain.height;
  const clay = new Float32Array(res * res * 3);
  for (let i = 0; i < res * res; i++) { const t = Math.min(1, d.base[i] / H) * 0.7; clay[i * 3] = 0.2 + 0.32 * t; clay[i * 3 + 1] = 0.22 + 0.3 * t; clay[i * 3 + 2] = 0.26 + 0.28 * t; }
  const bm = new THREE.Mesh(gridGeometry(res, cell, (i) => d.base[i], clay), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
  bm.castShadow = bm.receiveShadow = true;
  groups.before.add(bm, skirt(res, cell, d.base, 0x4a4f57));
  groups.after.add(skirt(res, cell, d.height, 0x4b3a2c));
  // after: coloured terrain
  const tm = new THREE.Mesh(gridGeometry(res, cell, (i) => d.height[i], d.color), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  tm.castShadow = tm.receiveShadow = true;
  groups.after.add(tm);
  // water: full grid, hidden under terrain where dry
  const wg = gridGeometry(res, cell, (i) => (Number.isNaN(d.water[i]) ? d.height[i] - 0.8 : d.water[i]), null);
  const wm = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x3d86c6, transparent: true, opacity: 0.82, roughness: 0.15, metalness: 0.1 }));
  wm.receiveShadow = true;
  groups.after.add(wm);
  // props
  const propGroup = new THREE.Group(); propGroup.name = 'props';
  const byType = {};
  for (const it of d.instances) (byType[it.type] ||= []).push(it);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
  for (const [type, items] of Object.entries(byType)) for (const part of PROPS[type]) {
    const im = new THREE.InstancedMesh(partGeometry(part), new THREE.MeshStandardMaterial({ color: srgb(part.color), flatShading: true, roughness: 0.9, side: THREE.DoubleSide }), items.length);
    items.forEach((it, k) => { q.setFromAxisAngle(up, (it.yaw * Math.PI) / 180); v.set(it.x, it.z, -it.y); sc.setScalar(it.s); im.setMatrixAt(k, m4.compose(v, q, sc)); });
    im.castShadow = true; im.receiveShadow = true;
    propGroup.add(im);
  }
  propGroup.visible = $('showProps').checked;
  groups.after.add(propGroup);
  // ground detail (grass, flowers): no shadows, cheap material
  const detGroup = new THREE.Group(); detGroup.name = 'detail';
  const D = d.detail, nD = D.length / DETAIL_STRIDE;
  DETAIL_TYPES.forEach((type, ti) => {
    const idx = [];
    for (let k = 0; k < nD; k++) if (D[k * DETAIL_STRIDE + 5] === ti) idx.push(k);
    if (!idx.length) return;
    for (const part of DETAIL_PROPS[type]) {
      const im = new THREE.InstancedMesh(partGeometry(part), new THREE.MeshLambertMaterial({ color: srgb(part.color), side: THREE.DoubleSide }), idx.length);
      idx.forEach((k, n) => { const o = k * DETAIL_STRIDE; q.setFromAxisAngle(up, (D[o + 3] * Math.PI) / 180); v.set(D[o], D[o + 2], -D[o + 1]); sc.setScalar(D[o + 4]); im.setMatrixAt(n, m4.compose(v, q, sc)); });
      im.receiveShadow = true;
      detGroup.add(im);
    }
  });
  detGroup.visible = $('showDetail').checked;
  groups.after.add(detGroup);
  // places
  const c0 = (res - 1) / 2;
  for (const p of d.pois) for (const part of POI_MESH[p.type]) {
    const m = new THREE.Mesh(partGeometry(part), new THREE.MeshStandardMaterial({ color: srgb(part.color), flatShading: true, roughness: 0.8, side: THREE.DoubleSide }));
    m.position.set((p.x - c0) * cell, p.z, -(p.y - c0) * cell);
    m.castShadow = m.receiveShadow = true;
    groups.after.add(m);
  }
  // walking paths from the checker
  const pathGroup = new THREE.Group(); pathGroup.name = 'paths';
  const mat = new THREE.LineBasicMaterial({ color: 0xffe14a, depthTest: false, transparent: true, opacity: 0.95 });
  for (const path of d.checks.paths) {
    const pts = path.map(([x, y]) => new THREE.Vector3((x - c0) * cell, d.height[y * res + x] + 1.2, -(y - c0) * cell));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
    line.renderOrder = 10;
    pathGroup.add(line);
  }
  pathGroup.visible = $('showPaths').checked;
  groups.after.add(pathGroup);
}

// ---------- minimap ----------
function drawMini(d) {
  const cv = $('mini'), ctx = cv.getContext('2d');
  const { res } = d;
  cv.width = res; cv.height = res;
  const img = ctx.createImageData(res, res);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x, o = ((res - 1 - y) * res + x) * 4;
    let r = d.color[i * 3] * 255, g = d.color[i * 3 + 1] * 255, b = d.color[i * 3 + 2] * 255;
    if (!Number.isNaN(d.water[i])) { r = 60; g = 120; b = 175; }
    const xl = Math.max(0, x - 1), yl = Math.max(0, y - 1);
    const sh = Math.max(0.55, Math.min(1.3, 1 + ((d.height[i] - d.height[y * res + xl]) - (d.height[i] - d.height[yl * res + x])) * 0.25));
    img.data[o] = r * sh; img.data[o + 1] = g * sh; img.data[o + 2] = b * sh; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.lineWidth = Math.max(1, res / 200);
  ctx.strokeStyle = '#ffe14a';
  if ($('showPaths').checked) for (const p of d.checks.paths) { ctx.beginPath(); p.forEach(([x, y], k) => (k ? ctx.lineTo(x, res - 1 - y) : ctx.moveTo(x, res - 1 - y))); ctx.stroke(); }
  const col = { village: '#f0dc78', tower: '#78a0ff', cave: '#504646', shore: '#78dce6', camp: '#ff9646' };
  for (const p of d.pois) { ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(p.x, res - 1 - p.y, res / 55 + 1, 0, 7); ctx.fill(); ctx.fillStyle = col[p.type]; ctx.beginPath(); ctx.arc(p.x, res - 1 - p.y, res / 55, 0, 7); ctx.fill(); }
}

// ---------- panels ----------
function fmt(n) { return typeof n === 'number' ? n.toLocaleString('ko-KR') : n; }
function renderPanels(d) {
  const c = d.checks;
  $('score').textContent = `${c.passed} / ${c.total} 통과`;
  $('score').className = c.ok ? 'ok' : 'bad';
  $('checks').innerHTML = c.items.map((it) => `
    <div class="check ${it.pass ? 'pass' : 'fail'}"><span class="mark">${it.pass ? '✓' : '✗'}</span><span>${it.label}</span><span class="val">${fmt(it.value)}${it.unit}</span>
    <span class="lim">기준 ${it.limit}${it.unit && !String(it.limit).includes('개') ? it.unit : ''}</span></div>
    ${it.routes ? `<div class="routes">${it.routes.map((r) => `${r.ok ? '' : '✗ '}${r.label} ${r.ok ? r.metres + ' m' : '못 감'}`).join(' · ')}</div>` : ''}`).join('');
  const t = d.timings;
  $('stats').innerHTML = [
    ['생성 (워커)', `${d.generateMs} ms`], ['검사', `${d.checkMs} ms`],
    ['  기본 지형 / 침식', `${t.base} / ${t.erosion} ms`], ['  강·장소·길', `${(t.river + t.pois + t.roads).toFixed(1)} ms`], ['  스플랫·배치', `${(t.splat + t.scatter).toFixed(1)} ms`], ['  풀·꽃', `${t.detail} ms`],
    ['격자', `${d.res} × ${d.res} (${d.cell} m)`], ['맵 크기', `${d.size} m`],
    ['장소 / 길', `${d.pois.length} / ${d.roads.length}`], ['내보낼 삼각형', fmt(d.plan.total)], ['해시', d.hash],
  ].map(([a, b]) => `<div class="stat"><span>${a}</span><span>${b}</span></div>`).join('');
  $('top').innerHTML = `시드 <b>${d.spec.seed}</b> · ${d.res}×${d.res} · ${d.size} m · 생성 <b>${d.generateMs} ms</b> · 검사 <b style="color:${c.ok ? 'var(--ok)' : 'var(--bad)'}">${c.passed}/${c.total}</b>${S.busy ? ' · <span class="busy">만드는 중…</span>' : ''}`;
}

function syncInputs() {
  $('seed').value = S.spec.seed;
  $('res').value = S.spec.res;
  $('river').checked = S.spec.water.river;
  for (const el of document.querySelectorAll('#sliders input')) { el.value = getPath(S.spec, el.dataset.path); el.nextElementSibling && (el.parentElement.querySelector('output').textContent = el.value); }
}

const GROUPS = [
  ['지형', ['terrain.height', 'terrain.scale', 'terrain.hills', 'terrain.basin', 'terrain.rim', 'terrain.plateau', 'terrain.warp', 'terrain.octaves']],
  ['침식', ['erosion.droplets', 'erosion.strength', 'erosion.thermal']],
  ['물', ['water.level']],
  ['장소·길', ['pois.tower', 'pois.cave', 'pois.shore', 'pois.camp', 'road.width', 'road.maxGrade']],
  ['배치', ['scatter.forest', 'scatter.spacing', 'scatter.rocks']],
  ['풀·꽃', ['detail.grass', 'detail.flowers', 'detail.spacing']],
  ['예산', ['budget.instances', 'budget.detail', 'budget.tris']],
];
function buildInputs() {
  $('res').innerHTML = RES_OPTIONS.map((r) => `<option value="${r}">${r} × ${r}</option>`).join('');
  $('presets').innerHTML = Object.keys(PRESETS).map((k) => `<button data-p="${k}">${k}</button>`).join('');
  $('sliders').innerHTML = GROUPS.map(([g, ps]) => `<h2>${g}</h2>` + ps.map((p) => {
    const [lo, hi, st] = RANGES[p];
    return `<div class="row"><label>${LABELS[p]}</label><output></output><input type="range" data-path="${p}" min="${lo}" max="${hi}" step="${st}" /></div>`;
  }).join('')).join('');
  for (const el of document.querySelectorAll('#sliders input')) {
    el.addEventListener('input', () => { el.parentElement.querySelector('output').textContent = el.value; setPath(S.spec, el.dataset.path, Number(el.value)); request(true); });
    el.addEventListener('change', () => request(false));
  }
  $('presets').addEventListener('click', (e) => { const p = e.target.dataset.p; if (p) { S.spec = normalizeSpec(PRESETS[p]); syncInputs(); request(false); } });
  $('seed').addEventListener('change', () => { S.spec.seed = Number($('seed').value) || 0; request(false); });
  $('dice').addEventListener('click', () => { S.spec.seed = (S.spec.seed * 7919 + 104729) % 100000; syncInputs(); request(false); });
  $('res').addEventListener('change', () => { S.spec.res = Number($('res').value); request(false); });
  $('river').addEventListener('change', () => { S.spec.water.river = $('river').checked; request(false); });
  $('showPaths').addEventListener('change', () => { const g = groups.after.getObjectByName('paths'); if (g) g.visible = $('showPaths').checked; if (S.data) drawMini(S.data); });
  $('showProps').addEventListener('change', () => { const g = groups.after.getObjectByName('props'); if (g) g.visible = $('showProps').checked; });
  $('showDetail').addEventListener('change', () => { const g = groups.after.getObjectByName('detail'); if (g) g.visible = $('showDetail').checked; });
  $('export').addEventListener('click', async () => {
    $('exportOut').textContent = '내보내는 중…';
    const r = await (await fetch('/api/export', { method: 'POST', body: JSON.stringify({ name: S.spec.name }) })).json();
    $('exportOut').textContent = r.error ? r.error : `${r.dir}/ · ${Object.keys(r.files).length}개 파일 · ${r.exportMs} ms · 검사 ${r.passed}/${r.total}`;
  });
  $('camTop').onclick = () => cam('top');
  $('camLow').onclick = () => cam('low');
  $('camHero').onclick = () => cam('hero');
}

// ---------- generation via worker ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
worker.onmessage = (e) => {
  const d = e.data;
  S.busy = false;
  if (d.error) { $('err').textContent = d.error; }
  else {
    $('err').textContent = '';
    const first = !S.data;
    S.data = d;
    if (d.res === S.spec.res) S.lastFull = d;
    build(d); drawMini(d); renderPanels(d);
    if (first) cam('hero');
    document.body.dataset.hash = d.hash; document.body.dataset.ready = String(d.id);
  }
  if (S.pending) { const p = S.pending; S.pending = null; send(p); }
};
function send(spec) { S.busy = true; S.jobId++; worker.postMessage({ id: S.jobId, spec }); if (S.data) renderPanels(S.data); }
let pushTimer = 0;
function request(draft) {
  const spec = structuredClone(S.spec);
  if (draft) spec.res = Math.min(127, spec.res);
  if (S.busy) S.pending = spec; else send(spec);
  if (!draft) { clearTimeout(pushTimer); pushTimer = setTimeout(pushSpec, 150); }
}
async function pushSpec() {
  try { await fetch('/api/spec', { method: 'POST', body: JSON.stringify({ spec: S.spec, source: 'editor' }) }); } catch {}
}

// ---------- server events (MCP edits show up here) ----------
function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = async (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'spec' && ev.source !== 'editor' && ev.source !== 'hello') { S.spec = normalizeSpec(ev.spec); syncInputs(); request(false); }
    if (ev.type === 'snapshot') {
      if (ev.view) cam(ev.view);
      await waitIdle();
      for (let k = 0; k < 4; k++) await new Promise((r) => requestAnimationFrame(r));
      const dataUrl = renderer.domElement.toDataURL('image/png');
      fetch(`/api/snapshot/${ev.id}`, { method: 'POST', body: JSON.stringify({ dataUrl }) });
    }
  };
}
const waitIdle = () => new Promise((r) => { const t = () => (S.busy || S.pending ? setTimeout(t, 50) : r()); t(); });

// ---------- camera, split, loop ----------
function cam(kind) {
  const W = (S.data?.size || 504);
  if (kind === 'top') { camera.position.set(0, W * 1.25, 1); controls.target.set(0, 0, 0); }
  else if (kind === 'low') {
    const v = S.data?.pois.find((p) => p.type === 'village');
    const c0 = ((S.data?.res || 253) - 1) / 2, cell = S.data?.cell || 2;
    const vx = v ? (v.x - c0) * cell : 0, vz = v ? -(v.y - c0) * cell : 0, vy = v ? v.z : 20;
    camera.position.set(vx - 40, vy + 14, vz + 45); controls.target.set(vx + 30, vy + 4, vz - 40);
  } else { camera.position.set(-W * 0.7, W * 0.8, W * 0.92); controls.target.set(0, 0, -W * 0.06); }
  controls.update();
}
function layout() {
  const w = innerWidth - LEFT - RIGHT, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  $('divider').style.left = LEFT + w * S.split + 'px';
  $('tagL').style.left = LEFT + 12 + 'px';
  $('tagR').style.right = RIGHT + 12 + 'px';
  $('tagL').style.display = S.split < 0.08 ? 'none' : '';
  $('tagR').style.display = S.split > 0.92 ? 'none' : '';
  $('mini').style.left = LEFT + 12 + 'px';
  $('top').style.left = LEFT + w / 2 + 'px';
  $('caption').style.left = LEFT + w / 2 + 'px';
}
addEventListener('resize', layout);
{
  let drag = false;
  $('divider').addEventListener('pointerdown', (e) => { drag = true; $('divider').setPointerCapture(e.pointerId); });
  $('divider').addEventListener('pointermove', (e) => { if (!drag) return; S.split = Math.min(1, Math.max(0, (e.clientX - LEFT) / (innerWidth - LEFT - RIGHT))); layout(); });
  $('divider').addEventListener('pointerup', () => { drag = false; });
}
function loop() {
  requestAnimationFrame(loop);
  controls.autoRotate = $('orbit').checked; controls.autoRotateSpeed = 0.6;
  controls.update();
  const w = renderer.domElement.width / renderer.getPixelRatio(), h = renderer.domElement.height / renderer.getPixelRatio();
  const sx = Math.round(w * S.split);
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, w, h);
  if (sx > 0) { renderer.setScissor(0, 0, sx, h); renderer.render(before, camera); }
  if (sx < w) { renderer.setScissor(sx, 0, w - sx, h); renderer.render(after, camera); }
}

// handle for scripted demos (tools/shot.mjs)
window.mapsmith = {
  S, cam, request,
  setSplit(v) { S.split = v; layout(); },
  setSpec(spec) { S.spec = normalizeSpec(spec); syncInputs(); request(false); },
  patch(path, value, draft = false) { setPath(S.spec, path, value); syncInputs(); request(draft); },
  caption(text) { $('caption').textContent = text; $('caption').style.display = text ? 'block' : 'none'; },
  waitIdle,
  set orbit(v) { $('orbit').checked = v; },
};

buildInputs();
layout();
const r0 = await fetch('/api/spec').then((r) => r.json()).catch(() => null);
if (r0?.spec) S.spec = normalizeSpec(r0.spec);
syncInputs();
request(false);
listen();
loop();
