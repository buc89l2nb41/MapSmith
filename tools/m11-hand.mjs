// M11: hand editing in the scene editor, the way MakerHub (PC and phone) uses it.
// own editor server on 5202 + the MakerHub plugin (stdio) with its output folder inside this folder:
// 1) plugin scene_edit opens a copy of the caldera in the editor and gives the address
// 2) desktop browser: pick one rock, drag it, turn a part, delete a burnt tree, [저장] -> the copy gets the edits
// 3) plugin scene_bake on that file: instances follow the hand edits
// 4) phone browser (375x812, touch): tap a rock, the sheet shows it, delete it with the toolbar button
//   node tools/m11-hand.mjs  -> media/m11/*.png, media/m11/hand.json
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 5202, OUT = 'media/m11', HUB_OUT = path.resolve('outputs', `m11-${Date.now()}`);
fs.mkdirSync(OUT, { recursive: true });
let n = 0, fails = 0;
const ok = (cond, m) => { n++; if (!cond) fails++; console.log(`  ${cond ? '통과' : '실패'}: ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = { date: new Date().toISOString(), steps: [] };

const srv = spawn(process.execPath, ['server/server.mjs', '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MAPSMITH_AGENT_FILES: '0' } });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('http') && r()));
const hub = new Client({ name: 'm11', version: '1' });
await hub.connect(new StdioClientTransport({ command: process.execPath, args: ['makerhub/server.ts'], env: { ...process.env, HUB_OUTPUT_DIR: HUB_OUT, MAPSMITH_EDITOR_URL: `http://127.0.0.1:${PORT}` }, stderr: 'ignore' }));
const call = async (name, args) => {
  const t = performance.now();
  const r = await hub.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
  const res = r.structuredContent || {};
  log.steps.push({ tool: name, ms: Math.round(performance.now() - t), status: res.status });
  return { res, dir: res.job ? path.join(HUB_OUT, res.job) : null };
};
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const local = (u) => u.replace('127.0.0.1', '127.0.0.1'); // the address the plugin gives is the one a person clicks
// screen point of a world position
const screenOf = (page, p) => page.evaluate((p) => {
  const m = window.mapsmithScene, v = m.view.camera, r = m.view.renderer.domElement.getBoundingClientRect();
  const q = new (m.view.camera.position.constructor)(...p).project(v);
  return [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height];
}, p);
// camera looking at pos from above and a little from the side (so nothing stands between)
const look = (page, pos, d = 10, h = 1.6) => page.evaluate(([p, d, h]) => { const m = window.mapsmithScene; m.controls.target.set(p[0], p[1] + 0.5, p[2]); m.view.camera.position.set(p[0] + d * 0.35, p[1] + d * h, p[2] + d * 0.35); m.controls.update(); }, [pos, d, h]);
const ready = (page, v) => page.waitForFunction((v) => Number(document.body.dataset.ready) > v, v, { timeout: 20000 });
const ver = (page) => page.evaluate(() => Number(document.body.dataset.ready));

try {
  // 1) the agent opens the scene for hand editing
  let x = await call('scene_edit', { file: 'scenes/caldera.scene.json' });
  const edit = fs.readFileSync(path.join(x.dir, 'edit.txt'), 'utf8');
  const url = (/에디터 주소: (\S+)/.exec(edit) || [])[1], file = (/고칠 파일: (\S+)/.exec(edit) || [])[1];
  ok(x.res.status === 'done' && url && file.startsWith('outputs/'), `scene_edit: 주소 ${url ? '있음' : '없음'}, 고칠 파일은 결과 폴더의 복사본 (${file})`);
  const orig = fs.readFileSync('scenes/caldera.scene.json', 'utf8');

  // 2) desktop
  const pc = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await pc.goto(local(url));
  await pc.waitForFunction(() => Number(document.body.dataset.ready) > 0);
  await sleep(800);
  const objs = await pc.evaluate(() => window.mapsmithScene.S.built.objects);
  // a rock with no other rock close by (some generated rocks overlap)
  const lonely = (list) => list.find((o) => list.every((q) => q === o || Math.hypot(q.pos[0] - o.pos[0], q.pos[2] - o.pos[2]) > 4));
  const rock = lonely(objs.rim_rocks), tree = objs.burnt_trees[5];
  await look(pc, rock.pos, 9); await sleep(300);
  // a real click on the rock
  let t = performance.now();
  const [cx, cy] = await screenOf(pc, [rock.pos[0], rock.pos[1] + 0.6 * rock.s, rock.pos[2]]);
  await pc.mouse.click(cx, cy); await sleep(150);
  const picked = await pc.evaluate(() => window.mapsmithScene.S.obj);
  // in-page timings: one pick (ray + object number) and one rebuild after a hand edit
  log.pickMs = await pc.evaluate(([x, y]) => { const m = window.mapsmithScene, r = m.view.renderer.domElement.getBoundingClientRect(); const t = performance.now(); for (let i = 0; i < 20; i++) m.view.pickHit(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1); return +((performance.now() - t) / 20).toFixed(1); }, [cx, cy]);
  ok(picked?.partId === 'rim_rocks' && picked.k === rock.k, `바위를 눌러 고름: ${JSON.stringify(picked)}`);
  await pc.screenshot({ path: path.join(OUT, 'pc_pick.png') });
  // a real drag on the gizmo's X arrow (its handle is found by moving the pointer along +X until the gizmo highlights an axis)
  const base = await screenOf(pc, rock.pos);
  let grab = null;
  for (let s = 0.3; s <= 2.5 && !grab; s += 0.1) {
    const [hx, hy] = await screenOf(pc, [rock.pos[0] + s, rock.pos[1], rock.pos[2]]);
    await pc.mouse.move(hx, hy); await sleep(30);
    const axis = await pc.evaluate(() => window.mapsmithScene.gizmo.axis);
    if (axis === 'X') grab = [hx, hy];
  }
  ok(!!grab, '옮기기 화살표(X)를 찾음');
  const v0 = await ver(pc);
  t = performance.now();
  await pc.mouse.down(); await pc.mouse.move(grab[0] + 60, grab[1] + 4, { steps: 8 }); await pc.mouse.move(grab[0] + 140, grab[1] + 8, { steps: 8 }); await pc.mouse.up();
  await ready(pc, v0);
  log.dragToRebuiltMs = Math.round(performance.now() - t); // press, 16 pointer moves, release, rebuild
  log.rebuildMs = await pc.evaluate(() => window.mapsmithScene.S.built.stats.buildMs);
  const moved = await pc.evaluate((k) => ({ ed: window.mapsmithScene.S.scene.parts.find((p) => p.id === 'rim_rocks').edits, o: window.mapsmithScene.S.built.objects.rim_rocks.find((o) => o.k === k), msg: document.getElementById('msg').textContent }), rock.k);
  ok(moved.ed?.[rock.k]?.pos && moved.o.pos[0] > rock.pos[0] + 0.5, `끌어서 옮김: x ${rock.pos[0]} → ${moved.o.pos[0]}, 높이 ${moved.o.pos[1]} (${moved.msg})`);
  await look(pc, moved.o.pos, 14, 0.55); await sleep(400);
  await pc.screenshot({ path: path.join(OUT, 'pc_drag.png') });
  // turn the east cape 20 degrees with the ring (programmatic handle, same path as a mouse drag)
  const v1 = await ver(pc);
  const capeBefore = await pc.evaluate(() => structuredClone(window.mapsmithScene.S.scene.parts.find((p) => p.id === 'ledge_east')));
  await pc.evaluate(() => { const m = window.mapsmithScene; m.select('ledge_east'); m.setMode('turn'); const g = m.gizmo; g.object.rotation.y += (20 * Math.PI) / 180; g.dispatchEvent({ type: 'objectChange' }); g.dispatchEvent({ type: 'dragging-changed', value: false }); m.setMode('move'); });
  await ready(pc, v1);
  const cape = await pc.evaluate(() => window.mapsmithScene.S.scene.parts.find((p) => p.id === 'ledge_east'));
  ok(Math.abs(cape.yaw - capeBefore.yaw - 20) < 0.2, `곶 돌리기: yaw ${capeBefore.yaw} → ${cape.yaw}, 위치 [${cape.at}]`);
  // delete one burnt tree with the Delete key
  await pc.evaluate((k) => window.mapsmithScene.selectObject('burnt_trees', k), tree.k);
  const v2 = await ver(pc);
  await pc.keyboard.press('Delete');
  await ready(pc, v2);
  const nTrees = await pc.evaluate(() => window.mapsmithScene.S.built.objects.burnt_trees.length);
  ok(nTrees === objs.burnt_trees.length - 1, `탄 나무 하나 지움 (Delete): ${objs.burnt_trees.length} → ${nTrees}`);
  const checks = await pc.evaluate(() => document.body.dataset.checks);
  await pc.evaluate(() => window.mapsmithScene.setView('hero')); await sleep(400);
  await pc.screenshot({ path: path.join(OUT, 'pc_overview.png') });
  // undo the cape turn? no: keep it, then save
  await pc.click('#save'); await sleep(400);
  const saved = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  ok(saved.parts.find((p) => p.id === 'rim_rocks').edits?.[rock.k]?.pos && saved.parts.find((p) => p.id === 'burnt_trees').edits?.[tree.k]?.del, `[저장] → ${file}에 손 고침이 들어감`);
  ok(fs.readFileSync('scenes/caldera.scene.json', 'utf8') === orig, '원본 scenes/caldera.scene.json은 그대로');
  log.checks = checks;

  // 3) the agent bakes the saved file
  x = await call('scene_bake', { file });
  const inst = JSON.parse(fs.readFileSync(path.join(x.dir, 'instances.json'), 'utf8'));
  const bake = JSON.parse(fs.readFileSync(path.join(x.dir, 'bake.json'), 'utf8'));
  ok(x.res.status === 'done' && bake.after.instances === 65 && bake.collisionMatch.pass, `굽기: 인스턴스 ${bake.after.instances} (66 - 지운 1), 콜리전 ${bake.collisionMatch.pass ? '통과' : '실패'}`);
  log.bake = { instances: bake.after.instances, collision: bake.collisionMatch.pass, hash: bake.hash };

  // 4) phone
  const ph = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ph.goto(local(url).replace(/\?.*/, '')); // the server already has the saved scene open
  await ph.waitForFunction(() => Number(document.body.dataset.ready) > 0);
  await sleep(800);
  // the rock farthest from its neighbours (rim rocks are grouped, so a fixed number may sit behind another rock)
  const all2 = await ph.evaluate(() => window.mapsmithScene.S.built.objects.rim_rocks);
  const gap = (o) => Math.min(...all2.filter((q) => q !== o).map((q) => Math.hypot(q.pos[0] - o.pos[0], q.pos[2] - o.pos[2])));
  const r2 = all2.reduce((a, b) => (gap(b) > gap(a) ? b : a));
  await look(ph, r2.pos, 16, 0.9); await sleep(300);
  const [tx, ty] = await screenOf(ph, [r2.pos[0], r2.pos[1] + 0.6 * r2.s, r2.pos[2]]);
  await ph.touchscreen.tap(tx, ty); await sleep(300);
  const pk = await ph.evaluate(() => window.mapsmithScene.S.obj);
  ok(pk?.partId === 'rim_rocks' && pk.k === r2.k, `휴대폰: 손가락으로 바위를 눌러 고름 ${JSON.stringify(pk)}`);
  await ph.tap('#tabs [data-t=left]'); await sleep(600);
  await ph.screenshot({ path: path.join(OUT, 'phone_pick.png') });
  const v3 = await ver(ph);
  await ph.tap('#tools [data-a=del]');
  await ready(ph, v3);
  const left = await ph.evaluate(() => window.mapsmithScene.S.built.objects.rim_rocks.length);
  ok(left === objs.rim_rocks.length - 1, `휴대폰: [지우기]로 바위 하나 지움 (${objs.rim_rocks.length} → ${left})`);
  // one-finger orbit still turns the camera when not on a handle
  const cam0 = await ph.evaluate(() => window.mapsmithScene.view.camera.position.toArray());
  const cdp = await ph.context().newCDPSession(ph);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await ph.tap('#tabs [data-t=left]'); await sleep(300);
  await touch('touchStart', 60, 300); for (let i = 1; i <= 10; i++) { await touch('touchMove', 60 + i * 15, 300); await sleep(16); } await touch('touchEnd');
  await sleep(500);
  const cam1 = await ph.evaluate(() => window.mapsmithScene.view.camera.position.toArray());
  ok(Math.hypot(cam1[0] - cam0[0], cam1[2] - cam0[2]) > 0.5, '휴대폰: 한 손가락으로 끌면 화면이 돎');
  await ph.screenshot({ path: path.join(OUT, 'phone_view.png') });
  // undo on the phone brings the rock back
  const v4 = await ver(ph);
  await ph.tap('#tools [data-a=undo]');
  await ready(ph, v4);
  const back = await ph.evaluate(() => window.mapsmithScene.S.built.objects.rim_rocks.length);
  ok(back === objs.rim_rocks.length, `휴대폰: [되돌리기]로 바위가 돌아옴 (${back})`);
} catch (e) {
  fails++; console.error('오류:', e);
} finally {
  log.result = `${n - fails}/${n}`;
  fs.writeFileSync(path.join(OUT, 'hand.json'), JSON.stringify(log, null, 2));
  await browser.close(); await hub.close(); srv.kill();
  fs.rmSync(HUB_OUT, { recursive: true, force: true });
}
console.log(`${n - fails}/${n} 통과`);
process.exit(fails ? 1 : 0);
