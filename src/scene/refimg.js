// Reference images (M9), pure JS: colours, legend zones, measured shapes, part proposals.
// Images are { w, h, data: Uint8Array RGBA } (decoding lives in src/ref/decode.mjs for Node).
// Top-down sketch convention: image up = north (-Z), image right = east (+X), sizeM = width of the image in metres.

// ---------- colour ----------
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function rgbToLab(r, g, b) {
  const R = lin(r / 255), G = lin(g / 255), B = lin(b / 255);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export const hexRgb = (h) => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Box downscale so the longest side is at most maxSide (keeps aspect).
export function shrink(img, maxSide = 256) {
  const s = Math.max(1, Math.ceil(Math.max(img.w, img.h) / maxSide));
  if (s === 1) return img;
  const w = Math.floor(img.w / s), h = Math.floor(img.h / s), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const acc = [0, 0, 0, 0];
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const o = ((y * s + j) * img.w + x * s + i) * 4; for (let c = 0; c < 4; c++) acc[c] += img.data[o + c]; }
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = acc[c] / (s * s);
  }
  return { w, h, data: out };
}

// Nearest-pixel downscale for sketches: averaging would blend two legend colours into a third one at borders.
export function shrinkNearest(img, maxSide = 400) {
  const s = Math.max(1, Math.ceil(Math.max(img.w, img.h) / maxSide));
  if (s === 1) return img;
  const w = Math.floor(img.w / s), h = Math.floor(img.h / s), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const so = ((y * s + (s >> 1)) * img.w + x * s + (s >> 1)) * 4; out.set(img.data.subarray(so, so + 4), (y * w + x) * 4); }
  return { w, h, data: out };
}

// Main colours: deterministic k-means in Lab (start: most common 4-bit bin, then farthest bins). Transparent pixels are skipped.
export function palette(img, k = 6) {
  const px = [], bins = new Map();
  for (let i = 0; i < img.w * img.h; i++) {
    const o = i * 4;
    if (img.data[o + 3] < 128) continue;
    const r = img.data[o], g = img.data[o + 1], b = img.data[o + 2];
    px.push([r, g, b, rgbToLab(r, g, b)]);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bins.set(key, (bins.get(key) || 0) + 1);
  }
  if (!px.length) return [];
  const binLab = [...bins.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([key, n]) => ({ n, lab: rgbToLab(((key >> 8) & 15) * 16 + 8, ((key >> 4) & 15) * 16 + 8, (key & 15) * 16 + 8) }));
  const cent = [binLab[0].lab];
  while (cent.length < Math.min(k, binLab.length)) {
    let best = null, bestScore = -1;
    for (const b of binLab) { const d = Math.min(...cent.map((c) => dE(c, b.lab))); const score = d * d * Math.sqrt(b.n); if (score > bestScore) { bestScore = score; best = b; } }
    if (!best || bestScore <= 0) break;
    cent.push(best.lab);
  }
  let assign = new Int32Array(px.length);
  for (let it = 0; it < 12; it++) {
    const sum = cent.map(() => [0, 0, 0, 0, 0, 0, 0]);
    for (let i = 0; i < px.length; i++) {
      let bi = 0, bd = Infinity;
      for (let c = 0; c < cent.length; c++) { const d = dE(px[i][3], cent[c]); if (d < bd) { bd = d; bi = c; } }
      assign[i] = bi;
      const s = sum[bi]; s[0] += px[i][3][0]; s[1] += px[i][3][1]; s[2] += px[i][3][2]; s[3] += px[i][0]; s[4] += px[i][1]; s[5] += px[i][2]; s[6]++;
    }
    for (let c = 0; c < cent.length; c++) if (sum[c][6]) cent[c] = [sum[c][0] / sum[c][6], sum[c][1] / sum[c][6], sum[c][2] / sum[c][6]];
    if (it === 11) return cent.map((lab, c) => ({ hex: rgbHex(sum[c][3] / (sum[c][6] || 1), sum[c][4] / (sum[c][6] || 1), sum[c][5] / (sum[c][6] || 1)), lab: lab.map((v) => +v.toFixed(1)), share: +(sum[c][6] / px.length).toFixed(3) }))
      .filter((p) => p.share >= 0.01).sort((a, b) => b.share - a.share);
  }
  return [];
}

