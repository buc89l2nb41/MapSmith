// Styles: palette (material key -> colour and kind) + shading. Parts only name material keys.
// kind: 'toon' (banded), 'glow' (unlit, emissive), 'ink' is the outline colour.
export const STYLES = {
  'toon-warm': {
    label: '카툰 셀 · 따뜻한 화산 (Bonkfire)',
    bands: [0.28, 0.6, 1.0],
    outline: { color: '#1a0f0c', width: 0.045 },
    sky: ['#f08a4b', '#8a3f5c', '#2b1d3d'],
    fog: { color: '#7a3a55', near: 90, far: 420 },
    light: { sun: '#ffe0c0', sunIntensity: 2.2, sunDir: [-40, 70, 30], hemiSky: '#ffc9a8', hemiGround: '#3a2030', hemiIntensity: 1.1 },
    materials: {
      rimAsh: { color: '#8a7a6e', kind: 'toon' },
      crater: { color: '#4a3333', kind: 'toon' },
      cliff: { color: '#4b3a3a', kind: 'toon' },
      lava: { color: '#ff8a25', kind: 'glow' },
      lavaGlow: { color: '#ffa040', kind: 'glow' },
      plank: { color: '#9a6a3e', kind: 'toon' },
      beam: { color: '#6a4426', kind: 'toon' },
      rope: { color: '#5a3a22', kind: 'toon' },
      stone: { color: '#6e605a', kind: 'toon' },
      ledge: { color: '#7d6c62', kind: 'toon' },
      rock: { color: '#5e4e4a', kind: 'toon' },
      char: { color: '#2e2220', kind: 'toon' },
      ember: { color: '#ff6a2a', kind: 'glow' },
      ash: { color: '#6e5560', kind: 'toon' },
      ref: { color: '#7a4a28', kind: 'toon' },
      trunk: { color: '#5a3a24', kind: 'toon' },
      leaf: { color: '#5e8a3a', kind: 'toon' },
      needle: { color: '#3f6a3a', kind: 'toon' },
      grass: { color: '#8a9a4a', kind: 'toon' },
      bark: { color: '#7a4a28', kind: 'toon' },
      woodEnd: { color: '#d9a86c', kind: 'toon' },
      crystal: { color: '#ff7a3a', kind: 'glow' },
      // park / town materials (added for the park test map; warm-palette versions)
      path: { color: '#b8a690', kind: 'toon' },
      pathDark: { color: '#9a8a76', kind: 'toon' },
      flowerPink: { color: '#e0708f', kind: 'toon' },
      flowerYellow: { color: '#f0c050', kind: 'toon' },
      bushLeaf: { color: '#4f7a3a', kind: 'toon' },
      lamp: { color: '#3a3030', kind: 'toon' },
      lampGlow: { color: '#ffd890', kind: 'glow' },
      building: { color: '#a89a9a', kind: 'toon' },
      grassBlade: { color: '#9aa24e', kind: 'toon' },
      leafCard: { color: '#a8b878', kind: 'toon', tex: 'leafCard' },
      buildingDark: { color: '#7a6e74', kind: 'toon' },
    },
    // asset rules the checker enforces (per generator category)
    assetRules: {
      tree: { maxTris: 800, height: [1, 14], footprint: [0.2, 12] },
      rock: { maxTris: 300, height: [0.1, 6], footprint: [0.2, 9] },
      grass: { maxTris: 40, height: [0.05, 1.5], footprint: [0.05, 1.5] },
      prop: { maxTris: 1500, height: [0.1, 6], footprint: [0.2, 8] },
    },
  },
  // soft, bright, rounded look: pastel colours, gentle bands, thin brown outline (park test map)
  'toon-soft': {
    label: '카툰 셀 · 밝고 부드러운 파스텔',
    bands: [0.5, 0.78, 1.0],
    outline: { color: '#5a4636', width: 0.03 },
    sky: ['#e4f2ff', '#9fcbf2', '#5f97db'],
    fog: { color: '#cfe4f6', near: 140, far: 650 },
    light: { sun: '#fff6e8', sunIntensity: 2.0, sunDir: [-50, 80, 40], hemiSky: '#d8ecff', hemiGround: '#7fae5e', hemiIntensity: 1.25 },
    materials: {
      grass: { color: '#7cc36a', kind: 'toon' },
      path: { color: '#ddd3c4', kind: 'toon' },
      pathDark: { color: '#c2b6a5', kind: 'toon' },
      flowerPink: { color: '#f28fb8', kind: 'toon' },
      flowerYellow: { color: '#ffdc5e', kind: 'toon' },
      bushLeaf: { color: '#4fa057', kind: 'toon' },
      leaf: { color: '#8acb5c', kind: 'toon' },
      needle: { color: '#3f8350', kind: 'toon' },
      trunk: { color: '#9a6a46', kind: 'toon' },
      bark: { color: '#8a5c3e', kind: 'toon' },
      woodEnd: { color: '#e6c296', kind: 'toon' },
      rock: { color: '#a8a39b', kind: 'toon' },
      stone: { color: '#bdb3a6', kind: 'toon' },
      lamp: { color: '#3d4452', kind: 'toon' },
      lampGlow: { color: '#fff3b8', kind: 'glow' },
      building: { color: '#d3deeb', kind: 'toon' },
      grassBlade: { color: '#a3dc78', kind: 'toon' },
      leafCard: { color: '#d8f0b0', kind: 'toon', tex: 'leafCard' },
      buildingDark: { color: '#a7bbd3', kind: 'toon' },
      plank: { color: '#c8945e', kind: 'toon' },
      beam: { color: '#94643e', kind: 'toon' },
      ref: { color: '#c8945e', kind: 'toon' },
      char: { color: '#4a3c36', kind: 'toon' },
      ember: { color: '#ff9a5a', kind: 'glow' },
      crystal: { color: '#9ad8ff', kind: 'glow' },
      ledge: { color: '#b9ad9c', kind: 'toon' },
      cliff: { color: '#8f8578', kind: 'toon' },
      rimAsh: { color: '#c8b8a6', kind: 'toon' },
      crater: { color: '#8a7a6a', kind: 'toon' },
      lava: { color: '#ffb05a', kind: 'glow' },
      lavaGlow: { color: '#ffc070', kind: 'glow' },
      rope: { color: '#8a6a4a', kind: 'toon' },
      ash: { color: '#c0c8d2', kind: 'toon' },
    },
    assetRules: {
      tree: { maxTris: 800, height: [1, 14], footprint: [0.2, 12] },
      rock: { maxTris: 300, height: [0.1, 6], footprint: [0.2, 9] },
      grass: { maxTris: 40, height: [0.05, 1.5], footprint: [0.05, 1.5] },
      prop: { maxTris: 1500, height: [0.1, 6], footprint: [0.2, 8] },
    },
  },
  // realistic look (physically based materials, procedural textures, sky, ambient occlusion). Same material names.
  // kind 'pbr': colour multiplies the texture; tex = procedural texture kind; tile = metres per texture repeat.
  'real': {
    label: '실사 쪽 (PBR · 질감 · 하늘 · AO)',
    render: 'pbr',
    bands: [0.5, 0.78, 1.0],
    outline: { color: '#000000', width: 0 },
    sky: ['#dfeaf5', '#9fc3e8', '#5a8fd0'],
    sun: { elevation: 40, azimuth: 215, turbidity: 4.5, rayleigh: 2.6 },
    exposure: 0.62,
    shadowExtent: 80,
    fog: { color: '#cfdbe6', near: 160, far: 900 },
    light: { sun: '#fff4e0', sunIntensity: 3.2, sunDir: [-50, 80, 40], hemiSky: '#cfe2f5', hemiGround: '#5a6a3a', hemiIntensity: 0.35 },
    materials: {
      grass: { color: '#d4dc94', kind: 'pbr', tex: 'grass', tile: 3, rough: 0.95 },
      grassBlade: { color: '#e0e8a0', kind: 'pbr', tex: 'grass', tile: 0.6, rough: 0.9 },
      leafCard: { color: '#e8f0c8', kind: 'pbr', tex: 'leafCard', rough: 0.8 },
      path: { color: '#f4f0ea', kind: 'pbr', tex: 'pavers', tile: 2.2, rough: 0.85 },
      pathDark: { color: '#8a8278', kind: 'pbr', tex: 'soil', tile: 2, rough: 1 },
      flowerPink: { color: '#d8467c', kind: 'pbr', rough: 0.7 },
      flowerYellow: { color: '#f0c428', kind: 'pbr', rough: 0.7 },
      bushLeaf: { color: '#c0d098', kind: 'pbr', tex: 'leaf', tile: 1.2, rough: 0.85 },
      leaf: { color: '#d8e8a8', kind: 'pbr', tex: 'leaf', tile: 1.6, rough: 0.85 },
      needle: { color: '#6a8a70', kind: 'pbr', tex: 'leaf', tile: 1.2, rough: 0.9 },
      trunk: { color: '#b0a090', kind: 'pbr', tex: 'bark', tile: 1.2, rough: 0.95 },
      bark: { color: '#b0a090', kind: 'pbr', tex: 'bark', tile: 1.2, rough: 0.95 },
      woodEnd: { color: '#c8a070', kind: 'pbr', tex: 'bark', tile: 0.5, rough: 0.9 },
      rock: { color: '#d8d2c8', kind: 'pbr', tex: 'rock', tile: 2, rough: 0.9 },
      stone: { color: '#e0d8cc', kind: 'pbr', tex: 'rock', tile: 2, rough: 0.9 },
      lamp: { color: '#ffffff', kind: 'pbr', tex: 'metal', tile: 1, rough: 0.45, metal: 0.7 },
      lampGlow: { color: '#fff2c8', kind: 'glow' },
      building: { color: '#ffffff', kind: 'pbr', tex: 'facade', tile: 48, rough: 0.6, metal: 0.1 },
      buildingDark: { color: '#c0c8d4', kind: 'pbr', tex: 'facade', tile: 48, rough: 0.6, metal: 0.1 },
      plank: { color: '#c09060', kind: 'pbr', tex: 'bark', tile: 2, rough: 0.8 },
      beam: { color: '#806040', kind: 'pbr', tex: 'bark', tile: 2, rough: 0.85 },
      rope: { color: '#8a6a4a', kind: 'pbr', rough: 0.9 },
      ref: { color: '#c09060', kind: 'pbr', tex: 'bark', tile: 1, rough: 0.8 },
      char: { color: '#3a302c', kind: 'pbr', tex: 'bark', tile: 1, rough: 0.95 },
      ember: { color: '#ff7a30', kind: 'glow' },
      crystal: { color: '#ffa060', kind: 'glow' },
      ledge: { color: '#c8c0b4', kind: 'pbr', tex: 'rock', tile: 3, rough: 0.9 },
      cliff: { color: '#9a9088', kind: 'pbr', tex: 'rock', tile: 6, rough: 0.95 },
      rimAsh: { color: '#c0b4a8', kind: 'pbr', tex: 'soil', tile: 3, rough: 1 },
      crater: { color: '#8a7a6a', kind: 'pbr', tex: 'rock', tile: 4, rough: 0.95 },
      lava: { color: '#ff9a40', kind: 'glow' },
      lavaGlow: { color: '#ffb060', kind: 'glow' },
      ash: { color: '#a8b0b8', kind: 'pbr', rough: 1 },
    },
    assetRules: {
      tree: { maxTris: 800, height: [1, 14], footprint: [0.2, 12] },
      rock: { maxTris: 300, height: [0.1, 6], footprint: [0.2, 9] },
      grass: { maxTris: 40, height: [0.05, 1.5], footprint: [0.05, 1.5] },
      prop: { maxTris: 1500, height: [0.1, 6], footprint: [0.2, 8] },
    },
  },
  // high-quality volcano look ("graphics mod"): textured volcanic ground tinted by the parts' vertex colours,
  // flowing lava shader, bloom on hot things, ambient occlusion, smoky dusk sky. Same material names. Drawn by
  // look.js, which bakes carry along for three.js games. vcol: texture × vertex colour × colour.
  'volcanic': {
    label: '화산 · 고품질 (질감 · 흐르는 용암 · 빛 번짐)',
    render: 'pbr',
    skyMode: 'gradient',
    bands: [0.5, 0.78, 1.0],
    outline: { color: '#000000', width: 0 },
    sky: ['#b8482a', '#5a1e2a', '#140c18'],
    exposure: 0.8,
    envIntensity: 0.35,
    shadowExtent: 70,
    fog: { color: '#3e1c22', near: 70, far: 380 },
    light: { sun: '#ffc89a', sunIntensity: 2.4, sunDir: [-60, 38, 30], hemiSky: '#d87a5a', hemiGround: '#1e0e10', hemiIntensity: 0.4 },
    bloom: { strength: 0.6, radius: 0.5, threshold: 1.0 },
    lavaLight: 2.2,
    embers: 260,
    materials: {
      rimAsh: { color: '#ffffff', kind: 'pbr', tex: 'ash', tile: 2.5, rough: 1, vcol: true, plain: '#8a7a6e' },
      crater: { color: '#c8a898', kind: 'pbr', tex: 'scoria', tile: 2, rough: 0.95, vcol: true, vbright: 1.6, plain: '#4a3430' },
      cliff: { color: '#ffffff', kind: 'pbr', tex: 'basalt', tile: 5, rough: 0.9, vcol: true, plain: '#5a4a46' },
      ledge: { color: '#c8b8ac', kind: 'pbr', tex: 'basalt', tile: 2.5, rough: 0.9 },
      rock: { color: '#9a8a84', kind: 'pbr', tex: 'basalt', tile: 1.6, rough: 0.85 },
      stone: { color: '#a89890', kind: 'pbr', tex: 'basalt', tile: 1.6, rough: 0.9 },
      lava: { color: '#ff7a20', kind: 'lavaFlow' },
      lavaGlow: { color: '#ffb050', kind: 'glow', glow: 4 },
      ember: { color: '#ff7a30', kind: 'glow', glow: 5 },
      crystal: { color: '#ffa060', kind: 'glow', glow: 3 },
      plank: { color: '#a07850', kind: 'pbr', tex: 'bark', tile: 2, rough: 0.85 },
      beam: { color: '#6a4a30', kind: 'pbr', tex: 'bark', tile: 2, rough: 0.9 },
      rope: { color: '#7a5a3a', kind: 'pbr', rough: 0.9 },
      ref: { color: '#c09060', kind: 'pbr', tex: 'bark', tile: 1, rough: 0.8 },
      char: { color: '#4a3a34', kind: 'pbr', tex: 'bark', tile: 1, rough: 0.95 },
      trunk: { color: '#6a5040', kind: 'pbr', tex: 'bark', tile: 1.2, rough: 0.95 },
      bark: { color: '#6a5040', kind: 'pbr', tex: 'bark', tile: 1.2, rough: 0.95 },
      woodEnd: { color: '#b08050', kind: 'pbr', tex: 'bark', tile: 0.5, rough: 0.9 },
      ash: { color: '#4a3c40', kind: 'pbr', rough: 1 },
      leaf: { color: '#8a9a60', kind: 'pbr', tex: 'leaf', tile: 1.6, rough: 0.85 },
      needle: { color: '#4a6048', kind: 'pbr', tex: 'leaf', tile: 1.2, rough: 0.9 },
      grass: { color: '#a0a070', kind: 'pbr', tex: 'grass', tile: 3, rough: 0.95 },
      grassBlade: { color: '#a8a878', kind: 'pbr', tex: 'grass', tile: 0.6, rough: 0.9 },
      leafCard: { color: '#c8c8a0', kind: 'pbr', tex: 'leafCard', rough: 0.8 },
      path: { color: '#b0a090', kind: 'pbr', tex: 'ash', tile: 2, rough: 1 },
      pathDark: { color: '#80705f', kind: 'pbr', tex: 'soil', tile: 2, rough: 1 },
      flowerPink: { color: '#c8466c', kind: 'pbr', rough: 0.7 },
      flowerYellow: { color: '#e0b428', kind: 'pbr', rough: 0.7 },
      bushLeaf: { color: '#8a9a68', kind: 'pbr', tex: 'leaf', tile: 1.2, rough: 0.85 },
      lamp: { color: '#ffffff', kind: 'pbr', tex: 'metal', tile: 1, rough: 0.45, metal: 0.7 },
      lampGlow: { color: '#fff2c8', kind: 'glow', glow: 3 },
      building: { color: '#c0b8b0', kind: 'pbr', tex: 'facade', tile: 48, rough: 0.6, metal: 0.1 },
      buildingDark: { color: '#8a8078', kind: 'pbr', tex: 'facade', tile: 48, rough: 0.6, metal: 0.1 },
    },
    assetRules: {
      tree: { maxTris: 800, height: [1, 14], footprint: [0.2, 12] },
      rock: { maxTris: 300, height: [0.1, 6], footprint: [0.2, 9] },
      grass: { maxTris: 40, height: [0.05, 1.5], footprint: [0.05, 1.5] },
      prop: { maxTris: 1500, height: [0.1, 6], footprint: [0.2, 8] },
    },
  },
};
export const DEFAULT_STYLE = 'toon-warm';

