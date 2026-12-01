// Unreal adapter for a MapSmith bake bundle (M6). Works in any UE 5.4 project with the Python plugin; no other plugin.
//
//   node adapters/unreal/push-bundle.mjs exports/<name>/bake [--project ../MapSmithUE] [--editor <UnrealEditor.exe>] [--no-launch]
//
// 1) copies the bundle under <project>/Saved/MapSmith/<name>/  2) starts the editor with adapters/unreal/ue_listener.py if needed
// 3) drops a 'bundle' job: new level, palette materials, static meshes with LOD1/2, HISM props, invisible collision, lights
// 4) the listener reports counts, triangles, bounds and traced standing heights; this script compares them with bundle.json
// 5) one 'shot' job per scene view (hero, play, edge) -> unreal_<view>.png next to the bundle. Result: unreal_bundle.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dir = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
if (!dir) { console.error('usage: node adapters/unreal/push-bundle.mjs exports/<name>/bake [--project dir] [--no-launch]'); process.exit(2); }
const project = path.resolve(opt('--project', process.env.MAPSMITH_UE_PROJECT || '../MapSmithUE'));
const editorExe = opt('--editor', process.env.MAPSMITH_UE_EDITOR || 'D:/Program Files/Epic Games/UE_5.4/Engine/Binaries/Win64/UnrealEditor.exe');
const LISTENER = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'ue_listener.py');
const bundle = JSON.parse(fs.readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
if (bundle.format !== 'mapsmith-bundle') throw new Error('bundle.json 형식이 아닙니다.');
const scene = JSON.parse(fs.readFileSync(path.join(dir, bundle.files.scene), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[${new Date().toLocaleTimeString('ko-KR')}] ${m}`);
const t0 = Date.now();
const log = { name: bundle.name, project, bundleVersion: bundle.version };
const heart = path.join(project, 'Saved', 'MapSmith', 'listener.json');
const listenerUp = () => { try { return Date.now() / 1000 - JSON.parse(fs.readFileSync(heart, 'utf8')).t < 5; } catch { return false; } };
const jobs = path.join(project, 'Saved', 'MapSmith', 'jobs');

async function job(body, waitMs = 15 * 60 * 1000) {
  fs.mkdirSync(jobs, { recursive: true });
  fs.writeFileSync(path.join(jobs, `${body.id}.job.json`), JSON.stringify(body));
  const out = path.join(jobs, `${body.id}.result.json`);
  const until = Date.now() + waitMs;
  while (!fs.existsSync(out)) { if (Date.now() > until) throw new Error(`${Math.round(waitMs / 60000)}분 안에 결과가 오지 않았습니다 (${body.id}).`); await sleep(1000); }
  await sleep(300);
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

// glTF metres -> UE cm with the axis map the listener measured ({UE_X: '+x', UE_Y: '-z', ...})
const mapper = (axis) => {
  const pick = (s) => { const k = 'xyz'.indexOf(s[1]); const sg = s[0] === '-' ? -1 : 1; return (p) => sg * p[k] * 100; };
  const X = pick(axis.UE_X), Y = pick(axis.UE_Y);
  return (p) => [X(p), Y(p), p[1] * 100];
};

try {
  const src = path.join(project, 'Saved', 'MapSmith', bundle.name);
  fs.rmSync(src, { recursive: true, force: true });
  fs.mkdirSync(src, { recursive: true });
  const files = ['bundle.json', ...bundle.files.lods.map((l) => l.file), bundle.files.props, bundle.files.instances, bundle.files.collision, bundle.files.palette, bundle.files.markers, bundle.files.scene];
  for (const t of bundle.files.textures || []) files.push(t);
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.copyFileSync(path.join(dir, f), path.join(src, f)); }

  if (!listenerUp()) {
    if (args.includes('--no-launch')) throw new Error('언리얼 에디터(리스너)가 꺼져 있습니다.');
    if (!fs.existsSync(editorExe)) throw new Error(`UnrealEditor.exe를 찾지 못했습니다: ${editorExe}`);
    const uproject = fs.readdirSync(project).find((f) => f.endsWith('.uproject'));
    if (!uproject) throw new Error(`.uproject가 없습니다: ${project}`);
    say(`언리얼 에디터를 켭니다: ${uproject}`);
    spawn(editorExe, [path.join(project, uproject), '-EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities', `-ExecCmds=py ${LISTENER.replaceAll('\\', '/')}`], { detached: true, stdio: 'ignore' }).unref();
    const until = Date.now() + 20 * 60 * 1000;
    while (!listenerUp()) { if (Date.now() > until) throw new Error('20분 안에 에디터가 준비되지 않았습니다.'); await sleep(3000); }
    log.launchMs = Date.now() - t0;
    say(`에디터 준비됨 (${(log.launchMs / 1000).toFixed(0)} s)`);
    await sleep(5000);
  }
  // the listener reloads itself when its file changes; wait until it runs the current file, or a job may use old code
  const want = fs.statSync(LISTENER).mtimeMs / 1000;
  for (const until = Date.now() + 60000; ;) {
    let hb = {}; try { hb = JSON.parse(fs.readFileSync(heart, 'utf8')); } catch {}
    if (Math.abs((hb.mtime || 0) - want) < 0.01 && !hb.busy) break;
    if (Date.now() > until) throw new Error('리스너가 최신 ue_listener.py를 다시 읽지 않았습니다.');
    await sleep(500);
  }
  spawn('powershell', ['-NoProfile', '-Command', "$p = Get-Process UnrealEditor -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }"], { stdio: 'ignore' });

  say('묶음 가져오기 작업을 넘겼습니다…');
  const id = `${bundle.name}-bundle-${Date.now()}`;
  const look = opt('--look', null); // 'real': Starter Content textures + Lumen lights (test project only)
  const r = await job({ id, kind: 'bundle', dir: src.replaceAll('\\', '/'), ...(look ? { look } : {}) });
  log.result = r;
  if (!r.ok) throw new Error(`에디터 안에서 실패했습니다: ${r.error}\n${r.trace || ''}`);

  // compare with bundle.json
  const E = bundle.expect;
  const triRows = bundle.statics.map((s) => ({ name: s.name, expected: s.trisPerLod, ue: r.statics[s.name]?.tris }));
  const triSum = (l) => triRows.reduce((a, t) => a + (t.ue?.[l] ?? 0), 0);
  const cmp = {
    staticMeshes: { expected: E.staticMeshes, ue: r.staticActors, pass: r.staticActors === E.staticMeshes },
    lodsPerMesh: { expected: E.trisPerLodStatic.length, ue: Math.min(...Object.values(r.statics).map((s) => s.lods)), pass: Object.values(r.statics).every((s) => s.lods === E.trisPerLodStatic.length) },
    trisPerLod: { expected: E.trisPerLodStatic, ue: E.trisPerLodStatic.map((_, l) => triSum(l)), pass: E.trisPerLodStatic.every((v, l) => Math.abs(triSum(l) - v) <= v * 0.01) },
    instances: { expected: E.instances, ue: r.instancePositions, hismMatch: Object.values(r.hism).every((h) => h.instances === h.expected), pass: r.instancePositions === E.instances && Object.values(r.hism).every((h) => h.instances === h.expected) },
    bounds: { maxErrCm: r.bounds.maxErrCm, pass: r.bounds.maxErrCm <= 1 },
    standing: { ...r.standing, pass: r.standing.hits === r.standing.samples && r.standing.maxDevCm <= r.standing.toleranceCm },
    axis: r.axis,
  };
  log.compare = cmp;
  log.triRows = triRows;
  log.ok = ['staticMeshes', 'lodsPerMesh', 'trisPerLod', 'instances', 'bounds', 'standing'].every((k) => cmp[k].pass);
  say(`정적 메시 ${r.staticActors}/${E.staticMeshes}, LOD 삼각형 ${cmp.trisPerLod.ue.join(' / ')} (묶음 ${E.trisPerLodStatic.join(' / ')}), 인스턴스 ${r.instancePositions}/${E.instances}, 경계 차이 ${r.bounds.maxErrCm} cm, 서는 자리 ${r.standing.hits}/${r.standing.samples} 최대 ${r.standing.maxDevCm} cm, 축 ${r.axis.UE_X},${r.axis.UE_Y},${r.axis.UE_Z} → ${log.ok ? '통과' : '실패'}`);

  // screenshots from the scene's own views
  const toUE = mapper(r.axis);
  const W = 1600, H = 900;
  log.shots = [];
  for (const v of ['hero', 'play', 'edge'].filter((k) => scene.views[k])) {
    const sv = scene.views[v];
    const from = toUE(sv.pos), to = toUE(sv.look);
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const hfov = (2 * Math.atan(Math.tan(((sv.fov || 40) * Math.PI) / 360) * (W / H)) * 180) / Math.PI; // three.js fov is vertical
    const camera = { loc: from, rot: [(Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180) / Math.PI, (Math.atan2(d[1], d[0]) * 180) / Math.PI, 0] };
    const file = path.join(src, `unreal_${v}.png`).split(path.sep).join('/');
    if (fs.existsSync(file)) fs.rmSync(file);
    const ts = Date.now();
    await job({ id: `${id}-${v}`, kind: 'shot', camera, file, w: W, h: H, fov: hfov, ...(look === 'real' ? { maxWait: 25 } : {}) }, 4 * 60 * 1000);
    while (!fs.existsSync(file) && Date.now() - ts < 60000) await sleep(500);
    await sleep(500);
    if (fs.existsSync(file)) { fs.copyFileSync(file, path.join(dir, `unreal_${v}.png`)); log.shots.push(`unreal_${v}.png`); say(`스크린샷 ${v}: ${((Date.now() - ts) / 1000).toFixed(1)} s`); }
    else say(`스크린샷 ${v}을 받지 못했습니다.`);
  }
  if (!log.ok) process.exitCode = 3;
} catch (e) {
  log.ok = false; log.error = String(e.message || e);
  console.error('실패:', log.error);
  process.exitCode = 1;
}
log.totalMs = Date.now() - t0;
fs.writeFileSync(path.join(dir, 'unreal_bundle.json'), JSON.stringify(log, null, 2));
