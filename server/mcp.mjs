// MCP server (stdio) for agents. Talks to the running editor server (npm start), so every change shows up live.
// stdout is MCP only; logs go to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { lookTable } from '../src/scene/style.js';

const BASE = process.env.MAPSMITH_URL || `http://127.0.0.1:${process.env.MAPSMITH_PORT || 5190}`;
const server = new McpServer({ name: 'mapsmith', version: '0.1.0' });

async function api(path, body) {
  let r;
  try {
    r = await fetch(BASE + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, source: 'mcp' }) });
  } catch {
    throw new Error(`MapSmith 에디터 서버(${BASE})에 연결할 수 없습니다. MapSmith 폴더에서 npm start 로 켜 주세요.`);
  }
  if ((r.headers.get('content-type') || '').startsWith('image/')) return Buffer.from(await r.arrayBuffer());
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || (j.errors || []).join(', ') || `HTTP ${r.status}`);
  return j;
}
const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: String(e?.message || e) }] });
const wrap = (fn) => async (args) => { try { return await fn(args || {}); } catch (e) { return fail(e); } };
const checkText = (c) => [
  `해시 ${c.hash} · 생성 ${c.generateMs} ms · 검사 ${c.checks.passed}/${c.checks.total}${c.checks.ok ? ' (모두 통과)' : ''}`,
  ...c.checks.items.map((i) => `${i.pass ? '통과' : '실패'} ${i.id}: ${i.label} = ${i.value}${i.unit} (기준 ${i.limit})${i.routes ? ' · ' + i.routes.map((r) => `${r.label} ${r.ok ? r.metres + 'm' : '못 감'}`).join(', ') : ''}`),
  `장소: ${c.pois.map((p) => `${p.id}(${p.label})`).join(', ')} · 길 ${c.roads}개 · 인스턴스 ${c.instances}개`,
].join('\n');

server.registerTool('map_presets', {
  description: '예시 맵 설정과 각 값의 범위·뜻을 봅니다. 맵을 고치기 전에 한 번 봅니다.',
  inputSchema: {},
}, wrap(async () => { const m = await api('/api/meta'); return text({ presets: m.presets, ranges: m.ranges, labels: m.labels, resOptions: m.resOptions, defaults: m.defaults }); }));

server.registerTool('map_get', {
  description: '지금 에디터에 있는 맵 설정(spec)과 검사 요약을 봅니다.',
  inputSchema: {},
}, wrap(async () => { const s = await api('/api/spec'); const c = await api('/api/check'); return text(`설정:\n${JSON.stringify(s.spec, null, 2)}\n\n${checkText(c)}`); }));

server.registerTool('map_set', {
  description: '맵 설정 전체를 바꿉니다. 빠진 값은 기본값으로 채우고, 범위 밖 값은 잘라 냅니다. 에디터 화면이 바로 바뀝니다. 예시로 시작하려면 preset 이름만 줍니다.',
  inputSchema: { spec: z.record(z.any()).optional().describe('맵 설정 JSON (map_presets의 defaults 형식)'), preset: z.string().optional().describe('예시 이름: field, highlands, lakeland, woods') },
}, wrap(async ({ spec, preset }) => {
  const r = preset ? await api('/api/preset', { name: preset }) : await api('/api/spec', { spec: spec || {} });
  const c = await api('/api/check');
  return text(`${r.warnings?.length ? '잘라 낸 값: ' + r.warnings.join(' / ') + '\n' : ''}${checkText(c)}`);
}));

server.registerTool('map_patch', {
  description: '맵 설정 일부만 바꿉니다. 예: {"terrain": {"plateau": 0.3}, "seed": 42}. 에디터 화면이 바로 바뀌고, 바뀐 뒤의 검사 결과를 돌려줍니다.',
  inputSchema: { patch: z.record(z.any()).describe('바꿀 값만 담은 JSON') },
}, wrap(async ({ patch }) => {
  const r = await api('/api/patch', { patch });
  const c = await api('/api/check');
  return text(`${r.warnings?.length ? '잘라 낸 값: ' + r.warnings.join(' / ') + '\n' : ''}${checkText(c)}`);
}));

