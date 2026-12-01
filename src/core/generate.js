// generateMap(spec) -> everything the viewer, checker and exporter need. Pure and deterministic.
import { normalizeSpec } from './spec.js';
import { baseTerrain, erode, thermal, edgeWall } from './terrain.js';
import { carveRiver, choosePois, flattenPads, buildRoads, roadDistance, waterSurface, splatWeights, scatter } from './place.js';
import { fingerprint } from './rng.js';
import { detailDensity, scatterDetail } from './detail.js';

const now = () => (globalThis.performance ? performance.now() : 0);

export function generateMap(input, { signal } = {}) {
  const spec = normalizeSpec(input);
  const { res, cell } = spec;
  const t = {};
  let t0 = now();
  const lap = (k) => { const t1 = now(); t[k] = +(t1 - t0).toFixed(1); t0 = t1; };

  const base = baseTerrain(spec);
  const h = base.slice();
  edgeWall(base, spec); lap('base');
  const droplets = erode(h, spec, signal); lap('erosion');
  thermal(h, spec);
  edgeWall(h, spec); lap('thermal');
  const riverSurf = new Float32Array(h.length).fill(NaN);
  const river = carveRiver(h, spec, riverSurf); lap('river');
  const pois = choosePois(h, spec, riverSurf);
  flattenPads(h, spec, pois); lap('pois');
  const roads = buildRoads(h, spec, pois, riverSurf);
  flattenPads(h, spec, pois, true); lap('roads');
  const water = waterSurface(h, spec, riverSurf);
  const rdist = roadDistance(res, roads, 40 / cell);
  const splat = splatWeights(h, spec, pois, rdist, water.surf); lap('splat');
  const instances = scatter(h, spec, pois, rdist, water.surf); lap('scatter');
  const density = detailDensity(h, spec, splat, rdist, water.surf);
  const detail = scatterDetail(h, spec, density, water.surf); lap('detail');
  for (const p of pois) p.z = +h[p.y * res + p.x].toFixed(3);

  let hMax = 0;
  for (let i = 0; i < h.length; i++) if (h[i] > hMax) hMax = h[i];
  for (let i = 0; i < base.length; i++) if (base[i] > hMax) hMax = base[i];
  hMax = Math.ceil(hMax);
  const hash = fingerprint(h, splat, JSON.stringify(instances), JSON.stringify(roads), density, detail);
  return {
    spec, res, cell, size: (res - 1) * cell,
    base, height: h, hMax, water: water.surf, waterCells: water.count,
    river: river ? river.map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]) : null,
    pois, roads, splat, instances, droplets, detail, detailDensity: density,
    timings: t, totalMs: +Object.values(t).reduce((a, b) => a + b, 0).toFixed(1),
    hash,
  };
}

// Grid cell (x,y) -> world metres, origin at map centre, X east, Y north.
export const cellToWorld = (map, x, y) => [(x - (map.res - 1) / 2) * map.cell, (y - (map.res - 1) / 2) * map.cell];
