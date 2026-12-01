// Before/after check of a bake: render the scene (editor, clean mode) and the baked GLB (bakeview) from the same views,
// measure pixel differences, and write side-by-side images.
//   node tools/bake-compare.mjs [scenes/caldera.scene.json] [exports/caldera/bake]  -> <bake>/compare_<view>.png, compare.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';

const [file = 'scenes/caldera.scene.json', dirArg] = process.argv.slice(2);
const scene = JSON.parse(fs.readFileSync(file, 'utf8'));
const dir = (dirArg || path.join('exports', scene.name, 'bake')).split(path.sep).join('/');
const PORT = 5196, base = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
// preview-only parts (size references, spawn rings) are never exported, so hide them in the "before" render too
const REF_PARTS = ['scaleRef', 'spawnPoint', 'assetShowcase'];
const shown = { ...scene, parts: scene.parts.map((p) => (REF_PARTS.includes(p.part) ? { ...p, hidden: true } : p)) };
await fetch(`${base}/api/scene`, { method: 'POST', body: JSON.stringify({ scene: shown, source: 'render' }) });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const W = 960, H = 540;
const page = await browser.newPage({ viewport: { width: W, height: H } });
const grab = async (url) => { await page.goto(url); await page.waitForFunction(() => document.body.dataset.ready); await page.waitForTimeout(400); return PNG.sync.read(await page.screenshot()); };
const out = { scene: scene.name, dir, note: '전 = 장면 에디터(미리보기 전용 부품 숨김), 후 = 베이크한 baked_full.glb를 다시 읽어 그림', views: {} };
for (const v of ['hero', 'play', 'edge', ...(process.argv.includes('--lods') ? [] : [])]) {
  const a = await grab(`${base}/scene?clean=1&view=${v}`);
  const b = await grab(`${base}/bakeview?clean=1&view=${v}&dir=${dir}`);
  let sum = 0, big = 0;
  const diff = new PNG({ width: W, height: H });
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    sum += (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2])) / 3;
    if (d > 24) big++;
    const k = Math.min(255, d * 4); diff.data[i] = k; diff.data[i + 1] = k * 0.3; diff.data[i + 2] = 0; diff.data[i + 3] = 255;
  }
  const n = a.data.length / 4;
  out.views[v] = { meanAbsDiff: +(sum / n).toFixed(2), pixelsOver24: +((big / n) * 100).toFixed(2) };
  // before | after | diff
  const comp = new PNG({ width: W * 3, height: H });
  for (let y = 0; y < H; y++) for (const [k, img] of [a, b, diff].entries()) img.data.copy(comp.data, (y * W * 3 + k * W) * 4, y * W * 4, (y + 1) * W * 4);
  fs.writeFileSync(path.join(dir, `compare_${v}.png`), PNG.sync.write(comp));
  console.log(`${v}: 평균 차이 ${out.views[v].meanAbsDiff}/255, 크게 다른 픽셀 ${out.views[v].pixelsOver24}%`);
}
// LOD renders from the hero view (static meshes only) for the report
for (const l of [0, 1, 2]) {
  await page.goto(`${base}/bakeview?clean=1&view=hero&dir=${dir}&lod=${l}`);
  await page.waitForFunction(() => document.body.dataset.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, `lod${l}_hero.png`) });
  out[`lod${l}Tris`] = Number(await page.evaluate(() => document.body.dataset.tris));
}
fs.writeFileSync(path.join(dir, 'compare.json'), JSON.stringify(out, null, 2));
await browser.close();
srv.kill();