server.registerTool('map_check', {
  description: '지금 맵을 검사합니다: 걸을 수 있는 땅 비율, 마을에서 각 장소까지 걸어서 가는 길, 길 경사, 장소 평탄도, 길 위 장애물, 가장자리 막힘, 물 비율, 인스턴스·삼각형 예산. 값은 모두 실제로 잰 것입니다.',
  inputSchema: {},
}, wrap(async () => text(checkText(await api('/api/check')))));

server.registerTool('map_render', {
  description: '맵을 위에서 본 그림(PNG)을 돌려줍니다. 노란 선은 검사기가 찾은 도보 경로입니다. base=true면 침식·배치 전 노이즈 지형만 그립니다. 에디터를 열지 않아도 됩니다.',
  inputSchema: { base: z.boolean().optional(), scale: z.number().min(1).max(4).optional() },
}, wrap(async ({ base, scale }) => {
  const png = await api(`/api/render.png?scale=${scale || 2}${base ? '&base=1' : ''}`);
  return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] };
}));

server.registerTool('map_view', {
  description: '열려 있는 에디터의 3D 화면을 캡처합니다(왼쪽 전, 오른쪽 후). view: hero(비스듬히), top(위에서), low(마을 근처 낮게). 브라우저에서 에디터가 열려 있어야 합니다.',
  inputSchema: { view: z.enum(['hero', 'top', 'low']).optional() },
}, wrap(async ({ view }) => {
  const r = await api('/api/snapshot', { view: view || null });
  return { content: [{ type: 'image', data: r.dataUrl.split(',')[1], mimeType: 'image/png' }] };
}));

server.registerTool('map_export', {
  description: '지금 맵을 exports/<name>/ 에 내보냅니다: heightmap.png(16bit), splat.png, placement.json, terrain.glb, map.json, preview.png.',
  inputSchema: { name: z.string().max(48).optional() },
}, wrap(async ({ name }) => text(await api('/api/export', { name }))));

const NL = String.fromCharCode(10);
// ======================= scene tools (conversation workflow) =======================
const opSchema = z.object({
  op: z.enum(['set', 'move', 'add', 'remove', 'hide', 'rename', 'note', 'view', 'asset', 'removeAsset', 'palette', 'style', 'look', 'object']), style: z.string().optional(), values: z.record(z.any()).optional(), gen: z.string().optional(), colors: z.record(z.string().nullable()).optional(),
  id: z.string().optional(), part: z.string().optional(), params: z.record(z.any()).optional(),
  at: z.array(z.number()).optional(), yaw: z.number().optional(), after: z.string().optional(),
  hidden: z.boolean().optional(), to: z.string().optional(), k: z.number().optional(), s: z.number().optional(), del: z.boolean().optional(), reset: z.union([z.boolean(), z.literal('all')]).optional(), text: z.string().optional(), parts: z.array(z.string()).optional(),
  name: z.string().optional(), pos: z.array(z.number()).optional(), look: z.array(z.number()).optional(), fov: z.number().optional(),
}).passthrough();
const sceneSummary = (sc, built) => [
  `장면 ${sc.name} · 스타일 ${sc.style} · 시드 ${sc.seed} · 해시 ${built.hash} · 삼각형 ${built.stats.tris.toLocaleString()}`,
  ...(sc.palette ? [`재질 색(바꾼 것): ${JSON.stringify(sc.palette)}`] : []),
  `화면 효과 (look, 지금 값 · 범위, *는 바꾼 것): ${Object.entries(lookTable(sc)).map(([k, t]) => `${k}${t.changed ? '*' : ''}=${t.value}${t.type === 'color' ? '' : `(${t.min}~${t.max})`}`).join(' · ')}`,
  '부품:', ...sc.parts.map((p) => `- ${p.id} (${p.part})${p.hidden ? ' [숨김]' : ''} at [${p.at}] yaw ${p.yaw} · ${JSON.stringify(p.params)}${p.edits ? ` · 손으로 고친 오브젝트 ${Object.keys(p.edits).length}개 ${JSON.stringify(p.edits)}` : ''}`),
  `각도: ${Object.keys(sc.views).join(', ')}`,
  '결정 기록:', ...(sc.notes.length ? sc.notes.map((n) => `- ${n.text}${n.parts ? ` (${n.parts.join(', ')})` : ''}`) : ['- 없음']),
].join(NL);
const checkLines = (c) => !c ? ['검사: 게임 프로필 없음'] : [`검사 ${c.passed}/${c.total}${c.ok ? ' (모두 통과)' : ''}`, ...c.items.map((i) => `${i.info ? '·' : i.pass ? '통과' : '실패'} ${i.id}: ${i.label} = ${i.value}${i.unit} (기준 ${i.limit})${!i.pass && i.parts.length ? ` · 문제 부품 ${i.parts.join(', ')}` : ''}${i.detail ? ` · ${i.detail}` : ''}`)];
const renderImages = async (views, select) => {
  const r = await api('/api/scene/render', { views, select });
  return [{ type: 'text', text: `렌더 ${r.shots.map((x) => `${x.view} ${x.ms} ms`).join(', ')} · 해시 ${r.hash}` }, ...r.shots.map((x) => ({ type: 'image', data: x.jpeg, mimeType: 'image/jpeg' }))];
};

