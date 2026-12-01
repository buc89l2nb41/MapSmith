// Minimal glTF 2.0 binary writer: one mesh per material group, POSITION + NORMAL + COLOR_0, no textures.
// Map space (X east, Y north, Z up, metres) -> glTF (X right, Y up, Z toward viewer): (x, z, -y).
import { PROPS, POI_MESH, DETAIL_PROPS } from '../core/props.js';
import { groundColor } from '../render/topdown.js';
import { exportPlan } from '../check/checks.js';

function pad4(n) { return (n + 3) & ~3; }

// Triangle soup -> flat normals.
function flatNormals(pos) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2];
    const bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    for (let k = 0; k < 3; k++) { n[i + k * 3] = x; n[i + k * 3 + 1] = y; n[i + k * 3 + 2] = z; }
  }
  return n;
}

export function terrainMesh(map, step) {
  const { res, cell } = map;
  const h = map.height;
  const n = Math.floor((res - 1) / step);
  const c0 = (res - 1) / 2;
  const vcount = (n + 1) * (n + 1);
  const pos = new Float32Array(vcount * 3), col = new Float32Array(vcount * 3), nrm = new Float32Array(vcount * 3);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const gx = i * step, gy = j * step, gi = gy * res + gx, v = j * (n + 1) + i;
    pos[v * 3] = (gx - c0) * cell; pos[v * 3 + 1] = h[gi]; pos[v * 3 + 2] = -(gy - c0) * cell;
    const c = groundColor(map, gi);
    col[v * 3] = (c[0] / 255) ** 2.2; col[v * 3 + 1] = (c[1] / 255) ** 2.2; col[v * 3 + 2] = (c[2] / 255) ** 2.2; // linear
    const x0 = Math.max(0, gx - step), x1 = Math.min(res - 1, gx + step), y0 = Math.max(0, gy - step), y1 = Math.min(res - 1, gy + step);
    const dx = (h[gy * res + x1] - h[gy * res + x0]) / ((x1 - x0) * cell), dy = (h[y1 * res + gx] - h[y0 * res + gx]) / ((y1 - y0) * cell);
    const l = Math.hypot(dx, 1, dy);
    nrm[v * 3] = -dx / l; nrm[v * 3 + 1] = 1 / l; nrm[v * 3 + 2] = dy / l;
  }
  const idx = new Uint32Array(n * n * 6);
  let o = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    idx[o++] = a; idx[o++] = b; idx[o++] = c; idx[o++] = b; idx[o++] = d; idx[o++] = c;
  }
  return { pos, col, nrm, idx };
}

// Place prop parts (Y-up local) at map-space instances, merged per part.
function placeParts(parts, items) {
  const out = [];
  for (const part of parts) {
    const src = part.positions, tri = src.length / 3;
    const pos = new Float32Array(items.length * src.length);
    let o = 0;
    for (const it of items) {
      const a = (it.yaw * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a), s = it.s;
      for (let v = 0; v < tri; v++) {
        const x = src[v * 3] * s, y = src[v * 3 + 1] * s, z = src[v * 3 + 2] * s;
        pos[o++] = it.x + x * cs - z * sn; pos[o++] = it.z + y; pos[o++] = -it.y + x * sn + z * cs;
      }
    }
    out.push({ name: part.name, pos, color: part.color });
  }
  return out;
}

export function buildGLB(map, { step, terrain = true, props = true, pois = true } = {}) {
  step ??= exportPlan(map).step;
  const meshes = [];
  if (terrain) {
    const t = terrainMesh(map, step);
    meshes.push({ name: 'terrain', pos: t.pos, nrm: t.nrm, col: t.col, idx: t.idx, color: [1, 1, 1] });
  }
  const byType = {};
  for (const it of map.instances) (byType[it.type] ||= []).push(it);
  if (props) for (const [type, items] of Object.entries(byType)) for (const p of placeParts(PROPS[type], items)) meshes.push({ name: `${type}_${p.name}`, pos: p.pos, nrm: flatNormals(p.pos), color: p.color });
  if (pois) for (const poi of map.pois) {
    const [x, y] = [(poi.x - (map.res - 1) / 2) * map.cell, (poi.y - (map.res - 1) / 2) * map.cell];
    for (const p of placeParts(POI_MESH[poi.type], [{ x, y, z: poi.z, yaw: 0, s: 1 }])) meshes.push({ name: `${poi.id}_${p.name}`, pos: p.pos, nrm: flatNormals(p.pos), color: p.color });
  }
  const r = packGLB(meshes, map.spec.name);
  return { ...r, step };
}

