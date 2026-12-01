// Render a concept scene (concepts/<name>/index.html) in headless Chrome without opening a port.
//   node tools/concept.mjs caldera [hero|play|top ...]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [name = 'caldera', ...views] = process.argv.slice(2);
const ROOT = path.resolve('.');
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.route('http://concept.local/**', (route) => {
  const u = new URL(route.request().url());
  const file = u.pathname.startsWith('/vendor/three/') ? path.join(ROOT, 'node_modules/three', u.pathname.slice(14)) : path.join(ROOT, 'concepts', name, u.pathname === '/' ? 'index.html' : u.pathname);
  route.fulfill({ path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript' });
});
for (const v of views.length ? views : ['hero']) {
  await page.goto(`http://concept.local/?view=${v}`);
  await page.waitForFunction(() => document.body.dataset.ready === '1');
  const out = path.join('concepts', name, `${name}_${v}.png`);
  await page.screenshot({ path: out });
  console.log('wrote', out);
}
await browser.close();
