// Read a map somebody else made: a GLB file -> triangle soup in world space, one entry per node x primitive
// (x instance). Pure JS. Only plain GLB: no meshopt / Draco compression, buffers inside the file.
// Axes and units are taken as glTF says: metres, +Y up.
//
// readGlb(bytes) -> { entries: [{ node, mesh, material, role (from extras, if any), instance, pos: Float32Array }], warnings: [text] }
const COMP = { 5120: [Int8Array, 1, 127], 5121: [Uint8Array, 1, 255], 5122: [Int16Array, 2, 32767], 5123: [Uint16Array, 2, 65535], 5125: [Uint32Array, 4, 4294967295], 5126: [Float32Array, 4, 1] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const READ = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' };

const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function trs(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = q, xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [(1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0, 2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0, 2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
}

export function readGlb(bytes) {
  const fail = (m) => { throw new Error(m); };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, true) !== 0x46546c67) fail('GLB 파일이 아닙니다 (.gltf + .bin은 GLB로 묶어서 주세요).');
  if (dv.getUint32(4, true) !== 2) fail('glTF 2.0 GLB만 읽습니다.');
  let json = null, bin = null;
  for (let o = 12; o + 8 <= bytes.length;) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true), body = bytes.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942 && !bin) bin = body;
    o += 8 + len + ((4 - (len % 4)) % 4);
  }
  if (!json) fail('GLB 안에 JSON이 없습니다.');
  const packed = ['EXT_meshopt_compression', 'KHR_draco_mesh_compression'].filter((e) => (json.extensionsUsed || []).includes(e) || (json.extensionsRequired || []).includes(e));
  if (packed.length) fail(`압축한 GLB는 읽지 않습니다 (${packed.join(', ')}). 압축하기 전의 GLB를 주세요.`);
  const warnings = [];
  const buffers = (json.buffers || []).map((b, i) => {
    if (b.uri === undefined) return i === 0 && bin ? bin : fail('GLB 안에 버퍼가 없습니다.');
    const m = /^data:[^;,]*;base64,(.*)$/.exec(b.uri);
    if (!m) fail('바깥 파일을 가리키는 버퍼는 읽지 않습니다. GLB 하나로 묶어서 주세요.');
    return Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  });
  // accessor -> flat numbers (count x components)
  const cache = new Map();
  const accessor = (i) => {
    if (cache.has(i)) return cache.get(i);
    const a = json.accessors[i], n = NCOMP[a.type], C = COMP[a.componentType];
    if (!a || !n || !C) fail(`읽을 수 없는 accessor입니다 (#${i}).`);
    if (a.sparse) fail('sparse accessor는 읽지 않습니다.');
    const out = a.componentType === 5126 || a.normalized ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
    if (a.bufferView !== undefined) {
      const v = json.bufferViews[a.bufferView], buf = buffers[v.buffer], d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const stride = v.byteStride || C[1] * n, base = (v.byteOffset || 0) + (a.byteOffset || 0), get = READ[a.componentType];
      for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { const val = d[get](base + k * stride + c * C[1], true); out[k * n + c] = a.normalized ? Math.max(-1, val / C[2]) : val; }
    }
    cache.set(i, out);
    return out;
  };
  const entries = [];
  const matName = (m) => (m === undefined ? '' : json.materials?.[m]?.name || `material_${m}`);
  const emit = (ni, node, world, inst) => {
    const mesh = json.meshes[node.mesh];
    mesh.primitives.forEach((pr, pi) => {
      if ((pr.mode ?? 4) !== 4) { warnings.push(`${node.name || `node_${ni}`}: 삼각형 목록이 아닌 프리미티브(mode ${pr.mode})는 건너뜁니다.`); return; }
      if (pr.attributes?.POSITION === undefined) return;
      const P = accessor(pr.attributes.POSITION), I = pr.indices !== undefined ? accessor(pr.indices) : null, n = I ? I.length : P.length / 3;
      const pos = new Float32Array((n - (n % 3)) * 3);
      for (let k = 0; k < pos.length / 3; k++) {
        const v = (I ? I[k] : k) * 3, x = P[v], y = P[v + 1], z = P[v + 2];
        pos[k * 3] = world[0] * x + world[4] * y + world[8] * z + world[12];
        pos[k * 3 + 1] = world[1] * x + world[5] * y + world[9] * z + world[13];
        pos[k * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
      }
      const role = pr.extras?.role || mesh.extras?.role || node.extras?.role || null;
      if (pos.length) entries.push({ node: node.name || `node_${ni}`, mesh: mesh.name || `mesh_${node.mesh}`, material: matName(pr.material), role, instance: inst, pos, prim: pi });
    });
  };
  const seen = new Set();
  const walk = (ni, parent) => {
    if (seen.has(ni)) return; // a node has one parent
    seen.add(ni);
    const node = json.nodes[ni], world = mul(parent, node.matrix || trs(node.translation, node.rotation, node.scale));
    if (node.mesh !== undefined) {
      if (node.skin !== undefined) warnings.push(`${node.name || `node_${ni}`}: 스킨(뼈) 메시는 쉬는 자세 그대로 읽습니다.`);
      const gi = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
      if (gi) {
        const T = gi.TRANSLATION !== undefined ? accessor(gi.TRANSLATION) : null, R = gi.ROTATION !== undefined ? accessor(gi.ROTATION) : null, S = gi.SCALE !== undefined ? accessor(gi.SCALE) : null;
        const count = (T || R || S).length / (T || S ? 3 : 4);
        for (let k = 0; k < count; k++) emit(ni, node, mul(world, trs(T ? [T[k * 3], T[k * 3 + 1], T[k * 3 + 2]] : undefined, R ? [R[k * 4], R[k * 4 + 1], R[k * 4 + 2], R[k * 4 + 3]] : undefined, S ? [S[k * 3], S[k * 3 + 1], S[k * 3 + 2]] : undefined)), k);
      } else emit(ni, node, world, null);
    }
    for (const c of node.children || []) walk(c, world);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const ni of scene ? scene.nodes : (json.nodes || []).map((_, i) => i)) walk(ni, IDENT);
  return { entries, warnings, generator: json.asset?.generator || null };
}
