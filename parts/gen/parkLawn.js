// Agent-written part (park test map): a rounded lawn plate with soft mounds. It registers itself as ground,
// so paths drape over it and scattered trees stand on it.
export default {
  name: 'parkLawn',
  label: '잔디밭',
  desc: '둥근 모서리 잔디밭. 부드러운 언덕이 있고, 뒤에 놓는 길·나무가 이 땅 위에 섭니다. 가장자리는 흙 둘레.',
  params: {
    width: { label: '너비 (X)', min: 10, max: 300, step: 1, default: 100, unit: 'm' },
    depth: { label: '깊이 (Z)', min: 10, max: 300, step: 1, default: 80, unit: 'm' },
    corner: { label: '모서리 둥글기', min: 0, max: 1, step: 0.05, default: 0.45, unit: '' },
    mound: { label: '언덕 높이', min: 0, max: 3, step: 0.05, default: 0.7, unit: 'm' },
    moundSize: { label: '언덕 크기', min: 4, max: 60, step: 1, default: 18, unit: 'm' },
    edge: { label: '둘레 흙 높이', min: 0.2, max: 4, step: 0.1, default: 0.8, unit: 'm' },
  },
  build(p, ctx, kit) {
    const hw = p.width / 2, hd = p.depth / 2, rc = Math.min(hw, hd) * p.corner;
    // rounded-rectangle outline, N points counter-clockwise seen from above
    const N = 96, outline = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      // walk out along the ray until we leave the rounded rectangle (binary search)
      let lo = 0, hi = Math.hypot(hw, hd) + 1;
      for (let k = 0; k < 24; k++) {
        const r = (lo + hi) / 2, x = Math.abs(dx * r) - (hw - rc), z = Math.abs(dz * r) - (hd - rc);
        const inside = Math.hypot(Math.max(x, 0), Math.max(z, 0)) + Math.min(Math.max(x, z), 0) <= rc;
        if (inside) lo = r; else hi = r;
      }
      outline.push([dx * lo, dz * lo]);
    }
    const RINGS = 18;
    const h = (x, z, t) => { // mounds fade out towards the edge (t = ring fraction 0 centre .. 1 edge)
      const n = kit.noise(ctx.seed + 7, x / p.moundSize, z / p.moundSize);
      return Math.max(0, n) * p.mound * Math.min(1, (1 - t) * 3);
    };
    const pts = [];
    for (let r = 0; r <= RINGS; r++) pts.push(outline.map(([x, z]) => { const t = r / RINGS; return [x * t, h(x * t, z * t, t), z * t]; }));
    const pos = [];
    const tri = (a, b, c) => { // keep every triangle facing up
      const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
      if (uz * vx - ux * vz > 0) pos.push(...a, ...b, ...c); else pos.push(...a, ...c, ...b);
    };
    for (let r = 0; r < RINGS; r++) for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, a = pts[r][i], b = pts[r][j], c = pts[r + 1][j], d = pts[r + 1][i];
      if (r === 0) tri(a, c, d); else { tri(a, b, c); tri(a, c, d); }
    }
    const light = kit.hex(ctx.tint('grass', '#86cc72')), dark = kit.hex(ctx.tint('grass', '#69b05a'));
    const lawn = kit.paint({ pos }, (x, y, z) => kit.mix(dark, light, 0.5 + 0.5 * kit.noise(ctx.seed + 3, x * 0.12, z * 0.12)));
    // soil skirt around the edge (outward-facing)
    const skirt = [];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, [x0, z0] = outline[i], [x1, z1] = outline[j];
      const a = [x0, 0, z0], b = [x1, 0, z1], c = [x1, -p.edge, z1], d = [x0, -p.edge, z0];
      skirt.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    return { surface: true, pieces: [{ mat: 'grass', role: 'walk', ...lawn }, { mat: 'trunk', role: 'solid', outline: false, pos: skirt }] };
  },
};
