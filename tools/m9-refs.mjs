// M9: blockout from reference images through the real MCP tools (own editor server on 5199).
// Inputs: tools/fixtures/sketch_volcano.png (top-down sketch, test input made by tools/make-sketch-fixture.mjs)
//         concepts/caldera/caldera_hero.png (the code-drawn concept picture from the start of the caldera conversation)
//   node tools/m9-refs.mjs  -> media/m9/*.png, media/m9/refs.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5199, OUT = 'media/m9', NAME = 'volcano_ref', NL = String.fromCharCode(10);
fs.mkdirSync(OUT, { recursive: true });
const clean = () => { for (const f of [`scenes/${NAME}.brief.json`, `scenes/${NAME}.scene.json`]) fs.rmSync(f, { force: true }); fs.rmSync(`scenes/refs/${NAME}`, { recursive: true, force: true }); };
clean();
const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('http') && ok()));
const mcp = new Client({ name: 'm9', version: '1' });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env, MAPSMITH_PORT: String(PORT) }, stderr: 'ignore' }));
const log = [];
async function call(name, args, save) {
  const t = performance.now();
  const r = await mcp.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
  const ms = Math.round(performance.now() - t);
  const txt = r.content.filter((c) => c.type === 'text').map((c) => c.text).join(NL);
  r.content.filter((c) => c.type === 'image').forEach((im, k) => save && fs.writeFileSync(path.join(OUT, `${save}${k ? '_' + k : ''}.${im.mimeType === 'image/png' ? 'png' : 'jpg'}`), Buffer.from(im.data, 'base64')));
  if (r.isError) throw new Error(`${name}: ${txt}`);
  log.push({ name, args: JSON.stringify(args).slice(0, 300), ms, out: txt.split(NL).slice(0, 8) });
  console.log(`- ${name} ${ms} ms: ${txt.split(NL)[0].slice(0, 200)}`);
  return txt;
}
try {
  await call('brief_start', { name: NAME });
  await call('brief_answer', { profile: 'bonkfire', answers: { game: '4인 파티 게임, 서로 밀쳐 떨어뜨리기', place: '화산, 다리 하나로 건너는 분화구', play: '밀려 떨어지면 짐. 곶 셋', structures: '용암을 가로지르는 다리 하나', style: '3단 툰 + 외곽선' } });
  await call('ref_add', { file: 'tools/fixtures/sketch_volcano.png', kind: 'topdown', note: '위에서 본 스케치, 너비 100 m' });
  await call('ref_add', { file: 'concepts/caldera/caldera_hero.png', kind: 'perspective', note: '컨셉 그림 (분위기·색)' });
  fs.copyFileSync('tools/fixtures/sketch_volcano.png', path.join(OUT, 'input_sketch.png'));
  fs.copyFileSync('concepts/caldera/caldera_hero.png', path.join(OUT, 'input_view.png'));
  const lay = await call('ref_layout', { ref: 'ref1', sizeM: 100, treeGen: 'charredTree' });
  const ops = JSON.parse(/제안 ops \(\d+개\): (.+)/.exec(lay)[1]);
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const views = Object.entries(cal.views).map(([n, v]) => ({ op: 'view', name: n, ...v }));
  await call('scene_patch', { ops: [...views, ...ops, { op: 'note', text: '스케치(ref1)에서 잰 위치·크기로 블록아웃' }], render: ['top'] }, 'blockout_top');
  await call('brief_answer', { sheet: { fromRefs: 'ref1 스케치(배치·크기), ref2 컨셉 그림(분위기·색)', layout: '가운데 용암, 서→동 다리 하나, 곶 셋(남·남서·북서쪽)', scale: '림 지름 약 48 m', mood: '노을빛 하늘, 붉은 용암, 어두운 절벽', colours: '주황 하늘, 진한 갈색 림', elements: [{ what: '용암 호수', part: 'lava', where: '가운데', size: '반지름 약 11 m' }, { what: '다리', part: 'bridge', where: '서→동', size: '약 41 m × 3.6 m' }, { what: '곶', part: 'ledge', where: '90°, 210°, 330°', size: '약 7 m × 3.6 m' }, { what: '나무', part: 'charTrees', where: '림 바깥 31~46 m', size: '30그루' }] } });
  await call('scene_render', { views: ['hero', 'top'] }, 'blockout');
  await call('scene_sketch', { sizeM: 100 }, 'scene_sketch');
  await call('ref_compare', { ref: 'ref1', sizeM: 100 }, 'compare_sketch');
  await call('ref_compare', { ref: 'ref2', view: 'hero' }, 'compare_view_before');
  const pal = await call('ref_palette', { ref: 'ref2' }, 'palette');
  // take the suggested colour for materials that cover ≥ 2% of the view and differ clearly (ΔE > 10); glow stays as it is
  const take = {};
  for (const line of pal.split(NL)) { const m = /^- (\w+)\((toon|glow)\) 화면 (\d+)% · 그려진 #\w+ → 참고 #\w+ \(ΔE ([\d.]+)\) · 바탕색 #\w+ → (#\w+)/.exec(line); if (m && m[2] === 'toon' && Number(m[3]) >= 2 && Number(m[4]) > 10) take[m[1]] = m[5]; }
  if (Object.keys(take).length) await call('scene_patch', { ops: [{ op: 'palette', colors: take }, { op: 'note', text: `컨셉 그림(ref2) 색으로: ${Object.entries(take).map(([k, v]) => `${k} ${v}`).join(', ')}` }] });
  await call('ref_compare', { ref: 'ref2', view: 'hero' }, 'compare_view_after');
  await call('brief_next', {});
  fs.writeFileSync(path.join(OUT, 'refs.json'), JSON.stringify({ date: new Date().toISOString(), took: take, steps: log }, null, 2));
} finally {
  await mcp.close();
  srv.kill();
  clean();
}
