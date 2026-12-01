// Generation runs here so sliders stay smooth. Same core code as Node.
import { generateMap } from '../core/generate.js';
import { runChecks, exportPlan } from '../check/checks.js';
import { groundColor } from '../render/topdown.js';

self.onmessage = (e) => {
  const { id, spec } = e.data;
  try {
    const t0 = performance.now();
    const map = generateMap(spec);
    const t1 = performance.now();
    const checks = runChecks(map);
    const t2 = performance.now();
    const n = map.res * map.res;
    const color = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const c = groundColor(map, i); color[i * 3] = c[0] / 255; color[i * 3 + 1] = c[1] / 255; color[i * 3 + 2] = c[2] / 255; }
    const out = {
      id, spec: map.spec, res: map.res, cell: map.cell, size: map.size, hash: map.hash,
      height: map.height, base: map.base, water: map.water, color,
      pois: map.pois, roads: map.roads, river: map.river, instances: map.instances, detail: map.detail,
      timings: map.timings, generateMs: +(t1 - t0).toFixed(1), checkMs: +(t2 - t1).toFixed(1),
      checks: { ok: checks.ok, passed: checks.passed, total: checks.total, items: checks.items, paths: checks.paths },
      plan: exportPlan(map),
    };
    self.postMessage(out, [out.height.buffer, out.base.buffer, out.water.buffer, out.color.buffer, out.detail.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.stack || err) });
  }
};
