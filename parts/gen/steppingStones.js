// Agent-written part (M10 example): a line of flat stepping stones across lava or water.
// Walkable tops are flat discs (exact height, facing up); the stone bodies block. Gaps between stones are where you fall.
export default {
  name: 'steppingStones',
  label: '징검돌',
  desc: '용암·물 위를 건너는 납작한 돌 줄. 윗면만 걷는 면이고, 돌 사이 틈으로 떨어집니다. 로컬 +X 방향으로 놓입니다.',
  params: {
    count: { label: '돌 개수', min: 2, max: 30, step: 1, default: 8, unit: '개' },
    spacing: { label: '돌 간격 (가운데끼리)', min: 1, max: 5, step: 0.1, default: 2.4, unit: 'm' },
    radius: { label: '돌 반지름', min: 0.5, max: 2.5, step: 0.05, default: 0.95, unit: 'm' },
    topZ: { label: '윗면 높이', min: -3, max: 15, step: 0.05, default: 0.6, unit: 'm' },
    thick: { label: '돌 두께', min: 0.4, max: 6, step: 0.1, default: 1.6, unit: 'm' },
    curve: { label: '좌우 굽이', min: 0, max: 6, step: 0.1, default: 1.2, unit: 'm' },
    jitter: { label: '크기 흩어짐', min: 0, max: 0.4, step: 0.01, default: 0.12, unit: '' },
  },
  build(p, ctx, kit) {
    const tops = [], bodies = [];
    const n = Math.round(p.count);
    const light = kit.hex(ctx.tint('stone', '#857469')), dark = kit.hex(ctx.tint('stone', '#5a4b45'));
    for (let k = 0; k < n; k++) {
      const x = k * p.spacing;
      const t = n > 1 ? k / (n - 1) : 0;
      const z = p.curve * Math.sin(t * Math.PI * 2) * (k % 2 ? 0.8 : 1);
      const r = p.radius * (1 - p.jitter + 2 * p.jitter * ctx.rng.next());
      const turn = ctx.rng.next() * Math.PI;
      // flat walkable top (faces +Y), coloured with a little noise
      const top = kit.at(kit.disc(r, 2, 9), [x, p.topZ, z], [0, turn, 0]);
      tops.push(kit.paint(top, (vx, vy, vz) => kit.mix(light, dark, 0.5 + 0.5 * kit.noise(ctx.seed, vx * 0.7, vz * 0.7))));
      // body just under the top so the walk surface is the first thing hit from above
      bodies.push(kit.at(kit.cylinder(r * 0.98, r * 1.12, p.thick, 9), [x, p.topZ - 0.02 - p.thick / 2, z], [0, turn, 0]));
    }
    const merged = (list) => { const pos = [], col = []; for (const q of list) { pos.push(...q.pos); if (q.col) col.push(...q.col); } return col.length ? { pos, col } : { pos }; };
    const end = (n - 1) * p.spacing;
    return {
      pieces: [
        { mat: 'stone', role: 'walk', ...merged(tops) },
        { mat: 'stone', role: 'solid', ...merged(bodies) },
      ],
      markers: [{ name: 'stones_start', pos: [0, p.topZ, 0] }, { name: 'stones_end', pos: [end, p.topZ, 0] }],
    };
  },
};
