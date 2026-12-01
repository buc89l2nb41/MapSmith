// Brief (M8): the step-by-step guide that follows how the caldera was made —
// listen to the concept -> block it out with parts and show pictures -> [confirm A: concept] ->
// refine with checks -> [confirm B: bake] -> bake into a bundle.
// Pure JS: the server, the MCP server and the MakerHub plugin all use it. The caller supplies `ctx`
// (does the scene exist, its hash, check result, which views were shown for which hash, last bake).

export const BRIEF_FORMAT = 'mapsmith-brief';
export const BRIEF_VERSION = 1;

// Questions asked in step 1. `need` ones must be answered before the blockout starts.
export const QUESTIONS = [
  { key: 'game', need: true, q: '어떤 게임의 맵인가요? (장르, 몇 명이 하는지, 카메라)', why: '맵 크기와 검사 기준을 정합니다' },
  { key: 'place', need: true, q: '어떤 장소인가요? (예: 다리가 있는 화산, 눈 덮인 산길)', why: '쓸 부품과 분위기를 정합니다' },
  { key: 'play', need: true, q: '플레이어는 맵에서 무엇을 하고, 어떻게 지나요? (떨어짐, 위험한 곳)', why: '떨어지는 곳·위험한 곳을 맵 모양으로 만듭니다' },
  { key: 'structures', need: true, q: '꼭 있어야 하는 것과 그 조건은요? (예: 둘이 나란히 설 수 있는 다리)', why: '검사에 넣을 조건이 됩니다' },
  { key: 'avoid', need: false, q: '없어야 하는 것은요? (예: 다리 난간)', why: '부품 값에서 빼 둡니다' },
  { key: 'style', need: true, q: '그림 스타일은요? (예: 게임과 같은 3단 툰 + 외곽선)', why: '스타일과 팔레트를 고릅니다' },
  { key: 'scale', need: false, q: '맵 크기나 플레이 공간 크기가 정해져 있나요?', why: '부품 크기를 맞춥니다' },
  { key: 'logic', need: false, q: '게임 로직이 맡을 것은 무엇인가요? (예: 용암 덩어리 동작) — 맵에서는 빼고 그림 분위기만 냅니다', why: '맵과 로직의 경계를 적어 둡니다' },
  { key: 'refs', need: false, q: '참고 이미지가 있나요? (원근 그림, 위에서 본 스케치)', why: '비교 기준으로 씁니다' },
];

export const STAGES = [
  { id: 'concept', title: '① 컨셉 듣기', goal: '정해진 질문으로 어떤 맵인지 듣고 답을 적습니다.', tools: 'brief_answer {answers: {키: 답}}' },
  { id: 'blockout', title: '② 블록아웃', goal: '답을 부품으로 옮겨 빠르게 짓고, hero·play·top 그림을 사람에게 보여 주고 고칩니다.', tools: 'scene_parts → scene_patch(add/set) → scene_render ["hero","play","top"] → 사람 말 듣고 다시 scene_patch. 바꾼 이유는 brief_answer {decisions}, 버린 안은 {rejected}' },
  { id: 'refine', title: '③ 장면 다듬기', goal: '대화로 고치고 맵 모양 검사를 통과시킵니다.', tools: 'scene_patch → scene_check → scene_render. 실패는 숫자 맞추기로 숨기지 말고 사람에게 알립니다' },
  { id: 'bake', title: '④ 굽기·묶음', goal: '게임에 넣을 묶음으로 굽고 콜리전 판정을 확인합니다.', tools: 'scene_bake. 콜리전 실패면 이유를 사람에게 알립니다' },
  { id: 'done', title: '끝', goal: '묶음이 나왔습니다. 고치려면 brief_reopen으로 ③으로 돌아갑니다.', tools: '' },
];

export const GATES = {
  concept: { label: '확정 A: 컨셉', from: 'blockout', to: 'refine', say: '사람이 블록아웃 그림을 보고 "이대로 가자"고 해야 합니다.' },
  bake: { label: '확정 B: 굽기', from: 'refine', to: 'bake', say: '사람이 마지막 그림과 검사 결과를 보고 "구워 줘"라고 해야 합니다.' },
};

const clean = (v, n = 2000) => String(v ?? '').replace(/\s+$/g, '').slice(0, n);

