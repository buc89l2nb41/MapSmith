// node tools/glb-check.mjs <map.glb> <rules.json> [outDir]
// A map made outside MapSmith: simple colliders, narrow gaps, open ends of the map, and a picture from above.
// rules.json: { "profile": "walker_closed", "default": "solid", "rules": [{ "node": "ground*", "role": "walk" }] }  (src/ext/external.js)
import fs from 'node:fs';
import path from 'node:path';
import { checkGlbFile } from '../src/ext/run.mjs';

const [glb, rulesFile, outArg] = process.argv.slice(2);
if (!glb || !rulesFile) { console.log('쓰는 법: node tools/glb-check.mjs <맵.glb> <규칙.json> [결과 폴더]'); process.exit(1); }
const out = outArg || path.join('exports', path.basename(glb, path.extname(glb)), 'glb-check');
let r;
try { r = checkGlbFile(glb, JSON.parse(fs.readFileSync(rulesFile, 'utf8')), out); } catch (e) { console.log(`실패: ${e.message}`); process.exit(1); }
const c = r.checks;
console.log(`${c.source} (${c.profile}) ${c.ms} ms → ${out}`);
console.log(`  역할      ${Object.entries(c.roles).map(([k, v]) => `${k} ${v.meshes}개(${v.tris} 삼각형)`).join(' · ')}`);
for (const i of c.items) console.log(`  ${i.info ? '참고' : i.pass ? '통과' : '실패'}  ${i.label} = ${i.value}${i.unit} (기준 ${i.limit})${i.detail ? ` · ${i.detail}` : ''}`);
for (const w of c.warnings) console.log(`  주의  ${w}`);
console.log(`  파일      ${Object.keys(r.files).join(', ')} · 그림 읽는 법: ${c.picture.legend}`);
process.exitCode = c.ok ? 0 : 2;
