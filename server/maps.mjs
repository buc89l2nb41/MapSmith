// "내 맵": every map is its own file, scenes/<name>.scene.json, and has its own address, /map/<name>.
//   - example maps stay as they are; changing one continues in a copy
//   - new shapes made for a map are its own files (ask_<name>_*.js), so changing one map never changes another
//   - deleted maps wait in scenes/trash/
import fs from 'node:fs';
import path from 'node:path';
import { PARTS } from '../src/scene/parts.js';
import { GENERATORS } from '../src/scene/assets/registry.js';

export const EXAMPLES = { caldera: '칼데라 화산' };
const EXT = '.scene.json', TITLE = 60;
export const cleanTitle = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE);
// letters and digits that make the map's shape names its own: my_map_3 -> 3
const keyOf = (name) => /^my_map_(\d+)$/.exec(name)?.[1] ?? name.replace(/[^a-zA-Z0-9]/g, '');
export const shapeFiles = (name) => [`parts/gen/ask_${name}_*.js`, `assets/gen/ask_${name}_*.js`];
export const shapeName = (name) => `ask${keyOf(name)}`.slice(0, 16);

export class Maps {
  constructor(root) { this.root = root; this.dir = path.join(root, 'scenes'); this.trash = path.join(this.dir, 'trash'); }
  file(name, dir = this.dir) {
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name || '')) throw new Error('맵 이름표가 이상합니다.');
    return path.join(dir, name + EXT);
  }
  has(name) { return fs.existsSync(this.file(name)); }
  read(name, dir) { return JSON.parse(fs.readFileSync(this.file(name, dir), 'utf8')); }
  write(scene, file = this.file(scene.name)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(scene, null, 2) + '\n'); }
  names(dir = this.dir) { return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(EXT)).map((f) => f.slice(0, -EXT.length)) : []; }
  title(scene, name) { return cleanTitle(scene.title) || EXAMPLES[name] || name; }
  list() {
    return this.names().flatMap((name) => {
      try { return [{ name, title: this.title(this.read(name), name), file: `scenes/${name}${EXT}`, example: name in EXAMPLES, saved: Math.round(fs.statSync(this.file(name)).mtimeMs) }]; } catch { return []; }
    }).sort((a, b) => b.saved - a.saved);
  }
  // numbers are never reused: a deleted map can come back, and its shape files stay. `also`: names open but not saved yet
  newName(also = []) {
    const gen = ['parts', 'assets'].flatMap((d) => { const p = path.join(this.root, d, 'gen'); return fs.existsSync(p) ? fs.readdirSync(p).map((f) => f.replace(/^ask_/, '')) : []; });
    const used = [...this.names(), ...this.names(this.trash), ...gen, ...also].map((n) => Number(/^my_map_(\d+)(?!\d)/.exec(n)?.[1]) || 0);
    return `my_map_${Math.max(0, ...used) + 1}`;
  }
  remove(name) {
    if (name in EXAMPLES) throw new Error('기본 맵은 지울 수 없습니다.');
    fs.mkdirSync(this.trash, { recursive: true });
    fs.renameSync(this.file(name), this.file(name, this.trash));
  }
  restore(name) {
    if (this.has(name)) throw new Error('같은 이름의 맵이 이미 있습니다.');
    fs.renameSync(this.file(name, this.trash), this.file(name));
  }
  // The scene under its own name, with its own copy of every ask_ shape it uses. made: new files (load them before use).
  own(scene, name) {
    const s = structuredClone(scene), made = [], done = new Map();
    s.name = name;
    const mine = (kind, cur, source) => {
      const m = new RegExp(`^${kind}/gen/(ask_.+\\.js)$`).exec(source || '');
      if (!m || m[1].startsWith(`ask_${name}_`)) return cur;
      const key = `${kind}/${cur}`;
      if (!done.has(key)) {
        const plain = (cur.replace(/^ask\d*/, '') || 'Shape').replace(/^./, (c) => c.toUpperCase());
        const taken = (n) => (kind === 'parts' ? PARTS[n] : GENERATORS.get(n)) || [...done.values()].includes(n);
        let to = (shapeName(name) + plain).slice(0, 30);
        for (let i = 2; taken(to); i++) to = (shapeName(name) + plain).slice(0, 28) + i;
        const code = fs.readFileSync(path.join(this.root, kind, 'gen', m[1]), 'utf8');
        const next = code.replace(new RegExp(`(\\bname\\s*:\\s*)['"\`]${cur}['"\`]`), `$1'${to}'${kind === 'assets' && !/\blike\s*:/.test(code) ? `, like: '${cur}'` : ''}`);
        if (next === code) throw new Error(`모양을 복사하지 못했습니다: ${cur}`);
        const rel = `${kind}/gen/ask_${name}_${to.slice(shapeName(name).length)}.js`;
        fs.writeFileSync(path.join(this.root, rel), next);
        made.push(rel); done.set(key, to);
      }
      return done.get(key);
    };
    for (const p of s.parts || []) p.part = mine('parts', p.part, PARTS[p.part]?.source);
    for (const a of Object.values(s.assets || {})) a.gen = mine('assets', a.gen, GENERATORS.get(a.gen)?.source);
    return { scene: s, made };
  }
}
