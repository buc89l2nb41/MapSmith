// Node: write a bake to disk.
//   <out>/map_lod0.glb, map_lod1.glb, map_lod2.glb  static meshes merged per role+material
//   <out>/props.glb        one mesh per (asset, variant, material, lod) at the origin
//   <out>/instances.json   transforms per (asset, variant) + mesh names per lod
//   <out>/collision.glb    collision:walk, collision:solid (no materials)
//   <out>/colliders.json   simple colliders: turned boxes and circles at body height (when the scene has a game profile)
//   <out>/baked_full.glb   LOD0 statics + instanced props as nodes (what the baked viewer and engines see as "the map")
//   <out>/palette.png, markers.json, bake.json (report), scene.json (the source scene)
//   <out>/look.js, textures.js, lavashader.js, look.json  the screen effects: the editor's own three.js code + this map's values
//   <out>/bundle.json      the index an engine reads first (format below, docs/BUNDLE.md)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { bakeScene } from './bake.js';
import { writeGlb, yawQuat } from './gltf.js';
import { encodePNG } from '../export/png.js';
import { genPixels } from '../scene/textures.js';
import { worldUv, tileFor } from './worlduv.js';
import { bakeColor, isGlow, styleOf } from '../scene/style.js';

export function writeBake(scene, profile, outDir, opts = {}) {
  const t0 = performance.now();
  const b = bakeScene(scene, profile, opts);
  fs.mkdirSync(outDir, { recursive: true });
  const files = {};
  const put = (name, data) => { fs.writeFileSync(path.join(outDir, name), data); files[name] = data.length; };
  const png = encodePNG({ width: b.palette.width, height: b.palette.height, colorType: 6, bitDepth: 8, pixels: b.palette.pixels }, (x) => zlib.deflateSync(x));
  put('palette.png', png);
  const uvOf = (mat, vc) => b.palette.uv[vc ? 'white' : mat] || b.palette.uv.white;
  // textures for transparent cards (leaves): written once as PNG, used by the GLBs and listed in bundle.json
  const texNames = [...new Set(b.kit.flatMap((k) => k.meshes.map((m) => m.tex)).filter(Boolean))];
  const texPng = {};
  for (const t of texNames) { const px = genPixels(t); texPng[t] = encodePNG({ width: px.w, height: px.h, colorType: 6, bitDepth: 8, pixels: new Uint8Array(px.rgba.buffer) }, (x) => zlib.deflateSync(x)); fs.mkdirSync(path.join(outDir, 'textures'), { recursive: true }); put(`textures/${t}.png`, texPng[t]); }
  const lodCount = b.report.settings.lodCells.length;
  // second UV channel (S2): world box UV per material, only when the profile or the call asks for it (worldUV)
  const wu = b.report.settings.worldUV, tileOf = (mat) => tileFor(wu, mat, b.style), uvTiles = {};
  const withWorldUv = (mesh, mat, space) => {
    const t = tileOf(mat);
    if (t == null) return mesh;
    uvTiles[mat] = { channel: 1, attribute: 'TEXCOORD_1', tile_m: t, space };
    return { ...mesh, uvs1: worldUv(mesh.pos, t), extras: { ...mesh.extras, uvTile_m: t } };
  };

  const staticMeshes = (l) => b.statics.map((s) => withWorldUv({ name: s.name, matName: s.vertexColor ? `${s.mat}_vc` : s.mat, pos: s.lods[l].pos, col: s.lods[l].col, uv: uvOf(s.mat, s.vertexColor), glow: s.glow, extras: { role: s.role, mat: s.mat, vertexColor: s.vertexColor, parts: s.parts, lod: l } }, s.mat, 'world'));
  for (let l = 0; l < lodCount; l++) put(`map_lod${l}.glb`, writeGlb({ meshes: staticMeshes(l), palettePng: png, sceneName: `${b.scene.name}_lod${l}` }));

  const propMeshes = [], inst = [];
  for (const k of b.kit) {
    const names = {};
    for (let l = 0; l < lodCount; l++) {
      names[`lod${l}`] = [];
      for (const m of k.meshes) {
        const name = `${k.asset}#${k.variant}:${m.mat}:lod${l}`;
        names[`lod${l}`].push(name);
        const pm = { name, matName: m.mat, pos: m.lods[l].pos, ...(m.lods[l].uv ? { uvs: m.lods[l].uv, tex: m.tex } : { uv: uvOf(m.mat, false) }), glow: m.glow, extras: { asset: k.asset, gen: k.gen, variant: k.variant, mat: m.mat, lod: l, role: 'dress', ...(m.tex ? { texture: `textures/${m.tex}.png` } : {}) } };
        propMeshes.push(m.lods[l].uv ? pm : withWorldUv(pm, m.mat, 'object'));
      }
    }
    inst.push({ asset: k.asset, gen: k.gen, variant: k.variant, meshes: names, transforms: k.transforms.map((t) => ({ pos_m: t.pos, yaw_deg: t.yaw, scale: t.s, part: t.part })) });
  }
  put('props.glb', writeGlb({ meshes: propMeshes, palettePng: png, textures: texPng, sceneName: `${b.scene.name}_props` }));
  put('instances.json', JSON.stringify({ units: 'm, Y up (glTF axes)', yaw: 'degrees around +Y', instances: inst }, null, 1));

  put('collision.glb', writeGlb({ meshes: b.collision.map((c) => ({ name: c.name, pos: c.pos, noMaterial: true, extras: { role: c.role, collision: true } })), sceneName: `${b.scene.name}_collision` }));

  if (b.colliders) {
    const { stats, ...c } = b.colliders, { ms, ...counts } = stats;
    put('colliders.json', JSON.stringify({
      units: 'm, Y up (glTF axes)', yaw: 'degrees around +Y, same as instances.json',
      note: '몸 높이(band_m: 바닥에서 턱 높이 ~ 캡슐 키)에 걸리는 것의 발자국입니다. box: 가운데 px,pz · 반 크기 hx,hz · yaw_deg. circle: 가운데 px,pz · 반지름 r. y0~y1은 막는 높이. left는 상자·원으로 못 나타내 메시 충돌(collision.glb)만 있는 덩어리, passThrough는 보이지만 막지 않는 꾸밈입니다. 읽는 법: docs/BUNDLE.md',
      profile: b.report.profile, ...c, counts,
    }, null, 1));
  }

  // full LOD0 map: statics + every prop instance as a node pointing at its LOD0 mesh
  const full = [...staticMeshes(0), ...propMeshes.filter((m) => m.extras.lod === 0)];
  const nodes = [...staticMeshes(0).map((m) => ({ name: m.name, mesh: m.name, extras: m.extras }))];
  for (const k of inst) for (const [ti, t] of k.transforms.entries()) for (const mesh of k.meshes.lod0) nodes.push({ name: `${mesh}@${ti}`, mesh, translation: t.pos_m, rotation: yawQuat(t.yaw_deg), scale: [t.scale, t.scale, t.scale], extras: { instanceOf: `${k.asset}#${k.variant}` } });
  put('baked_full.glb', writeGlb({ meshes: full, nodes, palettePng: png, textures: texPng, sceneName: b.scene.name }));

  put('markers.json', JSON.stringify({ units: 'm, Y up (glTF axes)', note: '이름과 위치만 있는 자리 표시입니다. 동작은 게임 쪽이 정합니다.', markers: b.markers }, null, 1));
  put('scene.json', JSON.stringify(b.scene, null, 2));
  for (const [f, data] of Object.entries(lookFiles(b.scene))) put(f, data);
  const report = { ...b.report, files, writeMs: +(performance.now() - t0).toFixed(1) };
  put('bake.json', JSON.stringify(report, null, 2));
  put('bundle.json', JSON.stringify(makeBundle(b, report, inst, texNames, uvTiles), null, 1));
  return { dir: outDir, report, files };
}