// Screen look values a person (editor "화면 효과") or an agent (op 'look') can tune per scene: scene.look { key: value }.
// Each: label, group, range (or type 'color'), when(style) = shown for that style, get(style) = the style's own value,
// set(style, v) = apply to a copy of the style. Look only: geometry, checks, bakes and the scene hash stay the same.
const isPbr = (st) => st.render === 'pbr';
const paintedSky = (st) => !isPbr(st) || st.skyMode === 'gradient';
const hasLavaFlow = (st) => st.materials.lava?.kind === 'lavaFlow';
const r1 = (v) => Math.round(v * 10) / 10;
const sunAngles = (st) => {
  if (isPbr(st) && st.skyMode !== 'gradient') return { el: st.sun?.elevation ?? 40, az: st.sun?.azimuth ?? 200 };
  const [x, y, z] = st.light.sunDir, h = Math.hypot(x, z);
  return { el: r1((Math.atan2(y, h) * 180) / Math.PI), az: r1((((Math.atan2(z, x) * 180) / Math.PI) + 360) % 360) };
};
const setSun = (st, el, az) => {
  if (isPbr(st) && st.skyMode !== 'gradient') { st.sun = { ...(st.sun || {}), elevation: el, azimuth: az }; return; }
  const e = (el * Math.PI) / 180, a = (az * Math.PI) / 180, d = 100;
  st.light.sunDir = [Math.cos(e) * Math.cos(a) * d, Math.sin(e) * d, Math.cos(e) * Math.sin(a) * d];
};
const N = (group, label, min, max, step, get, set, when = () => true) => ({ group, label, min, max, step, get, set, when });
const COL = (group, label, get, set, when = () => true) => ({ group, label, type: 'color', get, set, when });
export const LOOK = {
  exposure: N('빛', '밝기 (노출)', 0.3, 2, 0.05, (st) => st.exposure ?? 1, (st, v) => { st.exposure = v; }, isPbr),
  sun: N('빛', '햇빛 세기', 0, 6, 0.1, (st) => st.light.sunIntensity, (st, v) => { st.light.sunIntensity = v; }),
  sunEl: N('빛', '해 높이', 5, 85, 1, (st) => sunAngles(st).el, (st, v) => setSun(st, v, sunAngles(st).az)),
  sunAz: N('빛', '해 방향', 0, 359, 1, (st) => sunAngles(st).az, (st, v) => setSun(st, sunAngles(st).el, v)),
  ambient: N('빛', '주변 빛', 0, 2, 0.05, (st) => st.light.hemiIntensity, (st, v) => { st.light.hemiIntensity = v; }),
  ao: N('빛', 'AO (구석·밑 그늘)', 0, 1, 0.05, (st) => st.ao ?? 0.9, (st, v) => { st.ao = v; }, isPbr),
  bloom: N('빛 번짐', '세기', 0, 2.5, 0.05, (st) => st.bloom?.strength ?? 0, (st, v) => { st.bloom = { radius: 0.5, threshold: 1, ...(st.bloom || {}), strength: v }; }, isPbr),
  bloomRadius: N('빛 번짐', '퍼짐', 0, 1.5, 0.05, (st) => st.bloom?.radius ?? 0.5, (st, v) => { st.bloom = { strength: 0, threshold: 1, ...(st.bloom || {}), radius: v }; }, isPbr),
  bloomThreshold: N('빛 번짐', '빛나기 시작하는 밝기', 0.2, 3, 0.05, (st) => st.bloom?.threshold ?? 1, (st, v) => { st.bloom = { strength: 0, radius: 0.5, ...(st.bloom || {}), threshold: v }; }, isPbr),
  fogColor: COL('안개·하늘', '안개 색', (st) => st.fog.color, (st, v) => { st.fog.color = v; }),
  fogStart: N('안개·하늘', '안개 시작 (보는 곳 뒤 m)', 0, 200, 1, (st) => st.fogStart ?? 8, (st, v) => { st.fogStart = v; st.focusFog = true; }),
  fogDepth: N('안개·하늘', '안개 깊이 (m)', 20, 1500, 10, (st) => Math.round(st.fogDepth ?? (st.fog.far - st.fog.near) * 0.8), (st, v) => { st.fogDepth = v; st.focusFog = true; }),
  skyLow: COL('안개·하늘', '하늘 아래', (st) => st.sky[0], (st, v) => { st.sky[0] = v; }, paintedSky),
  skyMid: COL('안개·하늘', '하늘 가운데', (st) => st.sky[1], (st, v) => { st.sky[1] = v; }, paintedSky),
  skyHigh: COL('안개·하늘', '하늘 위', (st) => st.sky[2], (st, v) => { st.sky[2] = v; }, paintedSky),
  lavaHeat: N('용암', '밝기', 0.2, 3, 0.05, (st) => st.lava?.heat ?? 1, (st, v) => { st.lava = { ...(st.lava || {}), heat: v }; }, hasLavaFlow),
  lavaSpeed: N('용암', '흐르는 속도', 0, 4, 0.05, (st) => st.lava?.speed ?? 1, (st, v) => { st.lava = { ...(st.lava || {}), speed: v }; }, hasLavaFlow),
  lavaCrack: N('용암', '균열 굵기', 0.3, 3, 0.05, (st) => st.lava?.crack ?? 1, (st, v) => { st.lava = { ...(st.lava || {}), crack: v }; }, hasLavaFlow),
  lavaMelt: N('용암', '녹은 웅덩이', 0, 1, 0.05, (st) => st.lava?.melt ?? 0.5, (st, v) => { st.lava = { ...(st.lava || {}), melt: v }; }, hasLavaFlow),
  lavaLight: N('용암', '용암 조명', 0, 5, 0.1, (st) => st.lavaLight ?? 1, (st, v) => { st.lavaLight = v; }),
  embers: N('불티', '개수', 0, 1000, 10, (st) => st.embers ?? 0, (st, v) => { st.embers = v; }),
  emberSize: N('불티', '크기', 0.05, 1, 0.01, (st) => st.emberSize ?? 0.22, (st, v) => { st.emberSize = v; }),
  emberHeight: N('불티', '올라가는 높이 (m)', 2, 60, 1, (st) => st.emberHeight ?? 16, (st, v) => { st.emberHeight = v; }),
};
// scene.look cleaned: only known keys, numbers clamped to the range and step, colours #rrggbb
export function normalizeLook(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    const spec = LOOK[k];
    if (!spec || v == null) continue;
    if (spec.type === 'color') { if (/^#[0-9a-fA-F]{6}$/.test(String(v))) out[k] = String(v).toLowerCase(); continue; }
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    out[k] = +(Math.round(Math.min(spec.max, Math.max(spec.min, n)) / spec.step) * spec.step).toFixed(4);
  }
  return Object.keys(out).length ? out : null;
}
// every look value that applies to this scene's style: { key: { ...spec, value, base, changed } } (for the editor and agents)
export function lookTable(scene) {
  const base = styleOf({ ...scene, look: null }), now = styleOf(scene), out = {};
  for (const [k, spec] of Object.entries(LOOK)) if (spec.when(base)) out[k] = { group: spec.group, label: spec.label, type: spec.type || 'number', min: spec.min, max: spec.max, step: spec.step, base: spec.get(base), value: spec.get(now), changed: scene?.look?.[k] != null };
  return out;
}

// The scene's style with its own material colours (scene.palette { material: '#rrggbb' }, e.g. taken from a reference image)
// and screen look values (scene.look). Always a copy: callers may change it.
export function styleOf(scene) {
  const base = STYLES[scene?.style] || STYLES[DEFAULT_STYLE];
  const st = { ...base, materials: { ...base.materials }, light: { ...base.light }, fog: { ...base.fog }, sky: [...base.sky], ...(base.sun ? { sun: { ...base.sun } } : {}), ...(base.bloom ? { bloom: { ...base.bloom } } : {}) };
  for (const [k, hex] of Object.entries(scene?.palette || {})) if (st.materials[k]) st.materials[k] = st.materials[k].vcol ? { ...st.materials[k], plain: hex } : { ...st.materials[k], color: hex }; // vcol ground: the override already tints the vertex colours
  for (const [k, v] of Object.entries(scene?.look || {})) if (LOOK[k] && LOOK[k].when(st)) LOOK[k].set(st, v);
  return st;
}
// what a game engine gets from a style material: a plain colour (textured volcanic ground is white × texture in the
// viewer, so its 'plain' colour is used) and whether it glows (flowing lava counts as glowing)
export const bakeColor = (m) => (m && (m.plain || m.color)) || '#808080';
export const isGlow = (m) => !!m && (m.kind === 'glow' || m.kind === 'lavaFlow');
export const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
