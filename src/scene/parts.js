// Part catalogue. Each part: { label, desc, params: { key: spec }, build(params, ctx) -> { pieces, markers } }.
// spec: { type: 'number', min, max, step, default, unit, label } | { type: 'bool', default, label } | { type: 'enum', options, default, label }
// Pieces are in the part's local space (the scene applies `at` and `yaw`). Y is up, metres.
// Walkable surfaces stay exact (no noise) so checks measure what the designer set; noise is only on dressing.
import { box, cylinder, cone, blob, lathe, disc, torus, mat, applyMat } from './geom.js';
import { gnoise } from '../core/noise.js';
import { hexToRgb } from './style.js';

const N = (label, min, max, step, def, unit = '') => ({ type: 'number', label, min, max, step, default: def, unit });
const B = (label, def) => ({ type: 'bool', label, default: def });
const A = (label) => ({ type: 'asset', label, default: '' });
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const C = hexToRgb;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const noise01 = (seed, x, y) => gnoise(seed, x, y) * 0.5 + 0.5;
const polar = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
const place = (piece, m) => ({ ...piece, pos: applyMat(m, piece.pos) });
function merge(list) { const pos = []; let col = null; for (const p of list) { pos.push(...p.pos); if (p.col) (col ||= []).push(...p.col); } return col ? { pos, col } : { pos }; }

// piecewise-linear profile lookup: [[r, y], ...] sorted by r
function profileAt(prof, r) {
  if (r <= prof[0][0]) return prof[0][1];
  for (let k = 0; k < prof.length - 1; k++) { const [r0, y0] = prof[k], [r1, y1] = prof[k + 1]; if (r <= r1) return lerp(y0, y1, (r - r0) / (r1 - r0)); }
  return prof.at(-1)[1];
}
function densify(prof, step) {
  const out = [];
  for (let k = 0; k < prof.length - 1; k++) { const [r0, y0] = prof[k], [r1, y1] = prof[k + 1]; const n = Math.max(1, Math.ceil(Math.hypot(r1 - r0, y1 - y0) / step)); for (let j = 0; j < n; j++) out.push([lerp(r0, r1, j / n), lerp(y0, y1, j / n)]); }
  out.push(prof.at(-1));
  return out;
}