// --- brief (M8): step-by-step guide for making a map with a person ---
const answerShape = {
  answers: z.record(z.string()).optional().describe('질문 칸 → 사람 답 (game, place, play, structures, avoid, style, scale, logic, refs)'),
  decisions: z.array(z.union([z.string(), z.object({ text: z.string(), why: z.string().optional() })])).optional().describe('정한 것과 이유'),
  rejected: z.array(z.union([z.string(), z.object({ text: z.string(), why: z.string().optional() })])).optional().describe('사람이 버린 안과 이유'),
  sheet: z.object({ elements: z.array(z.object({ what: z.string(), part: z.string().optional(), where: z.string().optional(), size: z.string().optional(), note: z.string().optional() })).optional(), layout: z.string().optional(), scale: z.string().optional(), mood: z.string().optional(), colours: z.string().optional(), fromRefs: z.string().optional() }).optional().describe('컨셉 시트: 참고 이미지에서 읽은 요소(무엇, 어느 부품, 어디, 크기)·배치·크기·분위기·색'),
  refs: z.array(z.object({ file: z.string(), kind: z.enum(['perspective', 'topdown']).optional(), note: z.string().optional() })).optional().describe('참고 이미지 파일'),
  profile: z.string().optional().describe('게임 프로필 이름 (profiles/<이름>.json)'),
};
server.registerTool('brief_start', {
  description: '사람과 새 맵을 만들기 시작하거나(또는 이어서) 브리프를 엽니다. 브리프는 칼데라를 만든 과정 그대로 단계를 안내합니다: ① 컨셉 듣기 → ② 블록아웃(부품으로 짓고 그림 보여 주기) → 확정 A(사람 말) → ③ 다듬기(검사 통과) → 확정 B(사람 말) → ④ 굽기. 같은 이름이면 이어서 합니다. 장면이 에디터에 열립니다.',
  inputSchema: { name: z.string().describe('맵 이름 (영문·숫자·_·-)'), profile: z.string().optional().describe('게임 프로필 (없으면 컨셉 듣기에서 고름)') },
}, wrap(async ({ name, profile }) => { const r = await api('/api/brief/start', { name, profile }); return text(`${r.resumed ? '이어서 엽니다.' : '새 브리프를 만들었습니다.'} 게임 프로필 목록: ${r.profiles.join(', ')}${NL}${r.text}`); }));

server.registerTool('brief_next', {
  description: '지금 브리프 단계, 할 일, 사람에게 물어볼 것, 다음 단계로 넘어가는 조건(확정)을 봅니다. 사람 말 한 번마다, 그리고 도구를 쓴 뒤에 다시 봅니다. 확정이 필요 없는 단계는 조건이 되면 저절로 넘어갑니다.',
  inputSchema: { name: z.string().optional() },
}, wrap(async ({ name }) => text((await api(`/api/brief${name ? `?name=${encodeURIComponent(name)}` : ''}`)).text)));

server.registerTool('brief_answer', {
  description: '사람이 한 답, 정한 것(이유와 함께), 버린 안, 참고 이미지, 게임 프로필을 브리프에 적습니다. 사람이 말한 것만 적습니다. 에이전트가 짐작한 것은 사람에게 물어보고 적습니다.',
  inputSchema: { name: z.string().optional(), ...answerShape },
}, wrap(async (a) => { const r = await api('/api/brief/answer', a); return text([`적었습니다: ${r.changes.join(' · ') || '없음'}`, ...r.warnings, r.text].join(NL)); }));

