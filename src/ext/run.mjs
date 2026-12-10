// Node: check a GLB map from outside MapSmith and write the results.
//   <out>/colliders.json   same format as a MapSmith bake (docs/BUNDLE.md)
//   <out>/checks.json      roles each mesh got, check items, warnings
//   <out>/top.png          picture from above: floor, walls, colliders, narrow gaps, open ends of the map
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { readGlb } from './glb.js';
import { checkRules, assignRoles, checkPieces, topView, TOP_LEGEND } from './external.js';
import { encodePNG } from '../export/png.js';

const PROFILES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'profiles');
const named = (n) => { const f = path.join(PROFILES, `${String(n).replace(/[^a-zA-Z0-9_-]/g, '')}.json`); if (!fs.existsSync(f)) throw new Error(`게임 프로필이 없습니다: ${n} (profiles/ 폴더)`); return JSON.parse(fs.readFileSync(f, 'utf8')); };
// rules.profile: a name, or an object laid over a named one (base, default walker_closed)
export function profileOf(rules) {
  const p = rules.profile ?? 'walker_closed';
  if (typeof p === 'string') return named(p);
  const { base = 'walker_closed', ...over } = p, b = named(base);
  return { ...b, ...over, name: over.name || `${b.name}+`, capsule: { ...b.capsule, ...(over.capsule || {}) }, ...(over.edge ? { edge: { ...(b.edge || {}), ...over.edge } } : {}) };
}

export function checkGlbFile(glbFile, rules, outDir) {
  const errs = checkRules(rules);
  if (errs.length) throw new Error(errs.join(' '));
  const profile = profileOf(rules);
  const t0 = performance.now();
  const glb = readGlb(new Uint8Array(fs.readFileSync(glbFile)));
  const { pieces, table } = assignRoles(glb.entries, rules);
  const res = checkPieces(pieces, profile);
  fs.mkdirSync(outDir, { recursive: true });
  const { stats, ...c } = res.colliders, { ms, ...counts } = stats;
  const files = {};
  const put = (name, data) => { fs.writeFileSync(path.join(outDir, name), data); files[name] = data.length; };
  put('colliders.json', Buffer.from(JSON.stringify({ units: 'm, Y up (glTF axes)', yaw: 'degrees around +Y', note: '읽는 법: MapSmith docs/BUNDLE.md "단순 충돌체". part는 GLB의 노드 이름입니다.', source: path.basename(glbFile), profile: profile.name, ...c, counts }, null, 1)));
  const img = topView(pieces, res);
  put('top.png', Buffer.from(encodePNG({ width: img.width, height: img.height, colorType: 6, bitDepth: 8, pixels: img.pixels }, (x) => zlib.deflateSync(x))));
  const byRole = {};
  for (const r of table) { byRole[r.role] ||= { meshes: 0, tris: 0 }; byRole[r.role].meshes += r.count; byRole[r.role].tris += r.tris; }
  const checks = {
    source: path.basename(glbFile), generator: glb.generator, profile: profile.name, capsule: profile.capsule, stepHeight: profile.stepHeight, edge: profile.edge || null,
    ok: res.ok, passed: res.passed, total: res.total, items: res.items,
    roles: byRole, roleTable: table.sort((a, b) => b.tris - a.tris).slice(0, 200), warnings: glb.warnings.slice(0, 40),
    colliders: counts, gaps: res.gaps.slice(0, 200), openEdges: res.edges ? { ends: res.edges.ends, closed: res.edges.closed, open: res.edges.open.length, seenOnly: res.edges.seenOnly, first: res.edges.open.slice(0, 200) } : null,
    picture: { file: 'top.png', pxPerM: img.pxPerM, origin_m: img.origin_m, legend: TOP_LEGEND },
    ms: +(performance.now() - t0).toFixed(1),
  };
  put('checks.json', Buffer.from(JSON.stringify(checks, null, 1)));
  return { files, checks };
}
