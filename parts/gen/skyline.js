// Agent-written part (park test map): far-away city buildings in an arc, for mood only (dressing, not walkable).
export default {
  name: 'skyline',
  label: '배경 건물',
  desc: '멀리 둥글게 늘어선 고층 건물 배경. 꾸미기만 하고 걷지 않습니다. 각도는 +X에서 +Z 쪽으로 잰 도(북쪽 = 270°).',
  params: {
    radius: { label: '거리', min: 40, max: 170, step: 5, default: 150, unit: 'm' },
    from: { label: '시작 각도', min: 0, max: 360, step: 1, default: 200, unit: '°' },
    to: { label: '끝 각도', min: 0, max: 720, step: 1, default: 340, unit: '°' },
    count: { label: '건물 수', min: 1, max: 60, step: 1, default: 14, unit: '개' },
    hMin: { label: '최소 높이', min: 10, max: 300, step: 1, default: 45, unit: 'm' },
    hMax: { label: '최대 높이', min: 10, max: 400, step: 1, default: 130, unit: 'm' },
    width: { label: '건물 폭', min: 6, max: 80, step: 1, default: 24, unit: 'm' },
  },
  build(p, ctx, kit) {
    const light = kit.hex(ctx.tint('building', '#d3deeb')), band = kit.hex(ctx.tint('building', '#a7bbd3'));
    const list = [];
    const span = Math.max(1, p.to - p.from);
    for (let k = 0; k < p.count; k++) {
      const deg = p.from + (span * (k + 0.5)) / p.count + (ctx.rng.next() - 0.5) * (span / p.count) * 0.6;
      const r = p.radius + (ctx.rng.next() - 0.5) * p.radius * 0.15;
      const [x, z] = kit.polar(r, deg);
      const h = p.hMin + (p.hMax - p.hMin) * ctx.rng.next(), w = p.width * (0.7 + 0.6 * ctx.rng.next());
      const turn = (-deg * Math.PI) / 180;
      const body = kit.at(kit.box(w, h, w * 0.8), [x, h / 2 - 2, z], [0, turn, 0]);
      // window bands: every ~3.5 m a darker stripe
      list.push(kit.paint(body, (vx, vy) => (Math.floor((vy + 2) / 3.5) % 2 ? band : light)));
      if (ctx.rng.next() < 0.5) list.push(kit.paint(kit.at(kit.box(w * 0.55, h * 0.18, w * 0.45), [x, h - 2 + h * 0.09, z], [0, turn, 0]), () => band));
    }
    const merged = { pos: [], col: [] };
    for (const q of list) { merged.pos.push(...q.pos); merged.col.push(...q.col); }
    return { pieces: [{ mat: 'building', role: 'dress', outline: false, ...merged }] };
  },
};
