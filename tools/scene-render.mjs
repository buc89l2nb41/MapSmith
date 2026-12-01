// Render a scene file from named views in headless Chrome (real editor code, clean mode).
//   node tools/scene-render.mjs scenes/caldera.scene.json [outDir] [view ...]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const [file = 'scenes/caldera.scene.json', outDir = 'media', ...want] = process.argv.slice(2);
const scene = JSON.parse(fs.readFileSync(file, 'utf8'));
const views = want.length ? want : Object.keys(scene.views || {});
const PORT = Number(process.env.MAPSMITH_PORT || 5192);
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
await fetch(`http://127.0.0.1:${PORT}/api/scene`, { method: 'POST', body: JSON.stringify({ scene, source: 'render' }) });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('page error:', e.message));
fs.mkdirSync(outDir, { recursive: true });
const out = [];
for (const v of views) {
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${PORT}/scene?clean=1&view=${v}`);
  await page.waitForFunction(() => document.body.dataset.ready);
  await page.waitForTimeout(300);
  const f = path.join(outDir, `${scene.name}_${v}.png`);
  await page.screenshot({ path: f });
  const hash = await page.evaluate(() => document.body.dataset.hash);
  out.push({ view: v, file: f, ms: Date.now() - t0, hash });
  console.log(`${v}: ${f} (${Date.now() - t0} ms, hash ${hash})`);
}
await browser.close();
srv.kill();
