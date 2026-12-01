// Port-free scene renders for the MakerHub plugin: Playwright drives Chrome over a pipe, and every page request
// (http://mapsmith.local/...) is answered from the repository files. The scene is served from memory.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { PluginError } from "./hub.ts";

const ORIGIN = "http://mapsmith.local";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json" };

export function findBrowser(): string | null {
  const list = [process.env.MAPSMITH_CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"];
  return list.find((p) => p && fs.existsSync(p)) ?? null;
}

// open the real scene editor (clean mode) on `scene` in a port-free page, run fn(page), close
export async function withScenePage<T>(root: string, scene: any, size: { w: number; h: number }, signal: AbortSignal, fn: (page: any) => Promise<T>): Promise<T> {
  const exe = findBrowser();
  if (!exe) throw new PluginError("missing_program", "Chrome이나 Edge를 찾지 못했습니다. 설치하거나 MAPSMITH_CHROME에 실행 파일 경로를 적어 주세요.");
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const stop = () => { browser.close().catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const page = await browser.newPage({ viewport: { width: size.w, height: size.h } });
    await page.route(`${ORIGIN}/**`, async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname;
      if (p === "/api/scene") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ scene }) });
      if (p.startsWith("/profiles/")) { const f = path.join(root, p); return fs.existsSync(f) ? route.fulfill({ contentType: "application/json", body: fs.readFileSync(f) }) : route.fulfill({ status: 404, body: "" }); }
      if (p === "/api/assets/user") { const d = path.join(root, "assets", "gen"); return route.fulfill({ contentType: "application/json", body: JSON.stringify({ files: fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".js")) : [] }) }); }
      if (p === "/api/parts/user") { const d = path.join(root, "parts", "gen"); return route.fulfill({ contentType: "application/json", body: JSON.stringify({ files: fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".js")) : [] }) }); }
      if (p === "/api/events") return route.fulfill({ status: 204, body: "" });
      if (p.startsWith("/api/")) return route.fulfill({ contentType: "application/json", body: "{}" });
      const file = p === "/scene" ? path.join(root, "src/editor/scene.html")
        : p.startsWith("/vendor/three/") ? path.join(root, "node_modules/three", p.slice("/vendor/three/".length))
        : path.join(root, p);
      const rel = path.relative(root, file);
      if (rel.startsWith("..") || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
      return route.fulfill({ contentType: MIME[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
    });
    await page.goto(`${ORIGIN}/scene?clean=1`);
    await page.waitForFunction(() => (document.body as any).dataset.ready, null, { timeout: 30000 });
    return await fn(page);
  } catch (e: any) {
    if (signal.aborted) throw new PluginError("cancelled", "취소했습니다.");
    throw e instanceof PluginError ? e : new PluginError("internal", String(e?.message || e));
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
const frames = (page: any) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

export async function renderSceneViews(root: string, scene: any, views: string[], outDir: string, signal: AbortSignal,
  progress: (i: number, total: number, msg: string) => Promise<void>, size = { w: 1280, h: 720 }): Promise<{ files: string[]; hash: string; ms: Record<string, number> }> {
  await progress(1, views.length + 2, "화면을 준비하는 중입니다");
  return withScenePage(root, scene, size, signal, async (page) => {
    const files: string[] = [], ms: Record<string, number> = {};
    for (const [k, v] of views.entries()) {
      if (signal.aborted) throw new PluginError("cancelled", "취소했습니다.");
      const t0 = Date.now();
      await page.evaluate((name: string) => (window as any).mapsmithScene.setView(name), v);
      await frames(page);
      const f = `view_${v}.jpg`;
      fs.writeFileSync(path.join(outDir, f), await page.screenshot({ type: "jpeg", quality: 85 }));
      files.push(f); ms[v] = Date.now() - t0;
      await progress(k + 2, views.length + 2, `${v} 각도를 그렸습니다`);
    }
    const hash = await page.evaluate(() => (document.body as any).dataset.hash);
    return { files, hash, ms };
  });
}

// one view at a size, as JPEG
export function renderOne(root: string, scene: any, view: string, size: { w: number; h: number }, signal: AbortSignal): Promise<Buffer> {
  return withScenePage(root, scene, size, signal, async (page) => {
    await page.evaluate((name: string) => (window as any).mapsmithScene.setView(name), view);
    await frames(page);
    return page.screenshot({ type: "jpeg", quality: 85 });
  });
}

// normal shot + material id shot from the same camera (rendered colour per material)
export function materialShots(root: string, scene: any, view: string, signal: AbortSignal): Promise<{ normal: Buffer; ids: Buffer; idMap: Record<string, string> }> {
  return withScenePage(root, scene, { w: 640, h: 360 }, signal, async (page) => {
    await page.evaluate((name: string) => (window as any).mapsmithScene.setView(name), view);
    await frames(page);
    const normal = await page.screenshot({ type: "png" });
    const idMap = await page.evaluate(() => (window as any).mapsmithScene.idPass(true));
    await frames(page);
    const ids = await page.screenshot({ type: "png" });
    return { normal, ids, idMap };
  });
}