// How far apart two palettes are: share-weighted mean of each colour's nearest ΔE, both ways.
export function paletteDistance(a, b) {
  if (!a.length || !b.length) return null;
  const one = (x, y) => x.reduce((s, p) => s + p.share * Math.min(...y.map((q) => dE(p.lab, q.lab))), 0) / x.reduce((s, p) => s + p.share, 0);
  return +((one(a, b) + one(b, a)) / 2).toFixed(1);
}

// For each material used in the scene: the nearest reference colour (the agent and person decide whether to take it).
export function proposeMaterials(pal, style, usedMats) {
  return usedMats.filter((m) => style.materials[m]).map((m) => {
    const now = style.materials[m].color, nowLab = rgbToLab(...hexRgb(now));
    let best = null;
    for (const p of pal) { const d = dE(nowLab, p.lab); if (!best || d < best.d) best = { p, d }; }
    return { mat: m, kind: style.materials[m].kind, now, suggest: best?.p.hex ?? null, dE: best ? +best.d.toFixed(1) : null, share: best?.p.share ?? 0 };
  });
}

// ---------- top-down sketch ----------
export const LEGEND = [
  { zone: 'lava', color: '#ff5a1f', label: '용암' },
  { zone: 'slope', color: '#8c3a2a', label: '분화구 안쪽 경사' },
  { zone: 'rim', color: '#d2b48c', label: '림·걷는 땅' },
  { zone: 'bridge', color: '#ffd400', label: '다리' },
  { zone: 'ledge', color: '#8b5a2b', label: '곶(난간 없는 돌출부)' },
  { zone: 'tree', color: '#2f8f4e', label: '나무 (점 하나에 한 그루)' },
  { zone: 'rock', color: '#7f7f7f', label: '바위 (점 하나에 하나)' },
  { zone: 'spawn', color: '#2a7fff', label: '스폰 자리' },
];
const LEG_LAB = (legend) => legend.map((l) => ({ ...l, lab: rgbToLab(...hexRgb(l.color)) }));

// zone index per pixel (-1 = none: background, void, unknown colour)
export function zones(img, legend = LEGEND, maxDE = 22) {
  const L = LEG_LAB(legend), out = new Int8Array(img.w * img.h).fill(-1);
  let none = 0, unknown = 0;
  for (let i = 0; i < img.w * img.h; i++) {
    const o = i * 4;
    if (img.data[o + 3] < 128) { none++; continue; }
    const lab = rgbToLab(img.data[o], img.data[o + 1], img.data[o + 2]);
    let bi = -1, bd = maxDE;
    for (let k = 0; k < L.length; k++) { const d = dE(lab, L[k].lab); if (d < bd) { bd = d; bi = k; } }
    out[i] = bi;
    if (bi < 0) { none++; if (lab[0] > 8 && lab[0] < 94) unknown++; } // white paper or black = background, not an unknown colour
  }
  return { labels: out, w: img.w, h: img.h, noneShare: +(none / (img.w * img.h)).toFixed(3), unknownShare: +(unknown / (img.w * img.h)).toFixed(3) };
}

// connected pieces of one zone (4-neighbour), with moments for size and direction
function components(z, k, minPx, join = 0) {
  const { labels, w, h } = z, seen = new Uint8Array(w * h), out = [];
  let mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = labels[i] === k ? 1 : 0;
  if (join > 0) { // dilate by `join` pixels so pieces closer than that become one
    const d = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) for (let j = -join; j <= join; j++) for (let i = -join; i <= join; i++) { const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < w && Y < h) d[Y * w + X] = 1; }
    mask = d;
  }
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    const stack = [s], pix = [];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(); pix.push(i);
      const x = i % w, y = (i / w) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!seen[j] && mask[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    const own = join > 0 ? pix.filter((i) => labels[i] === k) : pix;
    if (own.length >= minPx) out.push(own);
  }
  return out;
}
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))]; };
const r1 = (v) => +v.toFixed(1), r2 = (v) => +v.toFixed(2);

