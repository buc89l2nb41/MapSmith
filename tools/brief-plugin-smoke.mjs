// Brief flow through the MakerHub plugin (stdio, no ports), the way an agent in the MakerHub window would use it:
// brief_start -> brief_answer -> scene_patch(brief, views) -> brief_confirm concept -> scene_render(brief) -> brief_confirm bake
// -> scene_bake(brief) -> brief_next (done). Outputs go to a temporary folder that is removed afterwards.
//   node tools/brief-plugin-smoke.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-brief-'));
const c = new Client({ name: 'brief-plugin', version: '1' });
await c.connect(new StdioClientTransport({ command: process.execPath, args: ['makerhub/server.ts'], env: { ...process.env, HUB_OUTPUT_DIR: OUT }, stderr: 'ignore' }));
let n = 0, fails = 0;
const ok = (cond, m) => { n++; if (!cond) fails++; console.log(`  ${cond ? '통과' : '실패'}: ${m}`); };
const call = async (name, args) => {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
  const res = r.structuredContent || {};
  const dir = res.job ? path.join(OUT, res.job) : null;
  const guide = dir && fs.existsSync(path.join(dir, 'guide.txt')) ? fs.readFileSync(path.join(dir, 'guide.txt'), 'utf8') : '';
  return { r, res, dir, guide };
};
const t0 = performance.now();
try {
  const NAME = 'plugin_brief';
  let x = await call('brief_start', { name: NAME });
  ok(x.res.status === 'done' && /① 컨셉 듣기/.test(x.guide), '시작: guide.txt가 ① 컨셉 듣기');
  x = await call('brief_answer', { name: NAME, profile: 'bonkfire', answers: { game: '4인 파티 게임', place: '다리가 있는 화산', play: '밀려서 떨어지면 짐', structures: '둘이 나란히 설 다리', style: '3단 툰 + 외곽선' } });
  ok(/② 블록아웃/.test(x.guide), '답 + 프로필 → ② 블록아웃');
  const scene = (/지금 장면 파일: (.+)/.exec(x.guide) || [])[1]?.trim();
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const ops = [...Object.entries(cal.assets).map(([id, a]) => ({ op: 'asset', id, gen: a.gen, params: a.params })), ...cal.parts.map((p) => ({ op: 'add', part: p.part, id: p.id, params: p.params, at: p.at, yaw: p.yaw }))];
  x = await call('scene_patch', { brief: NAME, file: scene, ops, views: ['hero', 'top'] });
  ok(x.res.status === 'done' && x.res.files.some((f) => f.endsWith('view_top.jpg')), `블록아웃 장면 + hero·top 그림 (${x.res.files.length}개 파일)`);
  x = await call('brief_confirm', { name: NAME, gate: 'concept', quote: '아주 좋아' });
  ok(x.res.status === 'done' && /③ 장면 다듬기/.test(x.guide), '확정 A "아주 좋아" → ③');
  x = await call('brief_confirm', { name: NAME, gate: 'bake', quote: '' });
  ok(x.res.status === 'failed' && x.res.error?.code === 'bad_input', `사람 말 없는 확정 B는 거절 (${x.res.error?.message?.slice(0, 50)})`);
  x = await call('brief_next', { name: NAME });
  const cur = (/지금 장면 파일: (.+)/.exec(x.guide) || [])[1]?.trim();
  x = await call('scene_render', { brief: NAME, file: cur, views: ['hero'] });
  x = await call('brief_confirm', { name: NAME, gate: 'bake', quote: '구워 줘' });
  ok(x.res.status === 'done' && /④ 굽기/.test(x.guide), '그림 보여 준 뒤 확정 B "구워 줘" → ④');
  x = await call('scene_bake', { brief: NAME, file: cur });
  ok(x.res.status === 'done' && x.res.files.includes('bundle.json'), '굽기 → bundle.json');
  x = await call('brief_next', { name: NAME });
  const head = x.guide.split(String.fromCharCode(10)).find((l) => l.startsWith('브리프 ')) || '';
  ok(/· 끝/.test(head), `콜리전 통과 → 끝 (${head})`);
} finally {
  console.log(`${n - fails}/${n} 통과 · ${Math.round(performance.now() - t0)} ms`);
  await c.close();
  fs.rmSync(OUT, { recursive: true, force: true });
  process.exitCode = fails ? 1 : 0;
}
