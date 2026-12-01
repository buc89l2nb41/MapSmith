// node tools/export.mjs [preset|spec.json] [outDir]
//   preset: field | highlands | lakeland | woods (default field). Writes exports/<name>/ unless outDir is given.
import fs from 'node:fs';
import path from 'node:path';
import { generateMap } from '../src/core/generate.js';
import { PRESETS } from '../src/core/spec.js';
import { writeExport } from '../src/export/export.mjs';

const [arg = 'field', outArg] = process.argv.slice(2);
const spec = PRESETS[arg] ?? JSON.parse(fs.readFileSync(arg, 'utf8'));
const map = generateMap(spec);
const out = outArg || path.join('exports', map.spec.name);
const r = writeExport(map, out);
console.log(`${map.spec.name}: 생성 ${map.totalMs} ms, 내보내기 ${r.exportMs} ms, 해시 ${map.hash}`);
for (const [f, n] of Object.entries(r.files)) console.log(`  ${f.padEnd(16)} ${(n / 1024).toFixed(1)} KB`);
console.log(`검사 ${r.checks.passed}/${r.checks.total}`);
for (const i of r.checks.items) console.log(`  ${i.pass ? '통과' : '실패'}  ${i.label}: ${i.value}${i.unit} (기준 ${i.limit})`);
process.exitCode = r.checks.ok ? 0 : 2;