server.registerTool('brief_confirm', {
  description: '큰 단계를 확정합니다: concept(블록아웃 → 다듬기), bake(다듬기 → 굽기). 사람이 그림을 보고 직접 "이대로 가자"/"구워 줘"라고 했을 때만 부르고, 그 말을 quote에 그대로 넣습니다. 조건(지금 장면 그림을 보여 줌, 검사 통과)이 안 되면 거절됩니다. 에이전트가 스스로 확정하지 않습니다.',
  inputSchema: { name: z.string().optional(), gate: z.enum(['concept', 'bake']), quote: z.string().describe('사람이 한 말 그대로') },
}, wrap(async (a) => { const r = await api('/api/brief/confirm', a); return text(`${r.message}${NL}${r.text}`); }));

server.registerTool('brief_reopen', {
  description: '굽기 뒤(또는 콜리전 실패 뒤) 다시 ③ 다듬기로 돌아갑니다. 다시 구우려면 확정 B가 또 필요합니다.',
  inputSchema: { name: z.string().optional(), reason: z.string().optional() },
}, wrap(async (a) => { const r = await api('/api/brief/reopen', a); return text(`${r.message}${NL}${r.text}`); }));

// --- reference images (M9) ---
const imgs = (r) => Object.entries(r.images || {}).map(([, b]) => ({ type: 'image', data: b, mimeType: 'image/png' }));
const refArg = { ref: z.string().optional().describe('브리프의 참고 이미지 id (ref1…)'), file: z.string().optional().describe('또는 이미지 파일 경로'), kind: z.enum(['perspective', 'topdown']).optional() };
server.registerTool('ref_add', {
  description: '사람이 준 참고 이미지를 브리프에 넣습니다(scenes/refs/<맵>/에 복사). kind: perspective(컨셉 아트·스크린샷 같은 원근 그림) 또는 topdown(위에서 본 스케치). 넣은 뒤 이미지를 직접 보고 brief_answer {sheet}로 컨셉 시트(요소·배치·크기·분위기·색)를 채웁니다.',
  inputSchema: { file: z.string(), kind: z.enum(['perspective', 'topdown']), note: z.string().optional() },
}, wrap(async (a) => { const r = await api('/api/ref/add', a); return text(`참고 이미지 ${r.ref.id}: ${r.ref.file} (${r.ref.kind === 'topdown' ? '위에서 본 스케치' : '원근 그림'}, ${r.size.join('×')})`); }));

server.registerTool('ref_palette', {
  description: '참고 이미지의 주요 색을 뽑고, 이 맵에 쓰인 재질마다 가장 가까운 참고 색과 차이(ΔE)를 알려 줍니다. 색을 바꿀지는 사람과 정한 뒤 scene_patch {op:"palette", colors:{재질:"#색"}}로 넣습니다(되돌리기는 null).',
  inputSchema: { ...refArg, k: z.number().int().min(2).max(10).optional(), view: z.string().optional().describe('참고 그림과 같은 쪽을 보는 각도 (기본 hero). 이 각도에서 재질별로 그려진 색을 재서 맞춥니다') },
}, wrap(async (a) => { const r = await api('/api/ref/palette', a); return { content: [{ type: 'text', text: [`주요 색: ${r.colours.map((c) => `${c.hex} ${Math.round(c.share * 100)}%`).join(', ')}`, r.measured ? `재질(${r.view} 각도에서 그려진 색 → 참고 색): ` : '재질 → 가까운 참고 색:', ...r.materials.map((m) => r.measured ? `- ${m.mat}(${m.kind}) 화면 ${Math.round(m.screen * 100)}% · 그려진 ${m.rendered} → 참고 ${m.target} (ΔE ${m.dE}) · 바탕색 ${m.now} → ${m.suggest}` : `- ${m.mat}(${m.kind}) ${m.now} → ${m.suggest} (ΔE ${m.dE})`), r.note].join(NL) }, ...imgs(r)] }; }));

