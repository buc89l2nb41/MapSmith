// S2 check: boxes of different sizes with the same 1 m texture. Left: the usual per-face UV (0~1 on every face; the
// pattern stretches with the box). Right: the baked world box UV (TEXCOORD_1; one repeat = tile metres on every box).
// The GLB is written by the bake's own writer (writeGlb + worldUv) and read back by three.js GLTFLoader in Chrome.
//   node tools/s2-worlduv.mjs  -> media/s2/worlduv.png, media/s2/worlduv.json   (own server on 5205)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { writeGlb } from '../src/bake/gltf.js';
import { worldUv } from '../src/bake/worlduv.js';

const OUT = 'media/s2', PORT = 5205, base = `http://127.0.0.1:${PORT}`, TILE = 1;
fs.mkdirSync(OUT, { recursive: true });

// a box as a triangle soup with per-face 0~1 UVs; yaw in degrees about +Y (cos/sin only here, in the test tool)
function box(name, [cx, cy, cz], [sx, sy, sz], yawDeg = 0) {
  const h = [sx / 2, sy / 2, sz / 2], c = Math.cos((yawDeg * Math.PI) / 180), s = Math.sin((yawDeg * Math.PI) / 180);
  const P = (x, y, z) => [cx + c * x + s * z, cy + y, cz - s * x + c * z];
  const faces = [ // corners counter-clockwise seen from outside
    [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]],
    [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]],
    [[1, -1, 1], [1, 1, 1], [-1, 1, 1], [-1, -1, 1]], [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]],
  ];
  const pos = [], uv = [], q = [[0, 0], [0, 1], [1, 1], [1, 0]];
  for (const f of faces) for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...P(f[k][0] * h[0], f[k][1] * h[1], f[k][2] * h[2])); uv.push(...q[k]); }
  return { name, pos: new Float32Array(pos), uvs: new Float32Array(uv) };
}
const boxes = [
  box('cube_2m', [-5, 1, 0], [2, 2, 2]),
  box('long_6x2x1m', [0.5, 1, 0], [6, 2, 1]),
  box('tall_turned30', [6, 1.5, 0.5], [3, 3, 1], 30),
];
const meshes = boxes.map((b) => ({ ...b, matName: 'brick', uvs1: worldUv(b.pos, TILE), extras: { mat: 'brick', uvTile_m: TILE } }));
const glb = writeGlb({ meshes, sceneName: 's2_worlduv' });
fs.writeFileSync(path.join(OUT, 'boxes.glb'), glb);

// metres per texture repeat along each triangle edge, per box and channel: the length of the edge / its length in UV
const repeat = (pos, uv) => {
  const r = [];
  for (let t = 0; t < pos.length / 9; t++) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
    const i = t * 3 + a, j = t * 3 + b;
    const dp = Math.hypot(pos[j * 3] - pos[i * 3], pos[j * 3 + 1] - pos[i * 3 + 1], pos[j * 3 + 2] - pos[i * 3 + 2]);
    const du = Math.hypot(uv[j * 2] - uv[i * 2], uv[j * 2 + 1] - uv[i * 2 + 1]);
    if (du > 1e-9) r.push(dp / du);
  }
  const lo = Math.min(...r), hi = Math.max(...r);
  return { min_m: +lo.toFixed(3), max_m: +hi.toFixed(3) };
};
const numbers = Object.fromEntries(meshes.map((m) => [m.name, { usualUV: repeat(m.pos, m.uvs), worldUV: repeat(m.pos, m.uvs1) }]));

const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const W = 1400, H = 520;
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.goto(`${base}/bakeview?dir=__none__`).catch(() => {}); // any page on the server, for the import map origin
await page.setContent(`<!doctype html><html><body style="margin:0;background:#20242a">
<script type="importmap">{ "imports": { "three": "${base}/vendor/three/build/three.module.js", "three/addons/": "${base}/vendor/three/examples/jsm/" } }</script>
<canvas id="c" width="${W}" height="${H}"></canvas>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const bytes = Uint8Array.from(atob('${Buffer.from(glb).toString('base64')}'), (c) => c.charCodeAt(0));
const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
// a 1 m brick texture: 2 rows of bricks, mortar lines, a red corner mark at UV (0,0)
const cv = document.createElement('canvas'); cv.width = cv.height = 256; const g = cv.getContext('2d');
g.fillStyle = '#b5583a'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#eadfcf'; g.lineWidth = 8;
for (let r = 0; r < 4; r++) { g.beginPath(); g.moveTo(0, r * 64); g.lineTo(256, r * 64); g.stroke(); for (let k = 0; k < 2; k++) { const x = (k * 128 + (r % 2) * 64) % 256; g.beginPath(); g.moveTo(x, r * 64); g.lineTo(x, r * 64 + 64); g.stroke(); } }
g.fillStyle = '#ffd400'; g.fillRect(0, 232, 24, 24);
const R = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: true }); R.setScissorTest(true);
const half = ${W} / 2;
const draw = (channel, x0) => {
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.channel = channel; tex.anisotropy = 8;
  const sc = new THREE.Scene(); sc.background = new THREE.Color('#20242a');
  const root = gltf.scene.clone(true);
  root.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshLambertMaterial({ map: tex }); });
  sc.add(root, new THREE.AmbientLight('#ffffff', 1.6)); const sun = new THREE.DirectionalLight('#ffffff', 2.2); sun.position.set(-3, 6, 8); sc.add(sun);
  const cam = new THREE.PerspectiveCamera(40, half / ${H}, 0.1, 100); cam.position.set(0.8, 6.5, 19); cam.lookAt(0.8, 1.2, 0);
  R.setViewport(x0, 0, half, ${H}); R.setScissor(x0, 0, half, ${H}); R.render(sc, cam);
};
draw(0, 0); draw(1, half);
document.body.dataset.ready = '1';
</script></body></html>`);
await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 30000 });
await page.evaluate(({ W }) => { // labels on top of the picture
  for (const [x, t] of [[16, '보통 UV (면마다 0~1): 무늬가 상자 크기를 따라 늘어남'], [W / 2 + 16, '월드 UV (TEXCOORD_1, tile 1 m): 벽돌 크기가 같음']]) {
    const d = document.createElement('div'); d.textContent = t; Object.assign(d.style, { position: 'fixed', left: `${x}px`, top: '12px', color: '#fff', font: '600 18px sans-serif', textShadow: '0 1px 3px #000' }); document.body.appendChild(d);
  }
}, { W });
await page.screenshot({ path: path.join(OUT, 'worlduv.png') });
await browser.close(); srv.kill();
const result = {
  measured: new Date().toISOString().slice(0, 10), tile_m: TILE,
  note: '삼각형 변마다 (실제 길이 ÷ UV 길이) = 텍스처 한 번 반복이 덮는 m. 보통 UV는 면 크기를 따라 바뀌고, 월드 UV는 축에 맞는 상자에서 모두 tile과 같습니다. 돌린 상자의 옆면은 투영 평면에 비스듬해 가로 반복이 줄어듭니다.',
  boxes: numbers, glbBytes: glb.length,
};
fs.writeFileSync(path.join(OUT, 'worlduv.json'), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
