// M8: follow the brief guide from an empty map to a bundle, replaying how the caldera was made in conversation.
// The person's words are captions (taken from the real conversation); every step is a real MCP tool call
// (brief_* and scene_* in server/mcp.mjs over stdio) while the scene editor (with its brief panel) is recorded.
//   node tools/m8-replay.mjs   -> media/m8/replay.webm, replay.json, step_*.jpg, caldera2.brief.json, caldera2.scene.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5198, OUT = 'media/m8', NAME = 'caldera2';
const NL = String.fromCharCode(10);
fs.mkdirSync(OUT, { recursive: true });
for (const f of [`scenes/${NAME}.brief.json`, `scenes/${NAME}.scene.json`]) fs.rmSync(f, { force: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const mcp = new Client({ name: 'm8-replay', version: '1' });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env, MAPSMITH_PORT: String(PORT) }, stderr: 'ignore' }));

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });

// start the brief first so the editor opens on the new (empty) scene
const call = async (name, args) => {
  const t = performance.now();
  const r = await mcp.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  const txt = r.content.filter((c) => c.type === 'text').map((c) => c.text).join(NL);
  return { ms: Math.round(performance.now() - t), txt, isError: !!r.isError };
};
const log = [];
const first = await call('brief_start', { name: NAME });
log.push({ say: '(시작)', calls: [{ tool: 'brief_start', ms: first.ms, out: first.txt.split(NL).slice(0, 4) }] });
await page.goto(`http://127.0.0.1:${PORT}/scene`);
await page.waitForFunction(() => document.body.dataset.ready);

// recorder: screenshots -> the ffmpeg that Playwright downloaded (VP9 webm)
const ff = [process.env.MAPSMITH_FFMPEG, ...['1013', '1011', '1010'].map((v) => `D:/C_Drive_Junctions/ms_playwright/ffmpeg-${v}/ffmpeg-win64.exe`)].find((p) => p && fs.existsSync(p));
const FPS = 15;
const enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-b:v', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', path.join(OUT, 'replay.webm')], { stdio: ['pipe', 'inherit', 'inherit'] });
let rec = true, frames = 0, lastFrame = null;
const t0v = Date.now();
const grab = (async () => {
  while (rec) {
    const s = await page.screenshot({ type: 'jpeg', quality: 85, timeout: 8000 }).catch(() => lastFrame);
    const due = Math.floor(((Date.now() - t0v) / 1000) * FPS);
    while (frames < due) { if (s) enc.stdin.write(s); frames++; }
    if (s) lastFrame = s;
  }
})();
const cap = (who, text, tool = '') => page.evaluate(([a, b, c]) => window.mapsmithScene.caption(a, b, c), [who, text, tool]);
const view = (v) => page.evaluate((x) => window.mapsmithScene.setView(x), v);

// one turn: the person says something, the agent makes the listed tool calls
async function turn(say, calls, { v = null, hold = 2600, shot = null } = {}) {
  await cap('사람', say);
  await sleep(2200);
  const done = [];
  for (const [tool, args, show] of calls) {
    const r = await call(tool, args);
    if (r.isError && !show?.expectError) throw new Error(`${tool}: ${r.txt}`);
    done.push({ tool, ms: r.ms, error: r.isError || undefined, out: r.txt.split(NL).slice(0, 6) });
    const line = show?.say || r.txt.split(NL)[0];
    await cap('에이전트', line.slice(0, 140), tool);
    await sleep(show?.hold ?? 1400);
  }
  if (v) await view(v);
  await sleep(hold);
  if (shot && lastFrame) fs.writeFileSync(path.join(OUT, `step_${shot}.jpg`), lastFrame);
  log.push({ say, calls: done });
  console.log(`${say.slice(0, 40)} -> ${done.map((d) => `${d.tool} ${d.ms}ms${d.error ? '(거절)' : ''}`).join(', ')}`);
}

const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
const part = (id, over = {}) => { const p = cal.parts.find((x) => x.id === id); return { op: 'add', part: p.part, id: p.id, params: { ...p.params, ...over }, at: p.at, yaw: p.yaw }; };
const viewOps = Object.entries(cal.views).map(([n, v]) => ({ op: 'view', name: n, ...v }));

