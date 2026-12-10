// Editor server: static files + small JSON API + SSE. Holds the current spec so the MCP server and the editor share it.
//   node server/server.mjs [--port 5190]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { generateMap } from '../src/core/generate.js';
import { normalizeSpec, validateSpec, merge, PRESETS, RANGES, LABELS, RES_OPTIONS, DEFAULT_SPEC } from '../src/core/spec.js';
import { runChecks } from '../src/check/checks.js';
import { renderTopdown } from '../src/render/topdown.js';
import { encodePNG } from '../src/export/png.js';
import { writeExport } from '../src/export/export.mjs';
import { normalizeScene, validateScene, buildScene } from '../src/scene/scene.js';
import { applyOps, partCatalog } from '../src/scene/patch.js';
import { runSceneChecks } from '../src/scene/checks.js';
import { loadUserGenerators } from '../src/scene/assets/user.mjs';
import { loadUserParts } from '../src/scene/partsUser.mjs';
import { userParts } from '../src/scene/partgen.js';
import { PARTS } from '../src/scene/parts.js';
import { GENERATORS, generatorCatalog, checkAsset } from '../src/scene/assets/registry.js';
import { renderScene, renderShowcase, renderMaterialStats } from './scene-renderer.mjs';
import { writeBake } from '../src/bake/write.mjs';
import { newBrief, normalizeBrief, applyAnswer, nextStep, confirmGate, reopen, guideText } from '../src/scene/brief.js';
import { Ask, fromElsewhere } from './ask.mjs';
import { Maps, EXAMPLES, cleanTitle } from './maps.mjs';
import { pickFolder, canPickFolder } from './pick-folder.mjs';
import { addRef, refPalette, refLayout, refCompare, sceneSketch, materialStats } from '../src/ref/refs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argPort = process.argv.indexOf('--port');
const PORT = Number(argPort > 0 ? process.argv[argPort + 1] : process.env.MAPSMITH_PORT || 5190);

