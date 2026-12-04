// "내 맵" check in a real browser, on a temporary copy of this folder (the person's own maps are not touched).
//   node tools/m12-maps.mjs   -> media/m12/*.png
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5203, base = `http://127.0.0.1:${PORT}`, OUT = 'media/m12';
fs.mkdirSync(OUT, { recursive: true });
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) fails++; console.log(`  ${c ? '통과' : '실패'}: ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-maps-')), at = (f) => path.join(root, f);
for (const d of ['server', 'src', 'profiles', 'package.json', 'assets', 'parts', 'makerhub', 'makerhub-plugin.json']) fs.cpSync(d, at(d), { recursive: true, filter: (f) => !path.basename(f).startsWith('ask_') });
fs.symlinkSync(path.resolve('node_modules'), at('node_modules'), 'junction');
fs.mkdirSync(at('scenes'));
fs.copyFileSync('scenes/caldera.scene.json', at('scenes/caldera.scene.json'));
// a map with its own shape, as "여기 없는 것 만들기" leaves it
const stones = fs.readFileSync('parts/gen/steppingStones.js', 'utf8').replace(/name: '\w+'/, "name: 'ask1Stones'");
fs.writeFileSync(at('parts/gen/ask_my_map_1_Stones.js'), stones);
fs.writeFileSync(at('assets/gen/ask_my_map_1_Crystal.js'), fs.readFileSync('assets/gen/lavaCrystal.js', 'utf8').replace(/name: '\w+'/, "name: 'ask1Crystal'"));
const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
const write = (name, s) => fs.writeFileSync(at(`scenes/${name}.scene.json`), JSON.stringify(s));
const read = (name) => JSON.parse(fs.readFileSync(at(`scenes/${name}.scene.json`), 'utf8'));
write('my_map_1', { ...cal, name: 'my_map_1', title: '징검다리 맵', assets: { ...cal.assets, crystal: { gen: 'ask1Crystal', params: {} } }, parts: [...cal.parts, { id: 'crystals', part: 'scatter', params: { asset: 'crystal', count: 12, rMin: 24, rMax: 34 }, at: [0, 0, 0] }, { id: 'stones', part: 'ask1Stones', params: {}, at: [0, 0, 0] }] });

// two game folders; the second one already uses the folder name mapsmith for something else
const games = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-games-')), G = path.join(games, 'TestGame'), G2 = path.join(games, 'Other');
for (const g of [G, G2]) { fs.mkdirSync(g); fs.writeFileSync(path.join(g, 'package.json'), '{}'); }
fs.mkdirSync(path.join(G2, 'mapsmith')); fs.writeFileSync(path.join(G2, 'mapsmith', 'mine.txt'), 'mine');

const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '1' } });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('http') && r()));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  pg.on('pageerror', (e) => { fails++; console.log('  실패: 화면 오류', e.message); });
  const ready = () => pg.waitForFunction(() => Number(document.body.dataset.ready) > 0);
  const card = (name) => pg.locator(`.card[data-name="${name}"]`);
  const state = () => pg.evaluate(() => ({ path: location.pathname, name: window.mapsmithScene.S.scene.name, parts: window.mapsmithScene.S.scene.parts.map((p) => p.part), cam: window.mapsmithScene.view.camera.position.toArray().map((v) => +v.toFixed(2)) }));

  await pg.goto(base);
  await card('my_map_1').waitFor();
  ok(await card('caldera').locator('[data-a=delete]').count() === 0, '기본 맵에는 지우기가 없음');
  const pic = await (await fetch(`${base}/api/maps/picture/my_map_1`)).arrayBuffer();
  ok(pic.byteLength > 10000, `맵 그림 (${Math.round(pic.byteLength / 1024)} KB)`);

  // an example stays as it is; a change continues in a copy with its own address
  const before = fs.readFileSync(at('scenes/caldera.scene.json'), 'utf8');
  await card('caldera').locator('a').click(); await ready(); await sleep(500);
  ok((await state()).path === '/map/caldera' && !fs.existsSync(at('scenes/my_map_2.scene.json')), '열어 보기만 하면 복사본이 생기지 않음');
  await pg.evaluate(() => { const v = window.mapsmithScene.view.camera; v.position.x += 5; });
  await sleep(300);
  const cam = (await state()).cam;
  const width = cal.parts.find((p) => p.id === 'bridge_ne').params.width;
  await pg.evaluate((w) => window.mapsmithScene.apply([{ op: 'set', id: 'bridge_ne', params: { width: w } }]), width + 0.4);
  await sleep(700);
  let s = await state();
  const w2 = () => read('my_map_2').parts.find((p) => p.id === 'bridge_ne').params.width;
  ok(s.name === 'my_map_2' && s.path === '/map/my_map_2' && Math.abs(w2() - width - 0.4) < 0.01, '기본 맵을 고치면 복사본에 저절로 저장되고 주소가 바뀜');
  ok(fs.readFileSync(at('scenes/caldera.scene.json'), 'utf8') === before, '기본 맵 파일은 그대로');
  ok(Math.abs(s.cam[0] - cam[0]) < 0.1, '고치는 동안 보는 각도는 그대로');
  await pg.evaluate(() => window.mapsmithScene.apply([{ op: 'look', values: { sun: 1 } }])); await sleep(500);
  ok(read('my_map_2').look?.sun === 1, '화면 효과도 저절로 저장됨');
  for (let k = 0; k < 3; k++) await fetch(`${base}/api/scene/undo`, { method: 'POST', body: '{}' });
  await sleep(400);
  s = await state();
  ok(s.name === 'my_map_2' && Math.abs(w2() - width) < 0.01, '되돌리기는 그 맵 안에서만 움직임');
  await pg.screenshot({ path: `${OUT}/editor.png` });
  // a late change from a page that still shows another map must not land in the open one
  const late = await fetch(`${base}/api/scene`, { method: 'POST', body: JSON.stringify({ source: 'editor', scene: read('my_map_1') }) });
  ok(late.status === 409 && read('my_map_2').parts.length === cal.parts.length, '다른 맵 화면에서 늦게 온 변경은 받지 않음');

  // copy: the copy has its own shape file
  await pg.click('#home'); await card('my_map_1').waitFor();
  await card('my_map_1').locator('[data-a=copy]').click(); await pg.click('#saveGo'); await card('my_map_3').waitFor();
  const part3 = read('my_map_3').parts.find((p) => p.id === 'stones').part, file3 = at('parts/gen/ask_my_map_3_Stones.js');
  ok(part3 === 'ask3Stones' && fs.existsSync(file3), `복사한 맵은 자기 모양 파일을 가짐 (${part3})`);
  await card('my_map_3').locator('a').click(); await ready(); await sleep(500);
  const shape = () => pg.evaluate(() => window.mapsmithScene.S.built.pieces.map((p) => `${p.partId} ${p.mat} ${p.pos.length} ${p.pos.reduce((a, v, i) => a + v * ((i % 7) + 1), 0).toFixed(3)}`).join('|'));
  const copyShape = await shape();
  await pg.goto(`${base}/map/my_map_1`); await ready(); await sleep(400);
  ok(copyShape.includes('crystals') && copyShape.includes('stones') && copyShape === await shape(), '복사한 맵은 흩뿌린 물체까지 똑같은 모양');
  // same name from another file is refused, so one map cannot replace another map's shape
  fs.writeFileSync(at('parts/gen/ask_my_map_2_Bad.js'), stones);
  const rep = await (await fetch(`${base}/api/parts/reload`, { method: 'POST', body: '{}' })).json();
  ok(rep.report.find((r) => r.file === 'ask_my_map_2_Bad.js')?.ok === false, '다른 맵이 쓰는 모양 이름은 거절');
  fs.rmSync(at('parts/gen/ask_my_map_2_Bad.js'));

  // rename, delete (the open map too), bring back
  await pg.click('#home'); await card('my_map_3').waitFor();
  pg.once('dialog', (d) => d.accept('넓은 징검다리'));
  await card('my_map_3').locator('[data-a=rename]').click(); await sleep(500);
  ok(read('my_map_3').title === '넓은 징검다리' && (await card('my_map_3').innerText()).includes('넓은 징검다리'), '이름 바꾸기');
  await pg.waitForLoadState('networkidle'); await pg.screenshot({ path: `${OUT}/maps.png` });
  await card('my_map_3').locator('[data-a=delete]').click(); await pg.locator('#undo:not([hidden])').waitFor(); await sleep(800);
  ok(await card('my_map_3').count() === 0 && !fs.existsSync(at('scenes/my_map_3.scene.json')), '지우기 (열려 있던 맵)');
  await pg.locator('#undo button').click(); await card('my_map_3').waitFor();
  ok(read('my_map_3').title === '넓은 징검다리', '되살리기');
  const bad = await fetch(`${base}/api/maps/delete`, { method: 'POST', headers: { origin: 'http://evil.test' }, body: JSON.stringify({ name: 'my_map_1' }) });
  ok(bad.status === 403 && fs.existsSync(at('scenes/my_map_1.scene.json')), '다른 사이트에서 온 지우기는 거절');

  // every map opens at its own address, also after a reload
  await pg.goto(`${base}/map/my_map_1`); await ready(); await sleep(400);
  await pg.reload(); await ready(); await sleep(400);
  s = await state();
  ok(s.name === 'my_map_1' && s.path === '/map/my_map_1' && s.parts.includes('ask1Stones'), '맵 주소로 바로 열기, 새로 고쳐도 같은 맵');
  const ph = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await ph.goto(base); await ph.locator('.card').first().waitFor(); await ph.waitForLoadState('networkidle'); await ph.screenshot({ path: `${OUT}/maps_phone.png` });
  ok(await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '휴대폰 폭에 맞음');

  // ---------- a map in another folder ----------
  const post = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
  const list = () => fetch(`${base}/api/maps`).then((r) => r.json());
  const pieces = () => pg.evaluate(() => window.mapsmithScene.S.built.pieces.map((p) => `${p.partId} ${p.mat} ${p.pos.length} ${p.pos.reduce((a, v, i) => a + v * ((i % 7) + 1), 0).toFixed(3)}`).join('|'));
  const was = await pieces();
  await pg.goto(base); await card('my_map_1').waitFor();
  await card('my_map_1').locator('[data-a=copy]').click();
  await pg.fill('#saveName', '징검다리 맵'); await pg.fill('#saveDir', path.join(games, 'nothing')); await pg.click('#saveGo'); await pg.waitForFunction(() => document.querySelector('#saveMsg').textContent);
  ok(await pg.locator('#saveAs').isVisible(), '없는 폴더면 이유를 보여 주고 창이 그대로 있음');
  await pg.fill('#saveDir', G); await pg.screenshot({ path: `${OUT}/save_as.png` });
  await pg.click('#saveGo'); await card('testgame_1').waitFor();
  const dir = path.join(G, 'mapsmith', '징검다리_맵'), gfile = path.join(dir, 'testgame_1.scene.json'), gread = () => JSON.parse(fs.readFileSync(gfile, 'utf8'));
  ok(fs.existsSync(gfile) && fs.existsSync(path.join(dir, 'parts', 'ask_testgame_1_Stones.js')) && fs.existsSync(path.join(dir, 'assets', 'ask_testgame_1_Crystal.js')), '다른 이름으로 저장: 맵과 새로 만든 모양이 고른 폴더에 저장됨');
  ok(await card('my_map_1').count() === 1 && fs.existsSync(at('scenes/my_map_1.scene.json')), '원래 맵은 그대로');
  await card('testgame_1').locator('a').click(); await ready(); await sleep(500);
  ok((await state()).path === '/map/testgame_1' && await pieces() === was, '저장한 맵도 똑같은 모양');
  const bw = () => gread().parts.find((p) => p.id === 'bridge_ne').params.width;
  await pg.evaluate(() => window.mapsmithScene.apply([{ op: 'set', id: 'bridge_ne', params: { width: 2.4 } }])); await sleep(600);
  ok(Math.abs(bw() - 2.4) < 0.01 && !fs.existsSync(at('scenes/testgame_1.scene.json')), '고치면 게임 폴더에 저절로 저장됨');
  const f2 = path.join(G2, 'mapsmith'), taken = await post('/api/maps/connect', { dir: G2 });
  ok(taken.code === 'taken' && fs.readdirSync(f2).join() === 'mine.txt', '다른 용도로 쓰는 mapsmith 폴더에는 쓰지 않고 물어봄');
  const c2 = await post('/api/maps/connect', { dir: G2, folder: 'mapsmith_maps' });
  ok(c2.game === 'other' && fs.existsSync(path.join(G2, 'mapsmith_maps', 'mapsmith.json')), '정해 준 다른 폴더 이름으로 연결');
  ok((await post('/api/maps/connect', { dir: root })).error, 'MapSmith 폴더 안은 거절');
  const twin = (await post('/api/maps/copy', { name: 'testgame_1' })).name;
  await post('/api/maps/rename', { name: twin, title: '징검다리 맵' });
  ok(twin === 'testgame_2' && (await list()).maps.find((m) => m.name === twin).file.startsWith(path.join(G, 'mapsmith')), '게임 맵을 복사하면 같은 게임에 저장');
  await post('/api/maps/delete', { name: twin });
  const gone = !(await list()).maps.some((m) => m.name === twin);
  await post('/api/maps/restore', { name: twin });
  ok(gone && (await list()).maps.some((m) => m.name === twin), '게임 맵 지우기, 되살리기');
  // a game folder copied from another PC brings its shapes along
  fs.rmSync(at('parts/gen/ask_testgame_1_Stones.js'));
  await post('/api/maps/disconnect', { game: 'testgame' });
  ok(fs.existsSync(gfile) && !(await list()).maps.some((m) => m.name === 'testgame_1'), '연결을 끊어도 맵 파일은 게임에 남음');
  await post('/api/maps/connect', { dir: G });
  ok(fs.existsSync(at('parts/gen/ask_testgame_1_Stones.js')), '다시 연결하면 맵과 모양이 돌아옴');

  // ---------- MakerHub plugin ----------
  await pg.goto(`${base}/map/testgame_1`); await ready(); await sleep(1500);
  const hub = new Client({ name: 'm12', version: '1' });
  await hub.connect(new StdioClientTransport({ command: process.execPath, args: ['makerhub/server.ts'], cwd: root, stderr: 'inherit', env: { ...process.env, MAPSMITH_EDITOR_URL: base, HUB_OUTPUT_DIR: at('outputs/makerhub') } }));
  const call = async (name, args) => {
    const r = await hub.callTool({ name, arguments: args }), s = r.structuredContent;
    const out = (f) => { const d = path.join(at('outputs/makerhub'), String(s.jobId ?? s.id ?? s.job ?? ''), f); return JSON.parse(fs.readFileSync(d, 'utf8')); };
    return { err: r.isError || s?.status === 'failed' || s?.status === 'error', s, out };
  };
  let r = await call('map_list', {});
  if (process.env.M12_DEBUG) console.log(JSON.stringify(r.s));
  ok(r.out('maps.json').maps.some((m) => m.file === 'map:testgame_1' && m.game === G), 'MakerHub: 내 맵 목록에 게임과 함께 나옴');
  r = await call('scene_patch', { file: 'map:testgame_1', ops: [{ op: 'set', id: 'bridge_ne', params: { width: 4 } }] });
  await sleep(2500);
  const shown = await pg.evaluate(() => window.mapsmithScene.S.scene.parts.find((p) => p.id === 'bridge_ne').params.width);
  ok(!r.err && bw() === 4 && shown === 4, 'MakerHub: 고치면 그 맵이 바로 바뀌고 열린 화면에도 보임');
  await call('map_undo', { map: 'map:testgame_1' }); await sleep(2000);
  ok(Math.abs(bw() - 2.4) < 0.01, 'MakerHub: 되돌리기');
  r = await call('map_new', { title: '새 들판', project: G });
  const made = r.out('map.json');
  ok(made.savedTo.startsWith(path.join(G, 'mapsmith', '새_들판')), 'MakerHub: 새 맵이 그 게임 폴더에 생김');
  r = await call('scene_edit', { file: 'map:testgame_1' });
  ok(!r.err && (await fetch(`${base}/api/scene`).then((x) => x.json())).scene.name === 'testgame_1', 'MakerHub: 손으로 고치기가 그 맵을 그대로 엶');
  const cald = fs.readFileSync(at('scenes/caldera.scene.json'), 'utf8');
  r = await call('scene_patch', { file: 'map:caldera', project: G, ops: [{ op: 'set', id: 'bridge_ne', params: { width: 4 } }] });
  const ch = r.out('changes.json');
  ok(ch.copiedFrom === 'caldera' && /^map:testgame_/.test(ch.map) && fs.readFileSync(at('scenes/caldera.scene.json'), 'utf8') === cald, 'MakerHub: 기본 맵은 그대로, 게임에 복사본');
  r = await call('scene_bake', { file: 'map:testgame_1' });
  ok(!r.err && fs.existsSync(path.join(dir, 'bake', 'bundle.json')), 'MakerHub: 구운 파일이 게임 폴더에도 있음');
  r = await call('map_move', { map: 'map:my_map_1', project: G });
  ok(!r.err && r.out('map.json').savedTo.startsWith(G) && !fs.existsSync(at('scenes/my_map_1.scene.json')) && fs.existsSync(at('scenes/trash/my_map_1.scene.json')), 'MakerHub: 맵을 프로젝트 폴더로 옮기기 (예전 파일은 휴지통)');
  await hub.close();
  ok(fs.readdirSync(G).sort().join() === 'mapsmith,package.json' && fs.readFileSync(path.join(G, 'package.json'), 'utf8') === '{}', '게임의 다른 파일은 그대로');
} catch (e) { fails++; console.log('  실패:', e.stack); }
await browser.close();
srv.kill();
await sleep(1500);
try { fs.rmSync(games, { recursive: true, force: true }); fs.unlinkSync(at('node_modules')); fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(`\n${n - fails}/${n} 통과`);
process.exitCode = fails ? 1 : 0;