// Read a sketch into measured shapes (metres) and proposed scene operations for the existing parts.
export function readSketch(img, { sizeM = 100, legend = LEGEND, scene = null, treeGen = 'tree', rockGen = 'rock' } = {}) {
  const z = zones(img, legend);
  const mpp = sizeM / img.w;
  const pos = (i) => [((i % z.w) + 0.5 - z.w / 2) * mpp, (((i / z.w) | 0) + 0.5 - z.h / 2) * mpp]; // [X, Z]
  const K = Object.fromEntries(legend.map((l, k) => [l.zone, k]));
  const all = (k) => { const a = []; for (let i = 0; i < z.labels.length; i++) if (z.labels[i] === k) a.push(i); return a; };
  const minPx = Math.max(2, Math.round((0.6 / mpp) ** 2));
  const measured = { sizeM, metresPerPixel: r2(mpp), noneShare: z.noneShare, zones: {} };
  const ops = [], notes = [];
  const centroid = (pix) => { let x = 0, y = 0; for (const i of pix) { const p = pos(i); x += p[0]; y += p[1]; } return [x / pix.length, y / pix.length]; };

  const lavaPx = K.lava != null ? all(K.lava) : [];
  const crater = [...lavaPx, ...(K.slope != null ? all(K.slope) : [])];
  const centre = crater.length ? centroid(lavaPx.length ? lavaPx : crater) : [0, 0];
  const dist = (i) => { const p = pos(i); return Math.hypot(p[0] - centre[0], p[1] - centre[1]); };
  measured.centre = centre.map(r2);

  // crater: lava disc, inner slope, rim ring
  if (lavaPx.length) {
    const byArea = Math.sqrt((lavaPx.length * mpp * mpp) / Math.PI), byDist = pct(lavaPx.map(dist), 98) + mpp / 2;
    const lavaR = Math.max(byArea, byDist); // things drawn over the lava (bridges) hide part of its area
    measured.zones.lava = { areaM2: r1(lavaPx.length * mpp * mpp), radiusM: r2(lavaR), radiusByAreaM: r2(byArea) };
    const slopePx = K.slope != null ? all(K.slope) : [];
    const rimPx = K.rim != null ? all(K.rim) : [];
    const slopeTopR = slopePx.length ? pct(slopePx.map(dist), 97) : lavaR + 4.7;
    const rimOuterR = rimPx.length ? pct(rimPx.map(dist).filter((d) => d < slopeTopR * 2.2), 97) : slopeTopR + 5.2;
    measured.zones.slope = { outerRadiusM: r2(slopeTopR), measured: !!slopePx.length };
    measured.zones.rim = { outerRadiusM: r2(rimOuterR), measured: !!rimPx.length };
    if (Math.hypot(...centre) > mpp * 2) notes.push(`화구 가운데가 그림 가운데에서 ${r1(Math.hypot(...centre))} m 벗어나 있습니다. 부품은 그 자리에 둡니다.`);
    ops.push({ op: 'add', part: 'craterRing', id: 'crater', at: [r2(centre[0]), 0, r2(centre[1])], params: { lavaR: r2(Math.max(4, lavaR - 0.1)), slopeTopR: r2(Math.max(lavaR + 1, slopeTopR)), rimOuterR: r2(Math.max(slopeTopR + 1, rimOuterR)) } });
    ops.push({ op: 'add', part: 'lava', id: 'lava', at: [r2(centre[0]), 0, r2(centre[1])], params: { radius: r2(lavaR) } });
  } else notes.push('용암 색 영역이 없어 화구 부품을 넣지 않았습니다.');

  // bridges: a crossing (X) is one connected piece, so split it by direction around its middle
  if (K.bridge != null) {
    const list = [];
    for (const pix of components(z, K.bridge, minPx, Math.max(1, Math.ceil(0.6 / mpp)))) {
      const c = centroid(pix);
      const P = pix.map(pos);
      const hist = new Float64Array(180);
      for (const p of P) { const dx = p[0] - c[0], dz = p[1] - c[1]; if (Math.hypot(dx, dz) < 2 * mpp * 3) continue; hist[(Math.round((Math.atan2(dz, dx) * 180) / Math.PI) + 360) % 180]++; }
      const sm = Array.from({ length: 180 }, (_, a) => { let s = 0; for (let d = -3; d <= 3; d++) s += hist[(a + d + 180) % 180]; return s; });
      const peaks = [];
      const mx = Math.max(...sm);
      for (let a = 0; a < 180; a++) if (sm[a] >= 0.25 * mx && sm[a] >= sm[(a + 1) % 180] && sm[a] > sm[(a + 179) % 180] && !peaks.some((q) => Math.min(Math.abs(q - a), 180 - Math.abs(q - a)) < 20)) peaks.push(a);
      for (const a0 of peaks.slice(0, 4)) {
        // refine the direction with the principal axis of the pixels in this direction's band
        const t0 = (a0 * Math.PI) / 180;
        let sxx = 0, szz = 0, sxz = 0;
        for (const p of P) { const dx = p[0] - c[0], dz = p[1] - c[1], s0 = dx * Math.cos(t0) + dz * Math.sin(t0), q0 = -dx * Math.sin(t0) + dz * Math.cos(t0); if (Math.abs(q0) < Math.max(3, 0.12 * Math.abs(s0) + 2)) { sxx += dx * dx; szz += dz * dz; sxz += dx * dz; } }
        const t = 0.5 * Math.atan2(2 * sxz, sxx - szz), a = ((Math.round((t * 180) / Math.PI) % 180) + 180) % 180;
        const ux = Math.cos(t), uz = Math.sin(t);
        const along = [], across = [];
        for (const p of P) { const dx = p[0] - c[0], dz = p[1] - c[1], s = dx * ux + dz * uz, q = -dx * uz + dz * ux; if (Math.abs(q) < Math.max(4, 0.15 * Math.abs(s) + 3)) { along.push(s); if (Math.abs(s) > 4) across.push(q); } }
        const lo = pct(along, 1), hi = pct(along, 99);
        const width = across.length ? pct(across, 95) - pct(across, 5) + mpp : 0;
        const mid = (lo + hi) / 2;
        list.push({ at: [c[0] + ux * mid, c[1] + uz * mid], lengthM: hi - lo + mpp, widthM: width, dirDeg: a });
      }
    }
    measured.zones.bridge = list.map((b) => ({ at: b.at.map(r2), lengthM: r2(b.lengthM), widthM: r2(b.widthM), dirDeg: b.dirDeg }));
    list.forEach((b, k) => {
      // bridge runs along local +X; yaw turns +X to (cos yaw, 0, -sin yaw)
      const yaw = ((-b.dirDeg % 180) + 180) % 180;
      ops.push({ op: 'add', part: 'bridge', id: `bridge_${k + 1}`, at: [r2(b.at[0]), 0, r2(b.at[1])], yaw: yaw > 90 ? yaw - 180 : yaw, params: { length: r1(b.lengthM), width: r1(Math.max(0.8, b.widthM)), rails: false } });
    });
  }

  // capes (ledges) out from the rim
  if (K.ledge != null) {
    const list = components(z, K.ledge, minPx).map((pix) => {
      const c = centroid(pix), deg = (((Math.atan2(c[1] - centre[1], c[0] - centre[0]) * 180) / Math.PI) + 360) % 360;
      const d = pix.map(dist), t = (deg * Math.PI) / 180;
      const across = pix.map((i) => { const p = pos(i); return -(p[0] - centre[0]) * Math.sin(t) + (p[1] - centre[1]) * Math.cos(t); });
      return { deg: r1(deg), startR: r2(pct(d, 1)), lengthM: r2(pct(d, 99) - pct(d, 1) + mpp), widthM: r2(pct(across, 95) - pct(across, 5) + mpp) };
    }).filter((l) => l.lengthM >= 1); // shorter bits are border noise, not capes
    measured.zones.ledge = list;
    list.forEach((l, k) => ops.push({ op: 'add', part: 'ledge', id: `ledge_${k + 1}`, params: { deg: l.deg, startR: l.startR, length: Math.max(1, l.lengthM), width: Math.max(0.8, l.widthM) } }));
  }

  // dots: trees, rocks, spawns
  const dots = (zone) => (K[zone] == null ? [] : components(z, K[zone], 1).map((pix) => centroid(pix)));
  const ring = (pts) => { const d = pts.map((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1])); return { count: pts.length, rMin: r1(pct(d, 2)), rMax: r1(pct(d, 98)) }; };
  const assetFor = (cat) => scene && Object.entries(scene.assets || {}).find(([, a]) => a.gen && (cat === 'tree' ? /tree|pine/i.test(a.gen) : /rock/i.test(a.gen)))?.[0];
  for (const [zone, idx] of [['tree', 'trees'], ['rock', 'rocks']]) {
    const pts = dots(zone);
    if (!pts.length) continue;
    const m = ring(pts);
    measured.zones[zone] = m;
    // use the scene's own tree/rock asset if it has one; otherwise add one (generator chosen by the caller, default tree / rock)
    let asset = assetFor(zone);
    if (!asset) { asset = `${zone}_sketch`; ops.push({ op: 'asset', id: asset, gen: zone === 'tree' ? treeGen : rockGen }); }
    ops.push({ op: 'add', part: 'scatter', id: `${idx}_sketch`, params: { asset, count: m.count, rMin: m.rMin, rMax: Math.max(m.rMin + 0.5, m.rMax), ...(zone === 'rock' ? { avoidPlay: false } : {}) } });
  }
  const spawns = dots('spawn');
  if (spawns.length) {
    measured.zones.spawn = spawns.map((p) => p.map(r2));
    const rimZ = 3.8;
    spawns.forEach((p, k) => ops.push({ op: 'add', part: 'spawnPoint', id: `spawn_${k + 1}`, at: [r2(p[0]), rimZ, r2(p[1])], params: { team: k } }));
  }
  measured.unknownShare = z.unknownShare;
  if (z.unknownShare > 0.15) notes.push(`그림의 ${Math.round(z.unknownShare * 100)}%가 범례에 없는 색입니다(바탕으로 봄). 범례 색으로 칠했는지 확인해 주세요.`);
  return { measured, ops, notes, legend: legend.map(({ zone, color, label }) => ({ zone, color, label })) };
}

