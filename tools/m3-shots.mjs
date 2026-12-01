// M3 screenshots: the scene editor with its check panel, for the good caldera and a deliberately broken copy.
//   node tools/m3-shots.mjs  -> media/m3/*.png, media/m3/checks.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 5194, OUT = 'media/m3', base = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const post = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
await post('/api/scene', { scene: JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), source: 'render' });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const shot = async (name, view) => {
  await page.evaluate((v) => window.mapsmithScene.setView(v), view);
  await page.waitForFunction(() => document.body.dataset.checks);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  return page.evaluate(() => document.body.dataset.checks);
};
await page.goto(`${base}/scene?view=hero`);
await page.waitForFunction(() => document.body.dataset.ready);
const good = await (await fetch(base + '/api/scene/check')).json();
console.log('good', await shot('caldera_checks_ok', 'hero'));
const broken = [{ op: 'set', id: 'bridge_nw', params: { width: 1.2 } }, { op: 'move', id: 'spawn_e', at: [6, -0.2, 1] }, { op: 'add', part: 'ledge', id: 'shelf_under_east', params: { deg: 335, startR: 23, length: 5, width: 5, topZ: -1 } }];
const before = await page.evaluate(() => document.body.dataset.ready);
await post('/api/scene/patch', { ops: broken, source: 'mcp' });
await page.waitForFunction((b) => document.body.dataset.ready !== b, before);
await page.waitForFunction(() => document.body.dataset.checks && !document.body.dataset.checks.startsWith('5/'));
const bad = await (await fetch(base + '/api/scene/check')).json();
console.log('broken', await shot('caldera_checks_broken', 'hero'));
await shot('caldera_checks_broken_edge', 'edge');
fs.writeFileSync(path.join(OUT, 'checks.json'), JSON.stringify({ good, broken: { ops: broken, ...bad } }, null, 2));
await browser.close();
srv.kill();