let spec = normalizeSpec(PRESETS.field);
// current scene (scene editor). Starts from scenes/caldera.scene.json if present.
const SCENE_DIR = path.join(ROOT, 'scenes');
const AGENT_FILES = process.env.MAPSMITH_AGENT_FILES !== '0'; // '0' (tests, render tools): never write into scenes/ by itself
const maps = new Maps(ROOT);
if (AGENT_FILES) maps.syncAll(); // shapes that came with a game's maps
const rel = (f) => { const r = path.relative(ROOT, f); return (r.startsWith('..') || path.isAbsolute(r) ? f : r).split(path.sep).join('/'); };
const mapIn = (f) => /^scenes\/([\w-]+)\.scene\.json$/.exec(f || '')?.[1]; // 'scenes/<map>.scene.json' names a map, wherever it is saved
const sceneAt = (f) => (mapIn(f) ? maps.file(mapIn(f)) : path.resolve(ROOT, f));
let sceneDoc = (() => { try { return normalizeScene(JSON.parse(fs.readFileSync(path.join(SCENE_DIR, 'caldera.scene.json'), 'utf8'))); } catch { return normalizeScene({ name: 'empty', parts: [] }); } })();
let version = 1;
let cache = null; // { key, map, checks }
const clients = new Set();
let sceneSel = null;
let genReport = await loadUserGenerators(ROOT);
let partReport = await loadUserParts(ROOT);
sceneDoc = normalizeScene(sceneDoc); // user parts are known now: clamp their params
let sceneFile = null; // a scene file opened by hand (e.g. a MakerHub plugin result); [저장] writes back to it
const openFile = () => (sceneFile && sceneFile.name === sceneDoc.name ? sceneFile.file : null); // only while that scene is the one open
const loadProfile = (name) => { try { return name ? JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles', `${String(name).replace(/[^a-zA-Z0-9_-]/g, '')}.json`), 'utf8')) : null; } catch { return null; } };
const checkScene = (sc, built) => { const prof = loadProfile(sc.profile); return prof ? runSceneChecks(sc, prof, built) : null; };
const checkSummary = (c) => c && { ok: c.ok, passed: c.passed, total: c.total, items: c.items.map(({ id, label, value, unit, limit, pass, info, parts, detail }) => ({ id, label, value, unit, limit, pass, info, parts, detail })) };          // part the person picked in the scene editor (shared with agents)
// briefs (M8): scenes/<name>.brief.json — the step guide for making a map with a person
const BNL = String.fromCharCode(10);
const briefFile = (name) => path.join(SCENE_DIR, `${String(name).replace(/[^a-zA-Z0-9_-]/g, '_')}.brief.json`);
const loadBrief = (name) => { try { return normalizeBrief(JSON.parse(fs.readFileSync(briefFile(name), 'utf8'))); } catch { return null; } };
function saveBrief(b) { fs.mkdirSync(SCENE_DIR, { recursive: true }); fs.writeFileSync(briefFile(b.name), JSON.stringify(b, null, 2) + BNL); broadcast({ type: 'brief', brief: b }); }
const DEFAULT_VIEWS = { hero: { pos: [40, 34, 50], look: [0, 0, 0], fov: 38 }, play: { pos: [0, 12, -30], look: [0, 3, 0], fov: 55 }, top: { pos: [0.01, 90, 0.01], look: [0, 0, 0], fov: 38 } };
function briefCtx(b) {
  let sc = b.name === sceneDoc.name ? sceneDoc : null;
  if (!sc) try { sc = normalizeScene(JSON.parse(fs.readFileSync(sceneAt(b.scene), 'utf8'))); } catch {}
  if (!sc) return { sceneExists: false, sceneHash: null, walkParts: 0, checks: null, baked: b.baked };
  const built = buildScene(sc);
  const c = checkScene(sc, built);
  return { sceneExists: true, sceneHash: built.hash, walkParts: built.pieces.filter((x) => x.role === 'walk').length, checks: c && { ok: c.ok, failed: c.items.filter((i) => !i.pass && !i.info).map((i) => i.label) }, baked: b.baked };
}
function briefGuide(name) {
  const b = loadBrief(name);
  if (!b) return null;
  const r = nextStep(b, briefCtx(b), new Date().toISOString());
  if (r.moved.length) saveBrief(r.brief);
  return { brief: r.brief, guide: r.guide, moved: r.moved, text: guideText(r.brief.name, r.guide, r.moved) };
}
// pictures shown / bakes done for the open scene are written into its brief, so the guide knows what the person saw
function briefMark(fn) { const b = loadBrief(sceneDoc.name); if (!b) return; fn(b); saveBrief(b); }
const sceneHistory = [];      // previous states of the open map for undo (newest last)
const pushHistory = () => { sceneHistory.push(structuredClone(sceneDoc)); if (sceneHistory.length > 100) sceneHistory.shift(); };
const snapshots = new Map(); // id -> resolve

// ---------- "여기 없는 것 만들기": text from the editor -> Claude on this PC works on the open scene (server/ask.mjs) ----------
let askBefore = null; // { scene, made }: the map before the last request, for "부탁 전으로"; made: the request started this new map
// the conversation belongs to the map it was about; another open map starts empty
const askState = () => (ask.job.running || ask.scene === sceneDoc.name
  ? { ...ask.state(), canRevert: !!askBefore && !ask.job.running, map: ask.scene }
  : { available: ask.state().available, running: false, doing: '', messages: [], error: null, canRevert: false });
const ask = new Ask(ROOT, PORT, {
  onChange: () => broadcast({ type: 'ask', state: askState() }),
  onEnd: () => ownShapes().then(() => maps.sync(sceneDoc.name)).catch((e) => console.error('shapes:', e.message)),
});
function saveScene() {
  const file = openFile() || maps.file(sceneDoc.name, sceneDoc.title);
  lastFileScene = JSON.stringify(sceneDoc);
  maps.write(sceneDoc, file);
  return rel(file);
}

// ---------- 내 맵 (server/maps.mjs): maps save themselves; an example map continues in a copy ----------
const autosaves = () => AGENT_FILES && !openFile() && !(sceneDoc.name in EXAMPLES);
function openDoc(next, source) {
  if (next.name !== sceneDoc.name) { sceneHistory.length = 0; sceneSel = null; } // undo stays inside one map
  sceneDoc = next;
  sceneFile = null;
  lastFileScene = JSON.stringify(sceneDoc);
  broadcast({ type: 'scene', scene: sceneDoc, source });
}
let copied = null; // { from, to }: open pages may still send the old name for a moment
function copyExample() {
  if (!AGENT_FILES || openFile() || !(sceneDoc.name in EXAMPLES)) return;
  copied = { from: sceneDoc.name, to: maps.newName() };
  sceneDoc = { ...sceneDoc, name: copied.to, title: maps.title(sceneDoc, copied.from) };
  broadcast({ type: 'map-name', ...copied, title: sceneDoc.title });
}
async function loadShapes() {
  genReport = await loadUserGenerators(ROOT);
  partReport = await loadUserParts(ROOT);
  broadcast({ type: 'generators', report: [...genReport, ...partReport] });
}
// a finished request may have placed another map's shape: give this map its own copy
async function ownShapes() {
  if (!autosaves()) return;
  const r = maps.own(sceneDoc, sceneDoc.name);
  if (!r.made.length) return;
  await loadShapes();
  sceneDoc = normalizeScene(r.scene);
  broadcast({ type: 'scene', scene: sceneDoc, source: 'ask' });
}
// a map file written by another program (MakerHub, git) may use shapes that are not loaded yet
async function needShapes(f) {
  try { const s = JSON.parse(fs.readFileSync(f, 'utf8')); if (s.parts.some((p) => !PARTS[p.part]) || Object.values(s.assets || {}).some((a) => !GENERATORS.has(a.gen))) await loadShapes(); } catch {}
}
// title, dir, folder: "다른 이름으로 저장" (dir empty: here in MapSmith)
async function copyMap(name, { title, dir, folder } = {}) {
  const key = dir ? maps.connect(dir, folder || undefined).key : dir === undefined ? maps.home(name)?.key : null;
  const from = normalizeScene(name === sceneDoc.name && !openFile() ? sceneDoc : maps.read(name));
  const r = maps.own({ ...from, title: cleanTitle(title) || cleanTitle(`${maps.title(from, name)} 복사본`) }, maps.newName(key, [sceneDoc.name]));
  if (r.made.length) await loadShapes();
  maps.write(r.scene);
  return r.scene.name;
}
// into a game's folder (game: its key) or back to MapSmith (null). The old file waits in the trash.
async function moveMap(name, game) {
  const open = name === sceneDoc.name && !openFile();
  if ((maps.home(name)?.key ?? null) === game) return name;
  if (name in EXAMPLES) throw new Error('기본 맵은 먼저 복사해 주세요.');
  if (ask.job.running && ask.scene === name) throw new Error('지금 만들고 있는 맵입니다. 끝나거나 멈춘 뒤에 옮겨 주세요.');
  const from = normalizeScene(open ? sceneDoc : maps.read(name));
  const r = maps.own({ ...from, title: maps.title(from, name) }, maps.newName(game, [sceneDoc.name])), to = r.scene.name;
  if (r.made.length) await loadShapes();
  maps.write(r.scene);
  const b = loadBrief(name);
  if (b) { saveBrief({ ...b, name: to, scene: `scenes/${to}.scene.json` }); fs.rmSync(briefFile(name)); }
  if (open) openDoc(normalizeScene(r.scene), 'open');
  maps.remove(name);
  return to;
}
const pictures = new Map(); // name -> promise, so one picture is drawn once
async function mapPicture(name) {
  const pic = path.join(SCENE_DIR, '.renders', `${name}_hero.jpg`), file = maps.find(name);
  if (!file) return fs.existsSync(pic) ? pic : null;
  if (fs.existsSync(pic) && fs.statSync(pic).mtimeMs >= fs.statSync(file).mtimeMs) return pic;
  if (!pictures.has(name)) pictures.set(name, (async () => {
    const sc = normalizeScene(maps.read(name)), v = sc.views.hero ? 'hero' : Object.keys(sc.views)[0];
    if (!v) return null;
    const r = await renderScene(PORT, sc, [v]);
    fs.mkdirSync(path.dirname(pic), { recursive: true });
    fs.writeFileSync(pic, r.shots[0].jpeg);
    return pic;
  })().finally(() => pictures.delete(name)));
  return pictures.get(name);
}
async function mapAction(p, b) {
  const name = String(b.name || ''), open = name === sceneDoc.name && !openFile();
  if (p === 'restore') { maps.restore(name); return { name }; }
  if (p === 'pick-folder') return { dir: await pickFolder(b.start) };
  if (p === 'connect') { const g = maps.connect(b.dir, b.folder || undefined); await loadShapes(); return { game: g.key, name: g.name }; }
  if (p === 'disconnect') {
    if (maps.home(sceneDoc.name)?.key === b.game) { if (ask.job.running) throw new Error('이 게임의 맵을 만드는 중입니다. 끝난 뒤에 끊어 주세요.'); openDoc(normalizeScene(maps.read(Object.keys(EXAMPLES)[0])), 'open'); }
    maps.disconnect(b.game); return {};
  }
  if (!maps.has(name)) throw new Error('맵을 찾지 못했습니다.');
  if (p === 'copy') { const to = await copyMap(name, b); return { name: to, file: maps.find(to) }; }
  if (p === 'move') return { name: await moveMap(name, b.game || null) };
  if (p === 'rename') {
    const title = cleanTitle(b.title);
    if (!title) throw new Error('이름을 적어 주세요.');
    if (name in EXAMPLES) throw new Error('기본 맵의 이름은 바꿀 수 없습니다.');
    if (open) { sceneDoc = { ...sceneDoc, title }; saveScene(); broadcast({ type: 'map-name', from: name, to: name, title }); } else maps.write({ ...maps.read(name), title });
    return { name, title };
  }
  if (p === 'delete') {
    if (open && ask.job.running) throw new Error('지금 만들고 있는 맵입니다. 끝나거나 멈춘 뒤에 지워 주세요.');
    maps.remove(name);
    if (open) openDoc(normalizeScene(maps.read(Object.keys(EXAMPLES)[0])), 'open');
    return { name };
  }
  return null;
}
function startAsk(b) {
  const text = String(b.text || '').trim().slice(0, 4000);
  if (!text) throw new Error('무엇을 만들지 적어 주세요.');
  if (ask.job.running) throw new Error('지금 만드는 중입니다. 끝난 뒤에 말해 주세요.');
  if (!ask.state().available) throw new Error('이 PC에서 Claude를 찾지 못했습니다.');
  const game = b.game === undefined ? maps.home(sceneDoc.name)?.key : b.game || null; // a new map belongs to the game of the open one, unless chosen
  const name = b.newMap && maps.newName(game, [sceneDoc.name]);
  if (!b.newMap) copyExample();
  askBefore = { scene: structuredClone(sceneDoc), file: sceneFile, made: !!b.newMap };
  if (b.newMap) openDoc(normalizeScene({ name, title: cleanTitle(text), profile: sceneDoc.profile || 'bonkfire', parts: [], views: DEFAULT_VIEWS, notes: [] }), 'ask');
  ask.start(text, sceneDoc.name, !!b.newMap);
}

function current() {
  const key = JSON.stringify(spec);
  if (cache?.key !== key) {
    const map = generateMap(spec);
    cache = { key, map, checks: runChecks(map) };
  }
  return cache;
}
function broadcast(ev) { const s = `data: ${JSON.stringify(ev)}\n\n`; for (const c of clients) c.write(s); if (ev.type !== 'scene') return;
  if (autosaves() && !['render', 'open', 'file', 'generators'].includes(ev.source) && (sceneDoc.parts.length || maps.has(sceneDoc.name))) try { saveScene(); } catch (e) { broadcast({ type: 'save-error', text: e.message }); }
  agentOutputs(ev.source); }
function setSpec(next, source) {
  spec = normalizeSpec(next);
  version++;
  broadcast({ type: 'spec', spec, version, source });
  return spec;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml' };
function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}
const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(v)); };
const body = (req) => new Promise((ok, bad) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 4e6) req.destroy(); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });
const summary = ({ map, checks }) => ({
  hash: map.hash, generateMs: map.totalMs, timings: map.timings, size_m: map.size, res: map.res,
  pois: map.pois.map(({ id, type, label, x, y, z }) => ({ id, type, label, x, y, z })), roads: map.roads.length, instances: map.instances.length,
  checks: { ok: checks.ok, passed: checks.passed, total: checks.total, items: checks.items.map(({ plan, ...rest }) => rest) },
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/api/meta') return json(res, 200, { ranges: RANGES, labels: LABELS, presets: PRESETS, resOptions: RES_OPTIONS, defaults: DEFAULT_SPEC });
    if (p === '/api/spec' && req.method === 'GET') return json(res, 200, { spec, version });
    if (p === '/api/spec' && req.method === 'POST') {
      const b = await body(req);
      const errs = validateSpec(b.spec);
      if (errs.length && b.strict) return json(res, 400, { errors: errs });
      setSpec(b.spec, b.source || 'api');
      return json(res, 200, { spec, version, warnings: errs });
    }
    if (p === '/api/patch' && req.method === 'POST') {
      const b = await body(req);
      const errs = validateSpec(merge(spec, b.patch));
      setSpec(merge(spec, b.patch), b.source || 'api');
      return json(res, 200, { spec, version, warnings: errs });
    }
    if (p === '/api/preset' && req.method === 'POST') {
      const b = await body(req);
      if (!PRESETS[b.name]) return json(res, 400, { error: `없는 프리셋입니다: ${b.name}` });
      setSpec(PRESETS[b.name], b.source || 'api');
      return json(res, 200, { spec, version });
    }
    if (p === '/api/scene' && req.method === 'GET') return json(res, 200, { scene: sceneDoc, selected: sceneSel, history: sceneHistory.length, auto: AGENT_FILES && !openFile(), file: openFile() ? rel(openFile()) : `scenes/${sceneDoc.name}.scene.json`, savedTo: openFile() || maps.file(sceneDoc.name, sceneDoc.title) });
    if (p === '/api/scene/parts') return json(res, 200, { parts: partCatalog() });
    if (p === '/api/assets' && req.method === 'GET') {
      const checks = Object.fromEntries(Object.entries(sceneDoc.assets).map(([id, a]) => [id, checkAsset(a.gen, a.params, sceneDoc.style)]));
      return json(res, 200, { generators: generatorCatalog(), userFiles: genReport, sceneAssets: sceneDoc.assets, checks });
    }
    if (p === '/api/assets/reload' && req.method === 'POST') {
      genReport = await loadUserGenerators(ROOT);
      maps.sync(sceneDoc.name);
      broadcast({ type: 'generators', report: genReport });
      broadcast({ type: 'scene', scene: sceneDoc, source: 'generators' });
      return json(res, 200, { report: genReport, generators: generatorCatalog().map((g) => g.name) });
    }
    if (p === '/api/assets/render' && req.method === 'POST') {
      const b = await body(req);
      if (!sceneDoc.assets[b.id]) return json(res, 400, { error: `장면에 없는 에셋입니다: ${b.id}. 있는 에셋: ${Object.keys(sceneDoc.assets).join(', ') || '없음'}` });
      const r = await renderShowcase(PORT, sceneDoc, b.id);
      return json(res, 200, { ms: r.ms, jpeg: r.jpeg.toString('base64'), check: checkAsset(sceneDoc.assets[b.id].gen, sceneDoc.assets[b.id].params, sceneDoc.style) });
    }
    if (p === '/api/assets/user') return json(res, 200, { files: genReport.filter((r) => r.ok).map((r) => r.file) });
    if (p === '/api/parts/user') return json(res, 200, { files: partReport.filter((r) => r.ok).map((r) => r.file) });
    if (p === '/api/parts/reload' && req.method === 'POST') {
      partReport = await loadUserParts(ROOT);
      maps.sync(sceneDoc.name);
      sceneDoc = normalizeScene(sceneDoc);
      broadcast({ type: 'generators', report: partReport });
      return json(res, 200, { report: partReport, parts: userParts() });
    }
    if (p === '/api/scene/check') {
      const c = checkScene(sceneDoc, buildScene(sceneDoc));
      if (!c) return json(res, 400, { error: `게임 프로필을 찾지 못했습니다: ${sceneDoc.profile || '(장면에 profile 없음)'} — profiles/ 폴더` });
      return json(res, 200, { ...checkSummary(c), ms: c.ms, points: c.items.filter((i) => !i.pass).flatMap((i) => i.points) });
    }
    if (p === '/api/scene/patch' && req.method === 'POST') {
      const b = await body(req);
      let r = applyOps(sceneDoc, b.ops);
      const was = sceneDoc.name;
      if (r.changes.length) { copyExample(); if (was !== sceneDoc.name) r = { ...r, scene: { ...r.scene, name: sceneDoc.name, title: sceneDoc.title } }; pushHistory(); sceneDoc = r.scene; broadcast({ type: 'scene', scene: sceneDoc, source: b.source || 'api', select: b.select || null }); if (b.select) sceneSel = b.select; }
      const built = buildScene(sceneDoc);
      return json(res, 200, { map: sceneDoc.name, copiedFrom: was !== sceneDoc.name ? was : null, changes: r.changes, errors: r.errors, warnings: validateScene(sceneDoc), hash: built.hash, stats: built.stats, history: sceneHistory.length, checks: checkSummary(checkScene(sceneDoc, built)) });
    }
    if (p === '/api/scene/undo' && req.method === 'POST') {
      if (!sceneHistory.length) return json(res, 200, { undone: false, message: '되돌릴 것이 없습니다.' });
      sceneDoc = { ...sceneHistory.pop(), name: sceneDoc.name, ...(sceneDoc.title ? { title: sceneDoc.title } : {}) };
      broadcast({ type: 'scene', scene: sceneDoc, source: 'undo' });
      const built = buildScene(sceneDoc);
      return json(res, 200, { undone: true, hash: built.hash, stats: built.stats, history: sceneHistory.length });
    }
    if (p === '/api/scene/select' && req.method === 'POST') {
      const b = await body(req);
      sceneSel = b.id || null;
      if (b.source !== 'editor') broadcast({ type: 'scene-select', id: sceneSel });
      return json(res, 200, { selected: sceneSel });
    }
    if (p === '/api/scene/render' && req.method === 'POST') {
      const b = await body(req);
      const views = (b.views && b.views.length ? b.views : ['hero']).filter((v) => sceneDoc.views[v]);
      if (!views.length) return json(res, 400, { error: `없는 각도입니다. 쓸 수 있는 각도: ${Object.keys(sceneDoc.views).join(', ')}` });
      const r = await renderScene(PORT, sceneDoc, views, { w: Math.min(1920, b.w || 1280), h: Math.min(1080, b.h || 720), select: b.select ?? sceneSel });
      briefMark((br) => { for (const v of views) br.shown[v] = r.hash; });
      return json(res, 200, { hash: r.hash, loadMs: r.loadMs, shots: r.shots.map((x) => ({ view: x.view, ms: x.ms, jpeg: x.jpeg.toString('base64') })) });
    }
    if (p === '/api/scene' && req.method === 'POST') {
      const b = await body(req);
      const errs = validateScene(b.scene);
      if (errs.length && b.strict) return json(res, 400, { errors: errs });
      const sent = normalizeScene(b.scene);
      if (b.source === 'editor') {
        if (copied && sent.name === copied.from && sceneDoc.name === copied.to) sent.name = copied.to;
        if (sent.name !== sceneDoc.name) return json(res, 409, { error: '그 사이 다른 맵이 열렸습니다.' }); // a late change from a page that showed another map
        copyExample();
        if (copied?.to === sceneDoc.name) Object.assign(sent, { name: copied.to, title: sceneDoc.title });
      }
      const other = sent.name !== sceneDoc.name; // another map sent as a whole is shown, not saved over the file of that name
      if (other) sceneHistory.length = 0; else if (b.source !== 'render') pushHistory();
      sceneDoc = sent;
      if (b.select) sceneSel = b.select;
      broadcast({ type: 'scene', scene: sceneDoc, source: other && b.source !== 'render' ? 'open' : b.source || 'api', select: b.select || null });
      const built = buildScene(sceneDoc);
      return json(res, 200, { hash: built.hash, stats: built.stats, warnings: errs });
    }
    if (p === '/api/scene/bake' && req.method === 'POST') {
      const prof = loadProfile(sceneDoc.profile);
      const out = maps.home(sceneDoc.name) && !openFile() ? path.join(path.dirname(maps.file(sceneDoc.name, sceneDoc.title)), 'bake') : path.join(ROOT, 'exports', String(sceneDoc.name).replace(/[^a-zA-Z0-9_-]/g, '_'), 'bake');
      const b = await body(req).catch(() => ({}));
      const wu = b.worldUV === true ? prof?.bake?.worldUV || true : b.worldUV && typeof b.worldUV === 'object' ? { tile: b.worldUV } : undefined;
      let r;
      try { r = writeBake(sceneDoc, prof, out, wu === undefined ? {} : { worldUV: wu }); } catch (e) { if (/worldUV/.test(String(e?.message))) return json(res, 400, { error: e.message }); throw e; }
      briefMark((br) => { const c = r.report.collisionMatch; br.baked = { at: new Date().toISOString(), hash: r.report.hash, pass: c.pass, holes: c.holes, maxDevM: c.maxDevM, dir: rel(out) }; });
      return json(res, 200, { dir: rel(out), report: r.report, files: r.files });
    }
    if (p === '/api/brief' && req.method === 'GET') {
      const g = briefGuide(url.searchParams.get('name') || sceneDoc.name);
      return g ? json(res, 200, g) : json(res, 404, { error: `브리프가 없습니다: ${url.searchParams.get('name') || sceneDoc.name}. brief_start로 시작합니다.` });
    }
    if (p === '/api/brief/start' && req.method === 'POST') {
      if (ask.job.running) return json(res, 409, { error: '에디터에서 부탁한 것을 만드는 중입니다. 끝난 뒤에 시작합니다.' });
      const b = await body(req);
      const name = String(b.name || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
      if (!name) return json(res, 400, { error: 'name이 필요합니다 (영문·숫자·_·-).' });
      let br = loadBrief(name), resumed = !!br;
      const sceneRel = `scenes/${name}.scene.json`;
      if (!br) { br = newBrief({ name, profile: b.profile && loadProfile(b.profile) ? b.profile : null, scene: sceneRel }); }
      // open the brief's scene in the editor: the saved file if there is one, otherwise a new empty scene
      let sc = null;
      try { sc = normalizeScene(JSON.parse(fs.readFileSync(sceneAt(br.scene), 'utf8'))); } catch {}
      if (!sc) sc = normalizeScene({ name, profile: br.profile, parts: [], views: DEFAULT_VIEWS, notes: [] });
      if (br.profile && !sc.profile) sc.profile = br.profile;
      if (JSON.stringify(sc) !== JSON.stringify(sceneDoc)) openDoc(sc, 'brief');
      if (!resumed) br.history.push({ at: new Date().toISOString(), to: 'concept', by: 'start' });
      saveBrief(br);
      const g = briefGuide(name);
      return json(res, 200, { resumed, ...g, profiles: fs.readdirSync(path.join(ROOT, 'profiles')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')) });
    }
    if (p === '/api/brief/answer' && req.method === 'POST') {
      const b = await body(req);
      const name = b.name || sceneDoc.name;
      const br = loadBrief(name);
      if (!br) return json(res, 404, { error: `브리프가 없습니다: ${name}` });
      const r = applyAnswer(br, b, new Date().toISOString());
      if (b.profile) {
        if (!loadProfile(b.profile)) return json(res, 400, { error: `게임 프로필이 없습니다: ${b.profile} (profiles/ 폴더)` });
        r.brief.profile = String(b.profile).replace(/[^a-zA-Z0-9_-]/g, '');
        r.changes.push(`게임 프로필 ${r.brief.profile}`);
        if (sceneDoc.name === name && sceneDoc.profile !== r.brief.profile) { pushHistory(); sceneDoc = normalizeScene({ ...sceneDoc, profile: r.brief.profile }); broadcast({ type: 'scene', scene: sceneDoc, source: 'brief' }); }
      }
      saveBrief(r.brief);
      const g = briefGuide(name);
      return json(res, 200, { changes: r.changes, warnings: r.warnings, ...g });
    }
    if (p === '/api/brief/confirm' && req.method === 'POST') {
      const b = await body(req);
      const name = b.name || sceneDoc.name;
      const br = loadBrief(name);
      if (!br) return json(res, 404, { error: `브리프가 없습니다: ${name}` });
      const r = confirmGate(br, briefCtx(br), b, new Date().toISOString());
      if (!r.ok) return json(res, 400, { error: r.error });
      saveBrief(r.brief);
      return json(res, 200, { message: r.message, ...briefGuide(name) });
    }
    if (p === '/api/brief/reopen' && req.method === 'POST') {
      const b = await body(req);
      const name = b.name || sceneDoc.name;
      const br = loadBrief(name);
      if (!br) return json(res, 404, { error: `브리프가 없습니다: ${name}` });
      const r = reopen(br, b.reason, new Date().toISOString());
      if (!r.ok) return json(res, 400, { error: r.error });
      saveBrief(r.brief);
      return json(res, 200, { message: r.message, ...briefGuide(name) });
    }
    // reference images (M9)
    if (p.startsWith('/api/ref/') && req.method === 'POST') {
      const b = await body(req);
      const br = loadBrief(b.name || sceneDoc.name);
      const pick = () => {
        if (b.ref) { const r = br?.refs.find((x) => x.id === b.ref); if (!r) throw new Error(`브리프에 없는 참고 이미지입니다: ${b.ref}. 있는 것: ${(br?.refs || []).map((x) => x.id).join(', ') || '없음'}`); return r; }
        if (b.file) return { file: b.file, kind: b.kind === 'topdown' ? 'topdown' : 'perspective' };
        throw new Error('ref(브리프의 참고 이미지 id)나 file이 필요합니다.');
      };
      const b64 = (imgs) => Object.fromEntries(Object.entries(imgs).map(([k, v]) => [k, v.toString('base64')]));
      try {
        if (p === '/api/ref/add') {
          if (!br) return json(res, 400, { error: '브리프가 없습니다. brief_start로 먼저 시작합니다.' });
          const r = await addRef(ROOT, br.name, b.file, b.kind);
          const a2 = applyAnswer(br, { refs: [{ file: r.file, kind: r.kind, note: b.note }] }, new Date().toISOString());
          saveBrief(a2.brief);
          const added = a2.brief.refs.find((x) => x.file === r.file);
          return json(res, 200, { ref: added, size: [r.w, r.h] });
        }
        if (p === '/api/ref/palette') {
          const view = b.view || 'hero';
          const stats = sceneDoc.views[view] ? await materialStats(await renderMaterialStats(PORT, sceneDoc, view)) : null;
          const r = await refPalette(ROOT, pick().file, sceneDoc, b.k || 6, stats);
          return json(res, 200, { ...r.info, view: stats ? view : null, images: b64(r.images) });
        }
        if (p === '/api/ref/layout') { const r = await refLayout(ROOT, pick().file, sceneDoc, Number(b.sizeM) || 100, { ...(b.treeGen ? { treeGen: b.treeGen } : {}), ...(b.rockGen ? { rockGen: b.rockGen } : {}) }); return json(res, 200, { ...r.info, images: b64(r.images) }); }
        if (p === '/api/ref/compare') {
          const rf = pick();
          const render = async (sc, v, size) => (await renderScene(PORT, sc, [v], { ...size, select: null })).shots[0].jpeg;
          const r = await refCompare(ROOT, rf.file, b.kind || rf.kind, sceneDoc, { view: b.view || 'hero', sizeM: Number(b.sizeM) || 100, render });
          const h = buildScene(sceneDoc).hash;
          briefMark((x) => { x.compared = { ...(x.compared || {}), [h]: { ref: rf.id || rf.file, at: new Date().toISOString(), ...(r.info.overlap ? { overlap: r.info.overlap } : { paletteDistance: r.info.paletteDistance }) } }; });
          return json(res, 200, { ...r.info, images: b64(r.images) });
        }
      } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
    }
    if (p === '/api/maps' && req.method === 'GET') {
      const list = maps.list();
      if (ask.job.running && !list.some((m) => m.name === sceneDoc.name)) list.unshift({ name: sceneDoc.name, title: maps.title(sceneDoc, sceneDoc.name), gameName: maps.home(sceneDoc.name)?.name, saved: Date.now() }); // being made, nothing to save yet
      return json(res, 200, { maps: list, games: maps.games().map(({ key, name, dir, missing }) => ({ key, name, dir, missing })), canPick: canPickFolder, busy: ask.job.running ? ask.scene : null, canAsk: ask.state().available });
    }
    if (p.startsWith('/api/maps/picture/')) {
      const f = await mapPicture(p.split('/').pop()).catch(() => null);
      if (f) return serveFile(res, f);
      res.writeHead(404); return res.end();
    }
    if (p.startsWith('/api/maps/') && req.method === 'POST') {
      if (fromElsewhere(req)) return json(res, 403, { error: '다른 사이트에서 온 요청은 받지 않습니다.' });
      const b = await body(req);
      try {
        const r = await mapAction(p.slice('/api/maps/'.length), b);
        return r ? json(res, 200, r) : json(res, 404, { error: '없는 주소입니다.' });
      } catch (e) { return json(res, 400, { error: String(e.message || e), code: e.code }); }
    }
    if (p === '/api/ask' && req.method === 'GET') return json(res, 200, askState());
    if (p.startsWith('/api/ask') && req.method === 'POST') {
      if (fromElsewhere(req)) return json(res, 403, { error: '다른 사이트에서 온 요청은 받지 않습니다.' });
      const b = await body(req);
      try {
        if (p === '/api/ask') startAsk(b);
        else if (p === '/api/ask/stop') ask.stop();
        else if (p === '/api/ask/revert') {
          if (ask.job.running) throw new Error('만드는 중에는 되돌릴 수 없습니다. 먼저 멈춰 주세요.');
          if (!askBefore) throw new Error('되돌릴 부탁이 없습니다.');
          if (sceneDoc.name !== ask.scene) throw new Error('다른 맵이 열려 있습니다.');
          const { scene, file, made } = askBefore; askBefore = null;
          if (made) { if (maps.has(sceneDoc.name)) maps.remove(sceneDoc.name); openDoc(scene, 'open'); sceneFile = file; } // the new map goes to the trash
          else { pushHistory(); sceneDoc = scene; broadcast({ type: 'scene', scene, source: 'undo' }); }
          ask.onChange();
        } else return json(res, 404, { error: '없는 주소입니다.' });
        return json(res, 200, askState());
      } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
    }
    if (p === '/api/scene/sketch') {
      const r = sceneSketch(sceneDoc, Number(url.searchParams.get('sizeM')) || 100, Math.min(800, Number(url.searchParams.get('px')) || 400));
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      return res.end(r.png);
    }
    if (p === '/api/scene/open' && req.method === 'POST') {
      // open a map, or a scene file inside this folder (outputs/makerhub/...) for hand editing; saving writes back to it
      const b = await body(req);
      if (b.file === `scenes/${sceneDoc.name}.scene.json` && !openFile() && (autosaves() || ask.job.running)) return json(res, 200, { file: b.file, auto: true, scene: sceneDoc, url: `http://127.0.0.1:${PORT}/map/${sceneDoc.name}` }); // already open
      if (ask.job.running) return json(res, 409, { error: '부탁한 것을 만드는 중이라 다른 맵을 열 수 없습니다. 끝나거나 멈춘 뒤에 열어 주세요.' });
      const own = !!mapIn(b.file), f = own ? maps.file(mapIn(b.file)) : path.resolve(ROOT, String(b.file || ''));
      if (own) { maps.sync(mapIn(b.file)); await needShapes(f); } else if (!f.startsWith(ROOT + path.sep) || !f.endsWith('.scene.json')) return json(res, 400, { error: 'MapSmith 폴더 안의 .scene.json 파일만 열 수 있습니다.' });
      let raw; try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return json(res, 400, { error: `장면 파일을 읽지 못했습니다: ${e.message}` }); }
      const next = normalizeScene(raw);
      if (own) next.name = path.basename(f, '.scene.json'); // the file is the map
      if (JSON.stringify(next) !== JSON.stringify(sceneDoc)) openDoc(next, 'open');
      sceneFile = own ? null : { file: f, name: next.name };
      return json(res, 200, { file: own ? b.file : rel(f), auto: AGENT_FILES && own, scene: sceneDoc, url: own ? `http://127.0.0.1:${PORT}/map/${next.name}` : `http://127.0.0.1:${PORT}/scene?file=${encodeURIComponent(rel(f))}` });
    }
    if (p === '/api/scene/save' && req.method === 'POST') {
      return json(res, 200, { file: saveScene() });
    }
    if (p === '/scene' || p === '/scene.html' || /^\/map\/[\w-]+$/.test(p)) return serveFile(res, path.join(ROOT, 'src/editor/scene.html'));
    if (p === '/bakeview') return serveFile(res, path.join(ROOT, 'src/editor/bakeview.html'));
    if (p === '/api/check') return json(res, 200, summary(current()));
    if (p === '/api/render.png') {
      const c = current();
      const img = renderTopdown(c.map, { scale: Math.min(4, Math.max(1, Number(url.searchParams.get('scale')) || 2)), paths: url.searchParams.get('paths') === '0' ? null : c.checks.paths, base: url.searchParams.get('base') === '1' });
      const png = encodePNG({ width: img.width, height: img.height, colorType: 6, bitDepth: 8, pixels: new Uint8Array(img.data.buffer) }, (b) => zlib.deflateSync(b));
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      return res.end(png);
    }
    if (p === '/api/export' && req.method === 'POST') {
      const b = await body(req);
      const name = String(b.name || spec.name).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'map';
      const c = current();
      const r = writeExport(c.map, path.join(ROOT, 'exports', name), { checks: c.checks });
      return json(res, 200, { dir: path.relative(ROOT, r.dir).replaceAll('\\', '/'), files: r.files, exportMs: r.exportMs, ok: r.checks.ok, passed: r.checks.passed, total: r.checks.total });
    }
    if (p === '/api/snapshot' && req.method === 'POST') {
      // ask the open editor for a screenshot of its 3D view
      if (!clients.size) return json(res, 409, { error: '열린 에디터가 없습니다. 브라우저에서 에디터를 열어 주세요.' });
      const id = Math.random().toString(36).slice(2);
      const b = await body(req);
      const got = new Promise((ok) => { snapshots.set(id, ok); setTimeout(() => { if (snapshots.delete(id)) ok(null); }, 15000); });
      broadcast({ type: 'snapshot', id, view: b.view || null });
      const dataUrl = await got;
      if (!dataUrl) return json(res, 504, { error: '에디터가 제때 답하지 않았습니다.' });
      return json(res, 200, { dataUrl });
    }
    if (p.startsWith('/api/snapshot/') && req.method === 'POST') {
      const id = p.split('/').pop();
      const b = await body(req);
      const ok = snapshots.get(id);
      if (ok) { snapshots.delete(id); ok(b.dataUrl); }
      return json(res, 200, { ok: !!ok });
    }
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ type: 'spec', spec, version, source: 'hello' })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    // static
    if (p === '/') return serveFile(res, path.join(ROOT, 'src/editor/maps.html'));
    if (p === '/field') return serveFile(res, path.join(ROOT, 'src/editor/index.html'));
    if (p.startsWith('/vendor/three/')) return serveFile(res, path.join(ROOT, 'node_modules/three', path.normalize(p.slice('/vendor/three/'.length)).replace(/^(\.\.[\\/])+/, '')));
    if (p.startsWith('/src/') || p.startsWith('/exports/') || p.startsWith('/media/') || p.startsWith('/profiles/') || p.startsWith('/assets/gen/') || p.startsWith('/parts/gen/')) {
      const f = path.join(ROOT, path.normalize(p).replace(/^(\.\.[\\/])+/, ''));
      if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
      return serveFile(res, f);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    json(res, 500, { error: String(e?.message || e) });
  }
});
// ---------- file workflow for agents without MCP (e.g. the MakerHub agent window) ----------
// The agent edits scenes/<name>.scene.json (approval card); we reload it, update open editors, and write
// scenes/.renders/<name>_<view>.jpg + <name>.status.json so the agent can Read what it changed.
const RENDER_DIR = path.join(SCENE_DIR, '.renders');
const AGENT_VIEWS = ['hero', 'play', 'edge'];
let lastFileScene = JSON.stringify(sceneDoc), agentBase = null, renderTimer = null;

function diffScenes(a, b) {
  const out = [], ia = new Map(a.parts.map((p) => [p.id, p])), ib = new Map(b.parts.map((p) => [p.id, p]));
  for (const [id, p] of ib) {
    const q = ia.get(id);
    if (!q) { out.push(`추가: ${id} (${p.part})`); continue; }
    for (const k of Object.keys(p.params)) if (JSON.stringify(p.params[k]) !== JSON.stringify(q.params[k])) out.push(`${id}.${k}: ${JSON.stringify(q.params[k])} → ${JSON.stringify(p.params[k])}`);
    if (JSON.stringify(p.at) !== JSON.stringify(q.at)) out.push(`${id}.at: [${q.at}] → [${p.at}]`);
    if (p.yaw !== q.yaw) out.push(`${id}.yaw: ${q.yaw} → ${p.yaw}`);
    if (!!p.hidden !== !!q.hidden) out.push(`${id}: ${p.hidden ? '숨김' : '보임'}`);
    if (JSON.stringify(p.edits || {}) !== JSON.stringify(q.edits || {})) out.push(`${id}: 손으로 고친 오브젝트 ${Object.keys(q.edits || {}).length}개 → ${Object.keys(p.edits || {}).length}개`);
  }
  for (const id of ia.keys()) if (!ib.has(id)) out.push(`삭제: ${id}`);
  if (b.notes.length > a.notes.length) for (const n of b.notes.slice(a.notes.length)) out.push(`결정 기록: ${n.text}`);
  return out;
}

function writeStatus(extra) {
  try {
    fs.mkdirSync(RENDER_DIR, { recursive: true });
    const built = buildScene(sceneDoc);
    const st = { updatedAt: new Date().toISOString(), scene: sceneDoc.name, hash: built.hash, checks: checkSummary(checkScene(sceneDoc, built)), tris: built.stats.tris, trisByRole: built.stats.trisByRole, parts: sceneDoc.parts.map((p) => p.id), selected: sceneSel, ...extra };
    fs.writeFileSync(path.join(RENDER_DIR, `${sceneDoc.name}.status.json`), JSON.stringify(st, null, 2));
  } catch (e) { console.error('status:', e.message); }
}

function agentOutputs(source) {
  if (!AGENT_FILES || source === 'render') return;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(async () => {
    const changes = agentBase ? diffScenes(agentBase, sceneDoc) : [];
    agentBase = structuredClone(sceneDoc);
    const extra = { source, changes, warnings: validateScene(sceneDoc) };
    try {
      const r = await renderScene(PORT, sceneDoc, AGENT_VIEWS.filter((v) => sceneDoc.views[v]), { select: sceneSel });
      fs.mkdirSync(RENDER_DIR, { recursive: true });
      const files = [];
      for (const x of r.shots) { const f = path.join(RENDER_DIR, `${sceneDoc.name}_${x.view}.jpg`); fs.writeFileSync(f, x.jpeg); files.push(path.relative(ROOT, f).split(path.sep).join('/')); }
      // automatic renders for file-based agents are not counted as shown to the person (brief gates need an explicit render)
      writeStatus({ ...extra, renders: files });
    } catch (e) { writeStatus({ ...extra, renderError: String(e.message || e) }); }
  }, 600);
}

if (AGENT_FILES) {
  fs.mkdirSync(SCENE_DIR, { recursive: true });
  const timers = new Map();
  fs.watch(SCENE_DIR, (evt, file) => {
    if (!file || !file.endsWith('.scene.json')) return;
    clearTimeout(timers.get(file));
    timers.set(file, setTimeout(() => reread(path.join(SCENE_DIR, file)), 300));
  });
  // a game's map: look at the open map's file only. A watcher would keep the person from renaming the game folder.
  let last = '', done = '';
  setInterval(() => {
    if (!maps.home(sceneDoc.name)) return;
    const f = maps.find(sceneDoc.name); if (!f) return;
    const now = `${f} ${fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs}`;
    if (now === last && now !== done) { done = now; reread(f); } // the same twice: writing has finished
    last = now;
  }, 500).unref();
  async function reread(f) {
      const file = path.basename(f);
      await needShapes(f);
      let text;
      try { text = fs.readFileSync(f, 'utf8'); } catch { return; }
      let raw;
      try { raw = JSON.parse(text); } catch (e) { writeStatus({ source: 'file', file, error: `장면 파일 JSON을 읽지 못했습니다: ${e.message}` }); return; }
      const next = normalizeScene(raw);
      if (next.name !== sceneDoc.name && file !== `${sceneDoc.name}.scene.json`) return; // another scene file; not the open one
      const key = JSON.stringify(next);
      if (key === JSON.stringify(sceneDoc) || key === lastFileScene) return;
      lastFileScene = key;
      pushHistory();
      sceneDoc = next;
      console.log(`장면 파일이 바뀌어 다시 읽었습니다: ${file}`);
      broadcast({ type: 'scene', scene: sceneDoc, source: 'file' });
  }
}

server.listen(PORT, '127.0.0.1', () => { console.log(`MapSmith 내 맵: http://127.0.0.1:${PORT}/`); if (AGENT_FILES) agentOutputs('start'); });