await sleep(1200);
await turn('통나무들이 장작이 되지 않으려고 서로 밀치는 게임 맵을 만들고 싶어. 다리가 있는 화산으로.', [
  ['brief_answer', { answers: { game: '통나무들이 장작이 되지 않으려고 서로 밀치는 파티 게임, 3인칭', place: '다리가 있는 화산' } }, { say: '적었습니다: 게임, 장소. 플레이·구조물·스타일을 더 여쭙니다' }],
], { shot: '1_concept' });
await turn('화산이 가끔 폭발해서 분화구에서 용암 덩어리가 나오고, 맞으면 불타면서 튕겨나가. 스타일은 게임에 맞춰 줘.', [
  ['brief_answer', { profile: 'bonkfire', answers: { play: '서로 밀쳐 떨어뜨리기. 분화구에서 용암 덩어리가 나옴', logic: '용암 덩어리 동작·불타기·튕겨나감은 게임 로직 (맵은 분위기만)', style: '게임과 같은 3단 툰 + 잉크 외곽선', structures: '분화구를 건너는 다리' } }, { say: '답이 모였고 게임 프로필(bonkfire)을 골라 ② 블록아웃으로 넘어갑니다' }],
  ['scene_patch', { ops: [...viewOps, part('crater'), part('lava'), part('bridge_ne', { rails: true, width: 2.2 }), part('bridge_nw', { rails: true, width: 2.2 })] }, { say: '부품으로 블록아웃: 화구 링, 용암, 다리 둘' }],
  ['scene_render', { views: ['hero', 'top'] }, { say: 'hero·top 그림을 보여 드립니다' }],
], { v: 'hero', shot: '2_blockout' });
await turn('다리는 맵에 붙어 있는 진짜 다리처럼. 떨어지기 쉽게 난간은 없고, 둘이 겹쳐도 설 만한 넓이로.', [
  ['scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { rails: false, width: 3.2 } }, { op: 'set', id: 'bridge_nw', params: { rails: false, width: 3.2 } }, { op: 'note', text: '다리: 림에 붙음, 난간 없음, 폭 3.2 m (캐릭터 둘)', parts: ['bridge_ne', 'bridge_nw'] }], select: 'bridge_ne' }, { say: '다리 난간 없앰, 폭 2.2 → 3.2 m' }],
  ['brief_answer', { answers: { avoid: '다리 난간' }, decisions: [{ text: '다리 폭 3.2 m, 난간 없음', why: '둘이 나란히 설 수 있고 떨어지기 쉽게' }], rejected: [{ text: '난간 있는 2.2 m 다리', why: '좁고, 난간이 있으면 안 떨어짐' }] }, { say: '결정과 버린 안을 적었습니다' }],
  ['scene_render', { views: ['play'] }, { say: 'play 각도 그림' }],
], { v: 'play', shot: '3_bridges' });
await turn('그림이 방향은 맞고, 낙사하는 구간도 있어야 해.', [
  ['scene_patch', { ops: [part('ledge_east'), part('ledge_west'), part('ash')] }, { say: '난간 없는 곶 둘 + 절벽 아래 화산재 구름' }],
  ['brief_answer', { decisions: [{ text: '낙사 구간: 림 바깥 절벽 + 곶 둘', why: '밀려 떨어지는 곳이 필요' }] }, { say: '결정 기록' }],
  ['brief_confirm', { gate: 'concept', quote: '좋아' }, { say: '확정 A는 아직: 바꾼 장면의 hero·top 그림을 먼저 보여 드려야 합니다', expectError: true, hold: 2400 }],
  ['scene_render', { views: ['hero', 'top'] }, { say: 'hero·top 그림을 보여 드립니다' }],
], { v: 'edge', shot: '4_ledges' });
await turn('아주 좋아', [
  ['brief_confirm', { gate: 'concept', quote: '아주 좋아' }, { say: '확정 A: 컨셉 — "아주 좋아". ③ 장면 다듬기로', hold: 2200 }],
], { v: 'hero', shot: '5_confirmA' });
await turn('바깥 비탈에 탄 나무, 림에 바위, 스폰 자리 넷.', [
  ['scene_patch', { ops: [...Object.entries(cal.assets).map(([id, a]) => ({ op: 'asset', id, gen: a.gen, params: a.params })), part('rim_rocks'), part('burnt_trees'), part('spawn_n'), part('spawn_e'), part('spawn_s'), part('spawn_w')] }, { say: '에셋 2종 + 흩뿌리기 + 스폰 4' }],
  ['scene_check', {}, { say: '맵 모양 검사' }],
  ['scene_render', { views: ['hero'] }, { say: 'hero 그림' }],
], { v: 'hero', shot: '6_refine' });
await turn('구워 줘', [
  ['brief_confirm', { gate: 'bake', quote: '구워 줘' }, { say: '확정 B: 굽기 — "구워 줘"' }],
  ['scene_bake', {}, { say: '게임 묶음으로 구웠습니다', hold: 2000 }],
  ['brief_next', {}, { say: '브리프 끝: 묶음이 나왔습니다' }],
], { v: 'hero', shot: '7_bake' });
await cap('', '');
await sleep(1500);
rec = false;
await grab;
enc.stdin.end();
await new Promise((r) => enc.on('close', r));
const brief = JSON.parse(fs.readFileSync(`scenes/${NAME}.brief.json`, 'utf8'));
fs.writeFileSync(path.join(OUT, `${NAME}.brief.json`), JSON.stringify(brief, null, 2));
const final = await (await fetch(`http://127.0.0.1:${PORT}/api/scene`)).json();
fs.writeFileSync(path.join(OUT, `${NAME}.scene.json`), JSON.stringify(final.scene, null, 2));
fs.writeFileSync(path.join(OUT, 'replay.json'), JSON.stringify({ date: new Date().toISOString(), seconds: +(frames / FPS).toFixed(1), stage: brief.stage, gates: brief.gates, decisions: brief.decisions.length, rejected: brief.rejected.length, baked: brief.baked, turns: log }, null, 2));
console.log(`녹화 ${(frames / FPS).toFixed(1)} s · 브리프 ${brief.stage} · 결정 ${brief.decisions.length} · 버린 안 ${brief.rejected.length} · 굽기 ${brief.baked?.pass ? '통과' : '실패'}`);
await mcp.close();
await browser.close();
srv.kill();
for (const f of [`scenes/${NAME}.brief.json`, `scenes/${NAME}.scene.json`]) fs.rmSync(f, { force: true });
fs.rmSync(path.join('exports', NAME), { recursive: true, force: true });
