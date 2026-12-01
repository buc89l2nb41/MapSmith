// Unreal adapter: bring a MapSmith export into UE 5.4 as a real Landscape with paint layers and props.
//
//   node adapters/unreal/push.mjs exports/<name> [--project <UE project dir>] [--mcp <url>] [--no-launch]
//
// Needs the PromptEditor plugin's project (default ../PromptEditor, next to this folder). If the editor is not running,
// this starts it with the Python plugin enabled and runs adapters/unreal/ue_listener.py inside it.
// Steps: copy files under <project>/Saved/MapSmith/<name> -> PromptEditor MCP new_level + create_landscape
// (size, quads and layers from map.json) -> drop a job file -> the in-editor listener imports heights,
// weights and props, checks heights with line traces, takes screenshots -> result copied back to the export.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PNG } from 'pngjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dir = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
const project = path.resolve(opt('--project', process.env.MAPSMITH_UE_PROJECT || '../PromptEditor'));
const mcp = opt('--mcp', 'http://127.0.0.1:18765/mcp');
const editorExe = opt('--editor', process.env.MAPSMITH_UE_EDITOR || 'D:/Program Files/Epic Games/UE_5.4/Engine/Binaries/Win64/UnrealEditor.exe');
const LISTENER = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'ue_listener.py');
if (!dir) { console.error('usage: node adapters/unreal/push.mjs exports/<name> [--project dir] [--mcp url] [--no-launch]'); process.exit(2); }

const meta = JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8'));
const placement = JSON.parse(fs.readFileSync(path.join(dir, 'placement.json'), 'utf8'));
const name = meta.name;
const label = `MS_${name}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[${new Date().toLocaleTimeString('ko-KR')}] ${m}`);
const t0 = Date.now();
const log = { name, project, mcp, steps: [] };

let reqId = 0;
async function call(tool, a = {}) {
  const ts = performance.now();
  const res = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++reqId, method: 'tools/call', params: { name: tool, arguments: a } }) });
  const body = await res.json();
  if (body.error) throw new Error(`${tool}: ${body.error.message || JSON.stringify(body.error)}`);
  const text = (body.result?.content || []).map((c) => c.text).filter(Boolean).join('\n');
  if (body.result?.isError) throw new Error(`${tool}: ${text}`);
  log.steps.push({ tool, ms: Math.round(performance.now() - ts), result: text.slice(0, 600) });
  say(`${tool}: ${text.split('\n')[0].slice(0, 160)}`);
  return text;
}
const mcpUp = async () => { try { await call('get_editor_world_name'); return true; } catch { return false; } };
const heart = path.join(project, 'Saved', 'MapSmith', 'listener.json');
const listenerUp = () => { try { return Date.now() / 1000 - JSON.parse(fs.readFileSync(heart, 'utf8')).t < 5; } catch { return false; } };

