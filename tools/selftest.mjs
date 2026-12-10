// Self test: determinism, checker, export round trip, GLB structure, spec clamping.  node tools/selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generateMap } from '../src/core/generate.js';
import { PRESETS, normalizeSpec, validateSpec } from '../src/core/spec.js';
import { runChecks } from '../src/check/checks.js';
import { writeExport } from '../src/export/export.mjs';

let fails = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fails++; console.log('  실패:', msg); } else console.log('  통과:', msg); };

console.log('결정성');
const a = generateMap({ seed: 31337, res: 127 }), b = generateMap({ seed: 31337, res: 127 }), c = generateMap({ seed: 31338, res: 127 });
ok(a.hash === b.hash, `같은 시드는 같은 해시 (${a.hash})`);
ok(a.hash !== c.hash, `다른 시드는 다른 해시 (${c.hash})`);
const a2 = generateMap({ ...PRESETS.field });
ok(a2.hash === generateMap({ ...PRESETS.field }).hash, `field 프리셋 두 번 생성 해시 같음 (${a2.hash})`);

console.log('검사기');
for (const [name, p] of Object.entries(PRESETS)) {
  const m = generateMap(p), r = runChecks(m);
  const failed = r.items.filter((i) => !i.pass).map((i) => i.id);
  console.log(`  ${name}: ${r.passed}/${r.total}${failed.length ? ' (실패 ' + failed.join(', ') + ')' : ''}`);
  if (name !== 'highlands') ok(r.ok, `${name} 프리셋은 검사를 모두 통과`);
}
// a broken map must fail: tiny road grade budget through steep terrain and no walls
const steep = generateMap({ seed: 5, res: 127, terrain: { height: 200, plateau: 1, rim: 1.5, hills: 1 }, road: { maxGrade: 0.6 } });
const sr = runChecks(steep);
ok(!sr.ok, `일부러 가파르게 만든 맵은 실패로 판정 (${sr.items.filter((i) => !i.pass).map((i) => i.id).join(', ')})`);
const dense = generateMap({ res: 127, scatter: { forest: 1, spacing: 2.5 }, budget: { instances: 500 } });
ok(!runChecks(dense).items.find((i) => i.id === 'instances').pass, '예산을 넘는 인스턴스는 실패로 판정');

console.log('설정');
ok(normalizeSpec({ res: 300 }).res === 253, 'res는 가까운 허용값(253)으로 맞춤');
ok(normalizeSpec({ terrain: { height: 9999 } }).terrain.height === 200, '범위 밖 값은 잘라 냄');
ok(validateSpec({ terrain: { height: 9999 } }).length === 1, '범위 밖 값은 경고로 알려 줌');

console.log('내보내기');
const meta0 = () => JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-'));
const m = generateMap({ seed: 99, res: 127 });
const r = writeExport(m, dir);
const hp = PNG.sync.read(fs.readFileSync(path.join(dir, 'heightmap.png')), { skipRescale: true });
ok(hp.width === 127 && hp.depth === 16, '하이트맵은 127×127 16bit');
let maxErr = 0;
for (let y = 0; y < 127; y++) for (let x = 0; x < 127; x++) {
  const v = hp.data[((126 - y) * 127 + x) * (hp.data.length / (127 * 127))] / 65535 * m.hMax;
  maxErr = Math.max(maxErr, Math.abs(v - m.height[y * 127 + x]));
}
ok(maxErr <= m.hMax / 65535, `하이트맵을 다시 읽은 높이 오차 ${(maxErr * 1000).toFixed(2)} mm (한 단계 ${(m.hMax / 65535 * 1000).toFixed(2)} mm 이하)`);
const sp = PNG.sync.read(fs.readFileSync(path.join(dir, 'splat.png')));
let sumOk = true;
for (let i = 0; i < sp.data.length; i += 4) if (sp.data[i] + sp.data[i + 1] + sp.data[i + 2] + sp.data[i + 3] !== 255) { sumOk = false; break; }
ok(sumOk, '스플랫 네 채널 합은 모든 칸에서 255');
const glb = fs.readFileSync(path.join(dir, 'terrain.glb'));
const jlen = glb.readUInt32LE(12);
const gj = JSON.parse(glb.toString('utf8', 20, 20 + jlen).trim());
ok(glb.toString('ascii', 0, 4) === 'glTF' && glb.readUInt32LE(8) === glb.length, 'GLB 머리와 길이가 맞음');
const binLen = glb.readUInt32LE(20 + jlen);
ok(gj.bufferViews.every((v) => v.byteOffset + v.byteLength <= binLen) && gj.buffers[0].byteLength === binLen, 'GLB 버퍼 범위가 맞음');
const tris = gj.meshes.reduce((s, me) => { const p = me.primitives[0]; return s + (p.indices != null ? gj.accessors[p.indices].count / 3 : gj.accessors[p.attributes.POSITION].count / 3); }, 0);
ok(tris === r.glb.tris && tris === r.checks.items.find((i) => i.id === 'tris').value, `GLB 삼각형 수(${tris})가 검사기 값과 같음`);
const kit = fs.readFileSync(path.join(dir, 'prop_kit.glb'));
const kj = JSON.parse(kit.toString('utf8', 20, 20 + kit.readUInt32LE(12)).trim());
ok(kj.meshes.length === 6 && kj.meshes.every((me) => me.name.startsWith('SM_MS_')) && kj.meshes.find((me) => me.name === 'SM_MS_pine').primitives.length === 2, `소품 키트 GLB: 종류별 메시 6개 (${kj.meshes.map((me) => me.name + '×' + me.primitives.length).join(', ')})`);
const db = fs.readFileSync(path.join(dir, 'detail.bin'));
const df = new Float32Array(db.buffer.slice(db.byteOffset, db.byteOffset + db.byteLength));
ok(df.length === m.detail.length && df.every((v, i) => v === m.detail[i]) && meta0().detail.count === m.detail.length / 6, `detail.bin을 다시 읽으면 같은 값 (${m.detail.length / 6}개)`);
const dd = PNG.sync.read(fs.readFileSync(path.join(dir, 'detail_density.png')));
ok(dd.width === 127, '풀 밀도 PNG 크기가 격자와 같음');
const pg = fs.readFileSync(path.join(dir, 'pois.glb'));
const pj = JSON.parse(pg.toString('utf8', 20, 20 + pg.readUInt32LE(12)).trim());
ok(pj.meshes.every((me) => /^(village|tower|cave|shore|camp)\d/.test(me.name)), `장소 GLB에는 장소 메시만 (${pj.meshes.length}개)`);
const pl = JSON.parse(fs.readFileSync(path.join(dir, 'placement.json'), 'utf8'));
ok(pl.instances.length === m.instances.length && pl.pois.length === m.pois.length, '배치 JSON 개수가 맞음');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8'));
ok(meta.hash === m.hash && meta.unreal.scaleZ > 0, 'map.json에 해시와 언리얼 값이 있음');
fs.rmSync(dir, { recursive: true, force: true });

