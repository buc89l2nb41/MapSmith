// Real screenshots, a demo recording, and browser timings from the actual editor in headless Chrome (GPU on).
//   node tools/media.mjs [shots|video|bench|all]      (writes media/ and media/bench.json)
// Starts its own editor server on MAPSMITH_PORT (default 5191) so it never touches a server you have open.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { generateMap } from '../src/core/generate.js';
import { PRESETS } from '../src/core/spec.js';

const what = process.argv[2] || 'all';
const PORT = Number(process.env.MAPSMITH_PORT || 5191);
const URL0 = `http://127.0.0.1:${PORT}/field`;
const OUT = 'media';
fs.mkdirSync(OUT, { recursive: true });
const exe = [process.env.MAPSMITH_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => p && fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const W = 1600, H = 900;

async function open(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, ...ctxOpts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(URL0);
  await page.waitForFunction(() => document.body.dataset.ready);
  return { ctx, page };
}
const ready = (page) => page.evaluate(() => window.mapsmith.waitIdle()).then(() => page.waitForTimeout(400));
async function setSpec(page, spec) {
  const before = await page.evaluate(() => document.body.dataset.ready);
  await page.evaluate((s) => window.mapsmith.setSpec(s), spec);
  await page.waitForFunction((b) => document.body.dataset.ready !== b, before);
  await ready(page);
}

if (what === 'bench' || what === 'all') {
  const { ctx, page } = await open();
  const bench = { date: new Date().toISOString().slice(0, 10), pc: 'i7-8086K, RTX 2060 SUPER, Windows 10', browser: await browser.version(), node: process.version, runs: {} };
  for (const res of [127, 253, 505]) {
    const spec = { ...PRESETS.field, res };
    const times = [], checkT = [];
    let hash = null;
    for (let k = 0; k < 6; k++) {
      await setSpec(page, { ...spec, seed: 1234 + (k % 2) * 0 });
      const d = await page.evaluate(() => ({ g: window.mapsmith.S.data.generateMs, c: window.mapsmith.S.data.checkMs, h: window.mapsmith.S.data.hash }));
      if (k > 0) { times.push(d.g); checkT.push(d.c); } // first run warms up
      hash = d.h;
      await page.evaluate(() => window.mapsmith.setSpec({ ...window.mapsmith.S.spec, seed: 4321 })); // force a change
      await ready(page);
    }
    const nodeT = [];
    let nodeHash = null;
    for (let k = 0; k < 4; k++) { const m = generateMap(spec); if (k) nodeT.push(m.totalMs); nodeHash = m.hash; }
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    bench.runs[res] = { browserGenerateMs: med(times), browserCheckMs: med(checkT), nodeGenerateMs: med(nodeT), browserHash: hash, nodeHash, sameHash: hash === nodeHash };
    console.log(res, bench.runs[res]);
  }
  fs.writeFileSync(path.join(OUT, 'bench.json'), JSON.stringify(bench, null, 2));
  await ctx.close();
}

if (what === 'shots' || what === 'all') {
  const { ctx, page } = await open();
  await setSpec(page, PRESETS.field);
  await page.evaluate(() => { window.mapsmith.cam('hero'); window.mapsmith.setSplit(0.5); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'editor_split.png') });
  await page.evaluate(() => window.mapsmith.setSplit(0));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'editor_after.png') });
  await page.evaluate(() => window.mapsmith.cam('low'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'editor_low.png') });
  await setSpec(page, PRESETS.highlands);
  await page.evaluate(() => { window.mapsmith.cam('hero'); window.mapsmith.setSplit(0); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'editor_highlands_fail.png') });
  for (const p of ['lakeland', 'woods']) {
    await setSpec(page, PRESETS[p]);
    await page.evaluate(() => { window.mapsmith.cam('hero'); window.mapsmith.setSplit(0); });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, `editor_${p}.png`) });
  }
  await ctx.close();
  console.log('shots written');
}

