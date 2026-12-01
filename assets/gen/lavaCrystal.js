// Agent-written generator (example): glowing crystal cluster on a small rock base.
// Contract: no imports, no IO, no Math.random/Date. Everything comes from build(p, rng, kit).
export default {
  name: 'lavaCrystal',
  label: '용암 수정',
  category: 'prop',
  desc: '바위 밑동 위에 빛나는 수정 기둥 여러 개. 화산 맵 꾸미기용.',
  params: {
    spikes: { label: '수정 개수', min: 1, max: 9, step: 1, default: 5, unit: '개' },
    height: { label: '가장 큰 수정 높이', min: 0.3, max: 4, step: 0.05, default: 1.6, unit: 'm' },
    spread: { label: '벌어짐', min: 0, max: 0.8, step: 0.01, default: 0.35, unit: '' },
    base: { label: '밑동 크기', min: 0.2, max: 2, step: 0.05, default: 0.6, unit: 'm' },
  },
  build(p, rng, kit) {
    const crystals = [];
    for (let i = 0; i < p.spikes; i++) {
      const a = (i / p.spikes) * Math.PI * 2 + rng.next() * 0.5;
      const h = p.height * (i === 0 ? 1 : 0.45 + rng.next() * 0.4);
      const r = h * 0.16;
      const d = i === 0 ? 0 : p.base * 0.55;
      const tilt = i === 0 ? 0 : p.spread * (0.6 + rng.next() * 0.4);
      crystals.push(kit.at(kit.cone(r, h, 5), [Math.cos(a) * d, h / 2 + p.base * 0.25, Math.sin(a) * d], [Math.sin(a) * tilt, rng.next() * 6.28, -Math.cos(a) * tilt]));
    }
    const base = kit.at(kit.blob(p.base, p.base * 0.45, p.base, rng.next, 0.15), [0, p.base * 0.3, 0]);
    return { parts: [{ mat: 'rock', ...base }, { mat: 'crystal', ...kit.merge(crystals) }] };
  },
};
