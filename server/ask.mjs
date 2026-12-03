// "여기 없는 것 만들기" in the scene editor: runs the Claude Code that is installed and signed in on this PC, once per
// message. The page sends text only. Claude works on the scene that is open, so every step shows up live.
//   allowed : read this folder, write this map's own shapes (parts/gen/ask_<map>_*.js, assets/gen/ask_<map>_*.js, checked
//             before use), the scene tools below
//   not     : shell commands, the internet, other files, saving, baking, undo
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { shapeFiles, shapeName } from './maps.mjs';

const WIN = process.platform === 'win32';
const TOOLS = ['scene_get', 'scene_parts', 'scene_patch', 'scene_render', 'scene_check', 'scene_assets', 'asset_reload', 'asset_render', 'part_reload'].map((t) => `mcp__mapsmith__${t}`);
// what the person sees while it works
const DOING = {
  Read: '만드는 법을 살펴보는 중', Glob: '만드는 법을 살펴보는 중', Grep: '만드는 법을 살펴보는 중', Write: '새 모양을 만드는 중', Edit: '모양을 고치는 중',
  scene_get: '지금 맵을 보는 중', scene_parts: '쓸 수 있는 부품을 보는 중', scene_assets: '쓸 수 있는 나무·바위·소품을 보는 중', scene_patch: '맵에 놓는 중',
  part_reload: '새 모양을 시험하는 중', asset_reload: '새 모양을 시험하는 중', asset_render: '새 모양을 눈으로 확인하는 중', scene_render: '맵을 눈으로 확인하는 중', scene_check: '맵을 검사하는 중',
};

const rules = (map) => `당신은 MapSmith 장면 에디터의 "여기 없는 것 만들기" 칸에서 사람의 부탁을 받아 게임 맵을 만듭니다. 사람은 맵 제작 용어를 모르고, 당신이 고치는 장면을 화면으로 보고 있습니다.
- 부탁이 무엇인지 알 수 있으면 묻지 말고 바로 만드세요. 정말 알 수 없을 때만 쉬운 말로 한두 가지만 묻고 끝내세요. 브리프(brief_*)는 쓰지 않습니다.
- 매번 scene_get으로 지금 장면과 사람이 고른 부품을 먼저 봅니다("이거"는 고른 부품입니다). 부탁과 상관없는 부품, 값, 사람이 손으로 고친 것(edits)은 건드리지 않습니다.
- 있는 부품과 에셋으로 알아볼 수 있게 되면 그것을 씁니다. 안 되면 새로 만듭니다.
  - 지형, 구조물, 큰 물체 하나: parts/gen/ask_${map}_<이름>.js (name은 "${shapeName(map)}<이름>", 영문·숫자만, 본보기 parts/gen/steppingStones.js, 규칙은 part_reload 설명) → part_reload → scene_patch add
  - 여러 개 흩뿌릴 나무, 바위, 소품: assets/gen/ask_${map}_<이름>.js (name은 같은 방식, 본보기 assets/gen/lavaCrystal.js, 규칙은 asset_reload 설명) → asset_reload → scene_patch asset과 scatter
  - 다른 파일은 쓰거나 고칠 수 없습니다. ask_로 시작하는 다른 맵의 모양은 이 맵에 놓지 않습니다. 비슷한 것이 필요하면 읽어 보고 이 맵의 파일로 새로 만듭니다.
- 재질은 지금 스타일에 있는 것만 쓸 수 있습니다. 얼음, 눈, 모래 같은 색은 꼭짓점 색(kit.paint)이나 palette로 냅니다. 화산 스타일은 바위 질감이 붙으니 다른 장소의 맵에는 맞는 스타일을 고릅니다.
- 걸을 수 있는 곳은 role "walk", 부딪히는 것은 "solid"로 만들고, 땅 위에 놓인 것은 땅 높이에 맞춥니다.
- scene_render로 그림을 직접 보고, 부탁한 것으로 알아볼 수 있을 때까지 고칩니다. 한두 번 고쳐서 충분하면 끝냅니다. 확인하려고 만든 각도는 끝나기 전에 지웁니다(view의 del).
- 기존 게임의 맵이나 에셋을 그대로 베끼지 않습니다. 그런 부탁이면 느낌만 살린 새 디자인으로 만듭니다.
- 마지막 답은 쉬운 존댓말 한두 문장입니다. 파일 이름, 도구 이름, 코드는 말하지 않습니다.`;
const NEW_MAP = `(새 맵입니다. 빈 장면이 열려 있습니다. 걷는 땅부터 만들고, 여러 명이 하는 맵이면 시작 자리(spawnPoint)를 놓고, 분위기에 맞는 스타일·색·화면 효과를 고릅니다. 마지막에 각도 hero(전체), play(게임 카메라), top(위에서)을 맵 크기에 맞춥니다.)`;

