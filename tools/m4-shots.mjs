// M4 screenshot: scene editor with the asset panel open on a map asset (showcase view).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
const PORT = 5195, base = `http://127.0.0.1:${PORT}`;
fs.mkdirSync('media/m4', { recursive: true });
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(`${base}/scene?view=edge`);
await page.waitForFunction(() => document.body.dataset.checks);
await page.evaluate(() => window.mapsmithScene.showcase('burnt_tree'));
await page.waitForTimeout(600);
await page.screenshot({ path: 'media/m4/editor_asset_panel.png' });
await browser.close();
srv.kill();
console.log('ok');
