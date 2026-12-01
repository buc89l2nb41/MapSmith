// Node: read a reference image into { w, h, data: RGBA }. PNG with pngjs; JPEG/WebP/GIF/BMP through the local Chrome/Edge
// (a canvas decodes it), so no extra image library is needed. Also writes PNGs and side-by-side pictures.
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { chromium } from 'playwright-core';

const EXE = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
let browserP = null;
async function page() {
  if (!browserP) {
    const exe = EXE.find((p) => fs.existsSync(p));
    if (!exe) throw new Error('JPG·WebP 그림을 읽으려면 Chrome이나 Edge가 필요합니다. PNG는 그대로 읽습니다.');
    browserP = chromium.launch({ executablePath: exe, headless: true });
  }
  const b = await browserP;
  return b.newPage();
}
export async function closeDecoder() { if (browserP) { const b = await browserP; browserP = null; await b.close(); } }

const isPng = (buf) => buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
const MIME = (buf) => (buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : buf.slice(0, 3).toString() === 'GIF' ? 'image/gif' : buf[0] === 0x42 && buf[1] === 0x4d ? 'image/bmp' : null);

export async function decodeImage(fileOrBuf) {
  const buf = Buffer.isBuffer(fileOrBuf) ? fileOrBuf : fs.readFileSync(fileOrBuf);
  if (isPng(buf)) { try { const p = PNG.sync.read(buf); return { w: p.width, h: p.height, data: new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.length) }; } catch { /* some PNG writers (Unreal) add bytes pngjs rejects: let the browser read it */ } }
  const mime = isPng(buf) ? 'image/png' : MIME(buf);
  if (!mime) throw new Error('읽을 수 없는 그림 형식입니다 (PNG, JPG, WebP, GIF, BMP).');
  const pg = await page();
  try {
    const r = await pg.evaluate(async ([b64, type]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type }));
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let s = ''; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
      return { w: bmp.width, h: bmp.height, b64: btoa(s) };
    }, [buf.toString('base64'), mime]);
    return { w: r.w, h: r.h, data: new Uint8Array(Buffer.from(r.b64, 'base64')) };
  } finally { await pg.close(); }
}

export function encodePng(img) { const p = new PNG({ width: img.w, height: img.h }); p.data = Buffer.from(img.data); return PNG.sync.write(p); }

// fit an image into a w×h box (nearest, letterboxed on a dark background)
export function fit(img, w, h) {
  const s = Math.min(w / img.w, h / img.h), ow = Math.round(img.w * s), oh = Math.round(img.h * s), ox = (w - ow) >> 1, oy = (h - oh) >> 1;
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { out[i * 4] = 20; out[i * 4 + 1] = 16; out[i * 4 + 2] = 15; out[i * 4 + 3] = 255; }
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const sx = Math.min(img.w - 1, Math.floor(x / s)), sy = Math.min(img.h - 1, Math.floor(y / s)), so = (sy * img.w + sx) * 4, o = ((y + oy) * w + x + ox) * 4;
    out[o] = img.data[so]; out[o + 1] = img.data[so + 1]; out[o + 2] = img.data[so + 2]; out[o + 3] = 255;
  }
  return { w, h, data: out };
}
// images side by side, each fitted to w×h, 8 px gap
export function sideBySide(imgs, w, h) {
  const W = imgs.length * w + (imgs.length - 1) * 8, out = new Uint8Array(W * h * 4);
  for (let i = 0; i < W * h; i++) { out[i * 4 + 3] = 255; }
  imgs.forEach((im, k) => { const f = fit(im, w, h); for (let y = 0; y < h; y++) out.set(f.data.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * (w + 8)) * 4); });
  return { w: W, h, data: out };
}
// palette strip (each colour's width = its share)
export function paletteStrip(pal, w = 480, h = 40) {
  const out = new Uint8Array(w * h * 4);
  let x0 = 0;
  const total = pal.reduce((s, p) => s + p.share, 0) || 1;
  for (const p of pal) {
    const n = parseInt(p.hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    const x1 = Math.round(x0 + (p.share / total) * w);
    for (let y = 0; y < h; y++) for (let x = Math.round(x0); x < Math.min(w, x1); x++) { const o = (y * w + x) * 4; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255; }
    x0 = x1;
  }
  return { w, h, data: out };
}