console.log('장면');
{
  const { buildScene, normalizeScene, validateScene } = await import('../src/scene/scene.js');
  const { PARTS } = await import('../src/scene/parts.js');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const a = buildScene(cal), b = buildScene(cal);
  ok(a.hash === b.hash, `칼데라 장면 두 번 지은 해시가 같음 (${a.hash})`);
  const c = buildScene({ ...cal, seed: cal.seed + 1 });
  ok(c.hash !== a.hash, '시드를 바꾸면 꾸미기가 바뀌어 해시가 다름');
  ok(validateScene(cal).length === 0, '칼데라 장면 파일에 오류 없음');
  for (const name of Object.keys(PARTS)) {
    const needsAsset = Object.values(PARTS[name].params).some((s) => s.type === 'asset');
    if (name === 'groundCover') { // needs ground under it: put it on a crater ring's rim
      const r = buildScene({ assets: { a: { gen: 'grassTuft' } }, parts: [{ id: 'g', part: 'craterRing' }, { id: 'x', part: name, params: { asset: 'a', width: 60, depth: 60, count: 200 } }] });
      const n = r.instances.filter((i) => i.partId === 'x').length;
      ok(n > 0 && r.instances.filter((i) => i.partId === 'x').every((i) => Number.isFinite(i.pos[1])), `부품 ${name}: 땅 위에만 ${n}개`);
      continue;
    }
    const r = buildScene({ assets: { a: { gen: 'rock' } }, parts: [{ id: 'x', part: name, params: needsAsset ? { asset: 'a', rMin: 0, rMax: 5, avoidPlay: false } : {} }] });
    ok(r.stats.tris > 0, `부품 ${name} 기본값으로 지어짐 (${r.stats.tris}△)`);
  }
  ok(normalizeScene({ parts: [{ id: 'b', part: 'bridge', params: { width: 99 } }] }).parts[0].params.width === 8, '범위 밖 값은 잘라 냄 (다리 폭 99 → 8)');
  ok(validateScene({ parts: [{ id: 'b', part: 'nope' }, { id: 'b', part: 'bridge' }] }).length === 2, '없는 부품·겹친 id를 알려 줌');
  const railed = buildScene({ ...cal, parts: cal.parts.map((p) => (p.id === 'bridge_ne' ? { ...p, params: { ...p.params, rails: true } } : p)) });
  ok(railed.stats.perPart.bridge_ne.tris > a.stats.perPart.bridge_ne.tris && railed.stats.perPart.bridge_nw.tris === a.stats.perPart.bridge_nw.tris, '난간을 켜면 그 다리만 삼각형이 늘어남');
  const walk = a.pieces.filter((p) => p.role === 'walk').map((p) => p.partId);
  ok(['crater', 'lava', 'bridge_ne', 'ledge_east'].every((id) => walk.includes(id)) && !a.pieces.some((p) => p.role === 'walk' && p.partId === 'ash'), '걷는 면 구분: 화구·용암·다리·곶은 걷는 면, 구름은 아님');

  // edit operations (shared by MCP and the MakerHub plugin)
  const { applyOps } = await import('../src/scene/patch.js');
  const r1 = applyOps(cal, [{ op: 'set', id: 'bridge_ne', params: { rails: true, width: 99 } }, { op: 'add', part: 'ledge', id: 'ledge_x', params: { deg: 250 } }, { op: 'note', text: '시험', parts: ['ledge_x'] }, { op: 'set', id: 'nope', params: {} }, { op: 'boom' }]);
  ok(r1.scene.parts.find((p) => p.id === 'bridge_ne').params.rails === true && r1.scene.parts.find((p) => p.id === 'bridge_ne').params.width === 8, '연산 set: 값 바꾸고 범위 밖은 잘라 냄');
  ok(r1.scene.parts.some((p) => p.id === 'ledge_x') && r1.scene.notes.at(-1).text === '시험', '연산 add·note 적용');
  ok(r1.errors.length === 3 && r1.changes.length === 4, `잘못된 연산은 건너뛰고 알려 줌 (문제 ${r1.errors.length}, 바뀐 것 ${r1.changes.length})`);
  ok(cal.parts.length === JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')).parts.length, '연산은 원본 장면을 바꾸지 않음');
  const back = applyOps(applyOps(cal, [{ op: 'set', id: 'bridge_nw', params: { width: 2.2 } }]).scene, [{ op: 'set', id: 'bridge_nw', params: { width: 3.2 } }]);
  ok(buildScene(back.scene).hash === a.hash, '값을 바꿨다가 되돌리면 해시도 처음과 같음');
  const rn = applyOps(cal, [{ op: 'rename', id: 'bridge_ne', to: 'bridge_main' }]);
  ok(rn.scene.notes.some((n) => n.parts?.includes('bridge_main')) && !rn.scene.notes.some((n) => n.parts?.includes('bridge_ne')), '이름을 바꾸면 결정 기록의 부품 id도 따라 바뀜');

  // map shape checks against the Bonkfire profile
  const { runSceneChecks } = await import('../src/scene/checks.js');
  const prof = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
  const g = runSceneChecks(cal, prof);
  const item = (r, id) => r.items.find((i) => i.id === id);
  ok(g.ok, `칼데라는 맵 모양 검사를 모두 통과 (${g.passed}/${g.total}, ${g.ms} ms)`);
  ok(item(g, 'walk_slope').value > 39 && item(g, 'walk_slope').value < 41, `안쪽 경사를 메시에서 잰 값이 기획 장 약 40°와 맞음 (${item(g, 'walk_slope').value}°)`);
  const brk = (ops) => runSceneChecks(applyOps(cal, ops).scene, prof);
  const narrow = brk([{ op: 'set', id: 'bridge_nw', params: { width: 2.2 } }]);
  ok(!item(narrow, 'abreast').pass && item(narrow, 'abreast').parts.includes('bridge_nw') && item(narrow, 'abreast').parts.length === 1, '다리 폭 2.2 m는 둘 나란히 실패, 그 다리만 가리킴');
  ok(!item(brk([{ op: 'move', id: 'spawn_e', at: [6, -0.2, 1] }]), 'spawn_safe').pass, '용암 위 스폰은 실패');
  ok(!item(brk([{ op: 'move', id: 'spawn_e', at: [22.4, 3.8, 0] }]), 'spawn_safe').pass, '림 끝에 걸친 스폰(캡슐 일부가 림 밖 22.8 m)은 실패');
  const shelf = brk([{ op: 'add', part: 'ledge', id: 'shelf', params: { deg: 335, startR: 23, length: 5, width: 5, topZ: -1 } }]);
  ok(!item(shelf, 'fall_void').pass && item(shelf, 'fall_void').parts.includes('shelf'), '곶 아래 5 m에 받침이 있으면 낙사 검사 실패, 받침 부품을 가리킴');
  ok(!item(brk([{ op: 'set', id: 'crater', params: { slopeTopR: 14 } }]), 'walk_slope').pass, '안쪽 경사를 가파르게(약 70°) 하면 경사 검사 실패');
  ok(item(brk([{ op: 'set', id: 'bridge_ne', params: { rails: true } }]), 'fall_void').pass, '난간은 낙사 검사를 바꾸지 않음 (난간은 막는 면이지 바닥이 아님)');
}

console.log('에셋');
const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
{
  const { GENERATORS, checkAsset, buildAsset, checkGeneratorSource, registerGenerator } = await import('../src/scene/assets/registry.js');
  const { loadUserGenerators } = await import('../src/scene/assets/user.mjs');
  const { buildScene } = await import('../src/scene/scene.js');
  const { applyOps } = await import('../src/scene/patch.js');
  const { runSceneChecks } = await import('../src/scene/checks.js');
  for (const name of ['tree', 'pine', 'charredTree', 'rock', 'grassTuft', 'logPile']) {
    const c = checkAsset(name, {}, 'toon-warm');
    const g = GENERATORS.get(name);
    const lo = Object.fromEntries(Object.entries(g.params).map(([k, s]) => [k, s.min])), hi = Object.fromEntries(Object.entries(g.params).map(([k, s]) => [k, s.max]));
    const cl = checkAsset(name, lo, 'toon-warm'), ch = checkAsset(name, hi, 'toon-warm');
    ok(c.ok && cl.ok && ch.ok, `생성기 ${name}: 기본·최솟값·최댓값 모두 스타일 규칙 통과 (삼각형 ${c.stats.tris[1]})${cl.ok && ch.ok ? '' : ' — ' + [...cl.items, ...ch.items].filter((i) => !i.pass).map((i) => i.label + ' ' + i.value).join(', ')}`);
  }
  ok(buildAsset('rock', { size: 2 }, 7).hash === buildAsset('rock', { size: 2 }, 7).hash && buildAsset('rock', { size: 2 }, 7).hash !== buildAsset('rock', { size: 2 }, 8).hash, '에셋: 같은 시드 같은 모양, 다른 시드 다른 모양');
  ok(checkGeneratorSource('export default { build(p, r) { return Math.random(); } }').some((e) => e.includes('Math.random')) && checkGeneratorSource("import fs from 'fs'; export default {}").some((e) => e.includes('import')), '생성기 소스 검사: Math.random·import 거절');
  const floating = registerGenerator({ default: { name: 'floaty', label: '뜬 바위', category: 'rock', params: {}, build: (p, r, k) => ({ parts: [{ mat: 'rock', ...k.at(k.blob(0.5), [0, 3, 0]) }] }) } });
  ok(!floating.ok && floating.errors.some((e) => e.includes('바닥')) && !GENERATORS.has('floaty'), '땅에서 뜬 생성기는 등록 거절');
  const heavy = registerGenerator({ default: { name: 'heavy', label: '무거운 풀', category: 'grass', params: {}, build: (p, r, k) => ({ parts: [{ mat: 'grass', ...k.cylinder(0.3, 0.3, 0.5, 64) }] }) } });
  ok(!heavy.ok && heavy.errors.some((e) => e.includes('삼각형')), '풀 예산(40)을 넘는 생성기는 등록 거절');
  const badMat = registerGenerator({ default: { name: 'neon', label: '네온', category: 'prop', params: {}, build: (p, r, k) => ({ parts: [{ mat: 'neonPink', ...k.at(k.box(1, 1, 1), [0, 0.5, 0]) }] }) } });
  ok(!badMat.ok && badMat.errors.some((e) => e.includes('팔레트')), '스타일 팔레트에 없는 재질은 등록 거절');
  const rep = await loadUserGenerators('.');
  ok(rep.some((r) => r.file === 'lavaCrystal.js' && r.ok) && GENERATORS.has('lavaCrystal'), 'assets/gen/lavaCrystal.js (에이전트가 쓴 생성기) 검사 통과·등록');
  const withAssets = applyOps(cal, [{ op: 'asset', id: 'crys', gen: 'lavaCrystal', params: { spikes: 6 } }, { op: 'add', part: 'scatter', id: 'cr', params: { asset: 'crys', count: 30, rMin: 0, rMax: 40, avoidPlay: true, margin: 1.5 } }]);
  const wb = buildScene(withAssets.scene);
  const crInst = wb.instances.filter((i) => i.partId === 'cr');
  ok(crInst.length > 0 && crInst.every((i) => Math.hypot(i.pos[0], i.pos[2]) >= 22.5 + 1.5 - 1e-6), `흩뿌리기는 플레이 공간(림 22.5 m + 여유 1.5 m)을 피함 (${crInst.length}개, 가장 가까운 ${Math.min(...crInst.map((i) => Math.hypot(i.pos[0], i.pos[2]))).toFixed(2)} m)`);
  ok(buildScene(withAssets.scene).hash === wb.hash, '에셋이 있는 장면도 두 번 지은 해시가 같음');
  const tuned = applyOps(cal, [{ op: 'asset', id: 'burnt_tree', params: { girth: 0.55, height: 2.8 } }]);
  ok(tuned.changes.length === 2 && buildScene(tuned.scene).hash !== buildScene(cal).hash, '에셋 값을 바꾸면 그 에셋을 쓰는 흩뿌리기가 바뀜');
  GENERATORS.set('floatyTest', { name: 'floatyTest', label: '시험', category: 'rock', params: {}, source: 'test', build: (p, r, k) => ({ parts: [{ mat: 'rock', ...k.at(k.blob(0.5), [0, 3, 0]) }] }) });
  const badScene = applyOps(cal, [{ op: 'asset', id: 'fl', gen: 'floatyTest' }, { op: 'add', part: 'scatter', id: 'fls', params: { asset: 'fl', count: 3 } }]).scene;
  const bc = runSceneChecks(badScene, JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8')));
  const ai = bc.items.find((i) => i.id === 'assets');
  ok(!ai.pass && ai.parts.includes('fls'), '규칙을 어기는 에셋이 장면에 있으면 맵 검사 실패, 그 에셋을 쓰는 부품을 가리킴');
  GENERATORS.delete('floatyTest');
}

console.log('베이크');
{
  const { bakeScene } = await import('../src/bake/bake.js');
  const { buildScene } = await import('../src/scene/scene.js');
  const { writeBake } = await import('../src/bake/write.mjs');
  const { loadUserGenerators } = await import('../src/scene/assets/user.mjs');
  await loadUserGenerators('.');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const prof = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
  // engines cull back faces and trace one-sided: the first walkable surface seen from above must face up (+Y, CCW)
  {
    const { makeIndex } = await import('../src/scene/checks.js');
    const bs = buildScene(cal);
    const idx = makeIndex(bs.pieces);
    let probes = 0, down = 0;
    for (let x = -40; x <= 40; x += 2) for (let z = -40; z <= 40; z += 2) {
      const h = idx.hitsDown(x, 100, z, -100)[0];
      if (!h || h.piece.role !== 'walk') continue;
      probes++;
      const t = h.tri, ax = t[3] - t[0], az = t[5] - t[2], bx = t[6] - t[0], bz = t[8] - t[2];
      if (az * bx - ax * bz <= 0) down++;
    }
    ok(probes > 100 && down === 0, `위에서 처음 닿는 걷는 면이 모두 위를 봄 (${probes}곳 중 아래를 보는 면 ${down})`);
  }
  const b1 = bakeScene(cal, prof), b2 = bakeScene(cal, prof);
  const sig = (b) => JSON.stringify([b.hash, b.report.after, b.report.collisionMatch, b.statics.map((s) => s.lods.map((l) => l.tris))]);
  ok(sig(b1) === sig(b2), '같은 장면을 두 번 구우면 결과가 같음');
  const A = b1.report.after, B = b1.report.before;
  ok(A.drawCalls < B.drawCalls, `그리기 호출이 줄어듦 (${B.drawCalls} → ${A.drawCalls})`);
  ok(A.trisPerLod[0] >= A.trisPerLod[1] && A.trisPerLod[1] > A.trisPerLod[2], `LOD가 갈수록 삼각형이 줄어듦 (${A.trisPerLod.join(' / ')})`);
  const scatterIds = new Set(cal.parts.filter((p) => p.part === 'scatter').map((p) => p.id));
  const builtInst = buildScene(cal).instances.filter((i) => scatterIds.has(i.partId)).length;
  ok(A.instances === builtInst && builtInst > 0, `흩뿌린 에셋이 모두 인스턴스로 들어감 (${A.instances}개)`);
  const C = b1.report.collisionMatch;
  ok(C.pass && C.holes === 0, `콜리전이 걷는 면과 맞음 (${C.probes}곳, 최대 차이 ${C.maxDevM} m, 구멍 ${C.holes})`);
  // narrower bridges (2.8 m) + more trees: what an agent baked in MakerHub; a shared 0.2 m collision cell used to leave holes here
  {
    const { applyOps } = await import('../src/scene/patch.js');
    const narrow = applyOps(cal, [{ op: 'set', id: 'bridge_ne', params: { width: 2.8 } }, { op: 'set', id: 'bridge_nw', params: { width: 2.8 } }, { op: 'set', id: 'burnt_trees', params: { count: 60 } }]).scene;
    const cm = bakeScene(narrow, prof).report.collisionMatch;
    ok(cm.pass && cm.holes === 0, `다리 2.8 m·탄 나무 60그루 장면도 콜리전이 맞음 (${cm.probes}곳, 구멍 ${cm.holes}, 최대 ${cm.maxDevM} m)`);
  }
  // a hole in the collision must be caught: drop the walk collision and compare again
  const broken = bakeScene(cal, prof, { dropCollision: ['walk'] });
  ok(!broken.report.collisionMatch.pass, '걷는 면 콜리전을 빼면 판정이 실패함');
  // thin pieces keep their shape in the lowest LOD: bridge deck height spread stays near LOD0
  const deck = (l) => { const s = b1.statics.find((x) => x.name === 'walk:plank'); const p = s.lods[l].pos; let lo = Infinity, hi = -Infinity; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } return [lo, hi]; };
  const d0 = deck(0), d2 = deck(2);
  ok(Math.abs(d0[0] - d2[0]) < 0.15 && Math.abs(d0[1] - d2[1]) < 0.15, `다리 판자는 LOD2에서도 높이가 유지됨 (LOD0 ${d0.map((v) => v.toFixed(2)).join('~')} m, LOD2 ${d2.map((v) => v.toFixed(2)).join('~')} m)`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-bake-'));
  const w = writeBake(cal, prof, dir);
  const glbOk = (f) => { const buf = fs.readFileSync(path.join(dir, f)); const dv = new DataView(buf.buffer, buf.byteOffset); if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(8, true) !== buf.length) return false; const jl = dv.getUint32(12, true); const j = JSON.parse(buf.subarray(20, 20 + jl).toString('utf8').trim()); return j.asset.version === '2.0' && j.accessors.every((a) => a.bufferView < j.bufferViews.length) && j.bufferViews.every((v) => v.byteOffset + v.byteLength <= j.buffers[0].byteLength) ? j : false; };
  const files = ['map_lod0.glb', 'map_lod1.glb', 'map_lod2.glb', 'props.glb', 'collision.glb', 'baked_full.glb'];
  ok(files.every((f) => glbOk(f)), `GLB 6개 구조가 맞음 (${files.join(', ')})`);
  const full = glbOk('baked_full.glb');
  ok(full.nodes.filter((n) => n.extras?.instanceOf).length >= A.instances, 'baked_full.glb에 인스턴스가 노드로 들어감');
  {
    const { writeLook } = await import('../src/bake/write.mjs');
    const { pathToFileURL } = await import('node:url');
    const read = (f) => fs.readFileSync(path.join(dir, f)), L = JSON.parse(read('bundle.json')).files.look, glb = read('map_lod0.glb');
    const mod = await import(pathToFileURL(path.resolve(dir, L.code)).href);
    ok(typeof mod.createLook === 'function' && JSON.parse(read(L.values)).materials.lava, '화면 효과(그리는 코드와 값)가 맵에 같이 들어감');
    writeLook({ ...cal, look: { ...(cal.look || {}), lavaHeat: 2 } }, dir);
    const v = JSON.parse(read(L.values));
    let refused = false;
    try { writeLook({ ...cal, style: 'toon-soft' }, dir); } catch { refused = true; }
    ok(v.lava?.heat === 2 && v.changed.includes('lavaHeat') && read('map_lod0.glb').equals(glb) && refused, '효과만 다시 넣기: 맵 모양은 그대로, 스타일이 다르면 거절');
  }
  const inst = JSON.parse(fs.readFileSync(path.join(dir, 'instances.json'), 'utf8'));
  ok(inst.instances.reduce((s, k) => s + k.transforms.length, 0) === A.instances, 'instances.json 위치 수 = 인스턴스 수');
  const pal = PNG.sync.read(fs.readFileSync(path.join(dir, 'palette.png')));
  ok(pal.width === b1.palette.width && Object.keys(b1.palette.uv).length >= A.materials, `팔레트 PNG ${pal.width}x${pal.height}, 재질 ${A.materials}개`);
  const bun = JSON.parse(fs.readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
  const listed = [...bun.files.lods.map((l) => l.file), bun.files.props, bun.files.instances, bun.files.collision, bun.files.full, bun.files.palette, bun.files.markers, bun.files.scene, bun.files.report];
  ok(bun.format === 'mapsmith-bundle' && bun.version === 1 && listed.every((f) => fs.existsSync(path.join(dir, f))), `bundle.json이 가리키는 파일 ${listed.length}개가 모두 있음`);
  ok(bun.expect.instances === A.instances && bun.expect.staticMeshes === b1.statics.length && bun.expect.trisPerLodStatic.length === 3 && bun.expect.collisionTris === A.collisionTris, 'bundle.json 기대 값이 베이크와 같음 (메시·인스턴스·콜리전 수)');
  ok(bun.expect.standSamples_m.length === 64 && bun.statics.every((s) => s.bounds_m.min.every((v, i) => v <= s.bounds_m.max[i])), '엔진 확인용 서는 자리 64곳과 메시별 경계가 들어 있음');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('참고 이미지');
{
  const RI = await import('../src/scene/refimg.js');
  const { decodeImage, closeDecoder } = await import('../src/ref/decode.mjs');
  const { buildScene } = await import('../src/scene/scene.js');
  const { applyOps } = await import('../src/scene/patch.js');
  const { makeIndex } = await import('../src/scene/checks.js');
  const { loadUserGenerators } = await import('../src/scene/assets/user.mjs');
  await loadUserGenerators('.');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const built = buildScene(cal);
  // round trip: the caldera drawn as a sketch, read back into parts
  const sk = RI.sketchFromScene(built, makeIndex(built.pieces), { sizeM: 160, px: 400 });
  const rd = RI.readSketch(sk, { sizeM: 160, scene: cal });
  const op = (part) => rd.ops.filter((o) => o.part === part);
  const ring = op('craterRing')[0]?.params, lava = op('lava')[0]?.params;
  ok(ring && Math.abs(ring.rimOuterR - 22.5) < 0.6 && Math.abs(ring.slopeTopR - 17.3) < 0.6 && Math.abs(lava.radius - 12.6) < 0.6, `스케치 왕복: 화구 림 ${ring?.rimOuterR} m(22.5), 경사 ${ring?.slopeTopR} m(17.3), 용암 ${lava?.radius} m(12.6)`);
  const br = op('bridge');
  const yaws = br.map((b) => ((b.yaw % 180) + 180) % 180).sort((a, b) => a - b);
  ok(br.length === 2 && Math.abs(yaws[0] - 45) < 5 && Math.abs(yaws[1] - 135) < 5 && br.every((b) => Math.abs(b.params.length - 39) < 4 && Math.abs(b.params.width - 3.2) < 1), `스케치 왕복: 다리 2개, 방향 ${yaws.join('°/')}°(45/135), 길이 ${br.map((b) => b.params.length).join('/')} m(39)`);
  const lg = op('ledge').map((l) => l.params.deg).sort((a, b) => a - b);
  ok(lg.length === 2 && Math.abs(lg[0] - 160) < 3 && Math.abs(lg[1] - 335) < 3, `스케치 왕복: 곶 ${lg.join('°, ')}°(160, 335)`);
  ok(op('spawnPoint').length === 4 && op('scatter').some((o) => o.params.asset === 'burnt_tree' && Math.abs(o.params.count - 40) <= 2), `스케치 왕복: 스폰 4, 탄 나무 ${op('scatter').find((o) => o.params.asset === 'burnt_tree')?.params.count}그루(40, 무리 지어 겹친 점은 하나로 읽힘 ±2)`);
  ok(Object.values(RI.compareSketches(sk, sk)).every((v) => (v.count ? v.count[0] === v.count[1] : v === 1)), '같은 스케치끼리 비교하면 겹친 비율 1, 점 개수 같음');
  // the hand-drawn-style test sketch (tools/fixtures/sketch_volcano.png): one bridge W–E, three capes
  const fx = await decodeImage('tools/fixtures/sketch_volcano.png');
  const rf = RI.readSketch(RI.shrinkNearest(fx, 400), { sizeM: 100, treeGen: 'charredTree' });
  const fb = rf.ops.filter((o) => o.part === 'bridge');
  ok(fb.length === 1 && Math.abs(fb[0].yaw) < 3 && Math.abs(fb[0].params.length - 41) < 3 && rf.ops.filter((o) => o.part === 'ledge').length === 3, `테스트 스케치: 다리 1개(방향 ${fb[0]?.yaw}°, 길이 ${fb[0]?.params.length} m), 곶 ${rf.ops.filter((o) => o.part === 'ledge').length}개`);
  ok(rf.ops.some((o) => o.op === 'asset' && o.gen === 'charredTree') && rf.ops.some((o) => o.part === 'scatter' && o.params.count === 30), '에셋이 없는 장면이면 고른 생성기로 나무 에셋을 만들고 30그루 흩뿌림');
  // colours
  const view = await decodeImage('concepts/caldera/caldera_hero.png');
  const p1 = RI.palette(RI.shrink(view, 200)), p2 = RI.palette(RI.shrink(view, 200));
  ok(p1.length >= 4 && JSON.stringify(p1) === JSON.stringify(p2) && Math.abs(p1.reduce((s, p) => s + p.share, 0) - 1) < 0.05, `주요 색 뽑기는 같은 그림이면 같은 결과 (${p1.map((p) => p.hex).join(' ')})`);
  ok(RI.paletteDistance(p1, p1) === 0, '같은 팔레트끼리 색 거리 0');
  const jpg = await decodeImage('media/m2/step_1_rails.jpg');
  ok(jpg.w > 100 && jpg.data.length === jpg.w * jpg.h * 4, `JPG는 브라우저로 읽음 (${jpg.w}×${jpg.h})`);
  await closeDecoder();
  // palette override reaches vertex colours and the hash
  const pt = applyOps(cal, [{ op: 'palette', colors: { rimAsh: '#a67c66' } }]);
  const b2 = buildScene(pt.scene);
  const rim1 = built.pieces.find((p) => p.mat === 'rimAsh'), rim2 = b2.pieces.find((p) => p.mat === 'rimAsh');
  ok(pt.changes.length === 1 && b2.hash !== built.hash && rim2.col[0] > rim1.col[0], `재질 색 바꾸기: 꼭짓점 색도 바뀌고 해시도 바뀜 (림 R ${rim1.col[0].toFixed(3)} → ${rim2.col[0].toFixed(3)})`);
  ok(buildScene(applyOps(pt.scene, [{ op: 'palette', colors: { rimAsh: null } }]).scene).hash === built.hash, 'null로 되돌리면 원래 해시');
  ok(applyOps(cal, [{ op: 'palette', colors: { neon: '#ff00ff' } }]).errors.length === 1 && applyOps(cal, [{ op: 'palette', colors: { rimAsh: 'red' } }]).errors.length === 1, '없는 재질·잘못된 색은 거절');
}

console.log('에이전트가 쓰는 부품');
{
  const PG = await import('../src/scene/partgen.js');
  const { loadUserParts } = await import('../src/scene/partsUser.mjs');
  const { PARTS } = await import('../src/scene/parts.js');
  const { buildScene } = await import('../src/scene/scene.js');
  const { applyOps } = await import('../src/scene/patch.js');
  const { runSceneChecks } = await import('../src/scene/checks.js');
  const { bakeScene } = await import('../src/bake/bake.js');
  const rep = await loadUserParts('.');
  ok(rep.some((r) => r.file === 'steppingStones.js' && r.ok) && PARTS.steppingStones?.source === 'parts/gen/steppingStones.js', 'parts/gen/steppingStones.js (에이전트가 쓴 부품) 검사 통과·등록');
  const base = { name: 't', label: '시험', params: { n: { label: 'n', min: 1, max: 4, step: 1, default: 2 } } };
  const slab = (k, flip = false) => k.at(k.box(2, 0.3, 2), [0, 0.15, 0], flip ? [Math.PI, 0, 0] : [0, 0, 0]);
  const top = (k, flip = false) => k.at(k.disc(1, 1, 8), [0, 0.31, 0], flip ? [Math.PI, 0, 0] : [0, 0, 0]);
  const try1 = (over) => PG.registerPart({ default: { ...base, ...over } });
  const down = try1({ name: 'downTop', build: (p, c, k) => ({ pieces: [{ mat: 'stone', role: 'walk', ...top(k, true) }, { mat: 'stone', role: 'solid', ...slab(k) }] }) });
  ok(!down.ok && down.errors.some((e) => e.includes('위를 봄')) && !PARTS.downTop, '걷는 면이 아래를 보는 부품은 거절');
  const badMat = try1({ name: 'neonPad', build: (p, c, k) => ({ pieces: [{ mat: 'neon', role: 'walk', ...top(k) }] }) });
  ok(!badMat.ok && badMat.errors.some((e) => e.includes('재질')), '스타일에 없는 재질은 거절');
  const badRole = try1({ name: 'floaty', build: (p, c, k) => ({ pieces: [{ mat: 'stone', role: 'float', ...top(k) }] }) });
  ok(!badRole.ok && badRole.errors.some((e) => e.includes('역할')), '없는 역할은 거절');
  const nan = try1({ name: 'nanPad', build: (p, c, k) => ({ pieces: [{ mat: 'stone', role: 'solid', pos: [0, 0, 0, 1, NaN, 0, 0, 0, 1] }] }) });
  ok(!nan.ok && nan.errors.some((e) => e.includes('숫자')), '숫자가 아닌 좌표는 거절');
  let counter = 0;
  const flaky = try1({ name: 'flaky', build: (p, c, k) => ({ pieces: [{ mat: 'stone', role: 'solid', ...k.at(k.box(1 + (counter++ % 3) * 0.1, 1, 1), [0, 0.5, 0]) }] }) });
  ok(!flaky.ok && flaky.errors.some((e) => e.includes('같은 모양')), '같은 값·시드에서 모양이 바뀌는 부품은 거절');
  const huge = try1({ name: 'hugeThing', build: (p, c, k) => ({ pieces: [{ mat: 'stone', role: 'solid', ...k.cylinder(1, 1, 1, 200 * 200) }] }) });
  ok(!huge.ok && huge.errors.some((e) => e.includes('삼각형')), '삼각형 60,000개를 넘으면 거절');
  ok(!try1({ name: 'bridge', build: (p, c, k) => ({ pieces: [] }) }).ok, '기본 부품 이름(bridge)은 덮어쓸 수 없음');
  ok(PG.checkPartSource('export default { name: "x", build() { return Math.random(); } }').length > 0 && PG.checkPartSource("import fs from 'node:fs'; export default {}").length > 0, '소스 검사: Math.random·import 금지');
  // the new part in a scene: map checks and bake
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const withStones = applyOps(cal, [{ op: 'add', part: 'steppingStones', id: 'stones_w', at: [-12.2, 0, 0], params: { count: 4, spacing: 2.2, curve: 0 } }]).scene;
  const bs = buildScene(withStones);
  const sp = bs.pieces.filter((p) => p.partId === 'stones_w');
  ok(sp.length === 2 && sp.some((p) => p.role === 'walk') && buildScene(withStones).hash === bs.hash, `장면에 넣으면 걷는 면·막는 면 조각, 두 번 지어도 같은 해시 (${bs.hash})`);
  const prof = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
  const ck = runSceneChecks(withStones, prof, bs);
  ok(ck.ok, `징검돌을 두 다리 사이에 넣은 칼데라 맵 검사 ${ck.passed}/${ck.total}`);
  const under = applyOps(cal, [{ op: 'add', part: 'steppingStones', id: 'stones_w', at: [-12.2, 0, 4], params: { count: 6, spacing: 2.3, curve: 1 } }]).scene;
  const cu = runSceneChecks(under, prof);
  ok(!cu.ok && cu.items.find((i) => i.id === 'fall_void').parts.includes('stones_w'), '다리 밑에 넣으면 낙사 검사가 징검돌을 가리킴');
  const bk = bakeScene(withStones, prof).report.collisionMatch;
  ok(bk.pass && bk.holes === 0, `징검돌 장면 굽기: 콜리전 구멍 ${bk.holes}, 최대 ${bk.maxDevM} m`);
}

console.log('브리프');
{
  const B = await import('../src/scene/brief.js');
  let b = B.newBrief({ name: 'unit' });
  const empty = { sceneExists: false, sceneHash: null, walkParts: 0, checks: null, baked: null };
  let r = B.nextStep(b, empty);
  ok(r.brief.stage === 'concept' && r.guide.ask.some((a) => a.key === 'game'), '새 브리프는 ① 컨셉 듣기, 물어볼 것에 game');
  b = B.applyAnswer(b, { answers: { game: 'g', place: 'p', play: 'x', structures: 's', style: 't' } }).brief;
  ok(B.nextStep(b, empty).brief.stage === 'concept', '게임 프로필이 없으면 ①에 머묾');
  b.profile = 'bonkfire';
  r = B.nextStep(b, empty);
  ok(r.brief.stage === 'blockout' && r.moved.length === 1, '필수 답 + 프로필 → ② 저절로');
  b = r.brief;
  const ctx = { sceneExists: true, sceneHash: 'h1', walkParts: 3, checks: { ok: false, failed: ['나란히'] }, baked: null };
  ok(!B.confirmGate(b, ctx, { gate: 'concept', quote: '좋아' }).ok, '그림을 안 보여 주면 확정 A 거절');
  b.shown = { hero: 'h1', top: 'h1' };
  ok(!B.confirmGate(b, ctx, { gate: 'concept', quote: ' ' }).ok, '사람 말이 없으면 확정 A 거절');
  ok(!B.confirmGate(b, ctx, { gate: 'bake', quote: '구워 줘' }).ok, '② 단계에서 확정 B는 거절');
  r = B.confirmGate(b, ctx, { gate: 'concept', quote: '아주 좋아' });
  ok(r.ok && r.brief.stage === 'refine' && r.brief.gates.concept.sceneHash === 'h1', '확정 A → ③, 사람 말과 장면 해시를 남김');
  b = r.brief;
  ok(!B.confirmGate(b, ctx, { gate: 'bake', quote: '구워 줘' }).ok, '검사 실패면 확정 B 거절');
  const ctx2 = { ...ctx, sceneHash: 'h2', checks: { ok: true, failed: [] } };
  ok(!B.confirmGate(b, ctx2, { gate: 'bake', quote: '구워 줘' }).ok, '바뀐 장면(h2)의 그림을 안 보여 주면 확정 B 거절');
  b.shown.hero = 'h2';
  r = B.confirmGate(b, ctx2, { gate: 'bake', quote: '구워 줘' });
  ok(r.ok && r.brief.stage === 'bake', '확정 B → ④');
  b = r.brief;
  ok(B.nextStep(b, { ...ctx2, baked: { hash: 'h2', pass: false, holes: 2 } }).guide.problem?.includes('구멍 2'), '콜리전 실패면 ④에 머물고 문제를 알림');
  ok(B.nextStep(b, { ...ctx2, baked: { hash: 'h1', pass: true } }).brief.stage === 'bake', '예전 장면(h1)을 구운 것은 안 셈');
  r = B.nextStep(b, { ...ctx2, baked: { hash: 'h2', pass: true } });
  ok(r.brief.stage === 'done', '지금 장면을 굽고 통과 → 끝');
  const ro = B.reopen(r.brief, '나무 더');
  ok(ro.ok && ro.brief.stage === 'refine' && !ro.brief.gates.bake && ro.brief.gates.concept, '다시 열면 ③, 확정 B만 지움');
  const an = B.applyAnswer(b, { decisions: ['다리 3.2 m'], rejected: [{ text: '난간', why: '안 떨어짐' }], refs: [{ file: 'a.png', kind: 'topdown' }, { file: 'a.png' }] });
  ok(an.brief.decisions.length === 1 && an.brief.rejected[0].why === '안 떨어짐' && an.brief.refs.length === 1 && an.brief.refs[0].kind === 'topdown', '결정·버린 안(이유)·참고 이미지(같은 파일은 한 번)');
}

console.log('\n[손으로 고치기 (M11)]');
{
  const { buildScene, normalizeScene } = await import('../src/scene/scene.js');
  const { applyOps } = await import('../src/scene/patch.js');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const b0 = buildScene(cal), rocks0 = b0.objects.rim_rocks;
  const o = rocks0[4];
  let r = applyOps(cal, [{ op: 'object', id: 'rim_rocks', k: o.k, pos: [o.pos[0] + 3, o.pos[2] - 2], yaw: 45, s: 1.5 }, { op: 'object', id: 'rim_rocks', k: 7, del: true }]);
  ok(r.changes.length === 2 && !r.errors.length, `오브젝트 하나 옮기기·지우기 연산 (${r.changes.join(' / ')})`);
  const b1 = buildScene(r.scene), o1 = b1.objects.rim_rocks.find((x) => x.k === o.k);
  ok(o1.edited && Math.abs(o1.pos[0] - o.pos[0] - 3) < 1e-3 && o1.yaw === 45 && o1.s === 1.5 && !b1.objects.rim_rocks.some((x) => x.k === 7), '옮긴 자리·돌림·크기가 그대로, 지운 것은 없음');
  ok(b1.instances.length === b0.instances.length - 1 && b1.hash !== b0.hash, `인스턴스 ${b0.instances.length} → ${b1.instances.length}, 해시가 바뀜`);
  ok(b1.objects.rim_rocks.filter((x) => x.k !== o.k).every((x) => { const y = rocks0.find((q) => q.k === x.k); return JSON.stringify(y.pos) === JSON.stringify(x.pos); }), '나머지 바위는 제자리');
  const pc = b1.pieces.find((q) => q.partId === 'rim_rocks');
  ok(pc.inst.filter((_, i) => i % 2).reduce((a, v) => a + v, 0) === pc.pos.length / 9, '메시 조각의 오브젝트 번호표가 삼각형 수와 맞음 (화면에서 하나를 고를 때 씀)');
  const more = buildScene(applyOps(r.scene, [{ op: 'set', id: 'rim_rocks', params: { count: 40 } }]).scene);
  ok(JSON.stringify(more.objects.rim_rocks.find((x) => x.k === o.k).pos) === JSON.stringify(o1.pos), '개수를 늘려도 손으로 옮긴 바위는 그 자리 (번호가 그대로)');
  const back = buildScene(applyOps(r.scene, [{ op: 'object', id: 'rim_rocks', reset: 'all' }]).scene);
  ok(back.hash === b0.hash && !back.scene.parts.find((p) => p.id === 'rim_rocks').edits, '모두 원래대로 → 처음 해시와 같음');
  ok(buildScene(normalizeScene(JSON.parse(JSON.stringify(r.scene)))).hash === b1.hash, '저장했다 다시 읽어도 같은 해시');
  ok(applyOps(cal, [{ op: 'object', id: 'crater', k: 0, del: true }]).errors.length === 1 && applyOps(cal, [{ op: 'object', id: 'rim_rocks', k: 999 }]).errors.length === 1, '흩뿌리기가 아닌 부품·없는 번호는 거절');
  const ns = normalizeScene({ parts: [{ id: 'x', part: 'scatter', edits: { 2: { pos: [1, 'a'] }, '-1': { del: true }, 3: { yaw: 400, s: 99 }, 5: { del: 1 } } }] }).parts[0].edits;
  ok(!ns[2] && !ns['-1'] && ns[3].yaw === 40 && ns[3].s === 20 && ns[5].del === true, '장면 파일의 edits 정리 (잘못된 값 버림, 돌림 0~360, 크기 0.05~20)');
  const { bakeScene } = await import('../src/bake/bake.js');
  const bk = bakeScene(r.scene, JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8')));
  const kitRocks = bk.kit.filter((k) => k.asset === 'rim_rock').reduce((a, k) => a + k.transforms.length, 0);
  ok(kitRocks === rocks0.length - 1, `굽기에도 손 고침이 들어감: 바위 인스턴스 ${kitRocks} (${rocks0.length} - 1)`);
}

console.log('\n[맵 품질: 땅 색 · 무리 짓기]');
{
  const { buildScene } = await import('../src/scene/scene.js');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const b = buildScene(cal);
  const rim = b.pieces.find((p) => p.mat === 'rimAsh');
  const lum = (i) => rim.col[i] + rim.col[i + 1] + rim.col[i + 2];
  // rim vertex nearest a point (world xz)
  const near = (x, z) => { let best = -1, bd = 1e9; for (let i = 0; i < rim.pos.length; i += 3) { const d = (rim.pos[i] - x) ** 2 + (rim.pos[i + 2] - z) ** 2; if (d < bd) { bd = d; best = i; } } return best; };
  const noShade = buildScene({ ...cal, parts: cal.parts.filter((p) => !['rim_rocks', 'bridge_ne', 'bridge_nw', 'ledge_east', 'ledge_west'].includes(p.id)) });
  const rim0 = noShade.pieces.find((p) => p.mat === 'rimAsh');
  // rim vertices within 1 m of a rock: average brightness with and without the rocks
  let sumA = 0, sumB = 0, cnt = 0;
  for (let i = 0; i < rim.pos.length; i += 3) if (b.objects.rim_rocks.some((o) => Math.hypot(rim.pos[i] - o.pos[0], rim.pos[i + 2] - o.pos[2]) < 1)) { sumA += lum(i); sumB += rim0.col[i] + rim0.col[i + 1] + rim0.col[i + 2]; cnt++; }
  ok(cnt > 10 && sumA / cnt < sumB / cnt - 0.05, `바위 밑동 둘레 땅이 더 어두움 (꼭짓점 ${cnt}개 평균 ${(sumB / cnt).toFixed(2)} → ${(sumA / cnt).toFixed(2)})`);
  const j = near(19.5 * Math.SQRT1_2, -19.5 * Math.SQRT1_2); // bridge_ne end (yaw 45): worn ground
  ok(lum(j) > rim0.col[j] + rim0.col[j + 1] + rim0.col[j + 2] + 0.05, `다리 끝 밟힌 자리가 더 밝음 (${(rim0.col[j] + rim0.col[j + 1] + rim0.col[j + 2]).toFixed(2)} → ${lum(j).toFixed(2)})`);
  ok(b.stats.shade.wear === 6 && b.stats.shade.occupied > 0, `땅 색 패스: 밟힌 자리 ${b.stats.shade.wear}곳, 그늘 칸 ${b.stats.shade.occupied}`);
  ok(rim.pos.every((v, k) => v === rim0.pos[k]), '땅 색만 바뀌고 땅 모양(꼭짓점)은 그대로');
  // clump
  // the caldera file has clump on its scatters; compare against the same scene without those values
  const withClump = (c) => ({ ...cal, parts: cal.parts.map((p) => (p.id === 'burnt_trees' ? { ...p, params: Object.fromEntries(Object.entries({ ...p.params, clump: c, clumpR: c ? 7 : undefined }).filter(([, v]) => v !== undefined)) } : p)) });
  const noClump = { ...cal, parts: cal.parts.map((p) => (p.id === 'burnt_trees' ? { ...p, params: Object.fromEntries(Object.entries(p.params).filter(([k]) => !k.startsWith('clump'))) } : p)) };
  const flat = buildScene(noClump);
  ok(buildScene(withClump(0)).hash === flat.hash, '무리 짓기 0이면 값이 없는 장면과 같은 해시');
  const c1 = buildScene(withClump(0.7)), c2 = buildScene(withClump(0.7));
  ok(c1.hash === c2.hash && c1.hash !== flat.hash, '무리 짓기: 두 번 지어도 같은 해시, 고르게 뿌린 것과는 다름');
  const nn = (objs) => objs.reduce((s, o) => s + Math.min(...objs.filter((q) => q !== o).map((q) => Math.hypot(q.pos[0] - o.pos[0], q.pos[2] - o.pos[2]))), 0) / objs.length;
  const d0 = nn(flat.objects.burnt_trees), d1 = nn(c1.objects.burnt_trees);
  ok(d1 < d0 * 0.7 && c1.objects.burnt_trees.length === flat.objects.burnt_trees.length, `무리 짓기: 가장 가까운 이웃 평균 거리 ${d0.toFixed(1)} m → ${d1.toFixed(1)} m, 개수 같음`);
}

console.log('\n[화면 효과 (look)]');
{
  const { buildScene } = await import('../src/scene/scene.js');
  const { applyOps } = await import('../src/scene/patch.js');
  const { styleOf, lookTable, normalizeLook } = await import('../src/scene/style.js');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  const b0 = buildScene(cal);
  let r = applyOps(cal, [{ op: 'look', values: { bloom: 1.6, lavaSpeed: 2.33, fogColor: '#ABCDEF' } }]);
  ok(r.errors.length === 0 && r.changes.length === 3 && JSON.stringify(r.scene.look) === JSON.stringify({ bloom: 1.6, lavaSpeed: 2.35, fogColor: '#abcdef' }), `look 연산: 값 3개 (단계에 맞춰 반올림, 색은 소문자) ${JSON.stringify(r.scene.look)}`);
  ok(buildScene(r.scene).hash === b0.hash, '화면 효과는 맵 모양·해시를 바꾸지 않음');
  const st = styleOf(r.scene);
  ok(st.bloom.strength === 1.6 && st.lava.speed === 2.35 && st.fog.color === '#abcdef' && styleOf(cal).bloom.strength === 0.6, '스타일에 반영되고, 원래 스타일 값은 그대로');
  const t = lookTable(r.scene);
  ok(t.bloom.changed && t.bloom.base === 0.6 && !t.exposure.changed && t.lavaSpeed.value === 2.35, '표: 지금 값·스타일 값·바꿨는지');
  ok(!('lavaSpeed' in lookTable({ ...cal, style: 'toon-warm' })) && !('bloom' in lookTable({ ...cal, style: 'toon-warm' })), '카툰 스타일에는 빛 번짐·흐르는 용암 값이 없음');
  const bad = applyOps(cal, [{ op: 'look', values: { nope: 1 } }]), wrong = applyOps({ ...cal, style: 'toon-warm' }, [{ op: 'look', values: { bloom: 1 } }]);
  ok(bad.errors.length === 1 && wrong.errors.length === 1, `없는 값·이 스타일에 없는 값은 거절 (${wrong.errors[0]})`);
  r = applyOps(r.scene, [{ op: 'look', values: { bloom: null } }]);
  ok(!('bloom' in r.scene.look) && r.scene.look.lavaSpeed === 2.35, 'null이면 그 값만 원래대로');
  r = applyOps(r.scene, [{ op: 'look', reset: 'all' }]);
  ok(!r.scene.look, '모두 원래대로');
  ok(JSON.stringify(normalizeLook({ embers: 12345, exposure: 'x', skyLow: 'red' })) === '{"embers":1000}', '범위 밖은 자르고, 잘못된 값은 버림');
}

console.log('\n[여기 없는 것 만들기]');
{
  const { fromElsewhere } = await import('../server/ask.mjs');
  const { applyOps } = await import('../src/scene/patch.js');
  const from = (host, origin) => fromElsewhere({ headers: { host, origin } });
  ok(!from('127.0.0.1:5190', 'http://127.0.0.1:5190') && !from('localhost:5190') && from('127.0.0.1:5190', 'http://evil.test') && from('evil.test:5190', 'http://evil.test:5190'), '다른 사이트에서 온 부탁은 거절');
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8'));
  let r = applyOps(cal, [{ op: 'view', name: 'tmp', pos: [1, 2, 3], look: [0, 0, 0] }]);
  r = applyOps(r.scene, [{ op: 'view', name: 'tmp', del: true }]);
  ok(!r.errors.length && !r.scene.views.tmp && r.scene.views.hero, '확인용 각도 지우기');
  r = applyOps({ ...cal, views: { hero: cal.views.hero } }, [{ op: 'view', name: 'hero', del: true }]);
  ok(r.errors.length === 1 && r.scene.views.hero, '마지막 각도는 지울 수 없음');
}

console.log('\n[단순 충돌체 (M1)]');
{
  const { buildColliders, findGaps, shapeGap } = await import('../src/scene/colliders.js');
  const { box, cylinder, torus, mat, applyMat } = await import('../src/scene/geom.js');
  const { buildScene } = await import('../src/scene/scene.js');
  const { runSceneChecks, makeIndex } = await import('../src/scene/checks.js');
  const prof = JSON.parse(fs.readFileSync('profiles/walker.json', 'utf8')); // capsule r 0.35, height 1.8, step 0.3
  const at = (piece, t, yawDeg = 0) => new Float32Array(applyMat(mat.trs(t, [0, (yawDeg * Math.PI) / 180, 0]), piece.pos));
  const solid = (pos, partId = 'p') => ({ partId, mat: 'stone', role: 'solid', pos });
  const run = (statics, extra = {}) => buildColliders({ statics, floorAt: () => 0, ...extra }, prof);
  const near = (a, b, e = 0.011) => Math.abs(a - b) <= e;

  // a 2 x 3 m block turned 30 degrees, a round post, a block above the head, a curb you step over
  const r1 = run([solid(at(box(2, 3, 3), [5, 1.5, 2], 30), 'house'), solid(at(cylinder(0.4, 0.4, 3, 16), [-4, 1.5, 1]), 'post'), solid(at(box(2, 0.4, 2), [0, 2.6, 8]), 'sign'), solid(at(box(1, 0.2, 1), [0, 0.1, -6]), 'curb')]);
  const house = r1.shapes.find((q) => q.part === 'house'), post = r1.shapes.find((q) => q.part === 'post');
  const dims = house && [house.hx, house.hz].sort((a, b) => a - b);
  ok(r1.shapes.length === 2 && house?.kind === 'box' && near(dims[0], 1) && near(dims[1], 1.5) && near(house.px, 5) && near(house.pz, 2) && (near(Math.abs(house.yaw_deg), 30, 0.1) || near(Math.abs(house.yaw_deg), 60, 0.1)), `돌린 상자 건물 → 상자 하나 (반 크기 ${dims?.join(' × ')} m, 돌림 ${house?.yaw_deg}°)`);
  ok(post?.kind === 'circle' && near(post.r, 0.4) && near(post.px, -4) && near(post.pz, 1), `둥근 기둥 → 원 (반지름 ${post?.r} m)`);
  ok(!r1.shapes.some((q) => q.part === 'sign' || q.part === 'curb'), '머리 위 간판과 넘어가는 턱(0.2 m)은 충돌체가 없음');
  ok(near(house.y0, 0.3) && near(house.y1, 1.8), `막는 높이는 몸 높이 띠 (${house.y0}~${house.y1} m)`);

  // the box as the game would use it: same push-out as a walker with turned boxes and circles (c, s from yaw_deg)
  {
    const yaw = (house.yaw_deg * Math.PI) / 180, b = { px: house.px, pz: house.pz, c: Math.cos(yaw), s: Math.sin(yaw), x0: -house.hx, x1: house.hx, z0: -house.hz, z1: house.hz }, r = prof.capsule.radius;
    const p = { x: house.px - 6, z: house.pz + 0.2 };
    for (let k = 0; k < 400; k++) {
      p.x += 0.02; // walk straight at it
      const dx = p.x - b.px, dz = p.z - b.pz;
      let lx = b.c * dx - b.s * dz, lz = b.s * dx + b.c * dz;
      if (lx <= b.x0 - r || lx >= b.x1 + r || lz <= b.z0 - r || lz >= b.z1 + r) continue;
      const m = Math.min(lx - (b.x0 - r), b.x1 + r - lx, lz - (b.z0 - r), b.z1 + r - lz);
      if (m === lx - (b.x0 - r)) lx = b.x0 - r; else if (m === b.x1 + r - lx) lx = b.x1 + r; else if (m === lz - (b.z0 - r)) lz = b.z0 - r; else lz = b.z1 + r;
      p.x = b.px + b.c * lx + b.s * lz; p.z = b.pz - b.s * lx + b.c * lz;
    }
    // distance from the body centre to the real block must never be less than the body radius
    const g = shapeGap(house, { kind: 'circle', px: p.x, pz: p.z, r: 0 }).gap;
    ok(g >= r - 0.02 && p.x > house.px - 4, `밀어내기로 걸어 들어가면 벽 앞에서 미끄러짐 (몸 가운데와 벽 사이 ${g.toFixed(2)} m, 몸 반지름 ${r} m)`);
  }

  // not a box, not a circle: a ring wall around a yard stays mesh-only instead of becoming a filled disc
  const ring = run([solid(new Float32Array(applyMat(mat.trs([0, 0.9, 0], [0, 0, 0], [1, 3, 1]), torus(6, 0.3, 32, 8).pos)), 'ring')]);
  ok(ring.shapes.length === 0 && ring.left.length === 1 && ring.left[0].cover < 0.3, `고리 담은 상자·원으로 만들지 않고 메시 충돌만 있다고 알림 (채움 ${ring.left[0]?.cover})`);

  // a gate: two posts and a beam above the head -> two colliders, the way through stays open
  const gate = run([solid(at(box(0.4, 3, 0.4), [-1.2, 1.5, 0]), 'gate'), solid(at(box(0.4, 3, 0.4), [1.2, 1.5, 0]), 'gate'), solid(at(box(3, 0.4, 0.4), [0, 3.2, 0]), 'gate')]);
  ok(gate.shapes.length === 2 && findGaps(gate.shapes, 0.7).length === 0, '문(기둥 둘 + 머리 위 보)은 기둥 둘만 막고, 2 m 틈은 좁은 틈이 아님');

  // gaps: 0.4 m between two blocks is too narrow for a 0.7 m body; touching blocks and 1 m apart are fine
  const two = (gap) => run([solid(at(box(2, 2, 2), [-1 - gap / 2, 1, 0]), 'a'), solid(at(box(2, 2, 2), [1 + gap / 2, 1, 0]), 'b')]).shapes;
  const g04 = findGaps(two(0.4), 0.7);
  ok(g04.length === 1 && near(g04[0].gap, 0.4) && near(g04[0].at[0], 0) && findGaps(two(0), 0.7).length === 0 && findGaps(two(1), 0.7).length === 0, `좁은 틈: 0.4 m는 잡고(${g04[0]?.gap} m), 붙은 것과 1 m는 안 잡음`);

  // dressing at body height is reported, and a placed asset gets its collider in world space (scale 2, turned 90)
  const dress = run([{ partId: 'bush', mat: 'bushLeaf', role: 'dress', pos: at(box(1.5, 1.2, 1.5), [3, 0.6, 3]) }]);
  ok(dress.shapes.length === 0 && dress.passThrough.length === 1 && dress.passThrough[0].part === 'bush', '몸 높이의 꾸밈(dress)은 충돌체 없이 "보이는데 막지 않음"으로 알림');
  const inst = run([], { instances: [{ partId: 'sc', asset: 'crate', variant: 1, pos: [10, 2, -4], yaw: 90, s: 2 }], assetMesh: () => ({ parts: [{ mat: 'plank', pos: applyMat(mat.t(1, 0.5, 0), box(1, 1, 0.5).pos) }] }) });
  const cr = inst.shapes[0];
  // local centre (1, 0) x 2, turned 90 degrees around +Y: X = c*x + s*z = 0, Z = -s*x + c*z = -2 -> world (10, -6); sizes 2 x 1 m swap with the turn
  ok(inst.shapes.length === 1 && cr.kind === 'box' && near(cr.px, 10) && near(cr.pz, -6) && near(cr.y0, 2.3) && near(cr.y1, 3.8) && cr.src === 'instance' && cr.of === 'crate#1' && (() => { const c = Math.cos((cr.yaw_deg * Math.PI) / 180), s2 = Math.sin((cr.yaw_deg * Math.PI) / 180); return near(Math.abs(c * cr.hx) + Math.abs(s2 * cr.hz), 0.5) && near(Math.abs(s2 * cr.hx) + Math.abs(c * cr.hz), 1); })(), `놓인 에셋(2배, 90° 돌림)의 충돌체가 제자리에 (${cr?.px}, ${cr?.pz}), 높이 ${cr?.y0}~${cr?.y1} m`);

  // real scenes: same result twice, checks unchanged in what they judge, files in the bake
  const { loadUserParts } = await import('../src/scene/partsUser.mjs');
  await loadUserParts('.');
  const park = JSON.parse(fs.readFileSync('scenes/park.scene.json', 'utf8'));
  const { sceneColliders } = await import('../src/scene/colliders.js');
  const strip = (c) => JSON.stringify({ ...c, stats: { ...c.stats, ms: 0 } });
  const bp = buildScene(park), c1 = sceneColliders(bp, prof, makeIndex(bp.pieces)), bp2 = buildScene(park), c2 = sceneColliders(bp2, prof, makeIndex(bp2.pieces));
  const trees = buildScene(park).instances.filter((i) => i.partId.startsWith('trees_')).length;
  ok(strip(c1) === strip(c2) && c1.shapes.filter((q) => q.src === 'instance' && q.kind === 'circle').length === trees, `공원 맵: 두 번 지어도 같고, 나무 ${trees}그루마다 줄기 원 하나 (전체 ${c1.stats.shapes}개, ${c1.stats.ms} ms)`);
  ok(!c1.shapes.some((q) => q.part === 'grass_cover'), '풀·꽃(땅 덮개)은 충돌체가 없음');
  const ck = runSceneChecks(park, prof), gi = ck.items.find((i) => i.id === 'gaps'), ui = ck.items.find((i) => i.id === 'uncollided');
  ok(gi?.info && gi.pass && ui?.info && ui.value === c1.stats.passThrough && ck.total === ck.items.filter((i) => !i.info).length, `검사에 참고 값 두 개: 좁은 틈 ${gi?.value}곳, 보이는데 막지 않는 것 ${ui?.value}개 (판정 수 ${ck.total}는 그대로)`);
  // a profile that judges gaps fails a map with a narrow gap between two rocks
  {
    const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), bf = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
    const free = runSceneChecks(cal, bf), strict = runSceneChecks(cal, { ...bf, gap: { judge: true } });
    const g = strict.items.find((i) => i.id === 'gaps');
    ok(free.ok && g.value > 0 && !g.pass && !strict.ok && g.points.length === g.value, `틈을 판정하는 프로필(gap.judge)이면 좁은 틈 ${g.value}곳이 실패로 잡힘 (칼데라 바위 사이)`);
  }
  const { writeBake } = await import('../src/bake/write.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-col-'));
  const w = writeBake(park, prof, dir);
  const cj = JSON.parse(fs.readFileSync(path.join(dir, 'colliders.json'), 'utf8')), bj = JSON.parse(fs.readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
  ok(cj.shapes.length === c1.stats.shapes && bj.files.colliders === 'colliders.json' && bj.expect.colliders === cj.shapes.length && w.report.after.colliders === cj.shapes.length, `굽기에 colliders.json (${cj.shapes.length}개)이 들어가고 bundle.json이 가리킴`);
  const noProf = writeBake({ ...park, profile: undefined }, null, fs.mkdtempSync(path.join(os.tmpdir(), 'mapsmith-col0-')));
  ok(!('colliders.json' in noProf.files), '게임 프로필이 없는 장면은 colliders.json을 쓰지 않음');
}

console.log('\n[맵 끝 검사 (M2)]');
{
  const { findOpenEdges } = await import('../src/scene/edges.js');
  const { buildColliders } = await import('../src/scene/colliders.js');
  const { box, cylinder, mat, applyMat } = await import('../src/scene/geom.js');
  const { runSceneChecks, makeIndex } = await import('../src/scene/checks.js');
  const prof = JSON.parse(fs.readFileSync('profiles/walker_closed.json', 'utf8'));
  const at = (piece, t) => new Float32Array(applyMat(mat.t(...t), piece.pos));
  const floor = (x0, z0, x1, z1, y = 0, partId = 'floor') => ({ partId, mat: 'grass', role: 'walk', pos: new Float32Array([x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0]) });
  const wall = (cx, cz, w, d, h = 2, y = 0, role = 'solid') => ({ partId: 'wall', mat: 'stone', role, pos: at(box(w, h, d), [cx, y + h / 2, cz]) });
  const around = (h, y, role) => [wall(0, -10.4, 21.6, 0.3, h, y, role), wall(0, 10.4, 21.6, 0.3, h, y, role), wall(-10.4, 0, 0.3, 21.6, h, y, role), wall(10.4, 0, 0.3, 21.6, h, y, role)];
  const run = (pieces, instances = [], assetMesh = null) => {
    const built = { scene: { parts: [] }, pieces, instances }, idx = makeIndex(pieces);
    const col = buildColliders({ statics: pieces, instances, assetMesh, floorAt: (x, yt, z, yb) => { const h = idx.hitsDown(x, yt, z, yb).find((q) => q.piece.role === 'walk'); return h ? h.y : null; } }, prof);
    return findOpenEdges(built, prof, idx, col.shapes);
  };
  const base = floor(-10, -10, 10, 10);
  const bare = run([base]);
  ok(bare.ends === 84 && bare.open.length === 84 && bare.closed === 0, `빈 바닥 20 × 20 m: 끝 ${bare.ends}곳이 모두 열림`);
  const walled = run([base, ...around(2, 0, 'solid')]);
  ok(walled.ends === 84 && walled.open.length === 0, `담을 두르면 열린 곳 ${walled.open.length} (${walled.closed}/${walled.ends} 막힘)`);
  // a 3 m opening in the north wall
  const gap = run([base, wall(-6.4, -10.4, 8.8, 0.3), wall(6.4, -10.4, 8.8, 0.3), ...around(2, 0, 'solid').slice(1)]);
  ok(gap.open.length >= 2 && gap.open.length <= 4 && gap.open.every((o) => Math.abs(o.at[0]) <= 2 && o.at[2] < -10), `담에 3 m 구멍: 그 자리 ${gap.open.length}곳만 열림 (x ${gap.open.map((o) => o.at[0]).join(', ')})`);
  ok(run([base, ...around(0.2, 0, 'solid')]).open.length === 84 && run([base, ...around(0.5, 2.5, 'solid')]).open.length === 84, '넘어가는 턱(0.2 m)과 머리 위에만 있는 것은 막지 않음');
  ok(run([base, ...around(0.8, 0, 'solid')]).open.length === 0, '무릎 높이 담(0.8 m)은 막음');
  const dressed = run([base, ...around(2, 0, 'dress')]);
  ok(dressed.open.length === 84 && dressed.seenOnly === 84 && dressed.open.every((o) => o.seen), `꾸밈(dress) 담은 보이지만 지나감: 열린 곳 ${dressed.open.length}, 모두 "보이지만 지나감"`);
  // a hedge of placed assets (colliders only, no mesh collision) closes its side; the others stay open
  const hedge = Array.from({ length: 23 }, (_, k) => ({ partId: 'hedge', asset: 'bush', variant: 1, pos: [-11 + k, 0, -10.5], yaw: 0, s: 1 }));
  const hedged = run([base], hedge, () => ({ parts: [{ mat: 'bushLeaf', pos: applyMat(mat.t(0, 0.75, 0), cylinder(0.6, 0.6, 1.5, 10).pos) }] }));
  ok(hedged.open.length === 61 && !hedged.open.some((o) => o.at[2] < -10), `놓인 에셋 울타리(충돌체 원)는 그쪽 끝을 막음 (열린 곳 ${hedged.open.length} = 나머지 세 쪽 63 − 울타리 끝이 가린 모서리 2)`);
  // a 1 m drop onto more floor is not the end of the map; a walkable slope is not either
  const lower = run([base, floor(10, -10, 20, 10, -1, 'lower'), ...around(2, 0, 'solid').slice(0, 3), wall(20.4, 0, 0.3, 21.6, 2, -1), wall(15, -10.4, 10.8, 0.3, 2, -1), wall(15, 10.4, 10.8, 0.3, 2, -1)]);
  ok(lower.open.length === 0 && lower.ends > 84, `1 m 아래 바닥으로 내려가는 곳은 맵 끝이 아님 (열린 곳 ${lower.open.length})`);
  const ramp = { partId: 'ramp', mat: 'grass', role: 'walk', pos: new Float32Array([10, 0, -10, 10, 0, 10, 20, 5, 10, 10, 0, -10, 20, 5, 10, 20, 5, -10]) }; // 26.6 degrees
  const ramped = run([base, ramp]);
  ok(!ramped.open.some((o) => o.at[0] > 9 && o.at[0] < 11 && Math.abs(o.at[2]) < 9), '걸을 수 있는 비탈로 이어지는 곳은 맵 끝이 아님');

  // in the checks: only profiles with edge.mode 'blocked' get the item
  const park = JSON.parse(fs.readFileSync('scenes/park.scene.json', 'utf8'));
  const walker = JSON.parse(fs.readFileSync('profiles/walker.json', 'utf8')), bonk = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
  const open = runSceneChecks(park, prof), e = open.items.find((i) => i.id === 'edge_closed');
  ok(e && !e.pass && !open.ok && e.parts.includes('lawn') && e.points.length > 0, `울타리 없는 공원 맵 + 끝이 막혀야 하는 프로필: 실패 (${e?.value}${e?.unit}, 문제 부품 ${e?.parts.join(', ')})`);
  ok(!runSceneChecks(park, walker).items.some((i) => i.id === 'edge_closed') && runSceneChecks(park, walker).ok && !runSceneChecks(JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), bonk).items.some((i) => i.id === 'edge_closed'), '끝 처리 방식을 적지 않은 프로필(walker, bonkfire)은 이 검사가 없고 판정이 그대로');
}

console.log('\n[바깥 맵 GLB 검사]');
{
  const { readGlb } = await import('../src/ext/glb.js');
  const { assignRoles, checkPieces, checkRules } = await import('../src/ext/external.js');
  const { checkGlbFile, profileOf } = await import('../src/ext/run.mjs');
  const { writeBake } = await import('../src/bake/write.mjs');
  const { buildScene } = await import('../src/scene/scene.js');
  const { makeIndex } = await import('../src/scene/checks.js');
  const { sceneColliders } = await import('../src/scene/colliders.js');
  const near = (a, b, e = 0.011) => Math.abs(a - b) <= e;
  const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), n));

  // the test street: a plain GLB with nothing but names (tools/make-glb-fixture.mjs)
  const rules = JSON.parse(fs.readFileSync('tools/fixtures/street_test.rules.json', 'utf8'));
  const dir = tmp('mapsmith-glb-'), r = checkGlbFile('tools/fixtures/street_test.glb', rules, dir), c = r.checks;
  const cj = JSON.parse(fs.readFileSync(path.join(dir, 'colliders.json'), 'utf8'));
  const of = (name) => cj.shapes.filter((s) => s.part === name);
  ok(c.capsule.radius === 0.32 && c.profile === 'walker_closed+' && c.roles.walk.meshes === 1 && c.roles.dress.meshes === 1 && c.roles.solid.meshes === 10, `규칙으로 역할을 줌: 걷는 면 ${c.roles.walk.meshes}, 막는 것 ${c.roles.solid.meshes}, 꾸밈 ${c.roles.dress.meshes} (몸 반지름 ${c.capsule.radius} m로 덮어씀)`);
  const kiosk = of('kiosk')[0], posts = of('lamp_posts');
  ok(kiosk?.kind === 'box' && near(Math.abs(kiosk.yaw_deg), 25, 0.1) && near(kiosk.px, 9) && near(kiosk.pz, 3) && posts.length === 4 && posts.every((p) => p.kind === 'circle' && near(p.r, 0.12)) && of('awning').length === 0 && of('shop_a').length === 1, `충돌체: 25° 돌린 노점 상자, 가로등 원 ${posts.length}개(반지름 ${posts[0]?.r} m), 머리 위 차양은 없음 (전체 ${cj.shapes.length}개)`);
  const gi = c.items.find((i) => i.id === 'gaps'), ei = c.items.find((i) => i.id === 'edge_closed'), ui = c.items.find((i) => i.id === 'uncollided');
  ok(gi.value === 1 && near(c.gaps[0].gap, 0.4) && c.gaps[0].parts.includes('shop_b') && c.gaps[0].parts.includes('shop_c'), `가게 사이 0.4 m 틈 한 곳만 잡음 (${c.gaps[0]?.parts.join(' · ')})`);
  ok(!ei.pass && c.openEdges.open === 3 && c.openEdges.first.every((o) => o.at[0] > 20 && Math.abs(o.at[2]) <= 1) && !c.ok, `동쪽 담의 3 m 구멍만 열린 맵 끝으로 잡음 (${c.openEdges.closed}/${c.openEdges.ends} 막힘, 열린 곳 ${c.openEdges.open})`);
  ok(ui.value === 3 && ui.parts[0] === 'bushes', '꾸밈으로 준 덤불 3개는 "보이는데 막지 않음"');
  const png = fs.readFileSync(path.join(dir, 'top.png'));
  ok(png.length > 500 && png.readUInt32BE(16) > 200 && png.readUInt32BE(20) > 100 && c.picture.legend.includes('빨간 점'), `위에서 본 그림 top.png (${png.readUInt32BE(16)} × ${png.readUInt32BE(20)} px, ${c.picture.pxPerM} px/m)`);
  const r2 = checkGlbFile('tools/fixtures/street_test.glb', rules, tmp('mapsmith-glb2-'));
  ok(JSON.stringify({ ...r.checks, ms: 0 }) === JSON.stringify({ ...r2.checks, ms: 0 }) && r.files['top.png'] === r2.files['top.png'], '같은 GLB와 규칙이면 같은 결과');

  // rules: nothing marked as floor is told plainly; bad rules and packed files are refused
  const noFloor = checkGlbFile('tools/fixtures/street_test.glb', { rules: [] }, tmp('mapsmith-glb3-')).checks;
  ok(!noFloor.ok && noFloor.items[0].detail.includes('걷는 면(walk)이 없습니다') && noFloor.roleTable.some((t) => t.node === 'street_ground' && t.by === '기본'), '바닥 규칙이 없으면 실패하고, 어느 메시가 어떤 역할을 받았는지 표로 알려 줌');
  ok(checkRules({ rules: [{ role: 'floor', node: 'a' }, { role: 'walk' }] }).length === 2 && checkRules({ default: 'walk', rules: [{ material: 'x*', role: 'skip' }] }).length === 0, '잘못된 규칙(없는 역할, 이름 무늬 없음)은 거절');
  ok(profileOf({ profile: 'bonkfire' }).capsule.radius === 0.42 && profileOf({}).edge.mode === 'blocked' && profileOf({ profile: { edge: { mode: 'fall' } } }).edge.step === 1, '프로필: 이름으로 고르거나 walker_closed 위에 값만 덮어씀');
  const glbOf = (json, bin) => { const j = Buffer.from(JSON.stringify(json)), jp = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]), bp = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]); const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + jp.length + 8 + bp.length, 8); const jh = Buffer.alloc(8); jh.writeUInt32LE(jp.length, 0); jh.writeUInt32LE(0x4e4f534a, 4); const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.writeUInt32LE(0x004e4942, 4); return new Uint8Array(Buffer.concat([h, jh, jp, bh, bp])); };
  let refused = '';
  try { readGlb(glbOf({ asset: { version: '2.0' }, extensionsUsed: ['EXT_meshopt_compression'], extensionsRequired: ['EXT_meshopt_compression'] }, Buffer.alloc(4))); } catch (e) { refused = e.message; }
  ok(refused.includes('압축한 GLB는 읽지 않습니다'), '압축한 GLB는 이유를 말하고 거절');

  // what a three.js exporter writes for an InstancedMesh: one indexed mesh, EXT_mesh_gpu_instancing, a parent with a matrix
  {
    const P = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 2, -0.5, 0.5, 2, -0.5, 0.5, 2, 0.5, -0.5, 2, 0.5]; // a 1 x 2 x 1 m crate, origin at its foot
    const I = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
    const G = [-30, 0, -30, 30, 0, -30, 30, 0, 30, -30, 0, 30], GI = [0, 2, 1, 0, 3, 2];
    const h = Math.SQRT1_2, T = [5, 0, 0, 0, 0, 6, -8, 0, -3], R = [0, 0, 0, 1, 0, h, 0, h, 0, 0, 0, 1], S = [1, 1, 1, 1, 1, 1, 2, 1, 4];
    const parts = [new Float32Array(P), new Uint16Array(I), new Float32Array(G), new Uint16Array(GI), new Float32Array(T), new Float32Array(R), new Float32Array(S)];
    let off = 0;
    const views = parts.map((a) => { const v = { buffer: 0, byteOffset: off, byteLength: a.byteLength }; off += (a.byteLength + 3) & ~3; return v; });
    const bin = Buffer.alloc(off);
    parts.forEach((a, k) => Buffer.from(a.buffer).copy(bin, views[k].byteOffset));
    const acc = (bufferView, componentType, count, type) => ({ bufferView, componentType, count, type });
    const json = {
      asset: { version: '2.0', generator: 'test' }, scene: 0, scenes: [{ nodes: [0] }], extensionsUsed: ['EXT_mesh_gpu_instancing'],
      nodes: [{ name: 'world', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1], children: [1, 2] }, { name: 'floor', mesh: 1 }, { name: 'crates', mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 4, ROTATION: 5, SCALE: 6 } } } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }, { primitives: [{ attributes: { POSITION: 2 }, indices: 3 }] }],
      materials: [{ name: 'wood' }], buffers: [{ byteLength: off }], bufferViews: views,
      accessors: [acc(0, 5126, 8, 'VEC3'), acc(1, 5123, 36, 'SCALAR'), acc(2, 5126, 4, 'VEC3'), acc(3, 5123, 6, 'SCALAR'), acc(4, 5126, 3, 'VEC3'), acc(5, 5126, 3, 'VEC4'), acc(6, 5126, 3, 'VEC3')],
    };
    const g = readGlb(glbOf(json, bin));
    const { pieces } = assignRoles(g.entries, { rules: [{ node: 'floor', role: 'walk' }] });
    const res = checkPieces(pieces, profileOf({})), sh = res.colliders.shapes.slice().sort((a, b) => a.px - b.px);
    // parent moves everything +10 in x; the second crate is turned 90 degrees; the third is 2 x 4 m
    ok(g.entries.filter((e) => e.node === 'crates').length === 3 && sh.length === 3 && near(sh[0].px, 2) && near(sh[0].pz, -3) && near(sh[1].px, 10) && near(sh[1].pz, 6) && near(sh[2].px, 15) && near(sh[2].pz, 0) && near(Math.max(sh[0].hx, sh[0].hz), 2) && near(Math.min(sh[0].hx, sh[0].hz), 1) && near(sh[2].hx, 0.5), `인스턴스 메시(EXT_mesh_gpu_instancing)와 부모 변환: 상자 3개가 제자리에 (${sh.map((s) => `${s.px}, ${s.pz}`).join(' / ')})`);
  }

  // a MapSmith bake read back as an outside GLB: roles come from the file, and the fixed colliders are the same
  {
    const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), prof = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
    const bdir = tmp('mapsmith-glb4-');
    writeBake(cal, prof, bdir);
    const g = readGlb(new Uint8Array(fs.readFileSync(path.join(bdir, 'map_lod0.glb')))), { pieces, table } = assignRoles(g.entries, {});
    const ext = checkPieces(pieces, prof).colliders.shapes, b = buildScene(cal), own = sceneColliders(b, prof, makeIndex(b.pieces)).shapes.filter((s) => s.src === 'static');
    const key = (s) => `${s.kind} ${s.px.toFixed(1)} ${s.pz.toFixed(1)} ${(s.r ?? s.hx).toFixed(1)}`;
    ok(table.every((t) => t.by === '파일에 적힌 역할') && ext.length === own.length && ext.map(key).sort().join() === own.map(key).sort().join(), `MapSmith가 구운 map_lod0.glb를 바깥 GLB로 다시 읽으면 역할이 그대로이고 고정 충돌체 ${ext.length}개가 같음`);
  }
}

