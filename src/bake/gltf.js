// glTF 2.0 binary writer for baked meshes: POSITION, NORMAL (flat), optional COLOR_0 (linear), TEXCOORD_0 (palette swatch),
// one material per mesh with the palette as base colour (glow materials use it as emissive too). Node names keep role and
// material ("walk:plank") and extras carry them for engines. Positions are metres, Y up (same axes as the scene).
function pad4(n) { return (n + 3) & ~3; }
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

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

// meshes: [{ name, pos: Float32Array (triangle soup), col?: Float32Array (sRGB), uv: [u, v] palette swatch | uvs: Float32Array per vertex,
//            uvs1?: Float32Array per vertex -> TEXCOORD_1 (world box UV; no texture is bound to it),
//            tex?: name in `textures` (its own image; alpha used as a MASK), glow, extras }]
// nodes:  [{ name, mesh: index | name, translation?, rotation? (quat), scale?, extras? }] — default: one node per mesh
// palettePng: Uint8Array PNG bytes (optional)
export function writeGlb({ meshes, nodes = null, palettePng = null, textures = {}, sceneName = 'MapSmith' }) {
  const chunks = [], bufferViews = [], accessors = [], gMeshes = [], materials = [];
  let off = 0;
  const addView = (bytes, target) => {
    chunks.push(bytes, new Uint8Array(pad4(bytes.length) - bytes.length));
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length, ...(target ? { target } : {}) });
    off += pad4(bytes.length);
    return bufferViews.length - 1;
  };
  const f32 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let texIndex = null;
  const images = [], gTextures = [], samplers = [];
  if (palettePng) {
    images.push({ bufferView: addView(palettePng), mimeType: 'image/png', name: 'palette' });
    samplers.push({ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }); // nearest, clamp
    gTextures.push({ source: 0, sampler: 0 });
    texIndex = 0;
  }
  const texByName = {}; // extra images (leaf cards): linear filtering, repeat
  for (const [name, png] of Object.entries(textures)) {
    if (!meshes.some((m) => m.tex === name && m.pos.length)) continue;
    images.push({ bufferView: addView(png), mimeType: 'image/png', name });
    samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 });
    gTextures.push({ source: images.length - 1, sampler: samplers.length - 1 });
    texByName[name] = gTextures.length - 1;
  }
  const meshIndex = new Map();
  for (const m of meshes) {
    if (!m.pos.length) continue;
    const vc = m.pos.length / 3;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], m.pos[i + a]); mx[a] = Math.max(mx[a], m.pos[i + a]); }
    const attrs = {};
    accessors.push({ bufferView: addView(f32(m.pos), 34962), componentType: 5126, count: vc, type: 'VEC3', min: mn, max: mx }); attrs.POSITION = accessors.length - 1;
    accessors.push({ bufferView: addView(f32(flatNormals(m.pos)), 34962), componentType: 5126, count: vc, type: 'VEC3' }); attrs.NORMAL = accessors.length - 1;
    if (m.col) { const lin = new Float32Array(m.col.length); for (let i = 0; i < lin.length; i++) lin[i] = toLin(m.col[i]); accessors.push({ bufferView: addView(f32(lin), 34962), componentType: 5126, count: vc, type: 'VEC3' }); attrs.COLOR_0 = accessors.length - 1; }
    if (m.uvs) { accessors.push({ bufferView: addView(f32(Float32Array.from(m.uvs)), 34962), componentType: 5126, count: vc, type: 'VEC2' }); attrs.TEXCOORD_0 = accessors.length - 1; }
    else if (m.uv) { const uv = new Float32Array(vc * 2); for (let i = 0; i < vc; i++) { uv[i * 2] = m.uv[0]; uv[i * 2 + 1] = m.uv[1]; } accessors.push({ bufferView: addView(f32(uv), 34962), componentType: 5126, count: vc, type: 'VEC2' }); attrs.TEXCOORD_0 = accessors.length - 1; }
    if (m.uvs1) { accessors.push({ bufferView: addView(f32(m.uvs1), 34962), componentType: 5126, count: vc, type: 'VEC2' }); attrs.TEXCOORD_1 = accessors.length - 1; }
    const mat = { name: m.matName || m.name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1, ...(texIndex != null && m.uv ? { baseColorTexture: { index: texIndex } } : {}) }, doubleSided: true };
    if (m.glow && texIndex != null && m.uv) { mat.emissiveTexture = { index: texIndex }; mat.emissiveFactor = [1, 1, 1]; }
    if (m.tex && texByName[m.tex] != null) { mat.pbrMetallicRoughness.baseColorTexture = { index: texByName[m.tex] }; mat.alphaMode = 'MASK'; mat.alphaCutoff = 0.5; }
    if (m.noMaterial) { gMeshes.push({ name: m.name, primitives: [{ attributes: attrs }], ...(m.extras ? { extras: m.extras } : {}) }); meshIndex.set(m.name, gMeshes.length - 1); continue; }
    materials.push(mat);
    gMeshes.push({ name: m.name, primitives: [{ attributes: attrs, material: materials.length - 1 }], ...(m.extras ? { extras: m.extras } : {}) });
    meshIndex.set(m.name, gMeshes.length - 1);
  }
  const gNodes = (nodes || meshes.filter((m) => m.pos.length).map((m) => ({ name: m.name, mesh: m.name, extras: m.extras }))).map((n) => {
    const out = { name: n.name, mesh: typeof n.mesh === 'number' ? n.mesh : meshIndex.get(n.mesh) };
    if (n.translation) out.translation = n.translation;
    if (n.rotation) out.rotation = n.rotation;
    if (n.scale) out.scale = n.scale;
    if (n.extras) out.extras = n.extras;
    return out;
  }).filter((n) => n.mesh !== undefined);
  const json = {
    asset: { version: '2.0', generator: 'MapSmith bake' },
    scene: 0, scenes: [{ name: sceneName, nodes: gNodes.map((_, i) => i) }],
    nodes: gNodes, meshes: gMeshes, ...(materials.length ? { materials } : {}), accessors, bufferViews, buffers: [{ byteLength: off }],
    ...(images.length ? { images, textures: gTextures, samplers } : {}),
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jlen = pad4(jb.length), total = 12 + 8 + jlen + 8 + off;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jb, 20); out.fill(0x20, 20 + jb.length, 20 + jlen);
  dv.setUint32(20 + jlen, off, true); dv.setUint32(24 + jlen, 0x004e4942, true);
  let p = 28 + jlen;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

// yaw (degrees, around +Y) -> quaternion [x, y, z, w]
export const yawQuat = (deg) => { const a = (deg * Math.PI) / 360; return [0, Math.sin(a), 0, Math.cos(a)]; };