server.registerTool('ref_layout', {
  description: '위에서 본 스케치를 읽어 부품 위치·크기를 잽니다. 범례 색: 용암 #ff5a1f, 분화구 안쪽 경사 #8c3a2a, 림·걷는 땅 #d2b48c, 다리 #ffd400, 곶 #8b5a2b, 나무 점 #2f8f4e, 바위 점 #7f7f7f, 스폰 #2a7fff, 흰색·검은색은 바탕(떨어지는 곳). 위가 북(-Z), 오른쪽이 동(+X), sizeM = 그림 너비(미터). 결과의 ops를 사람과 확인하고 scene_patch로 넣습니다.',
  inputSchema: { ...refArg, sizeM: z.number().min(5).max(2000).describe('스케치 너비가 몇 미터인지'), treeGen: z.string().optional().describe('장면에 나무 에셋이 없을 때 쓸 생성기 (tree, pine, charredTree …)'), rockGen: z.string().optional() },
}, wrap(async (a) => { const r = await api('/api/ref/layout', a); return text([`잰 값: ${JSON.stringify(r.measured)}`, `제안 ops (${r.ops.length}개): ${JSON.stringify(r.ops)}`, ...r.notes, r.how].join(NL)); }));

server.registerTool('ref_compare', {
  description: '참고 이미지와 지금 장면을 나란히 그려 돌려줍니다. 원근 그림이면 같은 비율로 view 각도에서 그리고 색 거리(ΔE)를, 스케치면 장면을 같은 범례 색으로 위에서 그려 영역마다 겹친 비율을 냅니다. 모양이 맞는지는 그림을 보고 판단해 사람에게 보여 줍니다.',
  inputSchema: { ...refArg, view: z.string().optional().describe('원근 그림과 맞출 각도 (기본 hero)'), sizeM: z.number().min(5).max(2000).optional().describe('스케치 너비(미터)') },
}, wrap(async (a) => { const r = await api('/api/ref/compare', a); const t = r.overlap ? `겹친 비율: ${Object.entries(r.overlap).map(([k, v]) => (v.count ? `${k} 개수 참고 ${v.count[0]} / 장면 ${v.count[1]}` : `${k} ${v}`)).join(', ')}` : `색 거리 ${r.paletteDistance} (참고 ${r.refColours.map((c) => c.hex).join(' ')} / 장면 ${r.sceneColours.map((c) => c.hex).join(' ')})`; return { content: [{ type: 'text', text: `${t}${NL}${r.note}` }, ...imgs(r)] }; }));

server.registerTool('scene_sketch', {
  description: '지금 장면을 위에서 본 스케치(ref_layout과 같은 범례 색)로 그려 돌려줍니다. 사람이 스케치를 그릴 때 본보기로 보여 주거나, 스케치와 비교할 때 씁니다.',
  inputSchema: { sizeM: z.number().min(5).max(2000).optional() },
}, wrap(async ({ sizeM }) => { const png = await api(`/api/scene/sketch?sizeM=${sizeM || 100}`); return { content: [{ type: 'text', text: `위에서 본 스케치 (너비 ${sizeM || 100} m, 위가 북)` }, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] }; }));

server.registerTool('scene_get', {
  description: '지금 장면(맵 설명서)을 봅니다: 부품과 값, 각도, 결정 기록, 사람이 에디터에서 고른 부품. 고치기 전에 먼저 봅니다.',
  inputSchema: {},
}, wrap(async () => {
  const { scene, selected, history } = await api('/api/scene');
  const { buildScene } = await import('../src/scene/scene.js');
  const built = buildScene(scene);
  return text(`${sceneSummary(scene, built)}${NL}사람이 고른 부품: ${selected || '없음'}${NL}되돌리기 기록: ${history}개`);
}));

server.registerTool('scene_parts', {
  description: '쓸 수 있는 부품 종류와 각 값의 뜻·범위·단위를 봅니다. 부품을 추가하거나 값을 바꾸기 전에 봅니다.',
  inputSchema: {},
}, wrap(async () => text((await api('/api/scene/parts')).parts)));