try {
  // 1) files under the project
  const src = path.join(project, 'Saved', 'MapSmith', name);
  fs.mkdirSync(src, { recursive: true });
  for (const f of ['heightmap.png', 'heightmap_rg.png', 'splat.png', 'prop_kit.glb', 'pois.glb', 'map.json', 'placement.json']) fs.copyFileSync(path.join(dir, f), path.join(src, f));

  // 2) editor with the listener
  if (!listenerUp()) {
    if (await mcpUp()) throw new Error('언리얼 에디터가 Python 리스너 없이 켜져 있습니다. 에디터를 닫고 다시 실행해 주세요 (이 스크립트가 Python 플러그인을 켜서 엽니다).');
    if (args.includes('--no-launch')) throw new Error('언리얼 에디터가 꺼져 있습니다.');
    if (!fs.existsSync(editorExe)) throw new Error(`UnrealEditor.exe를 찾지 못했습니다: ${editorExe} (--editor로 경로를 주세요)`);
    const uproject = fs.readdirSync(project).find((f) => f.endsWith('.uproject'));
    say(`언리얼 에디터를 켭니다: ${uproject}`);
    spawn(editorExe, [path.join(project, uproject), '-EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities', `-ExecCmds=py ${LISTENER.replaceAll('\\', '/')}`] /* no inner quotes: UE drops a quoted path inside ExecCmds */, { detached: true, stdio: 'ignore' }).unref();
    const until = Date.now() + 15 * 60 * 1000;
    while (!(listenerUp() && (await mcpUp()))) {
      if (Date.now() > until) throw new Error('15분 안에 에디터가 준비되지 않았습니다.');
      await sleep(3000);
    }
    log.launchMs = Date.now() - t0;
    say(`에디터 준비됨 (${(log.launchMs / 1000).toFixed(0)} s)`);
  }

  // 3) landscape shell from PromptEditor (flat, edit layers off, layer-blend material)
  const ue = meta.unreal;
  await call('new_level');
  const layers = ['Grass', 'Rock', 'Path', 'Sand'];
  const colors = ['#4f7d36', '#6f675f', '#a98d62', '#cdb98a'];
  await call('create_landscape', { label, x: 0, y: 0, z: 0, size: meta.size_m, scale: ue.scaleXY_cm, quads: 63, sections: 1, layers: layers.map((l, k) => `${l}=${colors[k]}`).join(';'), tiling: 6 });

  // 4) job for the listener: expected pixel values so it can wait for shaders, and checkpoints for line traces
  const hp = PNG.sync.read(fs.readFileSync(path.join(dir, 'heightmap.png')), { skipRescale: true });
  const sp = PNG.sync.read(fs.readFileSync(path.join(dir, 'splat.png')));
  const res = meta.resolution, chH = hp.data.length / (res * res);
  const pts = [];
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) pts.push([Math.round((i + 0.5) * res / 5), Math.round((j + 0.5) * res / 5)]);
  const samples = {
    height: pts.map(([x, y]) => [x, y, hp.data[(y * res + x) * chH]]),
    weight: pts.map(([x, y]) => [x, y, [0, 1, 2, 3].map((c) => sp.data[(y * res + x) * 4 + c])]),
  };
  const checkpoints = placement.pois.map((p) => ({ id: p.id, ue: [p.x * 100, -p.y * 100, p.z * 100] }));
  const W = meta.size_m * 100;
  const look = (from, to) => {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    return { loc: from, rot: [Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI, Math.atan2(d[1], d[0]) * 180 / Math.PI, 0] };
  };
  const vil = checkpoints.find((c) => c.id.startsWith('village'))?.ue || [0, 0, 0];
  const cameras = [look([-0.62 * W, 0.72 * W, 0.55 * W], [0, -0.05 * W, 0]), look([vil[0] - 4000, vil[1] + 4500, vil[2] + 1800], [vil[0] + 3000, vil[1] - 3000, vil[2] + 300])];
  const id = `${name}-${Date.now()}`;
  const jobs = path.join(project, 'Saved', 'MapSmith', 'jobs');
  fs.mkdirSync(jobs, { recursive: true });
  // instances in UE space: [x cm, y cm (north -> -Y), z cm, yaw deg, scale]
  const instances = {};
  for (const it of placement.instances) (instances[it.type] ||= []).push([+(it.x * 100).toFixed(1), +(-it.y * 100).toFixed(1), +(it.z * 100).toFixed(1), it.yaw, it.s]);
  // ground detail from the neutral detail.bin (float32 LE records, layout in map.json)
  const detail = {};
  const dm = meta.detail;
  const db = fs.readFileSync(path.join(dir, dm.file));
  const df = new Float32Array(db.buffer, db.byteOffset, db.byteLength / 4);
  for (let k = 0; k < df.length; k += dm.stride) (detail[dm.types[df[k + 5]]] ||= []).push([+(df[k] * 100).toFixed(1), +(-df[k + 1] * 100).toFixed(1), +(df[k + 2] * 100).toFixed(1), +df[k + 3].toFixed(1), +df[k + 4].toFixed(3)]);
  const job = { instances, detail, detailCull_cm: [6000, 12000], waterLevel_cm: meta.waterLevel_m * 100, id, name, label, dir: src.replaceAll('\\', '/'), res, unreal: ue, layers, samples, checkpoints, cameras, shotW: 1600, shotH: 900 };
  fs.writeFileSync(path.join(jobs, `${id}.job.json`), JSON.stringify(job, null, 1));
  // a background editor throttles rendering, which stalls screenshots: bring its window to the front
  spawn('powershell', ['-NoProfile', '-Command', "$p = Get-Process UnrealEditor -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }"], { stdio: 'ignore' });
  say('가져오기 작업을 넘겼습니다. 에디터 안에서 높이·레이어·소품을 넣는 중입니다…');

  // 5) wait for the result
  const out = path.join(jobs, `${id}.result.json`);
  const until = Date.now() + 15 * 60 * 1000;
  while (!fs.existsSync(out)) { if (Date.now() > until) throw new Error('15분 안에 결과가 오지 않았습니다.'); await sleep(1000); }
  await sleep(300);
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  log.result = result;
  if (!result.ok) throw new Error(`에디터 안에서 실패했습니다: ${result.error}\n${result.trace || ''}`);
  // screenshots: one small job per camera; the editor writes the file a frame or two after the job returns
  result.screenshots = [];
  for (const [k, camera] of cameras.entries()) {
    const file = path.join(src, `unreal_${k}.png`).split(path.sep).join('/');
    if (fs.existsSync(file)) fs.rmSync(file);
    const sid = `${id}-shot${k}`;
    const ts = Date.now();
    fs.writeFileSync(path.join(jobs, `${sid}.job.json`), JSON.stringify({ id: sid, kind: 'shot', camera, file, w: 1600, h: 900 }));
    while (!fs.existsSync(file) && Date.now() - ts < 180000) await sleep(500);
    await sleep(500);
    if (fs.existsSync(file)) { fs.copyFileSync(file, path.join(dir, `unreal_${k}.png`)); result.screenshots.push(`unreal_${k}.png`); say(`스크린샷 ${k}: ${((Date.now() - ts) / 1000).toFixed(1)} s`); }
    else say(`스크린샷 ${k}을 받지 못했습니다.`);
  }
  // expected world Z range from the source heightmap: v / 65535 * hMax metres
  let vmin = 65535, vmax = 0;
  for (let i = 0; i < res * res; i++) { const v = hp.data[i * chH]; if (v < vmin) vmin = v; if (v > vmax) vmax = v; }
  const toCm = (v) => (v / 65535) * meta.heightRange_m[1] * 100;
  result.boundsCheck = { expectedMin_cm: +toCm(vmin).toFixed(1), expectedMax_cm: +toCm(vmax).toFixed(1), errMin_cm: +Math.abs(result.bounds.zMin_cm - toCm(vmin)).toFixed(1), errMax_cm: +Math.abs(result.bounds.zMax_cm - toCm(vmax)).toFixed(1), sizeX_expected_cm: meta.size_m * 100, sizeX_cm: result.bounds.sizeX_cm };
  say(`끝났습니다: 컴포넌트 ${result.components}개, 장소 메시 ${result.placeMeshes}개, HISM ${Object.entries(result.hism).map(([k, v]) => `${k} ${v.instances}/${v.expected}`).join(' · ')}, 높이 범위 ${result.bounds.zMin_cm}~${result.bounds.zMax_cm} cm (원본 ${result.boundsCheck.expectedMin_cm}~${result.boundsCheck.expectedMax_cm} cm), 너비 ${result.bounds.sizeX_cm} cm, 에디터 안 ${result.totalMs} ms`);
  log.ok = true;
} catch (e) {
  log.ok = false; log.error = String(e.message || e);
  console.error('실패:', log.error);
  process.exitCode = 1;
}
log.totalMs = Date.now() - t0;
fs.writeFileSync(path.join(dir, 'unreal_push.json'), JSON.stringify(log, null, 2));
