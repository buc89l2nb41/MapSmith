// Agent-written asset (park test map): a soft, rounded tree — smooth sphere crowns (round) or a smooth cone (pointy),
// on a short tapered trunk. Smooth surfaces come from lathe profiles drawn from the top pole down (faces outward).
export default {
  name: 'softTree',
  label: '둥근 부드러운 나무',
  category: 'tree',
  desc: '매끈한 공 모양(둥근) 또는 매끈한 원뿔(뾰족) 수관과 짧은 줄기. pointy 0이면 둥근 나무, 1이면 뾰족한 나무.',
  params: {
    height: { label: '키', min: 2, max: 12, step: 0.1, default: 7, unit: 'm' },
    crown: { label: '수관 크기', min: 0.8, max: 4.5, step: 0.05, default: 2.4, unit: 'm' },
    pointy: { label: '뾰족함', min: 0, max: 1, step: 1, default: 0, unit: '' },
    trunk: { label: '줄기 굵기', min: 0.1, max: 0.7, step: 0.01, default: 0.3, unit: 'm' },
    puffs: { label: '작은 공 수', min: 0, max: 2, step: 1, default: 2, unit: '개' },
  },
  build(p, rng, k) {
    const seg = 14;
    // sphere profile from the top pole to the bottom pole: [r, y] (front faces outward)
    const sphere = (R) => { const out = []; for (let i = 0; i <= 7; i++) { const a = (i / 7) * Math.PI; out.push([Math.max(0.0001, Math.sin(a) * R), Math.cos(a) * R]); } return k.lathe(out, seg); };
    const coneShape = (R, H) => k.lathe([[0.0001, H], [R * 0.55, H * 0.45], [R, 0.08 * H], [R * 0.85, 0], [0.0001, -0.02]], seg);
    const trunkH = p.pointy ? p.height * 0.18 : p.height * 0.42;
    const parts = [{ mat: 'trunk', ...k.at(k.cylinder(p.trunk * 0.75, p.trunk, trunkH + 0.4, 10), [0, (trunkH + 0.4) / 2, 0]) }];
    const crowns = [];
    if (p.pointy) {
      const H = p.height - trunkH, R = p.crown * 0.85;
      crowns.push(k.at(coneShape(R, H), [0, trunkH, 0], [0, rng.next() * Math.PI, 0]));
    } else {
      const R = Math.min(p.crown, (p.height - trunkH) / 2);
      crowns.push(k.at(sphere(R), [0, p.height - R, 0]));
      for (let i = 0; i < p.puffs; i++) {
        const a = rng.next() * Math.PI * 2, r = R * (0.5 + 0.12 * rng.next());
        crowns.push(k.at(sphere(r), [Math.cos(a) * R * 0.7, p.height - R * 1.25, Math.sin(a) * R * 0.7]));
      }
    }
    parts.push({ mat: p.pointy ? 'needle' : 'leaf', ...k.merge(crowns) });
    return { parts };
  },
};