export function newBrief({ name, profile = null, scene = null, refs = [] }) {
  return {
    format: BRIEF_FORMAT, version: BRIEF_VERSION,
    name: String(name || 'map').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
    stage: 'concept', profile, scene: scene || `scenes/${String(name || 'map').replace(/[^a-zA-Z0-9_-]/g, '_')}.scene.json`,
    answers: {}, refs: refs.slice(0, 16), decisions: [], rejected: [], gates: {}, shown: {}, baked: null, history: [],
  };
}

export function normalizeBrief(b) {
  const out = { ...newBrief({ name: b?.name, profile: b?.profile, scene: b?.scene }), ...(b || {}) };
  out.format = BRIEF_FORMAT; out.version = BRIEF_VERSION;
  if (!STAGES.some((s) => s.id === out.stage)) out.stage = 'concept';
  for (const k of ['decisions', 'rejected', 'refs', 'history']) out[k] = Array.isArray(out[k]) ? out[k] : [];
  for (const k of ['answers', 'gates', 'shown']) out[k] = out[k] && typeof out[k] === 'object' ? out[k] : {};
  return out;
}

// Record answers / decisions / rejected ideas / references. Unknown answer keys are kept (free notes) but reported.
export function applyAnswer(brief, { answers = {}, decisions = [], rejected = [], refs = [], sheet = null } = {}, at = '') {
  const b = normalizeBrief(structuredClone(brief));
  const changes = [], warnings = [];
  for (const [k, v] of Object.entries(answers || {})) {
    const key = String(k).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);
    if (!key) continue;
    if (!QUESTIONS.some((q) => q.key === key)) warnings.push(`정해진 질문이 아닌 칸입니다(메모로 둠): ${key}`);
    b.answers[key] = clean(v);
    changes.push(`답 ${key}`);
  }
  for (const d of [].concat(decisions || [])) {
    const text = clean(typeof d === 'string' ? d : d.text, 500), why = clean(typeof d === 'string' ? '' : d.why, 500);
    if (!text) continue;
    b.decisions.push({ at, stage: b.stage, text, ...(why ? { why } : {}) });
    changes.push(`결정: ${text}`);
  }
  for (const r of [].concat(rejected || [])) {
    const text = clean(typeof r === 'string' ? r : r.text, 500), why = clean(typeof r === 'string' ? '' : r.why, 500);
    if (!text) continue;
    b.rejected.push({ at, stage: b.stage, text, ...(why ? { why } : {}) });
    changes.push(`버린 안: ${text}`);
  }
  for (const r of [].concat(refs || [])) {
    const file = clean(r?.file, 300), kind = r?.kind === 'topdown' ? 'topdown' : 'perspective';
    if (!file) continue;
    if (b.refs.some((x) => x.file === file)) continue;
    b.refs.push({ id: `ref${b.refs.length + 1}`, file, kind, ...(r.note ? { note: clean(r.note, 300) } : {}) });
    changes.push(`참고 이미지 ${file} (${kind === 'topdown' ? '위에서 본 스케치' : '원근 그림'})`);
  }
  // concept sheet (M9): what the agent read from the reference images, in fixed fields; the person checks it
  if (sheet && typeof sheet === 'object') {
    const cur = b.sheet || { elements: [] };
    for (const k of ['layout', 'scale', 'mood', 'colours', 'fromRefs']) if (sheet[k] != null) cur[k] = clean(Array.isArray(sheet[k]) ? sheet[k].join(', ') : sheet[k], 800);
    if (Array.isArray(sheet.elements)) cur.elements = sheet.elements.slice(0, 40).map((e) => ({ what: clean(e.what, 120), ...(e.part ? { part: clean(e.part, 40) } : {}), ...(e.where ? { where: clean(e.where, 200) } : {}), ...(e.size ? { size: clean(e.size, 120) } : {}), ...(e.note ? { note: clean(e.note, 200) } : {}) })).filter((e) => e.what);
    cur.at = at;
    b.sheet = cur;
    changes.push(`컨셉 시트 (요소 ${cur.elements.length}개)`);
  }
  return { brief: b, changes, warnings };
}