const LOOK = { code: 'look.js', values: 'look.json' };
// the screen effects: the editor's own three.js code and this scene's values (changed: the ones a person set for this map)
function lookFiles(scene) {
  const { assetRules, ...style } = styleOf(scene), out = { [LOOK.values]: JSON.stringify({ style: scene.style, changed: Object.keys(scene.look || {}), ...style }, null, 1) };
  for (const f of [LOOK.code, 'textures.js', 'lavashader.js']) out[f] = fs.readFileSync(new URL(`../scene/${f}`, import.meta.url));
  return out;
}
// Put only the screen effects of a scene into a map that is already baked; its shapes and collision stay as they are.
export function writeLook(scene, dir) {
  const file = path.join(dir, 'bundle.json'), bundle = JSON.parse(fs.readFileSync(file, 'utf8')), files = lookFiles(scene);
  if (bundle.style !== scene.style) throw new Error(`맵은 ${bundle.style}, 장면은 ${scene.style} 스타일입니다. 스타일이 바뀌면 맵을 다시 구워야 합니다.`);
  for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), data);
  bundle.files.look = LOOK;
  fs.writeFileSync(file, JSON.stringify(bundle, null, 1));
  return Object.keys(files);
}

export const BUNDLE_FORMAT = 'mapsmith-bundle';
export const BUNDLE_VERSION = 1;
const box = () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
const grow = (bx, x, y, z) => { const p = [x, y, z]; for (let a = 0; a < 3; a++) { if (p[a] < bx.min[a]) bx.min[a] = p[a]; if (p[a] > bx.max[a]) bx.max[a] = p[a]; } };
const r3 = (bx) => ({ min: bx.min.map((v) => +v.toFixed(3)), max: bx.max.map((v) => +v.toFixed(3)) });

