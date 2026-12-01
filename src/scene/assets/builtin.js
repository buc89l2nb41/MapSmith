// Built-in asset generators. Same contract as agent-written ones in assets/gen/ (see registry.js):
//   export default { name, label, category, desc, params: { key: { label, min, max, step, default, unit } }, build(p, rng, kit) }
// build returns { parts: [{ mat, pos }] } in metres, Y up, origin on the ground at the trunk/base.
const N = (label, min, max, step, def, unit = '') => ({ label, min, max, step, default: def, unit });

export const tree = {
  name: 'tree', label: '둥근 나무', category: 'tree', desc: '줄기 + 둥근 수관(블롭 여러 개).',
  params: { height: N('키', 2, 12, 0.1, 5, 'm'), trunk: N('줄기 굵기', 0.1, 0.8, 0.01, 0.28, 'm'), crown: N('수관 크기', 0.5, 5, 0.05, 2.2, 'm'), lumps: N('수관 덩어리', 1, 5, 1, 3, '개') },
  build(p, rng, k) {
    const th = p.height * 0.45;
    const trunk = k.at(k.cylinder(p.trunk * 0.7, p.trunk, th, 6), [0, th / 2, 0]);
    const crowns = [];
    for (let i = 0; i < p.lumps; i++) {
      const a = (i / p.lumps) * 6.283 + rng.next(), d = i === 0 ? 0 : p.crown * 0.45;
      const r = p.crown * (i === 0 ? 1 : 0.7);
      crowns.push(k.at(k.blob(r, r * 0.85, r, rng.next, 0.12), [Math.cos(a) * d, th + p.crown * 0.75 + (i ? rng.next() * 0.6 : 0), Math.sin(a) * d]));
    }
    return { parts: [{ mat: 'trunk', ...trunk }, { mat: 'leaf', ...k.merge(crowns) }] };
  },
};

export const pine = {
  name: 'pine', label: '소나무', category: 'tree', desc: '줄기 + 원뿔 층.',
  params: { height: N('키', 2, 13.5, 0.1, 7, 'm'), width: N('폭', 0.5, 5, 0.05, 2, 'm'), tiers: N('층', 1, 6, 1, 3, '개'), trunk: N('줄기 굵기', 0.1, 0.6, 0.01, 0.22, 'm') },
  build(p, rng, k) {
    const trunk = k.at(k.cylinder(p.trunk * 0.8, p.trunk, p.height * 0.25, 5), [0, p.height * 0.125, 0]);
    const cones = [];
    for (let i = 0; i < p.tiers; i++) {
      const t = i / Math.max(1, p.tiers), w = p.width * (1 - t * 0.55), h = (p.height * 0.75) / p.tiers * 1.5;
      cones.push(k.at(k.cone(w, h, 7), [0, p.height * 0.2 + i * ((p.height * 0.75) / p.tiers) + h / 2, 0], [0, rng.next() * 3, 0]));
    }
    return { parts: [{ mat: 'trunk', ...trunk }, { mat: 'needle', ...k.merge(cones) }] };
  },
};

export const charredTree = {
  name: 'charredTree', label: '탄 나무', category: 'tree', desc: '불탄 줄기와 가지, 끝에 불씨.',
  params: { height: N('키', 1, 10, 0.1, 4, 'm'), girth: N('굵기', 0.12, 0.8, 0.01, 0.3, 'm'), branches: N('가지', 0, 8, 1, 4, '개'), spread: N('가지 벌어짐', 0, 1.5, 0.05, 0.9, ''), embers: N('불씨', 0, 6, 1, 1, '개') },
  build(p, rng, k) {
    const wood = [k.at(k.cylinder(p.girth * 0.4, p.girth, p.height, 7), [0, p.height / 2, 0])];
    const ember = [];
    for (let b = 0; b < p.branches; b++) {
      const a = b * 1.7 + rng.next(), y = p.height * (0.55 + (b / Math.max(1, p.branches)) * 0.4), L = p.height * 0.45 * (1 - b * 0.08);
      wood.push(k.at(k.cylinder(p.girth * 0.15, p.girth * 0.33, L, 5), [Math.cos(a) * L * 0.25, y, Math.sin(a) * L * 0.25], [Math.sin(a) * p.spread, 0, -Math.cos(a) * p.spread]));
    }
    for (let e = 0; e < p.embers; e++) ember.push(k.at(k.blob(p.girth * 0.3), [(rng.next() - 0.5) * p.girth, p.height * (0.6 + rng.next() * 0.35), (rng.next() - 0.5) * p.girth]));
    const parts = [{ mat: 'char', ...k.merge(wood) }];
    if (ember.length) parts.push({ mat: 'ember', ...k.merge(ember) });
    return { parts };
  },
};

