// Render one scene in two styles from the same cameras and put them side by side (+ colour distance to a reference).
//   node tools/style-compare.mjs scenes/park.scene.json toon-soft real [ref image] -> media/final/<name>/style_<view>.png, style.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { decodeImage, encodePng, sideBySide, closeDecoder } from '../src/ref/decode.mjs';
import { palette, paletteDistance, shrink } from '../src/scene/refimg.js';

const [file = 'scenes/park.scene.json', styleA = 'toon-soft', styleB = 'real', refFile] = process.argv.slice(2);
const scene = JSON.parse(fs.readFileSync(file, 'utf8'));
const OUT = path.join('media', 'final', scene.name);
fs.mkdirSync(OUT, { recursive: true });
const PORT = 5201, base = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const post = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
const views = ['hero', 'play', 'top'].filter((v) => scene.views[v]);
const out = { scene: scene.name, styles: [styleA, styleB], views: {} };
const ref = refFile ? await decodeImage(refFile) : null;
const refPal = ref ? palette(shrink(ref, 200)) : null;
try {
  const shots = {};
  for (const st of [styleA, styleB]) {
    await post('/api/scene', { scene: { ...scene, style: st }, source: 'render' });
    const t = performance.now();
    const r = await post('/api/scene/render', { views, w: 960, h: 540 });
    shots[st] = Object.fromEntries(r.shots.map((s) => [s.view, Buffer.from(s.jpeg, 'base64')]));
    out[`renderMs_${st}`] = Math.round(performance.now() - t);
  }
  for (const v of views) {
    const a = await decodeImage(shots[styleA][v]), b = await decodeImage(shots[styleB][v]);
    const imgs = v === 'hero' && ref ? [ref, a, b] : [a, b];
    fs.writeFileSync(path.join(OUT, `style_${v}.png`), encodePng(sideBySide(imgs, 640, 360)));
    out.views[v] = ref && v === 'hero' ? { [`refDistance_${styleA}`]: paletteDistance(refPal, palette(shrink(a, 200))), [`refDistance_${styleB}`]: paletteDistance(refPal, palette(shrink(b, 200))) } : {};
    console.log(`${v}: ${JSON.stringify(out.views[v])}`);
  }
  fs.writeFileSync(path.join(OUT, 'style.json'), JSON.stringify(out, null, 2));
  console.log(`그리기 ${styleA} ${out[`renderMs_${styleA}`]} ms · ${styleB} ${out[`renderMs_${styleB}`]} ms`);
} finally { srv.kill(); await closeDecoder(); }