// bundle.json: everything an engine adapter needs to know, with the numbers it should get back after importing.
function makeBundle(b, report, inst, texNames = [], uvTiles = {}) {
  const statics = box();
  for (const s of b.statics) { const p = s.lods[0].pos; for (let i = 0; i < p.length; i += 3) grow(statics, p[i], p[i + 1], p[i + 2]); }
  const placed = box();
  for (const k of inst) for (const t of k.transforms) grow(placed, ...t.pos_m);
  const lodCount = report.settings.lodCells.length;
  const style = b.style;
  const usedMats = new Set([...b.statics.map((s) => s.mat), ...b.kit.flatMap((k) => k.meshes.map((m) => m.mat))]);
  return {
    format: BUNDLE_FORMAT, version: BUNDLE_VERSION,
    name: b.scene.name, sceneHash: b.hash, profile: report.profile, style: b.scene.style,
    units: 'm', axes: { up: '+Y', handedness: 'right', note: 'glTF 축 그대로. 언리얼 5.4 glTF 가져오기: (x, y, z) m → (x, z, y) × 100 cm, 세로축 회전은 부호가 바뀜 (2026-11-30 측정, docs/BUNDLE.md)' },
    files: {
      lods: Array.from({ length: lodCount }, (_, l) => ({ file: `map_lod${l}.glb`, cell_m: report.settings.lodCells[l], tris: b.statics.reduce((s, st) => s + st.lods[l].tris, 0) })),
      textures: texNames.map((t) => `textures/${t}.png`), props: 'props.glb', instances: 'instances.json', collision: 'collision.glb', ...(b.colliders ? { colliders: 'colliders.json' } : {}), full: 'baked_full.glb', palette: 'palette.png', markers: 'markers.json', look: LOOK, scene: 'scene.json', report: 'bake.json',
    },
    statics: b.statics.map((s) => ({ name: s.name, bounds_m: (() => { const bx = box(); const p = s.lods[0].pos; for (let i = 0; i < p.length; i += 3) grow(bx, p[i], p[i + 1], p[i + 2]); return r3(bx); })(), role: s.role, mat: s.mat, glow: s.glow, vertexColor: s.vertexColor, parts: s.parts, trisPerLod: s.lods.map((l) => l.tris) })),
    instanceGroups: inst.map((k) => ({ asset: k.asset, gen: k.gen, variant: k.variant, count: k.transforms.length, meshes: k.meshes.lod0.length })),
    collision: b.collision.map((c) => ({ name: c.name, role: c.role, tris: c.tris, use: '보이지 않음, 충돌만. 엔진에서 복잡한 충돌을 단순 충돌로 사용' })),
    materials: Object.fromEntries([...usedMats].sort().map((m) => [m, { color: bakeColor(style.materials[m]), kind: style.materials[m]?.kind, glow: isGlow(style.materials[m]), paletteUV: b.palette.uv[m] || null, ...(texNames.includes(style.materials[m]?.tex) ? { texture: `textures/${style.materials[m].tex}.png`, alphaMask: 0.5, uv: '메시 자체 UV(TEXCOORD_0)' } : {}), ...(uvTiles[m] ? { worldUV: uvTiles[m] } : {}) }])),
    shading: { model: style.render === 'pbr' ? '질감 + 빛 번짐' : `toon ${style.bands.length}단 + 잉크 외곽선`, note: 'three.js 게임은 files.look을 불러오면 에디터와 같은 화면이 됩니다. 다른 엔진은 look.json의 값을 참고해 직접 그립니다. 색은 팔레트 칸(UV) 또는 꼭짓점 색(lava 등).' },
    expect: {
      staticMeshes: b.statics.length, instanceGroups: inst.length, instances: inst.reduce((s, k) => s + k.transforms.length, 0),
      trisPerLodStatic: Array.from({ length: lodCount }, (_, l) => b.statics.reduce((s, st) => s + st.lods[l].tris, 0)),
      collisionTris: b.collision.reduce((s, c) => s + c.tris, 0),
      ...(b.colliders ? { colliders: b.colliders.stats.shapes } : {}),
      staticBounds_m: r3(statics), instanceBounds_m: r3(placed),
      standSamples_m: b.standSamples,
      standTolerance_m: report.settings.collisionTolerance,
    },
    markers: b.markers.length,
  };
}