export function findClaude() {
  const home = process.env.USERPROFILE || process.env.HOME || '', exe = WIN ? 'claude.exe' : 'claude';
  if (process.env.MAPSMITH_CLAUDE) return fs.existsSync(process.env.MAPSMITH_CLAUDE) ? process.env.MAPSMITH_CLAUDE : null;
  const list = [path.join(home, '.local', 'bin', exe)];
  const app = path.join(process.env.APPDATA || '', 'Claude', 'claude-code'); // comes with the Claude desktop app
  if (process.env.APPDATA && fs.existsSync(app)) {
    const v = fs.readdirSync(app).filter((n) => /^\d+\.\d+\.\d+$/.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (v) { list.push(path.join(app, v, exe)); for (const sub of fs.readdirSync(path.join(app, v))) list.push(path.join(app, v, sub, exe)); }
  }
  for (const d of (process.env.PATH || '').split(path.delimiter)) if (d) list.push(path.join(d, exe));
  return list.find((p) => fs.existsSync(p)) ?? null;
}

// Other web pages must not be able to start work here through the visitor's browser.
export function fromElsewhere(req) {
  const host = req.headers.host || '', origin = req.headers.origin;
  return !/^(localhost|127\.0\.0\.1):\d+$/.test(host) || (!!origin && origin !== `http://${host}`);
}

// job: { running, doing, messages: [{ who: 'me' | 'claude', text }], error }
export class Ask {
  constructor(root, port, { onChange = () => {}, onEnd = () => {} } = {}) { Object.assign(this, { root, port, onChange, onEnd }); this.clear(); }
  clear() { this.job = { running: false, doing: '', messages: [], error: null }; this.session = null; this.scene = null; }
  state() { return { available: !!findClaude(), ...this.job, seconds: this.job.running ? Math.round((Date.now() - this.startedAt) / 1000) : 0 }; }

  // scene: name of the open map. A different map than last time starts a new conversation.
  start(text, scene, isNew = false) {
    const exe = findClaude();
    if (!exe) throw new Error('이 PC에서 Claude를 찾지 못했습니다');
    if (scene !== this.scene) this.clear();
    this.scene = scene;
    this.startedAt = Date.now();
    const job = this.job;
    job.messages.push({ who: 'me', text });
    Object.assign(job, { running: true, doing: '부탁을 읽는 중', error: null, stopped: false });
    const mcp = { mcpServers: { mapsmith: { command: process.execPath, args: [path.join(this.root, 'server', 'mcp.mjs')], env: { MAPSMITH_PORT: String(this.port), MAPSMITH_URL: `http://127.0.0.1:${this.port}` } } } };
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default', '--setting-sources', 'project',
      '--tools', 'Read,Glob,Grep,Write,Edit', '--allowedTools', [...shapeFiles(scene).flatMap((f) => [`Edit(./${f})`, `Write(./${f})`]), ...TOOLS].join(','),
      '--strict-mcp-config', '--mcp-config', JSON.stringify(mcp), '--append-system-prompt', rules(scene)];
    if (this.session) args.push('--resume', this.session);
    // no API key is passed on, so this can only use the signed-in Claude plan, never a paid API account
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
    const child = this.child = spawn(exe, args, { cwd: this.root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    child.stdin.end(isNew ? `${NEW_MAP}\n\n${text}` : text);
    let buf = '', err = '', reply = '', failed = false;
    child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-1500); });
    child.stdout.setEncoding('utf8').on('data', (d) => {
      buf += d;
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.session_id) this.session = m.session_id;
        if (m.type === 'assistant') for (const c of m.message?.content ?? []) if (c.type === 'tool_use') { job.doing = DOING[c.name.replace('mcp__mapsmith__', '')] ?? job.doing; this.onChange(); }
        if (m.type === 'result') { reply = String(m.result ?? '').trim(); failed = !!m.is_error; }
      }
    });
    const end = (error) => {
      if (this.child !== child) return;
      this.child = null;
      if (reply && !error) job.messages.push({ who: 'claude', text: reply });
      Object.assign(job, { running: false, doing: '', error });
      this.onEnd(job);
      this.onChange();
    };
    child.on('error', (e) => end(`Claude를 실행하지 못했습니다: ${e.message}`));
    child.on('close', (code) => {
      if (job.stopped) return end('멈췄습니다. 그때까지 만든 것은 맵에 남아 있습니다.');
      if (!code && !failed && reply) return end(null);
      const why = reply || err.trim().split('\n').pop() || `끝난 코드 ${code}`;
      end(`만들지 못했습니다. ${/log ?in|auth/i.test(why) ? 'Claude 앱에서 로그인을 확인해 주세요.' : why}`);
    });
    this.onChange();
  }

  stop() {
    if (!this.child) return;
    this.job.stopped = true;
    if (WIN) execFile('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], () => {}); else this.child.kill();
  }
}