// What the current stage needs. ctx: { sceneExists, sceneHash, walkParts, checks: { ok, failed: [label] } | null, shown: { view: hash }, baked: { hash, pass, holes } | null }
function stageStatus(b, ctx) {
  const unanswered = QUESTIONS.filter((q) => q.need && !b.answers[q.key]);
  const fresh = (v) => ctx.sceneHash && b.shown?.[v] === ctx.sceneHash;
  switch (b.stage) {
    case 'concept':
      return {
        todo: [
          ...QUESTIONS.filter((q) => q.need).map((q) => ({ text: q.q, done: !!b.answers[q.key] })),
          { text: '게임 프로필(캐릭터 크기·걷기 경사·낙사 깊이) 고르기', done: !!b.profile },
        ],
        ask: QUESTIONS.filter((q) => !b.answers[q.key]).map((q) => ({ key: q.key, q: q.q, need: q.need, why: q.why })),
        done: !unanswered.length && !!b.profile,
      };
    case 'blockout': {
      const miss = [];
      if (!ctx.sceneExists || !ctx.walkParts) miss.push('걷는 면이 있는 부품으로 장면을 지어야 합니다');
      for (const v of ['hero', 'top']) if (!fresh(v)) miss.push(`지금 장면(${ctx.sceneHash || '-'})의 ${v} 그림을 사람에게 보여 줘야 합니다`);
      return {
        todo: [
          ...(b.refs.length ? [{ text: '참고 이미지를 보고 컨셉 시트 채우기 (brief_answer {sheet}; 색은 ref_palette, 위에서 본 스케치는 ref_layout)', done: !!b.sheet?.elements?.length }] : []),
          { text: '답을 부품으로 옮겨 장면 짓기', done: !!(ctx.sceneExists && ctx.walkParts) },
          { text: '지금 장면의 hero 그림 보여 주기', done: fresh('hero') },
          { text: '지금 장면의 play 그림 보여 주기', done: fresh('play') },
          { text: '지금 장면의 top 그림 보여 주기', done: fresh('top') },
          ...(b.refs.length ? [{ text: '참고 이미지와 나란히 비교해 보여 주기 (ref_compare)', done: !!b.compared?.[ctx.sceneHash] }] : []),
          { text: '사람 말로 고치고, 바꾼 이유를 결정 기록에 남기기', done: b.decisions.some((d) => d.stage === 'blockout') },
        ],
        ask: [], gate: 'concept', gateMissing: miss,
      };
    }
    case 'refine': {
      const miss = [];
      if (!ctx.checks) miss.push('맵 모양 검사를 해야 합니다(게임 프로필 필요)');
      else if (!ctx.checks.ok) miss.push(`검사 실패: ${ctx.checks.failed.join(', ')}`);
      if (!fresh('hero')) miss.push(`지금 장면(${ctx.sceneHash || '-'})의 hero 그림을 사람에게 보여 줘야 합니다`);
      return {
        todo: [
          { text: '맵 모양 검사 통과', done: !!ctx.checks?.ok },
          { text: '마지막으로 바꾼 장면의 그림 보여 주기', done: fresh('hero') },
        ],
        ask: [], gate: 'bake', gateMissing: miss,
      };
    }
    case 'bake': {
      const ok = ctx.baked && ctx.baked.hash === ctx.sceneHash && ctx.baked.pass;
      return {
        todo: [{ text: '지금 장면을 굽기 (scene_bake)', done: !!(ctx.baked && ctx.baked.hash === ctx.sceneHash) }, { text: '콜리전 판정 통과', done: !!ok }],
        ask: [], done: !!ok,
        problem: ctx.baked && ctx.baked.hash === ctx.sceneHash && !ctx.baked.pass ? `콜리전 판정 실패(구멍 ${ctx.baked.holes ?? '?'}곳). 사람에게 알리고 brief_reopen으로 ③에 돌아가 고칩니다.` : null,
      };
    }
    default:
      return { todo: [], ask: [], done: false };
  }
}

