// M2 check: replay a design conversation through the real MCP tools while recording the scene editor.
// The person's words are captions; every change is a real scene_* tool call (server/mcp.mjs over stdio).
//   node tools/m2-replay.mjs   -> media/m2/replay.webm, media/m2/replay.json, media/m2/step_*.jpg
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5193, OUT = 'media/m2';
const NL = String.fromCharCode(10);
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const scene0 = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
await fetch(`http://127.0.0.1:${PORT}/api/scene`, { method: 'POST', body: JSON.stringify({ scene: scene0, source: 'render' }) });

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(`http://127.0.0.1:${PORT}/scene?view=hero`);
await page.waitForFunction(() => document.body.dataset.ready);
const mcp = new Client({ name: 'm2-replay', version: '1' });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env, MAPSMITH_PORT: String(PORT) }, stderr: 'ignore' }));

// recorder: screenshots -> the ffmpeg that Playwright downloaded (VP9 webm)
const ff = ['1013', '1011', '1010'].map((v) => `D:/C_Drive_Junctions/ms_playwright/ffmpeg-${v}/ffmpeg-win64.exe`).find((p) => fs.existsSync(p));
const FPS = 15;
const enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-b:v', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', path.join(OUT, 'replay.webm')], { stdio: ['pipe', 'inherit', 'inherit'] });
let rec = true, frames = 0;
const t0v = Date.now();
const grab = (async () => {
  let last = null;
  while (rec) {
    const s = await page.screenshot({ type: 'jpeg', quality: 85 });
    const due = Math.floor(((Date.now() - t0v) / 1000) * FPS);
    while (frames < due) { enc.stdin.write(last || s); frames++; }
    last = s;
  }
})();

const cap = (who, text, tool = '') => page.evaluate(([a, b, c]) => window.mapsmithScene.caption(a, b, c), [who, text, tool]);
const view = (v) => page.evaluate((x) => window.mapsmithScene.setView(x), v);
const log = [];
async function step(say, tool, args, { v = null, hold = 2600, shot } = {}) {
  if (v) await view(v);
  await cap('사람', say);
  await sleep(1800);
  const before = await page.evaluate(() => document.body.dataset.ready);
  const t = performance.now();
  const r = await mcp.callTool({ name: tool, arguments: args });
  const toolMs = Math.round(performance.now() - t);
  const txt = r.content.filter((c) => c.type === 'text').map((c) => c.text).join(NL).split(NL);
  const changed = txt.filter((l) => l.startsWith('- ') || l.startsWith('되돌렸')).slice(0, 3).map((l) => l.replace(/^- /, '')).join(' · ');
  await page.waitForFunction((b) => document.body.dataset.ready !== b, before, { timeout: 5000 }).catch(() => {});
  const editorMs = Math.round(performance.now() - t);
  const shortArgs = args.ops ? args.ops.map((o) => `${o.op} ${o.id || o.part || ''}`.trim()).join(', ') : '';
  await cap('에이전트', changed || '바뀐 것 없음', `${tool}(${shortArgs})`);
  await sleep(hold);
  if (shot) await page.screenshot({ path: path.join(OUT, `step_${shot}.jpg`), type: 'jpeg', quality: 85 });
  const hash = await page.evaluate(() => document.body.dataset.hash);
  log.push({ say, tool, args, toolMs, editorMs, hash, result: txt.slice(0, 6) });
  console.log(`${say} -> ${tool} ${toolMs} ms (화면 반영 ${editorMs} ms) ${hash}`);
}
await sleep(800);
await step('다리에 난간 달아 줘', 'scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { rails: true } }, { op: 'set', id: 'bridge_nw', params: { rails: true } }], select: 'bridge_ne' }, { v: 'play', shot: '1_rails' });
await step('아냐, 떨어지기 쉽게 다시 빼 줘', 'scene_undo', {}, { shot: '2_undo' });
await step('곶 하나 더, 북서쪽에', 'scene_patch', { ops: [{ op: 'add', part: 'ledge', id: 'ledge_northwest', params: { deg: 250 }, after: 'ledge_west' }, { op: 'note', text: '곶 하나 더: 북서쪽(250°)', parts: ['ledge_northwest'] }], select: 'ledge_northwest' }, { v: 'hero', shot: '3_ledge' });
await step('다리 폭을 기획 장처럼 2.2 m로 해 봐', 'scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { width: 2.2 } }, { op: 'set', id: 'bridge_nw', params: { width: 2.2 } }], select: 'bridge_nw' }, { v: 'play', shot: '4_narrow' });
await step('장작 둘이 서기엔 좁네. 3.2 m로 돌려 줘', 'scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { width: 3.2 } }, { op: 'set', id: 'bridge_nw', params: { width: 3.2 } }, { op: 'note', text: '2.2 m를 다시 봤지만 둘이 나란히 서기 좁아 3.2 m 유지', parts: ['bridge_ne', 'bridge_nw'] }] }, { shot: '5_wide' });
await step('바깥 비탈에 탄 나무를 더 많이', 'scene_patch', { ops: [{ op: 'set', id: 'burnt_trees', params: { count: 110 } }], select: 'burnt_trees' }, { v: 'edge', shot: '6_trees' });
await cap('', '');
await view('hero');
await sleep(1500);
rec = false;
await grab;
enc.stdin.end();
await new Promise((r) => enc.on('close', r));
const final = await (await fetch(`http://127.0.0.1:${PORT}/api/scene`)).json();
fs.writeFileSync(path.join(OUT, 'replay.json'), JSON.stringify({ date: new Date().toISOString(), steps: log, finalParts: final.scene.parts.length, notes: final.scene.notes.length, history: final.history, seconds: +(frames / FPS).toFixed(1) }, null, 2));
fs.writeFileSync(path.join(OUT, 'caldera_after_replay.scene.json'), JSON.stringify(final.scene, null, 2));
console.log(`녹화 ${(frames / FPS).toFixed(1)} s, 부품 ${final.scene.parts.length}, 결정 기록 ${final.scene.notes.length}`);
await mcp.close();
await browser.close();
srv.kill();