server.registerTool('scene_patch', {
  description: [
    '장면을 고칩니다. ops는 순서대로 적용되고, 에디터 화면이 바로 바뀌며, 한 번의 호출이 되돌리기 한 단계입니다.',
    '연산: set {id, params} 값 바꾸기 · move {id, at, yaw} · add {part, id?, params?, at?, yaw?, after?} · remove {id} · hide {id, hidden} · rename {id, to} · note {text, parts?} 결정 기록 · view {name, pos, look, fov?} 각도 (지우기: {name, del: true}) · asset {id, gen?, params} 맵 에셋 추가·모양 바꾸기 · removeAsset {id} · palette {colors} · style {style} 스타일 통째로 · look {values: {키: 값|null}, reset?: "all"} 화면 효과(빛·빛 번짐·안개·하늘·용암·불티, 키와 범위는 scene_get의 "화면 효과" 줄, 보이는 것만 바뀜) · object {id, k, pos?: [x, z], yaw?, s?, del?, reset?} 흩뿌린 나무·바위 하나만 옮기기·돌리기·크기·지우기(k = 오브젝트 번호, reset: true 그 하나, reset: "all" 전부 원래대로).',
    '사람이 에디터에서 손으로 옮기거나 지운 것은 부품의 edits에 있으니 scene_get으로 보고 덮어쓰지 않습니다. 사람이 말한 이유가 있으면 note로 남깁니다. 단위는 m, yaw는 도. render에 각도 이름을 주면 고친 뒤 그림도 돌려줍니다.',
  ].join(' '),
  inputSchema: { ops: z.array(opSchema).min(1).max(50), render: z.array(z.string()).optional().describe('고친 뒤 돌려받을 각도 (예: ["hero"])'), select: z.string().optional().describe('에디터에서 고를 부품 id') },
}, wrap(async ({ ops, render, select }) => {
  const r = await api('/api/scene/patch', { ops, select });
  const head = [
    r.copiedFrom ? `${r.copiedFrom}는 기본 맵이라 그대로 두고, 복사본 ${r.map}에 고쳤습니다. 이제 ${r.map}이 열려 있습니다.` : '',
    r.changes.length ? `바뀐 것:${NL}${r.changes.map((c) => `- ${c}`).join(NL)}` : '바뀐 것 없음',
    r.errors.length ? `문제:${NL}${r.errors.map((c) => `- ${c}`).join(NL)}` : '',
    r.warnings.length ? `장면 경고:${NL}${r.warnings.map((c) => `- ${c}`).join(NL)}` : '',
    `해시 ${r.hash} · 삼각형 ${r.stats.tris.toLocaleString()} · 짓기 ${r.stats.buildMs} ms · 되돌리기 ${r.history}단계`,
    ...checkLines(r.checks),
  ].filter(Boolean).join(NL);
  const content = [{ type: 'text', text: head }];
  if (render?.length) content.push(...(await renderImages(render, select)));
  return { content, ...(r.errors.length && !r.changes.length ? { isError: true } : {}) };
}));

server.registerTool('scene_undo', {
  description: '마지막 scene_patch(또는 에디터에서 바꾼 것) 한 단계를 되돌립니다.',
  inputSchema: {},
}, wrap(async () => { const r = await api('/api/scene/undo', {}); return text(r.undone ? `되돌렸습니다. 해시 ${r.hash} · 남은 기록 ${r.history}` : r.message); }));

server.registerTool('scene_render', {
  description: '장면을 각도별로 렌더해 그림으로 돌려줍니다 (사람이 보는 에디터와 같은 그리기). 각도 예: hero(전체), play(게임 카메라), edge(절벽), top(위에서). 고른 부품은 노란 외곽선으로 표시합니다.',
  inputSchema: { views: z.array(z.string()).min(1).max(4), select: z.string().optional() },
}, wrap(async ({ views, select }) => ({ content: await renderImages(views, select) })));

server.registerTool('scene_check', {
  description: '장면의 맵 모양을 게임 프로필(profiles/<이름>.json) 기준으로 잽니다: 걷는 면 경사, 다리 위 둘 나란히, 스폰 자리, 떨어지는 곳 아래 바닥 없음, 삼각형 예산. 프로필이 끝이 막힌 맵(edge.mode blocked)이면 맵 끝이 보이는 것으로 막혔는지(edge_closed)도 잽니다. 참고 값으로 몸이 못 지나가는 좁은 틈(gaps)과 몸 높이에 보이는데 막지 않는 것(uncollided)도 알려 줍니다. 지은 메시를 직접 재며, 실패한 부품과 위치를 알려 줍니다. 에디터에서는 빨간 외곽선·점으로 보입니다.',
  inputSchema: {},
}, wrap(async () => { const c = await api('/api/scene/check'); return text([...checkLines(c), `검사 ${c.ms} ms`, c.points.length ? `문제 위치(일부): ${JSON.stringify(c.points.slice(0, 6))}` : ''].filter(Boolean).join(NL)); }));

