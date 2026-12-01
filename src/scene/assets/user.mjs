// Node: load agent-written generators from assets/gen/*.js after checking their source and running them.
// Returns a report per file. Files that fail are not registered (and an older version of the same name stays).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkGeneratorSource, registerGenerator } from './registry.js';

export async function loadUserGenerators(root, { styleKey = 'toon-warm' } = {}) {
  const dir = path.join(root, 'assets', 'gen');
  if (!fs.existsSync(dir)) return [];
  const report = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const file = path.join(dir, f);
    const text = fs.readFileSync(file, 'utf8');
    const srcErrs = checkGeneratorSource(text);
    if (srcErrs.length) { report.push({ file: f, ok: false, errors: srcErrs }); continue; }
    try {
      // cache-bust so an edited file is re-read
      const mod = await import(`${pathToFileURL(file).href}?v=${fs.statSync(file).mtimeMs}`);
      const r = registerGenerator(mod, { source: `assets/gen/${f}`, styleKey });
      report.push({ file: f, name: mod.default?.name, ok: r.ok, errors: r.errors, check: r.check?.items });
    } catch (e) {
      report.push({ file: f, ok: false, errors: [`불러오다 오류: ${e.message}`] });
    }
  }
  return report;
}