// Draw the scene from above in legend colours (to show the person, and to compare with their sketch).
// index = makeIndex(walk/solid pieces); instances/markers give dots. Returns an RGBA image.
export function sketchFromScene(built, index, { sizeM = 100, px = 256, legend = LEGEND } = {}) {
  const col = Object.fromEntries(legend.map((l) => [l.zone, hexRgb(l.color)]));
  const zoneOf = (piece) => {
    if (!piece) return null;
    if (piece.mat === 'lava') return 'lava';
    if (piece.mat === 'plank') return 'bridge';
    if (piece.mat === 'ledge') return 'ledge';
    if (piece.role === 'walk' && piece.mat === 'crater') return 'slope';
    if (piece.role === 'walk') return 'rim';
    return null;
  };
  const w = px, h = px, data = new Uint8Array(w * h * 4), mpp = sizeM / w;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = (x + 0.5 - w / 2) * mpp, Z = (y + 0.5 - h / 2) * mpp;
    const hit = index.hitsDown(X, 200, Z, -200)[0];
    const zn = zoneOf(hit?.piece);
    const c = zn ? col[zn] : [255, 255, 255];
    const o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
  }
  const dot = (X, Z, rgb, r = 1) => { const cx = Math.round(X / mpp + w / 2 - 0.5), cy = Math.round(Z / mpp + h / 2 - 0.5); for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const x = cx + i, y = cy + j; if (x < 0 || y < 0 || x >= w || y >= h) continue; const o = (y * w + x) * 4; data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; } };
  for (const it of built.instances || []) {
    const a = built.scene.assets?.[it.asset];
    const tree = a && /tree|pine/i.test(a.gen), rock = a && /rock/i.test(a.gen);
    if (tree || rock) dot(it.pos[0], it.pos[2], tree ? col.tree : col.rock, 0);
  }
  for (const m of built.markers || []) if (/spawn/i.test(m.name)) dot(m.pos[0], m.pos[2], col.spawn, 1);
  return { w, h, data };
}

// Overlap of two sketches per area zone (intersection over union); dot zones (trees, rocks, spawns) compare counts.
const DOTS = new Set(['tree', 'rock', 'spawn']);
export function compareSketches(a, b, legend = LEGEND) {
  const za = zones(a, legend), zb = zones(b, legend), out = {};
  legend.forEach((l, k) => {
    if (DOTS.has(l.zone)) { const na = components(za, k, 1).length, nb = components(zb, k, 1).length; if (na || nb) out[l.zone] = { count: [na, nb] }; return; }
    let inter = 0, uni = 0;
    for (let i = 0; i < za.labels.length; i++) { const x = za.labels[i] === k, y = zb.labels[i] === k; if (x && y) inter++; if (x || y) uni++; }
    if (uni) out[l.zone] = +(inter / uni).toFixed(3);
  });
  return out;
}