server.registerTool('scene_assets', {
  description: '쓸 수 있는 에셋 생성기(나무·소나무·탄 나무·바위·풀·장작더미 + assets/gen/에 있는 것)와 값 범위, 이 맵의 에셋 목록과 스타일 규칙 검사 결과를 봅니다. 에셋 모양은 scene_patch의 {op:"asset", id, gen?, params} 로 바꿉니다 (흩뿌리기 부품이 그 에셋을 씀).',
  inputSchema: {},
}, wrap(async () => {
  const r = await api('/api/assets');
  const lines = ['생성기:', ...r.generators.map((g) => `- ${g.name} (${g.label}, ${g.category}${g.source !== 'builtin' ? `, ${g.source}` : ''}): ${Object.entries(g.params).map(([k, s]) => `${k} ${s.min}~${s.max}${s.unit}`).join(', ')}`),
    '이 맵의 에셋:', ...Object.entries(r.sceneAssets).map(([id, a]) => `- ${id}: ${a.gen} ${JSON.stringify(a.params)} · 검사 ${r.checks[id].ok ? '통과' : '실패: ' + r.checks[id].items.filter((i) => !i.pass).map((i) => `${i.label} ${i.value} (기준 ${i.limit})`).join(', ')}`),
    ...(r.userFiles.length ? ['assets/gen 파일:', ...r.userFiles.map((f) => `- ${f.file}: ${f.ok ? '등록됨' : '거절: ' + f.errors.join(' / ')}`)] : [])];
  return text(lines.join(NL));
}));

server.registerTool('asset_reload', {
  description: '새로 쓰거나 고친 생성기 파일(assets/gen/<이름>.js)을 다시 읽어 검사하고, 통과한 것만 등록합니다. 규칙: export default { name, label, category(tree|rock|grass|prop), desc, params: { 키: {label,min,max,step,default,unit} }, build(p, rng, kit) } — import·파일·네트워크·Math.random·Date 금지, 모양은 kit(box, cylinder, cone, blob, lathe, disc, torus, at, merge, place, mat)으로, 결과는 { parts: [{ mat: 스타일 재질, pos }] }. 예: assets/gen/lavaCrystal.js.',
  inputSchema: {},
}, wrap(async () => {
  const r = await api('/api/assets/reload', {});
  return text([`등록된 생성기: ${r.generators.join(', ')}`, ...r.report.map((f) => `- ${f.file}: ${f.ok ? '통과·등록' : '거절'}${f.errors.length ? ' · ' + f.errors.join(' / ') : ''}`)].join(NL));
}));

server.registerTool('part_reload', {
  description: '새로 쓰거나 고친 부품 생성기(parts/gen/<이름>.js)를 다시 읽어 검사하고, 통과한 것만 부품 목록에 넣습니다. 지금 부품으로 만들 수 없는 것(새 지형·구조물)이 필요할 때 씁니다. 규칙: export default { name, label, desc, params: { 키: {label,min,max,step,default,unit} | {type:"bool",label,default} | {type:"enum",label,options,default} }, build(p, ctx, kit) } → { pieces: [{ mat: 스타일 재질, role: "walk"|"solid"|"dress", pos, col? }], markers?: [{name,pos}] }. 로컬 좌표(m, Y 위, 장면이 at·yaw를 적용), 삼각형 앞면은 반시계(걷는 면은 위를 봄). ctx: rng(.next()), tint(재질, "#색"), info. kit: box, cylinder, cone, blob, lathe, disc, torus, at, place, merge, mat, lerp, clamp, noise, polar, hex, mix, paint(piece, (x,y,z)=>[r,g,b]). import·파일·네트워크·Math.random·Date 금지. 검사: 여러 값·시드로 실행, 같은 값 같은 모양, 유한한 숫자, 역할, 팔레트, 삼각형 ≤ 60000, 크기, 걷는 면이 위를 봄. 예: parts/gen/steppingStones.js.',
  inputSchema: {},
}, wrap(async () => {
  const r = await api('/api/parts/reload', {});
  return text([`쓸 수 있는 새 부품: ${r.parts.map((p) => `${p.name}(${p.label})`).join(', ') || '없음'}`, ...r.report.map((f) => `- ${f.file}: ${f.ok ? '통과·등록' : '거절'}${f.errors.length ? ' · ' + f.errors.join(' / ') : ''}`)].join(NL));
}));

