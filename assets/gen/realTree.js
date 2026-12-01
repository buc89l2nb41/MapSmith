// Agent-written asset (park test map): a more realistic tree — a bending trunk, main branches, sub-branches,
// and crossed leaf cards (material leafCard: a transparent leaf-cluster texture) at the branch ends.
// conifer = 1: a straight trunk with tiers of drooping leaf clusters in a cone. Stays under the 800-triangle tree rule.
export default {
  name: 'realTree',
  label: '실사 쪽 나무 (가지 + 잎 카드)',
  category: 'tree',
  desc: '휘는 줄기, 큰 가지·작은 가지, 가지 끝에 엇갈린 잎 카드. conifer 1이면 곧은 줄기에 층층이 처진 잎 뭉치(원뿔 모양).',
  params: {
    height: { label: '키', min: 3, max: 13, step: 0.1, default: 9, unit: 'm' },
    spread: { label: '수관 퍼짐', min: 1, max: 6, step: 0.1, default: 3.6, unit: 'm' },
    branches: { label: '큰 가지 수', min: 3, max: 7, step: 1, default: 5, unit: '개' },
    leafSize: { label: '잎 뭉치 크기', min: 1, max: 4, step: 0.1, default: 2.6, unit: 'm' },
    trunk: { label: '줄기 굵기', min: 0.1, max: 0.6, step: 0.01, default: 0.26, unit: 'm' },
    conifer: { label: '침엽수 모양', min: 0, max: 1, step: 1, default: 0, unit: '' },
  },
  build(p, rng, k) {
    const wood = [], leaves = [];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
    const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    // a tapered tube from p0 (radius r0) to p1 (r1), n sides, faces outward
    const tube = (p0, p1, r0, r1, n) => {
      const d = norm(sub(p1, p0)), up = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], u = norm(cross(d, up)), v = cross(u, d);
      const ring = (c, r) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return add(c, add(mul(u, Math.cos(a) * r), mul(v, Math.sin(a) * r))); });
      const A = ring(p0, r0), B = ring(p1, r1);
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; wood.push(...A[i], ...B[j], ...B[i], ...A[i], ...A[j], ...B[j]); }
    };
    // three crossed leaf cards at `at`, leaning along `dir` (the card's "up" = texture top)
    const cluster = (at, dir, size) => {
      const d = norm(dir), side0 = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : norm(cross(d, [0, 1, 0]));
      for (let c = 0; c < 3; c++) {
        const ang = (c / 3) * Math.PI + rng.next() * 0.4, ca = Math.cos(ang), sa = Math.sin(ang);
        const w = cross(d, side0), side = add(mul(side0, ca), mul(w, sa)); // rotate the card around the cluster axis
        const s = size * (0.85 + rng.next() * 0.3), base = add(at, mul(d, -s * 0.18));
        const cr = k.card(s, s);
        const pos = [];
        for (let i = 0; i < cr.pos.length; i += 3) { const x = cr.pos[i], y = cr.pos[i + 1]; const q = add(base, add(mul(side, x), mul(d, y))); pos.push(...q); }
        leaves.push({ pos, uv: cr.uv });
      }
    };
    const H = p.height, R = p.spread;
    if (!p.conifer) {
      // trunk in 3 bending segments
      const bend = [(rng.next() - 0.5) * 0.5, (rng.next() - 0.5) * 0.5];
      const pts = [[0, -0.15, 0], [bend[0] * 0.3, H * 0.3, bend[1] * 0.3], [bend[0] * 0.7, H * 0.55, bend[1] * 0.7], [bend[0], H * 0.72, bend[1]]];
      for (let i = 0; i < 3; i++) tube(pts[i], pts[i + 1], p.trunk * (1 - i * 0.22), p.trunk * (1 - (i + 1) * 0.22), 8);
      for (let b = 0; b < p.branches; b++) {
        const az = (b / p.branches) * Math.PI * 2 + rng.next() * 0.8, start = pts[2][1] + (pts[3][1] - pts[2][1]) * rng.next();
        const p0 = [bend[0] * 0.8, start, bend[1] * 0.8], out = R * (0.65 + rng.next() * 0.35);
        const tip = [p0[0] + Math.cos(az) * out, Math.min(H - p.leafSize * 0.4, start + H * (0.18 + rng.next() * 0.18)), p0[2] + Math.sin(az) * out];
        const mid = add(mul(add(p0, tip), 0.5), [0, H * 0.04, 0]);
        tube(p0, mid, p.trunk * 0.5, p.trunk * 0.32, 6); tube(mid, tip, p.trunk * 0.32, p.trunk * 0.14, 6);
        cluster(tip, add(sub(tip, p0), [0, out * 0.6, 0]), p.leafSize);
        for (let sb = 0; sb < 2; sb++) { // sub-branches from the middle
          const a2 = az + (sb ? 0.9 : -0.9) + (rng.next() - 0.5) * 0.4, l2 = out * (0.35 + rng.next() * 0.2);
          const s0 = mid, s1 = [s0[0] + Math.cos(a2) * l2, s0[1] + l2 * (0.4 + rng.next() * 0.4), s0[2] + Math.sin(a2) * l2];
          tube(s0, s1, p.trunk * 0.16, p.trunk * 0.07, 5);
          cluster(s1, sub(s1, s0), p.leafSize * 0.85);
        }
      }
      cluster([bend[0], H - p.leafSize * 0.9, bend[1]], [0, 1, 0], p.leafSize * 1.1); // crown top
    } else {
      tube([0, -0.15, 0], [0, H * 0.95, 0], p.trunk, p.trunk * 0.15, 8);
      const tiers = 5;
      for (let t = 0; t < tiers; t++) {
        const f = t / (tiers - 1), y = H * (0.22 + 0.68 * f), r = R * (1 - f * 0.8), n = Math.max(3, Math.round(p.branches * (1 - f * 0.4)));
        for (let b = 0; b < n; b++) {
          const az = (b / n) * Math.PI * 2 + t * 0.6 + rng.next() * 0.3, tip = [Math.cos(az) * r, y - r * 0.25, Math.sin(az) * r];
          tube([0, y + 0.1, 0], tip, p.trunk * 0.25, p.trunk * 0.08, 5);
          cluster(add(mul(tip, 0.75), [0, 0, 0]), [Math.cos(az), -0.25, Math.sin(az)], p.leafSize * (1.05 - f * 0.45));
        }
      }
      cluster([0, H * 0.88, 0], [0, 1, 0], p.leafSize * 0.7);
    }
    return { parts: [{ mat: 'bark', pos: wood }, { mat: 'leafCard', ...k.merge(leaves) }] };
  },
};
