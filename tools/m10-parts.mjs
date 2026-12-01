// M10: an agent-written part through the real MCP tools (own editor server on 5200).
// 1) a draft whose walkable tops face down is rejected by part_reload (reason shown), 2) parts/gen/steppingStones.js
// passes, 3) stepping stones go into the caldera across the lava, 4) pictures, map checks, bake.
//   node tools/m10-parts.mjs  -> media/m10/*.jpg, media/m10/parts.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5200, OUT = 'media/m10', NL = String.fromCharCode(10);
const DRAFT = 'parts/gen/lavaStepsDraft.js';
fs.mkdirSync(OUT, { recursive: true });
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const mcp = new Client({ name: 'm10', version: '1' });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env, MAPSMITH_PORT: String(PORT) }, stderr: 'ignore' }));
const log = [];
async function call(name, args, save) {
  const t = performance.now();
  const r = await mcp.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
  const ms = Math.round(performance.now() - t);
  const txt = r.content.filter((c) => c.type === 'text').map((c) => c.text).join(NL);
  r.content.filter((c) => c.type === 'image').forEach((im, k) => save && fs.writeFileSync(path.join(OUT, `${save}_${k}.jpg`), Buffer.from(im.data, 'base64')));
  log.push({ name, ms, isError: !!r.isError, out: txt.split(NL).slice(0, 12) });
  console.log(`- ${name} ${ms} ms${r.isError ? ' (오류)' : ''}: ${txt.split(NL).slice(0, 3).join(' / ').slice(0, 300)}`);
  return txt;
}
try {
  // the scene to work on: a copy of the caldera under another name (so its bake does not replace exports/caldera)
  await fetch(`http://127.0.0.1:${PORT}/api/scene`, { method: 'POST', body: JSON.stringify({ scene: { ...JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), name: 'caldera_m10' }, source: 'render' }) });
  // 1) a first draft: the stone tops are turned upside down (a common slip), so they face down
  const good = fs.readFileSync('parts/gen/steppingStones.js', 'utf8');
  fs.writeFileSync(DRAFT, good.replace("name: 'steppingStones'", "name: 'lavaStepsDraft'").replace('[x, p.topZ, z], [0, turn, 0]);\n      tops.push', '[x, p.topZ, z], [Math.PI, turn, 0]);\n      tops.push'));
  const r1 = await call('part_reload', {});
  fs.rmSync(DRAFT, { force: true });
  // 2) the corrected generator (the draft file removed)
  const r2 = await call('part_reload', {});
  await call('scene_parts', {});
  // 3) stones across the lava from the west slope towards the middle pier
  await call('scene_patch', { ops: [{ op: 'add', part: 'steppingStones', id: 'stones_w', at: [-12.2, 0, 4], params: { count: 6, spacing: 2.3, radius: 0.95, topZ: 0.6, curve: 1.0 } }, { op: 'note', text: '용암 서쪽에 징검돌 6개 (에이전트가 쓴 부품 steppingStones)', parts: ['stones_w'] }], render: ['hero'], select: 'stones_w' }, 'stones_hero');
  const chk0 = await call('scene_check', {});
  // the check says falls from the bridges land on the stones: move them to the west, between the two bridges
  await call('scene_patch', { ops: [{ op: 'move', id: 'stones_w', at: [-12.2, 0, 0] }, { op: 'set', id: 'stones_w', params: { count: 4, spacing: 2.2, curve: 0 } }, { op: 'note', text: '검사: 다리에서 떨어지면 징검돌에 걸림 → 두 다리 사이 서쪽으로 옮기고 4개로', parts: ['stones_w'] }], render: ['hero'], select: 'stones_w' }, 'stones_moved');
  await call('scene_render', { views: ['top', 'play'] }, 'stones_views');
  const chk = await call('scene_check', {});
  const bake = await call('scene_bake', {});
  fs.writeFileSync(path.join(OUT, 'parts.json'), JSON.stringify({ date: new Date().toISOString(), draftRejected: /거절/.test(r1), accepted: /steppingStones\.js: 통과/.test(r2), firstCheck: chk0.split(NL)[0], checks: chk.split(NL)[0], bake: bake.split(NL).slice(0, 5), steps: log }, null, 2));
} finally {
  fs.rmSync(DRAFT, { force: true });
  await mcp.close();
  srv.kill();
  fs.rmSync('exports/caldera_m10', { recursive: true, force: true });
}
