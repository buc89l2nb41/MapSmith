// Brief flow end to end against a temporary editor server (5197): start -> answers -> blockout (parts + pictures)
// -> confirm A (refused without pictures, then accepted) -> refine -> confirm B -> bake -> done. Cleans up its files.
//   node tools/brief-smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 5197, BASE = `http://127.0.0.1:${PORT}`, NAME = 'brieftest';
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const get = (p) => fetch(BASE + p).then((r) => r.json());
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) fails++; console.log(`  ${c ? '통과' : '실패'}: ${m}`); };
const t0 = performance.now();
try {
  let r = await post('/api/brief/start', { name: NAME });
  ok(r.brief.stage === 'concept' && r.guide.ask.length >= 5, `시작: ① 컨셉 듣기, 물어볼 것 ${r.guide.ask.length}개`);
  r = await post('/api/brief/answer', { answers: { game: '통나무끼리 밀치는 4인 파티 게임, 3인칭', place: '다리가 있는 화산 칼데라' } });
  ok(r.brief.stage === 'concept', '필수 답이 덜 오면 ①에 머묾');
  r = await post('/api/brief/answer', { answers: { play: '밀려서 떨어지면 짐. 림 바깥 절벽과 곶', structures: '둘이 나란히 설 수 있는 다리 둘', style: '3단 툰 + 외곽선', avoid: '다리 난간' }, profile: 'bonkfire' });
  ok(r.brief.stage === 'blockout' && r.moved.length === 1, `필수 답 + 프로필이 오면 ②로 저절로 넘어감 (${r.moved.join(',')})`);
  r = await post('/api/brief/confirm', { gate: 'concept', quote: '좋아' });
  ok(r.status === 400 && /걷는 면|그림/.test(r.error), `부품·그림 없이 확정 A는 거절: ${r.error?.slice(0, 60)}`);
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const ops = cal.parts.map((p) => ({ op: 'add', part: p.part, id: p.id, params: p.params, at: p.at, yaw: p.yaw }));
  for (const [id, a] of Object.entries(cal.assets)) ops.unshift({ op: 'asset', id, gen: a.gen, params: a.params });
  const pr = await post('/api/scene/patch', { ops });
  ok(pr.changes.length > 10, `부품으로 블록아웃 (${pr.changes.length}개 바뀜, 해시 ${pr.hash})`);
  r = await post('/api/brief/confirm', { gate: 'concept', quote: '좋아' });
  ok(r.status === 400 && /그림/.test(r.error), '그림을 안 보여 주면 확정 A 거절');
  await post('/api/scene/render', { views: ['hero', 'top'] });
  r = await post('/api/brief/confirm', { gate: 'concept', quote: '' });
  ok(r.status === 400 && /사람이 한 말/.test(r.error), '사람 말 없이 확정 A 거절');
  r = await post('/api/brief/confirm', { gate: 'concept', quote: '아주 좋아' });
  ok(r.status === 200 && r.brief.stage === 'refine' && r.brief.gates.concept.quote === '아주 좋아', `확정 A: "아주 좋아" → ③ (${r.message})`);
  await post('/api/scene/patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { width: 2.4 } }] });
  r = await get('/api/brief');
  ok(r.guide.gate.ready === false && r.guide.gate.missing.some((m) => /검사 실패/.test(m)), `검사 실패면 확정 B 준비 안 됨 (${r.guide.gate.missing[0]})`);
  await post('/api/scene/patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { width: 3.3 } }] });
  r = await get('/api/brief');
  ok(r.guide.gate.missing.some((m) => /hero/.test(m)), '새 장면(3.3 m)은 그림을 다시 보여 줘야 함 (해시가 바뀌면 전에 본 그림은 안 셈)');
  await post('/api/scene/render', { views: ['hero'] });
  r = await post('/api/brief/confirm', { gate: 'bake', quote: '구워 줘' });
  ok(r.status === 200 && r.brief.stage === 'bake', '확정 B: "구워 줘" → ④');
  const bk = await post('/api/scene/bake', {});
  r = await get('/api/brief');
  ok(r.brief.stage === 'done' && r.brief.baked.pass, `굽기 뒤 콜리전 통과 → 끝 (${bk.dir})`);
  r = await post('/api/brief/reopen', { reason: '나무 더' });
  ok(r.status === 200 && r.brief.stage === 'refine' && !r.brief.gates.bake, '다시 열면 ③, 확정 B는 지워짐');
  const b = JSON.parse(fs.readFileSync(`scenes/${NAME}.brief.json`, 'utf8'));
  ok(b.history.length >= 6 && b.history.some((h) => h.quote === '아주 좋아'), `브리프 파일에 단계 기록 ${b.history.length}개, 사람 말 그대로`);
} finally {
  console.log(`${n - fails}/${n} 통과 · ${Math.round(performance.now() - t0)} ms`);
  srv.kill();
  for (const f of [`scenes/${NAME}.brief.json`, `scenes/${NAME}.scene.json`]) fs.rmSync(f, { force: true });
  fs.rmSync(path.join('exports', NAME), { recursive: true, force: true });
  process.exitCode = fails ? 1 : 0;
}
