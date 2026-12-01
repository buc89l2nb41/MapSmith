// Headless renders of the current scene for agents (MCP scene_render). One Chrome page stays open and is reused.
// It loads the real scene editor in clean mode, so pictures match what the person sees.
import fs from 'node:fs';
import { chromium } from 'playwright-core';

let browser = null, page = null, base = null, busy = Promise.resolve();
const CHROME = [process.env.MAPSMITH_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'];

async function ensure(port, w, h) {
  if (page && !page.isClosed()) { await page.setViewportSize({ width: w, height: h }); return; }
  const exe = CHROME.find((p) => p && fs.existsSync(p));
  if (!exe) throw new Error('Chrome이나 Edge를 찾지 못했습니다. 설치하거나 MAPSMITH_CHROME에 경로를 적어 주세요.');
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  page = await browser.newPage({ viewport: { width: w, height: h } });
  base = `http://127.0.0.1:${port}`;
  await page.goto(`${base}/scene?clean=1&norender-sync=1`);
  await page.waitForFunction(() => document.body.dataset.ready);
}

// scene: normalized scene; views: names; returns [{ view, jpeg: Buffer, ms }]
export function renderScene(port, scene, views, { w = 1280, h = 720, select = null } = {}) {
  const job = busy.then(async () => {
    await ensure(port, w, h);
    const t0 = Date.now();
    await page.evaluate(([s, sel]) => { window.mapsmithScene.load(s); window.mapsmithScene.select(sel); }, [scene, select]);
    const out = [];
    for (const v of views) {
      const t1 = Date.now();
      await page.evaluate((name) => window.mapsmithScene.setView(name), v);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const jpeg = await page.screenshot({ type: 'jpeg', quality: 85 });
      out.push({ view: v, jpeg, ms: Date.now() - t1 });
    }
    return { shots: out, loadMs: Date.now() - t0, hash: await page.evaluate(() => document.body.dataset.hash) };
  });
  busy = job.catch(() => {});
  return job;
}

// rendered colour per material from one view: a normal shot and a material id shot from the same camera
export function renderMaterialStats(port, scene, view, { w = 640, h = 360 } = {}) {
  const job = busy.then(async () => {
    await ensure(port, w, h);
    await page.evaluate((s) => window.mapsmithScene.load(s), scene);
    await page.evaluate((name) => window.mapsmithScene.setView(name), view);
    const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await frames();
    const normal = await page.screenshot({ type: 'png' });
    const idMap = await page.evaluate(() => window.mapsmithScene.idPass(true));
    await frames();
    const ids = await page.screenshot({ type: 'png' });
    await page.evaluate(() => window.mapsmithScene.idPass(false));
    return { normal, ids, idMap };
  });
  busy = job.catch(() => {});
  return job;
}

// the asset alone, 5 shape variants in a row
export function renderShowcase(port, scene, assetId, { w = 1280, h = 720 } = {}) {
  const job = busy.then(async () => {
    await ensure(port, w, h);
    const t0 = Date.now();
    await page.evaluate(async ([s, id]) => { await window.mapsmithScene.reloadGenerators(); window.mapsmithScene.load(s); window.mapsmithScene.showcase(id); }, [scene, assetId]);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 85 });
    await page.evaluate(() => window.mapsmithScene.showcase(null));
    return { jpeg, ms: Date.now() - t0 };
  });
  busy = job.catch(() => {});
  return job;
}

export async function closeRenderer() { if (browser) await browser.close(); browser = page = null; }