// Advance automatically through stages that need no confirmation. Returns the (maybe advanced) brief and the guide.
export function nextStep(brief, ctx, at = '') {
  let b = normalizeBrief(structuredClone(brief));
  const moved = [];
  for (let guard = 0; guard < 4; guard++) {
    const st = stageStatus(b, ctx);
    if (b.stage === 'concept' && st.done) { b.history.push({ at, from: 'concept', to: 'blockout', by: 'auto' }); b.stage = 'blockout'; moved.push('① → ②'); continue; }
    if (b.stage === 'bake' && st.done) { b.history.push({ at, from: 'bake', to: 'done', by: 'auto' }); b.stage = 'done'; moved.push('④ → 끝'); continue; }
    break;
  }
  const st = stageStatus(b, ctx);
  const stage = STAGES.find((s) => s.id === b.stage);
  const gate = st.gate ? { id: st.gate, label: GATES[st.gate].label, ready: !st.gateMissing.length, missing: st.gateMissing, say: GATES[st.gate].say } : null;
  return { brief: b, moved, guide: { stage: b.stage, title: stage.title, goal: stage.goal, tools: stage.tools, todo: st.todo, ask: st.ask, gate, problem: st.problem || null } };
}

// A confirmation needs the person's own words. The agent cannot confirm by itself: the quote is stored as evidence.
export function confirmGate(brief, ctx, { gate, quote }, at = '') {
  const b = normalizeBrief(structuredClone(brief));
  const g = GATES[gate];
  if (!g) return { ok: false, error: `없는 확정입니다: ${gate}. 있는 것: ${Object.keys(GATES).join(', ')}`, brief: b };
  if (b.stage !== g.from) return { ok: false, error: `${g.label}은(는) ${STAGES.find((s) => s.id === g.from).title} 단계에서만 합니다. 지금은 ${STAGES.find((s) => s.id === b.stage).title}입니다.`, brief: b };
  const q = clean(quote, 500).trim();
  if (q.length < 2) return { ok: false, error: `${g.say} 사람이 한 말을 그대로 quote에 넣어 주세요.`, brief: b };
  const st = stageStatus(b, ctx);
  if (st.gateMissing.length) return { ok: false, error: `아직 확정할 수 없습니다: ${st.gateMissing.join(' / ')}`, brief: b };
  b.gates[gate] = { at, quote: q, sceneHash: ctx.sceneHash };
  b.history.push({ at, from: g.from, to: g.to, by: 'person', quote: q });
  b.stage = g.to;
  return { ok: true, brief: b, message: `${g.label} — "${q}" (장면 ${ctx.sceneHash}). 다음: ${STAGES.find((s) => s.id === g.to).title}` };
}

// Go back to refining (after a failed bake, or when the person wants more changes after the bundle).
export function reopen(brief, reason = '', at = '') {
  const b = normalizeBrief(structuredClone(brief));
  if (b.stage === 'concept' || b.stage === 'blockout' || b.stage === 'refine') return { ok: false, error: '이미 ③ 이전 단계입니다.', brief: b };
  b.history.push({ at, from: b.stage, to: 'refine', by: 'reopen', ...(reason ? { reason: clean(reason, 300) } : {}) });
  delete b.gates.bake;
  b.stage = 'refine';
  return { ok: true, brief: b, message: '③ 장면 다듬기로 돌아갔습니다. 굽기 전에 다시 확정 B가 필요합니다.' };
}

// Short text for agents (MCP/plugin answers).
export function guideText(name, guide, moved = []) {
  const NL = String.fromCharCode(10);
  const lines = [`브리프 ${name} · ${guide.title}${moved.length ? ` (방금 ${moved.join(', ')})` : ''}`, `목표: ${guide.goal}`];
  if (guide.tools) lines.push(`쓸 도구: ${guide.tools}`);
  if (guide.todo.length) lines.push('할 일:', ...guide.todo.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`));
  if (guide.ask.length) lines.push('물어볼 것(한 번에 두세 개씩, 사람 말로):', ...guide.ask.map((a) => `- ${a.key}${a.need ? ' (꼭)' : ''}: ${a.q} — ${a.why}`));
  if (guide.gate) lines.push(`${guide.gate.label}: ${guide.gate.ready ? '준비됨. ' + guide.gate.say + ' 사람이 그렇게 말하면 brief_confirm {gate:"' + guide.gate.id + '", quote: 사람 말 그대로}' : '아직 — ' + guide.gate.missing.join(' / ')}`);
  if (guide.problem) lines.push(`문제: ${guide.problem}`);
  lines.push('규칙: 확정은 사람 말로만 합니다. 에이전트가 스스로 넘기지 않습니다.');
  return lines.join(NL);
}