server.registerTool('asset_render', {
  description: '맵 에셋 하나를 모양 5가지(변형)로 한 줄에 늘어놓아 그림으로 돌려줍니다. 에셋 값을 바꾼 뒤 모양을 확인할 때 씁니다.',
  inputSchema: { id: z.string() },
}, wrap(async ({ id }) => {
  const r = await api('/api/assets/render', { id });
  return { content: [{ type: 'text', text: `${id} · ${r.ms} ms · 검사 ${r.check.ok ? '통과' : '실패'}: ${r.check.items.map((i) => `${i.pass ? '' : '✗'}${i.label} ${i.value}`).join(', ')}` }, { type: 'image', data: r.jpeg, mimeType: 'image/jpeg' }] };
}));

server.registerTool('scene_select', {
  description: '에디터에서 부품 하나를 골라 강조합니다 (사람에게 "이 부품"을 가리킬 때). id 없이 부르면 선택을 지웁니다.',
  inputSchema: { id: z.string().optional() },
}, wrap(async ({ id }) => text(await api('/api/scene/select', { id: id || null }))));

server.registerTool('scene_bake', {
  description: '지금 장면을 게임에 넣을 맵 파일로 굽습니다 (exports/<이름>/bake/): 재질별로 합친 정적 메시 LOD 3단계(map_lod0~2.glb), 같은 나무·바위는 한 번만 두고 위치 목록으로(props.glb + instances.json), 단순화한 콜리전(collision.glb, 걸어서 닿는 곳만), 상자·원 단순 충돌체(colliders.json, 나무·바위·집 포함), 색 팔레트, 자리 표시(markers.json). 결과에 그리기 호출·삼각형 수 전후와 "콜리전이 보이는 면과 맞는지" 판정이 붙어 옵니다. 빛 굽기는 엔진이 합니다.',
  inputSchema: { worldUV: z.union([z.boolean(), z.record(z.number().positive().max(1000))]).optional().describe("두 번째 UV(TEXCOORD_1)에 월드 좌표 박스 UV를 굽습니다: 면이 향한 축으로 평면을 고르고 tile(텍스처 한 번 반복당 m)로 나눕니다. 상자를 늘려도 무늬 크기가 그대로입니다. true면 재질마다 스타일의 tile(없으면 2 m), { 재질: m, \"*\": m }면 그 값. 없으면 프로필의 bake.worldUV를 따르고, 그것도 없으면 굽지 않습니다(파일이 전과 같음)") },
}, wrap(async ({ worldUV }) => {
  const r = await api('/api/scene/bake', worldUV === undefined ? {} : { worldUV });
  const { before: B, after: A, collisionMatch: C } = r.report;
  return text([
    `구웠습니다 → ${r.dir} (${r.report.ms} ms)`,
    `그리기 호출 ${B.drawCalls} → ${A.drawCalls} (정적 메시 ${A.staticMeshes} + 인스턴스 묶음 ${A.instanceGroups}, 인스턴스 ${A.instances}개)`,
    `삼각형 LOD ${A.trisPerLod.join(' / ')} (굽기 전 ${B.tris})`,
    `콜리전 ${A.collisionTris} 삼각형 · 보이는 면과 차이 최대 ${C.maxDevM} m, 구멍 ${C.holes}/${C.probes}곳 → ${C.pass ? '통과' : '실패'}${C.pass ? '' : ' · 가장 나쁜 곳 ' + JSON.stringify(C.worst)}`,
    `파일: ${Object.entries(r.files).map(([f, n]) => `${f} ${(n / 1024).toFixed(0)} KB`).join(', ')}`,
  ].join(NL));
}));

server.registerTool('scene_save', {
  description: '지금 장면을 scenes/<이름>.scene.json으로 저장합니다. 맵은 고칠 때마다 저절로 저장되므로, 다른 폴더의 장면 파일을 열었을 때만 필요합니다.',
  inputSchema: {},
}, wrap(async () => text(await api('/api/scene/save', {}))));

await server.connect(new StdioServerTransport());
console.error(`MapSmith MCP 준비됨 (에디터 서버 ${BASE})`);