console.log('\n[월드 좌표 박스 UV (S2)]');
{
  const { writeBake } = await import('../src/bake/write.mjs');
  const { worldUv, tileFor } = await import('../src/bake/worlduv.js');
  const { bakeScene } = await import('../src/bake/bake.js');
  // a GLB's JSON and one float accessor, enough to look at the UV channels
  const glbParts = (file) => { const b = fs.readFileSync(file), jl = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + jl).toString('utf8')), bin = b.subarray(28 + jl); return { json, f32: (ai) => { const a = json.accessors[ai], v = json.bufferViews[a.bufferView]; return new Float32Array(bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + v.byteLength)); } }; };
  const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), n));
  const cal = JSON.parse(fs.readFileSync('scenes/caldera.scene.json', 'utf8')), prof = JSON.parse(fs.readFileSync('profiles/bonkfire.json', 'utf8'));
  const off = tmp('mapsmith-s2off-'), on = tmp('mapsmith-s2on-');
  writeBake(cal, prof, off);
  writeBake(cal, prof, on, { worldUV: { tile: { rock: 1.5, '*': 2.5 } } });
  const glbOff = glbParts(path.join(off, 'map_lod0.glb')), glbOn = glbParts(path.join(on, 'map_lod0.glb'));
  ok(glbOff.json.meshes.every((m) => m.primitives[0].attributes.TEXCOORD_1 == null) && !('worldUV' in JSON.parse(fs.readFileSync(path.join(off, 'bake.json'), 'utf8')).settings), '옵션이 없으면 두 번째 UV를 굽지 않고 설정에도 남기지 않음');
  let same = true, checked = 0;
  const tiles = {};
  for (const m of glbOn.json.meshes) {
    const at = m.primitives[0].attributes;
    if (at.TEXCOORD_1 == null) { same = false; continue; }
    const pos = glbOn.f32(at.POSITION), uv1 = glbOn.f32(at.TEXCOORD_1), t = m.extras.uvTile_m, want = worldUv(pos, t);
    tiles[m.extras.mat] = t;
    for (let i = 0; i < want.length; i++) if (Math.abs(want[i] - uv1[i]) > 1e-6) same = false;
    const uv0 = glbOn.f32(at.TEXCOORD_0), base = glbOff.f32(glbOff.json.meshes.find((q) => q.name === m.name).primitives[0].attributes.TEXCOORD_0);
    if (uv0.length !== base.length || uv0.some((v, i) => v !== base[i])) same = false; // the palette channel stays as it was
    checked++;
  }
  ok(same && checked === glbOn.json.meshes.length && Object.entries(tiles).every(([k, v]) => v === (k === 'rock' ? 1.5 : 2.5)), `정적 메시 ${checked}개 모두 TEXCOORD_1 = 월드 박스 UV(재질 ${Object.keys(tiles).length}개, "*" 2.5 m), 팔레트 UV(TEXCOORD_0)는 그대로`);
  const bundle = JSON.parse(fs.readFileSync(path.join(on, 'bundle.json'), 'utf8'));
  ok(bundle.materials.rock.worldUV?.tile_m === 1.5 && bundle.materials.rock.worldUV.attribute === 'TEXCOORD_1' && Object.values(bundle.materials).some((m) => m.worldUV?.space === 'object'), 'bundle.json 재질마다 반복 크기와 채널, 공간(정적=world, 반복 오브젝트=object)');
  const props = glbParts(path.join(on, 'props.glb'));
  ok(props.json.meshes.every((m) => (m.extras.texture ? m.primitives[0].attributes.TEXCOORD_1 == null : m.primitives[0].attributes.TEXCOORD_1 != null)), '반복 오브젝트도 굽고, 자기 UV가 있는 잎 카드는 건드리지 않음');
  ok(tileFor(true, 'grass', { materials: { grass: { tile: 3 } } }) === 3 && tileFor(true, 'x', { materials: {} }) === 2 && tileFor({ only: true, tile: { brick: 2 } }, 'rock', null) === null, 'tile 고르기: 스타일 재질의 tile → 없으면 2 m, only면 적은 재질만');
  let refused = '';
  try { bakeScene(cal, prof, { worldUV: { tile: { rock: -1 } } }); } catch (e) { refused = e.message; }
  ok(refused.includes('worldUV.tile.rock'), '잘못된 tile 값은 이유를 말하고 거절');
  // stretched boxes: the same number of metres per repeat on every face
  const boxSoup = (sx, sy, sz) => { const p = []; const q = (a, b, c, d) => p.push(...a, ...b, ...c, ...a, ...c, ...d); const X = sx / 2, Y = sy, Z = sz / 2; q([X, 0, -Z], [X, Y, -Z], [X, Y, Z], [X, 0, Z]); q([-X, 0, Z], [-X, Y, Z], [-X, Y, -Z], [-X, 0, -Z]); q([-X, Y, -Z], [-X, Y, Z], [X, Y, Z], [X, Y, -Z]); q([-X, 0, Z], [X, 0, Z], [X, 0, -Z], [-X, 0, -Z]); q([X, 0, Z], [X, Y, Z], [-X, Y, Z], [-X, 0, Z]); q([-X, 0, -Z], [-X, Y, -Z], [X, Y, -Z], [X, 0, -Z]); return new Float32Array(p); };
  const perRepeat = (pos, uv) => { let lo = Infinity, hi = 0; for (let i = 0; i < pos.length / 3; i++) { const j = i % 3 === 2 ? i - 2 : i + 1; const dp = Math.hypot(pos[j * 3] - pos[i * 3], pos[j * 3 + 1] - pos[i * 3 + 1], pos[j * 3 + 2] - pos[i * 3 + 2]), du = Math.hypot(uv[j * 2] - uv[i * 2], uv[j * 2 + 1] - uv[i * 2 + 1]); if (du > 1e-9) { lo = Math.min(lo, dp / du); hi = Math.max(hi, dp / du); } } return [lo, hi]; };
  const a = perRepeat(boxSoup(2, 2, 2), worldUv(boxSoup(2, 2, 2), 0.8)), b = perRepeat(boxSoup(9, 3, 1), worldUv(boxSoup(9, 3, 1), 0.8));
  ok([...a, ...b].every((v) => Math.abs(v - 0.8) < 1e-5), `2 m 정육면체와 9×3×1 m 상자 모두 한 번 반복 = ${a[0].toFixed(2)} m (tile 0.8)`);
}

console.log(`\n${n - fails}/${n} 통과`);
process.exitCode = fails ? 1 : 0;