// Pack a list of { name, group?, pos, nrm, col?, idx?, color } into a GLB.
function packGLB(meshes, sceneName) {
  const chunks = [], bufferViews = [], accessors = [], gMeshes = [], nodes = [], materials = [];
  let off = 0;
  const addView = (arr, target) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    chunks.push(bytes, new Uint8Array(pad4(bytes.length) - bytes.length));
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length, ...(target ? { target } : {}) });
    off += pad4(bytes.length);
    return bufferViews.length - 1;
  };
  const minmax = (p) => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]); } return { min: mn, max: mx }; };
  const meshIndex = new Map(); // meshes sharing a `group` become one glTF mesh with several primitives
  for (const m of meshes) {
    if (!m.pos.length) continue;
    const vc = m.pos.length / 3;
    const attrs = {};
    accessors.push({ bufferView: addView(m.pos, 34962), componentType: 5126, count: vc, type: 'VEC3', ...minmax(m.pos) }); attrs.POSITION = accessors.length - 1;
    accessors.push({ bufferView: addView(m.nrm, 34962), componentType: 5126, count: vc, type: 'VEC3' }); attrs.NORMAL = accessors.length - 1;
    if (m.col) { accessors.push({ bufferView: addView(m.col, 34962), componentType: 5126, count: vc, type: 'VEC3' }); attrs.COLOR_0 = accessors.length - 1; }
    const prim = { attributes: attrs, material: materials.length };
    if (m.idx) { accessors.push({ bufferView: addView(m.idx, 34963), componentType: 5125, count: m.idx.length, type: 'SCALAR' }); prim.indices = accessors.length - 1; }
    const lin = m.color.map((c) => +(c ** 2.2).toFixed(4));
    materials.push({ name: m.name, pbrMetallicRoughness: { baseColorFactor: [...lin, 1], metallicFactor: 0, roughnessFactor: 0.95 }, doubleSided: true });
    const key = m.group || m.name;
    if (meshIndex.has(key)) { gMeshes[meshIndex.get(key)].primitives.push(prim); continue; }
    gMeshes.push({ name: key, primitives: [prim] });
    meshIndex.set(key, gMeshes.length - 1);
    nodes.push({ name: key, mesh: gMeshes.length - 1 });
  }
  const json = {
    asset: { version: '2.0', generator: 'MapSmith' },
    scene: 0, scenes: [{ name: sceneName, nodes: nodes.map((_, i) => i) }],
    nodes, meshes: gMeshes, materials, accessors, bufferViews, buffers: [{ byteLength: off }],
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jlen = pad4(jb.length);
  const total = 12 + 8 + jlen + 8 + off;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jb, 20); out.fill(0x20, 20 + jb.length, 20 + jlen);
  dv.setUint32(20 + jlen, off, true); dv.setUint32(24 + jlen, 0x004e4942, true);
  let p = 28 + jlen;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  const tris = meshes.reduce((s, m) => s + (m.idx ? m.idx.length / 3 : m.pos.length / 9), 0);
  return { bytes: out, tris, meshes: gMeshes.length };
}

// Prop kit: one mesh per prop type at the origin (glTF Y up, metres), one primitive per part.
// Engines place these with their own instancing (Unreal HISM) from placement.json.
export function buildPropKitGLB() {
  const meshes = [];
  for (const [type, parts] of Object.entries({ ...PROPS, ...DETAIL_PROPS })) for (const part of parts) {
    const pos = new Float32Array(part.positions);
    meshes.push({ name: `${type}_${part.name}`, group: `SM_MS_${type}`, pos, nrm: flatNormals(pos), color: part.color });
  }
  return packGLB(meshes, 'MapSmith props');
}