export const rock = {
  name: 'rock', label: '바위', category: 'rock', desc: '각진 바위 덩어리 하나 또는 무더기.',
  params: { size: N('크기', 0.2, 2.2, 0.05, 1, 'm'), flat: N('납작함', 0.3, 1, 0.05, 0.75, ''), lumps: N('덩어리', 1, 4, 1, 1, '개'), jag: N('울퉁불퉁', 0, 0.4, 0.01, 0.15, '') },
  build(p, rng, k) {
    const list = [];
    for (let i = 0; i < p.lumps; i++) {
      const s = p.size * (i === 0 ? 1 : 0.5 + rng.next() * 0.3), a = rng.next() * 6.28, d = i ? p.size * 0.7 : 0;
      // only yaw (tilting lifts the long axis); then sit the lowest point 5% of the size under the ground
      const lump = k.at(k.blob(s, s * p.flat, s * (0.8 + rng.next() * 0.3), rng.next, p.jag), [Math.cos(a) * d, 0, Math.sin(a) * d], [0, rng.next() * 6.28, 0]);
      let low = Infinity; for (let j = 1; j < lump.pos.length; j += 3) low = Math.min(low, lump.pos[j]);
      list.push(k.at(lump, [0, -low - s * 0.05, 0]));
    }
    return { parts: [{ mat: 'rock', ...k.merge(list) }] };
  },
};

export const grassTuft = {
  name: 'grassTuft', label: '풀 포기', category: 'grass', desc: '납작한 잎 몇 장.',
  params: { height: N('키', 0.1, 1.2, 0.01, 0.5, 'm'), blades: N('잎 수', 2, 9, 1, 5, '장'), lean: N('기울기', 0, 0.5, 0.01, 0.12, 'm') },
  build(p, rng, k) {
    const pos = [];
    for (let i = 0; i < p.blades; i++) {
      const a = (i / p.blades) * 6.283 + rng.next() * 0.6, c = Math.cos(a), s = Math.sin(a), r = 0.1 + rng.next() * 0.08, w = 0.05, h = p.height * (0.7 + rng.next() * 0.5);
      pos.push(c * r + s * w, 0, s * r - c * w, c * r - s * w, 0, s * r + c * w, c * (r + p.lean), h, s * (r + p.lean));
    }
    return { parts: [{ mat: 'grass', pos }] };
  },
};

export const logPile = {
  name: 'logPile', label: '장작더미', category: 'prop', desc: '통나무를 피라미드처럼 쌓은 더미 (Bonkfire 장작 맛).',
  params: { logs: N('맨 아래 줄', 1, 6, 1, 3, '개'), length: N('통나무 길이', 0.5, 4, 0.05, 1.6, 'm'), radius: N('통나무 반지름', 0.08, 0.5, 0.01, 0.2, 'm') },
  build(p, rng, k) {
    const bark = [], ends = [];
    for (let row = 0; row < p.logs; row++) for (let i = 0; i < p.logs - row; i++) {
      const x = (i - (p.logs - row - 1) / 2) * p.radius * 2.05, y = p.radius + row * p.radius * 1.75, wob = (rng.next() - 0.5) * 0.15;
      bark.push(k.at(k.cylinder(p.radius, p.radius, p.length, 8, false), [x, y, wob], [Math.PI / 2, 0, 0]));
      for (const end of [-1, 1]) ends.push(k.at(k.disc(p.radius * 0.98, 2, 8), [x, y, wob + end * p.length / 2], [end * Math.PI / 2, 0, 0]));
    }
    return { parts: [{ mat: 'bark', ...k.merge(bark) }, { mat: 'woodEnd', ...k.merge(ends) }] };
  },
};

export const BUILTIN = [tree, pine, charredTree, rock, grassTuft, logPile];
