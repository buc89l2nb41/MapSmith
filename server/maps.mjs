// "내 맵": every map is its own file and has its own address, /map/<name>.
//   - usually          : scenes/my_map_<n>.scene.json
//   - in another folder: <folder>/mapsmith/<title>/<key>_<n>.scene.json + its shapes + bake/. Only folders the person picked
//     (scenes/.games.json), and only that one folder. New shapes are still written in this folder's parts/gen, assets/gen;
//     sync() keeps the other folder's copy the same (the newer file wins), so the map travels with e.g. its game.
//   - example maps stay as they are; changing one continues in a copy
//   - new shapes made for a map are its own files (ask_<name>_*.js), so changing one map never changes another
//   - deleted maps wait in scenes/trash/ (in another folder: <folder>/mapsmith/.trash/)
import fs from 'node:fs';
import path from 'node:path';
import { PARTS } from '../src/scene/parts.js';
import { GENERATORS } from '../src/scene/assets/registry.js';

export const EXAMPLES = { caldera: '칼데라 화산' };
const EXT = '.scene.json', TITLE = 60, MARK = 'mapsmith.json', KINDS = ['parts', 'assets'];
export const cleanTitle = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE);
// letters and digits that make the map's shape names its own: my_map_3 -> 3
const keyOf = (name) => /^my_map_(\d+)$/.exec(name)?.[1] ?? name.replace(/[^a-zA-Z0-9]/g, '');
export const shapeFiles = (name) => [`parts/gen/ask_${name}_*.js`, `assets/gen/ask_${name}_*.js`];
export const shapeName = (name) => `ask${keyOf(name)}`.slice(0, 16);

const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const same = (a, b) => path.relative(a, b) === '';
const holds = (dir, f) => { const r = path.relative(dir, f); return !r.startsWith('..') && !path.isAbsolute(r); }; // also true for the same folder
const dirs = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== '.trash').map((e) => e.name) : []);
const gameNames = (g, root) => dirs(root).flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.startsWith(`${g.key}_`) && f.endsWith(EXT)).map((f) => f.slice(0, -EXT.length)));
const readMark = (base) => { try { const m = JSON.parse(fs.readFileSync(path.join(base, MARK), 'utf8')); return m.mapsmith === 1 && /^[a-z]{2,10}$/.test(m.key) ? m : null; } catch { return null; } };
// a folder named after the map's title that is not there yet
function freeDir(base, title, name) {
  let t = title.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 24).replace(/^_+|_+$/g, '');
  if (!t || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t)) t = name;
  let d = t;
  for (let i = 2; fs.existsSync(path.join(base, d)); i++) d = `${t}_${i}`;
  return path.join(base, d);
}

export class Maps {
  constructor(root) { this.root = root; this.dir = path.join(root, 'scenes'); this.trash = path.join(this.dir, 'trash'); this.gamesFile = path.join(this.dir, '.games.json'); }

