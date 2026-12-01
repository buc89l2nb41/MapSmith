// Node: reference image tools shared by the editor server (MCP) and the MakerHub plugin.
// Each returns { info (JSON for the agent), images: { name: PNG/JPEG Buffer } }. Rendering is passed in as
// render(scene, viewName, { w, h }) -> JPEG Buffer, so the server and the plugin each use their own renderer.
import fs from 'node:fs';
import path from 'node:path';
import { decodeImage, encodePng, sideBySide, paletteStrip } from './decode.mjs';
import { shrink, shrinkNearest, palette, paletteDistance, proposeMaterials, readSketch, sketchFromScene, compareSketches, LEGEND, rgbToLab, hexRgb, rgbHex, dE } from '../scene/refimg.js';
import { buildScene } from '../scene/scene.js';
import { makeIndex } from '../scene/checks.js';
import { styleOf } from '../scene/style.js';
import { buildAsset } from '../scene/assets/registry.js';

const EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;

// copy a reference image under <root>/scenes/refs/<brief>/ so the brief keeps working if the original moves
export async function addRef(root, briefName, file, kind, refsDir = path.join(root, 'scenes', 'refs')) {
  const src = path.resolve(root, file);
  if (!fs.existsSync(src) || !EXT.test(src)) throw new Error(`참고 이미지를 찾지 못했습니다(PNG·JPG·WebP·GIF·BMP): ${file}`);
  const img = await decodeImage(src);
  const dir = path.join(refsDir, briefName.replace(/[^a-zA-Z0-9_-]/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  const n = fs.readdirSync(dir).filter((f) => EXT.test(f)).length + 1;
  const dest = path.join(dir, `ref${n}_${kind === 'topdown' ? 'sketch' : 'view'}${path.extname(src).toLowerCase()}`);
  fs.copyFileSync(src, dest);
  const rel = path.relative(root, dest);
  return { file: rel.startsWith('..') ? dest : rel.split(path.sep).join('/'), w: img.w, h: img.h, kind: kind === 'topdown' ? 'topdown' : 'perspective' };
}

const usedMats = (built) => {
  const mats = new Set(built.pieces.filter((p) => p.role !== 'ref').map((p) => p.mat));
  for (const a of Object.values(built.scene.assets || {})) { try { for (const q of buildAsset(a.gen, a.params, 1).parts) mats.add(q.mat); } catch {} }
  return [...mats];
};

// rendered colour and screen share of each material, from a normal shot and a material id shot (same camera)
export async function materialStats(shots) {
  const N = await decodeImage(shots.normal), I = await decodeImage(shots.ids);
  const ids = Object.entries(shots.idMap).map(([mat, hex]) => [mat, hexRgb(hex)]);
  const acc = {};
  for (let i = 0; i < N.w * N.h; i++) {
    const o = i * 4, r = I.data[o], g = I.data[o + 1], b = I.data[o + 2];
    let best = null, bd = 24;
    for (const [mat, c] of ids) { const d = Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b); if (d < bd) { bd = d; best = mat; } }
    if (!best) continue;
    const a2 = (acc[best] ||= [0, 0, 0, 0]); a2[0] += N.data[o]; a2[1] += N.data[o + 1]; a2[2] += N.data[o + 2]; a2[3]++;
  }
  const total = N.w * N.h;
  return Object.fromEntries(Object.entries(acc).map(([m, a2]) => [m, { share: +(a2[3] / total).toFixed(4), rendered: rgbHex(a2[0] / a2[3], a2[1] / a2[3], a2[2] / a2[3]) }]));
}

// Main colours of the reference + a colour for each material. With `stats` (rendered colours from the matching view),
// the suggestion is: rendered colour -> nearest reference colour, base colour scaled by the same ratio (lighting stays).
export async function refPalette(root, file, scene, k = 6, stats = null) {
  const img = shrink(await decodeImage(path.resolve(root, file)), 200);
  const pal = palette(img, k);
  const built = buildScene(scene);
  const style = styleOf(scene);
  let materials;
  if (stats) {
    materials = Object.entries(stats).filter(([m, v]) => style.materials[m] && v.share >= 0.003).sort((a, b) => b[1].share - a[1].share).map(([m, v]) => {
      const rl = rgbToLab(...hexRgb(v.rendered));
      let best = null;
      for (const p of pal) { const d = dE(rl, p.lab); if (!best || d < best.d) best = { p, d }; }
      const base = hexRgb(style.materials[m].color), rnd = hexRgb(v.rendered), tgt = hexRgb(best.p.hex);
      const suggest = rgbHex(...base.map((c, i) => (c * (tgt[i] + 8)) / (rnd[i] + 8)));
      return { mat: m, kind: style.materials[m].kind, now: style.materials[m].color, rendered: v.rendered, screen: v.share, target: best.p.hex, dE: +best.d.toFixed(1), suggest };
    });
  } else materials = proposeMaterials(pal, style, usedMats(built));
  return {
    info: { file, colours: pal.map(({ hex, share }) => ({ hex, share })), materials, measured: !!stats, note: stats ? '재질마다 화면에 그려진 색(rendered)을 참고 색(target)에 맞추려면 바꿀 바탕색(suggest)입니다. ΔE는 지금 그려진 색과 참고 색의 차이(10 이하 거의 같음, 30 이상 많이 다름), screen은 화면에서 차지하는 비율입니다. 사람과 고른 뒤 scene_patch {op:"palette", colors:{재질:"#색"}} (되돌리기 null).' : '재질 바탕색과 가장 가까운 참고 색입니다. 쓰려면 scene_patch {op:"palette"}.' },
    images: { 'palette.png': encodePng(paletteStrip(pal)) },
  };
}

export async function refLayout(root, file, scene, sizeM, gens = {}) {
  const img = shrinkNearest(await decodeImage(path.resolve(root, file)), 400);
  const r = readSketch(img, { sizeM, scene, ...gens });
  return { info: { file, sizeM, ...r, how: '위가 북(-Z), 오른쪽이 동(+X), 그림 너비 = sizeM 미터. ops를 사람과 확인하고 scene_patch로 넣습니다(이미 있는 id는 set으로 바꿔 넣으세요).' }, images: {} };
}

// draw the scene from above in sketch colours
export function sceneSketch(scene, sizeM = 100, px = 400) {
  const built = buildScene(scene);
  const img = sketchFromScene(built, makeIndex(built.pieces), { sizeM, px });
  return { img, png: encodePng(img), legend: LEGEND.map(({ zone, color, label }) => ({ zone, color, label })) };
}

export async function refCompare(root, file, kind, scene, { view = 'hero', sizeM = 100, render }) {
  const ref = await decodeImage(path.resolve(root, file));
  if (kind === 'topdown') {
    const small = shrinkNearest(ref, 400);
    const mine = sketchFromScene(buildScene(scene), makeIndex(buildScene(scene).pieces), { sizeM, px: small.w });
    const sq = { w: small.w, h: small.w, data: mine.data };
    // compare on the same pixel grid: crop/pad the person's sketch to a square of its width
    const theirs = { w: small.w, h: small.w, data: new Uint8Array(small.w * small.w * 4).fill(255) };
    for (let y = 0; y < Math.min(small.h, small.w); y++) theirs.data.set(small.data.subarray(y * small.w * 4, (y + 1) * small.w * 4), (y + ((small.w - Math.min(small.h, small.w)) >> 1)) * small.w * 4);
    const iou = compareSketches(theirs, sq);
    return { info: { file, kind, sizeM, overlap: iou, note: '영역마다 겹친 비율(교집합/합집합, 1이면 같음)입니다. 왼쪽이 참고 스케치, 오른쪽이 지금 장면을 같은 색으로 그린 것입니다.' }, images: { 'compare.png': encodePng(sideBySide([theirs, sq], 480, 480)) } };
  }
  if (!scene.views?.[view]) throw new Error(`장면에 없는 각도입니다: ${view}. 있는 각도: ${Object.keys(scene.views || {}).join(', ')}`);
  const W = 960, H = Math.max(240, Math.min(1080, Math.round((W * ref.h) / ref.w)));
  const jpeg = await render(scene, view, { w: W, h: H });
  const mine = await decodeImage(jpeg);
  const pa = palette(shrink(ref, 200)), pb = palette(shrink(mine, 200));
  return {
    info: { file, kind, view, size: [W, H], paletteDistance: paletteDistance(pa, pb), refColours: pa.map(({ hex, share }) => ({ hex, share })), sceneColours: pb.map(({ hex, share }) => ({ hex, share })), note: '왼쪽 참고, 오른쪽 지금 장면(같은 비율). 색 거리는 두 그림 주요 색의 평균 ΔE(낮을수록 비슷, 10 이하면 거의 같은 색감)입니다. 모양이 맞는지는 그림을 보고 판단합니다.' },
    images: { 'compare.png': encodePng(sideBySide([ref, mine], 640, Math.round((640 * H) / W))) },
  };
}