export const PARTS = {
  // ---------------------------------------------------------------------------------------------
  craterRing: {
    label: '화구 링', desc: '림(평평한 고리) + 안쪽 경사 + 바깥 절벽과 화산 비탈. 맵의 바닥.',
    params: {
      lavaR: N('용암 반지름', 4, 40, 0.1, 12.5, 'm'),
      slopeTopR: N('경사 끝 반지름', 5, 50, 0.1, 17.3, 'm'),
      rimOuterR: N('림 바깥 반지름', 6, 60, 0.1, 22.5, 'm'),
      rimZ: N('림 높이', 0, 20, 0.05, 3.8, 'm'),
      lavaZ: N('용암 높이', -5, 10, 0.05, -0.2, 'm'),
      cliffDepth: N('절벽 깊이', 4, 80, 0.5, 22, 'm'),
      flankR: N('비탈 끝 반지름', 60, 400, 5, 220, 'm'),
      rough: N('비탈 거칠기', 0, 2, 0.05, 1, ''),
      seg: N('둘레 분할', 48, 256, 8, 160, ''),
    },
    build(p, ctx) {
      const lavaR = p.lavaR, topR = Math.max(p.slopeTopR, lavaR + 0.5), outR = Math.max(p.rimOuterR, topR + 0.5);
      const sd = (ctx.rng.next() * 1e6) | 0;
      const lip = [[lavaR - 0.2, p.lavaZ - 0.3], [lavaR, p.lavaZ]]; // under the lava surface: not standable
      const inner = [[lavaR, p.lavaZ], [topR, p.rimZ]];
      const rim = densify([[topR, p.rimZ], [outR, p.rimZ]], 0.8);
      const D = p.cliffDepth;
      const flankProf = [[outR, p.rimZ], [outR + 0.3, p.rimZ - 0.5], [outR + 0.6, p.rimZ - D * 0.45], [outR + 1.1, p.rimZ - D * 0.9], [outR + 2.5, p.rimZ - D - 2], [outR + 9.5, p.rimZ - D - 8], [outR + 27, p.rimZ - D - 16], [outR + 57, p.rimZ - D - 28], [outR + 107, p.rimZ - D - 44], [p.flankR, p.rimZ - D - 68]];
      const flank = densify(flankProf, 1.4);
      const cInner = (r) => mix(C(ctx.tint('crater', '#4a3333')), C(ctx.tint('crater', '#c0502a')), clamp01(1 - (r - lavaR) / (topR - lavaR)) ** 2);
      const cRim = (r, y, x, z) => mix(C(ctx.tint('rimAsh', '#8a7a6e')), C(ctx.tint('rimAsh', '#6b5a52')), noise01(sd, x * 0.35, z * 0.35) * 0.7);
      const cFlank = (r, y, x, z) => r < outR + 1.3 ? mix(C(ctx.tint('cliff', '#5a4440')), C(ctx.tint('cliff', '#3a2a2c')), (Math.sin(y * 2.2) * 0.5 + 0.5) * 0.6) : mix(C(ctx.tint('cliff', '#4b3a3a')), C(ctx.tint('cliff', '#2e2428')), clamp01((r - outR) / 90 + noise01(sd + 1, x * 0.05, z * 0.05) * 0.3));
      const deformFlank = (x, y, z, r) => {
        if (r < outR + 0.7) return [x, y, z];
        const k = Math.min(1, (r - outR - 0.7) / 8) * p.rough;
        const nr = (noise01(sd + 2, x * 0.12, z * 0.12) - 0.5) * 3 * k, ny = (noise01(sd + 3, x * 0.25, z * 0.25) - 0.5) * 3.5 * k;
        const f = 1 + nr / r;
        return [x * f, y + ny, z * f];
      };
      const seg = p.seg;
      // ground height for later parts (world space; this part sits at ctx.at)
      const [ax, , az] = ctx.at;
      const prof = [[lavaR, p.lavaZ], [topR, p.rimZ], [outR, p.rimZ], ...flankProf.slice(1)];
      ctx.register((x, z) => { const r = Math.hypot(x - ax, z - az); return r < lavaR ? p.lavaZ - 0.3 : profileAt(prof, r); });
      ctx.info.crater = { at: ctx.at, lavaR, slopeTopR: topR, rimOuterR: outR, rimZ: p.rimZ, lavaZ: p.lavaZ, cliffDepth: D };
      return {
        pieces: [
          { mat: 'crater', role: 'solid', ...lathe(lip, seg, { color: (r) => cInner(r) }), outline: false },
          { mat: 'crater', role: 'walk', ...lathe(inner, seg, { color: (r) => cInner(r) }), outline: false },
          { mat: 'rimAsh', role: 'walk', ...lathe(rim, seg, { color: cRim }), outline: false },
          { mat: 'cliff', role: 'solid', ...lathe(flank, seg, { deform: deformFlank, color: cFlank }), outline: false },
        ],
        markers: [{ name: 'crater_center', pos: [0, p.lavaZ, 0] }, { name: 'rim_height', pos: [topR, p.rimZ, 0] }],
      };
    },
  },
  // ---------------------------------------------------------------------------------------------
  lava: {
    label: '용암면', desc: '화구 안 용암 표면. 빛나는 면 + 굳은 껍질 무늬.',
    params: { radius: N('반지름', 2, 45, 0.1, 12.6, 'm'), crust: N('굳은 껍질', 0, 1, 0.05, 0.38, ''), cracks: N('갈라진 틈', 0, 1, 0.05, 0.5, '') },
    build(p, ctx) {
      const sd = (ctx.rng.next() * 1e6) | 0;
      const color = (x, z) => {
        let c = mix(C(ctx.tint('lava', '#ffb02a')), C(ctx.tint('lava', '#ff4d12')), noise01(sd, x * 0.2, z * 0.2));
        const crack = Math.abs(noise01(sd + 1, x * 0.5, z * 0.5) - 0.5) < 0.06 * p.cracks;
        const crust = noise01(sd + 2, x * 0.35 + 9, z * 0.35) > 1 - p.crust;
        if (crust && !crack) c = mix(c, C(ctx.tint('lava', '#3a1e1a')), 0.85);
        return c;
      };
      return { pieces: [{ mat: 'lava', role: 'walk', outline: false, ...disc(p.radius, 40, 128, color) }], markers: [{ name: 'lava_surface', pos: [0, 0, 0], radius: p.radius }] };
    },
  },
  // ---------------------------------------------------------------------------------------------
  bridge: {
    label: '다리', desc: '림에서 림으로 건너는 판자 다리. 받침돌·돌기둥으로 땅에 붙음. 난간은 선택.',
    params: {
      length: N('길이', 4, 90, 0.5, 39, 'm'), width: N('폭', 0.8, 8, 0.1, 3.2, 'm'), deckZ: N('판 높이', -5, 20, 0.05, 3.8, 'm'),
      planks: N('판자 수', 4, 140, 1, 52, '개'), piers: N('돌기둥 (한쪽)', 0, 4, 1, 1, '개'), pierSpan: N('기둥 위치 (중심에서)', 1, 40, 0.5, 9, 'm'),
      centerPier: B('가운데 기둥', false), abutments: B('양끝 받침돌', true), beams: B('아래 들보', true),
      rails: B('난간', false), railH: N('난간 높이', 0.4, 1.6, 0.05, 0.9, 'm'),
    },
    build(p, ctx) {
      const L = p.length, Wd = p.width, z = p.deckZ, half = L / 2, n = p.planks, r = ctx.rng;
      const floorZ = ctx.info.crater ? ctx.info.crater.lavaZ : z - 4;
      const deck = [], beams = [], stone = [], glow = [], rails = [];
      for (let k = 0; k < n; k++) {
        const x = -half + (k + 0.5) * (L / n);
        deck.push(place(box(L / n - 0.07, 0.24, Wd * (0.97 + r.next() * 0.06)), mat.trs([x, z - 0.12 + (r.next() - 0.5) * 0.03, (r.next() - 0.5) * 0.08])));
      }
      if (p.beams) for (const side of [-1, 1]) beams.push(place(box(L, 0.45, 0.35), mat.t(0, z - 0.46, side * (Wd / 2 - 0.3))));
      if (p.abutments) for (const end of [-1, 1]) {
        stone.push(place(box(2.6, 1.4, Wd + 1.0), mat.t(end * (half - 0.9), z - 0.95, 0)));
        for (const side of [-1, 1]) stone.push(place(blob(0.55, 0.55, 0.55, r.next, 0.12), mat.trs([end * (half - 1.6), z - 0.1, side * (Wd / 2 + 0.55)], [1, 2, 3])));
      }
      const pierAt = [];
      for (let k = 1; k <= p.piers; k++) { const d = (p.pierSpan * k) / p.piers; pierAt.push(-d, d); }
      if (p.centerPier) pierAt.push(0);
      for (const x of pierAt) {
        const big = x === 0, h = z - floorZ + 0.4, rr = big ? 1.6 : 0.9;
        stone.push(place(cylinder(rr, rr * 1.35, h, big ? 10 : 8), mat.t(x, (z + floorZ) / 2 - 0.45, 0)));
        glow.push(place(torus(rr * 1.4, 0.13, 18, 6), mat.t(x, floorZ + 0.05, 0)));
      }
      if (p.rails) {
        for (let x = -half + 0.5; x <= half - 0.5 + 1e-6; x += 4) for (const side of [-1, 1]) rails.push(place(cylinder(0.08, 0.1, p.railH, 6), mat.t(x, z + p.railH / 2, side * (Wd / 2 - 0.1))));
        for (const side of [-1, 1]) rails.push(place(box(L - 1, 0.08, 0.08), mat.t(0, z + p.railH, side * (Wd / 2 - 0.1))));
      }
      const pieces = [{ mat: 'plank', role: 'walk', ...merge(deck) }];
      if (beams.length) pieces.push({ mat: 'beam', role: 'solid', ...merge(beams) });
      if (stone.length) pieces.push({ mat: 'stone', role: 'solid', ...merge(stone) });
      if (glow.length) pieces.push({ mat: 'lavaGlow', role: 'dress', outline: false, ...merge(glow) });
      if (rails.length) pieces.push({ mat: 'rope', role: 'solid', ...merge(rails) });
      return { pieces };
    },
  },
  // ---------------------------------------------------------------------------------------------
  ledge: {
    label: '바위 곶', desc: '림에서 바깥 허공으로 튀어나온 좁은 바위. 난간 없음 — 낙사 위험 지점.',
    params: {
      deg: N('방향', 0, 360, 1, 0, '°'), startR: N('시작 반지름', 0, 60, 0.1, 22.2, 'm'), length: N('길이', 1, 20, 0.1, 6.5, 'm'),
      width: N('폭', 0.8, 10, 0.1, 3.0, 'm'), thick: N('두께', 0.3, 4, 0.1, 1.2, 'm'), topZ: N('윗면 높이', -5, 20, 0.05, 3.8, 'm'), crumbs: N('끝 부스러기', 0, 10, 1, 4, '개'),
    },
    build(p, ctx) {
      const m = mat.ry((-p.deg * Math.PI) / 180), r = ctx.rng;
      const slab = place(box(p.length, p.thick, p.width), mat.mul(m, mat.t(p.startR + p.length / 2, p.topZ - p.thick / 2, 0)));
      const under = place(cone(p.width * 0.75, 8, 6), mat.mul(m, mat.trs([p.startR + 1.3 + p.length * 0.35, p.topZ - 5.0, 0], [Math.PI, 0, 0])));
      const crumbs = [];
      for (let k = 0; k < p.crumbs; k++) crumbs.push(place(blob(0.35 + r.next() * 0.3, undefined, undefined, r.next, 0.15), mat.mul(m, mat.t(p.startR + p.length + 0.2, p.topZ - 0.4 - r.next() * 0.8, (r.next() - 0.5) * p.width))));
      const pieces = [{ mat: 'ledge', role: 'walk', ...slab }, { mat: 'cliff', role: 'solid', ...under }];
      if (crumbs.length) pieces.push({ mat: 'stone', role: 'solid', ...merge(crumbs) });
      const [ex, ez] = polar(p.startR + p.length, p.deg);
      return { pieces, markers: [{ name: 'ledge_tip', pos: [ex, p.topZ, ez] }] };
    },
  },
  // ---------------------------------------------------------------------------------------------
  ashCloud: {
    label: '화산재 구름', desc: '림 아래에 깔리는 납작한 구름. 바닥이 없다는 것을 보여 줌 (충돌 없음).',
    params: { count: N('개수', 0, 300, 1, 90, '개'), rMin: N('안쪽 반지름', 0, 200, 1, 28, 'm'), rMax: N('바깥 반지름', 1, 400, 1, 98, 'm'), y: N('높이', -80, 20, 0.5, -17, 'm'), spread: N('높이 흩어짐', 0, 20, 0.5, 6, 'm'), size: N('크기', 0.5, 20, 0.5, 5.5, 'm') },
    build(p, ctx) {
      const r = ctx.rng, puffs = [];
      for (let k = 0; k < p.count; k++) {
        const a = r.next() * 360, d = lerp(p.rMin, p.rMax, r.next()), [x, z] = polar(d, a), s = p.size * (0.55 + r.next() * 0.9);
        puffs.push(place(blob(s, s * 0.45, s, r.next, 0.1), mat.t(x, p.y - r.next() * p.spread, z)));
      }
      return { pieces: puffs.length ? [{ mat: 'ash', role: 'dress', outline: false, ...merge(puffs) }] : [] };
    },
  },
  // ---------------------------------------------------------------------------------------------
  rocks: {
    label: '바위 무리', desc: '고리 위나 영역에 흩어진 바위. 기본은 꾸미기(충돌 없음).',
    params: { count: N('개수', 0, 200, 1, 26, '개'), r: N('반지름', 0, 200, 0.1, 22.2, 'm'), rJitter: N('반지름 흩어짐', 0, 20, 0.1, 0.6, 'm'), sizeMin: N('최소 크기', 0.1, 5, 0.05, 0.4, 'm'), sizeMax: N('최대 크기', 0.1, 8, 0.05, 1.1, 'm'), collide: B('부딪힘', false) },
    build(p, ctx) {
      const r = ctx.rng, list = [];
      for (let k = 0; k < p.count; k++) {
        const a = (k / Math.max(1, p.count)) * 360 + r.next() * 8, [x, z] = polar(p.r + r.next() * p.rJitter, a), s = lerp(p.sizeMin, p.sizeMax, r.next());
        const y = ctx.heightAt(x + ctx.at[0], z + ctx.at[2]) ?? 0;
        list.push(place(blob(s, s * 0.8, s, r.next, 0.15), mat.trs([x, y + s * 0.3, z], [r.next() * 3, r.next() * 3, r.next() * 3])));
      }
      return { pieces: list.length ? [{ mat: 'rock', role: p.collide ? 'solid' : 'dress', ...merge(list) }] : [] };
    },
  },
  // ---------------------------------------------------------------------------------------------
  charTrees: {
    label: '탄 나무', desc: '불탄 나무. 가지 끝에 불씨. 땅 높이에 맞춰 세움.',
    params: { count: N('개수', 0, 300, 1, 40, '그루'), rMin: N('안쪽 반지름', 0, 300, 0.5, 27, 'm'), rMax: N('바깥 반지름', 1, 400, 0.5, 72, 'm'), scaleMin: N('최소 크기', 0.2, 5, 0.05, 0.9, '배'), scaleMax: N('최대 크기', 0.2, 6, 0.05, 2.2, '배'), branches: N('가지', 0, 8, 1, 4, '개'), embers: B('불씨', true) },
    build(p, ctx) {
      const r = ctx.rng, wood = [], ember = [];
      for (let k = 0; k < p.count; k++) {
        const a = r.next() * 360, d = lerp(p.rMin, p.rMax, r.next()), [x, z] = polar(d, a), s = lerp(p.scaleMin, p.scaleMax, r.next());
        const y = ctx.heightAt(x + ctx.at[0], z + ctx.at[2]) ?? 0;
        const base = mat.trs([x, y, z], [(r.next() - 0.5) * 0.3, r.next() * 6.28, (r.next() - 0.5) * 0.3]);
        wood.push(place(cylinder(0.12 * s, 0.3 * s, 4 * s, 7), mat.mul(base, mat.t(0, 2 * s, 0))));
        for (let b = 0; b < p.branches; b++) {
          const ba = b * 1.7 + r.next();
          wood.push(place(cylinder(0.04 * s, 0.1 * s, 1.8 * s, 5), mat.mul(base, mat.trs([Math.cos(ba) * 0.5 * s, (2.2 + b * 0.5) * s, Math.sin(ba) * 0.5 * s], [Math.sin(ba) * 0.9, 0, -Math.cos(ba) * 0.9]))));
        }
        if (p.embers) ember.push(place(blob(0.08 * s), mat.mul(base, mat.t(0.1 * s, 3.2 * s, 0.1 * s))));
      }
      const pieces = [];
      if (wood.length) pieces.push({ mat: 'char', role: 'dress', ...merge(wood) });
      if (ember.length) pieces.push({ mat: 'ember', role: 'dress', outline: false, ...merge(ember) });
      return { pieces };
    },
  },
  // ---------------------------------------------------------------------------------------------
  groundCover: {
    label: '땅 덮개 (풀·꽃 폴리지)', desc: '장면 에셋(풀 포기·작은 꽃)을 직사각형 영역의 땅 위에 촘촘히 흩뿌림. 땅이 없는 곳과 고른 부품(길) 둘레는 비우고, 노이즈로 군데군데 뭉치게 함. 인스턴스로 구워집니다.',
    params: {
      asset: A('에셋'), count: N('개수', 0, 8000, 10, 1500, '개'), width: N('너비 (X)', 1, 400, 1, 100, 'm'), depth: N('깊이 (Z)', 1, 400, 1, 80, 'm'),
      avoid: { type: 'part', label: '비울 부품 (길 등)', default: '' }, avoidDist: N('그 부품 둘레 비우기', 0, 20, 0.1, 1.2, 'm'),
      clump: N('뭉침', 0, 1, 0.01, 0.5, ''), clumpSize: N('뭉치 크기', 2, 60, 1, 9, 'm'),
      scaleMin: N('최소 크기', 0.2, 4, 0.05, 0.7, '배'), scaleMax: N('최대 크기', 0.2, 5, 0.05, 1.4, '배'), variants: N('모양 가짓수', 1, 8, 1, 4, '개'), sink: N('땅에 묻기', 0, 1, 0.01, 0.02, 'm'),
    },
    build(p, ctx) {
      const r = ctx.rng;
      if (!p.asset || !ctx.asset(p.asset, 1)) return { pieces: [] };
      const byMat = new Map(), instances = [];
      let tries = 0;
      while (instances.length < p.count && tries++ < p.count * 8) {
        const x = (r.next() - 0.5) * p.width, z = (r.next() - 0.5) * p.depth, wx = x + ctx.at[0], wz = z + ctx.at[2];
        const y = ctx.heightAt(wx, wz);
        if (y == null) continue; // only on ground
        if (p.clump > 0 && noise01(ctx.seed, wx / p.clumpSize, wz / p.clumpSize) < p.clump * 0.65 + (r.next() - 0.5) * 0.12) continue;
        if (p.avoid && ctx.nearPart(p.avoid, wx, wz, p.avoidDist)) continue;
        const variant = 1 + Math.floor(r.next() * p.variants), yaw = r.next() * 360, sc = lerp(p.scaleMin, p.scaleMax, r.next());
        const m = mat.trs([x, y - ctx.at[1] - p.sink, z], [0, (yaw * Math.PI) / 180, 0], [sc, sc, sc]);
        for (const q of ctx.asset(p.asset, variant).parts) { if (!byMat.has(q.mat)) byMat.set(q.mat, { pos: [], uv: [], hasUv: false }); const e = byMat.get(q.mat); e.pos.push(applyMat(m, q.pos)); if (q.uv) { e.hasUv = true; e.uv.push(q.uv); } else e.uv.push(new Float32Array((q.pos.length / 3) * 2)); }
        instances.push({ asset: p.asset, variant, pos: [+wx.toFixed(3), +(y - p.sink).toFixed(3), +wz.toFixed(3)], yaw: +yaw.toFixed(1), s: +sc.toFixed(3) });
      }
      const pieces = [...byMat].map(([m, e]) => ({ mat: m, role: 'dress', outline: false, pos: e.pos.flat(), ...(e.hasUv ? { uv: e.uv.flatMap((u) => [...u]) } : {}) }));
      return { pieces, instances };
    },
  },
  scatter: {
    label: '흩뿌리기', desc: '장면 에셋(나무·바위·풀·소품)을 고리 모양 영역에 흩뿌림. 땅 높이에 맞추고, 원하면 플레이 공간(림 안)을 피함.',
    params: {
      asset: A('에셋'), count: N('개수', 0, 1000, 1, 40, '개'), rMin: N('안쪽 반지름', 0, 400, 0.1, 27, 'm'), rMax: N('바깥 반지름', 0, 400, 0.1, 72, 'm'),
      scaleMin: N('최소 크기', 0.2, 4, 0.05, 0.8, '배'), scaleMax: N('최대 크기', 0.2, 5, 0.05, 1.3, '배'), variants: N('모양 가짓수', 1, 8, 1, 4, '개'),
      avoidPlay: B('플레이 공간 피하기', true), margin: N('플레이 공간 여유', 0, 20, 0.1, 1.5, 'm'), sink: N('땅에 묻기', 0, 1, 0.01, 0.05, 'm'),
    },
    build(p, ctx) {
      const r = ctx.rng, cr = ctx.info.crater;
      if (!p.asset || !ctx.asset(p.asset, 1)) return { pieces: [] };
      const byMat = new Map(), instances = [];
      const lo = Math.min(p.rMin, p.rMax), hi = Math.max(p.rMin, p.rMax);
      let tries = 0;
      while (instances.length < p.count && tries++ < p.count * 6) {
        const a = r.next() * 360, d = Math.sqrt(lerp(lo * lo, hi * hi, r.next())), [x, z] = polar(d, a);
        const wx = x + ctx.at[0], wz = z + ctx.at[2];
        if (p.avoidPlay && cr && Math.hypot(wx - cr.at[0], wz - cr.at[2]) < cr.rimOuterR + p.margin) continue;
        const y = ctx.heightAt(wx, wz) ?? ctx.at[1]; // no ground part: stand on the part's own height
        const variant = 1 + Math.floor(r.next() * p.variants), yaw = r.next() * 360, sc = lerp(p.scaleMin, p.scaleMax, r.next());
        const m = mat.trs([x, y - ctx.at[1] - p.sink, z], [0, (yaw * Math.PI) / 180, 0], [sc, sc, sc]);
        for (const q of ctx.asset(p.asset, variant).parts) { if (!byMat.has(q.mat)) byMat.set(q.mat, { pos: [], uv: [], hasUv: false }); const e = byMat.get(q.mat); e.pos.push(applyMat(m, q.pos)); if (q.uv) { e.hasUv = true; e.uv.push(q.uv); } else e.uv.push(new Float32Array((q.pos.length / 3) * 2)); }
        instances.push({ asset: p.asset, variant, pos: [+wx.toFixed(3), +(y - p.sink).toFixed(3), +wz.toFixed(3)], yaw: +yaw.toFixed(1), s: +sc.toFixed(3) });
      }
      const glow = new Set(['ember', 'crystal', 'lava', 'lavaGlow']);
      const pieces = [...byMat].map(([m, e]) => ({ mat: m, role: 'dress', outline: !glow.has(m) && !e.hasUv, pos: e.pos.flat(), ...(e.hasUv ? { uv: e.uv.flatMap((u) => [...u]) } : {}) }));
      return { pieces, instances };
    },
  },
  // ---------------------------------------------------------------------------------------------
  assetShowcase: {
    label: '에셋 진열', desc: '에셋 하나의 모양 가짓수를 한 줄로 늘어놓음 (미리보기 전용).',
    params: { asset: A('에셋'), variants: N('가짓수', 1, 8, 1, 5, '개'), gap: N('간격', 0.5, 20, 0.1, 4, 'm') },
    build(p, ctx) {
      const pieces = [];
      for (let v = 1; v <= p.variants; v++) {
        const a = ctx.asset(p.asset, v);
        if (!a) break;
        const m = mat.t((v - (p.variants + 1) / 2) * p.gap, 0, 0);
        for (const q of a.parts) pieces.push({ mat: q.mat, role: 'ref', outline: !['ember', 'crystal'].includes(q.mat), pos: applyMat(m, q.pos) });
      }
      return { pieces };
    },
  },
  // ---------------------------------------------------------------------------------------------
  spawnPoint: {
    label: '스폰 자리', desc: '플레이어가 시작하는 자리 표시. 이름과 위치만 내보냄(동작 없음). 화면에는 작은 고리로 보임.',
    params: { team: N('번호', 0, 16, 1, 0, '') },
    build(p) {
      return { pieces: [{ mat: 'ember', role: 'ref', outline: false, ...place(torus(0.6, 0.06, 20, 6), mat.t(0, 0.05, 0)) }], markers: [{ name: 'spawn', pos: [0, 0, 0], team: p.team }] };
    },
  },
  // ---------------------------------------------------------------------------------------------
  scaleRef: {
    label: '크기 기준 (장작)', desc: '캐릭터 크기 비교용. 내보내지 않음. 캡슐 r 0.42 m, 키 1.92 m.',
    params: { radius: N('캡슐 반지름', 0.1, 2, 0.01, 0.42, 'm'), height: N('키', 0.3, 5, 0.01, 1.92, 'm') },
    build(p) {
      const body = place(cylinder(p.radius, p.radius * 1.07, p.height * 0.68, 14), mat.t(0, p.height * 0.55, 0));
      const legs = [-1, 1].map((sx) => place(cylinder(p.radius * 0.24, p.radius * 0.28, p.height * 0.22, 8), mat.t(sx * p.radius * 0.43, p.height * 0.11, 0)));
      return { pieces: [{ mat: 'ref', role: 'ref', ...merge([body, ...legs]) }] };
    },
  },
};