if (what === 'video' || what === 'all') {
  // Frames are grabbed with screenshots and piped to the ffmpeg that ships with Playwright (VP9 webm).
  const ff = [process.env.MAPSMITH_FFMPEG, ...['1013', '1011', '1010'].map((v) => `${process.env.PLAYWRIGHT_BROWSERS_PATH || 'D:/C_Drive_Junctions/ms_playwright'}/ffmpeg-${v}/ffmpeg-win64.exe`)].find((p) => p && fs.existsSync(p));
  if (!ff) throw new Error('ffmpeg를 찾지 못했습니다. MAPSMITH_FFMPEG에 경로를 주세요.');
  const { ctx, page } = await open();
  const FPS = 15;
  const enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-b:v', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', path.join(OUT, 'demo.webm')], { stdio: ['pipe', 'inherit', 'inherit'] });
  let recording = true, frames = 0;
  const t0v = Date.now();
  const grabber = (async () => {
    let last = null;
    while (recording) {
      const shot = await page.screenshot({ type: 'jpeg', quality: 85 });
      // keep wall-clock timing: repeat the frame until the timeline catches up
      const due = Math.floor(((Date.now() - t0v) / 1000) * FPS);
      while (frames < due) { enc.stdin.write(last || shot); frames++; }
      last = shot;
    }
  })();
  const cap = (t) => page.evaluate((x) => window.mapsmith.caption(x), t);
  await setSpec(page, PRESETS.field);
  await page.evaluate(() => { window.mapsmith.cam('hero'); window.mapsmith.setSplit(0.5); });
  await cap('MapSmith · 시드 하나로 3D 필드 맵을 만들고 검사합니다');
  await sleep(3500);
  await cap('왼쪽: 노이즈만 · 오른쪽: 침식 + 강 + 길 + 배치');
  for (let k = 0; k <= 60; k++) { await page.evaluate((v) => window.mapsmith.setSplit(v), 0.5 + 0.42 * Math.sin((k / 60) * Math.PI * 2)); await sleep(70); }
  await page.evaluate(() => window.mapsmith.setSplit(0.5));
  await cap('시드를 바꾸면 바로 다시 만듭니다 (같은 시드 = 같은 해시)');
  for (const s of [2024, 77, 31337, 1234]) { await setSpec(page, { ...PRESETS.field, seed: s }); await sleep(1300); }
  await cap('슬라이더를 끄는 동안 127 격자로 미리 보고, 놓으면 253으로 다시 만듭니다');
  for (let k = 0; k <= 24; k++) { await page.evaluate((v) => window.mapsmith.patch('water.level', +v.toFixed(2), true), 0.12 + 0.14 * Math.sin((k / 24) * Math.PI)); await sleep(160); }
  await page.evaluate(() => window.mapsmith.patch('water.level', 0.12, false)); await ready(page);
  for (let k = 0; k <= 20; k++) { await page.evaluate((v) => window.mapsmith.patch('scatter.forest', +v.toFixed(2), true), 0.45 + 0.4 * Math.sin((k / 20) * Math.PI)); await sleep(160); }
  await page.evaluate(() => window.mapsmith.patch('scatter.forest', 0.45, false)); await ready(page);
  await cap('highlands 예시: 검사기가 걸을 수 있는 땅·길 경사·물 비율을 실패로 판정합니다 (6/9)');
  await setSpec(page, PRESETS.highlands); await page.evaluate(() => window.mapsmith.setSplit(0)); await sleep(3500);
  // real MCP calls through server/mcp.mjs (stdio), the same path Claude Code uses
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const mcp = new Client({ name: 'media', version: '1' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env, MAPSMITH_PORT: String(PORT) }, stderr: 'ignore' }));
  const fixes = [
    ['MCP map_patch ① 길 낼 때 경사 한도 0.16 → 0.12', { road: { maxGrade: 0.12 } }],
    ['MCP map_patch ② 최대 높이 140 → 120, 둘레 산 1.1 → 0.7', { terrain: { height: 120, rim: 0.7 } }],
    ['MCP map_patch ③ 수면 0.08 → 0.14', { water: { level: 0.14 } }],
  ];
  for (const [text, patch] of fixes) {
    await cap(text);
    const before = await page.evaluate(() => document.body.dataset.ready);
    const r = await mcp.callTool({ name: 'map_patch', arguments: { patch } });
    console.log(text, '->', r.content[0].text.split(String.fromCharCode(10))[0]);
    await page.waitForFunction((b) => document.body.dataset.ready !== b, before); await ready(page); await sleep(2200);
  }
  await mcp.close();
  await cap('');
  await setSpec(page, PRESETS.field);
  await page.evaluate(() => { window.mapsmith.setSplit(0); window.mapsmith.orbit = true; });
  await cap('내보내기: 16bit 하이트맵 · 스플랫맵 · 배치 JSON · GLB → 언리얼 5.4 랜드스케이프');
  await sleep(5000);
  await cap('');
  await sleep(500);
  recording = false;
  await grabber;
  enc.stdin.end();
  await new Promise((r) => enc.on('close', r));
  await ctx.close();
  console.log('video written', path.join(OUT, 'demo.webm'), `${frames} frames, ${(frames / FPS).toFixed(1)} s`);
}

await browser.close();
srv.kill();
