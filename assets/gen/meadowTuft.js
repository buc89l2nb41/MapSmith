// Agent-written asset (park test map): a lively meadow tuft — a few chunky, gently curved blades in a brighter green
// than the lawn, and sometimes a tiny flower on a stem. Each variant (seed) differs; ≤ 40 triangles (grass rule).
export default {
  name: 'meadowTuft',
  label: '풀 포기 (꽃 섞임)',
  category: 'grass',
  desc: '휘어진 넓은 잎 몇 장, 잔디보다 밝은 초록. flowers 비율만큼 작은 꽃(분홍·노랑)이 섞입니다.',
  params: {
    height: { label: '키', min: 0.1, max: 0.8, step: 0.01, default: 0.32, unit: 'm' },
    blades: { label: '잎 수', min: 3, max: 6, step: 1, default: 5, unit: '장' },
    flowers: { label: '꽃이 달릴 비율', min: 0, max: 1, step: 0.05, default: 0.15, unit: '' },
  },
  build(p, rng, k) {
    const blades = [];
    for (let i = 0; i < p.blades; i++) {
      const a = (i / p.blades) * Math.PI * 2 + rng.next() * 0.7, c = Math.cos(a), s = Math.sin(a);
      const h = p.height * (0.65 + rng.next() * 0.55), w = 0.045 + rng.next() * 0.02, lean = 0.06 + rng.next() * 0.08;
      // two segments: base -> middle -> tip, bending outward (4 triangles)
      const b0 = [c * 0.03 - s * w, 0, s * 0.03 + c * w], b1 = [c * 0.03 + s * w, 0, s * 0.03 - c * w];
      const m0 = [c * (0.03 + lean * 0.4) - s * w * 0.8, h * 0.55, s * (0.03 + lean * 0.4) + c * w * 0.8], m1 = [c * (0.03 + lean * 0.4) + s * w * 0.8, h * 0.55, s * (0.03 + lean * 0.4) - c * w * 0.8];
      const tip = [c * (0.03 + lean), h, s * (0.03 + lean)];
      blades.push(...b0, ...b1, ...m1, ...b0, ...m1, ...m0, ...m0, ...m1, ...tip);
    }
    const parts = [{ mat: 'grassBlade', pos: blades }];
    if (rng.next() < p.flowers) {
      const fh = p.height * 1.15, r = 0.06, pos = [];
      // a little four-petal flower (4 triangles) on top of the tuft
      for (let q = 0; q < 4; q++) { const a0 = (q / 4) * Math.PI * 2, a1 = ((q + 1) / 4) * Math.PI * 2; pos.push(0, fh + 0.01, 0, Math.cos(a1) * r, fh, Math.sin(a1) * r, Math.cos(a0) * r, fh, Math.sin(a0) * r); }
      parts.push({ mat: rng.next() < 0.5 ? 'flowerPink' : 'flowerYellow', pos });
      // stem
      parts[0].pos.push(-0.008, 0, 0, 0.008, 0, 0, 0, fh, 0);
    }
    return { parts };
  },
};
