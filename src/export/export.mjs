// Node exporter: writes the engine-neutral bundle for one generated map.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { encodePNG } from './png.js';
import { buildGLB, buildPropKitGLB } from './glb.js';
import { renderTopdown } from '../render/topdown.js';
import { runChecks } from '../check/checks.js';
import { FORMAT_VERSION } from '../core/spec.js';
import { DETAIL_TYPES, DETAIL_STRIDE } from '../core/detail.js';

const deflate = (b) => zlib.deflateSync(b, { level: 9 });

// 16-bit heightmap: 0 = 0 m, 65535 = map.hMax metres (whole metres, recorded in map.json). Row 0 = north (image top).
export function heightmap16(map) {
  const { res } = map, H = map.hMax;
  const px = new Uint16Array(res * res);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const v = map.height[y * res + x] / H;
    px[(res - 1 - y) * res + x] = Math.max(0, Math.min(65535, Math.round(v * 65535)));
  }
  return px;
}
export function splatImage(map) {
  const { res } = map;
  const px = new Uint8Array(res * res * 4);
  for (let y = 0; y < res; y++) px.set(map.splat.subarray(y * res * 4, (y + 1) * res * 4), (res - 1 - y) * res * 4);
  return px;
}

export function unrealInfo(map) {
  const H = map.hMax;
  const quads = map.res - 1;
  // UE landscape: height(cm) = (value - 32768) / 128 * ZScale. We map 0..65535 to 0..H metres.
  const zScale = (H * 100 * 128) / 65535;
  return {
    resolution: map.res, quadsPerSection: 63, sectionsPerComponent: 1, components: quads / 63,
    scaleXY_cm: map.cell * 100, scaleZ: +zScale.toFixed(4),
    // landscape origin is the corner; this puts map centre at world origin and 0 m at world Z 0
    location_cm: [-(quads / 2) * map.cell * 100, -(quads / 2) * map.cell * 100, +(H * 100 / 2 * (65536 / 65535)).toFixed(2)],
    note: 'Import heightmap.png with these values. Placement x,y,z are metres from map centre (X east, Y north, Z up); UE uses cm and Y south, so ue = (x*100, -y*100, z*100).',
  };
}

export function writeExport(map, dir, { checks } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  checks ??= runChecks(map);
  const t0 = performance.now();
  const files = {};
  const put = (name, data) => { fs.writeFileSync(path.join(dir, name), data); files[name] = typeof data === 'string' ? Buffer.byteLength(data) : data.length; };
  const { res } = map;
  put('heightmap.png', encodePNG({ width: res, height: res, colorType: 0, bitDepth: 16, pixels: heightmap16(map) }, deflate));
  // same heights as 8-bit RGBA (R = high byte, G = low byte) for engines that read 8-bit textures exactly (Unreal adapter)
  const h16 = heightmap16(map), rg = new Uint8Array(res * res * 4);
  for (let i = 0; i < h16.length; i++) { rg[i * 4] = h16[i] >> 8; rg[i * 4 + 1] = h16[i] & 255; rg[i * 4 + 3] = 255; }
  put('heightmap_rg.png', encodePNG({ width: res, height: res, colorType: 6, bitDepth: 8, pixels: rg }, deflate));
  put('splat.png', encodePNG({ width: res, height: res, colorType: 6, bitDepth: 8, pixels: splatImage(map) }, deflate));
  const img = renderTopdown(map, { scale: 2, paths: checks.paths });
  put('preview.png', encodePNG({ width: img.width, height: img.height, colorType: 6, bitDepth: 8, pixels: new Uint8Array(img.data.buffer) }, deflate));
  const c0 = (res - 1) / 2;
  const toW = ([x, y]) => [+((x - c0) * map.cell).toFixed(3), +((y - c0) * map.cell).toFixed(3)];
  const placement = {
    format: FORMAT_VERSION, units: 'metres, origin map centre, X east, Y north, Z up, yaw degrees around Z',
    pois: map.pois.map((p) => ({ id: p.id, type: p.type, label: p.label, x: toW([p.x, p.y])[0], y: toW([p.x, p.y])[1], z: p.z, r: p.r })),
    roads: map.roads.map((r) => ({ to: r.to, width: map.spec.road.width, points: r.pts.filter((_, k) => k % 4 === 0 || k === r.pts.length - 1).map((p, k) => [...toW(p), r.z[Math.min(r.z.length - 1, k * 4)]]) })),
    river: map.river ? map.river.filter((_, k) => k % 4 === 0).map(toW) : null,
    instances: map.instances,
  };
  put('placement.json', JSON.stringify(placement));
  const glb = buildGLB(map);
  put('terrain.glb', glb.bytes);
  const props = buildGLB(map, { terrain: false }); // for engines that bring their own terrain (Unreal landscape)
  put('props.glb', props.bytes);
  // for engines that instance props themselves: one mesh per prop type + places only
  put('prop_kit.glb', buildPropKitGLB().bytes);
  // ground detail: density map (R grass, G flowers; row 0 = north) for engine grass systems,
  // and the exact seeded instances as little-endian float32 records [x, y, z, yaw, scale, type]
  const dd = new Uint8Array(res * res * 4);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x, o = ((res - 1 - y) * res + x) * 4;
    dd[o] = map.detailDensity[i * 2]; dd[o + 1] = map.detailDensity[i * 2 + 1]; dd[o + 3] = 255;
  }
  put('detail_density.png', encodePNG({ width: res, height: res, colorType: 6, bitDepth: 8, pixels: dd }, deflate));
  put('detail.bin', new Uint8Array(map.detail.buffer, map.detail.byteOffset, map.detail.byteLength));
  put('pois.glb', buildGLB(map, { terrain: false, props: false }).bytes);
  const meta = {
    format: FORMAT_VERSION, tool: 'MapSmith', name: map.spec.name, hash: map.hash,
    spec: map.spec,
    size_m: map.size, resolution: res, cell_m: map.cell, heightRange_m: [0, map.hMax],
    waterLevel_m: +(map.spec.water.level * map.spec.terrain.height).toFixed(3),
    splatChannels: ['grass', 'rock', 'path', 'sand'],
    detail: { file: 'detail.bin', densityFile: 'detail_density.png', densityChannels: DETAIL_TYPES, record: ['x', 'y', 'z', 'yawDeg', 'scale', 'type'], stride: DETAIL_STRIDE, littleEndianFloat32: true, types: DETAIL_TYPES, count: map.detail.length / DETAIL_STRIDE, spacing_m: map.spec.detail.spacing, meshes: 'prop_kit.glb (SM_MS_grass, SM_MS_flower)' },
    glb: { terrainStep: glb.step, tris: glb.tris, meshes: glb.meshes, propsTris: props.tris },
    unreal: unrealInfo(map),
    generateMs: map.totalMs, timings: map.timings,
    checks: { ok: checks.ok, passed: checks.passed, total: checks.total, items: checks.items.map(({ id, label, value, limit, pass, unit, routes }) => ({ id, label, value, limit, pass, unit, ...(routes ? { routes } : {}) })) },
  };
  put('map.json', JSON.stringify(meta, null, 2));
  return { dir, files, exportMs: +(performance.now() - t0).toFixed(1), checks, glb: { step: glb.step, tris: glb.tris } };
}
