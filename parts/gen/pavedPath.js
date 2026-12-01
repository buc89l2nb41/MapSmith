// Agent-written part (park test map): a curved stone-paver path that drapes over the ground (parkLawn),
// with optional flower-bush rows and lamp posts along it. The path runs from the part's origin along local +X.
export default {
  name: 'pavedPath',
  label: '돌길',
  desc: '보도블록 돌길. 로컬 +X로 뻗으며 S자로 휠 수 있고, 땅 위를 따라 놓입니다. 길가에 꽃 덤불 줄과 가로등을 둘 수 있습니다.',
  params: {
    length: { label: '길이', min: 6, max: 200, step: 1, default: 90, unit: 'm' },
    width: { label: '폭', min: 1, max: 12, step: 0.1, default: 3.6, unit: 'm' },
    bend: { label: '첫 굽이', min: -40, max: 40, step: 0.5, default: 10, unit: 'm' },
    bend2: { label: '둘째 굽이', min: -40, max: 40, step: 0.5, default: -8, unit: 'm' },
    endSide: { label: '끝 옆으로', min: -60, max: 60, step: 0.5, default: 0, unit: 'm' },
    flowers: { type: 'enum', label: '꽃 덤불 줄', options: ['none', 'left', 'right', 'both'], default: 'left' },
    flowerColour: { type: 'enum', label: '꽃 색', options: ['pink', 'yellow', 'mixed'], default: 'mixed' },
    flowerGap: { label: '길과 꽃 사이', min: 0.5, max: 20, step: 0.1, default: 4, unit: 'm' },
    lampEvery: { label: '가로등 간격 (0이면 없음)', min: 0, max: 60, step: 1, default: 22, unit: 'm' },
  },
  build(p, ctx, kit) {
    const L = p.length;
    const P = [[0, 0], [L / 3, p.bend], [(2 * L) / 3, p.bend2], [L, p.endSide]];
    const at = (t) => { const u = 1 - t; return [0, 1].map((k) => u * u * u * P[0][k] + 3 * u * u * t * P[1][k] + 3 * u * t * t * P[2][k] + t * t * t * P[3][k]); };
    // sample by arc length
    const raw = []; for (let i = 0; i <= 400; i++) raw.push(at(i / 400));
    const acc = [0]; for (let i = 1; i < raw.length; i++) acc.push(acc[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const total = acc[acc.length - 1];
    const pointAt = (s) => { let i = 1; while (i < acc.length - 1 && acc[i] < s) i++; const f = (s - acc[i - 1]) / ((acc[i] - acc[i - 1]) || 1); const a = raw[i - 1], b = raw[i]; const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f; const tx = b[0] - a[0], tz = b[1] - a[1], tl = Math.hypot(tx, tz) || 1; return { x, z, tx: tx / tl, tz: tz / tl }; };
    const g = (x, z) => ctx.ground(x, z) ?? 0;
    const lift = 0.07;
    // pavers: rows of 0.6 m along, 4 across, each paver its own two triangles with its own shade
    const rowLen = 0.6, across = 4, rows = Math.max(2, Math.round(total / rowLen));
    const pos = [], col = [];
    const light = kit.hex(ctx.tint('path', '#ddd3c4')), dark = kit.hex(ctx.tint('path', '#c2b6a5'));
    const edge = (s, w) => { const q = pointAt(s); const nx = -q.tz, nz = q.tx; const x = q.x + nx * w, z = q.z + nz * w; return [x, g(x, z) + lift, z]; };
    const up = (a, b, c) => { const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2]; return uz * vx - ux * vz > 0 ? [a, b, c] : [a, c, b]; };
    for (let r = 0; r < rows; r++) {
      const s0 = (r / rows) * total, s1 = ((r + 1) / rows) * total, off = r % 2 ? 0.5 : 0; // running bond
      for (let k = -1; k < across; k++) {
        const w0 = Math.max(-0.5, (k + off) / across - 0.5) * p.width, w1 = Math.min(0.5, (k + 1 + off) / across - 0.5) * p.width;
        if (w1 - w0 < 0.05) continue;
        const a = edge(s0 + 0.03, w0 + 0.03), b = edge(s1 - 0.03, w0 + 0.03), c = edge(s1 - 0.03, w1 - 0.03), d = edge(s0 + 0.03, w1 - 0.03);
        const shade = kit.mix(dark, light, 0.35 + 0.65 * ctx.rng.next());
        for (const t of [up(a, b, c), up(a, c, d)]) for (const v of t) { pos.push(...v); col.push(...shade); }
      }
    }
    // grout bed just below the pavers so there are no holes between them
    const bed = [];
    for (let r = 0; r < rows; r++) {
      const s0 = (r / rows) * total, s1 = ((r + 1) / rows) * total;
      const a = edge(s0, -p.width / 2), b = edge(s1, -p.width / 2), c = edge(s1, p.width / 2), d = edge(s0, p.width / 2);
      for (const v of [a, b, c, d]) v[1] -= 0.03;
      for (const t of [up(a, b, c), up(a, c, d)]) for (const v of t) bed.push(...v);
    }
    const pieces = [{ mat: 'path', role: 'walk', outline: false, pos, col }, { mat: 'pathDark', role: 'walk', outline: false, pos: bed }];
    // flower bushes: smooth round leaf mounds with flower dots (sphere profile from top pole down faces outward)
    const ball = (R, seg, rings) => { const out = []; for (let i = 0; i <= rings; i++) { const a = (i / rings) * Math.PI; out.push([Math.max(0.0001, Math.sin(a) * R), Math.cos(a) * R]); } return kit.lathe(out, seg); };
    if (p.flowers !== 'none') {
      const sides = p.flowers === 'both' ? [-1, 1] : [p.flowers === 'left' ? 1 : -1];
      const leaves = [], pink = [], yellow = [];
      for (const side of sides) for (let s = 1.2; s < total - 1.2; s += 1.6) {
        const q = pointAt(s), wob = (ctx.rng.next() - 0.5) * 0.6;
        const x = q.x - q.tz * side * (p.width / 2 + p.flowerGap + wob), z = q.z + q.tx * side * (p.width / 2 + p.flowerGap + wob);
        const r = 0.75 + ctx.rng.next() * 0.35, y = g(x, z);
        leaves.push(kit.at(ball(r, 10, 5), [x, y + r * 0.45, z], [0, 0, 0], [1, 0.72, 1]));
        const usePink = p.flowerColour === 'pink' || (p.flowerColour === 'mixed' && Math.floor(s / 9) % 2 === 0);
        for (let f = 0; f < 4; f++) {
          const a = ctx.rng.next() * Math.PI * 2, rr = r * (0.2 + 0.6 * ctx.rng.next());
          (usePink ? pink : yellow).push(kit.at(ball(0.17, 5, 3), [x + Math.cos(a) * rr, y + r * 0.85 + ctx.rng.next() * 0.15, z + Math.sin(a) * rr]));
        }
      }
      if (leaves.length) pieces.push({ mat: 'bushLeaf', role: 'dress', ...kit.merge(leaves) });
      if (pink.length) pieces.push({ mat: 'flowerPink', role: 'dress', outline: false, ...kit.merge(pink) });
      if (yellow.length) pieces.push({ mat: 'flowerYellow', role: 'dress', outline: false, ...kit.merge(yellow) });
    }
    // lamp posts on the right side
    if (p.lampEvery > 0) {
      const posts = [], bulbs = [];
      for (let s = p.lampEvery / 2; s < total; s += p.lampEvery) {
        const q = pointAt(s), x = q.x + q.tz * (p.width / 2 + 0.6), z = q.z - q.tx * (p.width / 2 + 0.6), y = g(x, z);
        posts.push(kit.at(kit.cylinder(0.07, 0.1, 3.8, 8), [x, y + 1.9, z]));
        posts.push(kit.at(kit.cylinder(0.22, 0.12, 0.3, 8), [x, y + 3.95, z]));
        bulbs.push(kit.at(ball(0.21, 10, 5), [x, y + 3.7, z]));
      }
      if (posts.length) pieces.push({ mat: 'lamp', role: 'solid', ...kit.merge(posts) });
      if (bulbs.length) pieces.push({ mat: 'lampGlow', role: 'dress', outline: false, ...kit.merge(bulbs) });
    }
    const e = pointAt(total);
    return { pieces, markers: [{ name: 'path_start', pos: [0, g(0, 0) + lift, 0] }, { name: 'path_end', pos: [e.x, g(e.x, e.z) + lift, e.z] }] };
  },
};
