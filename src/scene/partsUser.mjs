// Node: load agent-written part generators from parts/gen/*.js (source check, then run checks, then register).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkPartSource, registerPart } from './partgen.js';

export async function loadUserParts(root, { styleKey = 'toon-warm' } = {}) {
  const dir = path.join(root, 'parts', 'gen');
  if (!fs.existsSync(dir)) return [];
  const report = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const file = path.join(dir, f);
    const text = fs.readFileSync(file, 'utf8');
    const srcErrs = checkPartSource(text);
    if (srcErrs.length) { report.push({ file: f, ok: false, errors: srcErrs }); continue; }
    try {
      const mod = await import(`${pathToFileURL(file).href}?v=${fs.statSync(file).mtimeMs}`);
      const r = registerPart(mod, { source: `parts/gen/${f}`, styleKey });
      report.push({ file: f, name: mod.default?.name, ok: r.ok, errors: r.errors, check: r.check?.items });
    } catch (e) {
      report.push({ file: f, ok: false, errors: [`불러오다 오류: ${e.message}`] });
    }
  }
  return report;
}