  // ---------- other folders, called games here: usually a game project ----------
  games() {
    let l = []; try { l = JSON.parse(fs.readFileSync(this.gamesFile, 'utf8')); } catch {}
    return l.map((g) => { const base = path.join(g.dir, g.folder); return { ...g, name: path.basename(g.dir), base, missing: readMark(base)?.key !== g.key }; });
  }
  saveGames(l) { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.gamesFile, JSON.stringify(l.map(({ key, dir, folder }) => ({ key, dir, folder })), null, 2) + '\n'); }
  home(name) { const k = /^([a-z]{2,10})_\d+$/.exec(name)?.[1]; return k ? this.games().find((g) => g.key === k) ?? null : null; }
  game(key) {
    const g = this.games().find((x) => x.key === key);
    if (!g) throw new Error('맵을 저장하는 폴더가 아닙니다.');
    if (g.missing) throw new Error(`폴더를 찾지 못했습니다: ${g.base}`);
    return g;
  }
  // Never writes into a folder that something else uses: error.code 'taken' asks for another folder name.
  connect(dir, folder = 'mapsmith') {
    dir = String(dir || '').trim().replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('폴더를 찾지 못했습니다. 있는 폴더의 전체 경로를 적어 주세요.');
    dir = path.resolve(dir);
    const real = fs.realpathSync.native(dir), root = fs.realpathSync.native(this.root);
    if (!/^[\p{L}\p{N}_-]{1,40}$/u.test(folder)) throw new Error('폴더 이름에는 글자, 숫자, _, -만 쓸 수 있습니다.');
    const has = this.games().find((g) => same(g.dir, dir) && !g.missing);
    if (has) return has;
    if (holds(real, root) || holds(root, real) || /[\\/]cursor-shadow[\\/]/i.test(dir)) throw new Error(`이 폴더에는 저장할 수 없습니다: ${dir}`);
    const base = path.join(dir, folder), mark = readMark(base);
    if (!mark && fs.existsSync(base) && (!fs.statSync(base).isDirectory() || fs.readdirSync(base).length)) throw Object.assign(new Error(`${path.basename(dir)}에 이미 다른 용도의 ${folder} 폴더가 있습니다. 맵을 저장할 다른 폴더 이름을 정해 주세요.`), { code: 'taken' });
    let list = this.games().filter((g) => !same(g.dir, dir)), key = mark?.key;
    if (key) {
      const other = list.find((g) => g.key === key);
      if (other && !other.missing) throw new Error(`이 폴더의 복사본(${other.dir})에 있는 맵을 이미 쓰고 있습니다. 그 폴더를 먼저 목록에서 빼 주세요.`);
      list = list.filter((g) => g !== other); // the game folder was moved
    } else {
      const word = path.basename(dir).toLowerCase().replace(/[^a-z]/g, '').slice(0, 8), taken = (k) => k.length < 2 || k === 'my' || list.some((g) => g.key === k) || this.names(this.dir).some((n) => n.startsWith(`${k}_`));
      key = word.length < 2 ? 'game' : word;
      for (let n = 0; taken(key); n++) key = (word.length < 2 ? 'game' : word) + String.fromCharCode(97 + Math.floor(n / 26) % 26, 97 + (n % 26));
      fs.mkdirSync(base, { recursive: true });
      fs.writeFileSync(path.join(base, MARK), JSON.stringify({ mapsmith: 1, key, about: 'MapSmith가 맵을 저장하는 폴더입니다.' }, null, 2) + '\n');
      fs.writeFileSync(path.join(base, '.gitignore'), '.trash/\n');
    }
    this.saveGames([...list, { key, dir, folder }]);
    this.syncAll();
    return this.game(key);
  }
  disconnect(key) { this.saveGames(this.games().filter((g) => g.key !== key)); } // the game's files stay

  // ---------- files ----------
  // where the map is, or null
  find(name, trash = false) {
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name || '')) throw new Error('맵 이름표가 이상합니다.');
    const g = this.home(name), root = g ? (trash ? path.join(g.base, '.trash') : g.base) : trash ? this.trash : this.dir;
    return (g ? dirs(root).map((d) => path.join(root, d, name + EXT)) : [path.join(root, name + EXT)]).find((f) => fs.existsSync(f)) ?? null;
  }
  // where it is or will be saved
  file(name, title = '') {
    const f = this.find(name), g = this.home(name);
    return f ?? (g ? path.join(freeDir(g.base, title || name, name), name + EXT) : path.join(this.dir, name + EXT));
  }
  has(name) { return !!this.find(name); }
  read(name) { const f = this.find(name); if (!f) throw new Error('맵을 찾지 못했습니다.'); return JSON.parse(fs.readFileSync(f, 'utf8')); }
  write(scene, file = this.file(scene.name, scene.title)) {
    const g = this.home(scene.name);
    if (g?.missing) throw new Error(`폴더를 찾지 못해 저장하지 못했습니다: ${g.base}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(scene, null, 2) + '\n');
    this.sync(scene.name);
  }
  // the same shape files here and in the game's folder: the newer one wins
  sync(name) {
    const f = this.home(name) && this.find(name);
    if (!f) return;
    for (const kind of KINDS) {
      const here = path.join(this.root, kind, 'gen'), there = path.join(path.dirname(f), kind);
      const mine = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.startsWith(`ask_${name}_`) && /^\w+\.js$/.test(x)) : []);
      for (const x of new Set([...mine(here), ...mine(there)])) {
        const a = path.join(here, x), b = path.join(there, x), ta = mtime(a), tb = mtime(b);
        if (Math.abs(ta - tb) < 5) continue;
        const [from, to, t] = ta > tb ? [a, b, ta] : [b, a, tb];
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to); fs.utimesSync(to, t / 1000, t / 1000);
      }
    }
  }
  syncAll() { for (const n of this.names()) this.sync(n); }
  names(dir) {
    const local = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(EXT)).map((f) => f.slice(0, -EXT.length)) : []);
    if (dir) return local(dir);
    return [...local(this.dir), ...this.games().filter((g) => !g.missing).flatMap((g) => gameNames(g, g.base))];
  }
  title(scene, name) { return cleanTitle(scene.title) || EXAMPLES[name] || name; }
  list() {
    return this.names().flatMap((name) => {
      try { const f = this.find(name), g = this.home(name); return [{ name, title: this.title(this.read(name), name), file: f, game: g?.key ?? null, gameName: g?.name ?? null, example: name in EXAMPLES, saved: Math.round(fs.statSync(f).mtimeMs) }]; } catch { return []; }
    }).sort((a, b) => b.saved - a.saved);
  }
  // numbers are never reused: a deleted map can come back, and its shape files stay. `also`: names open but not saved yet
  newName(game = null, also = []) {
    const g = game ? this.game(game) : null, pre = g ? g.key : 'my_map';
    const gen = KINDS.flatMap((d) => { const p = path.join(this.root, d, 'gen'); return fs.existsSync(p) ? fs.readdirSync(p).map((f) => f.replace(/^ask_/, '')) : []; });
    const names = g ? [...gameNames(g, g.base), ...gameNames(g, path.join(g.base, '.trash'))] : [...this.names(this.dir), ...this.names(this.trash)];
    const used = [...names, ...gen, ...also].map((n) => Number(new RegExp(`^${pre}_(\\d+)(?!\\d)`).exec(n)?.[1]) || 0);
    return `${pre}_${Math.max(0, ...used) + 1}`;
  }
  remove(name) {
    if (name in EXAMPLES) throw new Error('기본 맵은 지울 수 없습니다.');
    const f = this.find(name), g = this.home(name);
    if (!f) throw new Error('맵을 찾지 못했습니다.');
    if (!g) { fs.mkdirSync(this.trash, { recursive: true }); fs.renameSync(f, path.join(this.trash, name + EXT)); return; }
    const t = path.join(g.base, '.trash');
    fs.mkdirSync(t, { recursive: true });
    fs.renameSync(path.dirname(f), freeDir(t, path.basename(path.dirname(f)), name));
  }
  restore(name) {
    if (this.has(name)) throw new Error('같은 이름의 맵이 이미 있습니다.');
    const f = this.find(name, true), g = this.home(name);
    if (!f) throw new Error('지운 맵을 찾지 못했습니다.');
    if (g) fs.renameSync(path.dirname(f), freeDir(g.base, path.basename(path.dirname(f)), name));
    else fs.renameSync(f, path.join(this.dir, name + EXT));
  }
  // one step back for changes made outside the editor (the MakerHub plugin); undoing twice brings the change back
  undoFile(name) { return path.join(this.dir, '.undo', name + EXT); }
  keep(name) { const f = this.undoFile(name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(this.find(name), f); }
  undo(name) {
    const u = this.undoFile(name);
    if (!this.has(name) || !fs.existsSync(u)) throw new Error('되돌릴 것이 없습니다.');
    const prev = JSON.parse(fs.readFileSync(u, 'utf8'));
    this.keep(name);
    this.write({ ...prev, name });
    return prev;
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
