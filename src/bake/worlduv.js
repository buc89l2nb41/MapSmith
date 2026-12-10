// World-space box UVs for the bake (second UV channel, TEXCOORD_1): each triangle takes the plane its face points along
// (top/bottom: x,z · facing ±X: z,y · facing ±Z: x,y) and divides by `tile`, the metres one texture repeat covers.
// A stretched box keeps the same brick size. The same projection the editor's look.js (boxUv) puts on textured
// materials at runtime, so a baked map and the editor agree. Pure JS, no trigonometry.
//
// Option (profile.bake.worldUV, or the bake call's worldUV):
//   true                         every material, tile from the style's material (`tile`), else 2 m
//   { tile: { brick: 2, "*": 1 } }  per material name; "*" for the rest; a material left out and no "*" -> style tile, else 2 m
//   { only: true, tile: {...} }   only the materials named in tile (others get no second channel)
export const WORLD_UV_DEFAULT_TILE = 2;

export function worldUv(pos, tile) {
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
    for (let k = 0; k < 3; k++) {
      const x = pos[i + k * 3], y = pos[i + k * 3 + 1], z = pos[i + k * 3 + 2], o = (i / 3 + k) * 2;
      if (ny >= nx && ny >= nz) { uv[o] = x / tile; uv[o + 1] = z / tile; } else if (nx >= nz) { uv[o] = z / tile; uv[o + 1] = y / tile; } else { uv[o] = x / tile; uv[o + 1] = y / tile; }
    }
  }
  return uv;
}

// the tile (m) a material gets, or null for "no second channel"
export function tileFor(opt, mat, style) {
  if (!opt) return null;
  const t = opt === true ? {} : opt.tile || {};
  const v = t[mat] ?? (opt.only ? null : t['*'] ?? style?.materials?.[mat]?.tile ?? WORLD_UV_DEFAULT_TILE);
  return typeof v === 'number' && v > 0 ? v : null;
}

// a readable problem with the option, or null
export function checkWorldUv(opt) {
  if (opt == null || opt === false || opt === true) return null;
  if (typeof opt !== 'object' || Array.isArray(opt)) return 'worldUV는 true 또는 { tile: { 재질: m } }입니다.';
  for (const [k, v] of Object.entries(opt.tile || {})) if (!(typeof v === 'number' && v > 0 && v <= 1000)) return `worldUV.tile.${k}는 0보다 큰 m 값이어야 합니다.`;
  return null;
}
